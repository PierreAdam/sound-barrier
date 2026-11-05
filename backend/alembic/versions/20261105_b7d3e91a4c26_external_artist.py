"""external artist

Revision ID: b7d3e91a4c26
Revises: 80fae0cbfac9
Create Date: 2026-11-05 10:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "b7d3e91a4c26"
down_revision: str | None = "80fae0cbfac9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "external_artist",
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("name_key", sa.Text(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("viewed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("lastfm_mbid", sa.Text(), nullable=True),
        sa.Column("lastfm_url", sa.Text(), nullable=True),
        sa.Column("summary", sa.Text(), nullable=True),
        sa.Column("biography", sa.Text(), nullable=True),
        sa.Column("listeners", sa.Integer(), nullable=True),
        sa.Column(
            "tags", postgresql.ARRAY(sa.Text()), server_default=sa.text("'{}'"), nullable=False
        ),
        sa.Column("similar", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("top_tracks", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("info_fetched_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("info_error", sa.Text(), nullable=True),
        sa.Column("picture_source", sa.Text(), nullable=True),
        sa.Column("picture_page_url", sa.Text(), nullable=True),
        sa.Column("picture_content_type", sa.Text(), nullable=True),
        sa.Column("picture_fetched_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("picture_error", sa.Text(), nullable=True),
        sa.Column("discography_mbid", sa.Text(), nullable=True),
        sa.Column("mbid_source", sa.Text(), nullable=True),
        sa.Column(
            "discography",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column("discography_fetched_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("discography_error", sa.Text(), nullable=True),
        sa.Column(
            "track_albums",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column("track_albums_fetched_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_external_artist")),
        sa.UniqueConstraint("name_key", name=op.f("uq_external_artist_name_key")),
    )


def downgrade() -> None:
    op.drop_table("external_artist")
