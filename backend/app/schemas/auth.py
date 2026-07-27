from pydantic import BaseModel, Field, ConfigDict

class RefreshTokenIn(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    refresh_token: str = Field(min_length=1)