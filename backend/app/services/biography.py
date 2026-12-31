"""An artist's biography, from Wikipedia (free) or Last.fm (needs a Pro subscription):
kept side by side in `artist_info` and `external_artist`, one of them is shown."""

import logging
from dataclasses import dataclass
from datetime import datetime

import httpx

from app.external import ExternalServiceError, wikipedia
from app.models import ArtistInfo, ExternalArtist
from app.services.server_settings import ExternalServices

logger = logging.getLogger(__name__)


@dataclass
class Biography:
    summary: str | None = None
    text: str | None = None
    source: str | None = None  # "wikipedia" or "lastfm"; None: no biography
    url: str | None = None  # the page to credit


async def refresh_wikipedia(
    row: ArtistInfo | ExternalArtist, mbid: str | None, http: httpx.AsyncClient, now: datetime
) -> None:
    """Fetches the article about the artist with this MusicBrainz id (None: not known for
    sure, so no article). After a failure, what was known of the same artist is kept."""
    if row.wiki_mbid != mbid:
        row.wiki_biography = row.wiki_url = None
        row.wiki_mbid = mbid
    row.wiki_error = None
    row.wiki_fetched_at = now
    if mbid is None:
        return
    try:
        article = await wikipedia.artist_article(http, mbid)
    except ExternalServiceError as error:
        row.wiki_error = str(error)
        logger.warning("Wikipedia, artist %s: %s", mbid, error)
        return
    row.wiki_biography = article.text if article else None
    row.wiki_url = article.url if article else None


def choose(row: ArtistInfo | ExternalArtist, settings: ExternalServices) -> Biography:
    """The biography to show, from the source chosen in Settings."""
    source = settings.biography_source
    if source == "wikipedia" and row.wiki_biography:
        text = row.wiki_biography
        return Biography(text.split("\n\n")[0], text, "wikipedia", row.wiki_url)
    if source == "lastfm" and settings.lastfm_key_enc and (row.summary or row.biography):
        return Biography(row.summary, row.biography, "lastfm", row.lastfm_url)
    return Biography()
