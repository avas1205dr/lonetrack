from pydantic import BaseModel, Field, ConfigDict

class RefreshTokenIn(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    refresh_token: str = Field(min_length=1)

class SetPasswordIn(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    new_password: str = Field(min_length=8)

class ChangePasswordIn(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    old_password: str
    new_password: str = Field(min_length=8)