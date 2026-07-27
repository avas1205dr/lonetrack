from sqlalchemy.orm import Mapped, mapped_column, relationship
from typing import Optional

from app.db.base import Base

class User(Base):
    __tablename__ = "users"
    
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(unique=True, index=True)
    hashed_password: Mapped[Optional[str]] = mapped_column(nullable=True)
    oauth_provider: Mapped[Optional[str]] = mapped_column(nullable=True)
    oauth_id: Mapped[Optional[str]] = mapped_column(nullable=True, unique=True, index=True)
    refresh_tokens = relationship("RefreshToken", back_populates="user")