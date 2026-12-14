"""
Space-Time Hotspot Analysis Microservice
Provides Spatial Getis-Ord Gi* and Space-Time Getis-Ord Gi* for apprehension data.
"""
from contextlib import asynccontextmanager
from typing import Any, Dict, List, Optional
import logging

from fastapi import Body, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
import mysql.connector
from pydantic import BaseModel, Field

from config import settings
from spacetime_engine import analyze_space_time, analyze_spatial

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


class HotspotRequest(BaseModel):
    from_date: Optional[str] = None
    to_date: Optional[str] = None
    violation_id: Optional[int] = None
    barangay: Optional[str] = None
    time_step: str = Field(default="1D", pattern="^(1H|1D|1W)$")
    spatial_bin: str = Field(default="h3", pattern="^(h3|fishnet)$")
    h3_resolution: int = Field(default=8, ge=5, le=10)
    spatial_neighbors: int = Field(default=8, ge=2, le=32)
    temporal_lags: int = Field(default=1, ge=1, le=4)
    permutations: int = Field(default=999, ge=99, le=9999)
    alpha: float = Field(default=0.05, ge=0.01, le=0.1)


class SpaceTimeHotspotRequest(HotspotRequest):
    """Extended request for space-time analysis"""
    pass


class HotspotResult(BaseModel):
    geojson: Dict[str, Any]
    emerging_trends: Optional[Dict[str, Any]] = None
    timeline: Optional[List[Dict[str, Any]]] = None
    points: Optional[List[Dict[str, Any]]] = None
    summary: Dict[str, Any]
    metadata: Dict[str, Any]


def get_db_connection():
    """Get a MySQL database connection."""
    return mysql.connector.connect(
        host=settings.db_host,
        port=settings.db_port,
        user=settings.db_user,
        password=settings.db_password,
        database=settings.db_name,
        autocommit=True,
    )


def fetch_citation_rows(params: HotspotRequest) -> List[Dict[str, Any]]:
    """Fetch matching citations from MySQL (including those relying on barangay centroid fallback)."""
    conn = get_db_connection()
    try:
        conditions = []
        sql_params: List[Any] = []

        if params.from_date:
            conditions.append('DATE(CONVERT_TZ(c.apprehended_at_utc, "+00:00", "+08:00")) >= %s')
            sql_params.append(params.from_date)
        if params.to_date:
            conditions.append('DATE(CONVERT_TZ(c.apprehended_at_utc, "+00:00", "+08:00")) <= %s')
            sql_params.append(params.to_date)
        if params.violation_id:
            conditions.append(
                "EXISTS (SELECT 1 FROM citation_items ci WHERE ci.citation_id = c.id AND ci.violation_id = %s)"
            )
            sql_params.append(params.violation_id)
        if params.barangay:
            conditions.append("c.barangay = %s")
            sql_params.append(params.barangay)

        where_clause = f"WHERE {' AND '.join(conditions)}" if conditions else ""

        query = f"""
            SELECT c.id,
                   c.ticket_number,
                   c.violator_name,
                   c.barangay,
                   c.place_details,
                   c.latitude,
                   c.longitude,
                   c.apprehended_at_utc,
                   c.apprehended_at_pst,
                   c.total_fine,
                   GROUP_CONCAT(ci.violation_name_snapshot SEPARATOR ', ') AS violations
            FROM citations c
            LEFT JOIN citation_items ci ON ci.citation_id = c.id
            {where_clause}
            GROUP BY c.id
            ORDER BY c.apprehended_at_utc ASC
        """

        cursor = conn.cursor(dictionary=True)
        cursor.execute(query, sql_params)
        return cursor.fetchall()
    finally:
        conn.close()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    logger.info("Starting Space-Time Hotspot Analysis Service")
    yield
    logger.info("Shutting down Space-Time Hotspot Analysis Service")


app = FastAPI(
    title="Tsekpoint Space-Time Hotspot Analysis",
    description="Getis-Ord Gi* and Space-Time Gi* for apprehension pattern detection",
    version="1.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health_check():
    """Health check endpoint."""
    try:
        conn = get_db_connection()
        conn.close()
        return {"status": "healthy", "database": "connected"}
    except Exception as exc:
        return {"status": "unhealthy", "database": "disconnected", "error": str(exc)}


@app.post("/api/hotspot/spatial", response_model=HotspotResult)
async def spatial_hotspot_analysis(request: HotspotRequest = Body(...)):
    """Standard Spatial Getis-Ord Gi* hotspot analysis aggregated across the period."""
    try:
        rows = fetch_citation_rows(request)
        result = analyze_spatial(
            rows,
            spatial_bin=request.spatial_bin,
            h3_resolution=request.h3_resolution,
            spatial_neighbors=request.spatial_neighbors,
            permutations=request.permutations,
            alpha=request.alpha,
        )
        return HotspotResult(**result)
    except Exception as exc:
        logger.error("Spatial hotspot analysis failed: %s", exc)
        raise HTTPException(status_code=500, detail=str(exc))


@app.post("/api/hotspot/space-time", response_model=HotspotResult)
async def space_time_hotspot_analysis(request: SpaceTimeHotspotRequest = Body(...)):
    """Space-Time Getis-Ord Gi* analysis with emerging trend classification and record traceability."""
    try:
        rows = fetch_citation_rows(request)
        result = analyze_space_time(
            rows,
            time_step=request.time_step,
            spatial_bin=request.spatial_bin,
            h3_resolution=request.h3_resolution,
            spatial_neighbors=request.spatial_neighbors,
            temporal_lags=request.temporal_lags,
            permutations=request.permutations,
            alpha=request.alpha,
        )
        return HotspotResult(**result)
    except Exception as exc:
        logger.error("Space-time hotspot analysis failed: %s", exc)
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/api/hotspot/violations")
async def get_violations():
    """Get active violation reference list for filter dropdown."""
    conn = get_db_connection()
    try:
        cursor = conn.cursor(dictionary=True)
        cursor.execute(
            "SELECT id, code, violation_name, fine_amount FROM violations_ref WHERE is_active = 1 ORDER BY code"
        )
        return {"violations": cursor.fetchall()}
    finally:
        conn.close()


@app.get("/api/hotspot/barangays")
async def get_barangays():
    """Get list of barangays with apprehension counts."""
    conn = get_db_connection()
    try:
        cursor = conn.cursor(dictionary=True)
        cursor.execute(
            """
            SELECT barangay, COUNT(*) AS count
            FROM citations
            GROUP BY barangay
            ORDER BY count DESC
            """
        )
        return {"barangays": cursor.fetchall()}
    finally:
        conn.close()


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host=settings.api_host, port=settings.api_port)
