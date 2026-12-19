"""Private recording choices; no third-party lyric text."""

import sqlalchemy as sa
from alembic import op

revision = "d4a01df6e3bc"
down_revision = "c1d2e3f4a5b6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "lyrics_choices",
        sa.Column("installation", sa.String(32), primary_key=True),
        sa.Column("source", sa.String(24), primary_key=True),
        sa.Column("external_id", sa.String(250), primary_key=True),
        sa.Column("record_id", sa.BigInteger(), nullable=True),
        sa.Column("rejected", sa.JSON(), nullable=False),
        if_not_exists=True,
    )


def downgrade() -> None:
    op.drop_table("lyrics_choices", if_exists=True)
