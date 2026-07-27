from datetime import datetime, timezone, timedelta
from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.orm import selectinload
from sqlalchemy.ext.asyncio import AsyncSession


from app.api.deps import get_current_user
from app.core import config
from app.db.session import get_db
from app.models.user import User
from app.models.auth import RefreshToken
from app.schemas.user import UserCreate, UserRead
from app.schemas.auth import RefreshTokenIn
from app.core.security import (
    hash_password, verify_password, 
    create_access_token, create_refresh_token,
    hash_token
)

router = APIRouter(prefix="/auth", tags=["auth"])

@router.post("/register", response_model=UserRead)
async def register(data: UserCreate, db: AsyncSession = Depends(get_db)):
    existing = await db.execute(select(User).where(User.email == data.email))
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="Email already registered")
    
    user = User(email=data.email, hashed_password=hash_password(data.password))
    db.add(user)
    await db.commit()
    await db.refresh(user)
    return user


@router.post("/refresh")
async def refresh_token(data: RefreshTokenIn, db: AsyncSession = Depends(get_db)):
    token_hash = hash_token(data.refresh_token)
    result = await db.execute(
        select(RefreshToken)
        .where(RefreshToken.token==token_hash)
        .options(selectinload(RefreshToken.user))
    )
    token_record = result.scalar_one_or_none()
    
    if token_record is None or token_record.revoked or token_record.expires_at < datetime.now(timezone.utc):
        raise HTTPException(status_code=401, detail="Invalid token")    
    
    user = token_record.user
    token_record.revoked = True
    
    new_refresh_token = create_refresh_token({"sub": user.email})
    db.add(RefreshToken(
            user_id=user.id,
            token=hash_token(new_refresh_token),
            expires_at=datetime.now(timezone.utc) + timedelta(minutes=config.REFRESH_TOKEN_EXPIRE_MINUTES),
    ))
    await db.commit()
    
    return {
        "access_token": create_access_token({"sub": user.email}),
        "refresh_token": new_refresh_token,
        "token_type": "bearer",
    }

@router.post("/login")
async def login(data: UserCreate, db: AsyncSession = Depends(get_db)):
    existing = await db.execute(select(User).where(User.email == data.email))
    user = existing.scalar_one_or_none()
    
    if not user or not verify_password(data.password, user.hashed_password):
        raise HTTPException(status_code=401, detail="Check email or password")
    access_token = create_access_token({"sub": user.email})
    refresh_token = create_refresh_token({"sub": user.email})
    
    db.add(RefreshToken(
        user_id=user.id,
        token=hash_token(refresh_token),
        expires_at=datetime.now(timezone.utc) + timedelta(minutes=config.REFRESH_TOKEN_EXPIRE_MINUTES),
    ))
    await db.commit()
    
    return {
        "access_token": access_token,
        "refresh_token": refresh_token,
        "token_type": "bearer",
    }


@router.post("/logout")
async def logout(data: RefreshTokenIn, db: AsyncSession = Depends(get_db)):
    query = await db.execute(select(RefreshToken).where(RefreshToken.token==hash_token(data.refresh_token)))
    token = query.scalar_one_or_none()
    if token:
        token.revoked = True
        await db.commit()

    return Response(status_code=204)

@router.post("/logout-all")
async def logout_all(db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    query = await db.execute(select(RefreshToken).where(RefreshToken.user_id==user.id))
    refresh_tokens = query.scalars().all()
    if refresh_tokens:
        for refresh_token in refresh_tokens:
            refresh_token.revoked = True
        await db.commit()

    return Response(status_code=204)