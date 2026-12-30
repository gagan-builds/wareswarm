"""external_loader.py - Importer for Moving AI Lab MAPF Benchmarks (.map & .scen)."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from .paths import EXTERNAL_DIR, ensure_backend_on_path

MOVINGAI_INSTRUCTIONS = """
External Moving AI Lab MAPF Benchmark Instructions
=================================================
1. Visit https://www.movingai.com/benchmarks/mapf.html
2. Download the Warehouse maps & scenarios archive (e.g. warehouse-10-20-10-2-1.map,
   warehouse-20-40-10-2-1.map, and corresponding .scen files).
3. Extract `.map` and `.scen` files into:
   wareswarm/ml/datasets/external/
4. WareSwarm automatically discovers all `.map` / `.scen` files in that directory
   for out-of-distribution generalization evaluation. No synthetic records are ever
   substituted as external benchmarks.
""".strip()

TRAVERSABLE_CHARS = {".", "G", "S"}


def parse_movingai_map(map_path: str | Path, max_dim: int = 60):
    """
    Parse a Moving AI ASCII `.map` file into a WareSwarm `Grid`.
    Large benchmark maps (> `max_dim`) are cleanly downsampled via stride or center-cropped
    only when requested; exact maps up to `max_dim` load 1:1.
    """
    ensure_backend_on_path()
    from app.core.grid import Grid, CellType

    lines = Path(map_path).read_text(encoding="utf-8", errors="ignore").splitlines()
    height = 0
    width = 0
    map_start = 0

    for idx, line in enumerate(lines):
        low = line.strip().lower()
        if low.startswith("height "):
            height = int(low.split()[1])
        elif low.startswith("width "):
            width = int(low.split()[1])
        elif low == "map":
            map_start = idx + 1
            break

    raw_rows = lines[map_start : map_start + height]
    if not raw_rows or width <= 0 or height <= 0:
        raise ValueError(f"Invalid Moving AI .map header in {map_path}")

    # Scale/crop if oversized so interactive simulation stays responsive
    row_step = max(1, (height + max_dim - 1) // max_dim)
    col_step = max(1, (width + max_dim - 1) // max_dim)
    out_h = (height + row_step - 1) // row_step
    out_w = (width + col_step - 1) // col_step

    grid = Grid(out_h, out_w)
    free_cells: list[tuple[int, int]] = []
    for r_out, r_src in enumerate(range(0, height, row_step)):
        row_str = raw_rows[r_src] if r_src < len(raw_rows) else ""
        for c_out, c_src in enumerate(range(0, width, col_step)):
            ch = row_str[c_src] if c_src < len(row_str) else "@"
            if ch in TRAVERSABLE_CHARS:
                grid.set_cell(r_out, c_out, CellType.FREE)
                free_cells.append((r_out, c_out))
            else:
                grid.set_cell(r_out, c_out, CellType.OBSTACLE)

    # Designate deterministic station bays along free cells so warehouse tasks run cleanly
    if len(free_cells) >= 8:
        grid.set_cell(free_cells[0][0], free_cells[0][1], CellType.CHARGING)
        grid.set_cell(free_cells[-1][0], free_cells[-1][1], CellType.CHARGING)
        mid1 = free_cells[len(free_cells) // 4]
        mid2 = free_cells[(3 * len(free_cells)) // 4]
        grid.set_cell(mid1[0], mid1[1], CellType.STORAGE)
        grid.set_cell(mid2[0], mid2[1], CellType.DROPOFF)

    return grid


def parse_movingai_scen(scen_path: str | Path) -> list[dict[str, Any]]:
    """
    Parse a Moving AI `.scen` file returning task coordinates:
    [{bucket, map_name, start_row, start_col, goal_row, goal_col, optimal_length}, ...]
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
        bucket = int(parts[0])
        map_name = parts[1]
        # Moving AI format uses (x=col, y=row)
        start_col, start_row = int(parts[4]), int(parts[5])
        goal_col, goal_row = int(parts[6]), int(parts[7])
        opt_len = float(parts[8])
        tasks.append({
            "bucket": bucket,
            "map_name": map_name,
            "start_row": start_row,
            "start_col": start_col,
            "goal_row": goal_row,
            "goal_col": goal_col,
            "optimal_length": opt_len,
        })
    return tasks


def discover_external_benchmarks(external_dir: Path | None = None) -> dict[str, Any]:
    """Scan ml/datasets/external/ for authentic Moving AI .map and .scen files."""
    target = external_dir or EXTERNAL_DIR
    maps = sorted(target.glob("*.map"))
    scens = sorted(target.glob("*.scen"))
    return {
        "directory": str(target),
        "available": len(maps) > 0,
        "map_files": [p.name for p in maps],
        "scen_files": [p.name for p in scens],
        "instructions": MOVINGAI_INSTRUCTIONS,
    }
