"""evaluate_models.py - Honest evaluation of tuned models with threshold metrics & before-after comparisons."""

from __future__ import annotations

import json
import time
from datetime import datetime, timezone
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn.inspection import permutation_importance
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    balanced_accuracy_score,
    classification_report,
    confusion_matrix,
    f1_score,
    fbeta_score,
    precision_recall_curve,
    precision_score,
    recall_score,
    roc_auc_score,
    roc_curve,
)
from sklearn.model_selection import GroupKFold, learning_curve

from .dataset_metadata import compute_and_save_dataset_metadata
from .feature_extractor import FEATURE_COLUMNS, MULTICLASS_LABELS
from .paths import MODELS_DIR, PROCESSED_DIR, REPORTS_DIR, RESULTS_DIR, ensure_directories
from .train_models import MODEL_NAMES, MODEL_VERSION


def _downsample_curve(xs: np.ndarray, ys: np.ndarray, max_pts: int = 90) -> list[dict[str, float]]:
    if len(xs) <= max_pts:
        indices = np.arange(len(xs))
    else:
        indices = np.linspace(0, len(xs) - 1, max_pts, dtype=int)
    return [{"x": round(float(xs[i]), 4), "y": round(float(ys[i]), 4)} for i in indices]


def _extract_feature_importances(bin_model: Any, X_sample: np.ndarray, y_sample: np.ndarray) -> list[dict[str, Any]]:
    raw_imp = None
    if hasattr(bin_model, "named_steps") and "clf" in bin_model.named_steps:
        clf = bin_model.named_steps["clf"]
        if hasattr(clf, "feature_importances_"):
            raw_imp = clf.feature_importances_
        elif hasattr(clf, "coef_"):
            raw_imp = np.abs(clf.coef_[0])

    if raw_imp is None:
        perm = permutation_importance(
            bin_model,
            X_sample[: min(1500, len(X_sample))],
            y_sample[: min(1500, len(y_sample))],
            n_repeats=3,
            random_state=42,
            scoring="average_precision",
            n_jobs=1,
        )
        raw_imp = np.maximum(0.0, perm.importances_mean)

    imp_sum = float(np.sum(raw_imp)) or 1.0
    items = [
        {"feature": col, "importance": round(float(val / imp_sum), 4)}
        for col, val in zip(FEATURE_COLUMNS, raw_imp)
    ]
    items.sort(key=lambda d: d["importance"], reverse=True)
    return items


def evaluate_all_models() -> dict[str, Any]:
    """
    Evaluate saved Logistic Regression, KNN, and Random Forest models on unseen held-out test runs
    using strictly validation-tuned thresholds, computing full imbalanced-classification metrics
    plus before-vs-after baseline comparison.
    """
    ensure_directories()
    train_df = pd.read_csv(PROCESSED_DIR / "train.csv")
    test_df = pd.read_csv(PROCESSED_DIR / "test.csv")
    train_meta = json.loads((MODELS_DIR / "training_metadata.json").read_text(encoding="utf-8"))

    X_train = train_df[FEATURE_COLUMNS].to_numpy(dtype=np.float64)
    y_train = train_df["conflict_binary"].to_numpy(dtype=int)
    groups = train_df["run_id"].to_numpy()

    X_test = test_df[FEATURE_COLUMNS].to_numpy(dtype=np.float64)
    y_test = test_df["conflict_binary"].to_numpy(dtype=int)
    y_test_multi = test_df["conflict_multiclass"].to_numpy(dtype=int)

    baseline_path = RESULTS_DIR / "baseline_backup" / "evaluation_summary.json"
    baseline_eval = json.loads(baseline_path.read_text(encoding="utf-8")) if baseline_path.exists() else None

    eval_ts = datetime.now(timezone.utc).isoformat()
    summary: dict[str, Any] = {
        "evaluated": True,
        "model_version": train_meta.get("model_version", MODEL_VERSION),
        "evaluation_timestamp": eval_ts,
        "test_samples": int(len(test_df)),
        "test_runs": int(test_df["run_id"].nunique()),
        "best_model": train_meta.get("best_model", "random_forest"),
        "classification_threshold": train_meta.get("classification_threshold", 0.5),
        "intervention_threshold": train_meta.get("intervention_threshold", 0.5),
        "selection_criterion": train_meta.get("selection_criterion", ""),
        "feature_columns": FEATURE_COLUMNS,
        "models": {},
    }

    for name in MODEL_NAMES:
        bin_model = joblib.load(MODELS_DIR / f"{name}_binary.joblib")
        multi_model = joblib.load(MODELS_DIR / f"{name}_multiclass.joblib")
        t_meta = train_meta["models"].get(name, {})
        cls_thr = float(t_meta.get("classification_threshold", 0.5))
        int_thr = float(t_meta.get("intervention_threshold", cls_thr))

        t0 = time.perf_counter()
        y_prob = bin_model.predict_proba(X_test)[:, 1]
        y_pred = (y_prob >= cls_thr).astype(int)
        pred_total_ms = (time.perf_counter() - t0) * 1000.0
        pred_per_sample_ms = round(pred_total_ms / max(1, len(X_test)), 5)

        cm = confusion_matrix(y_test, y_pred, labels=[0, 1])
        tn, fp, fn, tp = (int(cm[0, 0]), int(cm[0, 1]), int(cm[1, 0]), int(cm[1, 1]))
        assert tn + fp + fn + tp == len(y_test), "Confusion matrix total mismatch with test set!"

        specificity = float(tn / max(1, tn + fp))
        acc = float(accuracy_score(y_test, y_pred))
        bal_acc = float(balanced_accuracy_score(y_test, y_pred))
        prec = float(precision_score(y_test, y_pred, zero_division=0))
        rec = float(recall_score(y_test, y_pred, zero_division=0))
        f1 = float(f1_score(y_test, y_pred, zero_division=0))
        f2 = float(fbeta_score(y_test, y_pred, beta=2.0, zero_division=0))

        roc_auc = float(roc_auc_score(y_test, y_prob)) if len(np.unique(y_test)) > 1 else 0.0
        pr_auc = float(average_precision_score(y_test, y_prob)) if len(np.unique(y_test)) > 1 else 0.0

        fpr, tpr, _ = roc_curve(y_test, y_prob)
        pr_p, pr_r, _ = precision_recall_curve(y_test, y_prob)

        bin_report_txt = classification_report(
            y_test, y_pred, labels=[0, 1], target_names=["No Conflict", "Conflict"], digits=4, zero_division=0
        )
        bin_report_dict = classification_report(
            y_test, y_pred, labels=[0, 1], target_names=["No Conflict", "Conflict"], output_dict=True, zero_division=0
        )

        # Metrics also checked at intervention threshold for transparency
        y_pred_int = (y_prob >= int_thr).astype(int)
        int_rec = round(float(recall_score(y_test, y_pred_int, zero_division=0)), 4)
        int_prec = round(float(precision_score(y_test, y_pred_int, zero_division=0)), 4)

        # Multiclass evaluation
        y_pred_m = multi_model.predict(X_test)
        present_labels = sorted(set(y_test_multi.tolist()) | set(y_pred_m.tolist()))
        present_names = [MULTICLASS_LABELS.get(c, str(c)) for c in present_labels]
        cm_multi = confusion_matrix(y_test_multi, y_pred_m, labels=present_labels)
        multi_report_txt = classification_report(
            y_test_multi, y_pred_m, labels=present_labels, target_names=present_names, digits=4, zero_division=0
        )
        multi_report_dict = classification_report(
            y_test_multi, y_pred_m, labels=present_labels, target_names=present_names, output_dict=True, zero_division=0
        )

        feature_importances = _extract_feature_importances(bin_model, X_test, y_test)

        # Learning curve cleanly computed with grouped folds (bounded for fast CPU KNN timing)
        if name == "knn" and len(X_train) > 20000:
            X_lc, y_lc, g_lc = X_train[:20000], y_train[:20000], groups[:20000]
        else:
            X_lc, y_lc, g_lc = X_train, y_train, groups
        cv = GroupKFold(n_splits=min(3, len(np.unique(g_lc))))
        sizes, tr_scores, va_scores = learning_curve(
            bin_model,
            X_lc,
            y_lc,
            groups=g_lc,
            cv=cv,
            train_sizes=np.linspace(0.25, 1.0, 5),
            scoring="average_precision",
            n_jobs=1,
        )

        base_m = (baseline_eval or {}).get("models", {}).get(name)

        summary["models"][name] = {
            "accuracy": round(acc, 4),
            "balanced_accuracy": round(bal_acc, 4),
            "precision": round(prec, 4),
            "recall": round(rec, 4),
            "f1_score": round(f1, 4),
            "f2_score": round(f2, 4),
            "specificity": round(specificity, 4),
            "tp": tp,
            "tn": tn,
            "fp": fp,
            "fn": fn,
            "confusion_matrix": cm.tolist(),
            "roc_auc": round(roc_auc, 4),
            "pr_auc": round(pr_auc, 4),
            "classification_threshold": cls_thr,
            "intervention_threshold": int_thr,
            "intervention_test_recall": int_rec,
            "intervention_test_precision": int_prec,
            "imbalance_strategy": t_meta.get("imbalance_strategy", "class_weight"),
            "strategy_cv_scores": t_meta.get("strategy_cv_scores", {}),
            "calibrated": t_meta.get("calibrated", False),
            "threshold_optimization": t_meta.get("threshold_optimization", {}),
            "roc_curve": _downsample_curve(fpr, tpr),
            "pr_curve": _downsample_curve(pr_r[::-1], pr_p[::-1]),
            "training_time_sec": t_meta.get("training_time_sec", 0.0),
            "prediction_time_total_ms": round(pred_total_ms, 2),
            "prediction_time_per_sample_ms": pred_per_sample_ms,
            "cv_f1_mean": t_meta.get("cv_score_mean", 0.0),
            "cv_f1_std": t_meta.get("cv_score_std", 0.0),
            "best_params": t_meta.get("best_params", {}),
            "feature_importances": feature_importances,
            "learning_curve": {
                "train_sizes": [int(s) for s in sizes],
                "train_mean": [round(float(v), 4) for v in tr_scores.mean(axis=1)],
                "val_mean": [round(float(v), 4) for v in va_scores.mean(axis=1)],
            },
            "baseline_reference": {
                "accuracy": base_m.get("accuracy"),
                "precision": base_m.get("precision"),
                "recall": base_m.get("recall"),
                "f1_score": base_m.get("f1_score"),
                "roc_auc": base_m.get("roc_auc"),
                "pr_auc": base_m.get("pr_auc"),
            } if base_m else None,
            "binary_report": bin_report_dict,
            "multiclass": {
                "labels": present_names,
                "confusion_matrix": cm_multi.tolist(),
                "accuracy": round(float(accuracy_score(y_test_multi, y_pred_m)), 4),
                "macro_f1": round(float(f1_score(y_test_multi, y_pred_m, average="macro", zero_division=0)), 4),
                "weighted_f1": round(float(f1_score(y_test_multi, y_pred_m, average="weighted", zero_division=0)), 4),
                "report": multi_report_dict,
            },
        }

        report_file = REPORTS_DIR / f"{name}_classification_report.txt"
        report_file.write_text(
            f"=== {name.upper()} BINARY REPORT (Threshold={cls_thr:.3f}) ===\n{bin_report_txt}\n\n"
            f"=== {name.upper()} MULTICLASS REPORT ===\n{multi_report_txt}\n",
            encoding="utf-8",
        )

    (RESULTS_DIR / "evaluation_summary.json").write_text(
        json.dumps(summary, indent=2), encoding="utf-8"
    )
    compute_and_save_dataset_metadata(evaluation_timestamp=eval_ts, model_version=summary["model_version"])
    return summary


if __name__ == "__main__":
    res = evaluate_all_models()
    for m, stats in res["models"].items():
        print(
            f"{m:20s} Acc={stats['accuracy']:.4f} BalAcc={stats['balanced_accuracy']:.4f} "
            f"Prec={stats['precision']:.4f} Rec={stats['recall']:.4f} "
            f"F1={stats['f1_score']:.4f} F2={stats['f2_score']:.4f} AUC={stats['roc_auc']:.4f} PR={stats['pr_auc']:.4f}"
        )
