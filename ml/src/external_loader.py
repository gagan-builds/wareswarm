"""external_loader.py - Official Moving AI Lab MAPF Benchmark Downloader, Parser, Validator & Simulator Loader."""

from __future__ import annotations

import hashlib
import io
import json
import re
import urllib.request
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .paths import EXTERNAL_DIR, MOVINGAI_DIR, ensure_backend_on_path, ensure_directories

MOVINGAI_INDEX_URL = "https://movingai.com/benchmarks/mapf/index.html"
MOVINGAI_BASE_URL = "https://movingai.com/benchmarks/mapf/"

WAREHOUSE_BENCHMARK_NAMES: list[str] = [
    "warehouse-10-20-10-2-1",
    "warehouse-10-20-10-2-2",
    "warehouse-20-40-10-2-1",
    "warehouse-20-40-10-2-2",
]

MOVINGAI_ATTRIBUTION = (
    "Moving AI Lab Multi-Agent Pathfinding (MAPF) Benchmark Suite — Nathan R. Sturtevant & "
    "Roni Stern et al. (https://movingai.com/benchmarks/mapf/index.html). "
    "Original benchmark `.map` and `-even.scen` / `-random.scen` files preserved unmodified."
)

MOVINGAI_INSTRUCTIONS = """
Official Moving AI Lab MAPF Benchmark Download / Manual Import
==============================================================
Source: https://movingai.com/benchmarks/mapf/index.html
Required Environments:
  - warehouse-10-20-10-2-1
  - warehouse-10-20-10-2-2
  - warehouse-20-40-10-2-1
  - warehouse-20-40-10-2-2
Target Directory: ml/datasets/external/movingai/
Automatic Download: Run `python -m ml.src.external_loader --download` or trigger import via `/api/ml/external/download`.
Manual Import: Place `.map` and `.scen` files into `ml/datasets/external/movingai/` or upload via ML Research Lab UI.
""".strip()

TRAVERSABLE_CHARS = {".", "G", "S"}


def _fetch_bytes(url: str, timeout: int = 30) -> bytes:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "WareSwarm-Research-Benchmark-Client/1.0 (+https://movingai.com/benchmarks/mapf/index.html)"
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def _discover_download_urls(index_html: str, map_name: str) -> dict[str, list[str]]:
    """Extract official zip links for a map from index HTML, falling back to documented URL patterns."""
    hrefs = re.findall(r'href\s*=\s*["\']([^"\']+)["\']', index_html, flags=re.IGNORECASE)
    map_links = [h for h in hrefs if map_name in h and h.lower().endswith(".map.zip")]
    even_links = [h for h in hrefs if map_name in h and "even" in h.lower() and h.lower().endswith(".zip")]
    rand_links = [h for h in hrefs if map_name in h and "random" in h.lower() and h.lower().endswith(".zip")]

    def _norm(candidates: list[str], fallbacks: list[str]) -> list[str]:
        urls = []
        for c in candidates + fallbacks:
            u = c if c.startswith("http") else f"{MOVINGAI_BASE_URL}{c.lstrip('./')}"
            if u not in urls:
                urls.append(u)
        return urls

    return {
        "map": _norm(map_links, [f"{map_name}.map.zip"]),
        "even": _norm(even_links, [f"{map_name}.map-scen-even.zip", f"{map_name}-scen-even.zip"]),
        "random": _norm(rand_links, [f"{map_name}.map-scen-random.zip", f"{map_name}-scen-random.zip"]),
    }


def download_movingai_warehouses(
    target_dir: Path | None = None,
    force: bool = False,
) -> dict[str, Any]:
    """
    Download and extract official Moving AI Lab warehouse `.map` and (`even` + `random`) `.scen` archives
    into `ml/datasets/external/movingai/`.
    """
    ensure_directories()
    out_dir = target_dir or MOVINGAI_DIR
    out_dir.mkdir(parents=True, exist_ok=True)

    index_html = ""
    index_error = None
    try:
        index_html = _fetch_bytes(MOVINGAI_INDEX_URL, timeout=20).decode("utf-8", "ignore")
    except Exception as exc:
        index_error = str(exc)

    report: dict[str, Any] = {
        "source_url": MOVINGAI_INDEX_URL,
        "attribution": MOVINGAI_ATTRIBUTION,
        "target_dir": str(out_dir),
        "downloaded_at": datetime.now(timezone.utc).isoformat(),
        "index_fetch_error": index_error,
        "environments": {},
        "all_available": False,
    }

    for map_name in WAREHOUSE_BENCHMARK_NAMES:
        urls = _discover_download_urls(index_html, map_name)
        env_res: dict[str, Any] = {
            "map_file": None,
            "even_scen_files": [],
            "random_scen_files": [],
            "urls_tried": [],
            "errors": [],
        }

        existing_map = out_dir / f"{map_name}.map"
        existing_even = sorted(out_dir.glob(f"{map_name}-even-*.scen"))
        existing_rand = sorted(out_dir.glob(f"{map_name}-random-*.scen"))

        if not force and existing_map.exists() and existing_even and existing_rand:
            env_res["map_file"] = existing_map.name
            env_res["even_scen_files"] = [p.name for p in existing_even]
            env_res["random_scen_files"] = [p.name for p in existing_rand]
            env_res["cached"] = True
            report["environments"][map_name] = env_res
            continue

        extracted_files: list[str] = []
        for kind in ("map", "even", "random"):
            success = False
            for url in urls[kind]:
                env_res["urls_tried"].append(url)
                try:
                    raw_zip = _fetch_bytes(url, timeout=45)
                    with zipfile.ZipFile(io.BytesIO(raw_zip)) as zf:
                        for member in zf.infolist():
                            if member.is_dir():
                                continue
                            fname = Path(member.filename).name
                            if not (fname.endswith(".map") or fname.endswith(".scen")):
                                continue
                            dest = out_dir / fname
                            dest.write_bytes(zf.read(member.filename))
                            extracted_files.append(fname)
                    success = True
                    break
                except Exception as exc:
                    env_res["errors"].append(f"{url}: {exc}")
            if not success and not env_res["errors"]:
                env_res["errors"].append(f"Failed downloading {kind} archive for {map_name}")

        env_res["map_file"] = f"{map_name}.map" if (out_dir / f"{map_name}.map").exists() else None
        env_res["even_scen_files"] = [p.name for p in sorted(out_dir.glob(f"{map_name}-even-*.scen"))]
        env_res["random_scen_files"] = [p.name for p in sorted(out_dir.glob(f"{map_name}-random-*.scen"))]
        env_res["extracted_count"] = len(extracted_files)
        report["environments"][map_name] = env_res

    report["all_available"] = all(
        bool(v.get("map_file")) and len(v.get("even_scen_files", [])) > 0 and len(v.get("random_scen_files", [])) > 0
        for v in report["environments"].values()
    )

    manifest_path = out_dir / "manifest.json"
    manifest_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    return report


def parse_movingai_map(
    map_path: str | Path,
    max_dim: int | None = None,
):
    """
    Parse a Moving AI ASCII `.map` file strictly validating dimensions & obstacles into a WareSwarm `Grid`.
    When `max_dim` is None (default), preserves exact native dimensions (e.g., 161x63, 321x123).
    """
    ensure_backend_on_path()
    from app.core.grid import Grid, CellType

    lines = Path(map_path).read_text(encoding="utf-8", errors="ignore").splitlines()
    height = 0
    width = 0
    map_type = "unknown"
    map_start = -1

    for idx, line in enumerate(lines):
        low = line.strip().lower()
        if low.startswith("type "):
            map_type = low.split(maxsplit=1)[1]
        elif low.startswith("height "):
            height = int(low.split()[1])
        elif low.startswith("width "):
            width = int(low.split()[1])
        elif low == "map":
            map_start = idx + 1
            break

    if map_start < 0 or width <= 0 or height <= 0:
        raise ValueError(f"Invalid Moving AI .map header in {map_path}")

    raw_rows = [r.rstrip("\r") for r in lines[map_start : map_start + height]]
    if len(raw_rows) != height:
        raise ValueError(f"Map height mismatch in {map_path}: header={height}, found={len(raw_rows)}")
    for r_idx, row_str in enumerate(raw_rows):
        if len(row_str) != width:
            raise ValueError(f"Map width mismatch at row {r_idx} in {map_path}: expected={width}, found={len(row_str)}")

    if max_dim is not None and max_dim > 0:
        row_step = max(1, (height + max_dim - 1) // max_dim)
        col_step = max(1, (width + max_dim - 1) // max_dim)
    else:
        row_step = 1
        col_step = 1

    out_h = (height + row_step - 1) // row_step
    out_w = (width + col_step - 1) // col_step

    grid = Grid(out_h, out_w)
    for r_out, r_src in enumerate(range(0, height, row_step)):
        row_str = raw_rows[r_src]
        for c_out, c_src in enumerate(range(0, width, col_step)):
            ch = row_str[c_src]
            if ch in TRAVERSABLE_CHARS:
                grid.set_cell(r_out, c_out, CellType.FREE)
            else:
                grid.set_cell(r_out, c_out, CellType.OBSTACLE)

    return grid


def parse_movingai_scen(scen_path: str | Path) -> list[dict[str, Any]]:
    """
    Parse a Moving AI `.scen` file cleanly:
    `<bucket> <map_name> <map_width> <map_height> <start_x> <start_y> <goal_x> <goal_y> <optimal_length>`
    Note Moving AI uses x=column, y=row.
    """
    tasks: list[dict[str, Any]] = []
    lines = Path(scen_path).read_text(encoding="utf-8", errors="ignore").splitlines()
    for line in lines:
        s = line.strip()
        if not s or s.lower().startswith("version"):
            continue
        parts = s.split()
        if len(parts) < 9:
            continue
        tasks.append({
            "bucket": int(parts[0]),
            "map_name": parts[1],
            "map_width": int(parts[2]),
            "map_height": int(parts[3]),
            "start_row": int(parts[5]),
            "start_col": int(parts[4]),
            "goal_row": int(parts[7]),
            "goal_col": int(parts[6]),
            "optimal_length": float(parts[8]),
        })
    return tasks


def validate_map_and_scenario(map_path: str | Path, scen_path: str | Path) -> dict[str, Any]:
    """Validate map dimensions, obstacle density, starting positions, and destination coordinates."""
    grid = parse_movingai_map(map_path)
    tasks = parse_movingai_scen(scen_path)

    total_cells = grid.width * grid.height
    free_count = sum(
        1 for r in range(grid.height) for c in range(grid.width) if grid.is_traversable(r, c)
    )
    obstacle_count = total_cells - free_count

    valid_tasks = []
    invalid_tasks = []
    for idx, t in enumerate(tasks):
        sr, sc, gr, gc = t["start_row"], t["start_col"], t["goal_row"], t["goal_col"]
        dim_ok = (t["map_width"] == grid.width and t["map_height"] == grid.height)
        start_ok = grid.in_bounds(sr, sc) and grid.is_traversable(sr, sc)
        goal_ok = grid.in_bounds(gr, gc) and grid.is_traversable(gr, gc)
        distinct_ok = (sr, sc) != (gr, gc)
        if dim_ok and start_ok and goal_ok and distinct_ok:
            valid_tasks.append(t)
        else:
            invalid_tasks.append({
                "index": idx,
                "dim_ok": dim_ok,
                "start_ok": start_ok,
                "goal_ok": goal_ok,
                "distinct_ok": distinct_ok,
            })

    return {
        "valid": len(valid_tasks) > 0 and len(invalid_tasks) == 0,
        "map_file": Path(map_path).name,
        "scen_file": Path(scen_path).name,
        "width": grid.width,
        "height": grid.height,
        "total_cells": total_cells,
        "free_cells": free_count,
        "obstacle_cells": obstacle_count,
        "obstacle_density": round(obstacle_count / max(1, total_cells), 4),
        "total_scen_entries": len(tasks),
        "valid_entries": len(valid_tasks),
        "invalid_entries": len(invalid_tasks),
    }


def setup_movingai_simulation(
    sim: Any,
    map_name: str,
    scenario_type: str = "even",
    scen_index: int = 1,
    num_robots: int = 10,
    planner: str = "astar",
    coordination: str = "swarm",
    seed: int = 42,
    battery_enabled: bool = False,
) -> dict[str, Any]:
    """
    Automatically load an external Moving AI `.map` and `.scen` into an existing WareSwarm `Simulator`
    instance without requiring any manual coordinates or destinations.
    """
    ensure_backend_on_path()
    from app.core.grid import CellType
    from app.core.robot import Robot, ROBOT_COLORS, RobotState
    from app.core.simulator import SimConfig
    from app.core.metrics import MetricsCollector
    from app.core.task import TaskQueue, TaskStatus
    from app.planning.astar import astar
    from app.planning.dijkstra import dijkstra
    from app.swarm.coordinator import SwarmCoordinator

    map_path = MOVINGAI_DIR / f"{map_name}.map"
    if not map_path.exists():
        raise FileNotFoundError(f"Moving AI map not found: {map_path}")

    scen_path = MOVINGAI_DIR / f"{map_name}-{scenario_type}-{scen_index}.scen"
    if not scen_path.exists():
        candidates = sorted(MOVINGAI_DIR.glob(f"{map_name}-{scenario_type}-*.scen"))
        if not candidates:
            raise FileNotFoundError(f"No {scenario_type} scenarios found for {map_name} in {MOVINGAI_DIR}")
        scen_path = candidates[0]

    grid = parse_movingai_map(map_path)
    entries = parse_movingai_scen(scen_path)

    # Filter unique collision-free initial starts & valid goals
    selected: list[dict[str, Any]] = []
    used_starts: set[tuple[int, int]] = set()
    used_goals: set[tuple[int, int]] = set()
    for ent in entries:
        sp = (ent["start_row"], ent["start_col"])
        gp = (ent["goal_row"], ent["goal_col"])
        if sp in used_starts or gp in used_goals or sp == gp:
            continue
        if not (grid.is_traversable(*sp) and grid.is_traversable(*gp)):
            continue
        used_starts.add(sp)
        used_goals.add(gp)
        selected.append(ent)
        if len(selected) >= num_robots:
            break

    if not selected:
        raise ValueError(f"No valid non-overlapping start/goal pairs found in {scen_path.name}")

    actual_robots = len(selected)
    # Mark pickup/dropoff bays visually in custom simulator grid while preserving traversability
    for ent in selected:
        if grid.cell_type(ent["start_row"], ent["start_col"]) == CellType.FREE:
            grid.set_cell(ent["start_row"], ent["start_col"], CellType.STORAGE)
        if grid.cell_type(ent["goal_row"], ent["goal_col"]) == CellType.FREE:
            grid.set_cell(ent["goal_row"], ent["goal_col"], CellType.DROPOFF)

    cfg = SimConfig(
        num_robots=actual_robots,
        planner=planner,
        heuristic="manhattan",
        connectivity=4,
        coordination=coordination,
        allocation="nearest",
        task_rate=0.0,
        auto_assign_tasks=False,
        seed=seed,
        map_preset="custom",
        grid_width=grid.width,
        grid_height=grid.height,
        battery_enabled=battery_enabled,
    )
    sim.set_custom_grid(grid, name=f"MovingAI:{map_name}({scenario_type}-{scen_index})", robot_count=actual_robots)
    sim.configure(cfg)
    sim.reset(preserve_grid=True)
    sim.events_log = []
    sim.ml_predictions = []
    sim.ml_warnings_count = 0
    sim.task_queue = TaskQueue()
    sim.metrics = MetricsCollector()

    robots: list[Robot] = []
    for idx, ent in enumerate(selected):
        rid = idx + 1
        sr, sc = ent["start_row"], ent["start_col"]
        gr, gc = ent["goal_row"], ent["goal_col"]
        robot = Robot(
            robot_id=rid,
            row=sr,
            col=sc,
            color=ROBOT_COLORS[idx % len(ROBOT_COLORS)],
            start_pos=(sr, sc),
        )
        task = sim.task_queue.create_task(sr, sc, gr, gc, created_tick=0, priority_level="normal")
        task.assigned_robot_id = rid
        task.assigned_tick = 0
        task.status = TaskStatus.IN_FLIGHT

        # Directly in transit from scenario start -> scenario destination
        robot.task_id = task.task_id
        robot.carrying_task = True
        robot.goal = (gr, gc)
        robot.start_task_tick = 0
        robot.state = RobotState.MOVING_TO_DROPOFF

        if planner == "dijkstra":
            res = dijkstra(grid, (sr, sc), (gr, gc), connectivity=4)
        else:
            res = astar(grid, (sr, sc), (gr, gc), heuristic="manhattan", connectivity=4)
        robot.path = list(res.path)
        robot.trail.append((sr, sc))
        robots.append(robot)

    sim.robots = robots
    if coordination == "swarm":
        sim.coordinator = SwarmCoordinator(
            grid=grid,
            robots=sim.robots,
            task_queue=sim.task_queue,
            metrics=sim.metrics,
            planner=planner,
            heuristic="manhattan",
            connectivity=4,
            allocation="nearest",
            auto_assign_tasks=False,
            battery_enabled=battery_enabled,
        )
    else:
        sim.coordinator = None

    return {
        "map_name": map_name,
        "scenario_file": scen_path.name,
        "scenario_type": scenario_type,
        "grid_width": grid.width,
        "grid_height": grid.height,
        "requested_robots": num_robots,
        "loaded_robots": actual_robots,
    }


def discover_external_benchmarks(external_dir: Path | None = None) -> dict[str, Any]:
    """Scan ml/datasets/external/movingai/ (and ml/datasets/external/) for Moving AI `.map` and `.scen` files."""
    target = external_dir or (MOVINGAI_DIR if MOVINGAI_DIR.exists() else EXTERNAL_DIR)
    maps = sorted(target.glob("*.map"))
    even_scens = sorted(target.glob("*-even-*.scen"))
    rand_scens = sorted(target.glob("*-random-*.scen"))
    other_scens = sorted(p for p in target.glob("*.scen") if p not in even_scens and p not in rand_scens)

    manifest_file = target / "manifest.json"
    manifest = json.loads(manifest_file.read_text(encoding="utf-8")) if manifest_file.exists() else None

    return {
        "directory": str(target),
        "available": len(maps) > 0,
        "map_files": [p.name for p in maps],
        "even_scen_count": len(even_scens),
        "random_scen_count": len(rand_scens),
        "scen_files": [p.name for p in (even_scens + rand_scens + other_scens)],
        "environments_configured": WAREHOUSE_BENCHMARK_NAMES,
        "attribution": MOVINGAI_ATTRIBUTION,
        "manifest": manifest,
        "instructions": MOVINGAI_INSTRUCTIONS,
    }


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Download and validate Moving AI Lab warehouse benchmarks")
    parser.add_argument("--download", action="store_true", help="Download all 4 warehouse maps & random/even scenarios")
    parser.add_argument("--force", action="store_true", help="Force re-download")
    args = parser.parse_args()

    if args.download:
        res = download_movingai_warehouses(force=args.force)
        print("All 4 environments available:", res["all_available"])
        for k, v in res["environments"].items():
            print(f"  {k}: map={v['map_file']} even={len(v['even_scen_files'])} random={len(v['random_scen_files'])} errors={len(v['errors'])}")
    else:
        print(json.dumps(discover_external_benchmarks(), indent=2))
