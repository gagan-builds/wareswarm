"""run_full_pipeline.py - Reproducible end-to-end offline dataset, training, evaluation, and snapshot runner."""

from __future__ import annotations

import json

from .dataset_generator import generate_synthetic_dataset
from .dataset_metadata import compute_and_save_dataset_metadata
from .evaluate_models import evaluate_all_models
from .export_frontend_snapshot import export_frontend_snapshot
from .external_evaluator import run_external_benchmark_evaluation
from .moroop_evaluator import run_moroop_benchmark_evaluation
from .plot_research_graphs import generate_all_20_graphs
from .preprocessing import run_preprocessing
from .simulator_experiments import run_ablation_suite
from .train_models import train_all_models


def run_all() -> None:
    df, ds = generate_synthetic_dataset(target_samples=32000, min_runs=40, ticks_per_run=50)
    print(f"[1/7] Synthetic: {ds['total_samples']} rows, {ds['num_independent_runs']} runs, conflict={ds['conflict_rate_pct']}%")

    pre = run_preprocessing()
    print(f"[2/7] Preprocessing: cleaned={pre['clean_samples']} dups={pre['duplicates_removed']} splits={pre['splits']}")

    tr = train_all_models()
    print(f"[3/7] Trained: best={tr['best_model']} cls_thr={tr['classification_threshold']} int_thr={tr['intervention_threshold']}")

    ev = evaluate_all_models()
    print(f"[4/7] Internal test ({ev['test_samples']} samples):")
    for m, s in ev["models"].items():
        print(
            f"      {m:20s} Acc={s['accuracy']:.4f} BalAcc={s['balanced_accuracy']:.4f} "
            f"Prec={s['precision']:.4f} Rec={s['recall']:.4f} F1={s['f1_score']:.4f} "
            f"F2={s['f2_score']:.4f} AUC={s['roc_auc']:.4f} PR={s['pr_auc']:.4f} "
            f"(strat={s['imbalance_strategy']}, thr={s['classification_threshold']}, int={s['intervention_threshold']})"
        )

    run_ablation_suite(robot_counts=[5, 10, 15, 20], seeds=[42, 43], max_ticks=90)
    figs = generate_all_20_graphs()
    print(f"[5/7] Ablation + {len(figs)} internal figure files exported.")

    mv = run_external_benchmark_evaluation(fleet_sizes=[5, 10, 20, 30, 50], max_ticks=75, scen_index=2)
    print(f"[6/7] Moving AI unseen (scen_index=2): {mv['external_samples']} samples, conflict={mv['external_conflict_rate_pct']}%")
    for m, s in mv["external_models"].items():
        print(
            f"      {m:20s} Acc={s['accuracy']:.4f} BalAcc={s['balanced_accuracy']:.4f} "
            f"Prec={s['precision']:.4f} Rec={s['recall']:.4f} F1={s['f1_score']:.4f} "
            f"F2={s['f2_score']:.4f} AUC={s['roc_auc']:.4f}"
        )

    mro = run_moroop_benchmark_evaluation(fleet_sizes=[5, 10, 20, 30], max_ticks=75)
    print(f"[7/7] MoRoOp replay: {mro['cross_domain_samples']} samples, conflict={mro['cross_domain_conflict_rate_pct']}%")
    for m, s in mro["cross_domain_models"].items():
        print(
            f"      {m:20s} Acc={s['accuracy']:.4f} BalAcc={s['balanced_accuracy']:.4f} "
            f"Prec={s['precision']:.4f} Rec={s['recall']:.4f} F1={s['f1_score']:.4f} "
            f"F2={s['f2_score']:.4f} AUC={s['roc_auc']:.4f}"
        )

    meta = compute_and_save_dataset_metadata()
    snap = export_frontend_snapshot()
    print(
        f"Metadata verified={meta['split_consistency_verified']}: "
        f"raw={meta['raw_sample_count']}, cleaned={meta['cleaned_sample_count']}, "
        f"train={meta['train_sample_count']}, val={meta['val_sample_count']}, test={meta['test_sample_count']}"
    )
    print("Snapshot:", json.dumps(snap))


if __name__ == "__main__":
    run_all()
