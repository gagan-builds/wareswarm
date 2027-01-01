"""ml_service.py - Offline model loading, compatibility validation, inference, and verified research readers."""

from __future__ import annotations

import json
import time
from functools import lru_cache
from pathlib import Path
from typing import Any

import joblib
import numpy as np

from .dataset_metadata import METADATA_PATH, compute_and_save_dataset_metadata
from .external_loader import discover_external_benchmarks
from .feature_extractor import FEATURE_COLUMNS, MULTICLASS_LABELS, extract_pair_features
from .moroop_loader import discover_moroop_benchmarks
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


@lru_cache(maxsize=12)
def load_pipeline(model_name: str, task: str = "binary"):
    target = MODELS_DIR / f"{model_name}_{task}.joblib"
    if not target.exists():
        return None
    return joblib.load(target)


@lru_cache(maxsize=2)
def load_training_metadata_cached() -> dict[str, Any]:
    return _read_json_if_exists(MODELS_DIR / "training_metadata.json") or {}


def clear_model_cache() -> None:
    load_pipeline.cache_clear()
    load_training_metadata_cached.cache_clear()


def list_trained_models() -> list[str]:
    names = []
    for name in ("logistic_regression", "knn", "random_forest"):
        if (MODELS_DIR / f"{name}_binary.joblib").exists():
            names.append(name)
    return names


def is_feature_compatible(meta: dict[str, Any] | None = None) -> bool:
    meta = meta or load_training_metadata_cached()
    cols = meta.get("feature_columns")
    return bool(cols and list(cols) == FEATURE_COLUMNS)


def get_thresholds_for_model(model_name: str | None = None) -> tuple[float, float]:
    meta = load_training_metadata_cached()
    chosen = model_name or meta.get("best_model") or "random_forest"
    m_info = (meta.get("models") or {}).get(chosen, {})
    cls_thr = float(m_info.get("classification_threshold", meta.get("classification_threshold", 0.35)))
    int_thr = float(m_info.get("intervention_threshold", meta.get("intervention_threshold", max(cls_thr, 0.50))))
    return cls_thr, int_thr


def startup_warm_ml_models() -> dict[str, Any]:
    """Load saved offline model pipelines, metadata, and metrics cleanly on backend startup (no training)."""
    trained = list_trained_models()
    meta = load_training_metadata_cached()
    compat = is_feature_compatible(meta)
    chosen = meta.get("best_model") or (trained[0] if trained else "random_forest")
    loaded_ok = False
    if trained and compat:
        bin_p = load_pipeline(chosen, "binary")
        multi_p = load_pipeline(chosen, "multiclass")
        loaded_ok = bin_p is not None and multi_p is not None
    cls_thr, int_thr = get_thresholds_for_model(chosen)
    eval_sum = _read_json_if_exists(RESULTS_DIR / "evaluation_summary.json")
    return {
        "loaded": loaded_ok,
        "models_available": trained,
        "best_model": chosen if trained else None,
        "model_version": meta.get("model_version", "1.0.0"),
        "feature_compatible": compat,
        "classification_threshold": cls_thr,
        "intervention_threshold": int_thr,
        "evaluated": bool(eval_sum and eval_sum.get("evaluated")),
    }


def get_health_status() -> dict[str, Any]:
    trained = list_trained_models()
    meta = load_training_metadata_cached()
    eval_sum = _read_json_if_exists(RESULTS_DIR / "evaluation_summary.json")
    chosen = (meta or {}).get("best_model") if trained else None
    cls_thr, int_thr = get_thresholds_for_model(chosen)
    return {
        "status": "ok",
        "service": "wareswarm-ml",
        "models_loaded": trained,
        "best_model": chosen,
        "model_version": (meta or {}).get("model_version"),
        "feature_compatible": is_feature_compatible(meta) if trained else False,
        "classification_threshold": cls_thr,
        "intervention_threshold": int_thr,
        "evaluated": bool(eval_sum and eval_sum.get("evaluated")),
    }


def _estimate_conflict_cell(robot_a: Any, robot_b: Any, feats: dict[str, Any]) -> tuple[int, int]:
    """Estimate midpoint / meeting cell along current immediate velocities within prediction horizon."""
    ttc = float(feats.get("estimated_time_to_conflict", 15.0))
    t_eff = max(0.5, min(5.0, ttc if ttc < 15.0 else 1.5))
    ar = robot_a.row + float(feats.get("dir_a_row", 0)) * t_eff
    ac = robot_a.col + float(feats.get("dir_a_col", 0)) * t_eff
    br = robot_b.row + float(feats.get("dir_b_row", 0)) * t_eff
    bc = robot_b.col + float(feats.get("dir_b_col", 0)) * t_eff
    return int(round((ar + br) * 0.5)), int(round((ac + bc) * 0.5))


def predict_pair(
    features: dict[str, float | int],
    model_name: str | None = None,
) -> dict[str, Any]:
    """Run genuine binary + multiclass conflict prediction on a causal feature vector."""
    meta = load_training_metadata_cached()
    if not is_feature_compatible(meta):
        return {
            "available": False,
            "model_used": model_name or "random_forest",
            "status": "Model feature schema outdated — run offline evaluation",
        }
    chosen = model_name or meta.get("best_model") or "random_forest"
    bin_pipe = load_pipeline(chosen, "binary")
    multi_pipe = load_pipeline(chosen, "multiclass")

    if bin_pipe is None:
        return {
            "available": False,
            "model_used": chosen,
            "status": "Not yet trained/evaluated",
        }

    cls_thr, int_thr = get_thresholds_for_model(chosen)
    x = np.array([[float(features.get(col, 0.0)) for col in FEATURE_COLUMNS]], dtype=np.float64)
    t0 = time.perf_counter()
    prob_bin = float(bin_pipe.predict_proba(x)[0][1])
    pred_bin = int(prob_bin >= cls_thr)

    pred_multi = 0
    multi_label = MULTICLASS_LABELS[0]
    if multi_pipe is not None:
        pred_multi = int(multi_pipe.predict(x)[0])
        multi_label = MULTICLASS_LABELS.get(pred_multi, str(pred_multi))

    latency_ms = round((time.perf_counter() - t0) * 1000.0, 4)
    return {
        "available": True,
        "model_used": chosen,
        "model_version": meta.get("model_version", "2.0.0"),
        "conflict_binary": pred_bin,
        "conflict_probability": round(prob_bin, 4),
        "classification_threshold": cls_thr,
        "intervention_threshold": int_thr,
        "intervention_recommended": prob_bin >= int_thr,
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
    max_pairs: int = 30,
) -> list[dict[str, Any]]:
    """
    Score close active robot pairs in the live simulator using cached trained ML pipelines
    and validated probability thresholds. Horizon=5 -> max closing separation 2*5=10 cells.
    """
    if len(robots) < 2:
        return []
    meta = load_training_metadata_cached()
    if not is_feature_compatible(meta):
        return []
    chosen = model_name or meta.get("best_model") or "random_forest"
    bin_pipe = load_pipeline(chosen, "binary")
    if bin_pipe is None:
        return []

    cls_thr, int_thr = get_thresholds_for_model(chosen)
    multi_pipe = load_pipeline(chosen, "multiclass")

    pair_records: list[tuple[Any, Any, dict[str, float | int]]] = []
    for i in range(len(robots)):
        ra = robots[i]
        if getattr(ra, "failed", False):
            continue
        for j in range(i + 1, len(robots)):
            rb = robots[j]
            if getattr(rb, "failed", False):
                continue
            dist = abs(ra.row - rb.row) + abs(ra.col - rb.col)
            if dist <= 10:
                feats = extract_pair_features(ra, rb, robots, grid, tick, map_preset, planner)
                if feats["velocity_a"] > 0 or feats["velocity_b"] > 0 or dist <= 3:
                    pair_records.append((ra, rb, feats))

    if not pair_records:
        return []

    pair_records.sort(key=lambda item: (item[2]["predicted_min_separation"], item[2]["manhattan_distance"]))
    pair_records = pair_records[:max_pairs]

    X = np.array([[float(rec[2][c]) for c in FEATURE_COLUMNS] for rec in pair_records], dtype=np.float64)
    t0 = time.perf_counter()
    probs = bin_pipe.predict_proba(X)[:, 1]
    preds = (probs >= cls_thr).astype(int)
    multi_preds = np.zeros(len(X), dtype=int)
    elevated_idx = np.where(probs >= min(cls_thr, 0.35))[0]
    if multi_pipe is not None and len(elevated_idx) > 0:
        multi_preds[elevated_idx] = multi_pipe.predict(X[elevated_idx])
    batch_ms = round((time.perf_counter() - t0) * 1000.0, 3)

    out: list[dict[str, Any]] = []
    for idx, (ra, rb, feats) in enumerate(pair_records):
        prob = float(probs[idx])
        cls_m = int(multi_preds[idx])
        if cls_m == 0 and prob >= cls_thr:
            cos_val = float(feats.get("relative_direction_cosine", 0.0))
            cls_m = 2 if cos_val <= -0.5 else (3 if abs(cos_val) < 0.2 else 1)
        est_r, est_c = _estimate_conflict_cell(ra, rb, feats)
        ttc_val = round(float(feats.get("estimated_time_to_conflict", 15.0)), 2)

        out.append({
            "robot_a_id": ra.robot_id,
            "robot_b_id": rb.robot_id,
            "manhattan_distance": int(feats["manhattan_distance"]),
            "predicted_min_separation": float(feats["predicted_min_separation"]),
            "estimated_time_to_conflict": ttc_val,
            "estimated_conflict_cell": [est_r, est_c],
            "conflict_predicted": int(preds[idx]),
            "intervention_recommended": bool(prob >= int_thr),
            "conflict_probability": round(prob, 4),
            "classification_threshold": cls_thr,
            "intervention_threshold": int_thr,
            "conflict_type_code": cls_m,
            "conflict_type": MULTICLASS_LABELS.get(cls_m, "Cell Conflict"),
            "risk_level": "High" if prob >= int_thr else ("Medium" if prob >= cls_thr else "Low"),
            "model_used": chosen,
            "model_version": meta.get("model_version", "2.0.0"),
            "batch_latency_ms": batch_ms,
        })
    out.sort(key=lambda d: d["conflict_probability"], reverse=True)
    return out


@lru_cache(maxsize=6)
def load_moroop_sla_pipeline(model_name: str):
    target = MODELS_DIR / f"moroop_{model_name}_sla.joblib"
    if not target.exists():
        return None
    return joblib.load(target)


def predict_job_delay_moroop(
    robot: Any,
    task: Any,
    all_robots: list[Any],
    tick: int,
    model_name: str = "random_forest",
) -> dict[str, Any]:
    """
    Run genuine MoRoOp-trained job SLA delay prediction using TELEMETRY_FEATURE_COLUMNS
    for an urgent/assigned order without inventing scores.
    """
    from .moroop_loader import TELEMETRY_FEATURE_COLUMNS

    chosen = model_name if model_name in ("logistic_regression", "knn", "random_forest") else "random_forest"
    pipe = load_moroop_sla_pipeline(chosen)
    if pipe is None:
        return {
            "available": False,
            "model_used": f"moroop_{chosen}_sla",
            "status": "MoRoOp SLA model unavailable — continuing with deterministic ETA",
        }

    bat = float(getattr(robot, "battery_pct", 100.0))
    moving = 1.0 if getattr(robot, "path", None) else 0.0
    is_idle = 1.0 if str(getattr(robot, "state", "")).endswith("idle") else 0.0
    is_charging = 1.0 if str(getattr(robot, "state", "")).endswith("charging") else 0.0
    waiting = float(getattr(robot, "waiting_ticks", 0))
    concurrent = sum(1 for r in all_robots if getattr(r, "task_id", None) is not None)
    deadline_tick = getattr(task, "deadline_tick", None)
    slack_ticks = float((deadline_tick - tick) if deadline_tick is not None else 40)
    # Map simulation ticks (~1 tick ≈ 5s operational horizon) into MoRoOp telemetry feature schema
    feat_map = {
        "pos_x": float(getattr(robot, "col", 0)),
        "pos_y": float(getattr(robot, "row", 0)),
        "pos_theta": 0.0,
        "speed_mag": moving,
        "velocity_omega": 0.0,
        "is_idle": is_idle,
        "is_charging": is_charging,
        "soc_mean": bat,
        "soc_min": max(0.0, bat - 2.0),
        "soc_std": 1.0,
        "robot_uptime_hr": round(tick / 720.0, 4),
        "recent_stuck_events_5m": waiting,
        "concurrent_jobs": float(concurrent),
        "due_budget_sec": max(10.0, slack_ticks * 5.0),
        "num_ops": 2.0,
        "has_charging_goal": 1.0 if getattr(robot, "charging_target", None) is not None else 0.0,
        "is_evening": 1.0,
    }
    X = np.array([[float(feat_map[c]) for c in TELEMETRY_FEATURE_COLUMNS]], dtype=np.float64)
    t0 = time.perf_counter()
    prob_late = float(pipe.predict_proba(X)[0][1])
    pred_late = int(pipe.predict(X)[0])
    latency_ms = round((time.perf_counter() - t0) * 1000.0, 4)

    return {
        "available": True,
        "model_used": f"moroop_{chosen}_sla",
        "delay_predicted": bool(pred_late),
        "delay_probability": round(prob_late, 4),
        "latency_ms": latency_ms,
        "feature_schema": TELEMETRY_FEATURE_COLUMNS,
    }


def get_full_research_payload() -> dict[str, Any]:
    """Assemble verified dataset metadata, evaluation results, external benchmarks, and graph manifests."""
    eval_sum = _read_json_if_exists(RESULTS_DIR / "evaluation_summary.json")
    dataset_sum = _read_json_if_exists(SYNTHETIC_DIR / "dataset_summary.json")
    preproc_rep = _read_json_if_exists(PROCESSED_DIR / "preprocessing_report.json")
    corr = _read_json_if_exists(PROCESSED_DIR / "correlation_matrix.json")
    ablation = _read_json_if_exists(RESULTS_DIR / "ablation_experiments.json")
    external_eval = _read_json_if_exists(RESULTS_DIR / "external_evaluation_summary.json")
    external = discover_external_benchmarks()
    moroop_eval = _read_json_if_exists(RESULTS_DIR / "moroop_evaluation_summary.json")
    moroop = discover_moroop_benchmarks()
    dataset_meta = _read_json_if_exists(METADATA_PATH) or compute_and_save_dataset_metadata()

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
        "dataset_metadata": dataset_meta,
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
