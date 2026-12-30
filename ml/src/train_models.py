"""train_models.py - Train and tune Logistic Regression, KNN, and Random Forest pipelines."""

from __future__ import annotations

import json
import time
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import GridSearchCV, GroupKFold
from sklearn.neighbors import KNeighborsClassifier
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from .feature_extractor import FEATURE_COLUMNS
from .paths import MODELS_DIR, PROCESSED_DIR, ensure_directories

MODEL_NAMES = ["logistic_regression", "knn", "random_forest"]


def train_all_models() -> dict[str, Any]:
    """
    Train binary and multiclass pipelines for Logistic Regression, KNN, and Random Forest
    using GroupKFold cross-validation grouped strictly by `run_id`.
    """
    ensure_directories()
    train_df = pd.read_csv(PROCESSED_DIR / "train.csv")
    val_df = pd.read_csv(PROCESSED_DIR / "val.csv")

    X_train = train_df[FEATURE_COLUMNS].to_numpy(dtype=np.float64)
    y_train_bin = train_df["conflict_binary"].to_numpy(dtype=int)
    y_train_multi = train_df["conflict_multiclass"].to_numpy(dtype=int)
    groups = train_df["run_id"].to_numpy()

    X_val = val_df[FEATURE_COLUMNS].to_numpy(dtype=np.float64)
    y_val_bin = val_df["conflict_binary"].to_numpy(dtype=int)

    n_splits = min(3, len(np.unique(groups)))
    cv = GroupKFold(n_splits=max(2, n_splits))

    specs = {
        "logistic_regression": (
            Pipeline([
                ("scaler", StandardScaler()),
                ("clf", LogisticRegression(class_weight="balanced", max_iter=1000, random_state=42)),
            ]),
            {"clf__C": [0.1, 1.0, 5.0]},
        ),
        "knn": (
            Pipeline([
                ("scaler", StandardScaler()),
                ("clf", KNeighborsClassifier()),
            ]),
            {"clf__n_neighbors": [5, 9, 15], "clf__weights": ["uniform", "distance"]},
        ),
        "random_forest": (
            Pipeline([
                ("scaler", StandardScaler()),
                ("clf", RandomForestClassifier(class_weight="balanced_subsample", random_state=42, n_jobs=1)),
            ]),
            {"clf__n_estimators": [80, 140], "clf__max_depth": [10, 18, None]},
        ),
    }

    training_info: dict[str, Any] = {"models": {}}

    for name, (pipe, grid) in specs.items():
        # Binary pipeline + grouped CV hyperparameter search
        t0 = time.perf_counter()
        gs = GridSearchCV(
            estimator=pipe,
            param_grid=grid,
            cv=cv,
            scoring="f1",
            n_jobs=1,
            refit=True,
        )
        gs.fit(X_train, y_train_bin, groups=groups)
        train_sec = round(time.perf_counter() - t0, 3)

        best_model = gs.best_estimator_
        joblib.dump(best_model, MODELS_DIR / f"{name}_binary.joblib")

        # Validation scoring for best model selection
        from sklearn.metrics import f1_score, recall_score, confusion_matrix

        tp0 = time.perf_counter()
        val_pred = best_model.predict(X_val)
        pred_ms = round(((time.perf_counter() - tp0) * 1000.0) / max(1, len(X_val)) * 1000.0, 4)

        tn, fp, fn, tp = confusion_matrix(y_val_bin, val_pred, labels=[0, 1]).ravel()
        val_recall = float(recall_score(y_val_bin, val_pred, zero_division=0))
        val_f1 = float(f1_score(y_val_bin, val_pred, zero_division=0))
        fpr = float(fp / max(1, tn + fp))

        # Multiclass classifier trained with best params cleanly
        t_m0 = time.perf_counter()
        multi_pipe = Pipeline([
            ("scaler", StandardScaler()),
            ("clf", type(best_model.named_steps["clf"])(**best_model.named_steps["clf"].get_params())),
        ])
        multi_pipe.fit(X_train, y_train_multi)
        multi_train_sec = round(time.perf_counter() - t_m0, 3)
        joblib.dump(multi_pipe, MODELS_DIR / f"{name}_multiclass.joblib")

        best_idx = gs.best_index_
        cv_mean = round(float(gs.cv_results_["mean_test_score"][best_idx]), 4)
        cv_std = round(float(gs.cv_results_["std_test_score"][best_idx]), 4)

        training_info["models"][name] = {
            "best_params": gs.best_params_,
            "training_time_sec": train_sec,
            "multiclass_training_time_sec": multi_train_sec,
            "cv_f1_mean": cv_mean,
            "cv_f1_std": cv_std,
            "val_recall": round(val_recall, 4),
            "val_f1": round(val_f1, 4),
            "val_false_positive_rate": round(fpr, 4),
            "val_latency_ms_per_1k": pred_ms,
        }

    # Select best model balancing conflict recall, F1-score, low false alarms, and latency
    def _rank_key(mname: str) -> float:
        m = training_info["models"][mname]
        latency_penalty = min(0.08, m["val_latency_ms_per_1k"] / 1000.0)
        return (0.45 * m["val_recall"]) + (0.40 * m["val_f1"]) - (0.15 * m["val_false_positive_rate"]) - latency_penalty

    best_selected = max(MODEL_NAMES, key=_rank_key)
    training_info["best_model"] = best_selected
    training_info["selection_criterion"] = "Weighted validation score (0.45*Recall + 0.40*F1 - 0.15*FPR - LatencyPenalty)"

    (MODELS_DIR / "training_metadata.json").write_text(
        json.dumps(training_info, indent=2), encoding="utf-8"
    )
    return training_info


if __name__ == "__main__":
    out = train_all_models()
    print(json.dumps(out, indent=2))
