# app/models/library.py
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy import (
    Enum as SQLEnum, Text as SQLText, Table, Column,
    ForeignKey, String, UniqueConstraint, BigInteger,
    Text, DateTime
)
from typing import Optional
from datetime import timedelta, datetime
import enum


from app.db.base import Base
from app.models.mixins import IdAndCreatedAtMixin


def _pg_enum(enum_cls: type[enum.Enum], name: str) -> SQLEnum:
    return SQLEnum(enum_cls, name=name, values_callable=lambda x: [e.value for e in x])


artist_track_assotiation = Table(
    "artist_track",
    Base.metadata,
    Column("artist_id", ForeignKey("artists.id"), primary_key=True),
    Column("track_id", ForeignKey("tracks.id"), primary_key=True),
)


class SourceType(str, enum.Enum):
    JAMENDO = "jamendo"
    SOUNDCLOUD = "soundcloud"
    YOUTUBE = "youtube"
    DEEZER = "deezer"
    USER_UPLOAD = "user_upload"


class TrackStatus(str, enum.Enum):
    PENDING = "pending"
    READY = "ready"
    FAILED = "failed"


class Artist(IdAndCreatedAtMixin, Base):
    __tablename__ = "artists"

    name: Mapped[str] = mapped_column(index=True)
    external_id: Mapped[Optional[str]] = mapped_column(String, index=True, nullable=True)
    source: Mapped[Optional[SourceType]] = mapped_column(
        _pg_enum(SourceType, "sourcetype"), nullable=True, index=True
    )
    tracks: Mapped[list["Track"]] = relationship(
        secondary=artist_track_assotiation, back_populates="artists"
    )
    albums: Mapped[list["Album"]] = relationship(back_populates="artist")

    __table_args__ = (
        UniqueConstraint("source", "external_id", name="uq_artist_source_external_id"),
    )


class Album(IdAndCreatedAtMixin, Base):
    __tablename__ = "albums"

    title: Mapped[str] = mapped_column(index=True)
    artist_id: Mapped[int] = mapped_column(ForeignKey("artists.id"))
    cover_url: Mapped[str] = mapped_column(index=True)
    external_id: Mapped[Optional[str]] = mapped_column(String, index=True, nullable=True)
    artist: Mapped["Artist"] = relationship(back_populates="albums")
    tracks: Mapped[list["Track"]] = relationship(back_populates="album")


class Track(IdAndCreatedAtMixin, Base):
    __tablename__ = "tracks"

    name: Mapped[str] = mapped_column(index=True)
    duration: Mapped[timedelta]
    lyrics: Mapped[Optional[str]] = mapped_column(SQLText, nullable=True)
    artists: Mapped[list["Artist"]] = relationship(
        secondary=artist_track_assotiation, back_populates="tracks"
    )
    file_url: Mapped[Optional[str]] = mapped_column(unique=True, index=True, nullable=True)
    mime_type: Mapped[str] = mapped_column(String(64), nullable=False, server_default="audio/mpeg")
    source: Mapped[SourceType] = mapped_column(
        _pg_enum(SourceType, "sourcetype"), server_default=SourceType.USER_UPLOAD.value
    )
    external_id: Mapped[Optional[str]] = mapped_column(String, nullable=True, index=True)
    license_url: Mapped[Optional[str]] = mapped_column(String, nullable=True)

    status: Mapped[TrackStatus] = mapped_column(
        _pg_enum(TrackStatus, "trackstatus"), index=True, server_default=TrackStatus.PENDING.value
    )

    genre_tags: Mapped[list[str]] = mapped_column(ARRAY(String), default=list)
    album_id: Mapped[Optional[int]] = mapped_column(ForeignKey("albums.id"))
    album: Mapped[Optional["Album"]] = relationship(back_populates="tracks")
    
    size_bytes: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    fetched_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)

    __table_args__ = (
        UniqueConstraint("source", "external_id", name="uq_track_source_external_id"),
    )