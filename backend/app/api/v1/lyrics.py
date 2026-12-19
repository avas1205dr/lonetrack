from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.models.lyrics import LyricsChoice

router = APIRouter(prefix="/lyrics", tags=["lyrics"])
Source = Literal["jamendo", "soundcloud", "youtube", "deezer", "user_upload"]
TrackId = Annotated[str, Query(min_length=1, max_length=250)]


class TrackRef(BaseModel):
    source: Source
    track: str = Field(min_length=1, max_length=250)
    record_id: int = Field(strict=True, gt=0, le=9_007_199_254_740_991)


class Choice(BaseModel):
    record_id: int | None = None
    rejected: list[int] = Field(default_factory=list)


def installation(request: Request) -> str:
    value = request.session.get("lyrics_installation")
    if not value:
        value = uuid4().hex
        request.session["lyrics_installation"] = value
    return value


async def get_choice(db, owner, source, track, lock=False):
    stmt = select(LyricsChoice).where(
        LyricsChoice.installation == owner, LyricsChoice.source == source, LyricsChoice.external_id == track,
    )
    return await db.scalar(stmt.with_for_update() if lock else stmt)


@router.get("/choice", response_model=Choice)
async def read_choice(source: Source, track: TrackId, request: Request, response: Response,
                      db: AsyncSession = Depends(get_db)):
    response.headers["Cache-Control"] = "private, no-store"
    row = await get_choice(db, installation(request), source, track)
    return Choice(record_id=row.record_id, rejected=row.rejected) if row else Choice()


@router.put("/choice", response_model=Choice)
async def confirm_choice(payload: TrackRef, request: Request, response: Response,
                         db: AsyncSession = Depends(get_db)):
    response.headers["Cache-Control"] = "private, no-store"
    owner = installation(request)
    statement = insert(LyricsChoice).values(
        installation=owner, source=payload.source, external_id=payload.track, record_id=payload.record_id, rejected=[],
    )
    await db.execute(statement.on_conflict_do_nothing(index_elements=["installation", "source", "external_id"]))
    row = await get_choice(db, owner, payload.source, payload.track, lock=True)
    row.record_id = payload.record_id
    row.rejected = [record for record in row.rejected if record != payload.record_id]
    result = Choice(record_id=row.record_id, rejected=row.rejected)
    await db.commit()
    return result


@router.post("/choice/reject", response_model=Choice)
async def reject_choice(payload: TrackRef, request: Request, response: Response,
                        db: AsyncSession = Depends(get_db)):
    response.headers["Cache-Control"] = "private, no-store"
    row = await get_choice(db, installation(request), payload.source, payload.track, lock=True)
    if row is None:
        return Choice()
    if row.record_id not in (None, payload.record_id):
        raise HTTPException(409, "Выбор изменился в другой вкладке. Откройте текст заново.")
    row.record_id = None
    row.rejected = list(dict.fromkeys([*row.rejected, payload.record_id]))[-24:]
    result = Choice(rejected=row.rejected)
    await db.commit()
    return result


@router.post("/choice/reset", response_model=Choice)
async def reset_rejections(source: Source, track: TrackId, request: Request, response: Response,
                           db: AsyncSession = Depends(get_db)):
    response.headers["Cache-Control"] = "private, no-store"
    row = await get_choice(db, installation(request), source, track, lock=True)
    if row is None:
        return Choice()
    row.rejected = []
    result = Choice(record_id=row.record_id)
    await db.commit()
    return result
