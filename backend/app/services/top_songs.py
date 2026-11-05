"""The top songs of a library artist that the library does not have ("Show all" on the
artist page): their 30-second previews (Deezer, looked up when played, never stored)
and the albums they are on (MusicBrainz, cached in `artist_info`).

Only Last.fm's top songs of the artist (artist_info.TOP_TRACKS_SHOWN) are accepted: this
is not a way to search Deezer or MusicBrainz for anything.
"""

import uuid
from datetime import UTC, datetime

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from app.external import deezer
from app.models import AppUser, Artist, ArtistInfo
from app.services import artist_info, browsing, discography, server_settings


def _titles(row: ArtistInfo) -> list[str]:
    return [str(t["title"]) for t in artist_info.unique_top(row.top_tracks)]


async def preview(
    session: AsyncSession, artist_id: uuid.UUID, title: str, *, http: httpx.AsyncClient
) -> str | None:
    """A fresh Deezer preview link for one of the artist's top songs (None: Deezer has
    none). ExternalServiceError if Deezer is not reachable."""
    row = await session.get(ArtistInfo, artist_id)
    found = await session.get(Artist, artist_id)
    if row is None or found is None or title not in _titles(row):
        return None
    return await deezer.preview(http, found.name, title)


async def track_albums(
    session: AsyncSession,
    user: AppUser,
    artist_id: uuid.UUID,
    titles: list[str],
    *,
    http: httpx.AsyncClient,
) -> list[discography.TrackAlbums] | None:
    """The albums (release groups of the discography) each of these top songs is on,
    looked up first if needed. None for an unknown artist. The caller commits."""
    found = await browsing.get_artist(session, user, artist_id)
    if found is None:
        return None
    settings = await server_settings.get_external_services(session)
    row = await session.get(ArtistInfo, artist_id)
    titles = [t for t in titles if row is not None and t in _titles(row)]
    if not settings.musicbrainz or row is None:
        return [discography.TrackAlbums(title, []) for title in titles]
    artist, albums = found[0].artist, [entry.album for entry in found[1]]
    row = await discography.ensure_fresh(session, artist, albums, http)
    now = datetime.now(UTC)
    if row.track_albums_mbid != row.discography_mbid or discography.track_albums_reset(
        row.track_albums_fetched_at, now
    ):
        row.track_albums = {}
        row.track_albums_mbid = row.discography_mbid
        row.track_albums_fetched_at = now
    groups = discography.groups_of(row)
    if row.discography_mbid:
        row.track_albums = await discography.find_track_albums(
            http, row.discography_mbid, groups, titles, row.track_albums, artist.name
        )
    await session.flush()
    return discography.track_albums_of(titles, row.track_albums, groups)
