"""The caller's ListenBrainz account: their listens are reported there when they ask for it
(My account)."""

from fastapi import APIRouter, HTTPException, Request, status

from app.api.deps import ApiModel, CurrentCaller, DbSession, cipher
from app.core.db import release
from app.external import ExternalServiceError, listenbrainz
from app.services import listens
from app.services.listens import ListenReporter

router = APIRouter(prefix="/listenbrainz", tags=["listenbrainz"])


class ListenBrainzOut(ApiModel):
    username: str | None  # on ListenBrainz; None: not connected. The token is never sent back
    report: bool
    pending: int  # listens not sent yet
    error: str | None  # why nothing is sent (the token was revoked)


class ListenBrainzIn(ApiModel):
    token: str | None = None  # None keeps the current one; else checked with ListenBrainz
    report: bool | None = None  # None keeps the current choice


async def _out(session: DbSession, caller: CurrentCaller) -> ListenBrainzOut:
    found = await listens.status(session, caller.user.id)
    return ListenBrainzOut(
        username=found.username, report=found.report, pending=found.pending, error=found.error
    )


@router.get("")
async def get_listenbrainz(caller: CurrentCaller, session: DbSession) -> ListenBrainzOut:
    return await _out(session, caller)


@router.put("")
async def set_listenbrainz(
    body: ListenBrainzIn, request: Request, caller: CurrentCaller, session: DbSession
) -> ListenBrainzOut:
    token = (body.token or "").strip()
    if token:
        await release(session)  # checked online
        try:
            username = await listenbrainz.check_token(request.app.state.http, token)
        except listenbrainz.InvalidTokenError as error:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, str(error)) from None
        except ExternalServiceError as error:
            raise HTTPException(status.HTTP_502_BAD_GATEWAY, str(error)) from None
        await listens.connect(session, caller.user.id, token, username, cipher(request))
    if body.report is not None:
        await listens.set_report(session, caller.user.id, body.report)
    await session.commit()
    reporter: ListenReporter = request.app.state.listen_reporter
    reporter.wake()  # listens may have waited for a working token
    return await _out(session, caller)


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
async def disconnect_listenbrainz(caller: CurrentCaller, session: DbSession) -> None:
    """Forgets the token and the listens not sent yet."""
    await listens.disconnect(session, caller.user.id)
    await session.commit()
