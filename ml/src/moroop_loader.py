"""moroop_loader.py - KTH MoRoOp Robot Operations Parquet Parser, Telemetry Feature Extractor & Simulator Loader."""

from __future__ import annotations

import json
import random
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from .paths import MOROOP_DIR, ensure_backend_on_path, ensure_directories

MOROOP_SOURCE_URL = "https://datarepository.kth.se/records/sng0b-6s915"
MOROOP_VERSION = "V1.1.0"
MOROOP_ATTRIBUTION = (
    "MoRoOp Robot Operations Dataset (V1.1.0) — KTH Royal Institute of Technology Data Repository "
    "(https://datarepository.kth.se/records/sng0b-6s915). Original Parquet telemetry, job, "
    "operation, dispatch event, kit, and Q&A files preserved unmodified."
)

TELEMETRY_FEATURE_COLUMNS: list[str] = [
    "pos_x",
    "pos_y",
    "pos_theta",
    "speed_mag",
    "velocity_omega",
    "is_idle",
    "is_charging",
    "soc_mean",
    "soc_min",
    "soc_std",
    "robot_uptime_hr",
    "recent_stuck_events_5m",
    "concurrent_jobs",
    "due_budget_sec",
    "num_ops",
    "has_charging_goal",
    "is_evening",
]


def _data_root() -> Path:
    """Resolve the extracted data directory containing shift subdirectories."""
    nested = MOROOP_DIR / "data"
    return nested if nested.exists() else MOROOP_DIR


def list_moroop_shifts() -> list[str]:
    """Return sorted MoRoOp production shift directory names present on disk."""
    root = _data_root()
    if not root.exists():
        return []
    shifts: list[str] = []
    for d in sorted(root.iterdir()):
        if d.is_dir() and (d / f"{d.name}_robot_state_cleaned.parquet").exists():
            shifts.append(d.name)
    return shifts


def build_moroop_manifest() -> dict[str, Any]:
    """Build or refresh manifest.json summarizing all extracted MoRoOp parquet files."""
    ensure_directories()
    root = _data_root()
    shifts = list_moroop_shifts()

    shift_summaries: list[dict[str, Any]] = []
    total_telemetry = 0
    total_jobs = 0
    total_ops = 0
    total_dispatch = 0

    for sh in shifts:
        sdir = root / sh
        st_df = pd.read_parquet(sdir / f"{sh}_robot_state_cleaned.parquet", columns=["state", "is_robot_charging", "tl_charge_state", "tr_charge_state", "bl_charge_state", "br_charge_state", "stuck_reason"])
        jb_df = pd.read_parquet(sdir / f"{sh}_jobs.parquet", columns=["outcome", "release_date", "due_date", "finish_time"])
        op_df = pd.read_parquet(sdir / f"{sh}_operations.parquet", columns=["outcome"])
        dp_df = pd.read_parquet(sdir / f"{sh}_dispatch_events.parquet", columns=["event_type"])

        n_st = int(len(st_df))
        n_jb = int(len(jb_df))
        n_op = int(len(op_df))
        n_dp = int(len(dp_df))

        total_telemetry += n_st
        total_jobs += n_jb
        total_ops += n_op
        total_dispatch += n_dp

        late_count = int((jb_df["finish_time"] > jb_df["due_date"]).sum()) if n_jb else 0
        fail_ops = int((op_df["outcome"] != "SUCCESS").sum()) if n_op else 0
        soc_avg = float(st_df[["tl_charge_state", "tr_charge_state", "bl_charge_state", "br_charge_state"]].mean(axis=1).mean()) if n_st else 0.0

        shift_summaries.append({
            "shift": sh,
            "telemetry_rows": n_st,
            "idle_pct": round(float((st_df["state"] == "Idle").mean() * 100.0), 2) if n_st else 0.0,
            "charging_rows": int(st_df["is_robot_charging"].sum()) if n_st else 0,
            "mean_soc_pct": round(soc_avg, 2),
            "obstacle_stucks": int((st_df["stuck_reason"] == "ObstacleInTheWay").sum()) if n_st else 0,
            "jobs": n_jb,
            "late_jobs": late_count,
            "sla_ontime_pct": round(float(((n_jb - late_count) / max(1, n_jb)) * 100.0), 2),
            "operations": n_op,
            "failed_operations": fail_ops,
            "dispatch_events": n_dp,
        })

    kits_count = int(len(pd.read_parquet(root / "kits.parquet"))) if (root / "kits.parquet").exists() else 0
    qa_count = int(len(pd.read_parquet(root / "qa.parquet"))) if (root / "qa.parquet").exists() else 0

    manifest = {
        "dataset_name": "MoRoOp Robot Operations",
        "version": MOROOP_VERSION,
        "source_url": MOROOP_SOURCE_URL,
        "attribution": MOROOP_ATTRIBUTION,
        "target_dir": str(MOROOP_DIR),
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "available": len(shifts) > 0,
        "shift_count": len(shifts),
        "shifts": shifts,
        "total_telemetry_rows": total_telemetry,
        "total_jobs": total_jobs,
        "total_operations": total_ops,
        "total_dispatch_events": total_dispatch,
        "kits_records": kits_count,
        "qa_records": qa_count,
        "shift_summaries": shift_summaries,
    }
    (MOROOP_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest


def discover_moroop_benchmarks() -> dict[str, Any]:
    """Return MoRoOp availability and summary without forcing heavy full re-reads if cached."""
    ensure_directories()
    mpath = MOROOP_DIR / "manifest.json"
    shifts = list_moroop_shifts()
    if mpath.exists():
        try:
            data = json.loads(mpath.read_text(encoding="utf-8"))
            if data.get("shift_count") == len(shifts) and len(shifts) > 0:
                return data
        except Exception:
            pass
    if shifts:
        return build_moroop_manifest()
    return {
        "dataset_name": "MoRoOp Robot Operations",
        "version": MOROOP_VERSION,
        "source_url": MOROOP_SOURCE_URL,
        "attribution": MOROOP_ATTRIBUTION,
        "available": False,
        "shift_count": 0,
        "shifts": [],
        "total_telemetry_rows": 0,
        "total_jobs": 0,
        "total_operations": 0,
    }


def _parse_ops_list(val: Any) -> list[str]:
    if isinstance(val, list):
        return [str(x) for x in val]
    if isinstance(val, str):
        try:
            parsed = json.loads(val)
            if isinstance(parsed, list):
                return [str(x) for x in parsed]
        except Exception:
            pass
    return []


def extract_moroop_shift_task_stream(
    shift_name: str,
    grid: Any,
    limit: int = 120,
    seed: int = 42,
) -> list[dict[str, Any]]:
    """
    Convert a real MoRoOp shift's kit-supply jobs (`warehouse` -> `kitting` -> `assembly`)
    and operation deadlines into WareSwarm-compatible station task pairs.
    """
    root = _data_root()
    sdir = root / shift_name
    jobs_path = sdir / f"{shift_name}_jobs.parquet"
    ops_path = sdir / f"{shift_name}_operations.parquet"
    if not jobs_path.exists() or not ops_path.exists():
        raise FileNotFoundError(f"MoRoOp shift '{shift_name}' parquet files not found in {sdir}")

    jobs_df = pd.read_parquet(jobs_path).sort_values("release_date").reset_index(drop=True)
    ops_df = pd.read_parquet(ops_path)
    ops_by_id = ops_df.set_index("id").to_dict(orient="index")

    from app.core.grid import CellType, TRAVERSABLE
    pickups = grid.find_cells(CellType.STORAGE)
    dropoffs = grid.find_cells(CellType.DROPOFF)
    if not pickups or not dropoffs:
        free = [
            (r, c)
            for r in range(grid.height)
            for c in range(grid.width)
            if grid.cells[r][c] in TRAVERSABLE
        ]
        if not pickups:
            pickups = free[: max(2, len(free) // 8)]
        if not dropoffs:
            dropoffs = free[-max(2, len(free) // 8) :]

    # Intermediate storage/kitting aisle waypoints if present
    aisle_waypoints: list[tuple[int, int]] = []
    for r in range(2, grid.height - 2):
        for c in range(2, grid.width - 2):
            if grid.cells[r][c] == CellType.FREE and grid.is_traversable(r, c):
                aisle_waypoints.append((r, c))
    if not aisle_waypoints:
        aisle_waypoints = pickups

    rng = random.Random(seed)
    tasks_spec: list[dict[str, Any]] = []
    for idx, row in jobs_df.head(limit).iterrows():
        op_ids = _parse_ops_list(row["operations"])
        goals: list[str] = []
        max_prio = 0
        for oid in op_ids:
            op = ops_by_id.get(oid)
            if op:
                try:
                    p_json = json.loads(op["payload"]) if isinstance(op["payload"], str) else op["payload"]
                    if isinstance(p_json, dict) and "goal" in p_json:
                        goals.append(str(p_json["goal"]))
                except Exception:
                    pass
                max_prio = max(max_prio, int(op.get("priority", 0) or 0))

        # Select pickup and dropoff reflecting MoRoOp flow (warehouse -> kitting -> assembly)
        pr, pc = pickups[(idx * 3 + rng.randint(0, len(pickups) - 1)) % len(pickups)]
        if "kitting" in goals and "warehouse" not in goals:
            pr, pc = aisle_waypoints[idx % len(aisle_waypoints)]
        dr, dc = dropoffs[(idx * 5 + rng.randint(0, len(dropoffs) - 1)) % len(dropoffs)]
        if (pr, pc) == (dr, dc) and len(dropoffs) > 1:
            dr, dc = dropoffs[(idx + 1) % len(dropoffs)]

        due_sec = 270.0
        try:
            due_sec = max(60.0, float((row["due_date"] - row["release_date"]).total_seconds()))
        except Exception:
            pass
        # Map real ~270s kit supply window into WareSwarm grid tick budget (~35-85 ticks)
        deadline_ticks = int(max(30, min(95, round(due_sec / 4.5))))
        priority = "urgent" if (max_prio > 0 or due_sec < 260.0) else "normal"

        tasks_spec.append({
            "job_id": str(row["id"]),
            "shift": shift_name,
            "pickup": (int(pr), int(pc)),
            "dropoff": (int(dr), int(dc)),
            "priority": priority,
            "deadline_ticks": deadline_ticks,
            "due_budget_sec": round(due_sec, 1),
            "late_ground_truth": bool(row["finish_time"] > row["due_date"]),
        })
    return tasks_spec


def setup_moroop_simulation(
    sim: Any,
    shift_name: str = "2026_07_27_evening",
    num_robots: int = 10,
    map_preset: str = "warehouse",
    planner: str = "astar",
    coordination: str = "swarm",
    seed: int = 42,
    battery_enabled: bool = True,
) -> dict[str, Any]:
    """Configure WareSwarm's Simulator with a fleet driven by real MoRoOp shift jobs & charging budgets."""
    ensure_backend_on_path()
    from app.core.simulator import SimConfig

    cfg = SimConfig(
        num_robots=num_robots,
        map_preset=map_preset,
        planner=planner,
        heuristic="manhattan",
        connectivity=4,
        coordination=coordination,
        allocation="nearest",
        auto_assign_tasks=False,
        task_rate=0.0,
        speed=1.0,
        seed=seed,
        battery_enabled=battery_enabled,
        energy_drain_move_wh=0.45,
        energy_drain_wait_wh=0.05,
        charging_speed_pct=8.0,
    )
    sim.configure(cfg)
    sim.reset()
    n_spawn = len(sim.robots)

    task_specs = extract_moroop_shift_task_stream(shift_name, sim.grid, limit=max(num_robots * 4, 48), seed=seed)
    for idx, spec in enumerate(task_specs):
        pr, pc = spec["pickup"]
        dr, dc = spec["dropoff"]
        sim.task_queue.create_task(
            pr,
            pc,
            dr,
            dc,
            created_tick=0,
            priority=(spec["priority"] == "urgent"),
            priority_level=spec["priority"],
            order_code=f"MRO-{idx + 1:03d}",
            deadline_tick=spec["deadline_ticks"],
        )

    if sim.coordinator and cfg.coordination == "swarm":
        sim.coordinator._allocate_tasks(0)
        sim.coordinator._plan_paths(0)

    return {
        "shift_name": shift_name,
        "loaded_robots": n_spawn,
        "queued_tasks": len(task_specs),
        "map_preset": map_preset,
        "grid_width": sim.grid.width,
        "grid_height": sim.grid.height,
        "planner": planner,
        "coordination": coordination,
    }


def build_moroop_telemetry_job_dataset() -> tuple[pd.DataFrame, dict[str, Any]]:
    """
    Build a strictly causal ML dataset from all 9 real MoRoOp production shifts (`1,382` jobs)
    joining job release state against backward-only `robot_state_cleaned` & `operations` logs
    (zero future leakage). Predicts whether a kit-supply job finishes past `due_date` (`late_flag`).
    """
    ensure_directories()
    root = _data_root()
    shifts = list_moroop_shifts()
    if not shifts:
        raise FileNotFoundError(f"No MoRoOp shifts found in {root}")

    rows: list[dict[str, Any]] = []
    for sh in shifts:
        sdir = root / sh
        st = pd.read_parquet(sdir / f"{sh}_robot_state_cleaned.parquet").sort_values("created_at").reset_index(drop=True)
        jb = pd.read_parquet(sdir / f"{sh}_jobs.parquet").sort_values("release_date").reset_index(drop=True)
        op = pd.read_parquet(sdir / f"{sh}_operations.parquet")

        st["speed_mag"] = np.sqrt(st["velocity_x"].fillna(0.0) ** 2 + st["velocity_y"].fillna(0.0) ** 2)
        soc_cols = ["tl_charge_state", "tr_charge_state", "bl_charge_state", "br_charge_state"]
        soc_mat = st[soc_cols].to_numpy(dtype=np.float64)
        st["soc_mean"] = np.nanmean(soc_mat, axis=1)
        st["soc_min"] = np.nanmin(soc_mat, axis=1)
        st["soc_std"] = np.nanstd(soc_mat, axis=1)
        st["is_idle"] = (st["state"] == "Idle").astype(int)
        st["is_charging_int"] = st["is_robot_charging"].fillna(False).astype(int)
        st["robot_uptime_hr"] = st["robot_uptime"].fillna(0.0) / 3600.0
        st["stuck_flag"] = st["stuck_reason"].notna().astype(int)
        # Rolling 5-minute (~300 samples at 1Hz) obstacle/stuck count strictly prior to tick
        st["recent_stuck_events_5m"] = st["stuck_flag"].rolling(window=300, min_periods=1).sum()

        # Precompute per-job operation metadata (priority & charging goal flags parsed from job's queued ops created at release)
        ops_by_id = op.set_index("id").to_dict(orient="index")

        jb_sorted = jb.copy()
        jb_sorted["rel_ts"] = pd.to_datetime(jb_sorted["release_date"].fillna(jb_sorted["created_at"]), utc=True)
        jb_sorted = jb_sorted[jb_sorted["rel_ts"].notna() & jb_sorted["due_date"].notna() & jb_sorted["finish_time"].notna()].sort_values("rel_ts").reset_index(drop=True)
        st["st_ts"] = pd.to_datetime(st["created_at"], utc=True)
        st_valid = st[st["st_ts"].notna()].sort_values("st_ts")

        merged = pd.merge_asof(
            jb_sorted,
            st_valid[[
                "st_ts",
                "pos_x",
                "pos_y",
                "pos_theta",
                "speed_mag",
                "velocity_omega",
                "is_idle",
                "is_charging_int",
                "soc_mean",
                "soc_min",
                "soc_std",
                "robot_uptime_hr",
                "recent_stuck_events_5m",
            ]],
            left_on="rel_ts",
            right_on="st_ts",
            direction="backward",
        ).reset_index(drop=True)

        # Compute strictly causal concurrent_jobs = count of other jobs released <= t whose finish_time > t
        rel_times = jb_sorted["rel_ts"].tolist()
        fin_times = pd.to_datetime(jb_sorted["finish_time"], utc=True).tolist()
        is_evening = 1 if "evening" in sh else 0

        for idx, r in merged.iterrows():
            t_cur = r["rel_ts"]
            # Count earlier jobs still active or not yet finished at t_cur (causal check at release time)
            conc = 0
            for k in range(len(rel_times)):
                if k == idx:
                    continue
                if rel_times[k] <= t_cur and (pd.isna(fin_times[k]) or fin_times[k] > t_cur):
                    conc += 1

            op_ids = _parse_ops_list(r["operations"])
            has_charge = 0
            for oid in op_ids:
                od = ops_by_id.get(oid)
                if od and "charging" in str(od.get("payload", "")):
                    has_charge = 1
                    break

            due_budget_sec = float((pd.to_datetime(r["due_date"], utc=True) - t_cur).total_seconds())
            late_flag = int(pd.to_datetime(r["finish_time"], utc=True) > pd.to_datetime(r["due_date"], utc=True))

            rows.append({
                "shift": sh,
                "job_id": str(r["id"]),
                "pos_x": round(float(0.0 if pd.isna(r["pos_x"]) else r["pos_x"]), 4),
                "pos_y": round(float(0.0 if pd.isna(r["pos_y"]) else r["pos_y"]), 4),
                "pos_theta": round(float(0.0 if pd.isna(r["pos_theta"]) else r["pos_theta"]), 4),
                "speed_mag": round(float(0.0 if pd.isna(r["speed_mag"]) else r["speed_mag"]), 4),
                "velocity_omega": round(float(0.0 if pd.isna(r["velocity_omega"]) else r["velocity_omega"]), 4),
                "is_idle": int(0 if pd.isna(r["is_idle"]) else r["is_idle"]),
                "is_charging": int(0 if pd.isna(r["is_charging_int"]) else r["is_charging_int"]),
                "soc_mean": round(float(80.0 if pd.isna(r["soc_mean"]) else r["soc_mean"]), 2),
                "soc_min": round(float(75.0 if pd.isna(r["soc_min"]) else r["soc_min"]), 2),
                "soc_std": round(float(0.0 if pd.isna(r["soc_std"]) else r["soc_std"]), 2),
                "robot_uptime_hr": round(float(0.0 if pd.isna(r["robot_uptime_hr"]) else r["robot_uptime_hr"]), 3),
                "recent_stuck_events_5m": int(0 if pd.isna(r["recent_stuck_events_5m"]) else r["recent_stuck_events_5m"]),
                "concurrent_jobs": int(conc),
                "due_budget_sec": round(due_budget_sec, 2),
                "num_ops": int(len(op_ids)),
                "has_charging_goal": int(has_charge),
                "is_evening": int(is_evening),
                "late_flag": late_flag,
            })

    feat_df = pd.DataFrame(rows)
    out_csv = MOROOP_DIR / "moroop_job_sla_features.csv"
    feat_df.to_csv(out_csv, index=False)

    summary = {
        "total_jobs": int(len(feat_df)),
        "shifts_covered": int(feat_df["shift"].nunique()),
        "late_jobs": int(feat_df["late_flag"].sum()),
        "late_rate_pct": round(float(feat_df["late_flag"].mean() * 100.0), 2),
        "feature_columns": TELEMETRY_FEATURE_COLUMNS,
        "csv_path": str(out_csv),
    }
    return feat_df, summary
