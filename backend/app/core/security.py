import jwt
from datetime import datetime, timedelta, timezone
from passlib.context import CryptContext
from hashlib import sha256

from app.core import config

pwd_context = CryptContext(schemes=["argon2"], deprecated="auto")

def hash_password(password: str) -> str:
    return pwd_context.hash(password)

def verify_password(plain: str, hashed: str) -> bool:
    return pwd_context.verify(plain, hashed)

def create_access_token(payload: dict) -> str:
    payload["exp"] = datetime.now(timezone.utc) + timedelta(minutes=config.ACCESS_TOKEN_EXPIRE_MINUTES)
    
    token = jwt.encode(payload, key=config.SECRET_KEY, algorithm=config.ALGORITHM)
    
    return token

def create_refresh_token(payload: dict) -> str:
    payload["exp"] = datetime.now(timezone.utc) + timedelta(minutes=config.REFRESH_TOKEN_EXPIRE_MINUTES)
    
    token = jwt.encode(payload, key=config.SECRET_KEY, algorithm=config.ALGORITHM)
    
    return token

def hash_token(token: str):
    bytes_token = token.encode("utf8")
    return sha256(bytes_token).hexdigest()