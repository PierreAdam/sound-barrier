"""The remote control's WebSocket, over a real connection: it ends with the web session."""

import asyncio
import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import pytest
import uvicorn
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import delete, select
from websockets.asyncio.client import ClientConnection, connect
from websockets.exceptions import ConnectionClosed

from app.api import remote
from app.core.db import Database
from app.models import AppUser, WebSession
from app.services.server_player import ServerPlayers, ffmpeg_path
from tests.integration.conftest import SubsonicUser, signed_in

pytestmark = pytest.mark.integration


@pytest.fixture
async def address(app: FastAPI) -> AsyncIterator[str]:
    server = uvicorn.Server(
        uvicorn.Config(app, host="127.0.0.1", port=0, lifespan="off", log_config=None)
    )
    serving = asyncio.create_task(server.serve())
    for _ in range(500):
        if server.started:
            break
        await asyncio.sleep(0.01)
    port = server.servers[0].sockets[0].getsockname()[1]
    yield f"ws://127.0.0.1:{port}/api/remote/ws"
    server.should_exit = True
    await serving


@asynccontextmanager
async def _tab(address: str, web: AsyncClient) -> AsyncIterator[ClientConnection]:
    cookie = "; ".join(f"{c.name}={c.value}" for c in web.cookies.jar)
    async with connect(address, additional_headers={"Cookie": cookie}) as socket:
        await _answers(socket)
        yield socket


async def _answers(socket: ClientConnection) -> None:
    await socket.send(json.dumps({"type": "remote"}))
    message = json.loads(await asyncio.wait_for(socket.recv(), 5))
    assert message["type"] == "targets"


async def _ended(socket: ClientConnection) -> None:
    with pytest.raises(ConnectionClosed):
        while True:
            await asyncio.wait_for(socket.recv(), 5)
    assert socket.close_code == 1008


async def test_signing_out_ends_that_session_only(
    app: FastAPI, address: str, user: SubsonicUser
) -> None:
    async with (
        signed_in(app, user) as here,
        signed_in(app, user) as there,
        _tab(address, here) as mine,
        _tab(address, there) as other,
    ):
        await here.post("/api/auth/logout")
        await _ended(mine)
        await _answers(other)


async def test_a_new_password_ends_the_other_sessions(
    app: FastAPI, address: str, user: SubsonicUser, admin: SubsonicUser
) -> None:
    async with (
        signed_in(app, user) as here,
        signed_in(app, user) as there,
        _tab(address, here) as mine,
        _tab(address, there) as other,
    ):
        changed = await here.put("/api/auth/password", json={"password": "another-one"})
        assert changed.is_success, changed.text
        await _ended(other)
        await _answers(mine)
        # By an admin: every session.
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as api:
            params = admin.params(username=user.username, password="yet-another")
            answer = await api.get("/rest/changePassword", params=params)
        assert answer.json()["subsonic-response"]["status"] == "ok"
        await _ended(mine)


@pytest.mark.skipif(ffmpeg_path() is None, reason="ffmpeg is not installed")
async def test_a_deleted_user_is_cut_off(
    app: FastAPI, address: str, db: Database, user: SubsonicUser, admin: SubsonicUser
) -> None:
    async with db.session() as session:
        user_id = await session.scalar(select(AppUser.id).where(AppUser.username == user.username))
    assert user_id is not None
    async with signed_in(app, user) as web, _tab(address, web) as tab:
        key = (await web.post("/api/server-player")).json()["key"]
        assert (await web.get(f"/api/stream/{key}/info")).status_code == 200
        answer = await web.get("/rest/deleteUser", params=admin.params(username=user.username))
        assert answer.json()["subsonic-response"]["status"] == "ok"
        await _ended(tab)
        assert (await web.get(f"/api/stream/{key}/info")).status_code == 404
    players: ServerPlayers = app.state.server_players
    assert players.of(user_id) is None


async def test_a_session_closed_elsewhere_is_noticed(
    app: FastAPI,
    address: str,
    db: Database,
    user: SubsonicUser,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(remote, "CHECK_SESSION_SECONDS", 0.1)
    async with signed_in(app, user) as web, _tab(address, web) as tab:
        await asyncio.sleep(0.3)
        await _answers(tab)  # still signed in
        async with db.session() as session:
            owner = select(AppUser.id).where(AppUser.username == user.username)
            await session.execute(delete(WebSession).where(WebSession.user_id.in_(owner)))
            await session.commit()
        await _ended(tab)
