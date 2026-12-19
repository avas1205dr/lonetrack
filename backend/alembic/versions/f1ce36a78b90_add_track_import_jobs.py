"""Durable leases for track import jobs; existing tracks are not rewritten."""

from alembic import op
import sqlalchemy as sa

revision = "f1ce36a78b90"
down_revision = "d4a01df6e3bc"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "track_import_jobs",
        sa.Column("track_id", sa.Integer(), sa.ForeignKey("tracks.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("generation", sa.String(32), nullable=False),
        sa.Column("phase", sa.String(16), nullable=False),
        sa.Column("lease_until", sa.DateTime(timezone=True), nullable=False),
        sa.Column("failure_code", sa.String(24), nullable=True),
        if_not_exists=True,
    )


def downgrade() -> None:
    op.drop_table("track_import_jobs", if_exists=True)
