from sqlalchemy import BigInteger, JSON, String
from sqlalchemy.orm import Mapped, mapped_column
from app.db.base import Base


class LyricsChoice(Base):
    __tablename__ = "lyrics_choices"
    installation: Mapped[str] = mapped_column(String(32), primary_key=True)
    source: Mapped[str] = mapped_column(String(24), primary_key=True)
    external_id: Mapped[str] = mapped_column(String(250), primary_key=True)
    record_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    rejected: Mapped[list[int]] = mapped_column(JSON, nullable=False, default=list)
