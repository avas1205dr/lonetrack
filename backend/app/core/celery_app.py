# app/core/celery_app.py
from celery import Celery

from app.core import config


celery_app = Celery(
    "lonetrack",
    broker=config.CELERY_BROKER_URL,
    backend=config.CELERY_RESULT_BACKEND_URL,
    include=["app.tasks.track_import"],
)

celery_app.conf.task_routes = {"app.tasks.track_import.*": {"queue": "import"}}
celery_app.conf.task_default_queue = "default"
