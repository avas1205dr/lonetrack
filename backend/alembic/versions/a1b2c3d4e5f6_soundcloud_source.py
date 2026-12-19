"""soundcloud source, artist.source, track.mime_type

Revision ID: a1b2c3d4e5f6
Revises: c27f67090d23
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "a1b2c3d4e5f6"
down_revision = "c27f67090d23"
branch_labels = None
depends_on = None

SOURCE_ENUM = postgresql.ENUM(
    "jamendo", "soundcloud", "user_upload", name="sourcetype", create_type=False
)
STATUS_ENUM = postgresql.ENUM(
    "pending", "ready", "failed", name="trackstatus", create_type=False
)


def _has_type(bind, name: str) -> bool:
    return bind.execute(
        sa.text("SELECT 1 FROM pg_type WHERE typname = :n"), {"n": name}
    ).scalar() is not None


def _labels(bind, type_name: str) -> set[str]:
    rows = bind.execute(
        sa.text(
            "SELECT e.enumlabel FROM pg_enum e "
            "JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = :n"
        ),
        {"n": type_name},
    )
    return {r[0] for r in rows}


def _align_enum(bind, type_name: str, mapping: dict[str, str], create_sql: str) -> None:
    if not _has_type(bind, type_name):
        op.execute(create_sql)
        return
    labels = _labels(bind, type_name)
    for old, new in mapping.items():
        if old in labels and new not in labels:
            op.execute(f"ALTER TYPE {type_name} RENAME VALUE '{old}' TO '{new}'")


def upgrade() -> None:
    bind = op.get_bind()

    _align_enum(
        bind, "sourcetype",
        {"JAMENDO": "jamendo", "USER_UPLOAD": "user_upload"},
        "CREATE TYPE sourcetype AS ENUM ('jamendo', 'soundcloud', 'user_upload')",
    )
    _align_enum(
        bind, "trackstatus",
        {"PENDING": "pending", "READY": "ready", "FAILED": "failed"},
        "CREATE TYPE trackstatus AS ENUM ('pending', 'ready', 'failed')",
    )
    op.execute("ALTER TYPE sourcetype ADD VALUE IF NOT EXISTS 'soundcloud'")

    op.add_column("artists", sa.Column("source", SOURCE_ENUM, nullable=True))
    op.create_index("ix_artists_source", "artists", ["source"])
    op.create_unique_constraint(
        "uq_artist_source_external_id", "artists", ["source", "external_id"]
    )

    op.add_column(
        "tracks",
        sa.Column("mime_type", sa.String(64), nullable=False, server_default="audio/mpeg"),
    )
    op.create_unique_constraint(
        "uq_track_source_external_id", "tracks", ["source", "external_id"]
    )


def downgrade() -> None:
    op.drop_constraint("uq_track_source_external_id", "tracks", type_="unique")
    op.drop_column("tracks", "mime_type")
    op.drop_constraint("uq_artist_source_external_id", "artists", type_="unique")
    op.drop_index("ix_artists_source", table_name="artists")
    op.drop_column("artists", "source")