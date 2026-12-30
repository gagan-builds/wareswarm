"""train_models.py - Imbalance-aware, group-CV tuned training with probability calibration and validation threshold optimization."""

from __future__ import annotations

import json
import time
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn.base import clone
from sklearn.calibration import CalibratedClassifierCV
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    average_precision_score,
    brier_score_loss,
    confusion_matrix,
    f1_score,
    fbeta_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import GroupKFold, ParameterGrid
from sklearn.neighbors import KNeighborsClassifier, NearestNeighbors
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from .feature_extractor import FEATURE_COLUMNS
from .paths import MODELS_DIR, PROCESSED_DIR, ensure_directories

MODEL_NAMES = ["logistic_regression", "knn", "random_forest"]
MODEL_VERSION = "2.0.0"


def resample_training_fold(
    X: np.ndarray,
    y: np.ndarray,
    strategy: str,
    seed: int = 42,
    target_ratio: float = 0.35,
) -> tuple[np.ndarray, np.ndarray]:
    """
    Apply class-imbalance resampling strictly within a training split/fold.
    Never called on validation or held-out test sets.
    """
    if strategy == "class_weight":
        return X, y

    rng = np.random.default_rng(seed)
    pos_idx = np.where(y == 1)[0]
    neg_idx = np.where(y == 0)[0]
    if len(pos_idx) == 0 or len(neg_idx) == 0:
        return X, y

    if strategy == "oversample":
        n_pos_target = min(len(neg_idx), max(len(pos_idx), int(len(neg_idx) * target_ratio)))
        extra = n_pos_target - len(pos_idx)
        if extra <= 0:
            return X, y
        sampled = rng.choice(pos_idx, size=extra, replace=True)
        idx = np.concatenate([np.arange(len(y)), sampled])
        rng.shuffle(idx)
        return X[idx], y[idx]

    if strategy == "undersample":
        n_neg_target = min(len(neg_idx), max(len(pos_idx), int(len(pos_idx) / max(0.05, target_ratio))))
        sampled_neg = rng.choice(neg_idx, size=n_neg_target, replace=False)
        idx = np.concatenate([pos_idx, sampled_neg])
        rng.shuffle(idx)
        return X[idx], y[idx]

    if strategy == "smote":
        n_pos_target = min(len(neg_idx), max(len(pos_idx), int(len(neg_idx) * target_ratio)))
        n_synth = n_pos_target - len(pos_idx)
        if n_synth <= 0 or len(pos_idx) < 3:
            return X, y
        scaler = StandardScaler()
        X_pos_scaled = scaler.fit_transform(X[pos_idx])
        k = min(5, len(pos_idx) - 1)
        nn = NearestNeighbors(n_neighbors=k + 1).fit(X_pos_scaled)
        neighbors = nn.kneighbors(X_pos_scaled, return_distance=False)[:, 1:]
        synth_X = np.empty((n_synth, X.shape[1]), dtype=np.float64)
        for s in range(n_synth):
            i = int(rng.integers(0, len(pos_idx)))
            nb = int(neighbors[i, rng.integers(0, k)])
            alpha = float(rng.random())
            synth_X[s] = X[pos_idx[i]] + alpha * (X[pos_idx[nb]] - X[pos_idx[i]])
        X_res = np.vstack([X, synth_X])
        y_res = np.concatenate([y, np.ones(n_synth, dtype=y.dtype)])
        perm = rng.permutation(len(y_res))
        return X_res[perm], y_res[perm]

    return X, y


def optimize_thresholds_on_validation(
    y_val: np.ndarray,
    y_val_prob: np.ndarray,
    fn_cost: float = 4.0,
    fp_cost: float = 1.0,
) -> dict[str, Any]:
    """
    Evaluate candidate probability thresholds strictly on validation data.
    Separates classification_threshold (F2/recall-oriented) from simulator
    intervention_threshold (expected intervention cost constrained for precision).
    """
    grid = np.round(np.linspace(0.08, 0.85, 78), 3)
    sweep: list[dict[str, float]] = []

    for thr in grid:
        yp = (y_val_prob >= thr).astype(int)
        cm = confusion_matrix(y_val, yp, labels=[0, 1])
        tn, fp, fn, tp = (int(cm[0, 0]), int(cm[0, 1]), int(cm[1, 0]), int(cm[1, 1]))
        prec = float(precision_score(y_val, yp, zero_division=0))
        rec = float(recall_score(y_val, yp, zero_division=0))
        f1 = float(f1_score(y_val, yp, zero_division=0))
        f2 = float(fbeta_score(y_val, yp, beta=2.0, zero_division=0))
        fpr = float(fp / max(1, tn + fp))
        fnr = float(fn / max(1, tp + fn))
        exp_cost = round((fn_cost * fn + fp_cost * fp) / max(1, len(y_val)), 5)
        sweep.append({
            "threshold": float(thr),
            "recall": round(rec, 4),
            "precision": round(prec, 4),
            "f1": round(f1, 4),
            "f2": round(f2, 4),
            "fpr": round(fpr, 4),
            "fnr": round(fnr, 4),
            "expected_cost": exp_cost,
        })

    # Classification threshold: maximize F2-score with sensible precision floor (>= 0.18 when feasible)
    feasible_cls = [s for s in sweep if s["precision"] >= 0.18 and s["recall"] >= 0.25] or sweep
    best_cls = max(feasible_cls, key=lambda s: (s["f2"], s["f1"], -s["fpr"]))
    cls_thr = float(best_cls["threshold"])

    # Intervention threshold: minimize expected cost at threshold >= cls_thr (and precision >= 0.28 when feasible)
    feasible_int = [s for s in sweep if s["threshold"] >= cls_thr and s["precision"] >= 0.28] or [
        s for s in sweep if s["threshold"] >= cls_thr
    ] or sweep
    best_int = min(feasible_int, key=lambda s: (s["expected_cost"], -s["f1"]))
    int_thr = float(best_int["threshold"])

    # Downsampled curve for plotting/reporting (~35 points)
    idx_plot = np.linspace(0, len(sweep) - 1, min(35, len(sweep)), dtype=int)
    return {
        "classification_threshold": cls_thr,
        "intervention_threshold": int_thr,
        "classification_rationale": (
            f"Selected {cls_thr:.3f} on validation split maximizing F2={best_cls['f2']:.3f} "
            f"(Recall={best_cls['recall']:.3f}, Precision={best_cls['precision']:.3f})."
        ),
        "intervention_rationale": (
            f"Selected {int_thr:.3f} on validation split minimizing expected cost={best_int['expected_cost']:.4f} "
            f"with FN_cost={fn_cost}/FP_cost={fp_cost} (Recall={best_int['recall']:.3f}, Precision={best_int['precision']:.3f})."
        ),
        "val_metrics_at_cls_threshold": best_cls,
        "val_metrics_at_int_threshold": best_int,
        "threshold_sweep": [sweep[i] for i in idx_plot],
    }


def _build_candidate_configs() -> dict[str, tuple[Any, list[dict[str, Any]], list[str]]]:
    """Return bounded reproducible parameter grids and candidate imbalance strategies."""
    return {
        "logistic_regression": (
            Pipeline([
                ("scaler", StandardScaler()),
                ("clf", LogisticRegression(max_iter=1200, random_state=42)),
            ]),
            list(ParameterGrid({
                "clf__C": [0.1, 0.5, 2.0],
                "clf__class_weight": ["balanced", {0: 1, 1: 4}],
            })),
            ["class_weight", "smote"],
        ),
        "knn": (
            Pipeline([
                ("scaler", StandardScaler()),
                ("clf", KNeighborsClassifier(n_jobs=-1)),
            ]),
            list(ParameterGrid({
                "clf__n_neighbors": [9, 17],
                "clf__weights": ["distance"],
                "clf__metric": ["manhattan", "euclidean"],
            })),
            ["class_weight", "smote"],
        ),
        "random_forest": (
            Pipeline([
                ("scaler", StandardScaler()),
                ("clf", RandomForestClassifier(random_state=42, n_jobs=-1)),
            ]),
            list(ParameterGrid({
                "clf__n_estimators": [120, 180],
                "clf__max_depth": [10, 16],
                "clf__min_samples_split": [6],
                "clf__min_samples_leaf": [2, 5],
                "clf__class_weight": ["balanced_subsample", {0: 1, 1: 5}],
            })),
            ["class_weight", "smote"],
        ),
    }


def train_all_models() -> dict[str, Any]:
    """
    Train binary & multiclass pipelines using leak-free GroupKFold tuning + per-fold resampling,
    evaluate calibration on training/validation, and optimize thresholds on validation only.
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
    candidates = _build_candidate_configs()
    rng_sub = np.random.default_rng(42)

    training_info: dict[str, Any] = {
        "model_version": MODEL_VERSION,
        "feature_columns": FEATURE_COLUMNS,
        "models": {},
    }

    for name, (base_pipe, param_list, strategies) in candidates.items():
        t0 = time.perf_counter()
        best_cv_score = -1.0
        best_cv_std = 0.0
        best_cfg: dict[str, Any] = {}
        best_strategy = strategies[0]
        strategy_comparison: dict[str, float] = {}

        # Keep KNN neighbor index bounded deterministically for fast CV and real-time latency
        if name == "knn" and len(X_train) > 25000:
            sub_idx = np.sort(rng_sub.choice(len(X_train), size=25000, replace=False))
            X_fit_base, y_fit_base, grp_fit_base = X_train[sub_idx], y_train_bin[sub_idx], groups[sub_idx]
        else:
            X_fit_base, y_fit_base, grp_fit_base = X_train, y_train_bin, groups

        for strategy in strategies:
            best_for_strat = -1.0
            for params in param_list:
                # For non-class_weight resampling, drop heavy class_weight penalty to avoid double compensation
                effective_params = dict(params)
                if strategy != "class_weight" and "clf__class_weight" in effective_params:
                    effective_params["clf__class_weight"] = None

                fold_scores: list[float] = []
                for tr_idx, va_idx in cv.split(X_fit_base, y_fit_base, groups=grp_fit_base):
                    X_f_tr, y_f_tr = resample_training_fold(
                        X_fit_base[tr_idx], y_fit_base[tr_idx], strategy=strategy, seed=42
                    )
                    est = clone(base_pipe).set_params(**effective_params)
                    est.fit(X_f_tr, y_f_tr)
                    probs_va = est.predict_proba(X_fit_base[va_idx])[:, 1]
                    # Score folds on PR-AUC + threshold-free F2 proxy at 0.35 (balances recall & precision)
                    pr = float(average_precision_score(y_fit_base[va_idx], probs_va)) if len(np.unique(y_fit_base[va_idx])) > 1 else 0.0
                    f2_p = float(fbeta_score(y_fit_base[va_idx], (probs_va >= 0.35).astype(int), beta=2.0, zero_division=0))
                    fold_scores.append(0.5 * pr + 0.5 * f2_p)

                mean_sc = float(np.mean(fold_scores))
                if mean_sc > best_for_strat:
                    best_for_strat = mean_sc
                if mean_sc > best_cv_score:
                    best_cv_score = mean_sc
                    best_cv_std = float(np.std(fold_scores))
                    best_cfg = effective_params
                    best_strategy = strategy

            strategy_comparison[strategy] = round(best_for_strat, 4)

        # Fit final uncalibrated best estimator on resampled training data
        X_tr_res, y_tr_res = resample_training_fold(X_fit_base, y_fit_base, strategy=best_strategy, seed=42)
        raw_est = clone(base_pipe).set_params(**best_cfg)
        raw_est.fit(X_tr_res, y_tr_res)

        # Skip heavy 3-fold calibration wrapper for slow KNN on large datasets; calibrate parametric/tree models
        if name != "knn":
            cal_est = CalibratedClassifierCV(clone(base_pipe).set_params(**best_cfg), cv=3, method="sigmoid")
            cal_est.fit(X_tr_res, y_tr_res)
            cal_val_prob = cal_est.predict_proba(X_val)[:, 1]
            cal_pr = float(average_precision_score(y_val_bin, cal_val_prob))
            cal_brier = float(brier_score_loss(y_val_bin, cal_val_prob))
        else:
            cal_est = raw_est
            cal_val_prob = raw_est.predict_proba(X_val)[:, 1]
            cal_pr = 0.0
            cal_brier = 1.0

        raw_val_prob = raw_est.predict_proba(X_val)[:, 1]
        raw_pr = float(average_precision_score(y_val_bin, raw_val_prob))
        raw_brier = float(brier_score_loss(y_val_bin, raw_val_prob))

        use_calibrated = (name != "knn") and (cal_pr >= raw_pr - 0.005) and (cal_brier < raw_brier)
        final_bin_model = cal_est if use_calibrated else raw_est
        final_val_prob = cal_val_prob if use_calibrated else raw_val_prob

        train_sec = round(time.perf_counter() - t0, 3)

        # Validation-only threshold optimization
        tp0 = time.perf_counter()
        _ = final_bin_model.predict_proba(X_val)
        pred_ms_per_1k = round(((time.perf_counter() - tp0) * 1000.0) / max(1, len(X_val)) * 1000.0, 4)

        thr_info = optimize_thresholds_on_validation(y_val_bin, final_val_prob)
        cls_thr = thr_info["classification_threshold"]
        int_thr = thr_info["intervention_threshold"]

        val_pred = (final_val_prob >= cls_thr).astype(int)
        tn, fp, fn, tp = confusion_matrix(y_val_bin, val_pred, labels=[0, 1]).ravel()
        val_rec = float(recall_score(y_val_bin, val_pred, zero_division=0))
        val_prec = float(precision_score(y_val_bin, val_pred, zero_division=0))
        val_f1 = float(f1_score(y_val_bin, val_pred, zero_division=0))
        val_f2 = float(fbeta_score(y_val_bin, val_pred, beta=2.0, zero_division=0))
        val_roc = float(roc_auc_score(y_val_bin, final_val_prob)) if len(np.unique(y_val_bin)) > 1 else 0.0
        val_pr = float(average_precision_score(y_val_bin, final_val_prob)) if len(np.unique(y_val_bin)) > 1 else 0.0
        val_fpr = float(fp / max(1, tn + fp))

        joblib.dump(final_bin_model, MODELS_DIR / f"{name}_binary.joblib")

        # Train multiclass pipeline using tuned architecture cleanly
        t_m0 = time.perf_counter()
        multi_pipe = clone(base_pipe).set_params(**best_cfg)
        if name == "knn" and len(X_train) > 25000:
            sub_idx = np.sort(rng_sub.choice(len(X_train), size=25000, replace=False))
            multi_pipe.fit(X_train[sub_idx], y_train_multi[sub_idx])
        else:
            multi_pipe.fit(X_train, y_train_multi)
        multi_train_sec = round(time.perf_counter() - t_m0, 3)
        joblib.dump(multi_pipe, MODELS_DIR / f"{name}_multiclass.joblib")

        training_info["models"][name] = {
            "best_params": {k: str(v) if isinstance(v, dict) else v for k, v in best_cfg.items()},
            "imbalance_strategy": best_strategy,
            "strategy_cv_scores": strategy_comparison,
            "calibrated": use_calibrated,
            "calibration_brier": {"raw": round(raw_brier, 4), "calibrated": round(cal_brier, 4)},
            "classification_threshold": cls_thr,
            "intervention_threshold": int_thr,
            "threshold_optimization": thr_info,
            "training_time_sec": train_sec,
            "multiclass_training_time_sec": multi_train_sec,
            "cv_score_mean": round(best_cv_score, 4),
            "cv_score_std": round(best_cv_std, 4),
            "val_recall": round(val_rec, 4),
            "val_precision": round(val_prec, 4),
            "val_f1": round(val_f1, 4),
            "val_f2": round(val_f2, 4),
            "val_roc_auc": round(val_roc, 4),
            "val_pr_auc": round(val_pr, 4),
            "val_false_positive_rate": round(val_fpr, 4),
            "val_latency_ms_per_1k": pred_ms_per_1k,
        }

    # Select best model on validation performance prioritizing recall, F2, PR-AUC, precision, and low latency
    def _rank_key(mname: str) -> float:
        m = training_info["models"][mname]
        latency_penalty = min(0.08, m["val_latency_ms_per_1k"] / 1500.0)
        return (
            0.35 * m["val_f2"]
            + 0.25 * m["val_recall"]
            + 0.25 * m["val_pr_auc"]
            + 0.15 * m["val_precision"]
            - latency_penalty
        )

    best_selected = max(MODEL_NAMES, key=_rank_key)
    training_info["best_model"] = best_selected
    training_info["classification_threshold"] = training_info["models"][best_selected]["classification_threshold"]
    training_info["intervention_threshold"] = training_info["models"][best_selected]["intervention_threshold"]
    training_info["selection_criterion"] = (
        "Validation composite score (0.35*F2 + 0.25*Recall + 0.25*PR-AUC + 0.15*Precision - LatencyPenalty)"
    )

    (MODELS_DIR / "training_metadata.json").write_text(
        json.dumps(training_info, indent=2), encoding="utf-8"
    )
    return training_info


if __name__ == "__main__":
    out = train_all_models()
    print(json.dumps({k: v if k != "models" else {mk: {kk: vv for kk, vv in mv.items() if kk != "threshold_optimization"} for mk, mv in v.items()} for k, v in out.items()}, indent=2))
