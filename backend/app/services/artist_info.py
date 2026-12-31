"""Artist information from external services: biography (Wikipedia, or Last.fm), similar
artists and top songs (ListenBrainz, or Last.fm for keys with a Pro subscription) and a
picture (the provider chosen in Settings), cached in `artist_info`.

Wikipedia and ListenBrainz are asked about the artist's MusicBrainz id: chosen by an admin,
in the file tags, or found by name when one of the albums is in the library too. Otherwise they are
not asked: better nothing than another artist's.

Fetched when an artist page asks for it and the cache is missing or old; failures are
retried later. Top tracks and similar artists are matched to the library, so the web UI
only offers what can be played.
"""

import asyncio
import logging
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
from cryptography.fernet import InvalidToken
from sqlalchemy import or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.crypto import PasswordCipher
from app.core.db import release
from app.core.files import write_atomic
from app.core.text import normalize, title_key
from app.external import ExternalServiceError
from app.external.lastfm import LastFm, ProRequiredError
from app.external.pictures import PROVIDERS
from app.models import Album, AppUser, Artist, ArtistInfo, ExternalArtist
from app.services import biography, browsing, discoveries, lastfm_access, server_settings
from app.services.biography import Biography
from app.services.browsing import SongEntry
from app.services.discoveries import Credit
from app.services.lastfm_access import LastFmAccess

logger = logging.getLogger(__name__)

REFRESH_AFTER = timedelta(days=30)
RETRY_AFTER = timedelta(days=1)  # after a failure
TOP_TRACKS_FETCHED = 50
TOP_TRACKS_SHOWN = 10  # "Show all" on the artist page: the top songs, owned or not
SIMILAR_SHOWN = 12  # on the pages, and all those of the library


@dataclass
class SimilarArtist:
    name: str
    artist_id: uuid.UUID | None  # in the library
    mbid: str | None = None  # MusicBrainz artist id


@dataclass
class TopTrack:
    """One of the artist's top songs, with the library's song when it has it."""

    title: str
    listeners: int
    song: SongEntry | None


@dataclass
class PictureCredit:
    source: str  # provider label, e.g. "Deezer"
    page_url: str | None
    version: str  # changes when the picture does (cache busting)


@dataclass
class ArtistDetails:
    lastfm_configured: bool
    lastfm_url: str | None = None
    biography: Biography = field(default_factory=Biography)
    similar: list[SimilarArtist] = field(default_factory=list[SimilarArtist])
    similar_credit: Credit | None = None
    top_songs: list[SongEntry] = field(default_factory=list[SongEntry])
    top_songs_listeners: list[int] = field(default_factory=list[int])  # same order
    top_tracks: list[TopTrack] = field(default_factory=list[TopTrack])  # the top 10, owned or not
    top_tracks_credit: Credit | None = None  # also of `top_songs`
    picture: PictureCredit | None = None
    error: str | None = None  # last fetching problem (for admins)


def _decrypt(value: str | None, cipher: PasswordCipher, label: str) -> str | None:
    if not value:
        return None
    try:
        return cipher.decrypt(value.encode())
    except InvalidToken:  # the server's secret key changed
        logger.warning("The %s API key cannot be decrypted: enter it again in Settings", label)
        return None


def lastfm_key(settings: server_settings.ExternalServices, cipher: PasswordCipher) -> str | None:
    return _decrypt(settings.lastfm_key_enc, cipher, "Last.fm")


def listenbrainz_token(
    settings: server_settings.ExternalServices, cipher: PasswordCipher
) -> str | None:
    return _decrypt(settings.listenbrainz_token_enc, cipher, "ListenBrainz")


def api_keys(settings: server_settings.ExternalServices, cipher: PasswordCipher) -> dict[str, str]:
    """The keys of the picture / cover sources, by name (see their `needs_key`)."""
    keys: dict[str, str] = {}
    fanart_key = _decrypt(settings.fanart_key_enc, cipher, "fanart.tv")
    if fanart_key:
        keys["fanart"] = fanart_key
    return keys


def stale(
    fetched_at: datetime | None,
    failed: bool,
    now: datetime,
    refresh_after: timedelta = REFRESH_AFTER,
) -> bool:
    """Whether cached data must be fetched again (sooner after a failure)."""
    if fetched_at is None:
        return True
    return now - fetched_at > (RETRY_AFTER if failed else refresh_after)


async def info_row(session: AsyncSession, artist_id: uuid.UUID) -> ArtistInfo:
    """The artist's cache row, created if needed. The artist page asks for its
    information and its discography at the same time: both may create it."""
    await session.execute(
        insert(ArtistInfo)
        .values(artist_id=artist_id, similar=[], top_tracks=[])
        .on_conflict_do_nothing(index_elements=[ArtistInfo.artist_id])
    )
    row = await session.get(ArtistInfo, artist_id)
    assert row is not None
    return row


def picture_path(pictures_dir: Path, artist_id: uuid.UUID) -> Path:
    return pictures_dir / str(artist_id)


async def _refresh_lastfm(
    session: AsyncSession,
    row: ArtistInfo,
    artist: Artist,
    http: httpx.AsyncClient,
    access: LastFmAccess,
    now: datetime,
) -> None:
    assert access.key is not None
    client = LastFm(http, access.key)
    try:
        found = await client.artist(artist.name, artist.mbz_artist_id)
        tracks = await client.top_tracks(artist.name, artist.mbz_artist_id, TOP_TRACKS_FETCHED)
    except ProRequiredError:  # about the key, not the artist: what is cached stays
        row.info_error = row.info_fetched_at = None
        await lastfm_access.record(session, access, now, pro_required=True)
        return
    except ExternalServiceError as error:
        row.info_error = str(error)
        row.info_fetched_at = now
        logger.warning("Last.fm, artist %s: %s", artist.name, error)
        return
    row.lastfm_url = found.url if found else None
    row.summary = (found.summary or None) if found else None
    row.biography = (found.biography or None) if found else None
    row.similar = [{"name": s.name, "mbid": s.mbid} for s in found.similar] if found else []
    row.top_tracks = [
        {"title": t.title, "mbid": t.mbid, "playcount": t.playcount, "listeners": t.listeners}
        for t in tracks
    ]
    row.info_error = None
    row.info_fetched_at = now
    await lastfm_access.record(session, access, now, pro_required=False)


async def _album_titles(session: AsyncSession, artist_id: uuid.UUID) -> list[str]:
    return list(
        await session.scalars(
            select(Album.name).where(Album.artist_id == artist_id, Album.missing_since.is_(None))
        )
    )


async def _sure_mbid(session: AsyncSession, row: ArtistInfo, artist: Artist) -> str | None:
    """The MusicBrainz id to ask Wikipedia and ListenBrainz about. One found by name only counts
    when the library has an album of that artist: it may be another one's."""
    known = row.mbz_artist_id_override or artist.mbz_artist_id
    if known or not row.discography_mbid:
        return known
    library = {title_key(title) for title in await _album_titles(session, artist.id)} - {""}
    released = {title_key(str(group["title"])) for group in row.discography}
    return row.discography_mbid if library & released else None


async def _search_mbid(
    session: AsyncSession, row: ArtistInfo, artist: Artist, http: httpx.AsyncClient, now: datetime
) -> str | None:
    """`_sure_mbid`, after asking MusicBrainz for the artist (once)."""
    # Imported here: discography uses this module.
    from app.services import discography

    await release(session)
    await discography.ensure_searched(row, artist, http, now)
    return await _sure_mbid(session, row, artist)


async def _update_wikipedia(
    session: AsyncSession,
    row: ArtistInfo,
    artist: Artist,
    http: httpx.AsyncClient,
    now: datetime,
    *,
    refresh: bool,
) -> None:
    """Fetches the Wikipedia article if needed (MusicBrainz may be asked for the artist's
    id)."""
    mbid = await _sure_mbid(session, row, artist)
    old = stale(row.wiki_fetched_at, row.wiki_error is not None, now)
    if not (refresh or old or mbid != row.wiki_mbid):
        return
    if mbid is None:
        mbid = await _search_mbid(session, row, artist, http, now)
    await release(session)
    await biography.refresh_wikipedia(row, mbid, http, now)
    if mbid is None and row.discography_mbid is None:
        row.wiki_error = row.discography_error  # the search failed: again tomorrow


async def _update_listenbrainz(
    session: AsyncSession,
    row: ArtistInfo,
    artist: Artist,
    http: httpx.AsyncClient,
    token: str,
    now: datetime,
    *,
    refresh: bool,
) -> None:
    """Asks ListenBrainz for similar artists and top songs if needed."""
    mbid = await _sure_mbid(session, row, artist)
    old = stale(row.lb_fetched_at, row.lb_error is not None, now)
    if not (refresh or old or mbid != row.lb_mbid):
        return
    if mbid is None:
        mbid = await _search_mbid(session, row, artist, http, now)
    await release(session)
    await discoveries.refresh(row, mbid, token, http, now)
    if mbid is None and row.discography_mbid is None:
        row.lb_error = row.discography_error


async def _refresh_picture(
    row: ArtistInfo,
    artist: Artist,
    http: httpx.AsyncClient,
    source: str,
    pictures_dir: Path,
    now: datetime,
    keys: dict[str, str],
    album_titles: list[str],
) -> None:
    provider = PROVIDERS[source]
    try:
        picture = await provider.find(
            http, artist.name, artist.mbz_artist_id, keys, album_titles=album_titles
        )
    except ExternalServiceError as error:
        row.picture_error = str(error)
        row.picture_fetched_at = now
        logger.warning("%s picture, artist %s: %s", provider.label, artist.name, error)
        return
    path = picture_path(pictures_dir, artist.id)
    if picture is None:
        row.picture_source = row.picture_page_url = row.picture_content_type = None
        await asyncio.to_thread(path.unlink, missing_ok=True)
    else:
        await asyncio.to_thread(write_atomic, path, picture.data)
        row.picture_source = provider.id
        row.picture_page_url = picture.page_url
        row.picture_content_type = picture.content_type
    row.picture_error = None
    row.picture_fetched_at = now


def similar_shown(similar: list[SimilarArtist]) -> list[SimilarArtist]:
    """For the pages: the most similar ones, and the others the library has."""
    return [s for n, s in enumerate(similar) if n < SIMILAR_SHOWN or s.artist_id is not None]


async def similar_in_library(
    session: AsyncSession, similar: list[dict[str, str | None]]
) -> list[SimilarArtist]:
    names = [normalize(str(s["name"])) for s in similar]
    mbids = [str(s["mbid"]) for s in similar if s.get("mbid")]
    rows = (
        await session.execute(
            select(Artist.id, Artist.name_search, Artist.mbz_artist_id).where(
                Artist.missing_since.is_(None),
                Artist.album_count > 0,
                or_(Artist.name_search.in_(names), Artist.mbz_artist_id.in_(mbids)),
            )
        )
    ).all()
    by_name = {name: artist_id for artist_id, name, _ in rows}
    by_mbid = {mbid: artist_id for artist_id, _, mbid in rows if mbid}
    return [
        SimilarArtist(
            str(s["name"]),
            by_mbid.get(str(s.get("mbid"))) or by_name.get(normalize(str(s["name"]))),
            str(s["mbid"]) if s.get("mbid") else None,
        )
        for s in similar
    ]


def _matcher(songs: list[SongEntry]) -> Callable[[dict[str, Any]], SongEntry | None]:
    """Finds the library's song of a top track: by recording id, else by title."""
    by_recording = {s.song.mbz_recording_id: s for s in songs if s.song.mbz_recording_id}
    by_title: dict[str, SongEntry] = {}
    for song in songs:  # the first one wins (oldest album)
        by_title.setdefault(title_key(song.song.title), song)

    def find(track: dict[str, Any]) -> SongEntry | None:
        mbid = track.get("mbid")
        found = by_recording.get(str(mbid)) if mbid else None
        return found or by_title.get(title_key(str(track["title"])))

    return find


def _match_top_songs(
    tracks: list[dict[str, Any]], songs: list[SongEntry], limit: int
) -> list[tuple[SongEntry, int]]:
    """The library's songs among the top tracks, most popular first (with listeners)."""
    find = _matcher(songs)
    result: list[tuple[SongEntry, int]] = []
    used: set[uuid.UUID] = set()
    for track in tracks:
        found = find(track)
        if found is not None and found.song.id not in used:
            used.add(found.song.id)
            result.append((found, int(track.get("listeners") or 0)))
            if len(result) >= limit:
                break
    return result


def unique_top(tracks: list[dict[str, Any]], limit: int = TOP_TRACKS_SHOWN) -> list[dict[str, Any]]:
    """The first `limit` top tracks, each song once ("Zombie" and "Zombie - 2025
    Remastered" are listed apart)."""
    seen: set[str] = set()
    result: list[dict[str, Any]] = []
    for track in tracks:
        key = title_key(str(track["title"]))
        if key not in seen:
            seen.add(key)
            result.append(track)
            if len(result) >= limit:
                break
    return result


def _top_tracks(tracks: list[dict[str, Any]], songs: list[SongEntry]) -> list[TopTrack]:
    """The top songs, owned or not, each with the library's song if any."""
    find = _matcher(songs)
    return [
        TopTrack(str(t["title"]), int(t.get("listeners") or 0), find(t)) for t in unique_top(tracks)
    ]


async def get(
    session: AsyncSession,
    user: AppUser,
    artist_id: uuid.UUID,
    *,
    http: httpx.AsyncClient,
    cipher: PasswordCipher,
    pictures_dir: Path,
    top_songs: int = 10,
    refresh: bool = False,
) -> ArtistDetails | None:
    """The artist's details, fetched first if needed (`refresh`: now, whatever the cache
    says). None for an unknown artist. The caller commits."""
    artist = await session.get(Artist, artist_id)
    if artist is None or artist.missing_since is not None:
        return None
    settings = await server_settings.get_external_services(session)
    now = datetime.now(UTC)
    key = lastfm_key(settings, cipher) if settings.uses_lastfm else None
    lastfm = await lastfm_access.get(session, key, now, refresh=refresh)
    source = settings.picture_source if settings.picture_source in PROVIDERS else None

    row = await info_row(session, artist_id)
    # Top tracks cached before listeners were kept: fetched again once.
    old_tracks = bool(row.top_tracks) and "listeners" not in row.top_tracks[0]
    info_stale = stale(row.info_fetched_at, row.info_error is not None, now)
    if lastfm.ask and (refresh or info_stale or old_tracks):
        await release(session)
        await _refresh_lastfm(session, row, artist, http, lastfm, now)
    wikipedia = settings.biography_source == "wikipedia"
    if wikipedia:
        await _update_wikipedia(session, row, artist, http, now, refresh=refresh)
    listenbrainz = "listenbrainz" in settings.discovery_sources
    token = listenbrainz_token(settings, cipher) if listenbrainz else None
    if token:
        await _update_listenbrainz(session, row, artist, http, token, now, refresh=refresh)
    keys = api_keys(settings, cipher)
    picture_stale = stale(row.picture_fetched_at, row.picture_error is not None, now)
    can_ask = source and PROVIDERS[source].needs_key in (None, *keys)
    if (
        source
        and can_ask
        and (refresh or picture_stale or row.picture_source not in (None, source))
    ):
        # Its albums tell same-name artists apart at the source.
        album_titles = await _album_titles(session, artist_id)
        await release(session)
        await _refresh_picture(row, artist, http, source, pictures_dir, now, keys, album_titles)
    await session.flush()

    details = ArtistDetails(lastfm_configured=key is not None)
    details.biography = biography.choose(row, settings)
    if key:
        details.lastfm_url = row.lastfm_url
    found = discoveries.choose(row, settings)
    details.similar = await similar_in_library(session, found.similar)
    details.similar_credit = found.similar_credit
    if found.top_tracks:
        songs = await browsing.artist_songs(session, user, artist_id)
        matched = _match_top_songs(found.top_tracks, songs, top_songs)
        details.top_songs = [song for song, _ in matched]
        details.top_songs_listeners = [listeners for _, listeners in matched]
        details.top_tracks = _top_tracks(found.top_tracks, songs)
        details.top_tracks_credit = found.top_tracks_credit
    if source and row.picture_source == source and row.picture_fetched_at is not None:
        details.picture = PictureCredit(
            PROVIDERS[source].label,
            row.picture_page_url,
            str(int(row.picture_fetched_at.timestamp())),
        )
    details.error = (
        (row.info_error if lastfm.works else None)
        or (row.lb_error if token else None)
        or (row.wiki_error if wikipedia else None)
        or row.picture_error
    )
    return details


async def retry_pictures(session: AsyncSession) -> None:
    """Another picture source: the artists the last one had no picture of are looked up
    again right away."""
    for table in (ArtistInfo, ExternalArtist):
        await session.execute(
            update(table).where(table.picture_source.is_(None)).values(picture_fetched_at=None)
        )


async def picture(session: AsyncSession, artist_id: uuid.UUID) -> tuple[str, str] | None:
    """(picture version, content type) if the artist has a picture from the current
    source (see media.cover_image)."""
    row = await session.get(ArtistInfo, artist_id)
    if row is None or row.picture_source is None or row.picture_fetched_at is None:
        return None
    settings = await server_settings.get_external_services(session)
    if settings.picture_source != row.picture_source:
        return None
    return str(int(row.picture_fetched_at.timestamp())), row.picture_content_type or "image/jpeg"
