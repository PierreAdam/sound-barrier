"""Artists outside the library (a similar artist the library does not have): profile,
discography, albums of the top songs, covers, picture and song previews."""

import uuid
from pathlib import Path

import httpx
from fastapi import APIRouter, HTTPException, Request, status
from fastapi.responses import FileResponse

from app.api.deps import AdminCaller, ApiModel, CurrentCaller, DbSession, cipher
from app.api.discography import DiscographyOut, PluginLinksOut, discography_out
from app.api.external import SimilarArtistOut
from app.api.plugins import link_out
from app.core.config import Settings
from app.external import ExternalServiceError, musicbrainz
from app.services import external_artist, plugins

router = APIRouter(prefix="/external-artists", tags=["external-artists"])


def _http(request: Request) -> httpx.AsyncClient:
    return request.app.state.http


def _data_dir(request: Request) -> Path:
    settings: Settings = request.app.state.settings
    return settings.data_dir


def _pictures_dir(request: Request) -> Path:
    return _data_dir(request) / "external-artist-pictures"


class TopTrackOut(ApiModel):
    title: str
    listeners: int
    playcount: int


class ExternalPictureOut(ApiModel):
    source: str  # e.g. "Deezer"
    page_url: str | None
    url: str  # an <img> source, changes with the picture


class ExternalArtistOut(ApiModel):
    library_artist_id: uuid.UUID | None  # in the library after all: go to its page
    lastfm_configured: bool
    id: uuid.UUID | None  # for the other requests below
    name: str
    lastfm_url: str | None
    summary: str | None
    biography: str | None
    listeners: int | None
    tags: list[str]
    similar: list[SimilarArtistOut]
    top_tracks: list[TopTrackOut]  # most popular first
    picture: ExternalPictureOut | None
    error: str | None  # admins only


@router.get("")
async def get_external_artist(
    name: str, request: Request, caller: CurrentCaller, session: DbSession, mbid: str | None = None
) -> ExternalArtistOut:
    """An artist outside the library, by name (and MusicBrainz id when known): Last.fm
    biography, similar artists and top songs, and picture (fetched first if needed)."""
    if not name.strip():
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "No artist name")
    if mbid is not None:
        mbid = musicbrainz.parse_mbid(mbid)
    found = await external_artist.get(
        session,
        name,
        mbid,
        http=_http(request),
        cipher=cipher(request),
        pictures_dir=_pictures_dir(request),
    )
    await session.commit()
    picture = found.picture
    return ExternalArtistOut(
        library_artist_id=found.library_artist_id,
        lastfm_configured=found.lastfm_configured,
        id=found.id,
        name=found.name,
        lastfm_url=found.lastfm_url,
        summary=found.summary,
        biography=found.biography,
        listeners=found.listeners,
        tags=found.tags,
        similar=[SimilarArtistOut(name=s.name, id=s.artist_id, mbid=s.mbid) for s in found.similar],
        top_tracks=[
            TopTrackOut(title=t.title, listeners=t.listeners, playcount=t.playcount)
            for t in found.top_tracks
        ],
        picture=ExternalPictureOut(
            source=picture.source,
            page_url=picture.page_url,
            url=f"/api/external-artists/{found.id}/picture?v={picture.version}",
        )
        if picture and found.id
        else None,
        error=found.error if caller.user.is_admin else None,
    )


@router.get("/{artist_id}/discography")
async def get_external_discography(
    artist_id: uuid.UUID, request: Request, caller: CurrentCaller, session: DbSession
) -> DiscographyOut:
    """The artist's release groups on MusicBrainz (none of them is in the library)."""
    found = await external_artist.get_discography(session, artist_id, http=_http(request))
    if found is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown artist")
    await session.commit()
    return discography_out(found, caller.user.is_admin)


class TrackAlbumOut(ApiModel):
    mbid: str
    title: str
    category: str  # e.g. "album", "album+live"
    first_release_date: str | None


class TrackAlbumsOut(ApiModel):
    title: str
    albums: list[TrackAlbumOut]  # the original album first; empty: unknown


@router.get("/{artist_id}/track-albums")
async def get_track_albums(
    artist_id: uuid.UUID, request: Request, _: CurrentCaller, session: DbSession
) -> list[TrackAlbumsOut]:
    """The albums each top song is on (MusicBrainz, slow the first time: one search per
    song), in the top songs' order."""
    found = await external_artist.track_albums(session, artist_id, http=_http(request))
    if found is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown artist")
    await session.commit()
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


@router.get("/{artist_id}/discography/{group}/links")
async def external_release_group_links(
    artist_id: uuid.UUID, group: str, _: AdminCaller, session: DbSession
) -> list[PluginLinksOut]:
    """Where to find a release group (admins): the links of the enabled plugins."""
    album = await external_artist.wanted(session, artist_id, group)
    if album is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown release group")
    return [
        PluginLinksOut(
            plugin=found.plugin.id,
            name=found.plugin.name,
            links=[link_out(found.plugin, link) for link in found.links],
        )
        for found in await plugins.album_links(session, album)
    ]


@router.get("/{artist_id}/discography/covers/{group}")
async def external_discography_cover(
    artist_id: uuid.UUID, group: str, request: Request, _: CurrentCaller, session: DbSession
) -> FileResponse:
    """The cover of one of the artist's release groups (found automatically, cached)."""
    found = None
    if musicbrainz.parse_mbid(group) == group:  # only ids: they name files
        found = await external_artist.cover(
            session,
            artist_id,
            group,
            http=_http(request),
            cipher=cipher(request),
            covers_dir=_data_dir(request) / "discography-covers",
        )
    if found is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No cover")
    path, content_type = found
    return FileResponse(
        path, media_type=content_type, headers={"Cache-Control": "private, max-age=604800"}
    )


@router.get("/{artist_id}/picture")
async def external_artist_picture(
    artist_id: uuid.UUID, request: Request, _: CurrentCaller, session: DbSession
) -> FileResponse:
    """The artist's picture (the URL carries its version: cached by the browser)."""
    found = await external_artist.picture(session, artist_id, _pictures_dir(request))
    if found is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No picture")
    path, content_type = found
    return FileResponse(
        path, media_type=content_type, headers={"Cache-Control": "private, max-age=2592000"}
    )


class PreviewOut(ApiModel):
    url: str | None  # Deezer's 30-second preview (expires after a few hours); None: none


@router.get("/{artist_id}/preview")
async def get_preview(
    artist_id: uuid.UUID, title: str, request: Request, _: CurrentCaller, session: DbSession
) -> PreviewOut:
    """A fresh preview link for one of the artist's top songs (looked up now, not kept)."""
    try:
        url = await external_artist.preview(session, artist_id, title, http=_http(request))
    except ExternalServiceError as error:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, str(error)) from None
    return PreviewOut(url=url)
