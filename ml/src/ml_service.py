"""ml_service.py - Inference, model registry loading, and genuine artifact readers."""

from __future__ import annotations

import json
import time
from functools import lru_cache
from pathlib import Path
from typing import Any

import joblib
import numpy as np

from .external_loader import discover_external_benchmarks
from .moroop_loader import discover_moroop_benchmarks
from .feature_extractor import FEATURE_COLUMNS, MULTICLASS_LABELS, extract_pair_features
from .paths import (
    CM_DIR,
    MODELS_DIR,
    PERF_DIR,
    PROCESSED_DIR,
    RESULTS_DIR,
    ROC_DIR,
    SYNTHETIC_DIR,
)


def _read_json_if_exists(path: Path) -> dict[str, Any] | None:
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


@lru_cache(maxsize=8)
def load_pipeline(model_name: str, task: str = "binary"):
    target = MODELS_DIR / f"{model_name}_{task}.joblib"
    if not target.exists():
        return None
    return joblib.load(target)


def clear_model_cache() -> None:
    load_pipeline.cache_clear()


def list_trained_models() -> list[str]:
    names = []
    for name in ("logistic_regression", "knn", "random_forest"):
        if (MODELS_DIR / f"{name}_binary.joblib").exists():
            names.append(name)
    return names


def get_health_status() -> dict[str, Any]:
    trained = list_trained_models()
    meta = _read_json_if_exists(MODELS_DIR / "training_metadata.json")
    eval_sum = _read_json_if_exists(RESULTS_DIR / "evaluation_summary.json")
    return {
        "status": "ok",
        "service": "wareswarm-ml",
        "models_loaded": trained,
        "best_model": (meta or {}).get("best_model") if trained else None,
        "evaluated": bool(eval_sum and eval_sum.get("evaluated")),
    }


def predict_pair(
    features: dict[str, float | int],
    model_name: str | None = None,
) -> dict[str, Any]:
    """Run genuine binary + multiclass conflict prediction on a causal feature vector."""
    meta = _read_json_if_exists(MODELS_DIR / "training_metadata.json") or {}
    chosen = model_name or meta.get("best_model") or "random_forest"
    bin_pipe = load_pipeline(chosen, "binary")
    multi_pipe = load_pipeline(chosen, "multiclass")

    if bin_pipe is None:
        return {
            "available": False,
            "model_used": chosen,
            "status": "Not yet trained/evaluated",
        }

    x = np.array([[float(features.get(col, 0.0)) for col in FEATURE_COLUMNS]], dtype=np.float64)
    t0 = time.perf_counter()
    pred_bin = int(bin_pipe.predict(x)[0])
    prob_bin = float(bin_pipe.predict_proba(x)[0][1])

    pred_multi = 0
    multi_label = MULTICLASS_LABELS[0]
    if multi_pipe is not None:
        pred_multi = int(multi_pipe.predict(x)[0])
        multi_label = MULTICLASS_LABELS.get(pred_multi, str(pred_multi))

    latency_ms = round((time.perf_counter() - t0) * 1000.0, 4)
    return {
        "available": True,
        "model_used": chosen,
        "conflict_binary": pred_bin,
        "conflict_probability": round(prob_bin, 4),
        "conflict_multiclass": pred_multi,
        "conflict_label": multi_label,
        "latency_ms": latency_ms,
    }


def predict_fleet_conflicts(
    robots: list[Any],
    grid: Any,
    tick: int,
    map_preset: str,
    planner: str,
    model_name: str | None = None,
    max_pairs: int = 25,
) -> list[dict[str, Any]]:
    """Score active close robot pairs in the live simulator using trained ML pipeline."""
    if len(robots) < 2:
        return []
    meta = _read_json_if_exists(MODELS_DIR / "training_metadata.json") or {}
    chosen = model_name or meta.get("best_model") or "random_forest"
    bin_pipe = load_pipeline(chosen, "binary")
    if bin_pipe is None:
        return []

    multi_pipe = load_pipeline(chosen, "multiclass")
    pair_records: list[tuple[Any, Any, dict[str, float | int]]] = []
    for i in range(len(robots)):
        ra = robots[i]
        for j in range(i + 1, len(robots)):
            rb = robots[j]
            dist = abs(ra.row - rb.row) + abs(ra.col - rb.col)
            if dist <= 6:
                feats = extract_pair_features(ra, rb, robots, grid, tick, map_preset, planner)
                pair_records.append((ra, rb, feats))

    if not pair_records:
        return []

    # Sort closest first and batch-predict in a single vector call for ultra-low overhead
    pair_records.sort(key=lambda item: item[2]["manhattan_distance"])
    pair_records = pair_records[:max_pairs]

    X = np.array([[float(rec[2][c]) for c in FEATURE_COLUMNS] for rec in pair_records], dtype=np.float64)
    t0 = time.perf_counter()
    probs = bin_pipe.predict_proba(X)[:, 1]
    preds = (probs >= 0.5).astype(int)
    multi_preds = np.zeros(len(X), dtype=int)
    high_idx = np.where(probs >= 0.40)[0]
    if multi_pipe is not None and len(high_idx) > 0:
        multi_preds[high_idx] = multi_pipe.predict(X[high_idx])
    batch_ms = round((time.perf_counter() - t0) * 1000.0, 3)

    out: list[dict[str, Any]] = []
    for idx, (ra, rb, feats) in enumerate(pair_records):
        prob = float(probs[idx])
        cls_m = int(multi_preds[idx])
        out.append({
            "robot_a_id": ra.robot_id,
            "robot_b_id": rb.robot_id,
            "manhattan_distance": feats["manhattan_distance"],
            "conflict_predicted": int(preds[idx]),
            "conflict_probability": round(prob, 4),
            "conflict_type_code": cls_m,
            "conflict_type": MULTICLASS_LABELS.get(cls_m, "Conflict"),
            "risk_level": "High" if prob >= 0.70 else ("Medium" if prob >= 0.40 else "Low"),
            "model_used": chosen,
            "batch_latency_ms": batch_ms,
        })
    out.sort(key=lambda d: d["conflict_probability"], reverse=True)
    return out


def get_full_research_payload() -> dict[str, Any]:
    """Assemble genuine dataset, evaluation, correlation, ablation, and graph manifests."""
    eval_sum = _read_json_if_exists(RESULTS_DIR / "evaluation_summary.json")
    dataset_sum = _read_json_if_exists(SYNTHETIC_DIR / "dataset_summary.json")
    preproc_rep = _read_json_if_exists(PROCESSED_DIR / "preprocessing_report.json")
    corr = _read_json_if_exists(PROCESSED_DIR / "correlation_matrix.json")
    ablation = _read_json_if_exists(RESULTS_DIR / "ablation_experiments.json")
    external_eval = _read_json_if_exists(RESULTS_DIR / "external_evaluation_summary.json")
    external = discover_external_benchmarks()
    moroop_eval = _read_json_if_exists(RESULTS_DIR / "moroop_evaluation_summary.json")
    moroop = discover_moroop_benchmarks()

    graphs: list[dict[str, str]] = []
    for cat_name, cat_dir in [
        ("confusion_matrices", CM_DIR),
        ("roc_curves", ROC_DIR),
        ("performance_graphs", PERF_DIR),
    ]:
        if cat_dir.exists():
            for png in sorted(cat_dir.glob("*.png")):
                pdf_exists = (cat_dir / f"{png.stem}.pdf").exists()
                graphs.append({
                    "category": cat_name,
                    "name": png.stem.replace("_", " ").title(),
                    "png_file": png.name,
                    "pdf_file": f"{png.stem}.pdf" if pdf_exists else "",
                })

    return {
        "evaluated": bool(eval_sum and eval_sum.get("evaluated")),
        "status": "Evaluated" if (eval_sum and eval_sum.get("evaluated")) else "Not yet evaluated",
        "health": get_health_status(),
        "dataset_summary": dataset_sum,
        "preprocessing_report": preproc_rep,
        "evaluation": eval_sum,
        "correlation_matrix": corr,
        "ablation": ablation,
        "external_benchmarks": external,
        "external_evaluation": external_eval,
        "moroop_benchmarks": moroop,
        "moroop_evaluation": moroop_eval,
        "graphs": graphs,
    }
