"""moroop_evaluator.py - Cross-domain & Native Telemetry Evaluation on KTH MoRoOp Robot Operations Dataset."""

from __future__ import annotations

import json
import time
from typing import Any

import joblib
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import seaborn as sns
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    balanced_accuracy_score,
    classification_report,
    confusion_matrix,
    f1_score,
    fbeta_score,
    precision_score,
    recall_score,
    roc_auc_score,
    roc_curve,
)
from sklearn.model_selection import GridSearchCV, GroupKFold, GroupShuffleSplit, cross_val_score
from sklearn.neighbors import KNeighborsClassifier
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from .feature_extractor import FEATURE_COLUMNS, MULTICLASS_LABELS, extract_pair_features, label_future_conflict
from .moroop_loader import (
    MOROOP_ATTRIBUTION,
    MOROOP_SOURCE_URL,
    MOROOP_VERSION,
    TELEMETRY_FEATURE_COLUMNS,
    build_moroop_manifest,
    build_moroop_telemetry_job_dataset,
    list_moroop_shifts,
    setup_moroop_simulation,
)
from .paths import (
    CM_DIR,
    MODELS_DIR,
    MOROOP_DIR,
    PERF_DIR,
    REPORTS_DIR,
    RESULTS_DIR,
    ROC_DIR,
    ensure_backend_on_path,
    ensure_directories,
)
from .train_models import MODEL_NAMES


def _downsample_curve(xs: np.ndarray, ys: np.ndarray, max_pts: int = 90) -> list[dict[str, float]]:
    if len(xs) <= max_pts:
        indices = np.arange(len(xs))
    else:
        indices = np.linspace(0, len(xs) - 1, max_pts, dtype=int)
    return [{"x": round(float(xs[i]), 4), "y": round(float(ys[i]), 4)} for i in indices]


def _save_fig_pair(fig: plt.Figure, out_dir: Any, stem: str) -> None:
    fig.savefig(out_dir / f"{stem}.png", dpi=300, bbox_inches="tight")
    fig.savefig(out_dir / f"{stem}.pdf", bbox_inches="tight")
    plt.close(fig)


def _evaluate_binary_suite(
    y_true: np.ndarray,
    y_pred: np.ndarray,
    y_prob: np.ndarray,
    pred_ms_per_sample: float,
    threshold: float = 0.5,
) -> dict[str, Any]:
    cm = confusion_matrix(y_true, y_pred, labels=[0, 1])
    tn, fp, fn, tp = (int(cm[0, 0]), int(cm[0, 1]), int(cm[1, 0]), int(cm[1, 1]))
    acc = float(accuracy_score(y_true, y_pred))
    bal_acc = float(balanced_accuracy_score(y_true, y_pred))
    prec = float(precision_score(y_true, y_pred, zero_division=0))
    rec = float(recall_score(y_true, y_pred, zero_division=0))
    f1 = float(f1_score(y_true, y_pred, zero_division=0))
    f2 = float(fbeta_score(y_true, y_pred, beta=2.0, zero_division=0))
    spec = float(tn / max(1, tn + fp))
    has_both = len(np.unique(y_true)) > 1
    roc_auc = float(roc_auc_score(y_true, y_prob)) if has_both else 0.0
    pr_auc = float(average_precision_score(y_true, y_prob)) if has_both else 0.0
    fpr, tpr, _ = roc_curve(y_true, y_prob) if has_both else (np.array([0.0, 1.0]), np.array([0.0, 1.0]), None)
    return {
        "accuracy": round(acc, 4),
        "balanced_accuracy": round(bal_acc, 4),
        "precision": round(prec, 4),
        "recall": round(rec, 4),
        "f1_score": round(f1, 4),
        "f2_score": round(f2, 4),
        "specificity": round(spec, 4),
        "classification_threshold": round(float(threshold), 3),
        "tp": tp,
        "tn": tn,
        "fp": fp,
        "fn": fn,
        "confusion_matrix": cm.tolist(),
        "roc_auc": round(roc_auc, 4),
        "pr_auc": round(pr_auc, 4),
        "roc_curve": _downsample_curve(fpr, tpr),
        "prediction_time_per_sample_ms": round(pred_ms_per_sample, 5),
    }


def _evaluate_native_sla_models(sla_df: pd.DataFrame) -> dict[str, Any]:
    """
    Train & evaluate Logistic Regression, KNN, and Random Forest strictly on MoRoOp's real
    job-release telemetry (`moroop_job_sla_features.csv`) using shift-grouped splitting (zero leakage).
    """
    gss = GroupShuffleSplit(n_splits=1, test_size=0.33, random_state=42)
    train_idx, test_idx = next(gss.split(sla_df, sla_df["late_flag"], groups=sla_df["shift"]))
    train_df = sla_df.iloc[train_idx].reset_index(drop=True)
    test_df = sla_df.iloc[test_idx].reset_index(drop=True)

    train_shifts = sorted(train_df["shift"].unique().tolist())
    test_shifts = sorted(test_df["shift"].unique().tolist())
    assert len(set(train_shifts) & set(test_shifts)) == 0, "Shift leakage between MoRoOp train and test!"

    X_train = train_df[TELEMETRY_FEATURE_COLUMNS].to_numpy(dtype=np.float64)
    y_train = train_df["late_flag"].to_numpy(dtype=int)
    groups_train = train_df["shift"].to_numpy()

    X_test = test_df[TELEMETRY_FEATURE_COLUMNS].to_numpy(dtype=np.float64)
    y_test = test_df["late_flag"].to_numpy(dtype=int)

    n_splits = min(3, max(2, len(train_shifts)))
    cv = GroupKFold(n_splits=n_splits)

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
                ("clf", RandomForestClassifier(class_weight="balanced_subsample", random_state=42, n_jobs=1)),
            ]),
            {"clf__n_estimators": [80, 140], "clf__max_depth": [6, 10]},
        ),
    }

    sla_models: dict[str, Any] = {}
    best_model_name = "random_forest"
    best_score = -1.0

    for name, (pipe, grid_params) in specs.items():
        t0 = time.perf_counter()
        search = GridSearchCV(pipe, grid_params, cv=cv, scoring="f1", n_jobs=1)
        search.fit(X_train, y_train, groups=groups_train)
        best_pipe = search.best_estimator_
        train_sec = round(time.perf_counter() - t0, 3)

        cv_scores = cross_val_score(best_pipe, X_train, y_train, groups=groups_train, cv=cv, scoring="f1", n_jobs=1)

        joblib.dump(best_pipe, MODELS_DIR / f"moroop_{name}_sla.joblib")

        t1 = time.perf_counter()
        y_pred = best_pipe.predict(X_test)
        y_prob = best_pipe.predict_proba(X_test)[:, 1]
        pred_ms = ((time.perf_counter() - t1) * 1000.0) / max(1, len(X_test))

        metrics = _evaluate_binary_suite(y_test, y_pred, y_prob, pred_ms)
        metrics["cv_f1_mean"] = round(float(np.mean(cv_scores)), 4)
        metrics["cv_f1_std"] = round(float(np.std(cv_scores)), 4)
        metrics["training_time_sec"] = train_sec
        metrics["best_params"] = search.best_params_

        if name == "random_forest":
            rf = best_pipe.named_steps["clf"]
            fi = sorted(
                [{"feature": col, "importance": round(float(val), 4)} for col, val in zip(TELEMETRY_FEATURE_COLUMNS, rf.feature_importances_)],
                key=lambda d: d["importance"],
                reverse=True,
            )
            metrics["feature_importances"] = fi
        elif name == "logistic_regression":
            lr = best_pipe.named_steps["clf"]
            coefs = np.abs(lr.coef_[0])
            coefs = coefs / max(1e-9, float(np.sum(coefs)))
            metrics["feature_importances"] = sorted(
                [{"feature": col, "importance": round(float(val), 4)} for col, val in zip(TELEMETRY_FEATURE_COLUMNS, coefs)],
                key=lambda d: d["importance"],
                reverse=True,
            )

        sla_models[name] = metrics

        rep = classification_report(y_test, y_pred, labels=[0, 1], target_names=["On-Time Job", "Late SLA Job"], digits=4, zero_division=0)
        (REPORTS_DIR / f"{name}_moroop_sla_report.txt").write_text(rep, encoding="utf-8")

        composite = metrics["roc_auc"] + metrics["f1_score"]
        if composite > best_score:
            best_score = composite
            best_model_name = name

    return {
        "task": "Kit-Supply Job SLA Delay Prediction from Real Robot Telemetry at Release",
        "train_samples": int(len(train_df)),
        "test_samples": int(len(test_df)),
        "train_shifts": train_shifts,
        "test_shifts": test_shifts,
        "test_late_rate_pct": round(float(y_test.mean() * 100.0), 2),
        "best_model": best_model_name,
        "models": sla_models,
    }


def _plot_moroop_figures(
    cross_models: dict[str, Any],
    sla_eval: dict[str, Any],
    runs_df: pd.DataFrame,
    shift_summaries: list[dict[str, Any]],
    internal_eval: dict[str, Any],
    movingai_eval: dict[str, Any],
) -> None:
    plt.rcParams.update({
        "font.size": 10,
        "axes.titlesize": 11,
        "axes.labelsize": 10,
        "axes.edgecolor": "#CBD5E1",
        "axes.linewidth": 0.8,
    })

    # 25. Combined ROC Curves on MoRoOp (Cross-Domain Conflict vs Native Job SLA)
    fig, axes = plt.subplots(1, 2, figsize=(11.5, 4.5))
    colors = {"logistic_regression": "#4F46E5", "knn": "#0EA5E9", "random_forest": "#059669"}
    labels = {"logistic_regression": "LogReg", "knn": "KNN", "random_forest": "Random Forest"}

    for m in MODEL_NAMES:
        if m in cross_models:
            pts = cross_models[m]["roc_curve"]
            axes[0].plot([p["x"] for p in pts], [p["y"] for p in pts], lw=2, color=colors[m], label=f"{labels[m]} (AUC={cross_models[m]['roc_auc']:.3f})")
        if m in sla_eval.get("models", {}):
            sm = sla_eval["models"][m]
            pts = sm["roc_curve"]
            axes[1].plot([p["x"] for p in pts], [p["y"] for p in pts], lw=2, color=colors[m], label=f"{labels[m]} (AUC={sm['roc_auc']:.3f})")

    for ax, title in [(axes[0], "MoRoOp Cross-Domain 5-Tick Conflict ROC"), (axes[1], "MoRoOp Real Telemetry Job SLA Delay ROC")]:
        ax.plot([0, 1], [0, 1], "--", color="#94A3B8", lw=1)
        ax.set_title(title, fontweight="bold")
        ax.set_xlabel("False Positive Rate")
        ax.set_ylabel("True Positive Rate")
        ax.grid(alpha=0.25)
        ax.legend(loc="lower right", fontsize=8.5)
    fig.tight_layout()
    _save_fig_pair(fig, ROC_DIR, "25_moroop_roc_curves")

    # 26. Random Forest Viridis Confusion Matrices (MoRoOp Cross-Domain & SLA)
    fig, axes = plt.subplots(1, 2, figsize=(10.2, 4.2))
    rf_cross = cross_models.get("random_forest", {})
    rf_sla = sla_eval.get("models", {}).get("random_forest", {})
    if rf_cross:
        sns.heatmap(
            np.array(rf_cross["confusion_matrix"]),
            annot=True,
            fmt="d",
            cmap="viridis",
            xticklabels=["No Conflict", "Conflict"],
            yticklabels=["No Conflict", "Conflict"],
            ax=axes[0],
        )
        axes[0].set_title(f"RF Confusion Matrix — MoRoOp Conflicts (AUC={rf_cross['roc_auc']:.3f})", fontweight="bold")
    if rf_sla:
        sns.heatmap(
            np.array(rf_sla["confusion_matrix"]),
            annot=True,
            fmt="d",
            cmap="viridis",
            xticklabels=["On-Time", "Late SLA"],
            yticklabels=["On-Time", "Late SLA"],
            ax=axes[1],
        )
        axes[1].set_title(f"RF Confusion Matrix — MoRoOp Job SLA (AUC={rf_sla['roc_auc']:.3f})", fontweight="bold")
    for ax in axes:
        ax.set_xlabel("Predicted")
        ax.set_ylabel("Actual")
    fig.tight_layout()
    _save_fig_pair(fig, CM_DIR, "26_moroop_cm_rf")

    # 27. Multi-Dataset Model Benchmark Comparison (Synthetic vs Moving AI vs MoRoOp)
    fig, ax = plt.subplots(figsize=(9.5, 4.6))
    x = np.arange(len(MODEL_NAMES))
    width = 0.2
    int_m = internal_eval.get("models", {})
    ext_m = movingai_eval.get("external_models", {})
    sla_m = sla_eval.get("models", {})

    s_vals = [int_m.get(m, {}).get("roc_auc", 0.0) for m in MODEL_NAMES]
    mv_vals = [ext_m.get(m, {}).get("roc_auc", 0.0) for m in MODEL_NAMES]
    mr_c_vals = [cross_models.get(m, {}).get("roc_auc", 0.0) for m in MODEL_NAMES]
    mr_s_vals = [sla_m.get(m, {}).get("roc_auc", 0.0) for m in MODEL_NAMES]

    ax.bar(x - 1.5 * width, s_vals, width, label="Synthetic (Internal Test)", color="#4F46E5")
    ax.bar(x - 0.5 * width, mv_vals, width, label="Moving AI MAPF (External)", color="#0EA5E9")
    ax.bar(x + 0.5 * width, mr_c_vals, width, label="MoRoOp Order Stream (Cross-Domain)", color="#059669")
    ax.bar(x + 1.5 * width, mr_s_vals, width, label="MoRoOp Real Telemetry (Job SLA)", color="#F59E0B")
    ax.set_xticks(x)
    ax.set_xticklabels([labels[m] for m in MODEL_NAMES])
    ax.set_ylim(0, 1.12)
    ax.set_ylabel("ROC-AUC Score")
    ax.set_title("Cross-Dataset Generalization: Synthetic vs Moving AI vs MoRoOp", fontweight="bold")
    ax.grid(axis="y", alpha=0.25)
    ax.legend(loc="lower right", fontsize=8.5, ncol=2)
    fig.tight_layout()
    _save_fig_pair(fig, PERF_DIR, "27_dataset_benchmark_comparison")

    # 28. MoRoOp Fleet Scalability (5..30 Robots) & Real Shift SLA Outcomes
    fig, axes = plt.subplots(1, 2, figsize=(11.5, 4.4))
    if not runs_df.empty:
        by_fleet = runs_df.groupby("num_robots", as_index=False).agg(
            avg_throughput=("throughput", "mean"),
            avg_exec_ms=("execution_time_ms", "mean"),
            avg_prevented=("collisions_prevented", "mean"),
        )
        axes[0].plot(by_fleet["num_robots"], by_fleet["avg_throughput"], marker="o", lw=2, color="#059669", label="Throughput")
        ax2 = axes[0].twinx()
        ax2.plot(by_fleet["num_robots"], by_fleet["avg_exec_ms"], marker="s", lw=2, color="#4F46E5", label="Exec Time (ms)")
        axes[0].set_xlabel("Fleet Size (Robots)")
        axes[0].set_ylabel("Avg Throughput", color="#059669")
        ax2.set_ylabel("Avg Exec Time (ms)", color="#4F46E5")
        axes[0].set_title("MoRoOp Multi-Robot Replay Scaling (5–30 Robots)", fontweight="bold")
        axes[0].grid(alpha=0.25)

    if shift_summaries:
        sh_names = [s["shift"].replace("2026_07_", "") for s in shift_summaries]
        sla_rates = [s["sla_ontime_pct"] for s in shift_summaries]
        idle_rates = [s["idle_pct"] for s in shift_summaries]
        xs = np.arange(len(sh_names))
        axes[1].bar(xs - 0.18, sla_rates, 0.36, color="#059669", label="On-Time SLA %")
        axes[1].bar(xs + 0.18, idle_rates, 0.36, color="#F59E0B", label="Idle Wait %")
        axes[1].set_xticks(xs)
        axes[1].set_xticklabels(sh_names, rotation=30, ha="right", fontsize=8)
        axes[1].set_ylabel("Percentage (%)")
        axes[1].set_title("Real MoRoOp Production Shift Outcomes (9 Shifts)", fontweight="bold")
        axes[1].grid(axis="y", alpha=0.25)
        axes[1].legend(fontsize=8.5)
    fig.tight_layout()
    _save_fig_pair(fig, PERF_DIR, "28_moroop_shift_kpis_and_scaling")


def run_moroop_benchmark_evaluation(
    fleet_sizes: list[int] | None = None,
    max_ticks: int = 75,
) -> dict[str, Any]:
    """
    Execute full MoRoOp ML research evaluation across all metrics:
      1) Manifest & 9-shift operational telemetry summary (137,427 rows, 1,382 jobs, 4,815 ops).
      2) Cross-domain multi-robot replay of all 9 real MoRoOp shift order streams across fleet sizes.
      3) Pre-trained LogReg / KNN / Random Forest evaluation on MoRoOp fleet conflict interactions.
      4) Native telemetry ML training & evaluation (shift-grouped) for Kit-Supply Job SLA delays.
      5) Research-grade 300 DPI PNG + Vector PDF export + comprehensive moroop_evaluation_summary.json.
    """
    ensure_backend_on_path()
    ensure_directories()
    from app.core.simulator import Simulator

    manifest = build_moroop_manifest()
    shifts = list_moroop_shifts()
    if not shifts:
        raise FileNotFoundError(f"No extracted MoRoOp shifts found in {MOROOP_DIR}")

    sizes = fleet_sizes or [5, 10, 20, 30]
    obs_rows: list[dict[str, Any]] = []
    runs_summary: list[dict[str, Any]] = []

    for sh_idx, shift_name in enumerate(shifts):
        # Alternate warehouse and congested floor layouts across shifts for realistic density variety
        preset = "congested" if sh_idx % 2 == 1 else "warehouse"
        for n_rob in sizes:
            sim = Simulator()
            info = setup_moroop_simulation(
                sim=sim,
                shift_name=shift_name,
                num_robots=n_rob,
                map_preset=preset,
                planner="astar",
                coordination="swarm",
                seed=100 + sh_idx * 10 + n_rob,
                battery_enabled=True,
            )
            run_id = f"moroop_{shift_name}_{preset}_n{n_rob}"
            t0 = time.perf_counter()
            for _ in range(max_ticks):
                sim._tick_once()
                robots = sim.robots
                rn = len(robots)
                for i in range(rn):
                    ra = robots[i]
                    for j in range(i + 1, rn):
                        rb = robots[j]
                        dist = abs(ra.row - rb.row) + abs(ra.col - rb.col)
                        if dist > 6 and (sim.tick + i + j) % 12 != 0:
                            continue
                        feats = extract_pair_features(
                            robot_a=ra,
                            robot_b=rb,
                            robots=robots,
                            grid=sim.grid,
                            tick=sim.tick,
                            map_preset=preset,
                            planner="astar",
                        )
                        y_bin, y_multi = label_future_conflict(ra, rb, horizon=5)
                        obs_rows.append({
                            "run_id": run_id,
                            "shift": shift_name,
                            "map_preset": preset,
                            "coordination_mode": "swarm",
                            **feats,
                            "conflict_binary": y_bin,
                            "conflict_multiclass": y_multi,
                        })

            exec_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            snap = sim.get_state()["metrics"]
            completed = snap["tasks_completed"]
            queued = max(1, info["queued_tasks"])
            avg_wait = round(
                sum(r.total_wait for r in sim.robots) / max(1, len(sim.robots)),
                2,
            )
            total_energy_wh = round(sum(r.energy_consumed_wh for r in sim.robots), 2)

            runs_summary.append({
                "shift": shift_name,
                "map_preset": preset,
                "num_robots": info["loaded_robots"],
                "queued_tasks": info["queued_tasks"],
                "ticks_executed": sim.tick,
                "execution_time_ms": exec_ms,
                "collision_count": snap["collision_count"],
                "collisions_prevented": snap["collisions_prevented"],
                "collision_rate_per_100_ticks": round((snap["collision_count"] / max(1, sim.tick)) * 100.0, 3),
                "tasks_completed": completed,
                "task_completion_rate_pct": round((completed / queued) * 100.0, 2),
                "throughput": snap["throughput"],
                "avg_waiting_time_ticks": avg_wait,
                "deadlocks_detected": snap["deadlocks_detected"],
                "energy_consumed_wh": total_energy_wh,
            })

    obs_df = pd.DataFrame(obs_rows)
    obs_df.to_csv(MOROOP_DIR / "moroop_external_observations.csv", index=False)

    runs_df = pd.DataFrame(runs_summary)
    runs_df.to_csv(MOROOP_DIR / "moroop_simulation_runs.csv", index=False)

    # Track A: Evaluate pre-trained WareSwarm conflict models on MoRoOp fleet interactions (0 retraining!)
    tmeta_path = MODELS_DIR / "training_metadata.json"
    train_meta = json.loads(tmeta_path.read_text(encoding="utf-8")) if tmeta_path.exists() else {}
    baseline_mro_path = RESULTS_DIR / "baseline_backup" / "moroop_evaluation_summary.json"
    baseline_mro = json.loads(baseline_mro_path.read_text(encoding="utf-8")) if baseline_mro_path.exists() else {}

    X_obs = obs_df[FEATURE_COLUMNS].to_numpy(dtype=np.float64)
    y_obs = obs_df["conflict_binary"].to_numpy(dtype=int)
    y_obs_multi = obs_df["conflict_multiclass"].to_numpy(dtype=int)

    cross_models: dict[str, Any] = {}
    for name in MODEL_NAMES:
        bin_path = MODELS_DIR / f"{name}_binary.joblib"
        multi_path = MODELS_DIR / f"{name}_multiclass.joblib"
        if not bin_path.exists():
            continue
        bin_model = joblib.load(bin_path)
        cls_thr = float(train_meta.get("models", {}).get(name, {}).get("classification_threshold", 0.5))
        t0 = time.perf_counter()
        y_prob = bin_model.predict_proba(X_obs)[:, 1]
        y_pred = (y_prob >= cls_thr).astype(int)
        pred_ms = ((time.perf_counter() - t0) * 1000.0) / max(1, len(X_obs))

        m_res = _evaluate_binary_suite(y_obs, y_pred, y_prob, pred_ms, threshold=cls_thr)
        base_cm = baseline_mro.get("cross_domain_models", {}).get(name)
        if base_cm:
            m_res["baseline_reference"] = {
                "accuracy": base_cm.get("accuracy"),
                "recall": base_cm.get("recall"),
                "f1_score": base_cm.get("f1_score"),
                "roc_auc": base_cm.get("roc_auc"),
            }
        if multi_path.exists():
            m_model = joblib.load(multi_path)
            y_pm = m_model.predict(X_obs)
            present_labels = sorted(set(y_obs_multi.tolist()) | set(y_pm.tolist()))
            m_res["multiclass"] = {
                "accuracy": round(float(accuracy_score(y_obs_multi, y_pm)), 4),
                "macro_f1": round(float(f1_score(y_obs_multi, y_pm, average="macro", zero_division=0)), 4),
                "weighted_f1": round(float(f1_score(y_obs_multi, y_pm, average="weighted", zero_division=0)), 4),
                "labels": [MULTICLASS_LABELS.get(c, str(c)) for c in present_labels],
            }
        cross_models[name] = m_res

        rep_txt = classification_report(y_obs, y_pred, labels=[0, 1], target_names=["No Conflict", "Conflict"], digits=4, zero_division=0)
        (REPORTS_DIR / f"{name}_moroop_cross_domain_report.txt").write_text(rep_txt, encoding="utf-8")

    # Track B: Native MoRoOp Job SLA Delay ML from real telemetry across 9 shifts
    sla_df, sla_data_sum = build_moroop_telemetry_job_dataset()
    sla_eval = _evaluate_native_sla_models(sla_df)

    # Aggregate simulation KPIs by fleet size
    by_fleet = (
        runs_df.groupby("num_robots", as_index=False)
        .agg(
            runs=("shift", "count"),
            avg_execution_time_ms=("execution_time_ms", "mean"),
            avg_collision_rate=("collision_rate_per_100_ticks", "mean"),
            avg_collisions_prevented=("collisions_prevented", "mean"),
            avg_completion_rate_pct=("task_completion_rate_pct", "mean"),
            avg_throughput=("throughput", "mean"),
            avg_waiting_time_ticks=("avg_waiting_time_ticks", "mean"),
        )
        .round(2)
        .to_dict(orient="records")
    )

    internal_eval_path = RESULTS_DIR / "evaluation_summary.json"
    internal_eval = json.loads(internal_eval_path.read_text(encoding="utf-8")) if internal_eval_path.exists() else {}
    mv_eval_path = RESULTS_DIR / "external_evaluation_summary.json"
    movingai_eval = json.loads(mv_eval_path.read_text(encoding="utf-8")) if mv_eval_path.exists() else {}

    _plot_moroop_figures(
        cross_models=cross_models,
        sla_eval=sla_eval,
        runs_df=runs_df,
        shift_summaries=manifest.get("shift_summaries", []),
        internal_eval=internal_eval,
        movingai_eval=movingai_eval,
    )

    best_cross = max(cross_models.items(), key=lambda kv: kv[1]["roc_auc"] + kv[1]["f1_score"])[0] if cross_models else None

    result = {
        "evaluated": True,
        "dataset_name": "MoRoOp Robot Operations",
        "version": MOROOP_VERSION,
        "dataset_source": MOROOP_SOURCE_URL,
        "attribution": MOROOP_ATTRIBUTION,
        "manifest": manifest,
        "cross_domain_samples": int(len(obs_df)),
        "cross_domain_conflicts": int(y_obs.sum()),
        "cross_domain_conflict_rate_pct": round(float(y_obs.mean() * 100.0), 2) if len(y_obs) else 0.0,
        "cross_domain_best_model": best_cross,
        "cross_domain_models": cross_models,
        "sla_dataset_summary": sla_data_sum,
        "sla_evaluation": sla_eval,
        "simulation_runs_count": int(len(runs_summary)),
        "fleet_sizes_tested": sizes,
        "simulation_by_fleet": by_fleet,
        "simulation_runs": runs_summary,
    }
    (RESULTS_DIR / "moroop_evaluation_summary.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    try:
        from .dataset_metadata import compute_and_save_dataset_metadata
        from .export_frontend_snapshot import export_frontend_snapshot

        compute_and_save_dataset_metadata()
        export_frontend_snapshot()
    except Exception:
        pass
    return result
