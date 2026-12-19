import asyncio
from starlette.middleware.sessions import SessionMiddleware
from fastapi import FastAPI, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.auth import router as auth_router
from app.api.v1.users import router as users_router
from app.api.v1.tracks import router as tracks_router
from app.api.v1.lyrics import router as lyrics_router
from app.api.v1.recordings import router as recordings_router
from app.api.v1.recommendations import router as recommendations_router
from app.core import config
from app.db.session import get_db

app = FastAPI()

app.include_router(auth_router)
app.include_router(users_router)
app.include_router(tracks_router)
app.include_router(lyrics_router)
app.include_router(recordings_router)
app.include_router(recommendations_router)

app.add_middleware(SessionMiddleware, secret_key=config.SECRET_KEY)

@app.get("/health")
def health():
    return {"status": "ok"}

@app.get("/db-check")
async def db_check(db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(1))
    return {"result": result.scalar()}