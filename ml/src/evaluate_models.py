"""evaluate_models.py - Comprehensive genuine binary & multiclass evaluation on unseen test scenarios."""

from __future__ import annotations

import json
import time
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn.inspection import permutation_importance
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    classification_report,
    confusion_matrix,
    f1_score,
    precision_recall_curve,
    precision_score,
    recall_score,
    roc_auc_score,
    roc_curve,
)
from sklearn.model_selection import GroupKFold, learning_curve

from .feature_extractor import FEATURE_COLUMNS, MULTICLASS_LABELS
from .paths import MODELS_DIR, PROCESSED_DIR, REPORTS_DIR, RESULTS_DIR, ensure_directories
from .train_models import MODEL_NAMES


def _downsample_curve(xs: np.ndarray, ys: np.ndarray, max_pts: int = 90) -> list[dict[str, float]]:
    if len(xs) <= max_pts:
        indices = np.arange(len(xs))
    else:
        indices = np.linspace(0, len(xs) - 1, max_pts, dtype=int)
    return [{"x": round(float(xs[i]), 4), "y": round(float(ys[i]), 4)} for i in indices]


def evaluate_all_models() -> dict[str, Any]:
    """Evaluate saved Logistic Regression, KNN, and Random Forest models on held-out test runs."""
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

    summary: dict[str, Any] = {
        "evaluated": True,
        "test_samples": int(len(test_df)),
        "test_runs": int(test_df["run_id"].nunique()),
        "best_model": train_meta.get("best_model", "random_forest"),
        "selection_criterion": train_meta.get("selection_criterion", ""),
        "feature_columns": FEATURE_COLUMNS,
        "models": {},
    }

    for name in MODEL_NAMES:
        bin_model = joblib.load(MODELS_DIR / f"{name}_binary.joblib")
        multi_model = joblib.load(MODELS_DIR / f"{name}_multiclass.joblib")

        # Measure real batch & per-1k inference latency
        t0 = time.perf_counter()
        y_pred = bin_model.predict(X_test)
        y_prob = bin_model.predict_proba(X_test)[:, 1]
        pred_total_ms = (time.perf_counter() - t0) * 1000.0
        pred_per_sample_ms = round(pred_total_ms / max(1, len(X_test)), 5)

        cm = confusion_matrix(y_test, y_pred, labels=[0, 1])
        tn, fp, fn, tp = (int(cm[0, 0]), int(cm[0, 1]), int(cm[1, 0]), int(cm[1, 1]))
        specificity = float(tn / max(1, tn + fp))

        acc = float(accuracy_score(y_test, y_pred))
        prec = float(precision_score(y_test, y_pred, zero_division=0))
        rec = float(recall_score(y_test, y_pred, zero_division=0))
        f1 = float(f1_score(y_test, y_pred, zero_division=0))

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

        # Feature importance
        clf = bin_model.named_steps["clf"]
        if hasattr(clf, "feature_importances_"):
            raw_imp = clf.feature_importances_
        elif hasattr(clf, "coef_"):
            raw_imp = np.abs(clf.coef_[0])
        else:
            perm = permutation_importance(
                bin_model, X_test[: min(1500, len(X_test))], y_test[: min(1500, len(y_test))],
                n_repeats=3, random_state=42, scoring="f1", n_jobs=1,
            )
            raw_imp = np.maximum(0.0, perm.importances_mean)

        imp_sum = float(np.sum(raw_imp)) or 1.0
        feature_importances = [
            {"feature": col, "importance": round(float(val / imp_sum), 4)}
            for col, val in zip(FEATURE_COLUMNS, raw_imp)
        ]
        feature_importances.sort(key=lambda d: d["importance"], reverse=True)

        # Learning curve across grouped folds (sampled sub-sizes cleanly for speed)
        cv = GroupKFold(n_splits=min(3, len(np.unique(groups))))
        sizes, tr_scores, va_scores = learning_curve(
            bin_model,
            X_train,
            y_train,
            groups=groups,
            cv=cv,
            train_sizes=np.linspace(0.2, 1.0, 5),
            scoring="f1",
            n_jobs=1,
        )

        t_meta = train_meta["models"].get(name, {})
        summary["models"][name] = {
            "accuracy": round(acc, 4),
            "precision": round(prec, 4),
            "recall": round(rec, 4),
            "f1_score": round(f1, 4),
            "specificity": round(specificity, 4),
            "tp": tp,
            "tn": tn,
            "fp": fp,
            "fn": fn,
            "confusion_matrix": cm.tolist(),
            "roc_auc": round(roc_auc, 4),
            "pr_auc": round(pr_auc, 4),
            "roc_curve": _downsample_curve(fpr, tpr),
            "pr_curve": _downsample_curve(pr_r[::-1], pr_p[::-1]),
            "training_time_sec": t_meta.get("training_time_sec", 0.0),
            "prediction_time_total_ms": round(pred_total_ms, 2),
            "prediction_time_per_sample_ms": pred_per_sample_ms,
            "cv_f1_mean": t_meta.get("cv_f1_mean", 0.0),
            "cv_f1_std": t_meta.get("cv_f1_std", 0.0),
            "best_params": t_meta.get("best_params", {}),
            "feature_importances": feature_importances,
            "learning_curve": {
                "train_sizes": [int(s) for s in sizes],
                "train_mean": [round(float(v), 4) for v in tr_scores.mean(axis=1)],
                "val_mean": [round(float(v), 4) for v in va_scores.mean(axis=1)],
            },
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
            f"=== {name.upper()} BINARY REPORT ===\n{bin_report_txt}\n\n"
            f"=== {name.upper()} MULTICLASS REPORT ===\n{multi_report_txt}\n",
            encoding="utf-8",
        )

    (RESULTS_DIR / "evaluation_summary.json").write_text(
        json.dumps(summary, indent=2), encoding="utf-8"
    )
    return summary


if __name__ == "__main__":
    res = evaluate_all_models()
    for m, stats in res["models"].items():
        print(
            f"{m:20s} Acc={stats['accuracy']:.4f} Prec={stats['precision']:.4f} "
            f"Rec={stats['recall']:.4f} F1={stats['f1_score']:.4f} AUC={stats['roc_auc']:.4f}"
        )
