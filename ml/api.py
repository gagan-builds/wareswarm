"""api.py - Standalone FastAPI microservice & router for WareSwarm ML predictions and metrics."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Optional

from fastapi import APIRouter, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel

from .src.ml_service import (
    clear_model_cache,
    get_full_research_payload,
    get_health_status,
    predict_pair,
)
from .src.paths import CM_DIR, PERF_DIR, PROCESSED_DIR, RESULTS_DIR, ROC_DIR

router = APIRouter(tags=["ml"])


class PredictRequest(BaseModel):
    features: dict[str, float | int]
    model_name: Optional[str] = None


class GenerateDatasetRequest(BaseModel):
    target_samples: int = 22000


@router.get("/health")
async def ml_health():
    return get_health_status()


@router.post("/predict")
async def ml_predict(req: PredictRequest):
    return predict_pair(req.features, model_name=req.model_name)


@router.get("/model-metrics")
async def ml_model_metrics():
    path = RESULTS_DIR / "evaluation_summary.json"
    if not path.exists():
        return {"evaluated": False, "status": "Not yet evaluated", "models": {}}
    return json.loads(path.read_text(encoding="utf-8"))


@router.get("/model-comparison")
async def ml_model_comparison():
    return get_full_research_payload()


@router.get("/confusion-matrix")
async def ml_confusion_matrix(model_name: Optional[str] = None):
    path = RESULTS_DIR / "evaluation_summary.json"
    if not path.exists():
        return {"evaluated": False, "status": "Not yet evaluated", "matrices": {}}
    data = json.loads(path.read_text(encoding="utf-8"))
    models = data.get("models", {})
    if model_name:
        if model_name not in models:
            raise HTTPException(404, f"Model '{model_name}' not found")
        return {
            "model": model_name,
            "binary": models[model_name]["confusion_matrix"],
            "multiclass": models[model_name]["multiclass"],
        }
    return {
        m: {"binary": v["confusion_matrix"], "multiclass": v["multiclass"]}
        for m, v in models.items()
    }


@router.get("/roc-data")
async def ml_roc_data():
    path = RESULTS_DIR / "evaluation_summary.json"
    if not path.exists():
        return {"evaluated": False, "status": "Not yet evaluated", "curves": {}}
    data = json.loads(path.read_text(encoding="utf-8"))
    return {
        m: {
            "roc_auc": v["roc_auc"],
            "pr_auc": v["pr_auc"],
            "roc_curve": v["roc_curve"],
            "pr_curve": v["pr_curve"],
        }
        for m, v in data.get("models", {}).items()
    }


@router.get("/correlation-matrix")
async def ml_correlation():
    path = PROCESSED_DIR / "correlation_matrix.json"
    if not path.exists():
        return {"available": False, "columns": [], "matrix": []}
    return json.loads(path.read_text(encoding="utf-8"))


@router.get("/graphs/{category}/{filename}")
async def ml_graph_file(category: str, filename: str):
    dirs = {
        "confusion_matrices": CM_DIR,
        "roc_curves": ROC_DIR,
        "performance_graphs": PERF_DIR,
    }
    base = dirs.get(category)
    if not base:
        raise HTTPException(404, "Unknown graph category")
    target = (base / Path(filename).name).resolve()
    if not str(target).startswith(str(base.resolve())) or not target.exists():
        raise HTTPException(404, "Graph file not found")
    return FileResponse(target)


@router.post("/dataset/generate")
async def ml_generate_dataset(req: GenerateDatasetRequest):
    from .src.dataset_generator import generate_synthetic_dataset
    from .src.preprocessing import run_preprocessing

    _, summary = generate_synthetic_dataset(target_samples=max(2000, min(50000, req.target_samples)))
    pre = run_preprocessing()
    return {"status": "generated", "dataset": summary, "preprocessing": pre}


@router.post("/train")
async def ml_train_and_evaluate():
    from .src.train_models import train_all_models
    from .src.evaluate_models import evaluate_all_models
    from .src.simulator_experiments import run_ablation_suite
    from .src.plot_research_graphs import generate_all_20_graphs

    clear_model_cache()
    train_info = train_all_models()
    eval_info = evaluate_all_models()
    ablation = run_ablation_suite(robot_counts=[5, 10, 15, 20], seeds=[42, 43], max_ticks=90)
    graphs = generate_all_20_graphs()
    clear_model_cache()
    return {
        "status": "trained",
        "best_model": train_info["best_model"],
        "evaluation": eval_info,
        "ablation": ablation,
        "graphs_exported": len(graphs),
    }


def create_standalone_app() -> FastAPI:
    app = FastAPI(title="WareSwarm ML API", version="1.0.0")
    app.add_middleware(
        CORSMiddleware,
        allow_origin_regex=r".*",
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(router)
    return app


app = create_standalone_app()
