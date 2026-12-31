"""Whether Last.fm answers with the key of the settings. Since December 2026 its API
(except scrobbling) needs a Pro subscription on the account that owns the key: without it,
what was fetched before still shows, and Last.fm is only asked again once a day (or when an
admin presses Refresh), in case the account became Pro."""

from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy.ext.asyncio import AsyncSession

from app.services import server_settings
from app.services.server_settings import LastFmStatus

CHECK_AGAIN_AFTER = timedelta(days=1)


@dataclass
class LastFmAccess:
    key: str | None  # None: Last.fm is not used
    pro_required: bool = False  # the key's owner has no Pro subscription
    ask: bool = False  # Last.fm may be called now

    @property
    def works(self) -> bool:
        return self.key is not None and not self.pro_required


async def get(
    session: AsyncSession, key: str | None, now: datetime, *, refresh: bool = False
) -> LastFmAccess:
    if key is None:
        return LastFmAccess(None)
    known = await server_settings.get_lastfm_status(session)
    waiting = known.checked_at is not None and now - known.checked_at < CHECK_AGAIN_AFTER
    return LastFmAccess(
        key, known.pro_required, ask=refresh or not known.pro_required or not waiting
    )


async def record(
    session: AsyncSession, access: LastFmAccess, now: datetime, *, pro_required: bool
) -> None:
    """Keeps what Last.fm just answered (the caller commits)."""
    if pro_required or access.pro_required:
        status = LastFmStatus(pro_required=pro_required, checked_at=now)
        await server_settings.set_lastfm_status(session, status)
    access.pro_required = pro_required
