"""listenbrainz discoveries

Revision ID: b7e20c9a5d41
Revises: a94b6d0e3f18
Create Date: 2026-12-31 16:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "b7e20c9a5d41"
down_revision: str | None = "a94b6d0e3f18"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLES = ("artist_info", "external_artist")
LISTS = ("lb_similar", "lb_top_tracks")


def upgrade() -> None:
    for table in TABLES:
        op.add_column(table, sa.Column("lb_mbid", sa.Text(), nullable=True))
        for column in LISTS:
            op.add_column(
                table,
                sa.Column(
                    column,
                    postgresql.JSONB(astext_type=sa.Text()),
                    server_default=sa.text("'[]'::jsonb"),
                    nullable=False,
                ),
            )
        op.add_column(table, sa.Column("lb_fetched_at", sa.DateTime(timezone=True), nullable=True))
        op.add_column(table, sa.Column("lb_error", sa.Text(), nullable=True))


def downgrade() -> None:
    for table in TABLES:
        for column in ("lb_error", "lb_fetched_at", *reversed(LISTS), "lb_mbid"):
            op.drop_column(table, column)
