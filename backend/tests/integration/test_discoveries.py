"""Similar artists and top songs from ListenBrainz, alone or next to Last.fm. All services
are replaced by a fake transport."""

from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import delete, select

from app.core.db import Database
from app.external import listenbrainz, musicbrainz
from app.models import Artist, ArtistInfo, ExternalArtist, ServerSetting
from app.scanner.scanner import run_scan
from app.services import artist_info, server_settings
from tests.audio import make_track
from tests.integration.conftest import ALL_LASTFM, SubsonicUser, fake_web, signed_in

pytestmark = pytest.mark.integration

TOKEN, KEY = "11111111-2222-3333-4444-555555555555", "0123456789abcdef"
WOLF = "3ef77bdc-b1ce-4e44-aa4b-acfa763c5284"
TANK = "39a31de6-763d-48b6-a45c-f7cfad58ffd8"  # in the library too
OUTSIDE = "2bcf2e02-5bc3-4c76-bf76-41126cb11499"  # never in the library
API, LABS, LASTFM = "api.listenbrainz.org", "labs.api.listenbrainz.org", "ws.audioscrobbler.com"


class FakeServices:
    def __init__(self) -> None:
        self.requests: list[httpx.Request] = []
        similar = [{"name": "Tankwolf", "artist_mbid": TANK}] + [
            {"name": f"Band {n}", "artist_mbid": OUTSIDE[:-2] + f"{n:02}"} for n in range(40)
        ]
        songs = _songs("Blood", "Blood - 2025 Remastered", "Armenia")
        # Sorted by plays, not by listeners.
        self.songs = httpx.Response(200, json=songs[2:] + songs[:2])
        # The library's one is far down the list.
        self.similar = httpx.Response(200, json=similar[1:31] + similar[:1] + similar[31:])
        self.lastfm = True
        self.found_by_name: list[str] = []  # MusicBrainz ids

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        host, params = request.url.host, request.url.params
        if host == API:
            if request.headers["Authorization"] != f"Token {TOKEN}":
                return httpx.Response(200, json={"valid": False})
            if request.url.path == "/1/validate-token":
                return httpx.Response(200, json={"valid": True, "user_name": "listener"})
            return self.songs
        if host == LABS:
            return self.similar
        if host == LASTFM:
            if not self.lastfm:
                return httpx.Response(403, json={"error": 33, "message": "Pro Required"})
            if params["method"] == "artist.getInfo":
                url = "https://www.last.fm/music/Moonwolf"
                artist = {"name": "Moonwolf", "url": url, "similar": {"artist": [{"name": "X"}]}}
                return httpx.Response(200, json={"artist": artist})
            return httpx.Response(
                200, json={"toptracks": {"track": [{"name": "Armenia", "listeners": "10"}]}}
            )
        if host == "musicbrainz.org":
            if request.url.path == "/ws/2/artist":
                artists = [{"id": i, "name": "Moonwolf", "score": 100} for i in self.found_by_name]
                return httpx.Response(200, json={"artists": artists})
            empty: dict[str, Any] = {"release-groups": [], "recordings": []}
            return httpx.Response(200, json=empty | {"id": WOLF, "name": "Moonwolf"})
        return httpx.Response(200, json={"data": []})  # Deezer: nothing

    def count(self, *hosts: str) -> int:
        return sum(1 for r in self.requests if r.url.host in hosts)


def _songs(*titles: str) -> list[dict[str, Any]]:
    return [
        {"recording_name": t, "total_user_count": 100 - n, "total_listen_count": 1000 - n}
        for n, t in enumerate(titles)
    ]


@pytest.fixture
async def services(
    app: FastAPI, db: Database, monkeypatch: pytest.MonkeyPatch
) -> AsyncIterator[FakeServices]:
    for limiter in (musicbrainz.LIMITER, listenbrainz.LIMITER):
        monkeypatch.setattr(limiter, "interval", 0)
    fake = FakeServices()
    real = app.state.http
    app.state.http = fake_web(app, fake.handle)
    yield fake
    await app.state.http.aclose()
    app.state.http = real
    keys = (server_settings.EXTERNAL_SERVICES_KEY, server_settings.LASTFM_STATUS_KEY)
    async with db.session() as session:
        await session.execute(delete(ServerSetting).where(ServerSetting.key.in_(keys)))
        for table in (ExternalArtist, ArtistInfo):
            await session.execute(delete(table))
        await session.commit()


async def _library(db: Database, library: Path, **tags: str) -> str:
    """Moonwolf and Tankwolf, a song each; Moonwolf's id."""
    for name, title, extra in (
        ("Moonwolf", "Armenia", tags),
        ("Tankwolf", "Bismarck", _tagged(TANK)),
    ):
        make_track(
            library / name / f"{name} One" / f"01 - {title}",
            title=title,
            artist=name,
            albumartist=name,
            album=f"{name} One",
            **extra,
        )
    await run_scan(db)
    async with db.session() as session:
        return str(await session.scalar(select(Artist.id).where(Artist.name == "Moonwolf")))


def _tagged(mbid: str) -> dict[str, str]:
    return {"musicbrainz_artistid": mbid, "musicbrainz_albumartistid": mbid}


async def _get(web: AsyncClient, url: str, **params: Any) -> Any:
    response = await web.get(url, params=params)
    assert response.status_code == 200, response.text
    return response.json()


async def _set(web: AsyncClient, **settings: Any) -> None:
    body = {"biographySource": "none", "pictureSource": "none"} | settings
    response = await web.put("/api/external/settings", json=body)
    assert response.status_code == 200, response.text


async def test_library_artist(
    app: FastAPI,
    admin: SubsonicUser,
    client: AsyncClient,
    services: FakeServices,
    db: Database,
    library: Path,
) -> None:
    artist_id = await _library(db, library, **_tagged(WOLF))
    url = f"/api/artists/{artist_id}/info"
    async with signed_in(app, admin) as web:
        await _set(web)
        info = await _get(web, url)
        assert (info["similar"], info["topTracks"], info["similarCredit"]) == ([], [], None)
        assert services.count(API, LABS) == 0  # no token: not asked

        await _set(web, listenbrainzToken=TOKEN)
        info = await _get(web, url)
        credit = {"source": "listenbrainz", "url": f"https://listenbrainz.org/artist/{WOLF}/"}
        assert info["similarCredit"] == info["topTracksCredit"] == credit
        # A remaster is the same song; the library's song is known.
        assert [(t["title"], t["listeners"]) for t in info["topTracks"]] == [
            ("Blood", 100),
            ("Armenia", 98),
        ]
        assert [s["song"]["title"] for s in info["topSongs"]] == ["Armenia"]
        # The first ones, and the library's further down.
        similar = info["similar"]
        assert len(similar) == artist_info.SIMILAR_SHOWN + 1
        assert (similar[-1]["name"], similar[-1]["id"] is not None) == ("Tankwolf", True)
        assert similar[0]["mbid"] == OUTSIDE[:-2] + "00"
        assert info["error"] is None

        # Cached; the songs can be previewed, others cannot.
        before = services.count(API, LABS)
        await _get(web, url)
        assert services.count(API, LABS) == before
        await _get(web, f"/api/artists/{artist_id}/preview", title="Blood")
        await _get(web, f"/api/artists/{artist_id}/preview", title="Anything else")
        assert services.count("api.deezer.com") == 1

        # The apps: an instant mix with the similar artist of the library.
        params = admin.params(id=artist_id)
        mix = (await client.get("/rest/getSimilarSongs2", params=params)).json()
        titles = {s["title"] for s in mix["subsonic-response"]["similarSongs2"]["song"]}
        assert titles == {"Armenia", "Bismarck"}

        await _set(web, listenbrainzToken="")
        assert (await _get(web, url))["similar"] == []


async def test_only_when_sure_of_the_artist(
    app: FastAPI, admin: SubsonicUser, services: FakeServices, db: Database, library: Path
) -> None:
    artist_id = await _library(db, library)
    services.found_by_name = [OUTSIDE]  # a namesake: no album in common
    async with signed_in(app, admin) as web:
        await _set(web, listenbrainzToken=TOKEN)
        checked = services.count(API)
        info = await _get(web, f"/api/artists/{artist_id}/info")
        assert (info["similar"], info["topTracks"], info["error"]) == ([], [], None)
        assert services.count(API, LABS) == checked

        linked = await web.put(f"/api/artists/{artist_id}/musicbrainz", json={"mbid": WOLF})
        assert linked.status_code == 200, linked.text
        assert (await _get(web, f"/api/artists/{artist_id}/info"))["topTracks"]


async def test_failures(
    app: FastAPI, admin: SubsonicUser, services: FakeServices, db: Database, library: Path
) -> None:
    artist_id = await _library(db, library, **_tagged(WOLF))
    url = f"/api/artists/{artist_id}/info"
    working = services.similar
    async with signed_in(app, admin) as web:
        await _set(web, listenbrainzToken=TOKEN)
        # Asked to slow down: asked again at the next visit.
        services.songs, songs = httpx.Response(429), services.songs
        assert (await _get(web, url))["topTracks"] == []
        # One of the two fails: the other one shows.
        services.songs, services.similar = songs, httpx.Response(500)
        info = await _get(web, url)
        assert info["topTracks"] and not info["similar"]
        assert info["error"] == "ListenBrainz error (HTTP 500)"
        services.similar = working
        assert (await _get(web, url))["similar"] == []  # not asked again right away
        await _set(web, listenbrainzToken=TOKEN)  # but it is after a new token
        info = await _get(web, url)
        assert info["similar"] and info["error"] is None
        # A failure later keeps what is known.
        services.songs = services.similar = httpx.Response(500)
        kept = (await web.post(f"{url}/refresh")).json()
        assert kept["similar"] == info["similar"] and kept["topTracks"] == info["topTracks"]


async def test_each_list_from_its_source(
    app: FastAPI, admin: SubsonicUser, services: FakeServices, db: Database, library: Path
) -> None:
    artist_id = await _library(db, library, **_tagged(WOLF))
    url = f"/api/artists/{artist_id}/info"
    async with signed_in(app, admin) as web:
        await _set(web, **ALL_LASTFM, listenbrainzToken=TOKEN, lastfmKey=KEY)
        checked = services.count(API)
        info = await _get(web, url)
        assert info["similarCredit"]["source"] == info["topTracksCredit"]["source"] == "lastfm"
        assert services.count(API, LABS) == checked  # not chosen: not asked

        await _set(web, topSongsSource="listenbrainz")
        info = await _get(web, url)
        assert info["similarCredit"]["source"] == "lastfm"
        assert info["topTracksCredit"]["source"] == "listenbrainz"
        assert info["topTracks"][0]["title"] == "Blood"

        # Nothing at the chosen source: nothing shown, whatever the other one says.
        services.songs = httpx.Response(200, json=[])
        info = (await web.post(f"{url}/refresh")).json()
        assert (info["topTracks"], info["topTracksCredit"]) == ([], None)

        await _set(web, similarSource="none", topSongsSource="none")
        before = len(services.requests)
        info = (await web.post(f"{url}/refresh")).json()
        assert (info["similar"], info["topTracks"]) == ([], [])
        assert len(services.requests) == before


async def test_artist_outside_the_library(
    app: FastAPI, admin: SubsonicUser, services: FakeServices
) -> None:
    url = "/api/external-artists"
    async with signed_in(app, admin) as web:
        await _set(web, listenbrainzToken=TOKEN)
        found = await _get(web, url, name="Farwolf")  # only a name
        assert (found["similar"], found["topTracks"]) == ([], [])
        found = await _get(web, url, name="Farwolf", mbid=OUTSIDE)
        assert [t["title"] for t in found["topTracks"]] == ["Blood", "Armenia"]
        assert found["topTracks"][0]["playcount"] == 1000
        assert found["topTracksCredit"]["source"] == "listenbrainz"
        assert len(found["similar"]) >= artist_info.SIMILAR_SHOWN
        albums = await _get(web, f"{url}/{found['id']}/track-albums")
        assert [a["title"] for a in albums] == ["Blood", "Armenia"]
        await _get(web, f"{url}/{found['id']}/preview", title="Armenia")
        assert services.count("api.deezer.com") == 1
