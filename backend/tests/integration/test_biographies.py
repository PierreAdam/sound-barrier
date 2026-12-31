"""Biographies: the Wikipedia article of the right artist, and Last.fm with or without the
Pro subscription its API needs. All services are replaced by a fake transport."""

from collections.abc import AsyncIterator
from datetime import timedelta
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import delete, select, update

from app.core.db import Database
from app.external import musicbrainz
from app.models import AlbumInfo, Artist, ArtistInfo, ExternalArtist, ServerSetting
from app.scanner.scanner import run_scan
from app.services import server_settings
from tests.audio import make_track
from tests.integration.conftest import ALL_LASTFM, SubsonicUser, fake_web, signed_in

pytestmark = pytest.mark.integration

KEY = "0123456789abcdef"
GRUNGE = "5b11f4ce-a62d-471e-81fc-a69a8278c7da"
BRITISH = "9282c8b4-ca0b-4c6b-b7e3-4f7762dfc4d6"
OUTSIDE = "2bcf2e02-5bc3-4c76-bf76-41126cb11444"  # never in the library
ARTICLES = {
    GRUNGE: "Nirvana (band)",
    BRITISH: "Nirvana (British band)",
    OUTSIDE: "Ghost (Swedish band)",
}
LASTFM = "ws.audioscrobbler.com"


class FakeServices:
    def __init__(self) -> None:
        self.requests: list[httpx.Request] = []
        self.pro = True  # the key's owner has a Pro subscription
        self.lastfm_biography = "Grunge, says Last.fm."
        self.wikipedia_down = False
        self.found_by_name: list[str] = []  # MusicBrainz ids

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        host, params = request.url.host, request.url.params
        if host == LASTFM:
            return self._lastfm(params)
        if host == "www.wikidata.org":
            if self.wikipedia_down:
                return httpx.Response(429)
            if params["action"] == "query":
                mbid = params["srsearch"].removeprefix("haswbstatement:P434=")
                found = [{"title": f"Q-{mbid}"}] if mbid in ARTICLES else []
                return httpx.Response(200, json={"query": {"search": found}})
            mbid = params["ids"].removeprefix("Q-")
            links = {"enwiki": {"title": ARTICLES[mbid]}}
            return httpx.Response(200, json={"entities": {params["ids"]: {"sitelinks": links}}})
        if host == "en.wikipedia.org":
            title = params["titles"]
            page = {
                "extract": f"About {title}.\nMore about it.",
                "canonicalurl": "https://en.wikipedia.org/wiki/" + title.replace(" ", "_"),
            }
            return httpx.Response(200, json={"query": {"pages": [page]}})
        if host == "musicbrainz.org":
            if request.url.path == "/ws/2/artist":
                artists = [{"id": i, "name": "Nirvana", "score": 100} for i in self.found_by_name]
                return httpx.Response(200, json={"artists": artists})
            if request.url.path == "/ws/2/release-group":
                title = "Nevermind" if params["artist"] == GRUNGE else "All of Us"
                groups = [{"id": GRUNGE, "title": title, "primary-type": "Album"}]
                return httpx.Response(200, json={"release-groups": groups})
            return httpx.Response(200, json={"id": BRITISH, "name": "Nirvana"})
        return httpx.Response(200, json={"data": []})  # Deezer: no picture

    def _lastfm(self, params: httpx.QueryParams) -> httpx.Response:
        if not self.pro:
            message = (
                "Pro Required - The owner of this API key must have an active Pro subscription"
            )
            return httpx.Response(403, json={"error": 33, "message": message})
        if params["method"] == "artist.getInfo":
            text = self.lastfm_biography
            artist = {
                "name": "Nirvana",
                "url": "https://www.last.fm/music/Nirvana",
                "bio": {"summary": text, "content": text},
                "similar": {"artist": [{"name": "Mudhoney"}]},
            }
            return httpx.Response(200, json={"artist": artist})
        if params["method"] == "album.getInfo":
            return httpx.Response(200, json={"album": {"wiki": {"content": "Notes."}}})
        tracks = [{"name": "Breed", "listeners": "10"}]
        return httpx.Response(200, json={"toptracks": {"track": tracks}})

    def count(self, *hosts: str) -> int:
        return sum(1 for r in self.requests if r.url.host in hosts)

    @property
    def wikipedia(self) -> int:
        return self.count("www.wikidata.org", "en.wikipedia.org")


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
    keys = (server_settings.EXTERNAL_SERVICES_KEY, server_settings.LASTFM_STATUS_KEY)
    async with db.session() as session:
        await session.execute(delete(ServerSetting).where(ServerSetting.key.in_(keys)))
        for table in (ExternalArtist, ArtistInfo, AlbumInfo):
            await session.execute(delete(table))
        await session.commit()


async def _nirvana(db: Database, library: Path, **tags: str) -> str:
    """Nirvana with "Nevermind" in the library; its id."""
    make_track(
        library / "Nirvana" / "Nevermind" / "01 - Breed",
        title="Breed",
        artist="Nirvana",
        albumartist="Nirvana",
        album="Nevermind",
        **tags,
    )
    await run_scan(db)
    async with db.session() as session:
        return str(await session.scalar(select(Artist.id).where(Artist.name == "Nirvana")))


def _tagged(mbid: str) -> dict[str, str]:
    return {"musicbrainz_artistid": mbid, "musicbrainz_albumartistid": mbid}


async def _info(web: AsyncClient, artist_id: str) -> dict[str, Any]:
    response = await web.get(f"/api/artists/{artist_id}/info")
    assert response.status_code == 200, response.text
    return response.json()


async def _set(web: AsyncClient, **settings: Any) -> dict[str, Any]:
    response = await web.put("/api/external/settings", json=settings)
    assert response.status_code == 200, response.text
    return response.json()


async def _age(db: Database) -> None:
    """The cached information gets old (not what Last.fm said about the key)."""
    async with db.session() as session:
        old = ArtistInfo.info_fetched_at - timedelta(days=31)
        await session.execute(update(ArtistInfo).values(info_fetched_at=old))
        await session.commit()


async def test_article_of_the_tagged_artist(
    app: FastAPI,
    user: SubsonicUser,
    client: AsyncClient,
    services: FakeServices,
    db: Database,
    library: Path,
) -> None:
    artist_id = await _nirvana(db, library, **_tagged(BRITISH))
    async with signed_in(app, user) as web:
        info = await _info(web, artist_id)
        assert info["summary"] == "About Nirvana (British band)."
        assert info["biography"] == "About Nirvana (British band).\n\nMore about it."
        assert info["biographySource"] == "wikipedia"
        assert info["biographyUrl"] == "https://en.wikipedia.org/wiki/Nirvana_(British_band)"
        assert (info["similar"], info["topTracks"], info["lastfmUrl"]) == ([], [], None)
        # The id is in the tags: no search by name. Then cached.
        assert services.count("musicbrainz.org", LASTFM) == 0
        before = len(services.requests)
        assert await _info(web, artist_id) == info
        assert len(services.requests) == before

    # The apps only show the text: the credit is in it.
    data = (await client.get("/rest/getArtistInfo2", params=user.params(id=artist_id))).json()
    found = data["subsonic-response"]["artistInfo2"]
    assert found["biography"].startswith("About Nirvana (British band).")
    assert found["biography"].endswith(f"From Wikipedia (CC BY-SA 4.0): {info['biographyUrl']}")
    assert "lastFmUrl" not in found


async def test_artist_found_by_name_needs_a_common_album(
    app: FastAPI,
    admin: SubsonicUser,
    services: FakeServices,
    db: Database,
    library: Path,
) -> None:
    artist_id = await _nirvana(db, library)
    services.found_by_name = [BRITISH]  # the only one found, but not ours
    async with signed_in(app, admin) as web:
        info = await _info(web, artist_id)
        assert (info["biography"], info["biographySource"]) == (None, None)
        assert services.wikipedia == 0

        # An admin links the right one: its article shows on the next visit.
        await web.put(f"/api/artists/{artist_id}/musicbrainz", json={"mbid": GRUNGE})
        assert (await _info(web, artist_id))["summary"] == "About Nirvana (band)."


async def test_artist_found_by_name_with_a_common_album(
    app: FastAPI, admin: SubsonicUser, services: FakeServices, db: Database, library: Path
) -> None:
    artist_id = await _nirvana(db, library)
    services.found_by_name = [GRUNGE]
    async with signed_in(app, admin) as web:
        assert (await _info(web, artist_id))["summary"] == "About Nirvana (band)."


async def test_wikipedia_off_or_down(
    app: FastAPI,
    admin: SubsonicUser,
    user: SubsonicUser,
    services: FakeServices,
    db: Database,
    library: Path,
) -> None:
    artist_id = await _nirvana(db, library, **_tagged(GRUNGE))
    async with signed_in(app, admin) as web:
        assert (await _set(web, biographySource="none"))["biographySource"] == "none"
        assert (await _info(web, artist_id))["biography"] is None
        assert services.wikipedia == 0

        assert (await _set(web, biographySource="wikipedia"))["biographySource"] == "wikipedia"
        services.wikipedia_down = True
        info = await _info(web, artist_id)
        assert (info["biography"], info["error"]) == (None, "Wikidata error (HTTP 429)")
        services.wikipedia_down = False
        refreshed = (await web.post(f"/api/artists/{artist_id}/info/refresh")).json()
        assert refreshed["error"] is None and refreshed["biography"]
        # A failure later keeps what is known.
        services.wikipedia_down = True
        kept = (await web.post(f"/api/artists/{artist_id}/info/refresh")).json()
        assert kept["biography"] == refreshed["biography"] and kept["error"]
    async with signed_in(app, user) as web:
        assert (await _info(web, artist_id))["error"] is None  # for admins


async def test_only_the_chosen_source_is_used(
    app: FastAPI, admin: SubsonicUser, services: FakeServices, db: Database, library: Path
) -> None:
    artist_id = await _nirvana(db, library, **_tagged(GRUNGE))
    async with signed_in(app, admin) as web:
        settings = await _set(web, lastfmKey=KEY)  # not chosen: not asked
        checked = services.count(LASTFM)
        assert (await _info(web, artist_id))["biographySource"] == "wikipedia"
        assert services.count(LASTFM) == checked
        asked = services.wikipedia
        await _set(web, **ALL_LASTFM)
        assert (settings["lastfmKeySet"], settings["lastfmProRequired"]) == (True, False)
        info = await _info(web, artist_id)
        assert (info["summary"], info["biographySource"]) == ("Grunge, says Last.fm.", "lastfm")
        assert info["biographyUrl"] == "https://www.last.fm/music/Nirvana"
        # Last.fm has no text: there is no biography, Wikipedia is not asked instead.
        services.lastfm_biography = ""
        info = (await web.post(f"/api/artists/{artist_id}/info/refresh")).json()
        assert (info["biography"], info["biographySource"]) == (None, None)
        assert services.wikipedia == asked
        assert [s["name"] for s in info["similar"]] == ["Mudhoney"]


async def test_key_without_pro_is_not_saved(
    app: FastAPI, admin: SubsonicUser, services: FakeServices
) -> None:
    services.pro = False
    async with signed_in(app, admin) as web:
        refused = await web.put("/api/external/settings", json={"lastfmKey": KEY})
        assert refused.status_code == 400
        assert "Pro subscription" in refused.json()["detail"]
        assert (await web.get("/api/external/settings")).json()["lastfmKeySet"] is False


async def test_pro_subscription_ends_and_comes_back(
    app: FastAPI,
    admin: SubsonicUser,
    client: AsyncClient,
    services: FakeServices,
    db: Database,
    library: Path,
) -> None:
    artist_id = await _nirvana(db, library, **_tagged(GRUNGE))

    async def notes() -> str | None:
        params = admin.params(id=artist_id)
        artist = (await client.get("/rest/getArtist", params=params)).json()
        album = artist["subsonic-response"]["artist"]["album"][0]["id"]
        found = (await client.get("/rest/getAlbumInfo2", params=admin.params(id=album))).json()
        return found["subsonic-response"]["albumInfo"].get("notes")

    async with signed_in(app, admin) as web:
        await _set(web, lastfmKey=KEY, **ALL_LASTFM)
        await _info(web, artist_id)
        assert await notes() == "Notes."

        services.pro = False
        await _age(db)
        before = services.count(LASTFM)
        info = await _info(web, artist_id)
        assert services.count(LASTFM) == before + 1
        # No raw error; what was fetched before still shows.
        assert (info["error"], info["biographySource"]) == (None, "lastfm")
        assert [s["name"] for s in info["similar"]] == ["Mudhoney"]
        assert [t["title"] for t in info["topTracks"]] == ["Breed"]
        assert await notes() == "Notes."
        settings = (await web.get("/api/external/settings")).json()
        assert (settings["lastfmKeySet"], settings["lastfmProRequired"]) == (True, True)

        # Last.fm is not asked again for each page...
        await _info(web, artist_id)
        await web.get("/api/external-artists", params={"name": "Mudhoney"})
        assert services.count(LASTFM) == before + 1

        # ...but Refresh asks it, and it works again once the account is Pro.
        services.pro = True
        info = (await web.post(f"/api/artists/{artist_id}/info/refresh")).json()
        assert info["biographySource"] == "lastfm"
        assert (await web.get("/api/external/settings")).json()["lastfmProRequired"] is False

        # Album notes off: not even the ones fetched before.
        await _set(web, albumNotesSource="none")
        assert await notes() is None


async def test_artist_outside_the_library(
    app: FastAPI, user: SubsonicUser, services: FakeServices
) -> None:
    async with signed_in(app, user) as web:
        # Only a name: it may be another artist's, no article.
        params = {"name": "Ghost"}
        found = (await web.get("/api/external-artists", params=params)).json()
        assert found["libraryArtistId"] is None and found["id"]
        assert (found["biography"], services.wikipedia) == (None, 0)
        # With the id (as in the links of similar artists).
        params["mbid"] = OUTSIDE
        found = (await web.get("/api/external-artists", params=params)).json()
        assert found["summary"] == "About Ghost (Swedish band)."
        assert found["biographyUrl"] == "https://en.wikipedia.org/wiki/Ghost_(Swedish_band)"
        albums = (await web.get(f"/api/external-artists/{found['id']}/discography")).json()
        assert [g["title"] for g in albums["releaseGroups"]] == ["All of Us"]
