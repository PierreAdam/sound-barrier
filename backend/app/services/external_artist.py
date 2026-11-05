"""Artists outside the library (a similar artist the library does not have): Last.fm
profile and top songs, picture, MusicBrainz discography and the albums of the top songs,
cached in `external_artist` (one row per artist name asked).

The page loads in steps, each with its own request: the profile (Last.fm, quick), then
the discography (MusicBrainz), then the albums of the top songs (one MusicBrainz search
per song, one per second). Song previews come from Deezer when played (nothing stored).
"""

import asyncio
import logging
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
from sqlalchemy import delete, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.crypto import PasswordCipher
from app.core.text import normalize, title_key
from app.external import ExternalServiceError, deezer, musicbrainz
from app.external.lastfm import LastFm
from app.external.musicbrainz import ReleaseGroup
from app.external.pictures import PROVIDERS
from app.models import Artist, ExternalArtist
from app.plugins.base import WantedAlbum
from app.services import artist_info, discography, server_settings
from app.services.artist_info import PictureCredit, SimilarArtist

logger = logging.getLogger(__name__)

REFRESH_AFTER = timedelta(days=30)
FORGET_AFTER = timedelta(days=90)  # rows not viewed for this long are removed
TOP_TRACKS = 10
# Album order for a song: the original studio album first, then EPs and singles, then
# the rest (live, compilations...), oldest first in each.
_ALBUM_ORDER = ("album", "ep", "single")


@dataclass
class TopTrack:
    title: str
    listeners: int
    playcount: int


@dataclass
class Profile:
    library_artist_id: uuid.UUID | None  # the artist is in the library after all
    lastfm_configured: bool = False
    id: uuid.UUID | None = None
    name: str = ""
    lastfm_url: str | None = None
    summary: str | None = None
    biography: str | None = None
    listeners: int | None = None
    tags: list[str] = field(default_factory=list[str])
    similar: list[SimilarArtist] = field(default_factory=list[SimilarArtist])
    top_tracks: list[TopTrack] = field(default_factory=list[TopTrack])
    picture: PictureCredit | None = None
    error: str | None = None  # last fetching problem (for admins)


@dataclass
class TrackAlbums:
    title: str
    albums: list[ReleaseGroup]  # the original album first; empty: unknown


def picture_path(pictures_dir: Path, row_id: uuid.UUID) -> Path:
    return pictures_dir / str(row_id)


async def library_artist(session: AsyncSession, name: str, mbid: str | None) -> uuid.UUID | None:
    """The library's artist with this name or MusicBrainz id, if any."""
    conditions = [Artist.name_search == normalize(name)]
    if mbid:
        conditions.append(Artist.mbz_artist_id == mbid)
    return await session.scalar(
        select(Artist.id)
        .where(Artist.missing_since.is_(None), Artist.album_count > 0, or_(*conditions))
        .order_by(Artist.album_count.desc())
        .limit(1)
    )


async def _row(session: AsyncSession, name: str, now: datetime) -> ExternalArtist:
    """The artist's cache row, created if needed (several requests may race)."""
    key = normalize(name)
    await session.execute(
        insert(ExternalArtist)
        .values(name_key=key, name=name, viewed_at=now, similar=[], top_tracks=[])
        .on_conflict_do_nothing(index_elements=[ExternalArtist.name_key])
    )
    row = await session.scalar(select(ExternalArtist).where(ExternalArtist.name_key == key))
    assert row is not None
    return row


async def _refresh_lastfm(
    row: ExternalArtist, mbid: str | None, http: httpx.AsyncClient, key: str, now: datetime
) -> None:
    client = LastFm(http, key)
    try:
        found = await client.artist(row.name, mbid)
        tracks = await client.top_tracks(row.name, mbid, TOP_TRACKS)
    except ExternalServiceError as error:
        row.info_error = str(error)
        row.info_fetched_at = now
        logger.warning("Last.fm, artist %s: %s", row.name, error)
        return
    if found is not None:
        row.name = found.name
    row.lastfm_mbid = (found.mbid if found else None) or mbid
    row.lastfm_url = found.url if found else None
    row.summary = (found.summary or None) if found else None
    row.biography = (found.biography or None) if found else None
    row.listeners = found.listeners if found else None
    row.tags = found.tags[:6] if found else []
    row.similar = [{"name": s.name, "mbid": s.mbid} for s in found.similar] if found else []
    row.top_tracks = [
        {"title": t.title, "mbid": t.mbid, "listeners": t.listeners, "playcount": t.playcount}
        for t in tracks
    ]
    row.info_error = None
    row.info_fetched_at = now


async def _refresh_picture(
    row: ExternalArtist,
    http: httpx.AsyncClient,
    source: str,
    keys: dict[str, str],
    pictures_dir: Path,
    now: datetime,
) -> None:
    provider = PROVIDERS[source]
    try:
        picture = await provider.find(http, row.name, row.lastfm_mbid, keys)
    except ExternalServiceError as error:
        row.picture_error = str(error)
        row.picture_fetched_at = now
        logger.warning("%s picture, artist %s: %s", provider.label, row.name, error)
        return
    path = picture_path(pictures_dir, row.id)
    if picture is None:
        row.picture_source = row.picture_page_url = row.picture_content_type = None
        await asyncio.to_thread(path.unlink, missing_ok=True)
    else:

        def write() -> None:
            pictures_dir.mkdir(parents=True, exist_ok=True)
            temporary = path.with_suffix(".tmp")
            temporary.write_bytes(picture.data)
            temporary.replace(path)

        await asyncio.to_thread(write)
        row.picture_source = provider.id
        row.picture_page_url = picture.page_url
        row.picture_content_type = picture.content_type
    row.picture_error = None
    row.picture_fetched_at = now


async def get(
    session: AsyncSession,
    name: str,
    mbid: str | None,
    *,
    http: httpx.AsyncClient,
    cipher: PasswordCipher,
    pictures_dir: Path,
) -> Profile:
    """The artist's profile, fetched first if needed. The caller commits."""
    in_library = await library_artist(session, name, mbid)
    if in_library is not None:
        return Profile(library_artist_id=in_library)
    settings = await server_settings.get_external_services(session)
    key = artist_info.lastfm_key(settings, cipher)
    if key is None:  # nothing to show without Last.fm
        return Profile(library_artist_id=None, name=name)

    now = datetime.now(UTC)
    row = await _row(session, name.strip(), now)
    row.viewed_at = now
    if artist_info.stale(row.info_fetched_at, row.info_error is not None, now, REFRESH_AFTER):
        await _refresh_lastfm(row, mbid, http, key, now)
        # Last.fm may know it under the library's spelling or id.
        in_library = await library_artist(session, row.name, row.lastfm_mbid)
        if in_library is not None:
            await session.flush()
            return Profile(library_artist_id=in_library)
    source = settings.picture_source if settings.picture_source in PROVIDERS else None
    picture_stale = artist_info.stale(
        row.picture_fetched_at, row.picture_error is not None, now, REFRESH_AFTER
    )
    if source and (picture_stale or row.picture_source not in (None, source)):
        keys = artist_info.api_keys(settings, cipher)
        await _refresh_picture(row, http, source, keys, pictures_dir, now)
    await session.flush()

    picture = None
    if source and row.picture_source == source and row.picture_fetched_at is not None:
        picture = PictureCredit(
            PROVIDERS[source].label,
            row.picture_page_url,
            str(int(row.picture_fetched_at.timestamp())),
        )
    return Profile(
        library_artist_id=None,
        lastfm_configured=True,
        id=row.id,
        name=row.name,
        lastfm_url=row.lastfm_url,
        summary=row.summary,
        biography=row.biography,
        listeners=row.listeners,
        tags=list(row.tags),
        similar=await artist_info.similar_in_library(session, row.similar),
        top_tracks=[
            TopTrack(str(t["title"]), int(t.get("listeners") or 0), int(t.get("playcount") or 0))
            for t in row.top_tracks
        ],
        picture=picture,
        error=row.info_error or row.picture_error,
    )


# --- discography (MusicBrainz) ----------------------------------------------------------


def _groups(row: ExternalArtist) -> list[ReleaseGroup]:
    return [ReleaseGroup(**g) for g in row.discography]


async def _ensure_discography(row: ExternalArtist, http: httpx.AsyncClient, now: datetime) -> None:
    failed = row.discography_error is not None
    if not artist_info.stale(row.discography_fetched_at, failed, now, REFRESH_AFTER):
        return
    mbid, source = row.lastfm_mbid, "lastfm"
    error: str | None = None
    try:
        if mbid is None:
            mbid, source = await discography.search_mbid(http, row.name), "search"
        groups = await musicbrainz.release_groups(http, mbid) if mbid else []
    except ExternalServiceError as failure:
        row.discography_error = str(failure)
        row.discography_fetched_at = now
        logger.warning("MusicBrainz, artist %s: %s", row.name, failure)
        return
    if groups is None:
        error = f"MusicBrainz does not know the artist id {mbid}"
        groups = []
    changed = mbid != row.discography_mbid
    row.discography_mbid = mbid
    row.mbid_source = source if mbid else None
    row.discography = [
        {
            "mbid": g.mbid,
            "title": g.title,
            "primary_type": g.primary_type,
            "secondary_types": g.secondary_types,
            "first_release_date": g.first_release_date,
        }
        for g in groups
    ]
    row.discography_error = error
    row.discography_fetched_at = now
    if changed:
        row.track_albums_fetched_at = None  # the songs' albums are found again


async def _musicbrainz_row(
    session: AsyncSession, row_id: uuid.UUID
) -> tuple[ExternalArtist | None, bool]:
    """(the row, MusicBrainz lookups allowed in Settings)."""
    row = await session.get(ExternalArtist, row_id)
    settings = await server_settings.get_external_services(session)
    return row, settings.musicbrainz


async def get_discography(
    session: AsyncSession, row_id: uuid.UUID, *, http: httpx.AsyncClient
) -> discography.Discography | None:
    """The artist's release groups (all missing, by definition), fetched first if needed.
    None for an unknown row. The caller commits."""
    row, enabled = await _musicbrainz_row(session, row_id)
    if row is None:
        return None
    if not enabled:
        return discography.Discography(enabled=False)
    await _ensure_discography(row, http, datetime.now(UTC))
    await session.flush()
    categories, entries = discography.match(_groups(row), [], {}, datetime.now(UTC).date())
    return discography.Discography(
        enabled=True,
        artist_mbid=row.discography_mbid,
        mbid_source=row.mbid_source if row.discography_mbid else None,
        fetched_at=row.discography_fetched_at,
        error=row.discography_error,
        categories=categories,
        entries=entries,
    )


def _album_order(group: ReleaseGroup) -> tuple[int, int, str]:
    primary = (group.primary_type or "").casefold()
    kind = _ALBUM_ORDER.index(primary) if primary in _ALBUM_ORDER else len(_ALBUM_ORDER)
    return (len(group.secondary_types) > 0, kind, group.first_release_date or "9999")


async def _find_track_albums(row: ExternalArtist, http: httpx.AsyncClient, now: datetime) -> None:
    """One MusicBrainz search per top song: its recordings with the same title, kept
    when on a release group of the discography."""
    if row.discography_mbid is None:
        return
    known = {g.mbid: g for g in _groups(row)}
    found: dict[str, list[str]] = {}
    for track in row.top_tracks:
        wanted = title_key(str(track["title"]))
        if wanted in found:
            continue
        try:
            recordings = await musicbrainz.search_recordings(
                http, row.discography_mbid, str(track["title"])
            )
        except ExternalServiceError as error:  # tried again next time
            logger.warning("MusicBrainz, songs of %s: %s", row.name, error)
            row.track_albums = found
            return
        groups = {
            group
            for recording in recordings
            if title_key(recording.title) == wanted
            for group in recording.release_groups
            if group in known
        }
        found[wanted] = [g.mbid for g in sorted((known[g] for g in groups), key=_album_order)]
    row.track_albums = found
    row.track_albums_fetched_at = now


async def track_albums(
    session: AsyncSession, row_id: uuid.UUID, *, http: httpx.AsyncClient
) -> list[TrackAlbums] | None:
    """The albums of each top song (in the top songs' order), found first if needed. None
    for an unknown row. The caller commits."""
    row, enabled = await _musicbrainz_row(session, row_id)
    if row is None:
        return None
    titles = [str(t["title"]) for t in row.top_tracks]
    if not enabled:
        return [TrackAlbums(title, []) for title in titles]
    now = datetime.now(UTC)
    await _ensure_discography(row, http, now)
    if row.track_albums_fetched_at is None:
        await _find_track_albums(row, http, now)
    await session.flush()
    known = {g.mbid: g for g in _groups(row)}
    return [
        TrackAlbums(
            title,
            [known[g] for g in row.track_albums.get(title_key(title), []) if g in known],
        )
        for title in titles
    ]


async def wanted(session: AsyncSession, row_id: uuid.UUID, group: str) -> WantedAlbum | None:
    """One release group of the artist's discography, as plugins get it."""
    row = await session.get(ExternalArtist, row_id)
    if row is None:
        return None
    entry = next((g for g in _groups(row) if g.mbid == group), None)
    if entry is None:
        return None
    return WantedAlbum(
        artist=row.name,
        title=entry.title,
        year=(entry.first_release_date or "")[:4] or None,
        release_group_mbid=entry.mbid,
        artist_mbid=row.discography_mbid,
    )


async def cover(
    session: AsyncSession,
    row_id: uuid.UUID,
    group: str,
    *,
    http: httpx.AsyncClient,
    cipher: PasswordCipher,
    covers_dir: Path,
) -> tuple[Path, str] | None:
    """A release group's cover (only for release groups of this artist)."""
    row = await session.get(ExternalArtist, row_id)
    entry = next((g for g in _groups(row) if g.mbid == group), None) if row else None
    if row is None or entry is None:
        return None
    return await discography.release_group_cover(
        session, row.name, group, entry.title, http=http, cipher=cipher, covers_dir=covers_dir
    )


async def picture(
    session: AsyncSession, row_id: uuid.UUID, pictures_dir: Path
) -> tuple[Path, str] | None:
    """(file, content type) of the artist's picture, if it has one."""
    row = await session.get(ExternalArtist, row_id)
    if row is None or row.picture_source is None:
        return None
    path = picture_path(pictures_dir, row.id)
    if not await asyncio.to_thread(path.is_file):
        return None
    return path, row.picture_content_type or "image/jpeg"


async def preview(
    session: AsyncSession, row_id: uuid.UUID, title: str, *, http: httpx.AsyncClient
) -> str | None:
    """A fresh Deezer preview link for one of the artist's top songs (None: Deezer has
    none). ExternalServiceError if Deezer is not reachable."""
    row = await session.get(ExternalArtist, row_id)
    if row is None or not any(t["title"] == title for t in row.top_tracks):
        return None
    return await deezer.preview(http, row.name, title)


async def forget_old(session: AsyncSession, now: datetime) -> set[str]:
    """Removes the rows not viewed for a while; the ids of the rows kept with a picture
    (their files are kept, see maintenance). The caller commits."""
    await session.execute(
        delete(ExternalArtist).where(ExternalArtist.viewed_at < now - FORGET_AFTER)
    )
    return {
        str(row_id)
        for row_id in await session.scalars(
            select(ExternalArtist.id).where(ExternalArtist.picture_source.is_not(None))
        )
    }
