"""Remote control's WebSocket (services/remote.py): signed in with the web UI's session
cookie, from the web UI's own origin only (browsers send cookies with cross-site
WebSockets too: another site must not drive the user's players)."""

import asyncio
import contextlib
import json
import logging
from typing import Any
from urllib.parse import urlsplit

from fastapi import APIRouter, WebSocket, WebSocketDisconnect, status

from app.api.deps import SESSION_COOKIE
from app.core.db import Database
from app.models import AppUser, WebSession
from app.services import web_sessions
from app.services.remote import RemoteHub, as_object

router = APIRouter(prefix="/remote", tags=["remote"])

log = logging.getLogger(__name__)

# The session is looked up again this often: it may expire, or be closed by another process
# (the command line). Signing out here ends the connection at once (RemoteHub.sign_out).
CHECK_SESSION_SECONDS = 60.0
MAX_MESSAGE = 4 * 1024 * 1024  # a queue of 5000 tracks (a state or a command: far smaller)


def _same_origin(websocket: WebSocket) -> bool:
    """Browsers always send Origin: it must be the host the page was served from. Without
    one (not a browser), the session cookie still has to be there."""
    origin = websocket.headers.get("origin")
    if origin is None:
        return True
    return urlsplit(origin).netloc.lower() == websocket.headers.get("host", "").lower()


@router.websocket("/ws")
async def remote_socket(websocket: WebSocket) -> None:
    if not _same_origin(websocket):
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return
    db: Database = websocket.app.state.db
    token = websocket.cookies.get(SESSION_COOKIE)

    async def signed_in() -> tuple[WebSession, AppUser] | None:
        async with db.session() as session:
            found = await web_sessions.resolve(session, token) if token else None
            await session.commit()
            return found

    found = await signed_in()
    if found is None:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return
    web_session, user = found
    await websocket.accept()

    hub: RemoteHub = websocket.app.state.remote
    lock = asyncio.Lock()  # sends come from this connection and from the others'

    async def send(message: dict[str, Any]) -> None:
        async with lock:
            await websocket.send_json(message)

    revoked = asyncio.Event()

    async def guard() -> None:
        """Closes the connection once its session is over."""
        while not revoked.is_set():
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(revoked.wait(), CHECK_SESSION_SECONDS)
                break
            try:
                if await signed_in() is None:
                    revoked.set()
            except Exception:  # the database is away: checked again later
                log.warning("Remote control: could not check a session", exc_info=True)
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)

    member = hub.join(user.id, send)
    member.session_id = web_session.id
    member.revoke = revoked.set
    guarding = asyncio.create_task(guard(), name="remote-session-guard")
    try:
        while not revoked.is_set():
            text = await websocket.receive_text()
            if revoked.is_set():
                break
            if len(text) > MAX_MESSAGE:
                await websocket.close(code=status.WS_1009_MESSAGE_TOO_BIG)
                break
            try:
                message = as_object(json.loads(text))
            except ValueError:
                continue
            if message is not None:
                await hub.handle(member, message)
    except WebSocketDisconnect:
        pass
    finally:
        if not revoked.is_set():
            guarding.cancel()
        await asyncio.gather(guarding, return_exceptions=True)
        await hub.leave(member)
