"""Settings changed from the web UI, stored in the `server_setting` table."""

import re
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, field_validator
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import ServerSetting

SCAN_SCHEDULE_KEY = "scan_schedule"
_TIME = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


class ScanSchedule(BaseModel):
    """Automatic library scans. `time` is the server's local time (HH:MM)."""

    enabled: bool = True
    time: str = "02:00"
    scan_on_startup: bool = True

    @field_validator("time")
    @classmethod
    def _check_time(cls, value: str) -> str:
        if not _TIME.match(value):
            raise ValueError("time must be HH:MM (00:00 to 23:59)")
        return value

    @property
    def hour_minute(self) -> tuple[int, int]:
        hour, minute = self.time.split(":")
        return int(hour), int(minute)


IMPORT_SETTINGS_KEY = "import_settings"


class ImportSettings(BaseModel):
    """Import options (Settings page). `root` is the only folder the Library Management page
    can browse and import from (e.g. the downloads folder)."""

    root: str | None = None  # absolute path on the server
    mode: str = "copy"  # copy (sources kept) or move
    auto_apply_strong: bool = True  # import confident matches without review
    # Convert lossless files (FLAC, WAV...) to MP3 with ffmpeg while importing.
    transcode_lossless: bool = False


async def get_import_settings(session: AsyncSession) -> ImportSettings:
    row = await session.get(ServerSetting, IMPORT_SETTINGS_KEY)
    return ImportSettings() if row is None else ImportSettings.model_validate(row.value)


async def set_import_settings(session: AsyncSession, settings: ImportSettings) -> None:
    value = settings.model_dump()
    statement = insert(ServerSetting).values(key=IMPORT_SETTINGS_KEY, value=value)
    await session.execute(
        statement.on_conflict_do_update(index_elements=[ServerSetting.key], set_={"value": value})
    )


async def get_scan_schedule(session: AsyncSession) -> ScanSchedule:
    row = await session.get(ServerSetting, SCAN_SCHEDULE_KEY)
    if row is None:
        return ScanSchedule()
    return ScanSchedule.model_validate(row.value)


async def set_scan_schedule(session: AsyncSession, schedule: ScanSchedule) -> None:
    value = schedule.model_dump()
    statement = insert(ServerSetting).values(key=SCAN_SCHEDULE_KEY, value=value)
    await session.execute(
        statement.on_conflict_do_update(index_elements=[ServerSetting.key], set_={"value": value})
    )


SPOKEN_KEY = "spoken_audio"


class SpokenAudio(BaseModel):
    """Podcasts and audiobooks (their own folders, menu entries and Subsonic podcast
    channels): each can be turned off by an admin. Off by default."""

    podcasts: bool = False
    audiobooks: bool = False

    def enabled(self, kind: str) -> bool:
        return bool(getattr(self, kind, False))


async def get_spoken_audio(session: AsyncSession) -> SpokenAudio:
    row = await session.get(ServerSetting, SPOKEN_KEY)
    return SpokenAudio() if row is None else SpokenAudio.model_validate(row.value)


async def set_spoken_audio(session: AsyncSession, settings: SpokenAudio) -> None:
    value = settings.model_dump()
    statement = insert(ServerSetting).values(key=SPOKEN_KEY, value=value)
    await session.execute(
        statement.on_conflict_do_update(index_elements=[ServerSetting.key], set_={"value": value})
    )


EXTERNAL_SERVICES_KEY = "external_services"


BiographySource = Literal["none", "wikipedia", "lastfm"]
DiscoverySource = Literal["none", "listenbrainz", "lastfm"]
AlbumNotesSource = Literal["none", "lastfm"]
CoverSource = Literal["deezer", "coverartarchive", "fanarttv"]


class ExternalServices(BaseModel):
    """The provider chosen for each feature (only that one is used), and the providers'
    accounts. API keys are stored encrypted with the server's secret key (`*_key_enc`, Fernet
    tokens), never sent back to the web UI; one is kept when no feature uses its provider."""

    lastfm_key_enc: str | None = None  # needs a Last.fm Pro subscription
    fanart_key_enc: str | None = None
    # Lookups on artist pages; users have their own token to report listens (My account).
    listenbrainz_token_enc: str | None = None
    biography_source: BiographySource = "wikipedia"
    picture_source: str = "deezer"  # "none" or an app.external.pictures provider id
    similar_source: DiscoverySource = "listenbrainz"
    top_songs_source: DiscoverySource = "listenbrainz"
    album_notes_source: AlbumNotesSource = "none"
    # Searched together (app.external.covers), also for the covers of missing albums.
    cover_sources: list[CoverSource] = ["deezer", "coverartarchive"]
    # Discographies ("Missing albums", new releases). Off, MusicBrainz still tells which
    # artist to ask Wikipedia and ListenBrainz about.
    musicbrainz: bool = True
    lrclib: bool = True  # song lyrics from lrclib.net (when the files have none)
    # Audiobook / podcast imports: lookups in the review (app.external.books).
    audible: bool = True
    audible_region: str = "com"  # api.audible.<region>
    open_library: bool = True
    musicbrainz_books: bool = True  # audiobook editions (chapter titles)
    itunes: bool = True  # podcasts
    # Casting the server player with its Now playing screen (frontend/public/cast/
    # receiver.html) through DashCast, a published receiver that opens a page: a third
    # party's, given the page's address with the stream's key. Off: the sound only, or the
    # screen mirrored by the user's own Chrome ("Cast from this computer"), all local.
    dashcast: bool = True

    @property
    def discovery_sources(self) -> set[str]:
        """Who gives similar artists and top songs (asked for both at once)."""
        return {self.similar_source, self.top_songs_source}

    @property
    def uses_lastfm(self) -> bool:
        """For artists (album notes are apart)."""
        return "lastfm" in {self.biography_source, *self.discovery_sources}


async def get_external_services(session: AsyncSession) -> ExternalServices:
    row = await session.get(ServerSetting, EXTERNAL_SERVICES_KEY)
    return ExternalServices() if row is None else ExternalServices.model_validate(row.value)


async def set_external_services(session: AsyncSession, settings: ExternalServices) -> None:
    value = settings.model_dump()
    statement = insert(ServerSetting).values(key=EXTERNAL_SERVICES_KEY, value=value)
    await session.execute(
        statement.on_conflict_do_update(index_elements=[ServerSetting.key], set_={"value": value})
    )


LASTFM_STATUS_KEY = "lastfm_status"


class LastFmStatus(BaseModel):
    """What Last.fm last answered to the key (see services/lastfm_access.py). Apart from
    the settings: written while artist pages load."""

    pro_required: bool = False
    checked_at: datetime | None = None


async def get_lastfm_status(session: AsyncSession) -> LastFmStatus:
    row = await session.get(ServerSetting, LASTFM_STATUS_KEY, populate_existing=True)
    return LastFmStatus() if row is None else LastFmStatus.model_validate(row.value)


async def set_lastfm_status(session: AsyncSession, status: LastFmStatus) -> None:
    value = status.model_dump(mode="json")
    statement = insert(ServerSetting).values(key=LASTFM_STATUS_KEY, value=value)
    await session.execute(
        statement.on_conflict_do_update(index_elements=[ServerSetting.key], set_={"value": value})
    )
