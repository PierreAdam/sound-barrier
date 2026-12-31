"""Listens reported to ListenBrainz, for the users who ask for it (My account).

A play counted by Subsonic's `scrobble`, from the web UI or any app, is first kept in
`pending_listen`, in the same transaction; `ListenReporter` sends them in the background and
removes them once ListenBrainz has them. So nothing is lost while it is unreachable or the
server restarts. Songs being played are announced too ("playing now"), without retries.
Podcasts and audiobooks are not reported.
"""

import asyncio
import contextlib
import logging
import time
import uuid
from collections.abc import Callable, Coroutine, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

import httpx
from cryptography.fernet import InvalidToken
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app import __version__
from app.core.crypto import PasswordCipher
from app.core.db import Database
from app.external import ExternalServiceError, listenbrainz
from app.external.musicbrainz import parse_mbid
from app.models import AppUser, Artist, ListenBrainzAccount, PendingListen
from app.services import music_folders
from app.services.browsing import SongEntry

logger = logging.getLogger(__name__)

CLIENT = "Sound-Barrier"
WEB_CLIENT = "sound-barrier-web"  # the web UI's `c` parameter
OLDEST = datetime.fromtimestamp(1033430400, UTC)  # ListenBrainz refuses older listens
RETRY_AFTER = 5 * 60  # seconds, after a failure (or as soon as something else is played)
CHECK_EVERY = 60 * 60


async def reporting(session: AsyncSession, user: AppUser) -> bool:
    """Whether this user's listens are reported."""
    if not user.scrobbling_enabled:
        return False
    account = await session.get(ListenBrainzAccount, user.id)
    return account is not None and account.report


async def describe(session: AsyncSession, entry: SongEntry, client: str) -> dict[str, Any]:
    """The song as ListenBrainz' `track_metadata`."""
    song, album = entry.song, entry.album
    info: dict[str, Any] = {
        "media_player": CLIENT if client == WEB_CLIENT else client,
        "submission_client": CLIENT,
        "submission_client_version": __version__,
        "duration_ms": song.duration_ms,
    }
    if song.track_number:
        info["tracknumber"] = song.track_number
    ids = {
        "recording_mbid": song.mbz_recording_id,
        "release_mbid": album.mbz_album_id,
        "release_group_mbid": album.mbz_release_group_id,
    }
    info |= {name: mbid for name, value in ids.items() if value and (mbid := parse_mbid(value))}
    artist_ids = [ref.id for ref in entry.artists("artist")] or [song.artist_id]
    artists = await session.scalars(select(Artist).where(Artist.id.in_(artist_ids)))
    known = {a.id: parse_mbid(a.mbz_artist_id) for a in artists if a.mbz_artist_id}
    mbids = [known.get(artist_id) for artist_id in artist_ids]
    if all(mbids):  # an incomplete list would be wrong
        info["artist_mbids"] = mbids
    return {
        "artist_name": song.display_artist,
        "track_name": song.title,
        "release_name": album.name,
        "additional_info": info,
    }


def is_reported(entry: SongEntry) -> bool:
    return entry.folder_kind == music_folders.MUSIC


async def add(
    session: AsyncSession, user: AppUser, entry: SongEntry, at: datetime, client: str
) -> None:
    """Keeps a listen to send. The caller commits, then wakes the reporter."""
    at = min(at, datetime.now(UTC))
    if at >= OLDEST:
        track = await describe(session, entry, client)
        session.add(PendingListen(user_id=user.id, listened_at=at, track=track))


# --- the account (My account) -----------------------------------------------------------


@dataclass
class AccountStatus:
    username: str | None = None  # on ListenBrainz; None: not connected
    report: bool = False
    pending: int = 0
    error: str | None = None


async def status(session: AsyncSession, user_id: uuid.UUID) -> AccountStatus:
    account = await session.get(ListenBrainzAccount, user_id)
    if account is None:
        return AccountStatus()
    pending = await session.scalar(
        select(func.count()).select_from(PendingListen).where(PendingListen.user_id == user_id)
    )
    return AccountStatus(account.username, account.report, pending or 0, account.error)


async def connect(
    session: AsyncSession, user_id: uuid.UUID, token: str, username: str, cipher: PasswordCipher
) -> None:
    """Keeps a token that was checked. A new account reports; replacing the token of one
    keeps the user's choice."""
    account = await session.get(ListenBrainzAccount, user_id)
    if account is None:
        account = ListenBrainzAccount(user_id=user_id, report=True)
        session.add(account)
    account.token_enc = cipher.encrypt(token)
    account.username = username
    account.error = None
    await session.flush()


async def _forget_pending(session: AsyncSession, user_id: uuid.UUID) -> None:
    await session.execute(delete(PendingListen).where(PendingListen.user_id == user_id))


async def set_report(session: AsyncSession, user_id: uuid.UUID, report: bool) -> None:
    """Off: what was not sent yet never is."""
    account = await session.get(ListenBrainzAccount, user_id)
    if account is None:
        return
    account.report = report
    if not report:
        await _forget_pending(session, user_id)
    await session.flush()


async def disconnect(session: AsyncSession, user_id: uuid.UUID) -> None:
    await _forget_pending(session, user_id)
    await session.execute(delete(ListenBrainzAccount).where(ListenBrainzAccount.user_id == user_id))


# --- sending ----------------------------------------------------------------------------


def _payload(listen: PendingListen) -> dict[str, Any]:
    return {"listened_at": int(listen.listened_at.timestamp()), "track_metadata": listen.track}


class ListenReporter:
    """Sends the pending listens in the background."""

    def __init__(
        self, db: Database, cipher: PasswordCipher, http: Callable[[], httpx.AsyncClient]
    ) -> None:
        self._db = db
        self._cipher = cipher
        self._http = http
        self._wake = asyncio.Event()
        self._task: asyncio.Task[None] | None = None
        self._announcements: set[asyncio.Task[None]] = set()
        self._paused_until = 0.0  # time.monotonic(), when ListenBrainz asks to slow down

    def start(self) -> None:
        self._wake.set()  # what a previous run left
        self._task = asyncio.create_task(self._run(), name="listen-reporter")

    async def stop(self) -> None:
        tasks = [*self._announcements, *([self._task] if self._task else [])]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    def wake(self) -> None:
        """There is something to send (once it is committed)."""
        self._wake.set()

    async def _run(self) -> None:
        delay = CHECK_EVERY
        while True:
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(self._wake.wait(), delay)
            self._wake.clear()
            try:
                delay = CHECK_EVERY if await self.send_pending() else RETRY_AFTER
            except Exception:
                logger.exception("Reporting listens to ListenBrainz")
                delay = RETRY_AFTER

    @property
    def _paused(self) -> bool:
        return time.monotonic() < self._paused_until

    async def send_pending(self) -> bool:
        """Sends what every user has pending. False: something is left to try again."""
        if self._paused:
            return False
        async with self._db.session() as session:
            users = (
                await session.scalars(
                    select(ListenBrainzAccount.user_id).where(
                        ListenBrainzAccount.report,
                        ListenBrainzAccount.error.is_(None),
                        ListenBrainzAccount.user_id.in_(select(PendingListen.user_id)),
                    )
                )
            ).all()
        sent = True
        for user_id in users:
            sent = await self._send_user(user_id) and sent
            if self._paused:
                return False
        return sent

    async def _token(self, session: AsyncSession, user_id: uuid.UUID) -> str | None:
        """The user's token, None when there is nothing to do with it."""
        account = await session.get(ListenBrainzAccount, user_id)
        if account is None or not account.report or account.error is not None:
            return None
        try:
            return self._cipher.decrypt(account.token_enc)
        except InvalidToken:  # the server's secret key changed
            account.error = "The token cannot be read any more: enter it again"
            await session.commit()
            return None

    async def _send_user(self, user_id: uuid.UUID) -> bool:
        size = listenbrainz.MAX_BATCH
        while True:
            async with self._db.session() as session:
                token = await self._token(session, user_id)
                if token is None:
                    return True
                listens = (
                    await session.scalars(
                        select(PendingListen)
                        .where(PendingListen.user_id == user_id)
                        .order_by(PendingListen.id)
                        .limit(size)
                    )
                ).all()
            if not listens:
                return True
            try:
                await listenbrainz.submit(
                    self._http(),
                    token,
                    "single" if len(listens) == 1 else "import",
                    [_payload(listen) for listen in listens],
                )
            except listenbrainz.InvalidTokenError as error:
                await self._refused(user_id, token, str(error))
                return True
            except listenbrainz.RejectedListensError as error:
                if len(listens) > 1:  # one by one, to find the one it does not want
                    size = 1
                    continue
                logger.warning("Listen dropped (%s): %s", listens[0].track, error)
                size = listenbrainz.MAX_BATCH
            except listenbrainz.RateLimitedError as error:
                self._paused_until = time.monotonic() + error.seconds
                return False
            except ExternalServiceError as error:
                logger.warning("Listens kept for later: %s", error)
                return False
            await self._remove(listens)

    async def _remove(self, listens: Sequence[PendingListen]) -> None:
        async with self._db.session() as session:
            ids = [listen.id for listen in listens]
            await session.execute(delete(PendingListen).where(PendingListen.id.in_(ids)))
            await session.commit()

    async def _refused(self, user_id: uuid.UUID, token: str, error: str) -> None:
        """The token was revoked: shown in My account, the listens wait for another one."""
        async with self._db.session() as session:
            account = await session.get(ListenBrainzAccount, user_id)
            if account is not None and self._cipher.decrypt(account.token_enc) == token:
                account.error = error
                await session.commit()

    # --- playing now ---

    def announce(self, user_id: uuid.UUID, track: dict[str, Any]) -> None:
        """Tells ListenBrainz what the user is playing now (not kept: it does not matter
        later)."""
        self._spawn(self._announce(user_id, track))

    def _spawn(self, work: Coroutine[Any, Any, None]) -> None:
        task = asyncio.create_task(work, name="listen-announcement")
        self._announcements.add(task)
        task.add_done_callback(self._announcements.discard)

    async def wait_announcements(self) -> None:
        """Until they are all sent (tests)."""
        await asyncio.gather(*self._announcements)

    async def _announce(self, user_id: uuid.UUID, track: dict[str, Any]) -> None:
        if self._paused:
            return
        try:
            async with self._db.session() as session:
                token = await self._token(session, user_id)
            if token is not None:
                listen = {"track_metadata": track}
                await listenbrainz.submit(self._http(), token, "playing_now", [listen])
        except listenbrainz.RateLimitedError as error:
            self._paused_until = time.monotonic() + error.seconds
        except ExternalServiceError as error:
            logger.info("Now playing not sent: %s", error)
        except Exception:
            logger.exception("Now playing not sent")
