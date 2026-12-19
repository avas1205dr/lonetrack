# app/core/storage.py
import aioboto3
from typing import cast, AsyncContextManager

from app.core import config

def _get_client_cm():
    session = aioboto3.Session()
    return cast(AsyncContextManager,
        session.client(
            "s3",
            endpoint_url=config.MINIO_ENDPOINT_URL,
            aws_access_key_id=config.MINIO_ROOT_USER,
            aws_secret_access_key=config.MINIO_ROOT_PASSWORD,
        )
    )


async def upload_bytes(bucket: str, key: str, data: bytes, content_type: None | str = None) -> None:
    async with _get_client_cm() as s3:
        await s3.put_object(Bucket=bucket, Key=key, Body=data, **({"ContentType": content_type} if content_type else {}))

async def get_presigned_url(
    bucket: str, key: str, expires_in=3600, content_type: str | None = None
) -> str:
    params = {"Bucket": bucket, "Key": key}
    if content_type:
        params["ResponseContentType"] = content_type
    async with _get_client_cm() as s3:
        return await s3.generate_presigned_url(
            "get_object", Params=params, ExpiresIn=expires_in,
        )