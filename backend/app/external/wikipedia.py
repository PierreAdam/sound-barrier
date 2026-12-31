"""Wikipedia (no key): the introduction of an artist's article, as a biography.

The article is never searched by name ("Nirvana" is a Buddhist concept first, then two
bands): Wikidata, the database behind Wikipedia, knows the MusicBrainz id of artists
(property P434) and the exact article about each.

Wikipedia's texts are licensed CC BY-SA: whatever shows them must credit Wikipedia and link
to the article.
"""

import re
from dataclasses import dataclass
from typing import Any

import httpx

from app.external import ExternalServiceError
from app.external.musicbrainz import parse_mbid

WIKIDATA_URL = "https://www.wikidata.org/w/api.php"
WIKIPEDIA_URL = "https://en.wikipedia.org/w/api.php"
SITE = "enwiki"
LICENSE = "CC BY-SA 4.0"

_PARAGRAPHS = re.compile(r"\s*\n\s*")


@dataclass
class Article:
    url: str
    text: str  # the introduction, plain text, paragraphs separated by an empty line


async def _get(http: httpx.AsyncClient, url: str, **params: str) -> dict[str, Any]:
    service = "Wikidata" if url == WIKIDATA_URL else "Wikipedia"
    query = {"format": "json", "formatversion": "2", **params}
    try:
        response = await http.get(url, params=query)
    except httpx.HTTPError as error:
        raise ExternalServiceError(f"{service} is not reachable: {error}") from error
    if response.status_code != 200:
        raise ExternalServiceError(f"{service} error (HTTP {response.status_code})")
    try:
        data: dict[str, Any] = response.json()
    except ValueError as error:
        raise ExternalServiceError(f"Invalid answer from {service}") from error
    if "error" in data:
        failure: dict[str, Any] = data["error"]
        raise ExternalServiceError(f"{service} error: {failure.get('info', '')}")
    return data


async def _article_title(http: httpx.AsyncClient, mbid: str) -> str | None:
    """The title of the article about the artist with this MusicBrainz id; None when there
    is none, or when Wikidata gives this id to artists with different articles."""
    found = await _get(
        http, WIKIDATA_URL, action="query", list="search", srsearch=f"haswbstatement:P434={mbid}"
    )
    results: list[dict[str, Any]] = found.get("query", {}).get("search") or []
    if not results:
        return None
    data = await _get(
        http,
        WIKIDATA_URL,
        action="wbgetentities",
        ids="|".join(str(r["title"]) for r in results),
        props="sitelinks",
        sitefilter=SITE,
    )
    entities: dict[str, dict[str, Any]] = data.get("entities") or {}
    titles: set[str] = set()
    for entity in entities.values():
        links: dict[str, dict[str, Any]] = entity.get("sitelinks") or {}
        if SITE in links:
            titles.add(str(links[SITE]["title"]))
    return titles.pop() if len(titles) == 1 else None


async def artist_article(http: httpx.AsyncClient, mbid: str) -> Article | None:
    """The introduction of the article about the artist with this MusicBrainz id, None if
    Wikipedia has none."""
    artist = parse_mbid(mbid)
    title = await _article_title(http, artist) if artist else None
    if title is None:
        return None
    data = await _get(
        http,
        WIKIPEDIA_URL,
        action="query",
        prop="extracts|info",
        exintro="1",
        explaintext="1",
        inprop="url",
        redirects="1",
        titles=title,
    )
    pages: list[dict[str, Any]] = data.get("query", {}).get("pages") or []
    page = pages[0] if pages else {}
    text = _PARAGRAPHS.sub("\n\n", str(page.get("extract") or "").strip())
    url = page.get("canonicalurl") or page.get("fullurl")
    return Article(str(url), text) if text and url else None
