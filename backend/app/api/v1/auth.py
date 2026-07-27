from authlib.integrations.starlette_client import OAuth
from datetime import datetime, timezone, timedelta
from fastapi import APIRouter, Depends, HTTPException, Response, Request
from sqlalchemy import select
from sqlalchemy.orm import selectinload
from sqlalchemy.ext.asyncio import AsyncSession


from app.api.deps import get_current_user
from app.core import config
from app.db.session import get_db
from app.models.user import User
from app.models.auth import RefreshToken
from app.schemas.user import UserCreate, UserRead
from app.schemas.auth import RefreshTokenIn, SetPasswordIn, ChangePasswordIn
from app.core.security import (
    hash_password, verify_password, 
    create_access_token, create_refresh_token,
    hash_token
)

router = APIRouter(prefix="/auth", tags=["auth"])


oauth = OAuth()
oauth.register(
    "google",
    client_id=config.GOOGLE_CLIENT_ID,
    client_secret=config.GOOGLE_CLIENT_SECRET,
    server_metadata_url="https://accounts.google.com/.well-known/openid-configuration",
    client_kwargs={"scope": "openid email profile"},
)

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
    
    if not user or user.hashed_password is None or not verify_password(data.password, user.hashed_password):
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

@router.get("/google/login")
async def login_via_google(request: Request):
    google = oauth.create_client("google")
    redirect_uri = request.url_for("authorize_google")
    return await google.authorize_redirect(request, redirect_uri)

@router.get("/google/callback")
async def authorize_google(request: Request, db: AsyncSession = Depends(get_db)):
    google = oauth.create_client("google")
    token = await google.authorize_access_token(request)
    
    userinfo = token.get("userinfo")
    if userinfo is not None:
        result = await db.execute(select(User).where(User.oauth_id==userinfo["sub"]))
        user = result.scalar_one_or_none()
        if not user:
            
            result = await db.execute(select(User).where(User.email==userinfo["email"]))
            user = result.scalar_one_or_none()
            
            if user is not None:
                user.oauth_provider = "google"
                user.oauth_id = userinfo["sub"]
            else:
                user = User(
                    email=userinfo["email"],
                    oauth_provider="google",
                    oauth_id=userinfo["sub"],
                    hashed_password=None,
                )
                db.add(user)
                await db.flush()
        
        access_token = create_access_token({"sub": userinfo["email"]})
        refresh_token = create_refresh_token({"sub": userinfo["email"]})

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
    else:
        raise HTTPException(status_code=401, detail="Not userinfo data")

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

@router.put("/set-password")
async def set_password(data: SetPasswordIn, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    if user.hashed_password is None:
        user.hashed_password = hash_password(data.new_password)
        await db.commit()
        return Response(status_code=200)
    raise HTTPException(status_code=400, detail="The password already set, use change-password instead")

@router.post("/change-password")
async def change_password(data: ChangePasswordIn, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    if user.hashed_password is None:
        raise HTTPException(status_code=400, detail="No password set, use set-password instead")
    
    if verify_password(data.old_password, user.hashed_password):
        if verify_password(data.new_password, user.hashed_password):
            raise HTTPException(status_code=400, detail="The new password is the same as old password")
        
        user.hashed_password = hash_password(data.new_password)
        await db.commit()
        return Response(status_code=200)
    else:
        raise HTTPException(status_code=400, detail="Wrong old password")
