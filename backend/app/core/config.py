# app/core/config.py
from dotenv import load_dotenv
import os

load_dotenv()

DATABASE_URL = os.environ["DATABASE_URL"]

SECRET_KEY = os.environ["SECRET_KEY"]
ALGORITHM = os.environ["ALGORITHM"]
ACCESS_TOKEN_EXPIRE_MINUTES = int(os.environ.get("ACCESS_TOKEN_EXPIRE_MINUTES", 30))
REFRESH_TOKEN_EXPIRE_MINUTES = int(os.environ.get("REFRESH_TOKEN_EXPIRE_MINUTES", 10080))

GOOGLE_CLIENT_ID = os.environ["GOOGLE_CLIENT_ID"]
GOOGLE_CLIENT_SECRET = os.environ["GOOGLE_CLIENT_SECRET"]

MINIO_ENDPOINT_URL = os.environ["MINIO_ENDPOINT_URL"]
MINIO_PUBLIC_URL = os.getenv("MINIO_PUBLIC_URL", "http://localhost:9000")
MINIO_ROOT_USER = os.environ["MINIO_ROOT_USER"]
MINIO_ROOT_PASSWORD = os.environ["MINIO_ROOT_PASSWORD"]

JAMENDO_CLIENT_ID = os.environ["JAMENDO_CLIENT_ID"]

CELERY_BROKER_URL = os.environ["CELERY_BROKER_URL"]
CELERY_RESULT_BACKEND_URL = os.environ["CELERY_RESULT_BACKEND_URL"]

REDIS_URL = os.environ.get("REDIS_URL")

YT_SESSION_DIR: str = "/data/yt-sessions"
YT_PROXY_LIST_FILE: str | None = "/data/proxies.txt"
YT_POT_PROVIDER_URL: str | None = os.getenv("YT_POT_PROVIDER_URL", "http://pot:4416") or None
YT_MAX_USES_PER_SLOT: int = 40
YT_SLOT_COOLDOWN_BASE: int = 90
YT_SLOT_MAX_FAILS: int = 4

DEEZER_ARLS: str = ""
DEEZER_ARL_FILE: str | None = "/data/deezer-arls.txt"
DEEZER_QUALITIES: str = "MP3_320,MP3_128"

# Какие источники включены (через запятую). Например: ENABLED_SOURCES=soundcloud,youtube
ENABLED_SOURCES = [s.strip() for s in os.getenv("ENABLED_SOURCES", "jamendo,soundcloud,youtube,deezer").split(",") if s.strip()]