"""External services: settings (admins) and artist information for the artist page."""

import uuid
from pathlib import Path
from typing import Annotated, Any

import httpx
from fastapi import APIRouter, HTTPException, Query, Request, status

from app.api.deps import AdminCaller, ApiModel, CurrentCaller, DbSession, cipher
from app.core.config import Settings
from app.core.db import release
from app.external import ExternalServiceError, books, fanart, listenbrainz, musicbrainz
from app.external.lastfm import InvalidApiKeyError, LastFm, ProRequiredError
from app.external.pictures import PROVIDERS
from app.services import artist_info, discoveries, media, server_settings, top_songs
from app.services.browsing import SongEntry
from app.services.discography import TrackAlbums
from app.subsonic import mappers

router = APIRouter(tags=["external"])


def _http(request: Request) -> httpx.AsyncClient:
    return request.app.state.http


def _pictures_dir(request: Request) -> Path:
    settings: Settings = request.app.state.settings
    return settings.data_dir / "artist-pictures"


# --- settings -------------------------------------------------------------------------


class ExternalSettingsOut(ApiModel):
    """The provider of each feature, and which providers have their key."""

    lastfm_key_set: bool  # the keys themselves are never sent back
    lastfm_pro_required: bool  # Last.fm refuses the key: its owner has no Pro subscription
    fanart_key_set: bool
    listenbrainz_token_set: bool
    biography_source: server_settings.BiographySource
    picture_source: str  # "none" or a provider id
    similar_source: server_settings.DiscoverySource
    top_songs_source: server_settings.DiscoverySource
    album_notes_source: server_settings.AlbumNotesSource
    cover_sources: list[server_settings.CoverSource]
    musicbrainz: bool  # discographies ("Missing albums", new releases)
    lrclib: bool  # song lyrics
    # Audiobook / podcast import review lookups.
    audible: bool
    audible_region: str
    audible_regions: list[str]
    open_library: bool
    musicbrainz_books: bool
    itunes: bool
    dashcast: bool  # the server player's Now playing screen on a Chromecast, through DashCast


class ExternalSettingsIn(ApiModel):
    # None: keep the stored key; "": remove it; else the new key (checked with Last.fm).
    lastfm_key: str | None = None
    fanart_key: str | None = None  # same: None keeps it, "" removes it
    listenbrainz_token: str | None = None  # same
    # The rest: None keeps the current choice. A provider may be chosen before its key is set.
    biography_source: server_settings.BiographySource | None = None
    picture_source: str | None = None
    similar_source: server_settings.DiscoverySource | None = None
    top_songs_source: server_settings.DiscoverySource | None = None
    album_notes_source: server_settings.AlbumNotesSource | None = None
    cover_sources: list[server_settings.CoverSource] | None = None
    musicbrainz: bool | None = None
    lrclib: bool | None = None
    audible: bool | None = None
    audible_region: str | None = None
    open_library: bool | None = None
    musicbrainz_books: bool | None = None
    itunes: bool | None = None
    dashcast: bool | None = None


# Saved as they are when given.
_CHOICES = (
    "biography_source",
    "picture_source",
    "similar_source",
    "top_songs_source",
    "album_notes_source",
    "cover_sources",
    "musicbrainz",
    "lrclib",
    "audible",
    "audible_region",
    "open_library",
    "musicbrainz_books",
    "itunes",
    "dashcast",
)


async def _settings_out(
    session: DbSession, settings: server_settings.ExternalServices
) -> ExternalSettingsOut:
    lastfm = await server_settings.get_lastfm_status(session)
    return ExternalSettingsOut(
        lastfm_key_set=settings.lastfm_key_enc is not None,
        lastfm_pro_required=settings.lastfm_key_enc is not None and lastfm.pro_required,
        fanart_key_set=settings.fanart_key_enc is not None,
        listenbrainz_token_set=settings.listenbrainz_token_enc is not None,
        audible_regions=list(books.AUDIBLE_REGIONS),
        **settings.model_dump(include=set(_CHOICES)),
    )


@router.get("/external/settings")
async def get_external_settings(_: AdminCaller, session: DbSession) -> ExternalSettingsOut:
    return await _settings_out(session, await server_settings.get_external_services(session))


@router.put("/external/settings")
async def set_external_settings(
    body: ExternalSettingsIn, request: Request, _: AdminCaller, session: DbSession
) -> ExternalSettingsOut:
    if body.picture_source not in (None, "none", *PROVIDERS):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Unknown picture source")
    if body.audible_region not in (None, *books.AUDIBLE_REGIONS):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Unknown Audible region")
    settings = await server_settings.get_external_services(session)
    await release(session)  # the keys are checked online
    if body.lastfm_key is not None:
        key = body.lastfm_key.strip()
        if key:
            try:
                await LastFm(_http(request), key).check_key()
            except InvalidApiKeyError:
                raise HTTPException(
                    status.HTTP_400_BAD_REQUEST, "Last.fm refused this API key"
                ) from None
            except ProRequiredError:
                raise HTTPException(
                    status.HTTP_400_BAD_REQUEST,
                    "This key works, but the Last.fm account that owns it has no Pro "
                    "subscription: Last.fm requires one since December 2026",
                ) from None
            except ExternalServiceError as error:
                raise HTTPException(status.HTTP_502_BAD_GATEWAY, str(error)) from None
            settings.lastfm_key_enc = cipher(request).encrypt(key).decode()
        else:
            settings.lastfm_key_enc = None
        await server_settings.set_lastfm_status(session, server_settings.LastFmStatus())
        await release(session)  # another key may be checked online
    if body.fanart_key is not None:
        key = body.fanart_key.strip()
        if key:
            try:
                await fanart.check_key(_http(request), key)
            except fanart.InvalidFanartKeyError:
                raise HTTPException(
                    status.HTTP_400_BAD_REQUEST, "fanart.tv refused this API key"
                ) from None
            except ExternalServiceError as error:
                raise HTTPException(status.HTTP_502_BAD_GATEWAY, str(error)) from None
            settings.fanart_key_enc = cipher(request).encrypt(key).decode()
            await artist_info.retry_pictures(session)
            await release(session)
        else:
            settings.fanart_key_enc = None
    if body.listenbrainz_token is not None:
        token = body.listenbrainz_token.strip()
        if token:
            try:
                await listenbrainz.check_token(_http(request), token)
            except listenbrainz.InvalidTokenError as error:
                raise HTTPException(status.HTTP_400_BAD_REQUEST, str(error)) from None
            except ExternalServiceError as error:
                raise HTTPException(status.HTTP_502_BAD_GATEWAY, str(error)) from None
            settings.listenbrainz_token_enc = cipher(request).encrypt(token).decode()
            await discoveries.retry_failed(session)
        else:
            settings.listenbrainz_token_enc = None
    if body.picture_source not in (None, settings.picture_source):
        await artist_info.retry_pictures(session)
    for name in _CHOICES:
        value = getattr(body, name)
        if value is not None:
            setattr(settings, name, value)
    await server_settings.set_external_services(session, settings)
    await session.commit()
    return await _settings_out(session, settings)


# --- artist information ---------------------------------------------------------------


class SimilarArtistOut(ApiModel):
    name: str
    id: uuid.UUID | None  # in the library
    mbid: str | None = None  # MusicBrainz artist id (to open its page outside the library)


class CreditOut(ApiModel):
    source: str  # "listenbrainz" or "lastfm"
    url: str | None  # the artist's page there


def credit_out(credit: discoveries.Credit | None) -> CreditOut | None:
    return CreditOut(source=credit.source, url=credit.url) if credit else None


class PictureOut(ApiModel):
    source: str  # e.g. "Deezer"
    page_url: str | None
    cover_art: str  # for getCoverArt, changes with the picture


class TopSongOut(ApiModel):
    song: dict[str, Any]  # Subsonic JSON format ("Child")
    listeners: int


class TopTrackOut(ApiModel):
    title: str
    listeners: int
    song: dict[str, Any] | None  # the library's song (Subsonic "Child"), None: not owned


class ArtistInfoOut(ApiModel):
    lastfm_configured: bool
    lastfm_url: str | None
    summary: str | None
    biography: str | None
    biography_source: str | None  # "wikipedia" or "lastfm", to credit (with its page)
    biography_url: str | None
    similar: list[SimilarArtistOut]  # the most similar ones, and the others of the library
    similar_credit: CreditOut | None
    top_songs: list[TopSongOut]  # songs of the library, most popular first
    top_tracks: list[TopTrackOut]  # the top 10, owned or not ("Show all")
    top_tracks_credit: CreditOut | None  # also of `top_songs`
    picture: PictureOut | None
    error: str | None  # admins only: why information is missing


def _song_json(entry: SongEntry) -> dict[str, Any]:
    return mappers.song(entry).model_dump(mode="json", by_alias=True, exclude_none=True)


async def _info(
    request: Request,
    caller: CurrentCaller,
    session: DbSession,
    artist_id: uuid.UUID,
    refresh: bool,
) -> ArtistInfoOut:
    details = await artist_info.get(
        session,
        caller.user,
        artist_id,
        http=_http(request),
        cipher=cipher(request),
        pictures_dir=_pictures_dir(request),
        refresh=refresh,
    )
    if details is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown artist")
    await session.commit()
    picture = details.picture
    return ArtistInfoOut(
        lastfm_configured=details.lastfm_configured,
        lastfm_url=details.lastfm_url,
        summary=details.biography.summary,
        biography=details.biography.text,
        biography_source=details.biography.source,
        biography_url=details.biography.url,
        similar=[
            SimilarArtistOut(name=s.name, id=s.artist_id, mbid=s.mbid)
            for s in artist_info.similar_shown(details.similar)
        ],
        similar_credit=credit_out(details.similar_credit),
        top_tracks_credit=credit_out(details.top_tracks_credit),
        top_songs=[
            TopSongOut(song=_song_json(entry), listeners=listeners)
            for entry, listeners in zip(details.top_songs, details.top_songs_listeners, strict=True)
        ],
        top_tracks=[
            TopTrackOut(
                title=track.title,
                listeners=track.listeners,
                song=_song_json(track.song) if track.song else None,
            )
            for track in details.top_tracks
        ],
        picture=PictureOut(
            source=picture.source,
            page_url=picture.page_url,
            cover_art=media.artist_picture_id(artist_id, picture.version),
        )
        if picture
        else None,
        error=details.error if caller.user.is_admin else None,
    )


@router.get("/artists/{artist_id}/info")
async def get_artist_info(
    artist_id: uuid.UUID, request: Request, caller: CurrentCaller, session: DbSession
) -> ArtistInfoOut:
    """Biography, similar artists, top songs and picture (fetched first if needed)."""
    return await _info(request, caller, session, artist_id, refresh=False)


@router.post("/artists/{artist_id}/info/refresh")
async def refresh_artist_info(
    artist_id: uuid.UUID, request: Request, caller: AdminCaller, session: DbSession
) -> ArtistInfoOut:
    """Fetches the information again now (admins)."""
    return await _info(request, caller, session, artist_id, refresh=True)


# --- top songs not in the library ("Show all"): previews, albums ----------------------


class PreviewOut(ApiModel):
    url: str | None  # Deezer's 30-second preview (expires after a few hours); None: none


class TrackAlbumOut(ApiModel):
    mbid: str
    title: str
    category: str  # e.g. "album", "album+live"
    first_release_date: str | None


class TrackAlbumsOut(ApiModel):
    title: str
    albums: list[TrackAlbumOut]  # the original album first; empty: unknown


def track_albums_out(found: list[TrackAlbums]) -> list[TrackAlbumsOut]:
    return [
        TrackAlbumsOut(
            title=track.title,
            albums=[
                TrackAlbumOut(
                    mbid=g.mbid,
                    title=g.title,
                    category=musicbrainz.category(g.primary_type, g.secondary_types),
                    first_release_date=g.first_release_date,
                )
                for g in track.albums
            ],
        )
        for track in found
    ]


@router.get("/artists/{artist_id}/preview")
async def get_top_song_preview(
    artist_id: uuid.UUID, title: str, request: Request, _: CurrentCaller, session: DbSession
) -> PreviewOut:
    """A fresh preview link for one of the artist's top songs (looked up now, not kept)."""
    try:
        url = await top_songs.preview(session, artist_id, title, http=_http(request))
    except ExternalServiceError as error:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, str(error)) from None
    return PreviewOut(url=url)


@router.get("/artists/{artist_id}/track-albums")
async def get_top_song_albums(
    artist_id: uuid.UUID,
    request: Request,
    caller: CurrentCaller,
    session: DbSession,
    title: Annotated[list[str] | None, Query()] = None,
) -> list[TrackAlbumsOut]:
    """The albums each of these top songs is on (MusicBrainz, slow the first time: one
    search per song)."""
    found = await top_songs.track_albums(
        session, caller.user, artist_id, title or [], http=_http(request)
    )
    if found is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown artist")
    await session.commit()
    return track_albums_out(found)
