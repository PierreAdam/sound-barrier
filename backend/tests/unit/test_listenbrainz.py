"""The ListenBrainz client: top songs and similar artists of a MusicBrainz artist id."""

from collections.abc import Callable
from typing import Any

import httpx
import pytest

from app.external import ExternalServiceError, listenbrainz

MBID = "3ef77bdc-b1ce-4e44-aa4b-acfa763c5284"
OTHER = "39a31de6-763d-48b6-a45c-f7cfad58ffd8"


@pytest.fixture(autouse=True)
def _no_wait(monkeypatch: pytest.MonkeyPatch) -> None:  # pyright: ignore[reportUnusedFunction]
    monkeypatch.setattr(listenbrainz.LIMITER, "interval", 0)


def _client(handle: Callable[[httpx.Request], httpx.Response]) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.MockTransport(handle))


async def test_top_recordings() -> None:
    def handle(request: httpx.Request) -> httpx.Response:
        assert request.url.path == f"/1/popularity/top-recordings-for-artist/{MBID}"
        assert request.headers["Authorization"] == "Token secret"
        rows: list[dict[str, Any]] = [
            {
                "recording_name": "We Drink Your Blood",
                "recording_mbid": OTHER,
                "total_listen_count": 84222,
                "total_user_count": 7382,
            },
            {"recording_name": None, "recording_mbid": OTHER},
            {"recording_name": "New", "recording_mbid": None, "total_listen_count": None},
        ]
        return httpx.Response(200, json=rows)

    async with _client(handle) as http:
        found = await listenbrainz.top_recordings(http, "secret", MBID)
    assert found == [
        listenbrainz.TopRecording("We Drink Your Blood", OTHER, 84222, 7382),
        listenbrainz.TopRecording("New", None, 0, 0),
    ]


async def test_similar_artists() -> None:
    def handle(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "labs.api.listenbrainz.org"
        assert request.url.params["artist_mbids"] == MBID
        assert "Authorization" not in request.headers  # this service needs no token
        rows = [
            {"name": "Sabaton", "artist_mbid": OTHER, "score": 1890},
            {"name": "Powerwolf", "artist_mbid": MBID},
            {"name": "Various Artists", "artist_mbid": listenbrainz.VARIOUS_ARTISTS_MBID},
            {"name": "[unknown]", "artist_mbid": "125ec42a-7229-4250-afc5-e057484327fe"},
        ]
        return httpx.Response(200, json=rows)

    async with _client(handle) as http:
        found = await listenbrainz.similar_artists(http, MBID)
    assert found == [listenbrainz.SimilarArtist("Sabaton", OTHER)]


@pytest.mark.parametrize(
    ("answer", "error"),
    [
        (httpx.Response(401), listenbrainz.InvalidTokenError),
        (httpx.Response(429), listenbrainz.RateLimitedError),
        (httpx.Response(500), ExternalServiceError),
        (httpx.Response(200, text="<html>"), ExternalServiceError),
        (httpx.Response(200, json={"error": "changed"}), ExternalServiceError),
    ],
)
async def test_failures(answer: httpx.Response, error: type[Exception]) -> None:
    async with _client(lambda _: answer) as http:
        with pytest.raises(error):
            await listenbrainz.top_recordings(http, "secret", MBID)
