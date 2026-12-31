"""Listens reported to ListenBrainz (see services/listens.py)."""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import ForeignKey, LargeBinary, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, bigint_pk


class ListenBrainzAccount(Base):
    """The ListenBrainz account of a user who wants their listens reported there."""

    __tablename__ = "listenbrainz_account"

    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("app_user.id", ondelete="CASCADE"), primary_key=True
    )
    token_enc: Mapped[bytes] = mapped_column(LargeBinary)  # encrypted like passwords
    username: Mapped[str]  # on ListenBrainz
    report: Mapped[bool] = mapped_column(server_default=text("true"))
    error: Mapped[str | None]  # the token does not work any more: nothing is sent
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class PendingListen(Base):
    """A listen not sent yet; removed once ListenBrainz has it. The track is described as it
    was when played (the song may change or go meanwhile)."""

    __tablename__ = "pending_listen"

    id: Mapped[int] = bigint_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("app_user.id", ondelete="CASCADE"), index=True
    )
    listened_at: Mapped[datetime]
    track: Mapped[dict[str, Any]]  # ListenBrainz' `track_metadata`
