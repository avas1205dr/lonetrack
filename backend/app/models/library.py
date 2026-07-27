from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy import Text as SQLText, Table, Column, ForeignKey, String
from typing import Optional
from datetime import timedelta

from app.db.base import Base
from app.models.mixins import IdAndCreatedAtMixin


artist_track_assotiation = Table(
    "artist_track",
    Base.metadata,
    Column("artist_id", ForeignKey("artists.id"), primary_key=True),
    Column("track_id", ForeignKey("tracks.id"), primary_key=True),
)


class Artist(IdAndCreatedAtMixin, Base):
    __tablename__ = "artists"
    
    name: Mapped[str] = mapped_column(index=True)
    tracks: Mapped[list["Track"]] = relationship(
        secondary=artist_track_assotiation, back_populates="artists"
    )
    albums: Mapped[list["Album"]] = relationship(back_populates="artist")

class Album (IdAndCreatedAtMixin, Base):
    __tablename__ = "albums"
    
    title: Mapped[str] = mapped_column(index=True)
    artist_id: Mapped[int] = mapped_column(ForeignKey("artists.id"))
    cover_url: Mapped[str] = mapped_column(index=True)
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
    file_url: Mapped[str] = mapped_column(unique=True, index=True)
    genre_tags: Mapped[list[str]] = mapped_column(ARRAY(String), default=list)
    album_id: Mapped[Optional[int]] = mapped_column(ForeignKey("albums.id"))
    album: Mapped[Optional["Album"]] = relationship(back_populates="tracks")
