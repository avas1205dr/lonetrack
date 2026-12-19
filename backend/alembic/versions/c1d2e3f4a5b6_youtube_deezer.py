"""youtube, deezer sources and track fetch fields

Revision ID: c1d2e3f4a5b6
Revises: a1b2c3d4e5f6
"""
from alembic import op

revision = "c1d2e3f4a5b6"
down_revision = "a1b2c3d4e5f6"  # ПРОВЕРЬ: должно совпадать с выводом `alembic heads`
branch_labels = None
depends_on = None


def upgrade() -> None:
    # ADD VALUE нельзя выполнять внутри транзакции
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE sourcetype ADD VALUE IF NOT EXISTS 'youtube'")
        op.execute("ALTER TYPE sourcetype ADD VALUE IF NOT EXISTS 'deezer'")
    # IF NOT EXISTS: безопасно, даже если часть колонок уже есть в базе
    op.execute("ALTER TABLE tracks ADD COLUMN IF NOT EXISTS size_bytes BIGINT")
    op.execute("ALTER TABLE tracks ADD COLUMN IF NOT EXISTS fetched_at TIMESTAMP WITH TIME ZONE")
    op.execute("ALTER TABLE tracks ADD COLUMN IF NOT EXISTS error TEXT")


def downgrade() -> None:
    op.execute("ALTER TABLE tracks DROP COLUMN IF EXISTS error")
    op.execute("ALTER TABLE tracks DROP COLUMN IF EXISTS fetched_at")
    op.execute("ALTER TABLE tracks DROP COLUMN IF EXISTS size_bytes")
    # значения enum в PostgreSQL удалить нельзя, поэтому они остаются
