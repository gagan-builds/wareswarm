"""plot_research_graphs.py - Phase 8 IEEE 300-DPI PNG + Vector PDF Graph Suite (All 20 Figures)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import seaborn as sns

from .paths import (
    CM_DIR,
    PERF_DIR,
    PROCESSED_DIR,
    RESULTS_DIR,
    ROC_DIR,
    SYNTHETIC_DIR,
    ensure_directories,
)

plt.rcParams.update({
    "font.size": 10,
    "axes.titlesize": 11,
    "axes.labelsize": 10,
    "xtick.labelsize": 9,
    "ytick.labelsize": 9,
    "legend.fontsize": 9,
    "figure.dpi": 150,
    "savefig.dpi": 300,
    "axes.spines.top": False,
    "axes.spines.right": False,
})

LABELS = {
    "logistic_regression": "Logistic Regression",
    "knn": "K-Nearest Neighbors (KNN)",
    "random_forest": "Random Forest",
}
COLORS = {
    "logistic_regression": "#4F46E5",
    "knn": "#0EA5E9",
    "random_forest": "#059669",
    "baseline_no_ml": "#64748B",
}


def _save_fig(fig: plt.Figure, out_dir: Path, stem: str) -> list[str]:
    png_path = out_dir / f"{stem}.png"
    pdf_path = out_dir / f"{stem}.pdf"
    fig.savefig(png_path, dpi=300, bbox_inches="tight")
    fig.savefig(pdf_path, bbox_inches="tight")
    plt.close(fig)
    return [str(png_path), str(pdf_path)]


def generate_all_20_graphs() -> list[str]:
    """Generate all 20 IEEE-quality 300 DPI PNG and vector PDF graphs from actual saved results."""
    ensure_directories()
    eval_data = json.loads((RESULTS_DIR / "evaluation_summary.json").read_text(encoding="utf-8"))
    corr_data = json.loads((PROCESSED_DIR / "correlation_matrix.json").read_text(encoding="utf-8"))
    ablation = json.loads((RESULTS_DIR / "ablation_experiments.json").read_text(encoding="utf-8"))
    raw_df = pd.read_csv(SYNTHETIC_DIR / "wareswarm_interactions.csv")

    generated: list[str] = []
    models = eval_data["models"]
    m_keys = ["logistic_regression", "knn", "random_forest"]

    # 1, 2, 3: Individual Viridis Confusion Matrices
    for idx, mk in enumerate(m_keys, start=1):
        cm = np.array(models[mk]["confusion_matrix"])
        fig, ax = plt.subplots(figsize=(5.2, 4.4))
        sns.heatmap(
            cm, annot=True, fmt="d", cmap="viridis",
            xticklabels=["No Conflict (0)", "Conflict (1)"],
            yticklabels=["No Conflict (0)", "Conflict (1)"],
            cbar=True, ax=ax,
        )
        ax.set_title(f"Confusion Matrix — {LABELS[mk]}")
        ax.set_xlabel("Predicted Label")
        ax.set_ylabel("True Label")
        generated.extend(_save_fig(fig, CM_DIR, f"{idx:02d}_cm_{mk}"))

    # 4: Combined ROC Curve Comparison
    fig, ax = plt.subplots(figsize=(6.2, 4.8))
    for mk in m_keys:
        pts = models[mk]["roc_curve"]
        ax.plot([p["x"] for p in pts], [p["y"] for p in pts],
                label=f"{LABELS[mk]} (AUC = {models[mk]['roc_auc']:.4f})",
                color=COLORS[mk], linewidth=2)
    ax.plot([0, 1], [0, 1], "k--", alpha=0.5, label="Random Baseline (AUC = 0.50)")
    ax.set_title("Combined ROC Curve Comparison")
    ax.set_xlabel("False Positive Rate")
    ax.set_ylabel("True Positive Rate")
    ax.legend(loc="lower right")
    ax.grid(alpha=0.25)
    generated.extend(_save_fig(fig, ROC_DIR, "04_roc_combined"))

    # 5: Individual ROC Curves (3-subplot research plate)
    fig, axes = plt.subplots(1, 3, figsize=(13.5, 4.0))
    for ax, mk in zip(axes, m_keys):
        pts = models[mk]["roc_curve"]
        ax.plot([p["x"] for p in pts], [p["y"] for p in pts], color=COLORS[mk], linewidth=2)
        ax.plot([0, 1], [0, 1], "k--", alpha=0.4)
        ax.set_title(f"{LABELS[mk]}\nAUC = {models[mk]['roc_auc']:.4f}")
        ax.set_xlabel("FPR")
        ax.set_ylabel("TPR")
        ax.grid(alpha=0.25)
    generated.extend(_save_fig(fig, ROC_DIR, "05_roc_individual"))

    # 6: Precision-Recall Curves
    fig, ax = plt.subplots(figsize=(6.2, 4.8))
    for mk in m_keys:
        pts = models[mk]["pr_curve"]
        ax.plot([p["x"] for p in pts], [p["y"] for p in pts],
                label=f"{LABELS[mk]} (AP = {models[mk]['pr_auc']:.4f})",
                color=COLORS[mk], linewidth=2)
    ax.set_title("Precision-Recall Curve Comparison")
    ax.set_xlabel("Recall")
    ax.set_ylabel("Precision")
    ax.legend(loc="lower left")
    ax.grid(alpha=0.25)
    generated.extend(_save_fig(fig, ROC_DIR, "06_precision_recall_curves"))

    # 7: Correlation Matrix Heatmap
    corr_mat = np.array(corr_data["matrix"])
    fig, ax = plt.subplots(figsize=(8.4, 6.8))
    sns.heatmap(
        corr_mat, annot=True, fmt=".2f", cmap="coolwarm", center=0,
        xticklabels=corr_data["columns"], yticklabels=corr_data["columns"], ax=ax,
    )
    plt.xticks(rotation=40, ha="right")
    ax.set_title("Feature Correlation Matrix (Training Split)")
    generated.extend(_save_fig(fig, PERF_DIR, "07_correlation_heatmap"))

    # 8: Accuracy Comparison Bar Graph
    fig, ax = plt.subplots(figsize=(6.0, 4.2))
    accs = [models[mk]["accuracy"] * 100.0 for mk in m_keys]
    bars = ax.bar([LABELS[m] for m in m_keys], accs, color=[COLORS[m] for m in m_keys], width=0.52)
    for b, v in zip(bars, accs):
        ax.text(b.get_x() + b.get_width() / 2, v + 0.8, f"{v:.2f}%", ha="center", fontsize=9)
    ax.set_ylim(0, 108)
    ax.set_ylabel("Test Accuracy (%)")
    ax.set_title("Model Accuracy Comparison (Unseen Test Scenarios)")
    ax.grid(axis="y", alpha=0.25)
    generated.extend(_save_fig(fig, PERF_DIR, "08_accuracy_comparison"))

    # 9: Precision, Recall, and F1-Score Comparison
    fig, ax = plt.subplots(figsize=(7.2, 4.5))
    x = np.arange(len(m_keys))
    w = 0.25
    ax.bar(x - w, [models[m]["precision"] * 100 for m in m_keys], width=w, label="Precision", color="#4F46E5")
    ax.bar(x, [models[m]["recall"] * 100 for m in m_keys], width=w, label="Recall", color="#0EA5E9")
    ax.bar(x + w, [models[m]["f1_score"] * 100 for m in m_keys], width=w, label="F1-Score", color="#059669")
    ax.set_xticks(x)
    ax.set_xticklabels([LABELS[m] for m in m_keys])
    ax.set_ylim(0, 108)
    ax.set_ylabel("Score (%)")
    ax.set_title("Precision, Recall & F1-Score Comparison")
    ax.legend()
    ax.grid(axis="y", alpha=0.25)
    generated.extend(_save_fig(fig, PERF_DIR, "09_precision_recall_f1"))

    # 10: Training Time Comparison
    fig, ax = plt.subplots(figsize=(6.0, 4.2))
    ttimes = [models[m]["training_time_sec"] for m in m_keys]
    ax.bar([LABELS[m] for m in m_keys], ttimes, color=[COLORS[m] for m in m_keys], width=0.52)
    ax.set_ylabel("Training Time (seconds)")
    ax.set_title("Pipeline + Cross-Validation Training Time")
    ax.grid(axis="y", alpha=0.25)
    generated.extend(_save_fig(fig, PERF_DIR, "10_training_time_comparison"))

    # 11: Prediction Time Comparison (ms per 1000 predictions)
    fig, ax = plt.subplots(figsize=(6.0, 4.2))
    ptimes = [models[m]["prediction_time_per_sample_ms"] * 1000.0 for m in m_keys]
    ax.bar([LABELS[m] for m in m_keys], ptimes, color=[COLORS[m] for m in m_keys], width=0.52)
    ax.set_ylabel("Latency (ms per 1,000 samples)")
    ax.set_title("Prediction Latency Comparison")
    ax.grid(axis="y", alpha=0.25)
    generated.extend(_save_fig(fig, PERF_DIR, "11_prediction_time_comparison"))

    # 12: Learning Curves
    fig, ax = plt.subplots(figsize=(6.8, 4.5))
    for mk in m_keys:
        lc = models[mk]["learning_curve"]
        ax.plot(lc["train_sizes"], lc["val_mean"], marker="o", label=f"{LABELS[mk]} (CV Val F1)", color=COLORS[mk])
    ax.set_title("Grouped Cross-Validation Learning Curves")
    ax.set_xlabel("Training Sample Size")
    ax.set_ylabel("F1-Score")
    ax.legend()
    ax.grid(alpha=0.25)
    generated.extend(_save_fig(fig, PERF_DIR, "12_learning_curves"))

    # 13: Dataset Class Distribution (Binary + Multiclass)
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(10.5, 4.2))
    bcounts = raw_df["conflict_binary"].value_counts().sort_index()
    ax1.bar(["No Conflict (0)", "Conflict (1)"], [bcounts.get(0, 0), bcounts.get(1, 0)], color=["#64748B", "#4F46E5"])
    ax1.set_title("Binary Conflict Class Distribution")
    ax1.set_ylabel("Samples")
    mcounts = raw_df["conflict_multiclass"].value_counts().sort_index()
    mlabel_names = ["None (0)", "Cell (1)", "Head-On (2)", "Crossing (3)", "Swap (4)"]
    ax2.bar([mlabel_names[int(k)] for k in mcounts.index], mcounts.values, color="#0EA5E9")
    ax2.tick_params(axis="x", rotation=20)
    ax2.set_title("Multiclass Interaction Distribution")
    generated.extend(_save_fig(fig, PERF_DIR, "13_dataset_class_distribution"))

    # 14: Feature Importance Analysis (Random Forest top 12 features)
    rf_imp = models["random_forest"]["feature_importances"][:12][::-1]
    fig, ax = plt.subplots(figsize=(7.0, 4.8))
    ax.barh([d["feature"] for d in rf_imp], [d["importance"] for d in rf_imp], color="#059669")
    ax.set_xlabel("Normalized Importance (Gini Gain)")
    ax.set_title("Top 12 Feature Importances (Random Forest)")
    ax.grid(axis="x", alpha=0.25)
    generated.extend(_save_fig(fig, PERF_DIR, "14_feature_importance"))

    # Graphs 15–20 from genuine ablation experiments (`ablation_experiments.json`)
    ab_df = pd.DataFrame(ablation["rows"])
    all_modes = ["baseline_no_ml", "logistic_regression", "knn", "random_forest"]
    mode_labels = {"baseline_no_ml": "No ML (Baseline)", **LABELS}

    # 15: Robot Count vs Execution Time
    fig, ax = plt.subplots(figsize=(6.8, 4.4))
    for md in all_modes:
        sub = ab_df[ab_df["mode"] == md].sort_values("num_robots")
        ax.plot(sub["num_robots"], sub["execution_time_ms"], marker="o", label=mode_labels[md], color=COLORS[md])
    ax.set_xlabel("Fleet Size (Robots)")
    ax.set_ylabel("Simulation Execution Time (ms / 100 ticks)")
    ax.set_title("Fleet Scalability: Robot Count vs Execution Time")
    ax.legend()
    ax.grid(alpha=0.25)
    generated.extend(_save_fig(fig, PERF_DIR, "15_robot_count_vs_execution_time"))

    # 16: Individual Robot Performance Analysis
    samp_df = pd.DataFrame(ablation["individual_robot_sample"])
    fig, ax = plt.subplots(figsize=(7.5, 4.4))
    if not samp_df.empty:
        piv = samp_df.pivot(index="robot_id", columns="mode", values="distance").fillna(0)
        piv.plot(kind="bar", ax=ax, color=[COLORS.get(c, "#6366F1") for c in piv.columns])
    ax.set_xlabel("Robot ID")
    ax.set_ylabel("Distance Travelled (cells)")
    ax.set_title("Individual Robot Distance (Baseline vs ML-Assisted)")
    ax.grid(axis="y", alpha=0.25)
    generated.extend(_save_fig(fig, PERF_DIR, "16_individual_robot_performance"))

    # 17: Collision Rate Comparison
    fig, ax = plt.subplots(figsize=(6.6, 4.3))
    c_vals = [ab_df[ab_df["mode"] == md]["collision_count"].mean() for md in all_modes]
    ax.bar([mode_labels[md] for md in all_modes], c_vals, color=[COLORS[md] for md in all_modes], width=0.52)
    ax.set_ylabel("Mean Collisions per Run")
    ax.set_title("Collision Rate Comparison Across Coordination Modes")
    ax.tick_params(axis="x", rotation=12)
    ax.grid(axis="y", alpha=0.25)
    generated.extend(_save_fig(fig, PERF_DIR, "17_collision_rate_comparison"))

    # 18: Task Completion Rate Comparison
    fig, ax = plt.subplots(figsize=(6.6, 4.3))
    t_vals = [ab_df[ab_df["mode"] == md]["tasks_completed"].mean() for md in all_modes]
    ax.bar([mode_labels[md] for md in all_modes], t_vals, color=[COLORS[md] for md in all_modes], width=0.52)
    ax.set_ylabel("Mean Completed Tasks (100 ticks)")
    ax.set_title("Task Completion Comparison")
    ax.tick_params(axis="x", rotation=12)
    ax.grid(axis="y", alpha=0.25)
    generated.extend(_save_fig(fig, PERF_DIR, "18_task_completion_comparison"))

    # 19: Throughput Comparison
    fig, ax = plt.subplots(figsize=(6.8, 4.4))
    for md in all_modes:
        sub = ab_df[ab_df["mode"] == md].sort_values("num_robots")
        ax.plot(sub["num_robots"], sub["throughput"], marker="s", label=mode_labels[md], color=COLORS[md])
    ax.set_xlabel("Fleet Size (Robots)")
    ax.set_ylabel("Throughput (tasks / 100 ticks)")
    ax.set_title("Warehouse Throughput Comparison")
    ax.legend()
    ax.grid(alpha=0.25)
    generated.extend(_save_fig(fig, PERF_DIR, "19_throughput_comparison"))

    # 20: Existing System vs ML-Assisted System Summary Comparison
    fig, ax = plt.subplots(figsize=(7.8, 4.6))
    x = np.arange(len(all_modes))
    w = 0.26
    ax.bar(x - w, [ab_df[ab_df["mode"] == md]["throughput"].mean() for md in all_modes], width=w, label="Throughput", color="#4F46E5")
    ax.bar(x, [ab_df[ab_df["mode"] == md]["avg_waiting_time"].mean() for md in all_modes], width=w, label="Avg Wait Ticks/Robot", color="#F59E0B")
    ax.bar(x + w, [ab_df[ab_df["mode"] == md]["robot_utilization_pct"].mean() for md in all_modes], width=w, label="Utilization (%)", color="#059669")
    ax.set_xticks(x)
    ax.set_xticklabels([mode_labels[md] for md in all_modes], rotation=10)
    ax.set_title("Existing WareSwarm vs ML-Assisted System Comparison")
    ax.legend()
    ax.grid(axis="y", alpha=0.25)
    generated.extend(_save_fig(fig, PERF_DIR, "20_existing_vs_ml_assisted_comparison"))

    # 29: Validation Decision Threshold Optimization Graph
    best_key = eval_data.get("best_model", "random_forest")
    best_stats = models.get(best_key, {})
    sweep = best_stats.get("threshold_optimization", {}).get("threshold_sweep", [])
    if sweep:
        thrs = [p["threshold"] for p in sweep]
        fig, ax = plt.subplots(figsize=(7.6, 4.5))
        ax.plot(thrs, [p["recall"] for p in sweep], label="Recall", color="#059669", linewidth=2)
        ax.plot(thrs, [p["precision"] for p in sweep], label="Precision", color="#4F46E5", linewidth=2)
        ax.plot(thrs, [p["f1"] for p in sweep], label="F1-Score", color="#0EA5E9", linewidth=1.8)
        ax.plot(thrs, [p["f2"] for p in sweep], label="F2-Score", color="#F59E0B", linewidth=2)
        cls_t = best_stats.get("classification_threshold", 0.5)
        int_t = best_stats.get("intervention_threshold", cls_t)
        ax.axvline(cls_t, color="#059669", linestyle="--", linewidth=1.4, label=f"Class Threshold ({cls_t:.2f})")
        ax.axvline(int_t, color="#EF4444", linestyle=":", linewidth=1.6, label=f"Intervention Threshold ({int_t:.2f})")
        ax.set_xlabel("Probability Threshold")
        ax.set_ylabel("Validation Score")
        ax.set_title(f"Decision Threshold Optimization — {LABELS.get(best_key, best_key)}")
        ax.set_ylim(0, 1.05)
        ax.grid(alpha=0.25)
        ax.legend(fontsize=8, ncol=2)
        generated.extend(_save_fig(fig, PERF_DIR, "29_threshold_optimization"))

    # 30, 31, 32: Standalone Individual Model ROC Curves (Synthetic Test + Moving AI + MoRoOp)
    ext_eval_path = RESULTS_DIR / "external_evaluation_summary.json"
    mor_eval_path = RESULTS_DIR / "moroop_evaluation_summary.json"
    ext_models = (
        json.loads(ext_eval_path.read_text(encoding="utf-8")).get("external_models", {})
        if ext_eval_path.exists()
        else {}
    )
    mor_models = (
        json.loads(mor_eval_path.read_text(encoding="utf-8")).get("cross_domain_models", {})
        if mor_eval_path.exists()
        else {}
    )
    for fig_idx, mk in enumerate(m_keys, start=30):
        st = models[mk]
        fig, ax = plt.subplots(figsize=(6.4, 5.0))
        pts_int = st.get("roc_curve", [])
        if pts_int:
            ax.plot(
                [p["x"] for p in pts_int],
                [p["y"] for p in pts_int],
                color=COLORS[mk],
                linewidth=2.3,
                label=f"Synthetic Test (AUC = {st['roc_auc']:.4f})",
            )
        # Operating point at validated classification threshold on Synthetic Test
        tn, fp, fn, tp = st.get("tn", 0), st.get("fp", 0), st.get("fn", 0), st.get("tp", 0)
        if (fp + tn) > 0 and (tp + fn) > 0:
            op_fpr = fp / (fp + tn)
            op_tpr = tp / (tp + fn)
            cls_t = st.get("classification_threshold", 0.5)
            ax.scatter(
                [op_fpr],
                [op_tpr],
                color="#EF4444",
                s=52,
                zorder=5,
                label=f"Threshold {cls_t:.2f} (FPR={op_fpr:.3f}, TPR={op_tpr:.3f})",
            )

        if mk in ext_models and ext_models[mk].get("roc_curve"):
            ex_st = ext_models[mk]
            pts_ext = ex_st["roc_curve"]
            ax.plot(
                [p["x"] for p in pts_ext],
                [p["y"] for p in pts_ext],
                color="#F59E0B",
                linestyle="--",
                linewidth=1.9,
                label=f"Moving AI MAPF (AUC = {ex_st['roc_auc']:.4f})",
            )

        if mk in mor_models and mor_models[mk].get("roc_curve"):
            mo_st = mor_models[mk]
            pts_mor = mo_st["roc_curve"]
            ax.plot(
                [p["x"] for p in pts_mor],
                [p["y"] for p in pts_mor],
                color="#64748B",
                linestyle="-.",
                linewidth=1.9,
                label=f"KTH MoRoOp Replay (AUC = {mo_st['roc_auc']:.4f})",
            )

        ax.plot([0, 1], [0, 1], "k--", alpha=0.4, label="Random Baseline (AUC = 0.50)")
        ax.set_title(f"ROC Curve — {LABELS[mk]}")
        ax.set_xlabel("False Positive Rate (FPR)")
        ax.set_ylabel("True Positive Rate (TPR / Recall)")
        ax.set_xlim(-0.02, 1.02)
        ax.set_ylim(-0.02, 1.03)
        ax.legend(loc="lower right", fontsize=8.5)
        ax.grid(alpha=0.25)
        generated.extend(_save_fig(fig, ROC_DIR, f"{fig_idx:02d}_roc_{mk}"))

    try:
        from .export_frontend_snapshot import export_frontend_snapshot

        export_frontend_snapshot()
    except Exception:
        pass

    return generated


if __name__ == "__main__":
    paths = generate_all_20_graphs()
    print(f"Exported {len(paths)} figure files ({len(paths)//2} PNG + {len(paths)//2} PDF)")
