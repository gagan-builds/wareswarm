"""simulator_experiments.py - Phase 11 Reproducible Comparative Experiments (No ML vs ML-Assisted)."""

from __future__ import annotations

import json
import time
from typing import Any

import joblib

from .feature_extractor import FEATURE_COLUMNS, extract_pair_features
from .paths import MODELS_DIR, RESULTS_DIR, ensure_backend_on_path, ensure_directories
from .train_models import MODEL_NAMES


class MLConflictMonitor:
    """Wraps a trained sklearn pipeline to provide real-time conflict risk scoring inside simulation runs."""

    def __init__(self, model_name: str):
        self.model_name = model_name
        self.pipeline = joblib.load(MODELS_DIR / f"{model_name}_binary.joblib")
        self.warnings_issued = 0
        self.high_risk_pairs_detected = 0

    def predict_pair_risk(
        self, robot_a, robot_b, robots, grid, tick: int, map_preset: str, planner: str
    ) -> float:
        feats = extract_pair_features(robot_a, robot_b, robots, grid, tick, map_preset, planner)
        vec = [[feats[c] for c in FEATURE_COLUMNS]]
        prob = float(self.pipeline.predict_proba(vec)[0][1])
        return prob


def run_ablation_suite(
    robot_counts: list[int] | None = None,
    seeds: list[int] | None = None,
    max_ticks: int = 60,
) -> dict[str, Any]:
    """
    Compare identical WareSwarm runs across:
      1. baseline (without ML)
      2. logistic_regression
      3. knn
      4. random_forest
    Using identical seeds, map presets, task streams, and deterministic collision safeguards.
    """
    ensure_backend_on_path()
    ensure_directories()
    from app.core.simulator import SimConfig, Simulator

    counts = robot_counts or [5, 10, 15, 20]
    seed_list = seeds or [42, 43]
    modes: list[str | None] = [None, *MODEL_NAMES]

    monitors = {m: MLConflictMonitor(m) for m in MODEL_NAMES if (MODELS_DIR / f"{m}_binary.joblib").exists()}
    rows: list[dict[str, Any]] = []
    robot_perf_sample: list[dict[str, Any]] = []

    for mode in modes:
        mode_key = mode or "baseline_no_ml"
        mon = monitors.get(mode) if mode else None

        for n_robots in counts:
            coll_list = []
            prev_list = []
            done_list = []
            wait_list = []
            dist_list = []
            time_ms_list = []
            tput_list = []
            dl_list = []
            util_list = []
            makespan_list = []
            ml_warn_list = []

            for seed in seed_list:
                sim = Simulator()
                cfg = SimConfig(
                    num_robots=n_robots,
                    map_preset="congested",
                    planner="astar",
                    coordination="swarm",
                    allocation="nearest",
                    auto_assign_tasks=True,
                    task_rate=0.55,
                    seed=seed,
                    battery_enabled=False,
                )
                sim.configure(cfg)
                sim.reset()
                if mon:
                    mon.warnings_issued = 0

                t0 = time.perf_counter()
                from .ml_service import predict_fleet_conflicts
                for _ in range(max_ticks):
                    if mon and len(sim.robots) >= 2:
                        preds = predict_fleet_conflicts(
                            robots=sim.robots,
                            grid=sim.grid,
                            tick=sim.tick,
                            map_preset="congested",
                            planner="astar",
                            model_name=mon.model_name,
                            max_pairs=15,
                        )
                        for pr in preds:
                            if pr["conflict_probability"] >= 0.72:
                                mon.warnings_issued += 1
                                loser_id = max(pr["robot_a_id"], pr["robot_b_id"])
                                loser = next((x for x in sim.robots if x.robot_id == loser_id), None)
                                if loser:
                                    loser.needs_replan = True
                                break
                    sim._tick_once()

                elapsed_ms = (time.perf_counter() - t0) * 1000.0
                snap = sim.get_state()
                m = snap["metrics"]

                coll_list.append(m["collision_count"])
                prev_list.append(m["collisions_prevented"])
                done_list.append(m["tasks_completed"])
                wait_list.append(m["total_wait_ticks"] / max(1, n_robots))
                dist_list.append(m["total_distance"])
                time_ms_list.append(elapsed_ms)
                tput_list.append(m["throughput"])
                dl_list.append(m["deadlocks_detected"])
                util_list.append(m["utilisation_moving"])
                makespan_list.append(sim.tick)
                ml_warn_list.append(mon.warnings_issued if mon else 0)

                if n_robots == 10 and seed == seed_list[0] and mode_key in ("baseline_no_ml", "random_forest"):
                    for r in snap["robots"]:
                        robot_perf_sample.append({
                            "mode": mode_key,
                            "robot_id": f"R{r['id']}",
                            "distance": r["metrics"]["total_distance"],
                            "wait_ticks": r["metrics"]["total_wait"],
                            "tasks_done": r["metrics"]["tasks_done"],
                        })

            def _avg(lst: list[float | int]) -> float:
                return round(float(sum(lst) / max(1, len(lst))), 3)

            rows.append({
                "mode": mode_key,
                "num_robots": n_robots,
                "collision_count": _avg(coll_list),
                "collisions_prevented": _avg(prev_list),
                "ml_warnings_issued": _avg(ml_warn_list),
                "tasks_completed": _avg(done_list),
                "avg_waiting_time": _avg(wait_list),
                "total_path_length": _avg(dist_list),
                "execution_time_ms": _avg(time_ms_list),
                "throughput": _avg(tput_list),
                "deadlock_frequency": _avg(dl_list),
                "robot_utilization_pct": _avg(util_list),
                "makespan_ticks": _avg(makespan_list),
            })

    # Compute overall summary aggregated per mode
    summary_by_mode: dict[str, dict[str, float]] = {}
    for mode in [m or "baseline_no_ml" for m in modes]:
        mrows = [r for r in rows if r["mode"] == mode]
        if not mrows:
            continue
        summary_by_mode[mode] = {
            "avg_collisions": round(sum(r["collision_count"] for r in mrows) / len(mrows), 3),
            "avg_tasks_completed": round(sum(r["tasks_completed"] for r in mrows) / len(mrows), 3),
            "avg_throughput": round(sum(r["throughput"] for r in mrows) / len(mrows), 3),
            "avg_waiting_time": round(sum(r["avg_waiting_time"] for r in mrows) / len(mrows), 3),
            "avg_execution_time_ms": round(sum(r["execution_time_ms"] for r in mrows) / len(mrows), 2),
            "avg_utilization_pct": round(sum(r["robot_utilization_pct"] for r in mrows) / len(mrows), 2),
            "avg_ml_warnings": round(sum(r["ml_warnings_issued"] for r in mrows) / len(mrows), 1),
        }

    payload = {
        "map_preset": "congested",
        "robot_counts": counts,
        "seeds": seed_list,
        "max_ticks": max_ticks,
        "rows": rows,
        "summary_by_mode": summary_by_mode,
        "individual_robot_sample": robot_perf_sample,
    }
    (RESULTS_DIR / "ablation_experiments.json").write_text(
        json.dumps(payload, indent=2), encoding="utf-8"
    )
    return payload


if __name__ == "__main__":
    res = run_ablation_suite()
    print(json.dumps(res["summary_by_mode"], indent=2))
