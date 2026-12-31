"""provider per feature

The external services settings name the provider of each feature. What was used so far is
kept: Last.fm came first when its key worked (Pro), then Wikipedia and ListenBrainz.

Revision ID: c91d5e7a2b60
Revises: b7e20c9a5d41
Create Date: 2026-12-31 18:00:00.000000
"""

from collections.abc import Sequence
from typing import Any

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "c91d5e7a2b60"
down_revision: str | None = "b7e20c9a5d41"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SETTINGS = sa.table(
    "server_setting", sa.column("key", sa.Text()), sa.column("value", postgresql.JSONB())
)


def _load(key: str) -> dict[str, Any] | None:
    query = sa.select(SETTINGS.c.value).where(SETTINGS.c.key == key)
    return op.get_bind().execute(query).scalar_one_or_none()


def _save(value: dict[str, Any]) -> None:
    op.execute(SETTINGS.update().where(SETTINGS.c.key == "external_services").values(value=value))


def choices(old: dict[str, Any], *, pro_required: bool) -> dict[str, Any]:
    """The new settings for these old ones."""
    new = dict(old)
    wikipedia = new.pop("wikipedia", True)
    key = bool(old.get("lastfm_key_enc"))
    works = key and not pro_required
    if works or (key and not wikipedia):  # without Pro: what it once said still shows
        new["biography_source"] = "lastfm"
    else:
        new["biography_source"] = "wikipedia" if wikipedia else "none"
    lastfm = works or (key and not old.get("listenbrainz_token_enc"))
    new["similar_source"] = new["top_songs_source"] = "lastfm" if lastfm else "listenbrainz"
    new["album_notes_source"] = "lastfm" if works else "none"
    fanart = ["fanarttv"] if old.get("fanart_key_enc") else []
    new["cover_sources"] = ["deezer", "coverartarchive", *fanart]
    new["musicbrainz_books"] = old.get("musicbrainz", True)
    return new


def upgrade() -> None:
    old = _load("external_services")
    if old is not None:
        status = _load("lastfm_status") or {}
        _save(choices(old, pro_required=bool(status.get("pro_required"))))


def downgrade() -> None:
    new = _load("external_services")
    if new is None:
        return
    old = dict(new)
    old["wikipedia"] = old.pop("biography_source", "wikipedia") == "wikipedia"
    for name in (
        "similar_source",
        "top_songs_source",
        "album_notes_source",
        "cover_sources",
        "musicbrainz_books",
    ):
        old.pop(name, None)
    _save(old)
