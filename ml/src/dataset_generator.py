"""dataset_generator.py - Generates 20,000+ genuine leak-free WareSwarm interaction samples."""

from __future__ import annotations

import argparse
import json
import random
import time
from typing import Any

import pandas as pd

from .feature_extractor import (
    FEATURE_COLUMNS,
    FEATURE_DESCRIPTIONS,
    MULTICLASS_LABELS,
    extract_pair_features,
    label_future_conflict,
)
from .paths import SYNTHETIC_DIR, ensure_backend_on_path, ensure_directories

SCENARIO_GRID = [
    ("warehouse", 8, "astar", "nearest", "swarm", 0.45),
    ("warehouse", 12, "astar", "priority", "swarm", 0.55),
    ("warehouse", 16, "dijkstra", "cost_optimized", "swarm", 0.60),
    ("congested", 10, "astar", "nearest", "naive", 0.50),
    ("congested", 14, "dijkstra", "congestion_aware", "swarm", 0.65),
    ("congested", 18, "space_time_astar", "nearest", "swarm", 0.70),
    ("open_floor", 12, "astar", "nearest", "naive", 0.55),
    ("open_floor", 18, "dijkstra", "workload_balanced", "swarm", 0.65),
    ("random", 10, "astar", "nearest", "naive", 0.50),
    ("random", 14, "astar", "priority", "swarm", 0.60),
    ("congested", 20, "astar", "nearest", "naive", 0.75),
    ("warehouse", 22, "space_time_astar", "cost_optimized", "swarm", 0.75),
]


def generate_synthetic_dataset(
    target_samples: int = 22000,
    base_seed: int = 2026,
    ticks_per_run: int = 45,
    min_runs: int = 36,
    max_runs: int = 72,
    horizon: int = 5,
    save_csv: bool = True,
) -> tuple[pd.DataFrame, dict[str, Any]]:
    """
    Execute reproducible WareSwarm simulation runs and extract valid pairwise
    robot interaction rows with causal features at tick t and independent ground-truth
    conflict labels over t+1..t+horizon before conflict resolution.
    """
    ensure_backend_on_path()
    ensure_directories()

    from app.core.simulator import SimConfig, Simulator

    t0 = time.perf_counter()
    rows: list[dict[str, Any]] = []
    run_counter = 0

    while (len(rows) < target_samples or run_counter < min_runs) and run_counter < max_runs:
        preset, num_robots, planner, allocation, coordination, task_rate = SCENARIO_GRID[
            run_counter % len(SCENARIO_GRID)
        ]
        # Slightly vary fleet size & speed configuration across repeats
        seed = base_seed + run_counter
        rng = random.Random(seed)
        speed_variant = rng.choice([0.75, 1.0, 1.25])
        run_id = f"run_{run_counter + 1:03d}"

        sim = Simulator()
        cfg = SimConfig(
            num_robots=num_robots,
            map_preset=preset,
            planner=planner,
            heuristic="manhattan",
            connectivity=4,
            coordination=coordination,
            allocation=allocation,
            auto_assign_tasks=True,
            task_rate=task_rate,
            speed=speed_variant,
            seed=seed,
            battery_enabled=False,
        )
        sim.configure(cfg)
        sim.reset()

        for _ in range(ticks_per_run):
            sim._tick_once()
            robots = sim.robots
            n = len(robots)
            if n < 2:
                continue

            # Extract causal features for pairs at current tick BEFORE future resolution step
            for i in range(n):
                ra = robots[i]
                for j in range(i + 1, n):
                    rb = robots[j]
                    dist_l1 = abs(ra.row - rb.row) + abs(ra.col - rb.col)
                    # Focus on realistic local interaction zone (dist <= 6) plus stratified medium/far negatives
                    if dist_l1 > 6 and (sim.tick + i + j) % 14 != 0:
                        continue
                    if dist_l1 > 12 and (sim.tick + i + j) % 3 != 0:
                        continue

                    feats = extract_pair_features(
                        robot_a=ra,
                        robot_b=rb,
                        robots=robots,
                        grid=sim.grid,
                        tick=sim.tick,
                        map_preset=preset,
                        planner=planner,
                    )
                    y_bin, y_multi = label_future_conflict(ra, rb, horizon=horizon)
                    rows.append({
                        "run_id": run_id,
                        "seed": seed,
                        "coordination_mode": coordination,
                        "map_preset_name": preset,
                        "planner_name": planner,
                        "speed_multiplier": speed_variant,
                        **feats,
                        "conflict_binary": y_bin,
                        "conflict_multiclass": y_multi,
                    })

        run_counter += 1

    df = pd.DataFrame(rows)
    elapsed = round(time.perf_counter() - t0, 2)

    bin_counts = {int(k): int(v) for k, v in df["conflict_binary"].value_counts().sort_index().items()}
    multi_counts = {
        MULTICLASS_LABELS.get(int(k), str(k)): int(v)
        for k, v in df["conflict_multiclass"].value_counts().sort_index().items()
    }

    summary: dict[str, Any] = {
        "total_samples": int(len(df)),
        "num_independent_runs": int(run_counter),
        "horizon_steps": horizon,
        "generation_time_sec": elapsed,
        "feature_columns": FEATURE_COLUMNS,
        "feature_descriptions": FEATURE_DESCRIPTIONS,
        "binary_distribution": bin_counts,
        "multiclass_distribution": multi_counts,
        "conflict_rate_pct": round(float(df["conflict_binary"].mean() * 100.0), 2) if len(df) else 0.0,
        "presets_covered": sorted(df["map_preset_name"].unique().tolist()),
        "planners_covered": sorted(df["planner_name"].unique().tolist()),
    }

    if save_csv:
        out_csv = SYNTHETIC_DIR / "wareswarm_interactions.csv"
        out_meta = SYNTHETIC_DIR / "dataset_summary.json"
        df.to_csv(out_csv, index=False)
        out_meta.write_text(json.dumps(summary, indent=2), encoding="utf-8")

    return df, summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Generate WareSwarm ML interaction dataset")
    parser.add_argument("--target-samples", type=int, default=24000)
    args = parser.parse_args()
    df_out, info = generate_synthetic_dataset(target_samples=args.target_samples)
    print(f"Generated {info['total_samples']} rows across {info['num_independent_runs']} runs in {info['generation_time_sec']}s")
    print("Binary distribution:", info["binary_distribution"])
    print("Multiclass distribution:", info["multiclass_distribution"])
