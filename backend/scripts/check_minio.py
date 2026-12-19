# Check for minio connect (this will create track.txt to basket)
# uv run python -m scripts/check_minio.py
# (from .../backend/)

import asyncio
import aioboto3
from typing import cast, AsyncContextManager

from app.core import config

async def main():
    session = aioboto3.Session()
    async with cast(
        AsyncContextManager,
        session.client(
        "s3",
        endpoint_url=config.MINIO_ENDPOINT_URL,
        aws_access_key_id=config.MINIO_ROOT_USER,
        aws_secret_access_key=config.MINIO_ROOT_PASSWORD,
    )) as s3:
        await s3.put_object(Bucket="music-tracks", Key="track.txt", Body=b"hello minio")
        
        response = await s3.list_objects_v2(Bucket="music-tracks")
        print(response)
        
asyncio.run(main())