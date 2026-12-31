"""ListenBrainz (listenbrainz.org, by the MetaBrainz foundation like MusicBrainz): checks a
user token, submits listens, and tells an artist's top songs and similar artists. A token is
free, on the settings page of an account.

At most one request per second per application: every call goes through `LIMITER`.
"""

from dataclasses import dataclass
from typing import Any, Literal, cast

import httpx

from app.external import ExternalServiceError
from app.external.musicbrainz import RateLimiter

API_URL = "https://api.listenbrainz.org/1"
# What listenbrainz.org's own artist pages use for "Similar artists": an experimental service,
# not part of the documented API (it may change). Needs no token.
SIMILAR_URL = "https://labs.api.listenbrainz.org/similar-artists/json"
SIMILAR_ALGORITHM = (
    "session_based_days_7500_session_300_contribution_5_threshold_10_limit_100_filter_True_skip_30"
)
VARIOUS_ARTISTS_MBID = "89ad4ac3-39f7-470e-963a-56509c546377"
MAX_BATCH = 100  # listens per request (ListenBrainz allows 1000)
DEFAULT_PAUSE = 60.0  # seconds, when "too many requests" does not say how long

LIMITER = RateLimiter(1.0)

type ListenType = Literal["single", "import", "playing_now"]


@dataclass
class TopRecording:
    title: str
    mbid: str | None  # MusicBrainz recording id
    listens: int
    listeners: int


@dataclass
class SimilarArtist:
    name: str
    mbid: str


class InvalidTokenError(ExternalServiceError):
    pass


class RejectedListensError(ExternalServiceError):
    """ListenBrainz does not accept the request, e.g. (one of) these listens: sending them
    again is no use."""


class RateLimitedError(ExternalServiceError):
    def __init__(self, seconds: float) -> None:
        super().__init__("ListenBrainz asks to slow down, try again later")
        self.seconds = seconds


async def _call(
    http: httpx.AsyncClient,
    method: str,
    url: str,
    token: str | None,
    *,
    params: dict[str, str] | None = None,
    body: dict[str, Any] | None = None,
) -> Any:
    await LIMITER.wait()
    # In the header, never in the address (which ends up in logs).
    headers = {"Authorization": f"Token {token}"} if token else None
    try:
        response = await http.request(method, url, params=params, headers=headers, json=body)
    except httpx.HTTPError as error:
        raise ExternalServiceError(f"ListenBrainz is not reachable: {error}") from error
    if response.status_code == 401:
        raise InvalidTokenError("ListenBrainz refused this token")
    if response.status_code == 429:
        try:
            seconds = float(response.headers.get("X-RateLimit-Reset-In", DEFAULT_PAUSE))
        except ValueError:
            seconds = DEFAULT_PAUSE
        raise RateLimitedError(max(seconds, 1.0))
    if response.status_code == 400:
        raise RejectedListensError(f"ListenBrainz refused the request: {response.text[:200]}")
    if response.status_code != 200:
        raise ExternalServiceError(f"ListenBrainz error (HTTP {response.status_code})")
    try:
        return response.json()
    except ValueError as error:
        raise ExternalServiceError("Invalid answer from ListenBrainz") from error


def _objects(data: Any) -> list[dict[str, Any]]:
    if not isinstance(data, list):
        raise ExternalServiceError("Unexpected answer from ListenBrainz")
    return [cast(dict[str, Any], x) for x in cast(list[Any], data) if isinstance(x, dict)]


async def check_token(http: httpx.AsyncClient, token: str) -> str:
    """The name of the token's user; InvalidTokenError if ListenBrainz refuses it."""
    if not token.isascii() or not token.isprintable():  # not fit for a header
        raise InvalidTokenError("ListenBrainz refused this token")
    data: dict[str, Any] = await _call(http, "GET", f"{API_URL}/validate-token", token)
    if data.get("valid") is not True:  # answered with "200 OK" too
        raise InvalidTokenError("ListenBrainz refused this token")
    return str(data.get("user_name") or "")


async def submit(
    http: httpx.AsyncClient, token: str, listen_type: ListenType, listens: list[dict[str, Any]]
) -> None:
    """Each listen: {"listened_at": seconds, "track_metadata": {...}} (no `listened_at` for
    "playing_now")."""
    body = {"listen_type": listen_type, "payload": listens}
    await _call(http, "POST", f"{API_URL}/submit-listens", token, body=body)


async def top_recordings(http: httpx.AsyncClient, token: str, mbid: str) -> list[TopRecording]:
    """The artist's songs, most listened first; empty for an unknown artist."""
    url = f"{API_URL}/popularity/top-recordings-for-artist/{mbid}"
    return [
        TopRecording(
            str(r["recording_name"]),
            r.get("recording_mbid"),
            int(r.get("total_listen_count") or 0),
            int(r.get("total_user_count") or 0),
        )
        for r in _objects(await _call(http, "GET", url, token))
        if r.get("recording_name")
    ]


async def similar_artists(http: httpx.AsyncClient, mbid: str) -> list[SimilarArtist]:
    """Artists heard in the same listening sessions, most similar first; empty for an
    unknown artist."""
    params = {"artist_mbids": mbid, "algorithm": SIMILAR_ALGORITHM}
    return [
        SimilarArtist(str(a["name"]), str(a["artist_mbid"]))
        for a in _objects(await _call(http, "GET", SIMILAR_URL, None, params=params))
        # Not "Various Artists" nor MusicBrainz' special ones ("[unknown]").
        if a.get("name")
        and a.get("artist_mbid") not in (None, mbid, VARIOUS_ARTISTS_MBID)
        and not str(a["name"]).startswith("[")
    ]
