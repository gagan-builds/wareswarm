"""preprocessing.py - Data quality analysis, group-aware splitting, and leak-free scaling."""

from __future__ import annotations

from datetime import datetime, timezone
import json
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from sklearn.model_selection import GroupShuffleSplit

from .feature_extractor import FEATURE_COLUMNS, MULTICLASS_LABELS
from .paths import PROCESSED_DIR, SYNTHETIC_DIR, ensure_directories


def run_preprocessing(
    csv_path: str | None = None,
    seed: int = 42,
    out_dir: Path | str | None = None,
) -> dict[str, Any]:
    """
    Clean raw synthetic dataset, analyze missing values/duplicates/outliers/correlations,
    perform group-aware 70/15/15 train/val/test split grouped strictly by `run_id`,
    and save processed splits to `out_dir` (defaults to `ml/datasets/processed/`).
    """
    ensure_directories()
    target_dir = Path(out_dir) if out_dir is not None else PROCESSED_DIR
    target_dir.mkdir(parents=True, exist_ok=True)
    src = csv_path or str(SYNTHETIC_DIR / "wareswarm_interactions.csv")
    df = pd.read_csv(src)

    raw_rows = int(len(df))
    missing_before = {col: int(cnt) for col, cnt in df[FEATURE_COLUMNS].isna().sum().items() if cnt > 0}
    if missing_before:
        for col in missing_before:
            df[col] = df[col].fillna(df[col].median())

    dup_subset = ["run_id", "tick", "robot_a_row", "robot_a_col", "robot_b_row", "robot_b_col"]
    duplicate_count = int(df.duplicated(subset=dup_subset).sum())
    if duplicate_count > 0:
        df = df.drop_duplicates(subset=dup_subset).reset_index(drop=True)

    # Outlier audit via IQR across continuous features (reported accurately, preserved cleanly)
    outlier_counts: dict[str, int] = {}
    for col in ["euclidean_distance", "manhattan_distance", "congestion_level", "wait_ticks_a", "wait_ticks_b"]:
        q1 = df[col].quantile(0.25)
        q3 = df[col].quantile(0.75)
        iqr = q3 - q1
        if iqr > 0:
            outliers = ((df[col] < (q1 - 1.5 * iqr)) | (df[col] > (q3 + 1.5 * iqr))).sum()
            outlier_counts[col] = int(outliers)
        else:
            outlier_counts[col] = 0

    # Group-aware split strictly by independent simulation run_id -> ~70% train, 15% val, 15% test
    gss1 = GroupShuffleSplit(n_splits=1, test_size=0.30, random_state=seed)
    train_idx, temp_idx = next(gss1.split(df, df["conflict_binary"], groups=df["run_id"]))
    train_df = df.iloc[train_idx].reset_index(drop=True)
    temp_df = df.iloc[temp_idx].reset_index(drop=True)

    gss2 = GroupShuffleSplit(n_splits=1, test_size=0.50, random_state=seed)
    val_idx, test_idx = next(gss2.split(temp_df, temp_df["conflict_binary"], groups=temp_df["run_id"]))
    val_df = temp_df.iloc[val_idx].reset_index(drop=True)
    test_df = temp_df.iloc[test_idx].reset_index(drop=True)

    # Verify zero group leakage
    train_runs = set(train_df["run_id"].unique())
    val_runs = set(val_df["run_id"].unique())
    test_runs = set(test_df["run_id"].unique())
    assert len(train_runs & val_runs) == 0, "Data leakage between train and val runs!"
    assert len(train_runs & test_runs) == 0, "Data leakage between train and test runs!"
    assert len(val_runs & test_runs) == 0, "Data leakage between val and test runs!"

    # Save CSV splits
    train_df.to_csv(target_dir / "train.csv", index=False)
    val_df.to_csv(target_dir / "val.csv", index=False)
    test_df.to_csv(target_dir / "test.csv", index=False)

    # Descriptive statistics fit on training set only
    desc = train_df[FEATURE_COLUMNS].describe().round(4).to_dict()
    (target_dir / "feature_stats.json").write_text(json.dumps(desc, indent=2), encoding="utf-8")

    # Correlation matrix on numeric features + targets (computed on train split)
    corr_cols = [c for c in FEATURE_COLUMNS[:14] + ["wait_ticks_a", "fleet_size", "congestion_level"] if c in train_df.columns]
    if "conflict_binary" in train_df.columns and "conflict_binary" not in corr_cols:
        corr_cols.append("conflict_binary")
    corr_mat = train_df[corr_cols].corr().fillna(0.0).round(4)
    corr_payload = {
        "columns": corr_cols,
        "matrix": corr_mat.values.tolist(),
    }
    (target_dir / "correlation_matrix.json").write_text(
        json.dumps(corr_payload, indent=2), encoding="utf-8"
    )

    pre_ts = datetime.now(timezone.utc).isoformat()
    report = {
        "preprocessing_timestamp": pre_ts,
        "raw_samples": raw_rows,
        "clean_samples": int(len(df)),
        "missing_values_detected": missing_before,
        "duplicates_removed": duplicate_count,
        "outlier_counts_iqr": outlier_counts,
        "splits": {
            "train_samples": int(len(train_df)),
            "train_runs": len(train_runs),
            "val_samples": int(len(val_df)),
            "val_runs": len(val_runs),
            "test_samples": int(len(test_df)),
            "test_runs": len(test_runs),
        },
        "class_balance": {
            "train_conflict_rate_pct": round(float(train_df["conflict_binary"].mean() * 100.0), 2),
            "val_conflict_rate_pct": round(float(val_df["conflict_binary"].mean() * 100.0), 2),
            "test_conflict_rate_pct": round(float(test_df["conflict_binary"].mean() * 100.0), 2),
            "multiclass_train_counts": {
                MULTICLASS_LABELS.get(int(k), str(k)): int(v)
                for k, v in train_df["conflict_multiclass"].value_counts().sort_index().items()
            },
        },
        "group_leakage_verified": True,
    }
    (target_dir / "preprocessing_report.json").write_text(
        json.dumps(report, indent=2), encoding="utf-8"
    )
    if out_dir is None:
        from .dataset_metadata import compute_and_save_dataset_metadata

        compute_and_save_dataset_metadata(preprocessing_timestamp=pre_ts)
    return report


if __name__ == "__main__":
    rep = run_preprocessing()
    print(json.dumps(rep, indent=2))
