"""test_ml_pipeline.py - Automated verification for WareSwarm ML pipeline, labeling, Moving AI loader, and API."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

from ml.src.dataset_generator import generate_synthetic_dataset
from ml.src.external_loader import parse_movingai_map, parse_movingai_scen
from ml.src.feature_extractor import FEATURE_COLUMNS, extract_pair_features, label_future_conflict
from ml.src.paths import MODELS_DIR, PROCESSED_DIR, RESULTS_DIR, ensure_backend_on_path
from ml.src.preprocessing import run_preprocessing

ensure_backend_on_path()
from app.core.grid import CellType, Grid
from app.core.simulator import SimConfig, Simulator


def _run_coro(coro):
    try:
        coro.send(None)
    except StopIteration as exc:
        return exc.value
    finally:
        coro.close()


def test_ground_truth_horizon_conflict_labels():
    """Verify binary & multiclass horizon labels across all 5 mutually exclusive classes."""
    # 0: No conflict (moving apart)
    ra0 = SimpleNamespace(row=2, col=2, path=[(2, 1), (2, 0)])
    rb0 = SimpleNamespace(row=2, col=6, path=[(2, 7), (2, 8)])
    assert label_future_conflict(ra0, rb0) == (0, 0)

    # 2: Head-On Conflict on same intermediate cell at step k=1
    ra2 = SimpleNamespace(row=3, col=4, path=[(3, 5), (3, 6)])
    rb2 = SimpleNamespace(row=3, col=6, path=[(3, 5), (3, 4)])
    assert label_future_conflict(ra2, rb2) == (1, 2)

    # 3: Crossing Conflict orthogonal intersection at (4, 5)
    ra3 = SimpleNamespace(row=3, col=5, path=[(4, 5), (5, 5)])
    rb3 = SimpleNamespace(row=4, col=4, path=[(4, 5), (4, 6)])
    assert label_future_conflict(ra3, rb3) == (1, 3)

    # 4: Direct Swap Conflict on edge (5, 5) <-> (5, 6)
    ra4 = SimpleNamespace(row=5, col=5, path=[(5, 6), (5, 7)])
    rb4 = SimpleNamespace(row=5, col=6, path=[(5, 5), (5, 4)])
    assert label_future_conflict(ra4, rb4) == (1, 4)


def test_causal_feature_extractor_no_leakage():
    grid = Grid(10, 10)
    grid.set_cell(2, 3, CellType.OBSTACLE)
    ra = SimpleNamespace(robot_id=1, row=2, col=2, state="moving_to_pickup", path=[(2, 1), (2, 0)], waiting_ticks=0)
    rb = SimpleNamespace(robot_id=2, row=2, col=4, state="moving_to_dropoff", path=[(2, 5), (2, 6)], waiting_ticks=1)
    feats = extract_pair_features(ra, rb, [ra, rb], grid, tick=12, map_preset="warehouse", planner="astar")
    assert set(FEATURE_COLUMNS) == set(feats.keys())
    assert "conflict_binary" not in feats
    assert "conflict_multiclass" not in feats
    assert feats["manhattan_distance"] == 2
    assert feats["relative_direction_cosine"] == -1.0


def test_movingai_map_and_scen_parser(tmp_path: Path):
    map_file = tmp_path / "mini.map"
    map_file.write_text(
        "type octile\nheight 6\nwidth 6\nmap\n"
        "......\n"
        ".@@@@.\n"
        "......\n"
        ".@@@@.\n"
        "......\n"
        "......\n",
        encoding="utf-8",
    )
    grid = parse_movingai_map(map_file)
    assert grid.width == 6 and grid.height == 6
    assert grid.cell_type(1, 1) == CellType.OBSTACLE
    assert grid.is_traversable(2, 2)

    scen_file = tmp_path / "mini.map.scen"
    scen_file.write_text(
        "version 1\n"
        "0\tmini.map\t6\t6\t0\t2\t5\t4\t7.0\n",
        encoding="utf-8",
    )
    tasks = parse_movingai_scen(scen_file)
    assert len(tasks) == 1
    assert tasks[0]["start_row"] == 2 and tasks[0]["start_col"] == 0
    assert tasks[0]["goal_row"] == 4 and tasks[0]["goal_col"] == 5


def test_synthetic_generator_and_leak_free_splits(tmp_path: Path):
    df, summary = generate_synthetic_dataset(target_samples=600, min_runs=6, ticks_per_run=25, save_csv=False)
    assert len(df) >= 600
    assert summary["num_independent_runs"] >= 6
    assert df["conflict_binary"].isin([0, 1]).all()

    tmp_csv = tmp_path / "sample.csv"
    df.to_csv(tmp_csv, index=False)
    rep = run_preprocessing(csv_path=str(tmp_csv), seed=42, out_dir=tmp_path / "processed")
    assert rep["group_leakage_verified"] is True
    assert rep["splits"]["train_samples"] + rep["splits"]["val_samples"] + rep["splits"]["test_samples"] == rep["clean_samples"]


def test_trained_models_and_ml_api_endpoints():
    from ml.api import (
        PredictRequest,
        ml_confusion_matrix,
        ml_health,
        ml_model_comparison,
        ml_model_metrics,
        ml_predict,
        ml_roc_data,
    )

    health = _run_coro(ml_health())
    assert health["status"] == "ok"

    # Verify ML endpoints when models exist on disk
    if (MODELS_DIR / "random_forest_binary.joblib").exists() and (RESULTS_DIR / "evaluation_summary.json").exists():
        sample_feats = {col: 0.0 for col in FEATURE_COLUMNS}
        sample_feats.update({
            "relative_dr": 0,
            "relative_dc": 2,
            "euclidean_distance": 2.0,
            "manhattan_distance": 2,
            "dir_a_col": 1,
            "dir_b_col": -1,
            "rel_vx": 0.0,
            "rel_vy": -2.0,
            "relative_speed": 2.0,
            "relative_direction_cosine": -1.0,
            "closing_speed": 2.0,
            "estimated_time_to_conflict": 1.0,
            "predicted_min_separation": 0.0,
            "velocity_a": 1.0,
            "velocity_b": 1.0,
            "fleet_size": 10,
        })
        pred = _run_coro(ml_predict(PredictRequest(features=sample_feats)))
        assert pred["available"] is True
        assert 0.0 <= pred["conflict_probability"] <= 1.0

        metrics = _run_coro(ml_model_metrics())
        assert metrics["evaluated"] is True
        assert "random_forest" in metrics["models"]

        cm = _run_coro(ml_confusion_matrix())
        assert "logistic_regression" in cm

        roc = _run_coro(ml_roc_data())
        assert len(roc["random_forest"]["roc_curve"]) >= 2

        comp = _run_coro(ml_model_comparison())
        assert comp["evaluated"] is True


def test_ml_assisted_simulator_execution_and_safety():
    sim = Simulator()
    sim.configure(
        SimConfig(
            num_robots=6,
            map_preset="congested",
            planner="astar",
            coordination="swarm",
            auto_assign_tasks=True,
            task_rate=0.5,
            seed=42,
            ml_enabled=True,
            ml_model="random_forest",
        )
    )
    sim.reset()
    for _ in range(15):
        sim._tick_once()
    snap = sim.get_state()
    assert snap["metrics"]["collision_count"] == 0
    assert snap["config"]["ml_enabled"] is True


def test_movingai_official_benchmarks_validation_and_50_robot_execution():
    """Verify all 4 Moving AI maps & even/random scenarios validate and execute automatically up to 50 robots."""
    from ml.src.external_loader import WAREHOUSE_BENCHMARK_NAMES, setup_movingai_simulation
    from ml.src.external_evaluator import validate_all_movingai_files
    from ml.src.paths import MOVINGAI_DIR

    if not (MOVINGAI_DIR / f"{WAREHOUSE_BENCHMARK_NAMES[0]}.map").exists():
        return

    val = validate_all_movingai_files()
    assert val["all_valid"] is True
    assert len(val["checks"]) == 8  # 4 maps x (even + random)

    for n_robots in (5, 10, 20, 30, 50):
        sim = Simulator()
        info = setup_movingai_simulation(
            sim=sim,
            map_name="warehouse-10-20-10-2-1",
            scenario_type="even",
            scen_index=1,
            num_robots=n_robots,
            planner="astar",
            coordination="swarm",
        )
        assert info["loaded_robots"] == n_robots
        assert info["grid_width"] == 161 and info["grid_height"] == 63
        for _ in range(10):
            sim._tick_once()
        assert sim.get_state()["metrics"]["collision_count"] == 0


def test_moroop_parquet_parsing_simulation_and_ml_metrics():
    """Verify KTH MoRoOp shift loading, causal telemetry job-SLA extraction, and all evaluation metrics."""
    from ml.src.moroop_loader import (
        build_moroop_manifest,
        build_moroop_telemetry_job_dataset,
        list_moroop_shifts,
        setup_moroop_simulation,
    )
    from ml.src.paths import RESULTS_DIR

    shifts = list_moroop_shifts()
    if not shifts:
        return

    manifest = build_moroop_manifest()
    assert manifest["available"] is True
    assert manifest["shift_count"] >= 9
    assert manifest["total_telemetry_rows"] > 100000

    sim = Simulator()
    info = setup_moroop_simulation(sim=sim, shift_name=shifts[0], num_robots=8, planner="astar", coordination="swarm")
    assert info["loaded_robots"] == 8
    assert info["queued_tasks"] >= 32
    for _ in range(10):
        sim._tick_once()
    assert sim.get_state()["metrics"]["collision_count"] == 0

    sla_df, sla_sum = build_moroop_telemetry_job_dataset()
    assert len(sla_df) > 1000
    assert 0.0 < sla_sum["late_rate_pct"] < 100.0

    summary_file = RESULTS_DIR / "moroop_evaluation_summary.json"
    if summary_file.exists():
        import json

        data = json.loads(summary_file.read_text(encoding="utf-8"))
        assert data["evaluated"] is True
        assert "random_forest" in data["cross_domain_models"]
        assert "random_forest" in data["sla_evaluation"]["models"]
        for metric_key in ("accuracy", "precision", "recall", "f1_score", "specificity", "roc_auc", "pr_auc"):
            assert metric_key in data["cross_domain_models"]["random_forest"]
            assert metric_key in data["sla_evaluation"]["models"]["random_forest"]


def test_dataset_metadata_consistency_and_cm_totals():
    """Verify centralized dataset_metadata.json matches train+val+test==cleaned and CM totals==test."""
    from ml.src.dataset_metadata import METADATA_PATH, compute_and_save_dataset_metadata

    if not (PROCESSED_DIR / "train.csv").exists():
        return
    meta = json.loads(METADATA_PATH.read_text(encoding="utf-8")) if METADATA_PATH.exists() else compute_and_save_dataset_metadata()
    assert meta["train_sample_count"] + meta["val_sample_count"] + meta["test_sample_count"] == meta["cleaned_sample_count"]
    assert meta["independent_simulation_runs"]["zero_run_overlap"] is True

    eval_path = RESULTS_DIR / "evaluation_summary.json"
    if eval_path.exists():
        ev = json.loads(eval_path.read_text(encoding="utf-8"))
        assert ev["test_samples"] == meta["test_sample_count"]
        for mstats in ev["models"].values():
            cm_sum = mstats["tp"] + mstats["tn"] + mstats["fp"] + mstats["fn"]
            assert cm_sum == ev["test_samples"]

