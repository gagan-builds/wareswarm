"""dataset_metadata.py - Centralized, dynamically computed dataset & evaluation metadata manager."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pandas as pd

from .paths import DATASETS_DIR, MODELS_DIR, MOVINGAI_DIR, MOROOP_DIR, PROCESSED_DIR, RESULTS_DIR, SYNTHETIC_DIR, ensure_directories

METADATA_PATH = DATASETS_DIR / "dataset_metadata.json"

DATASET_NAME = "WareSwarm Multi-Agent Robot Conflict Dataset"
DATASET_VERSION = "2.0.0"


def _read_json(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _dist_from_series(df: pd.DataFrame, col: str = "conflict_binary") -> dict[str, Any]:
    if df.empty or col not in df.columns:
        return {"total": 0, "no_conflict": 0, "conflict": 0, "conflict_rate_pct": 0.0}
    tot = int(len(df))
    pos = int((df[col] == 1).sum())
    neg = tot - pos
    return {
        "total": tot,
        "no_conflict": neg,
        "conflict": pos,
        "conflict_rate_pct": round((pos / max(1, tot)) * 100.0, 2),
    }


def compute_and_save_dataset_metadata(
    preprocessing_timestamp: str | None = None,
    evaluation_timestamp: str | None = None,
    model_version: str | None = None,
) -> dict[str, Any]:
    """
    Dynamically inspect all CSVs, splits, Moving AI benchmarks, MoRoOp telemetry,
    and saved ML summaries on disk to produce a single verified source of truth
    at `ml/datasets/dataset_metadata.json`.
    """
    ensure_directories()
    existing = _read_json(METADATA_PATH)

    raw_csv = SYNTHETIC_DIR / "wareswarm_interactions.csv"
    train_csv = PROCESSED_DIR / "train.csv"
    val_csv = PROCESSED_DIR / "val.csv"
    test_csv = PROCESSED_DIR / "test.csv"

    raw_df = pd.read_csv(raw_csv) if raw_csv.exists() else pd.DataFrame()
    train_df = pd.read_csv(train_csv) if train_csv.exists() else pd.DataFrame()
    val_df = pd.read_csv(val_csv) if val_csv.exists() else pd.DataFrame()
    test_df = pd.read_csv(test_csv) if test_csv.exists() else pd.DataFrame()

    raw_count = int(len(raw_df))
    train_count = int(len(train_df))
    val_count = int(len(val_df))
    test_count = int(len(test_df))
    cleaned_count = train_count + val_count + test_count

    pre_rep = _read_json(PROCESSED_DIR / "preprocessing_report.json")
    dup_removed = int(pre_rep.get("duplicates_removed", max(0, raw_count - cleaned_count)))
    if raw_count >= cleaned_count and raw_count > 0:
        dup_removed = int(raw_count - cleaned_count)

    train_runs = set(train_df["run_id"].unique()) if "run_id" in train_df.columns else set()
    val_runs = set(val_df["run_id"].unique()) if "run_id" in val_df.columns else set()
    test_runs = set(test_df["run_id"].unique()) if "run_id" in test_df.columns else set()
    raw_runs = set(raw_df["run_id"].unique()) if "run_id" in raw_df.columns else set()
    zero_overlap = (
        len(train_runs & val_runs) == 0
        and len(train_runs & test_runs) == 0
        and len(val_runs & test_runs) == 0
    )

    train_meta = _read_json(MODELS_DIR / "training_metadata.json")
    eval_sum = _read_json(RESULTS_DIR / "evaluation_summary.json")
    ext_eval = _read_json(RESULTS_DIR / "external_evaluation_summary.json")
    moroop_manifest = _read_json(MOROOP_DIR / "manifest.json")
    moroop_eval = _read_json(RESULTS_DIR / "moroop_evaluation_summary.json")

    mv_obs_csv = MOVINGAI_DIR / "movingai_external_observations.csv"
    mv_obs_df = pd.read_csv(mv_obs_csv) if mv_obs_csv.exists() else pd.DataFrame()
    mro_obs_csv = MOROOP_DIR / "moroop_external_observations.csv"
    mro_obs_df = pd.read_csv(mro_obs_csv) if mro_obs_csv.exists() else pd.DataFrame()
    mro_sla_csv = MOROOP_DIR / "moroop_job_sla_features.csv"
    mro_sla_df = pd.read_csv(mro_sla_csv) if mro_sla_csv.exists() else pd.DataFrame()

    now_iso = datetime.now(timezone.utc).isoformat()
    pre_ts = preprocessing_timestamp or pre_rep.get("preprocessing_timestamp") or existing.get("preprocessing_timestamp") or now_iso
    eval_ts = evaluation_timestamp or eval_sum.get("evaluation_timestamp") or existing.get("evaluation_timestamp") or now_iso
    m_ver = model_version or train_meta.get("model_version") or existing.get("model_version") or DATASET_VERSION

    heldout_test_samples = int(eval_sum.get("test_samples", test_count))

    metadata: dict[str, Any] = {
        "dataset_name": DATASET_NAME,
        "dataset_version": DATASET_VERSION,
        "raw_sample_count": raw_count,
        "cleaned_sample_count": cleaned_count,
        "duplicates_removed": dup_removed,
        "train_sample_count": train_count,
        "val_sample_count": val_count,
        "test_sample_count": test_count,
        "heldout_evaluation_samples": heldout_test_samples,
        "split_consistency_verified": (train_count + val_count + test_count == cleaned_count) and (heldout_test_samples == test_count if eval_sum else True),
        "independent_simulation_runs": {
            "total_raw_runs": len(raw_runs),
            "total_split_runs": len(train_runs | val_runs | test_runs),
            "train_runs": len(train_runs),
            "val_runs": len(val_runs),
            "test_runs": len(test_runs),
            "zero_run_overlap": zero_overlap,
        },
        "class_distribution": {
            "raw": _dist_from_series(raw_df),
            "cleaned": {
                "total": cleaned_count,
                "no_conflict": _dist_from_series(train_df)["no_conflict"] + _dist_from_series(val_df)["no_conflict"] + _dist_from_series(test_df)["no_conflict"],
                "conflict": _dist_from_series(train_df)["conflict"] + _dist_from_series(val_df)["conflict"] + _dist_from_series(test_df)["conflict"],
                "conflict_rate_pct": round(
                    ((_dist_from_series(train_df)["conflict"] + _dist_from_series(val_df)["conflict"] + _dist_from_series(test_df)["conflict"]) / max(1, cleaned_count)) * 100.0,
                    2,
                ),
            },
            "train": _dist_from_series(train_df),
            "val": _dist_from_series(val_df),
            "test": _dist_from_series(test_df),
        },
        "preprocessing_timestamp": pre_ts,
        "model_version": m_ver,
        "evaluation_timestamp": eval_ts,
        "datasets": {
            "synthetic": {
                "label": "WareSwarm Synthetic Warehouse Dataset",
                "origin": "Generated via WareSwarm multi-agent simulation runs",
                "raw_sample_count": raw_count,
                "cleaned_sample_count": cleaned_count,
                "duplicates_removed": dup_removed,
                "train_sample_count": train_count,
                "val_sample_count": val_count,
                "test_sample_count": test_count,
                "independent_runs": len(train_runs | val_runs | test_runs),
                "conflict_rate_pct": _dist_from_series(raw_df)["conflict_rate_pct"],
            },
            "movingai": {
                "label": "Moving AI Lab MAPF Warehouse Benchmark",
                "origin": "https://movingai.com/benchmarks/mapf/index.html (unseen external evaluation only)",
                "simulated_multi_robot_replay": True,
                "note": "Real benchmark .map and .scen files executed inside WareSwarm simulator; conflicts are simulator-generated trajectories.",
                "map_count": len(list(MOVINGAI_DIR.glob("*.map"))) if MOVINGAI_DIR.exists() else 0,
                "scenario_count": len(list(MOVINGAI_DIR.glob("*.scen"))) if MOVINGAI_DIR.exists() else 0,
                "observation_samples": int(len(mv_obs_df)) if not mv_obs_df.empty else int(ext_eval.get("external_samples", 0)),
                "simulation_runs": int(ext_eval.get("simulation_runs_count", 0)),
                "distribution": _dist_from_series(mv_obs_df) if not mv_obs_df.empty else {},
            },
            "moroop": {
                "label": "KTH MoRoOp Robot Operations Dataset (V1.1.0)",
                "origin": "https://datarepository.kth.se/records/sng0b-6s915",
                "real_operational_telemetry": {
                    "note": "Direct measurements logged from a physical mobile robot across 9 production shifts.",
                    "shift_count": int(moroop_manifest.get("shift_count", 0)),
                    "telemetry_rows": int(moroop_manifest.get("total_telemetry_rows", 0)),
                    "jobs": int(moroop_manifest.get("total_jobs", 0)),
                    "operations": int(moroop_manifest.get("total_operations", 0)),
                    "sla_ml_samples": int(len(mro_sla_df)),
                    "sla_late_jobs": int(mro_sla_df["late_flag"].sum()) if "late_flag" in mro_sla_df.columns else 0,
                },
                "simulated_fleet_replay": {
                    "simulated_multi_robot_replay": True,
                    "note": "MoRoOp real kit-supply orders replayed by multiple simulated WareSwarm robots; conflicts are simulator-generated trajectories (not real-world multi-robot collisions).",
                    "observation_samples": int(len(mro_obs_df)) if not mro_obs_df.empty else int(moroop_eval.get("cross_domain_samples", 0)),
                    "simulation_runs": int(moroop_eval.get("simulation_runs_count", 0)),
                    "distribution": _dist_from_series(mro_obs_df) if not mro_obs_df.empty else {},
                },
            },
        },
    }

    METADATA_PATH.write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    return metadata


if __name__ == "__main__":
    print(json.dumps(compute_and_save_dataset_metadata(), indent=2))
