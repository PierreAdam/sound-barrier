"""The Wikipedia client: the article is the one of the MusicBrainz id, or none."""

from collections.abc import Callable

import httpx
import pytest

from app.external import ExternalServiceError, wikipedia

MBID = "5b11f4ce-a62d-471e-81fc-a69a8278c7da"


def _web(
    entities: dict[str, str | None], requests: list[httpx.Request] | None = None
) -> Callable[[httpx.Request], httpx.Response]:
    """Wikidata entities with this MusicBrainz id -> their English article."""

    def handle(request: httpx.Request) -> httpx.Response:
        if requests is not None:
            requests.append(request)
        params = request.url.params
        if params.get("list") == "search":
            assert params["srsearch"] == f"haswbstatement:P434={MBID}"
            return httpx.Response(
                200, json={"query": {"search": [{"title": id_} for id_ in entities]}}
            )
        if params["action"] == "wbgetentities":
            found = {
                id_: {"sitelinks": {"enwiki": {"title": title}} if title else {}}
                for id_, title in entities.items()
            }
            return httpx.Response(200, json={"entities": found})
        page = {
            "title": params["titles"],
            "extract": "An American band.\nThey were loud.\n",
            "canonicalurl": "https://en.wikipedia.org/wiki/Nirvana_(band)",
        }
        return httpx.Response(200, json={"query": {"pages": [page]}})

    return handle


async def _article(
    handle: Callable[[httpx.Request], httpx.Response], mbid: str = MBID
) -> wikipedia.Article | None:
    async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as http:
        return await wikipedia.artist_article(http, mbid)


async def test_article_of_the_id() -> None:
    requests: list[httpx.Request] = []
    article = await _article(_web({"Q11649": "Nirvana (band)"}, requests))
    assert article == wikipedia.Article(
        "https://en.wikipedia.org/wiki/Nirvana_(band)", "An American band.\n\nThey were loud."
    )
    assert requests[-1].url.params["titles"] == "Nirvana (band)"


@pytest.mark.parametrize(
    "entities",
    [
        {},  # Wikidata does not know the id
        {"Q1": None},  # no English article
        {"Q1": "Nirvana (band)", "Q2": "Nirvana (British band)"},  # which one?
    ],
)
async def test_no_article_when_not_sure(entities: dict[str, str | None]) -> None:
    assert await _article(_web(entities)) is None


async def test_duplicate_entity_without_article() -> None:
    assert await _article(_web({"Q1": None, "Q2": "Nirvana (band)"})) is not None


async def test_invalid_id_is_not_asked() -> None:
    requests: list[httpx.Request] = []
    assert await _article(_web({}, requests), "not an id") is None
    assert requests == []


@pytest.mark.parametrize(
    "answer",
    [
        httpx.Response(429),
        httpx.Response(200, text="<html>"),
        httpx.Response(200, json={"error": {"code": "maxlag", "info": "Waiting"}}),
    ],
)
async def test_failures(answer: httpx.Response) -> None:
    def handle(_: httpx.Request) -> httpx.Response:
        return answer

    with pytest.raises(ExternalServiceError):
        await _article(handle)
