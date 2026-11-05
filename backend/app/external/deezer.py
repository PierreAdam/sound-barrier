"""Deezer's public API (no key): 30-second previews of songs.

Preview links are signed and expire after a few hours, so they are looked up when the
song is played and never stored; the audio goes from Deezer to the browser directly.
"""

import re
from typing import Any

import httpx

from app.core.text import normalize, song_title, title_key
from app.external import ExternalServiceError

SEARCH_URL = "https://api.deezer.com/search/track"


def _words(value: str) -> list[str]:
    return normalize(re.sub(r"[^\w\s]", " ", value)).split()


async def preview(http: httpx.AsyncClient, artist: str, title: str) -> str | None:
    """The preview link of this song (the same title by this artist), None if Deezer has
    none."""
    # A plain search: Deezer's "artist:... track:..." syntax finds nothing for this
    # endpoint. The results are checked below (same artist, same title).
    query = f"{artist} {song_title(title)}"
    try:
        response = await http.get(SEARCH_URL, params={"q": query, "limit": "10"})
        results: list[dict[str, Any]] = response.json().get("data") or []
    except (httpx.HTTPError, ValueError, AttributeError) as error:
        raise ExternalServiceError(f"Deezer is not reachable: {error}") from error
    wanted_artist, wanted_title = _words(artist), title_key(title)
    for exact in (True, False):  # the same title first, else a version of it ("Live")
        for result in results:
            found_artist: dict[str, Any] = result.get("artist") or {}
            if _words(str(found_artist.get("name") or "")) != wanted_artist:
                continue
            found_title = title_key(str(result.get("title") or ""))
            same = found_title == wanted_title
            if not (same if exact else found_title.startswith(wanted_title)):
                continue
            link = result.get("preview")
            if isinstance(link, str) and link.startswith("https://"):
                return link
    return None
