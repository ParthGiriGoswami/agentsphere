from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    service_name: str = "agentsphere-gateway-py"
    environment: str = "development"
    gateway_internal_token: str = ""
    gemini_api_key: str = ""
    openai_api_key: str = ""
    redis_url: str = "redis://redis:6379/0"
    qdrant_url: str = "http://qdrant:6333"
    default_timeout_seconds: float = 12.0
    max_retries: int = 2
    max_upload_bytes: int = 5 * 1024 * 1024


settings = Settings()
