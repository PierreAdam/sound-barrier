"""wikipedia biographies

Revision ID: c5d81f2a7e36
Revises: e4a19c7d2b58
Create Date: 2026-12-31 10:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c5d81f2a7e36"
down_revision: str | None = "e4a19c7d2b58"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLES = ("artist_info", "external_artist")
COLUMNS = ("wiki_mbid", "wiki_url", "wiki_biography", "wiki_error")
# What Last.fm answers since December 2026 without a Pro subscription.
PRO_REQUIRED = "'Last.fm error 33:%'"


def upgrade() -> None:
    for table in TABLES:
        for column in COLUMNS:
            op.add_column(table, sa.Column(column, sa.Text(), nullable=True))
        op.add_column(
            table, sa.Column("wiki_fetched_at", sa.DateTime(timezone=True), nullable=True)
        )
    # These answers were kept as errors of each artist: they are about the key.
    op.execute(
        f"""
        INSERT INTO server_setting (key, value)
        SELECT 'lastfm_status', '{{"pro_required": true, "checked_at": null}}'::jsonb
        WHERE EXISTS (SELECT 1 FROM artist_info WHERE info_error LIKE {PRO_REQUIRED})
           OR EXISTS (SELECT 1 FROM external_artist WHERE info_error LIKE {PRO_REQUIRED})
           OR EXISTS (SELECT 1 FROM album_info WHERE error LIKE {PRO_REQUIRED})
        ON CONFLICT (key) DO NOTHING
        """
    )
    for table in TABLES:
        op.execute(
            f"UPDATE {table} SET info_error = NULL, info_fetched_at = NULL "
            f"WHERE info_error LIKE {PRO_REQUIRED}"
        )
    op.execute(
        f"UPDATE album_info SET error = NULL, fetched_at = NULL WHERE error LIKE {PRO_REQUIRED}"
    )


def downgrade() -> None:
    op.execute("DELETE FROM server_setting WHERE key = 'lastfm_status'")
    for table in TABLES:
        op.drop_column(table, "wiki_fetched_at")
        for column in reversed(COLUMNS):
            op.drop_column(table, column)
