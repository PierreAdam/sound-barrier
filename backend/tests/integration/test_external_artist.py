"""Artists outside the library: Last.fm, Deezer, MusicBrainz and the Cover Art Archive
replaced by a fake transport."""

from collections.abc import AsyncIterator
from datetime import timedelta
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import delete, select, update

from app.core.db import Database
from app.external import musicbrainz
from app.models import Artist, ArtistInfo, ExternalArtist, ServerSetting
from app.scanner.scanner import run_scan
from app.services import server_settings
from tests.audio import COVER_JPG, album_tracks, make_track
from tests.integration.conftest import ALL_LASTFM, SubsonicUser, fake_web, signed_in

pytestmark = pytest.mark.integration

LASTFM_KEY = "0123456789abcdef"
PORTISHEAD = "8f6bd1e4-fbe1-4f50-aa9b-94c450ec0f11"
DUMMY = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
ROSELAND = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
SOUR_SINGLE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
VARIOUS = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"  # a compilation of other artists
PICTURE_URL = "https://cdn.deezer.test/images/artist/portishead/1000x1000.jpg"
CAA_IMAGE = "https://coverartarchive.org/release/dummy/1-500.jpg"
PREVIEW = "https://cdnt-preview.dzcdn.net/api/1/1/glory-box.mp3?hdnea=exp=1"


def _group(mbid: str, title: str, date: str, primary: str, *secondary: str) -> dict[str, Any]:
    return {
        "id": mbid,
        "title": title,
        "first-release-date": date,
        "primary-type": primary,
        "secondary-types": list(secondary),
    }


def _recording(title: str, *groups: str) -> dict[str, Any]:
    return {"title": title, "releases": [{"release-group": {"id": g}} for g in groups]}


class FakeServices:
    def __init__(self) -> None:
        self.requests: list[httpx.Request] = []

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        url, params = request.url, request.url.params
        if url.host == "ws.audioscrobbler.com":
            if (
                params.get("artist", "").lower() != "portishead"
                and params.get("mbid") != PORTISHEAD
            ):
                return httpx.Response(200, json={"error": 6, "message": "not found"})
            if params["method"] == "artist.getInfo":
                return httpx.Response(200, json=_lastfm_info())
            tracks = [
                ("Sour Times", 900),
                ("Glory Box", 1000),
                ("Glory Box - 2025 Remastered", 500),  # the same song: shown once
                ("Unreleased Song", 10),
            ]
            tracks.sort(key=lambda t: -t[1])
            return httpx.Response(
                200,
                json={
                    "toptracks": {
                        "track": [
                            {"name": t, "listeners": str(n), "playcount": str(n * 5)}
                            for t, n in tracks
                        ]
                    }
                },
            )
        if url.host == "api.deezer.com" and url.path == "/search/artist":
            found = {"name": "Portishead", "picture_xl": PICTURE_URL, "link": "https://dz/1"}
            return httpx.Response(200, json={"data": [found]})
        if url.host == "api.deezer.com" and url.path == "/search/track":
            assert params["q"].startswith("Portishead ")
            if "Glory Box" not in params["q"]:
                return httpx.Response(200, json={"data": []})
            other = {"title": "Glory Box", "artist": {"name": "A Cover Band"}, "preview": "x"}
            found = {"title": "Glory Box", "artist": {"name": "Portishead"}, "preview": PREVIEW}
            return httpx.Response(200, json={"data": [other, found]})
        if url.host == "musicbrainz.org":
            return self._musicbrainz(url.path.removeprefix("/ws/2/"), params)
        if url.host == "coverartarchive.org" and url.path.startswith("/release-group/"):
            image = {"front": True, "image": CAA_IMAGE, "thumbnails": {"500": CAA_IMAGE}}
            return httpx.Response(200, json={"images": [image]})
        if str(url) in (PICTURE_URL, CAA_IMAGE):
            return httpx.Response(
                200, content=COVER_JPG.read_bytes(), headers={"content-type": "image/jpeg"}
            )
        return httpx.Response(404)

    def _musicbrainz(self, path: str, params: httpx.QueryParams) -> httpx.Response:
        if path == "release-group" and params["artist"] == PORTISHEAD:
            groups = [
                _group(ROSELAND, "Roseland NYC Live", "1998", "Album", "Live"),
                _group(SOUR_SINGLE, "Sour Times", "1994", "Single"),
                _group(DUMMY, "Dummy", "1994-08-22", "Album"),
            ]
            return httpx.Response(
                200, json={"release-groups": groups, "release-group-count": len(groups)}
            )
        if path == "artist" and "Portishead" in params["query"]:
            found = [{"id": PORTISHEAD, "name": "Portishead", "score": 100}]
            return httpx.Response(200, json={"artists": found})
        if path == "recording":
            assert f"arid:{PORTISHEAD}" in params["query"]
            if '"Glory Box"' in params["query"]:
                found = [
                    _recording("Glory Box", ROSELAND, VARIOUS),
                    _recording("Glory Box", DUMMY),
                    _recording("Glory Box Reprise", SOUR_SINGLE),  # another song
                ]
            elif '"Sour Times"' in params["query"]:
                found = [_recording("Sour Times", SOUR_SINGLE, DUMMY)]
            else:
                found = []
            return httpx.Response(200, json={"recordings": found})
        return httpx.Response(404)

    def count(self, host: str, path: str = "") -> int:
        return sum(1 for r in self.requests if r.url.host == host and r.url.path.startswith(path))


def _lastfm_info() -> dict[str, Any]:
    return {
        "artist": {
            "name": "Portishead",
            "mbid": PORTISHEAD,
            "url": "https://www.last.fm/music/Portishead",
            "stats": {"listeners": "2400000", "playcount": "1"},
            "bio": {"summary": "A Bristol band.", "content": "A Bristol band, longer."},
            "similar": {
                "artist": [{"name": "Massive Attack"}, {"name": "Tricky", "mbid": PORTISHEAD[::-1]}]
            },
            "tags": {"tag": [{"name": "trip-hop"}, {"name": "electronic"}]},
        }
    }


@pytest.fixture
async def services(
    app: FastAPI, db: Database, monkeypatch: pytest.MonkeyPatch
) -> AsyncIterator[FakeServices]:
    monkeypatch.setattr(musicbrainz.LIMITER, "interval", 0)
    fake = FakeServices()
    real = app.state.http
    app.state.http = fake_web(app, fake.handle)
    yield fake
    await app.state.http.aclose()
    app.state.http = real
    async with db.session() as session:
        await session.execute(
            delete(ServerSetting).where(ServerSetting.key == server_settings.EXTERNAL_SERVICES_KEY)
        )
        await session.execute(delete(ExternalArtist))
        await session.execute(delete(ArtistInfo))
        await session.commit()


@pytest.fixture
async def massive_attack(db: Database, library: Path) -> str:
    album_tracks(library, "Massive Attack", "Mezzanine", 1)
    await run_scan(db)
    async with db.session() as session:
        return str(await session.scalar(select(Artist.id).where(Artist.name == "Massive Attack")))


async def _with_lastfm(app: FastAPI, admin: SubsonicUser) -> None:
    async with signed_in(app, admin) as web:
        assert (
            await web.put("/api/external/settings", json=ALL_LASTFM | {"lastfmKey": LASTFM_KEY})
        ).status_code == 200


async def test_profile(
    app: FastAPI,
    admin: SubsonicUser,
    user: SubsonicUser,
    services: FakeServices,
    massive_attack: str,
) -> None:
    async with signed_in(app, user) as web:
        # Without a Last.fm key: no top songs nor similar artists, but a picture.
        found = (await web.get("/api/external-artists", params={"name": "Portishead"})).json()
        assert (found["lastfmConfigured"], found["topTracks"]) == (False, [])
        assert (found["biography"], found["picture"]["source"]) == (None, "Deezer")
        assert services.count("ws.audioscrobbler.com") == 0

    await _with_lastfm(app, admin)
    async with signed_in(app, user) as web:
        found = (await web.get("/api/external-artists", params={"name": "portishead"})).json()
        assert found["libraryArtistId"] is None
        assert (found["name"], found["listeners"]) == ("Portishead", 2400000)
        assert found["summary"] == "A Bristol band."
        assert found["tags"] == ["trip-hop", "electronic"]
        # Similar artists: in the library (id), or not (mbid, for their own page).
        assert found["similar"] == [
            {"name": "Massive Attack", "id": massive_attack, "mbid": None},
            {"name": "Tricky", "id": None, "mbid": PORTISHEAD[::-1]},
        ]
        assert [(t["title"], t["listeners"]) for t in found["topTracks"]] == [
            ("Glory Box", 1000),
            ("Sour Times", 900),
            ("Unreleased Song", 10),
        ]
        assert found["picture"]["source"] == "Deezer"
        picture = await web.get(found["picture"]["url"])
        assert picture.content == COVER_JPG.read_bytes()

        # Cached: asked again (any spelling), nobody is called.
        before = len(services.requests)
        again = (await web.get("/api/external-artists", params={"name": "Portishead "})).json()
        assert again["id"] == found["id"]
        assert len(services.requests) == before

        # An artist of the library: its own page.
        library = (await web.get("/api/external-artists", params={"name": "massive attack"})).json()
        assert library["libraryArtistId"] == massive_attack
        assert len(services.requests) == before

        unknown = (await web.get("/api/external-artists", params={"name": "Nobody"})).json()
        assert (unknown["summary"], unknown["topTracks"]) == (None, [])


async def test_discography_and_track_albums(
    app: FastAPI, admin: SubsonicUser, user: SubsonicUser, services: FakeServices
) -> None:
    await _with_lastfm(app, admin)
    async with signed_in(app, user) as web:
        artist = (await web.get("/api/external-artists", params={"name": "Portishead"})).json()
        base = f"/api/external-artists/{artist['id']}"

        found = (await web.get(f"{base}/discography")).json()
        # The id comes from Last.fm: no MusicBrainz search.
        assert (found["artistMbid"], found["mbidSource"]) == (PORTISHEAD, "lastfm")
        assert services.count("musicbrainz.org", "/ws/2/artist") == 0
        assert [(c["key"], c["total"], c["missing"]) for c in found["categories"]] == [
            ("album", 1, 1),
            ("album+live", 1, 1),
            ("single", 1, 1),
        ]
        assert all(g["owned"] is None for g in found["releaseGroups"])

        tracks = (await web.get(f"{base}/track-albums")).json()
        albums = {t["title"]: [a["title"] for a in t["albums"]] for t in tracks}
        # The studio album first; groups outside the discography (VARIOUS) and other
        # songs ("Reprise") are left out.
        assert albums == {
            "Glory Box": ["Dummy", "Roseland NYC Live"],
            "Sour Times": ["Dummy", "Sour Times"],
            "Unreleased Song": [],
        }
        searches = services.count("musicbrainz.org", "/ws/2/recording")
        assert searches == 3
        assert (await web.get(f"{base}/track-albums")).json() == tracks
        assert services.count("musicbrainz.org", "/ws/2/recording") == searches  # cached

        cover = await web.get(f"{base}/discography/covers/{DUMMY}")
        assert cover.content == COVER_JPG.read_bytes()
        assert (await web.get(f"{base}/discography/covers/{VARIOUS}")).status_code == 404

        # Album search links: admins only.
        assert (await web.get(f"{base}/discography/{DUMMY}/links")).status_code == 403
    async with signed_in(app, admin) as web:
        found = (await web.get(f"{base}/discography/{DUMMY}/links")).json()
        urls = [link["url"] for plugin in found for link in plugin["links"]]
        assert urls and all("Portishead" in url and "Dummy" in url for url in urls)
        assert (await web.get(f"{base}/discography/{VARIOUS}/links")).status_code == 404


async def test_musicbrainz_disabled(
    app: FastAPI, admin: SubsonicUser, services: FakeServices
) -> None:
    await _with_lastfm(app, admin)
    async with signed_in(app, admin) as web:
        await web.put("/api/external/settings", json={"musicbrainz": False})
        artist = (await web.get("/api/external-artists", params={"name": "Portishead"})).json()
        base = f"/api/external-artists/{artist['id']}"
        assert (await web.get(f"{base}/discography")).json()["enabled"] is False
        tracks = (await web.get(f"{base}/track-albums")).json()
        assert [t["albums"] for t in tracks] == [[], [], []]
    assert services.count("musicbrainz.org") == 0


async def test_previews(app: FastAPI, admin: SubsonicUser, services: FakeServices) -> None:
    await _with_lastfm(app, admin)
    async with signed_in(app, admin) as web:
        artist = (await web.get("/api/external-artists", params={"name": "Portishead"})).json()
        base = f"/api/external-artists/{artist['id']}"
        # The artist's own song (not the cover band's), asked again each time.
        for _ in range(2):
            found = await web.get(f"{base}/preview", params={"title": "Glory Box"})
            assert found.json() == {"url": PREVIEW}
        assert services.count("api.deezer.com", "/search/track") == 2
        none = await web.get(f"{base}/preview", params={"title": "Sour Times"})
        assert none.json() == {"url": None}
        # Only the artist's top songs: not a way to search Deezer for anything.
        other = await web.get(f"{base}/preview", params={"title": "Anything"})
        assert other.json() == {"url": None}
        assert services.count("api.deezer.com", "/search/track") == 3


async def test_old_rows_are_forgotten(
    app: FastAPI, admin: SubsonicUser, services: FakeServices, db: Database
) -> None:
    await _with_lastfm(app, admin)
    async with signed_in(app, admin) as web:
        artist = (await web.get("/api/external-artists", params={"name": "Portishead"})).json()
        async with db.session() as session:
            old = ExternalArtist.viewed_at - timedelta(days=91)
            await session.execute(update(ExternalArtist).values(viewed_at=old))
            await session.commit()
        await web.post("/api/manage/cleanup")
        assert (await web.get(f"/api/external-artists/{artist['id']}/picture")).status_code == 404
    async with db.session() as session:
        assert await session.scalar(select(ExternalArtist.id)) is None


async def test_library_artist_show_all(
    app: FastAPI,
    admin: SubsonicUser,
    user: SubsonicUser,
    services: FakeServices,
    db: Database,
    library: Path,
) -> None:
    """An artist of the library: its top songs it does not have get previews and albums."""
    make_track(
        library / "Portishead" / "Dummy" / "01 - Glory Box",
        title="Glory Box",
        artist="Portishead",
        albumartist="Portishead",
        album="Dummy",
    )
    await run_scan(db)
    async with db.session() as session:
        artist_id = str(await session.scalar(select(Artist.id).where(Artist.name == "Portishead")))
    await _with_lastfm(app, admin)
    async with signed_in(app, user) as web:
        info = (await web.get(f"/api/artists/{artist_id}/info")).json()
        assert [(s["song"]["title"], s["listeners"]) for s in info["topSongs"]] == [
            ("Glory Box", 1000)
        ]
        assert [(t["title"], t["listeners"], bool(t["song"])) for t in info["topTracks"]] == [
            ("Glory Box", 1000, True),
            ("Sour Times", 900, False),
            ("Unreleased Song", 10, False),
        ]

        base = f"/api/artists/{artist_id}"
        found = await web.get(f"{base}/preview", params={"title": "Glory Box"})
        assert found.json() == {"url": PREVIEW}
        other = await web.get(f"{base}/preview", params={"title": "Anything"})
        assert other.json() == {"url": None}

        # Only the songs asked (those not owned), and only top songs.
        titles = ["Sour Times", "Unreleased Song", "Anything"]
        albums = (await web.get(f"{base}/track-albums", params={"title": titles})).json()
        assert [(t["title"], [a["title"] for a in t["albums"]]) for t in albums] == [
            ("Sour Times", ["Dummy", "Sour Times"]),
            ("Unreleased Song", []),
        ]
        searches = services.count("musicbrainz.org", "/ws/2/recording")
        assert searches == 2
        # Cached; a new title is looked up alone.
        titles = ["Sour Times", "Glory Box"]
        await web.get(f"{base}/track-albums", params={"title": titles})
        assert services.count("musicbrainz.org", "/ws/2/recording") == searches + 1
