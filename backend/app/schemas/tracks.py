# app/schemas/tracks.py
from pydantic import BaseModel, ConfigDict
from typing import Optional
from datetime import datetime, timedelta

from app.models.library import TrackStatus, SourceType

class TrackRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    
    id: int
    name: str
    status: TrackStatus
    source: SourceType
    external_id: Optional[str] = None
    created_at: datetime
    duration: timedelta
    error: Optional[str] = None  # причина, если status = failed
    preparation: Optional[str] = None
    retryable: bool = True
