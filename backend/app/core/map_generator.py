"""
map_generator.py - Procedural Warehouse Layout & Preset Map Generator.

Purpose:
    Generates standardized and randomized warehouse grid environments (warehouse aisles,
    congested chokepoints, open floor, and seeded random obstacles).

Role in the project:
    Supplies the initial world layout for every simulation run, comparison benchmark,
    and Map Builder template starter.

Key contents:
    - generate_warehouse(): Classic parallel shelf layout with 3-cell highway aisles and cross-aisles.
    - generate_congested(): Bottlenecked layout designed to stress-test deadlock avoidance.
    - generate_open_floor(): Sparse obstacle layout for high-speed routing benchmarks.
    - generate_random(): Seeded procedural obstacle placement with open borders.
    - PRESETS & get_preset(): Registry mapping preset names to generator functions.

Talks to:
    - app.core.grid.Grid: Constructs and populates Grid instances.
    - app.core.simulator.Simulator: Called during world build and preset reset.
    - app.api.routes_map: Called by preset retrieval and apply endpoints.
"""

from __future__ import annotations
import random
from app.core.grid import CellType, Grid


# ---------------------------------------------------------------------------
# Preset helpers
# ---------------------------------------------------------------------------

def _place_shelf_row(grid: Grid, row: int, col_start: int, col_end: int) -> None:
    """Mark a horizontal stretch of cells as OBSTACLE (shelf face)."""
    for c in range(col_start, col_end + 1):
        grid.set_cell(row, c, CellType.OBSTACLE)


def _place_shelf_col(grid: Grid, col: int, row_start: int, row_end: int) -> None:
    """Mark a vertical stretch of cells as OBSTACLE."""
    for r in range(row_start, row_end + 1):
        grid.set_cell(r, col, CellType.OBSTACLE)


# ---------------------------------------------------------------------------
# Preset A – open floor
# ---------------------------------------------------------------------------

def generate_open_floor(width: int = 30, height: int = 20) -> Grid:
    """
    Open floor with a few scattered obstacle clusters, several STORAGE
    shelves along the top wall, and DROPOFF stations along the bottom.
    Easy routing – used to establish baseline performance.
    """
    grid = Grid(height, width)

    # Outer walls (optional; handled by bounds check – leave open)

    # Scattered internal obstacle islands
    obstacles = [
        (3, 5), (3, 6),
        (7, 10), (7, 11), (8, 10),
        (12, 4), (12, 5), (13, 4),
        (5, 20), (6, 20), (6, 21),
        (14, 25), (15, 25),
    ]
    for r, c in obstacles:
        if grid.in_bounds(r, c):
            grid.set_cell(r, c, CellType.OBSTACLE)

    # Storage shelves – top two rows (y=0..1), columns 2..width-3
    for c in range(2, width - 2, 4):
        if grid.in_bounds(0, c):
            grid.set_cell(0, c, CellType.STORAGE)
            if grid.in_bounds(0, c + 1):
                grid.set_cell(0, c + 1, CellType.STORAGE)

    # Dropoff stations – bottom row
    for c in range(2, width - 2, 5):
        if grid.in_bounds(height - 1, c):
            grid.set_cell(height - 1, c, CellType.DROPOFF)

    # Charging pads – corners
    for r, c in [(1, 1), (1, width - 2), (height - 2, 1), (height - 2, width - 2)]:
        if grid.in_bounds(r, c):
            grid.set_cell(r, c, CellType.CHARGING)

    return grid


# ---------------------------------------------------------------------------
# Preset B – classic warehouse
# ---------------------------------------------------------------------------

def generate_warehouse(width: int = 30, height: int = 20) -> Grid:
    """
    Classic warehouse with parallel shelf aisles.

    Layout:
      - Vertical shelf columns separated by 3-cell-wide aisles.
      - A horizontal cross-aisle near the middle.
      - STORAGE cells on each shelf column.
      - DROPOFF stations along the bottom wall.
    """
    grid = Grid(height, width)

    aisle_width = 3          # cells between shelf faces
    shelf_width = 2          # shelf block width
    top_margin = 2           # rows left clear at top for movement
    bottom_margin = 3        # rows left clear at bottom for dropoff
    cross_row = height // 2  # horizontal cross-aisle row (kept FREE)

    col = top_margin
    while col + shelf_width < width - 1:
        # Left face of shelf block = OBSTACLE, right face = STORAGE
        for r in range(top_margin, height - bottom_margin):
            if r == cross_row:
                continue  # leave cross-aisle open
            if grid.in_bounds(r, col):
                grid.set_cell(r, col, CellType.OBSTACLE)
            if grid.in_bounds(r, col + 1) and col + 1 < width - 1:
                grid.set_cell(r, col + 1, CellType.STORAGE)
        col += shelf_width + aisle_width

    # Dropoff row
    for c in range(0, width, 4):
        if grid.in_bounds(height - 1, c):
            grid.set_cell(height - 1, c, CellType.DROPOFF)

    # Charging pads
    for c in [1, width - 2]:
        if grid.in_bounds(0, c):
            grid.set_cell(0, c, CellType.CHARGING)

    return grid


# ---------------------------------------------------------------------------
# Preset C – congested
# ---------------------------------------------------------------------------

def generate_congested(width: int = 30, height: int = 20) -> Grid:
    """
    Congested layout with narrow corridors that force robots to interact.

    Features:
      - Horizontal shelf walls with single-cell-wide gaps (bottlenecks).
      - S-shaped corridor through the centre.
      - Multiple STORAGE and DROPOFF cells spread around the map.
      - Designed to produce frequent conflicts, deadlocks, and near-misses.
    """
    grid = Grid(height, width)

    # ----- Horizontal shelf walls with narrow gaps -----
    # Row 4: wall from col 0 to width-1, with gaps at col 5 and col width-5
    gap_pairs = [
        (4,  [5, width - 6]),
        (9,  [3, width // 2, width - 4]),
        (14, [width // 2 - 1, width // 2]),
    ]
    for row, gaps in gap_pairs:
        for c in range(0, width):
            if grid.in_bounds(row, c) and c not in gaps:
                grid.set_cell(row, c, CellType.OBSTACLE)

    # ----- Vertical dividers creating S-corridor -----
    for r in range(5, 9):
        if grid.in_bounds(r, width // 2):
            grid.set_cell(r, width // 2, CellType.OBSTACLE)
    for r in range(10, 14):
        if grid.in_bounds(r, width // 2 - 3):
            grid.set_cell(r, width // 2 - 3, CellType.OBSTACLE)

    # ----- Storage cells scattered around -----
    storage_positions = [
        (0, 2), (0, 6), (0, 10), (0, 14), (0, 18), (0, 22), (0, 26),
        (2, 0), (2, width - 1),
        (7, 2), (7, width - 3),
        (11, width // 2 + 2), (11, width // 2 - 5),
        (16, 3), (16, width - 4),
    ]
    for r, c in storage_positions:
        if grid.in_bounds(r, c) and grid.cell_type(r, c) == CellType.FREE:
            grid.set_cell(r, c, CellType.STORAGE)

    # ----- Dropoff stations -----
    for c in range(2, width - 1, 6):
        if grid.in_bounds(height - 1, c) and grid.cell_type(height - 1, c) == CellType.FREE:
            grid.set_cell(height - 1, c, CellType.DROPOFF)

    # Charging
    for r, c in [(1, 1), (1, width - 2), (height - 2, 1), (height - 2, width - 2)]:
        if grid.in_bounds(r, c) and grid.cell_type(r, c) == CellType.FREE:
            grid.set_cell(r, c, CellType.CHARGING)

    return grid


# ---------------------------------------------------------------------------
# Random generator
# ---------------------------------------------------------------------------

def generate_random(
    width: int = 30,
    height: int = 20,
    obstacle_density: float = 0.15,
    seed: int | None = None,
) -> Grid:
    """
    Random grid with given obstacle density and reproducible seed.

    Guarantees:
      - At least one STORAGE cell exists.
      - At least one DROPOFF cell exists.
      - Border cells stay FREE (so robots are never trapped at start).
    """
    rng = random.Random(seed)
    grid = Grid(height, width)

    for r in range(1, height - 1):
        for c in range(1, width - 1):
            if rng.random() < obstacle_density:
                grid.set_cell(r, c, CellType.OBSTACLE)

    # Ensure at least some STORAGE and DROPOFF cells
    storage_cols = list(range(2, width - 2, max(2, (width - 4) // 6)))
    for c in storage_cols:
        grid.set_cell(2, c, CellType.STORAGE)

    dropoff_cols = list(range(2, width - 2, max(2, (width - 4) // 5)))
    for c in dropoff_cols:
        grid.set_cell(height - 1, c, CellType.DROPOFF)

    return grid


# ---------------------------------------------------------------------------
# Preset D – autonomous festival sale warehouse (30x20 deterministic research layout)
# ---------------------------------------------------------------------------

FESTIVAL_RACKS: list[dict] = [
    {"id": "A", "row_start": 3, "row_end": 8, "col_start": 1, "col_end": 3},
    {"id": "B", "row_start": 3, "row_end": 8, "col_start": 6, "col_end": 8},
    {"id": "C", "row_start": 3, "row_end": 8, "col_start": 11, "col_end": 13},
    {"id": "D", "row_start": 3, "row_end": 8, "col_start": 16, "col_end": 18},
    {"id": "E", "row_start": 3, "row_end": 8, "col_start": 21, "col_end": 23},
    {"id": "F", "row_start": 3, "row_end": 8, "col_start": 26, "col_end": 28},
    {"id": "G", "row_start": 10, "row_end": 15, "col_start": 1, "col_end": 3},
    {"id": "H", "row_start": 10, "row_end": 15, "col_start": 6, "col_end": 8},
    {"id": "I", "row_start": 10, "row_end": 15, "col_start": 11, "col_end": 13},
    {"id": "J", "row_start": 10, "row_end": 15, "col_start": 16, "col_end": 18},
    {"id": "K", "row_start": 10, "row_end": 15, "col_start": 21, "col_end": 23},
    {"id": "L", "row_start": 10, "row_end": 15, "col_start": 26, "col_end": 28},
]

FESTIVAL_WALLS: list[tuple[int, int]] = [
    (5, 14), (5, 15), (6, 14), (6, 15), (7, 14), (7, 15), (8, 14), (8, 15),
    (10, 14),
    (11, 14), (11, 15), (12, 14), (12, 15), (13, 14), (13, 15),
]

FESTIVAL_PASSING_BAY: tuple[int, int] = (10, 15)  # (row=10, col=15) -> (15, 10) in x-y

FESTIVAL_PICKUPS: list[tuple[int, int]] = [
    (5, 4), (6, 4), (6, 5),
    (11, 4), (11, 5), (13, 4), (14, 5),
    (5, 9), (5, 10), (6, 9),
    (12, 10), (13, 9), (14, 9), (14, 10),
    (5, 20), (6, 20),
    (12, 20), (13, 20),
    (5, 25), (6, 24), (6, 25),
    (11, 25), (12, 24), (12, 25), (13, 24), (13, 25), (14, 24), (14, 25),
]

FESTIVAL_DELIVERIES: list[dict] = [
    {"id": "D1", "row": 18, "col": 2},
    {"id": "D2", "row": 18, "col": 10},
    {"id": "D3", "row": 18, "col": 19},
    {"id": "D4", "row": 18, "col": 27},
]

FESTIVAL_CHARGERS: list[tuple[int, int]] = [
    (17, 0),
    (17, 29),
]

FESTIVAL_PARKING: list[tuple[int, int]] = [
    (0, 9),   # R001
    (0, 20),  # R002
    (0, 4),   # R003
    (0, 0),   # R004
    (0, 24),  # R005
    (0, 21),  # R006
    (0, 25),  # R007
    (0, 26),  # R008
    (0, 29),  # R009
    (0, 10),  # R010
]


def get_festival_sale_metadata() -> dict:
    """Return structural annotations for the 30x20 Festival Sale layout."""
    return {
        "racks": FESTIVAL_RACKS,
        "walls": [[r, c] for r, c in FESTIVAL_WALLS],
        "passing_bays": [[FESTIVAL_PASSING_BAY[0], FESTIVAL_PASSING_BAY[1]]],
        "deliveries": FESTIVAL_DELIVERIES,
        "chargers": [[r, c] for r, c in FESTIVAL_CHARGERS],
        "parking": [[r, c] for r, c in FESTIVAL_PARKING],
    }


def generate_festival_sale(width: int = 30, height: int = 20) -> Grid:
    """
    Deterministic 30x20 Festival Sale warehouse with 12 racks (A-L),
    a central single-lane narrow aisle at row=9 col=14..15 with passing bay (10, 15),
    4 delivery/packing stations (D1..D4), 2 charging stations, and 10 parking slots.
    """
    grid = Grid(height, width)
    grid.penalize_storage = False

    for rack in FESTIVAL_RACKS:
        for r in range(rack["row_start"], rack["row_end"] + 1):
            for c in range(rack["col_start"], rack["col_end"] + 1):
                if grid.in_bounds(r, c):
                    grid.set_cell(r, c, CellType.OBSTACLE)

    for r, c in FESTIVAL_WALLS:
        if grid.in_bounds(r, c):
            grid.set_cell(r, c, CellType.OBSTACLE)

    for r, c in FESTIVAL_PICKUPS:
        if grid.in_bounds(r, c):
            grid.set_cell(r, c, CellType.STORAGE)

    for d in FESTIVAL_DELIVERIES:
        if grid.in_bounds(d["row"], d["col"]):
            grid.set_cell(d["row"], d["col"], CellType.DROPOFF)

    for r, c in FESTIVAL_CHARGERS:
        if grid.in_bounds(r, c):
            grid.set_cell(r, c, CellType.CHARGING)

    return grid


# ---------------------------------------------------------------------------
# Registry
# ---------------------------------------------------------------------------

PRESETS: dict[str, callable] = {
    "open_floor": generate_open_floor,
    "warehouse": generate_warehouse,
    "congested": generate_congested,
    "festival_sale": generate_festival_sale,
    "random": lambda w=30, h=20, seed=None: generate_random(w, h, obstacle_density=0.15, seed=seed),
}


def get_preset(name: str, width: int = 30, height: int = 20, seed: int | None = None) -> Grid:
    """Return a preset grid by name, or raise KeyError."""
    if name not in PRESETS:
        raise KeyError(f"Unknown preset '{name}'. Available: {list(PRESETS)}")
    fn = PRESETS[name]
    if name == "random":
        return fn(width, height, seed=seed)
    return fn(width, height)

