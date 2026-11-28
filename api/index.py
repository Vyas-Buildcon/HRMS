"""Vercel entry point: serves the FastAPI backend (backend/app) for /api/* and /uploads/*."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from app.main import app  # noqa: E402

__all__ = ["app"]
