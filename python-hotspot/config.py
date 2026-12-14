import os
from pydantic_settings import BaseSettings
from typing import Optional


class Settings(BaseSettings):
    # Database
    db_host: str = os.getenv("DB_HOST", "localhost")
    db_port: int = int(os.getenv("DB_PORT", "3306"))
    db_user: str = os.getenv("DB_USER", "root")
    db_password: str = os.getenv("DB_PASSWORD", "")
    db_name: str = os.getenv("DB_NAME", "tsekpoint_db")

    # API
    api_host: str = "0.0.0.0"
    api_port: int = int(os.getenv("PYTHON_HOTSPOT_PORT", "8001"))
    cors_origins: list[str] = ["http://localhost:3000", "http://localhost:8080", "http://127.0.0.1:3000"]

    # Space-Time Cube defaults
    default_time_step: str = "1D"  # 1H, 1D, 1W
    default_spatial_bin: str = "h3"  # h3 or fishnet
    default_h3_resolution: int = 8  # ~0.7 km² at equator
    default_spatial_neighbors: int = 8  # KNN
    default_temporal_lags: int = 1

    # Analysis
    default_permutations: int = 999
    significance_alpha: float = 0.05

    class Config:
        env_file = ".env"
        env_file_encoding = "utf-8"
        extra = "ignore"


settings = Settings()