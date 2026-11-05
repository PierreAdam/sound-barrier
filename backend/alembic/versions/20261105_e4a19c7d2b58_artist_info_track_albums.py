"""artist info track albums

Revision ID: e4a19c7d2b58
Revises: b7d3e91a4c26
Create Date: 2026-11-05 16:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "e4a19c7d2b58"
down_revision: str | None = "b7d3e91a4c26"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "artist_info",
        sa.Column(
            "track_albums",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
    )
    op.add_column("artist_info", sa.Column("track_albums_mbid", sa.Text(), nullable=True))
    op.add_column(
        "artist_info",
        sa.Column("track_albums_fetched_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("artist_info", "track_albums_fetched_at")
    op.drop_column("artist_info", "track_albums_mbid")
    op.drop_column("artist_info", "track_albums")
