"""An artist's similar artists and top songs, from ListenBrainz (free, needs the server's
token) or Last.fm (needs a Pro subscription): kept side by side in `artist_info` and
`external_artist`, each list is shown from the source chosen for it in Settings."""

import logging
from collections.abc import Awaitable
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

import httpx
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.external import ExternalServiceError, listenbrainz
from app.models import ArtistInfo, ExternalArtist
from app.services import server_settings
from app.services.server_settings import ExternalServices

logger = logging.getLogger(__name__)

KEPT = 50  # of each list


@dataclass
class Credit:
    source: str  # "listenbrainz" or "lastfm"
    url: str | None  # the artist's page there


@dataclass
class Discoveries:
    similar: list[dict[str, Any]] = field(default_factory=list[dict[str, Any]])  # [{name, mbid}]
    similar_credit: Credit | None = None
    # [{title, mbid, listeners, playcount}], most popular first
    top_tracks: list[dict[str, Any]] = field(default_factory=list[dict[str, Any]])
    top_tracks_credit: Credit | None = None


async def refresh(
    row: ArtistInfo | ExternalArtist,
    mbid: str | None,
    token: str,
    http: httpx.AsyncClient,
    now: datetime,
) -> None:
    """Asks ListenBrainz about the artist with this MusicBrainz id (None: not known for
    sure, so nothing). After a failure, what was known of the same artist is kept."""
    if row.lb_mbid != mbid:
        row.lb_similar = []
        row.lb_top_tracks = []
        row.lb_fetched_at = None
        row.lb_mbid = mbid
    row.lb_error = None
    if mbid is None:
        row.lb_fetched_at = now
        return

    async def fetch[T](call: Awaitable[T]) -> T | None:
        """One failing does not lose the other."""
        try:
            return await call
        except listenbrainz.RateLimitedError:
            raise
        except ExternalServiceError as error:
            row.lb_error = str(error)
            logger.warning("ListenBrainz, artist %s: %s", mbid, error)
            return None

    try:
        tracks = await fetch(listenbrainz.top_recordings(http, token, mbid))
        if tracks is not None:
            # ListenBrainz sorts by plays, a few fans can make many: by listeners, as shown.
            tracks.sort(key=lambda t: t.listeners, reverse=True)
            row.lb_top_tracks = [
                {
                    "title": t.title,
                    "mbid": t.mbid,
                    "listeners": t.listeners,
                    "playcount": t.listens,
                }
                for t in tracks[:KEPT]
            ]
        similar = await fetch(listenbrainz.similar_artists(http, mbid))
        if similar is not None:
            row.lb_similar = [{"name": s.name, "mbid": s.mbid} for s in similar[:KEPT]]
    except listenbrainz.RateLimitedError as error:
        logger.info("ListenBrainz, artist %s: %s", mbid, error)
        return  # not a problem with the artist: asked again when the page is next opened
    row.lb_fetched_at = now


def choose(row: ArtistInfo | ExternalArtist, settings: ExternalServices) -> Discoveries:
    """The lists to show, each from its source chosen in Settings (nothing without that
    source's key)."""
    found = Discoveries()
    keys = {"listenbrainz": settings.listenbrainz_token_enc, "lastfm": settings.lastfm_key_enc}
    credits = {
        "listenbrainz": Credit("listenbrainz", f"https://listenbrainz.org/artist/{row.lb_mbid}/"),
        "lastfm": Credit("lastfm", row.lastfm_url),
    }
    source = settings.similar_source
    similar = row.lb_similar if source == "listenbrainz" else row.similar
    if keys.get(source) and similar:
        found.similar, found.similar_credit = similar, credits[source]
    source = settings.top_songs_source
    tracks = row.lb_top_tracks if source == "listenbrainz" else row.top_tracks
    if keys.get(source) and tracks:
        found.top_tracks, found.top_tracks_credit = tracks, credits[source]
    return found


async def current(session: AsyncSession, row: ArtistInfo | ExternalArtist) -> Discoveries:
    """What the artist's page shows."""
    return choose(row, await server_settings.get_external_services(session))


async def retry_failed(session: AsyncSession) -> None:
    """A new token: the artists whose lookup failed are asked for again right away."""
    for table in (ArtistInfo, ExternalArtist):
        await session.execute(
            update(table).where(table.lb_error.is_not(None)).values(lb_fetched_at=None)
        )
