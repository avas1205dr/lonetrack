from sqlalchemy import ForeignKey, DateTime, func, Enum as SQLEnum, UniqueConstraint, String, Boolean
from sqlalchemy.orm import mapped_column, Mapped, relationship
from datetime import datetime
import enum

from app.db.base import Base
from app.models.mixins import IdAndCreatedAtMixin, UpdatedMixin
from app.models.library import Track

class PlayHistory(IdAndCreatedAtMixin, Base):
    __tablename__ = "playhistory"
    
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    track_id: Mapped[int] = mapped_column(ForeignKey("tracks.id"))


class ReactionType(str, enum.Enum):
    LIKE = "like"
    DISLIKE = "dislike"

class Reaction(IdAndCreatedAtMixin, Base):
    __tablename__ = "reactions"
    
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    track_id: Mapped[int] = mapped_column(ForeignKey("tracks.id"))
    type: Mapped[ReactionType] = mapped_column(SQLEnum(ReactionType))
    
    __table_args__ = (
        UniqueConstraint("user_id", "track_id"),
    )


class Comment(IdAndCreatedAtMixin, UpdatedMixin, Base):
    __tablename__ = "comments"
    
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    track_id: Mapped[int] = mapped_column(ForeignKey("tracks.id"))
    comment_content: Mapped[str] = mapped_column(String)

class Playlist(IdAndCreatedAtMixin, Base):
    __tablename__ = "playlists"
    
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    title: Mapped[str] = mapped_column(String)
    is_public: Mapped[bool] = mapped_column(Boolean, default=False)
    playlist_tracks: Mapped[list["PlaylistTrack"]] = relationship(
        back_populates="playlist", order_by="PlaylistTrack.position"
    )


class PlaylistTrack(Base):
    __tablename__ = "playlist_track"
    
    playlist_id: Mapped[int] = mapped_column(ForeignKey("playlists.id"), primary_key=True)
    track_id: Mapped[int] = mapped_column(ForeignKey("tracks.id"), primary_key=True)
    position: Mapped[int] = mapped_column()
    
    playlist: Mapped["Playlist"] = relationship(back_populates="playlist_tracks")
    track: Mapped["Track"] = relationship()