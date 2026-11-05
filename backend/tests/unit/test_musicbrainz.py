import uuid
from datetime import date

import httpx
import pytest

from app.core.text import song_title, title_key
from app.external import ExternalServiceError, musicbrainz
from app.external.musicbrainz import ReleaseGroup
from app.models import Album
from app.services import discography


def test_category_is_the_type_combination() -> None:
    assert musicbrainz.category("Album", []) == "album"
    assert musicbrainz.category("Album", ["Live", "Compilation"]) == "album+compilation+live"
    assert musicbrainz.category(None, ["Demo"]) == "other+demo"


def test_parse_mbid() -> None:
    mbid = "d4f8c0a2-2c83-4a5e-9f3b-6b3b1f0c2a11"
    assert musicbrainz.parse_mbid(mbid.upper()) == mbid
    assert musicbrainz.parse_mbid(f"https://musicbrainz.org/artist/{mbid}/releases") == mbid
    assert musicbrainz.parse_mbid("Amon Amarth") is None


def test_title_matches_prefer_plain_albums() -> None:
    # A single named like the album: the owned album is the album.
    groups = [
        ReleaseGroup("s", "Berserker", "Single", [], "2019-03-01"),
        ReleaseGroup("a", "Berserker", "Album", [], "2019-05-03"),
    ]

    album = Album(id=uuid.uuid4(), name="Berserker (Deluxe)", artwork_id=None)
    categories, entries = discography.match(groups, [album], {}, date(2026, 1, 1))
    assert [(e.group.mbid, e.owned is not None) for e in entries] == [("a", True), ("s", False)]
    assert [c.key for c in categories] == ["album", "single"]


def test_remasters_are_the_same_song() -> None:
    assert title_key("Zombie - 2025 Remastered") == title_key("Zombie")
    assert title_key("Linger - Remastered 2026") == "linger"
    assert song_title("Dreams - Remaster") == "Dreams"
    assert song_title("Love - Me - Do") == "Love - Me - Do"  # a dash alone stays


def test_album_order_puts_the_original_album_first() -> None:
    groups = [
        ReleaseGroup("live", "Live", "Album", ["Live"], "1999"),
        ReleaseGroup("single", "Zombie", "Single", [], "1994-09"),
        ReleaseGroup("album", "No Need to Argue", "Album", [], "1994-10"),
        ReleaseGroup("best", "Best Of", "Album", ["Compilation"], "2002"),
    ]
    ordered = sorted(groups, key=discography.album_order)
    assert [g.mbid for g in ordered] == ["album", "single", "live", "best"]


async def test_busy_answers_are_tried_again(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(musicbrainz.LIMITER, "interval", 0)
    answers = [httpx.Response(503), httpx.Response(200, json={"recordings": []})]
    async with httpx.AsyncClient(transport=httpx.MockTransport(lambda _: answers.pop(0))) as http:
        assert await musicbrainz.search_recordings(http, "id", "Zombie") == []
    busy = httpx.MockTransport(lambda _: httpx.Response(503))
    async with httpx.AsyncClient(transport=busy) as http:
        with pytest.raises(ExternalServiceError, match="busy"):
            await musicbrainz.search_recordings(http, "id", "Zombie")
