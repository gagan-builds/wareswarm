"""feature_extractor.py - Causal feature extraction & independent future conflict labeling."""

from __future__ import annotations

import math
from typing import Any

FEATURE_COLUMNS: list[str] = [
    "robot_a_row",
    "robot_a_col",
    "robot_b_row",
    "robot_b_col",
    "relative_dr",
    "relative_dc",
    "euclidean_distance",
    "manhattan_distance",
    "dir_a_row",
    "dir_a_col",
    "dir_b_row",
    "dir_b_col",
    "relative_direction_cosine",
    "velocity_a",
    "velocity_b",
    "local_obstacle_density_a",
    "local_obstacle_density_b",
    "nearby_robots_a",
    "nearby_robots_b",
    "wait_ticks_a",
    "wait_ticks_b",
    "fleet_size",
    "congestion_level",
    "map_preset_code",
    "planner_code",
    "tick",
]

MULTICLASS_LABELS: dict[int, str] = {
    0: "No Conflict",
    1: "Cell Conflict",
    2: "Head-On Conflict",
    3: "Crossing Conflict",
    4: "Swap Conflict",
}

MAP_PRESET_CODES: dict[str, int] = {
    "warehouse": 0,
    "congested": 1,
    "open_floor": 2,
    "random": 3,
    "external_movingai": 4,
}

PLANNER_CODES: dict[str, int] = {
    "astar": 0,
    "dijkstra": 1,
    "space_time_astar": 2,
    "cbs": 3,
    "bfs": 4,
    "weighted_astar": 5,
    "dstar_lite": 6,
}

FEATURE_DESCRIPTIONS: dict[str, str] = {
    "robot_a_row": "Robot A grid row coordinate at tick t",
    "robot_a_col": "Robot A grid column coordinate at tick t",
    "robot_b_row": "Robot B grid row coordinate at tick t",
    "robot_b_col": "Robot B grid column coordinate at tick t",
    "relative_dr": "Signed row delta (robot_b_row - robot_a_row)",
    "relative_dc": "Signed column delta (robot_b_col - robot_a_col)",
    "euclidean_distance": "Straight-line L2 cell distance sqrt(dr^2 + dc^2)",
    "manhattan_distance": "Grid L1 distance |dr| + |dc|",
    "dir_a_row": "Robot A unit row heading vector at tick t (-1, 0, or 1)",
    "dir_a_col": "Robot A unit column heading vector at tick t (-1, 0, or 1)",
    "dir_b_row": "Robot B unit row heading vector at tick t (-1, 0, or 1)",
    "dir_b_col": "Robot B unit column heading vector at tick t (-1, 0, or 1)",
    "relative_direction_cosine": "Cosine alignment between Robot A and B heading vectors (-1 head-on, 0 crossing, +1 aligned)",
    "velocity_a": "Robot A motion indicator at tick t (1.0 moving, 0.0 stationary/waiting)",
    "velocity_b": "Robot B motion indicator at tick t (1.0 moving, 0.0 stationary/waiting)",
    "local_obstacle_density_a": "Fraction of blocked/wall cells in 3x3 window centered on Robot A",
    "local_obstacle_density_b": "Fraction of blocked/wall cells in 3x3 window centered on Robot B",
    "nearby_robots_a": "Count of neighboring robots within Manhattan distance <= 3 of Robot A",
    "nearby_robots_b": "Count of neighboring robots within Manhattan distance <= 3 of Robot B",
    "wait_ticks_a": "Consecutive ticks Robot A has waited up to tick t",
    "wait_ticks_b": "Consecutive ticks Robot B has waited up to tick t",
    "fleet_size": "Total active robots on warehouse floor",
    "congestion_level": "Fleet-wide fraction of waiting/blocked/slowed robots at tick t",
    "map_preset_code": "Encoded map topology index (0=warehouse, 1=congested, 2=open_floor, 3=random, 4=external)",
    "planner_code": "Encoded active path planner algorithm",
    "tick": "Discrete simulation timestamp step t",
}


def _heading_vector(robot: Any) -> tuple[int, int, float]:
    """Return strictly causal current intent unit vector and velocity at tick t."""
    path = getattr(robot, "path", None) or []
    state_val = getattr(getattr(robot, "state", None), "value", str(getattr(robot, "state", "")))
    is_stationary = state_val in ("idle", "waiting", "charging", "blocked", "done") or not path
    if is_stationary or not path:
        return 0, 0, 0.0
    nr, nc = path[0]
    dr = int(nr - robot.row)
    dc = int(nc - robot.col)
    if dr == 0 and dc == 0:
        return 0, 0, 0.0
    sdr = 1 if dr > 0 else (-1 if dr < 0 else 0)
    sdc = 1 if dc > 0 else (-1 if dc < 0 else 0)
    return sdr, sdc, 1.0


def _local_obstacle_density(grid: Any, row: int, col: int) -> float:
    blocked = 0
    total = 0
    for dr in (-1, 0, 1):
        for dc in (-1, 0, 1):
            if dr == 0 and dc == 0:
                continue
            r, c = row + dr, col + dc
            total += 1
            if not grid.in_bounds(r, c) or not grid.is_traversable(r, c):
                blocked += 1
    return round(blocked / max(1, total), 4)


def extract_pair_features(
    robot_a: Any,
    robot_b: Any,
    robots: list[Any],
    grid: Any,
    tick: int,
    map_preset: str,
    planner: str,
) -> dict[str, float | int]:
    """
    Extract strictly causal pairwise interaction features at tick t.
    Zero future trajectory lookahead is placed in any input feature.
    """
    dr = int(robot_b.row - robot_a.row)
    dc = int(robot_b.col - robot_a.col)
    euclid = round(math.hypot(dr, dc), 4)
    manhattan = int(abs(dr) + abs(dc))

    da_r, da_c, vel_a = _heading_vector(robot_a)
    db_r, db_c, vel_b = _heading_vector(robot_b)

    norm_a = math.hypot(da_r, da_c)
    norm_b = math.hypot(db_r, db_c)
    if norm_a > 0 and norm_b > 0:
        cos_rel = round((da_r * db_r + da_c * db_c) / (norm_a * norm_b), 4)
    else:
        cos_rel = 0.0

    obs_a = _local_obstacle_density(grid, robot_a.row, robot_a.col)
    obs_b = _local_obstacle_density(grid, robot_b.row, robot_b.col)

    near_a = sum(
        1
        for other in robots
        if other.robot_id != robot_a.robot_id
        and (abs(other.row - robot_a.row) + abs(other.col - robot_a.col)) <= 3
    )
    near_b = sum(
        1
        for other in robots
        if other.robot_id != robot_b.robot_id
        and (abs(other.row - robot_b.row) + abs(other.col - robot_b.col)) <= 3
    )

    waiting_count = sum(
        1
        for other in robots
        if getattr(getattr(other, "state", None), "value", str(getattr(other, "state", "")))
        in ("waiting", "blocked", "replanning")
    )
    fleet_size = max(1, len(robots))
    congestion = round(waiting_count / fleet_size, 4)

    return {
        "robot_a_row": int(robot_a.row),
        "robot_a_col": int(robot_a.col),
        "robot_b_row": int(robot_b.row),
        "robot_b_col": int(robot_b.col),
        "relative_dr": dr,
        "relative_dc": dc,
        "euclidean_distance": euclid,
        "manhattan_distance": manhattan,
        "dir_a_row": da_r,
        "dir_a_col": da_c,
        "dir_b_row": db_r,
        "dir_b_col": db_c,
        "relative_direction_cosine": cos_rel,
        "velocity_a": vel_a,
        "velocity_b": vel_b,
        "local_obstacle_density_a": obs_a,
        "local_obstacle_density_b": obs_b,
        "nearby_robots_a": int(near_a),
        "nearby_robots_b": int(near_b),
        "wait_ticks_a": int(getattr(robot_a, "waiting_ticks", 0) or 0),
        "wait_ticks_b": int(getattr(robot_b, "waiting_ticks", 0) or 0),
        "fleet_size": int(fleet_size),
        "congestion_level": congestion,
        "map_preset_code": MAP_PRESET_CODES.get(map_preset, 4),
        "planner_code": PLANNER_CODES.get(planner, 0),
        "tick": int(tick),
    }


def _proposed_horizon(robot: Any, horizon: int = 5) -> list[tuple[int, int]]:
    """Build length-(horizon+1) sequence of uncoordinated planned positions [t, t+1..t+horizon]."""
    seq = [(int(robot.row), int(robot.col))]
    path = getattr(robot, "path", None) or []
    for step in range(horizon):
        if step < len(path):
            seq.append((int(path[step][0]), int(path[step][1])))
        else:
            seq.append(seq[-1])
    return seq


def label_future_conflict(
    robot_a: Any,
    robot_b: Any,
    horizon: int = 5,
) -> tuple[int, int]:
    """
    Independent ground-truth conflict labeling over the next `horizon` (5) steps
    using proposed trajectories BEFORE conflict resolution.

    Returns:
        (conflict_binary, conflict_multiclass)
        Multiclass classes:
          0 - No Conflict
          1 - Cell Conflict (same cell convergence without head-on/crossing vectors)
          2 - Head-On Conflict (moving toward each other into same cell)
          3 - Crossing Conflict (orthogonal trajectories intersecting on same cell)
          4 - Swap Conflict (direct edge swap between t+k-1 and t+k)
    """
    seq_a = _proposed_horizon(robot_a, horizon)
    seq_b = _proposed_horizon(robot_b, horizon)

    for k in range(1, horizon + 1):
        prev_a, cur_a = seq_a[k - 1], seq_a[k]
        prev_b, cur_b = seq_b[k - 1], seq_b[k]

        # 4: Edge swap conflict (two robots swap adjacent positions in one step)
        if cur_a == prev_b and cur_b == prev_a and cur_a != cur_b:
            return 1, 4

        # Vertex / cell collision at future step t + k
        if cur_a == cur_b:
            va = (cur_a[0] - prev_a[0], cur_a[1] - prev_a[1])
            vb = (cur_b[0] - prev_b[0], cur_b[1] - prev_b[1])
            moving_a = va != (0, 0)
            moving_b = vb != (0, 0)

            if moving_a and moving_b:
                dot = va[0] * vb[0] + va[1] * vb[1]
                if dot < 0:
                    return 1, 2  # Head-on collision
                if dot == 0:
                    return 1, 3  # Crossing collision
            return 1, 1  # Cell conflict (merge or static occupancy)

    return 0, 0
