import asyncio
from datetime import timedelta

from app.db.session import async_session
from app.models.library import Track, SourceType, TrackStatus


async def main():
    async with async_session() as db:
        track = Track(
            name="Test",
            duration=timedelta(minutes=2, seconds=3),
            source=SourceType.JAMENDO,
            external_id="1537377",
        )
        
        db.add(track)
        await db.commit()
        await db.refresh(track)
        print(track.id)
        
asyncio.run(main())