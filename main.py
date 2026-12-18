"""
FastAPI backend for the Service Usage Dashboard.

Exposes read-only endpoints for health checks, available services, and
processed service-usage records, metrics, data-quality warnings, and trends.
"""

from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from data_processor import DEFAULT_DATA_PATH, get_services, get_usage_dashboard_data

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"

app = FastAPI(
    title="Service Usage Dashboard API",
    description="Backend API serving service usage metrics, trends, and data-quality warnings.",
    version="1.0.0",
)

# Mount static assets only if the frontend folder has been created.
if STATIC_DIR.is_dir():
    app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/")
def read_root() -> Any:
    """Serve the dashboard HTML if present, otherwise return API info."""
    index_file = STATIC_DIR / "index.html"
    if index_file.is_file():
        return FileResponse(index_file)
    return {
        "message": "Service Usage Dashboard API is running.",
        "endpoints": ["/api/health", "/api/services", "/api/usage", "/docs"],
    }


@app.get("/api/health")
def health_check() -> dict[str, str]:
    """Simple health check endpoint to verify the server is running."""
    return {"status": "ok"}


@app.get("/api/services")
def list_services() -> dict[str, Any]:
    """Return all preserved service names and any detected casing conflicts."""
    try:
        return get_services(DEFAULT_DATA_PATH)
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=500, detail="Dataset file service-usage.json not found."
        ) from exc


@app.get("/api/usage")
def get_usage(
    service: str | None = Query(
        default=None,
        description="Optional exact service name filter (for example: ?service=search).",
    ),
) -> dict[str, Any]:
    """
    Return processed usage records, KPI summary, operational trends, and
    data-quality warnings. Filters by exact service name when provided.
    """
    try:
        return get_usage_dashboard_data(service=service, data_path=DEFAULT_DATA_PATH)
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=500, detail="Dataset file service-usage.json not found."
        ) from exc
