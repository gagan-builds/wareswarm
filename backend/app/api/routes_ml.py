"""routes_ml.py - Mounts WareSwarm ML service endpoints & live fleet predictions onto FastAPI backend."""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, HTTPException, UploadFile, File
from pydantic import BaseModel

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


class LoadMovingAiRequest(BaseModel):
    map_name: str = "warehouse-10-20-10-2-1"
    scenario_type: str = "even"
    scen_index: int = 1
    num_robots: int = 20
    planner: str = "astar"
    coordination: str = "swarm"


class ExternalEvalRequest(BaseModel):
    fleet_sizes: list[int] = [5, 10, 20, 30, 50]
    max_ticks: int = 75


@router.get("/external-comparison")
async def get_external_movingai_comparison():
    """Return Moving AI download/validation status and synthetic vs external evaluation summary."""
    from ml.src.ml_service import get_full_research_payload
    from ml.src.external_evaluator import validate_all_movingai_files

    full = get_full_research_payload()
    return {
        "external_benchmarks": full.get("external_benchmarks"),
        "validation": validate_all_movingai_files(),
        "external_evaluation": full.get("external_evaluation"),
        "internal_evaluation": full.get("evaluation"),
    }


@router.post("/external/download")
async def download_external_movingai(force: bool = False):
    """Download and extract all 4 Moving AI warehouse maps & even/random scenarios."""
    from ml.src.external_loader import download_movingai_warehouses

    res = download_movingai_warehouses(force=force)
    return res


@router.post("/external/evaluate")
async def run_external_movingai_eval(req: Optional[ExternalEvalRequest] = None):
    """Execute external Moving AI benchmarks across requested fleet sizes and evaluate pre-trained models."""
    from ml.src.external_evaluator import run_external_benchmark_evaluation

    sizes = req.fleet_sizes if req else [5, 10, 20, 30, 50]
    max_t = req.max_ticks if req else 75
    return run_external_benchmark_evaluation(fleet_sizes=sizes, max_ticks=max_t)


@router.post("/external/load-into-simulator")
async def load_movingai_into_live_sim(req: LoadMovingAiRequest):
    """Load an external Moving AI warehouse map and scenario directly into the live simulator."""
    from ml.src.external_loader import setup_movingai_simulation
    from app.api.routes_sim import _notify

    try:
        info = setup_movingai_simulation(
            sim=simulator,
            map_name=req.map_name,
            scenario_type=req.scenario_type,
            scen_index=req.scen_index,
            num_robots=req.num_robots,
            planner=req.planner,
            coordination=req.coordination,
        )
        await _notify()
        return {"status": "loaded", **info}
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc))
    except Exception as exc:
        raise HTTPException(400, str(exc))


@router.post("/external/import")
async def manual_import_movingai_file(file: UploadFile = File(...)):
    """Manual fallback importer for `.map` or `.scen` files into ml/datasets/external/movingai/."""
    from ml.src.paths import MOVINGAI_DIR

    fname = Path(file.filename or "").name
    if not (fname.endswith(".map") or fname.endswith(".scen")):
        raise HTTPException(400, "Only Moving AI .map or .scen files are supported")
    MOVINGAI_DIR.mkdir(parents=True, exist_ok=True)
    dest = MOVINGAI_DIR / fname
    content = await file.read()
    dest.write_bytes(content)
    return {"status": "imported", "filename": fname, "bytes": len(content), "directory": str(MOVINGAI_DIR)}
