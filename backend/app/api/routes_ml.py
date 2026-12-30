"""routes_ml.py - Mounts WareSwarm ML service endpoints & live fleet predictions onto FastAPI backend."""

from __future__ import annotations

import sys
from pathlib import Path

from fastapi import APIRouter

from app.core.simulator import simulator

_WARESWARM_ROOT = Path(__file__).resolve().parents[3]
if str(_WARESWARM_ROOT) not in sys.path:
    sys.path.insert(0, str(_WARESWARM_ROOT))

router = APIRouter(prefix="/api/ml", tags=["ml"])

try:
    from ml.api import router as _ml_router
    from ml.src.ml_service import predict_fleet_conflicts

    router.include_router(_ml_router)
    _ML_AVAILABLE = True
except Exception:
    _ML_AVAILABLE = False
    predict_fleet_conflicts = None  # type: ignore[assignment]


@router.get("/live-predictions")
async def get_live_ml_predictions(model_name: str | None = None):
    """Run live ML conflict risk predictions across current simulator robots."""
    if not _ML_AVAILABLE or predict_fleet_conflicts is None:
        return {
            "available": False,
            "status": "ML service unavailable",
            "predictions": [],
        }

    chosen = model_name or getattr(simulator.config, "ml_model", "random_forest")
    preds = predict_fleet_conflicts(
        robots=simulator.robots,
        grid=simulator.grid,
        tick=simulator.tick,
        map_preset=simulator.config.map_preset,
        planner=simulator.config.planner,
        model_name=chosen,
    )
    return {
        "available": True,
        "tick": simulator.tick,
        "ml_enabled": getattr(simulator.config, "ml_enabled", False),
        "model_used": chosen,
        "predictions": preds,
    }
