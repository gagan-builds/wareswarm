"""dataset_generator.py - Generates diverse, reproducible, leak-free WareSwarm interaction samples."""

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

# Diverse scenario suite covering low/high density, narrow aisles, bidirectional traffic, intersections, & deadlocks
SCENARIO_GRID = [
    ("warehouse", 30, 20, 4, "astar", "nearest", "swarm", 0.30, False),
    ("warehouse", 30, 20, 8, "astar", "nearest", "swarm", 0.50, False),
    ("warehouse", 30, 20, 14, "dijkstra", "priority", "swarm", 0.65, True),
    ("warehouse", 30, 20, 22, "astar", "congestion_aware", "swarm", 0.80, False),
    ("warehouse", 24, 16, 18, "astar", "nearest", "naive", 0.75, True),
    ("congested", 30, 20, 10, "astar", "nearest", "naive", 0.55, False),
    ("congested", 30, 20, 16, "dijkstra", "congestion_aware", "swarm", 0.70, True),
    ("congested", 24, 16, 20, "space_time_astar", "nearest", "swarm", 0.80, False),
    ("congested", 30, 20, 24, "astar", "priority", "naive", 0.85, True),
    ("open_floor", 30, 20, 12, "astar", "nearest", "naive", 0.55, False),
    ("open_floor", 24, 16, 20, "dijkstra", "workload_balanced", "swarm", 0.75, False),
    ("random", 30, 20, 12, "astar", "nearest", "naive", 0.60, True),
    ("random", 30, 20, 18, "dijkstra", "cost_optimized", "swarm", 0.75, False),
    ("random", 36, 24, 24, "space_time_astar", "priority", "swarm", 0.80, True),
    ("warehouse", 36, 24, 26, "astar", "cost_optimized", "swarm", 0.85, False),
    ("congested", 30, 20, 12, "dijkstra", "nearest", "naive", 0.65, False),
]


def _inject_dynamic_obstacle(sim: Any, rng: random.Random) -> None:
    """Safely toggle a temporary obstacle in a walkable interior aisle cell during dynamic runs."""
    from app.core.grid import CellType

    occ = {(r.row, r.col) for r in sim.robots}
    candidates = [
        (r, c)
        for r in range(2, sim.grid.height - 2)
        for c in range(2, sim.grid.width - 2)
        if sim.grid.cells[r, c] == CellType.FREE and (r, c) not in occ
    ]
    if candidates:
        orow, ocol = rng.choice(candidates)
        sim.add_obstacle(orow, ocol)


def generate_synthetic_dataset(
    target_samples: int = 32000,
    base_seed: int = 2026,
    ticks_per_run: int = 50,
    min_runs: int = 40,
    max_runs: int = 72,
    horizon: int = 5,
    save_csv: bool = True,
) -> tuple[pd.DataFrame, dict[str, Any]]:
    """
    Execute reproducible WareSwarm simulation runs across varied densities, layouts,
    dynamic obstacles, and conflict modes to extract causal pairwise interactions
    at tick t and independent ground-truth labels over t+1..t+horizon.
    """
    ensure_backend_on_path()
    ensure_directories()

    from app.core.simulator import SimConfig, Simulator

    t0 = time.perf_counter()
    rows: list[dict[str, Any]] = []
    run_counter = 0

    while (len(rows) < target_samples or run_counter < min_runs) and run_counter < max_runs:
        preset, w, h, num_robots, planner, allocation, coordination, task_rate, inject_dyn = SCENARIO_GRID[
            run_counter % len(SCENARIO_GRID)
        ]
        seed = base_seed + run_counter
        rng = random.Random(seed)
        speed_variant = rng.choice([0.75, 1.0, 1.25])
        run_id = f"run_{run_counter + 1:03d}"

        sim = Simulator()
        cfg = SimConfig(
            num_robots=num_robots,
            map_preset=preset,
            grid_width=w,
            grid_height=h,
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

        for step_idx in range(ticks_per_run):
            if inject_dyn and step_idx in (15, 32):
                _inject_dynamic_obstacle(sim, rng)
            sim._tick_once()
            robots = sim.robots
            n = len(robots)
            if n < 2:
                continue

            for i in range(n):
                ra = robots[i]
                for j in range(i + 1, n):
                    rb = robots[j]
                    dist_l1 = abs(ra.row - rb.row) + abs(ra.col - rb.col)
                    # Focus sampling cleanly on nearby interaction horizon (<= 10) + stratified distant pairs
                    if dist_l1 > 10 and (sim.tick + i + j) % 10 != 0:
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
                        "tick": int(sim.tick),
                        "robot_a_id": int(ra.robot_id),
                        "robot_b_id": int(rb.robot_id),
                        "robot_a_row": int(ra.row),
                        "robot_a_col": int(ra.col),
                        "robot_b_row": int(rb.row),
                        "robot_b_col": int(rb.col),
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
    parser.add_argument("--target-samples", type=int, default=32000)
    args = parser.parse_args()
    df_out, info = generate_synthetic_dataset(target_samples=args.target_samples)
    print(f"Generated {info['total_samples']} rows across {info['num_independent_runs']} runs in {info['generation_time_sec']}s")
    print("Binary distribution:", info["binary_distribution"])
    print("Multiclass distribution:", info["multiclass_distribution"])
