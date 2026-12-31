"""Data fetched from external services, cached (see services/artist_info.py)."""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import ForeignKey, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, uuid_pk


class AlbumInfo(Base):
    """An album's notes (Last.fm wiki), for getAlbumInfo. Refreshed after some time."""

    __tablename__ = "album_info"

    album_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("album.id", ondelete="CASCADE"), primary_key=True
    )
    lastfm_url: Mapped[str | None]
    notes: Mapped[str | None]
    fetched_at: Mapped[datetime | None]
    error: Mapped[str | None]


class ArtistInfo(Base):
    """Biography (Wikipedia, Last.fm), similar artists and top tracks (ListenBrainz, Last.fm),
    picture (a picture provider) and discography (MusicBrainz) of an artist. Refreshed after
    some time; the picture file itself is kept in the data folder
    (`artist-pictures/<artist id>`)."""

    __tablename__ = "artist_info"

    artist_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("artist.id", ondelete="CASCADE"), primary_key=True
    )
    # Last.fm (None: not fetched, no API key, or unknown to Last.fm)
    lastfm_url: Mapped[str | None]
    summary: Mapped[str | None]
    biography: Mapped[str | None]
    similar: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)  # [{name, mbid}]
    top_tracks: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)  # [{title, mbid, playcount}]
    info_fetched_at: Mapped[datetime | None]
    info_error: Mapped[str | None]
    # Wikipedia (see services/biography.py)
    wiki_mbid: Mapped[str | None]  # the MusicBrainz artist id the article was looked up for
    wiki_url: Mapped[str | None]
    wiki_biography: Mapped[str | None]
    wiki_fetched_at: Mapped[datetime | None]  # also when there is no article
    wiki_error: Mapped[str | None]
    # ListenBrainz (see services/discoveries.py)
    lb_mbid: Mapped[str | None]  # the MusicBrainz artist id it was asked about
    lb_similar: Mapped[list[dict[str, Any]]] = mapped_column(  # [{name, mbid}]
        JSONB, default=list, server_default=text("'[]'::jsonb")
    )
    # [{title, mbid, listeners, playcount}], most popular first
    lb_top_tracks: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb")
    )
    lb_fetched_at: Mapped[datetime | None]
    lb_error: Mapped[str | None]
    # Picture
    picture_source: Mapped[str | None]  # provider id, None: no picture
    picture_page_url: Mapped[str | None]  # the artist's page at the source (credit)
    picture_content_type: Mapped[str | None]
    picture_fetched_at: Mapped[datetime | None]  # also when none was found
    picture_error: Mapped[str | None]
    # Discography (MusicBrainz, see services/discography.py)
    mbz_artist_id_override: Mapped[str | None]  # chosen by an admin, wins over the tags
    discography_mbid: Mapped[str | None]  # the artist id `discography` was fetched for
    # [{mbid, title, primary_type, secondary_types, first_release_date}]
    discography: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb")
    )
    # Release id -> its release group id (None: unknown), for albums tagged with a release id.
    release_groups: Mapped[dict[str, str | None]] = mapped_column(
        JSONB, default=dict, server_default=text("'{}'::jsonb")
    )
    discography_fetched_at: Mapped[datetime | None]  # also when the artist was not found
    discography_error: Mapped[str | None]
    # Top track title (core.text.title_key) -> its release groups (services/top_songs.py),
    # for the artist id `track_albums_mbid`.
    track_albums: Mapped[dict[str, list[str]]] = mapped_column(
        JSONB, default=dict, server_default=text("'{}'::jsonb")
    )
    track_albums_mbid: Mapped[str | None]
    track_albums_fetched_at: Mapped[datetime | None]


class ExternalArtist(Base):
    """An artist that is not in the library, shown when following a similar artist:
    biography, Last.fm / ListenBrainz profile, picture and MusicBrainz discography, cached
    like `ArtistInfo` (see services/external_artist.py). Rows not viewed for a while are
    removed (maintenance); the picture file is `external-artist-pictures/<id>` in the
    data folder. No audio is ever stored: previews are looked up when played."""

    __tablename__ = "external_artist"

    id: Mapped[uuid.UUID] = uuid_pk()
    name_key: Mapped[str] = mapped_column(unique=True)  # core.text.normalize of the name asked
    name: Mapped[str]  # as Last.fm writes it (else as asked)
    viewed_at: Mapped[datetime]
    # Last.fm
    lastfm_mbid: Mapped[str | None]  # the artist's MusicBrainz id, as Last.fm knows it
    lastfm_url: Mapped[str | None]
    summary: Mapped[str | None]
    biography: Mapped[str | None]
    listeners: Mapped[int | None]
    tags: Mapped[list[str]] = mapped_column(default=list, server_default=text("'{}'"))
    similar: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)  # [{name, mbid}]
    # [{title, mbid, listeners, playcount}], most popular first
    top_tracks: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    info_fetched_at: Mapped[datetime | None]
    info_error: Mapped[str | None]
    # Wikipedia (see services/biography.py)
    wiki_mbid: Mapped[str | None]  # the MusicBrainz artist id the article was looked up for
    wiki_url: Mapped[str | None]
    wiki_biography: Mapped[str | None]
    wiki_fetched_at: Mapped[datetime | None]  # also when there is no article
    wiki_error: Mapped[str | None]
    # ListenBrainz (see services/discoveries.py)
    lb_mbid: Mapped[str | None]  # the MusicBrainz artist id it was asked about
    lb_similar: Mapped[list[dict[str, Any]]] = mapped_column(  # [{name, mbid}]
        JSONB, default=list, server_default=text("'[]'::jsonb")
    )
    # [{title, mbid, listeners, playcount}], most popular first
    lb_top_tracks: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb")
    )
    lb_fetched_at: Mapped[datetime | None]
    lb_error: Mapped[str | None]
    # Picture (same as ArtistInfo)
    picture_source: Mapped[str | None]
    picture_page_url: Mapped[str | None]
    picture_content_type: Mapped[str | None]
    picture_fetched_at: Mapped[datetime | None]
    picture_error: Mapped[str | None]
    # MusicBrainz
    discography_mbid: Mapped[str | None]
    mbid_source: Mapped[str | None]  # "lastfm" or "search"
    # [{mbid, title, primary_type, secondary_types, first_release_date}]
    discography: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb")
    )
    discography_fetched_at: Mapped[datetime | None]
    discography_error: Mapped[str | None]
    # Top track title (core.text.title_key) -> its release groups in the discography,
    # the original album first.
    track_albums: Mapped[dict[str, list[str]]] = mapped_column(
        JSONB, default=dict, server_default=text("'{}'::jsonb")
    )
    track_albums_fetched_at: Mapped[datetime | None]
