"""Listens reported to ListenBrainz (replaced by a fake transport), and the server's token."""

import asyncio
import json
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import delete, select, update

from app.core.db import Database
from app.external import listenbrainz
from app.models import AppUser, ListenBrainzAccount, MusicFolder, PendingListen, ServerSetting
from app.scanner.scanner import run_scan
from app.services import server_settings
from app.services.listens import ListenReporter
from tests.audio import make_track
from tests.integration.conftest import SubsonicUser, fake_web, signed_in

pytestmark = pytest.mark.integration

TOKEN = "11111111-2222-3333-4444-555555555555"
OTHER_TOKEN = "66666666-7777-8888-9999-000000000000"
MBID = "5b11f4ce-a62d-471e-81fc-a69a8278c7da"
AT = 1798000000  # seconds


class FakeListenBrainz:
    def __init__(self) -> None:
        self.tokens = {TOKEN: "listener", OTHER_TOKEN: "other"}
        self.sent: list[dict[str, Any]] = []  # bodies accepted
        self.answer: httpx.Response | None = None  # instead of the usual one
        self.refused_title: str | None = None
        self.calls = 0
        self.received = asyncio.Event()  # listens accepted

    def handle(self, request: httpx.Request) -> httpx.Response:
        assert request.url.host == "api.listenbrainz.org"
        assert not request.url.query  # never the token in the address
        self.calls += 1
        name = self.tokens.get(request.headers["Authorization"].removeprefix("Token "))
        if request.url.path == "/1/validate-token":
            found = {"code": 200, "valid": name is not None}
            return httpx.Response(200, json=found | ({"user_name": name} if name else {}))
        assert request.url.path == "/1/submit-listens"
        if self.answer is not None:
            return self.answer
        if name is None:
            return httpx.Response(401, json={"code": 401, "error": "Invalid authorization token."})
        body = json.loads(request.content)
        titles = [listen["track_metadata"]["track_name"] for listen in body["payload"]]
        if self.refused_title in titles:
            return httpx.Response(400, json={"code": 400, "error": "bad listen"})
        self.sent.append(body)
        self.received.set()
        return httpx.Response(200, json={"status": "ok"})

    def titles(self, *kinds: str) -> list[str]:
        return [
            listen["track_metadata"]["track_name"]
            for body in self.sent
            if body["listen_type"] in (kinds or ("single", "import"))
            for listen in body["payload"]
        ]


@pytest.fixture
async def web_service(
    app: FastAPI, db: Database, monkeypatch: pytest.MonkeyPatch
) -> AsyncIterator[FakeListenBrainz]:
    monkeypatch.setattr(listenbrainz.LIMITER, "interval", 0)
    fake = FakeListenBrainz()
    real = app.state.http
    app.state.http = fake_web(app, fake.handle)
    # As at each start: not paused by an earlier test.
    app.state.listen_reporter = ListenReporter(db, app.state.cipher, http=lambda: app.state.http)
    yield fake
    await app.state.listen_reporter.stop()
    await app.state.http.aclose()
    app.state.http = real
    async with db.session() as session:
        for table in (PendingListen, ListenBrainzAccount):
            await session.execute(delete(table))
        await session.execute(
            delete(ServerSetting).where(ServerSetting.key == server_settings.EXTERNAL_SERVICES_KEY)
        )
        await session.commit()


@pytest.fixture
def reporter(app: FastAPI, web_service: FakeListenBrainz) -> ListenReporter:
    return app.state.listen_reporter


@pytest.fixture
async def songs(
    db: Database, library: Path, client: AsyncClient, user: SubsonicUser
) -> dict[str, str]:
    """Title -> song id."""
    for number, title in enumerate(("Breed", "Lithium", "Polly"), start=1):
        make_track(
            library / "Nirvana" / "Nevermind" / f"0{number} - {title}",
            title=title,
            artist="Nirvana",
            albumartist="Nirvana",
            album="Nevermind",
            tracknumber=str(number),
            musicbrainz_artistid=MBID,
            musicbrainz_albumartistid=MBID,
        )
    await run_scan(db)
    found = await client.get("/rest/search3", params=user.params(query="Nirvana", songCount="10"))
    return {s["title"]: s["id"] for s in found.json()["subsonic-response"]["searchResult3"]["song"]}


async def _play(
    client: AsyncClient, user: SubsonicUser, song_id: str, at: int = AT, **params: str
) -> None:
    params = {"id": song_id, "time": str(at * 1000)} | params
    response = await client.get("/rest/scrobble", params=user.params(**params))
    assert response.json()["subsonic-response"]["status"] == "ok"


async def _connect(app: FastAPI, user: SubsonicUser, token: str = TOKEN) -> None:
    async with signed_in(app, user) as web:
        saved = await web.put("/api/listenbrainz", json={"token": token})
        assert saved.status_code == 200, saved.text


async def _status(app: FastAPI, user: SubsonicUser) -> dict[str, Any]:
    async with signed_in(app, user) as web:
        return (await web.get("/api/listenbrainz")).json()


async def test_connect_and_disconnect(
    app: FastAPI, user: SubsonicUser, admin: SubsonicUser, web_service: FakeListenBrainz
) -> None:
    nothing = {"username": None, "report": False, "pending": 0, "error": None}
    async with signed_in(app, user) as web:
        assert (await web.get("/api/listenbrainz")).json() == nothing
        for wrong in ("wrong", "tökèn", "a\nb"):
            refused = await web.put("/api/listenbrainz", json={"token": wrong})
            assert refused.status_code == 400
        assert (await web.get("/api/listenbrainz")).json() == nothing

        saved = await web.put("/api/listenbrainz", json={"token": f" {TOKEN} "})
        assert saved.json() == nothing | {"username": "listener", "report": True}
        assert TOKEN not in saved.text
        # Another token keeps the choice not to report.
        await web.put("/api/listenbrainz", json={"report": False})
        saved = (await web.put("/api/listenbrainz", json={"token": OTHER_TOKEN})).json()
        assert (saved["username"], saved["report"]) == ("other", False)
        assert await _status(app, admin) == nothing  # each user their own

        assert (await web.delete("/api/listenbrainz")).status_code == 204
        assert (await web.get("/api/listenbrainz")).json() == nothing
    async with AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as anonymous:
        assert (await anonymous.get("/api/listenbrainz")).status_code == 401


async def test_token_is_encrypted(
    app: FastAPI, user: SubsonicUser, web_service: FakeListenBrainz, db: Database
) -> None:
    await _connect(app, user)
    async with db.session() as session:
        account = (await session.scalars(select(ListenBrainzAccount))).one()
    assert TOKEN.encode() not in account.token_enc


async def test_plays_are_reported(
    app: FastAPI,
    client: AsyncClient,
    user: SubsonicUser,
    web_service: FakeListenBrainz,
    reporter: ListenReporter,
    songs: dict[str, str],
) -> None:
    await _play(client, user, songs["Polly"])  # before connecting: not reported
    await _connect(app, user)
    await _play(client, user, songs["Breed"], submission="false")
    await reporter.wait_announcements()
    [body] = web_service.sent
    assert body["listen_type"] == "playing_now"
    assert "listened_at" not in body["payload"][0]

    await _play(client, user, songs["Breed"])
    assert (await _status(app, user))["pending"] == 1
    assert await reporter.send_pending()
    body = web_service.sent[-1]
    assert body["listen_type"] == "single"
    [listen] = body["payload"]
    track = listen["track_metadata"]
    assert listen["listened_at"] == AT
    assert (track["artist_name"], track["track_name"], track["release_name"]) == (
        "Nirvana",
        "Breed",
        "Nevermind",
    )
    info = track["additional_info"]
    assert info["artist_mbids"] == [MBID]
    assert info["submission_client"] == "Sound-Barrier"
    assert (info["media_player"], info["tracknumber"]) == ("tests", 1)
    assert info["duration_ms"] > 0
    assert "recording_mbid" not in info  # not in the tags

    # Sent once.
    assert (await _status(app, user))["pending"] == 0
    calls = web_service.calls
    assert await reporter.send_pending()
    assert web_service.calls == calls


async def test_not_reported(
    app: FastAPI,
    client: AsyncClient,
    user: SubsonicUser,
    admin: SubsonicUser,
    web_service: FakeListenBrainz,
    reporter: ListenReporter,
    songs: dict[str, str],
    db: Database,
) -> None:
    await _connect(app, user)
    await _play(client, admin, songs["Breed"])  # someone else's play
    # Turned off: what was waiting goes too.
    await _play(client, user, songs["Breed"])
    async with signed_in(app, user) as web:
        off = (await web.put("/api/listenbrainz", json={"report": False})).json()
        assert (off["report"], off["pending"]) == (False, 0)
        await _play(client, user, songs["Lithium"])
        await _play(client, user, songs["Lithium"], submission="false")
        await web.put("/api/listenbrainz", json={"report": True})

    async with db.session() as session:  # podcasts and audiobooks
        kinds = {f.id: f.kind for f in (await session.scalars(select(MusicFolder))).all()}
        await session.execute(update(MusicFolder).values(kind="podcasts"))
        await server_settings.set_spoken_audio(
            session, server_settings.SpokenAudio(podcasts=True, audiobooks=True)
        )
        await session.commit()
    try:
        await _play(client, user, songs["Polly"])
    finally:
        async with db.session() as session:
            for folder_id, kind in kinds.items():
                await session.execute(
                    update(MusicFolder).where(MusicFolder.id == folder_id).values(kind=kind)
                )
            await server_settings.set_spoken_audio(session, server_settings.SpokenAudio())
            await session.commit()

    async with db.session() as session:  # a user whose plays are not to be reported
        name = AppUser.username == user.username
        await session.execute(update(AppUser).where(name).values(scrobbling_enabled=False))
        await session.commit()
    await _play(client, user, songs["Polly"])

    await reporter.wait_announcements()
    assert await reporter.send_pending()
    assert web_service.sent == []


async def test_kept_while_unreachable(
    app: FastAPI,
    client: AsyncClient,
    user: SubsonicUser,
    web_service: FakeListenBrainz,
    reporter: ListenReporter,
    songs: dict[str, str],
) -> None:
    await _connect(app, user)
    web_service.answer = httpx.Response(503)
    for n, title in enumerate(("Breed", "Lithium", "Polly")):
        await _play(client, user, songs[title], AT + n * 300)
    assert not await reporter.send_pending()
    assert (await _status(app, user))["pending"] == 3

    # Too many requests: nobody is asked until the pause is over.
    web_service.answer = httpx.Response(429, headers={"X-RateLimit-Reset-In": "30"})
    assert not await reporter.send_pending()
    calls = web_service.calls
    web_service.answer = None
    assert not await reporter.send_pending()
    assert web_service.calls == calls

    again = ListenReporter(app.state.db, app.state.cipher, http=lambda: app.state.http)
    assert await again.send_pending()  # e.g. after a restart
    [body] = web_service.sent
    assert body["listen_type"] == "import"
    assert [listen["listened_at"] for listen in body["payload"]] == [AT, AT + 300, AT + 600]


async def test_refused_listen_does_not_block_the_others(
    app: FastAPI,
    client: AsyncClient,
    user: SubsonicUser,
    web_service: FakeListenBrainz,
    reporter: ListenReporter,
    songs: dict[str, str],
) -> None:
    await _connect(app, user)
    web_service.refused_title = "Lithium"
    for title in ("Breed", "Lithium", "Polly"):
        await _play(client, user, songs[title])
    assert await reporter.send_pending()
    assert web_service.titles() == ["Breed", "Polly"]
    assert (await _status(app, user))["pending"] == 0


async def test_revoked_token(
    app: FastAPI,
    client: AsyncClient,
    user: SubsonicUser,
    web_service: FakeListenBrainz,
    reporter: ListenReporter,
    songs: dict[str, str],
) -> None:
    await _connect(app, user)
    del web_service.tokens[TOKEN]
    await _play(client, user, songs["Breed"])
    await reporter.send_pending()
    found = await _status(app, user)
    assert (found["pending"], found["error"]) == (1, "ListenBrainz refused this token")
    calls = web_service.calls
    await _play(client, user, songs["Polly"])
    await reporter.send_pending()
    assert web_service.calls == calls  # not asked again with that token

    await _connect(app, user, OTHER_TOKEN)
    assert await reporter.send_pending()
    assert web_service.titles() == ["Breed", "Polly"]
    assert (await _status(app, user))["error"] is None


async def test_sent_in_the_background(
    app: FastAPI,
    client: AsyncClient,
    user: SubsonicUser,
    web_service: FakeListenBrainz,
    reporter: ListenReporter,
    songs: dict[str, str],
) -> None:
    await _connect(app, user)
    reporter.start()
    await _play(client, user, songs["Breed"])
    async with asyncio.timeout(5):
        await web_service.received.wait()
    assert web_service.titles() == ["Breed"]


async def test_server_token(
    app: FastAPI, admin: SubsonicUser, web_service: FakeListenBrainz, db: Database
) -> None:
    async with signed_in(app, admin) as web:
        assert (await web.get("/api/external/settings")).json()["listenbrainzTokenSet"] is False
        refused = await web.put("/api/external/settings", json={"listenbrainzToken": "wrong"})
        assert refused.status_code == 400
        saved = await web.put("/api/external/settings", json={"listenbrainzToken": TOKEN})
        assert saved.json()["listenbrainzTokenSet"] is True
        assert TOKEN not in saved.text
        async with db.session() as session:
            stored = (await server_settings.get_external_services(session)).listenbrainz_token_enc
        assert stored and TOKEN not in stored
        kept = await web.put("/api/external/settings", json={"lrclib": True})
        assert kept.json()["listenbrainzTokenSet"] is True
        removed = await web.put("/api/external/settings", json={"listenbrainzToken": ""})
        assert removed.json()["listenbrainzTokenSet"] is False
