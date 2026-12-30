"""feature_extractor.py - Domain-invariant causal kinematics, topology & conflict feature extraction."""

from __future__ import annotations

import math
from typing import Any

# Strictly causal, translation-invariant features available at tick t (zero coordinate/map/future leakage)
FEATURE_COLUMNS: list[str] = [
    "relative_dr",
    "relative_dc",
    "euclidean_distance",
    "manhattan_distance",
    "dir_a_row",
    "dir_a_col",
    "dir_b_row",
    "dir_b_col",
    "velocity_a",
    "velocity_b",
    "rel_vx",
    "rel_vy",
    "relative_speed",
    "relative_direction_cosine",
    "relative_heading_angle",
    "closing_speed",
    "estimated_time_to_conflict",
    "predicted_min_separation",
    "local_obstacle_density_a",
    "local_obstacle_density_b",
    "free_neighbors_a",
    "free_neighbors_b",
    "aisle_width_a",
    "aisle_width_b",
    "intersection_proximity_a",
    "intersection_proximity_b",
    "nearby_robots_a",
    "nearby_robots_b",
    "fleet_size",
    "congestion_level",
    "wait_ticks_a",
    "wait_ticks_b",
    "hist_wait_a",
    "hist_wait_b",
    "replan_freq_a",
    "replan_freq_b",
    "priority_a",
    "priority_b",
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
    "ai_astar": 7,
    "ai_dijkstra": 8,
}

FEATURE_DESCRIPTIONS: dict[str, str] = {
    "relative_dr": "Signed row delta (robot_b.row - robot_a.row)",
    "relative_dc": "Signed col delta (robot_b.col - robot_a.col)",
    "euclidean_distance": "L2 spatial separation between Robot A and Robot B",
    "manhattan_distance": "L1 grid separation |dr| + |dc|",
    "dir_a_row": "Robot A instantaneous row heading (-1, 0, or 1)",
    "dir_a_col": "Robot A instantaneous col heading (-1, 0, or 1)",
    "dir_b_row": "Robot B instantaneous row heading (-1, 0, or 1)",
    "dir_b_col": "Robot B instantaneous col heading (-1, 0, or 1)",
    "velocity_a": "Robot A current active speed indicator (1.0 moving, 0.0 stopped)",
    "velocity_b": "Robot B current active speed indicator (1.0 moving, 0.0 stopped)",
    "rel_vx": "Relative row velocity (vb_r - va_r)",
    "rel_vy": "Relative col velocity (vb_c - va_c)",
    "relative_speed": "Magnitude of relative velocity vector ||v_b - v_a||",
    "relative_direction_cosine": "Cosine heading alignment (-1 head-on, 0 crossing, +1 aligned)",
    "relative_heading_angle": "Angular difference between movement vectors in radians [0, pi]",
    "closing_speed": "Approach rate along line-of-sight (+ positive when closing together)",
    "estimated_time_to_conflict": "Kinematic constant-velocity time-to-closest-approach clamped [0, 15]",
    "predicted_min_separation": "Kinematic minimum L2 separation over t in [0, 5] under current velocities",
    "local_obstacle_density_a": "Fraction of blocked cells in 3x3 window around Robot A",
    "local_obstacle_density_b": "Fraction of blocked cells in 3x3 window around Robot B",
    "free_neighbors_a": "Count of traversable 4-connected neighbors at Robot A [0..4]",
    "free_neighbors_b": "Count of traversable 4-connected neighbors at Robot B [0..4]",
    "aisle_width_a": "Local corridor clearance span around Robot A (1 = narrow single-lane aisle)",
    "aisle_width_b": "Local corridor clearance span around Robot B",
    "intersection_proximity_a": "1.0 at >=3-branch intersection, 0.5 adjacent to intersection, else 0.0",
    "intersection_proximity_b": "Intersection proximity score for Robot B",
    "nearby_robots_a": "Neighbors within Manhattan <= 3 of Robot A",
    "nearby_robots_b": "Neighbors within Manhattan <= 3 of Robot B",
    "fleet_size": "Total active fleet robots",
    "congestion_level": "Fraction of fleet currently waiting, blocked, or replanning",
    "wait_ticks_a": "Current consecutive wait ticks for Robot A",
    "wait_ticks_b": "Current consecutive wait ticks for Robot B",
    "hist_wait_a": "Cumulative wait ticks logged by Robot A",
    "hist_wait_b": "Cumulative wait ticks logged by Robot B",
    "replan_freq_a": "Recent replanning rate (replan_count / max(1, tick)) for Robot A",
    "replan_freq_b": "Recent replanning rate (replan_count / max(1, tick)) for Robot B",
    "priority_a": "Task/agent priority tier for Robot A (1..4)",
    "priority_b": "Task/agent priority tier for Robot B (1..4)",
}


def _heading_vector(robot: Any) -> tuple[int, int, float]:
    """Return strictly causal instantaneous heading unit vector and active velocity at tick t."""
    path = getattr(robot, "path", None) or []
    state_val = getattr(getattr(robot, "state", None), "value", str(getattr(robot, "state", "")))
    is_stationary = state_val in ("idle", "waiting", "charging", "blocked", "done", "failed") or not path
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


def _local_geometry(grid: Any, row: int, col: int) -> tuple[float, int, int, float]:
    """
    Compute causal local wall geometry at (row, col):
      - obstacle density in 3x3 window
      - traversable 4-neighbors count
      - local corridor width (min orthogonal free span within +-2 cells)
      - intersection proximity (1.0 if degree >= 3, 0.5 if 4-neighbor has degree >= 3, else 0.0)
    """
    blocked = 0
    for dr in (-1, 0, 1):
        for dc in (-1, 0, 1):
            if dr == 0 and dc == 0:
                continue
            r, c = row + dr, col + dc
            if not grid.in_bounds(r, c) or not grid.is_traversable(r, c):
                blocked += 1
    obs_density = round(blocked / 8.0, 4)

    free_nb = 0
    has_adj_inter = False
    for dr, dc in ((-1, 0), (1, 0), (0, -1), (0, 1)):
        nr, nc = row + dr, col + dc
        if grid.in_bounds(nr, nc) and grid.is_traversable(nr, nc):
            free_nb += 1
            branch_deg = sum(
                1
                for ar, ac in ((-1, 0), (1, 0), (0, -1), (0, 1))
                if grid.in_bounds(nr + ar, nc + ac) and grid.is_traversable(nr + ar, nc + ac)
            )
            if branch_deg >= 3:
                has_adj_inter = True

    inter_prox = 1.0 if free_nb >= 3 else (0.5 if has_adj_inter else 0.0)

    # Local aisle width: check clear horizontal vs vertical run length up to +/-2
    h_span = 1
    for step in (-1, 1):
        for d in (1, 2):
            if grid.in_bounds(row, col + step * d) and grid.is_traversable(row, col + step * d):
                h_span += 1
            else:
                break
    v_span = 1
    for step in (-1, 1):
        for d in (1, 2):
            if grid.in_bounds(row + step * d, col) and grid.is_traversable(row + step * d, col):
                v_span += 1
            else:
                break
    aisle_w = int(max(1, min(h_span, v_span)))
    return obs_density, free_nb, aisle_w, inter_prox


def extract_pair_features(
    robot_a: Any,
    robot_b: Any,
    robots: list[Any],
    grid: Any,
    tick: int,
    map_preset: str = "warehouse",
    planner: str = "astar",
) -> dict[str, float | int]:
    """
    Extract strictly causal, translation-invariant pairwise interaction features at tick t.
    Zero coordinate-memorization and zero future trajectory lookahead are included.
    """
    dr = int(robot_b.row - robot_a.row)
    dc = int(robot_b.col - robot_a.col)
    euclid = round(math.hypot(dr, dc), 4)
    manhattan = int(abs(dr) + abs(dc))

    da_r, da_c, vel_a = _heading_vector(robot_a)
    db_r, db_c, vel_b = _heading_vector(robot_b)

    rel_vx = float(db_r - da_r)
    rel_vy = float(db_c - da_c)
    rel_speed = round(math.hypot(rel_vx, rel_vy), 4)

    norm_a = math.hypot(da_r, da_c)
    norm_b = math.hypot(db_r, db_c)
    if norm_a > 0 and norm_b > 0:
        cos_rel = max(-1.0, min(1.0, round((da_r * db_r + da_c * db_c) / (norm_a * norm_b), 4)))
        heading_angle = round(math.acos(cos_rel), 4)
    else:
        cos_rel = 0.0
        heading_angle = round(math.pi / 2.0, 4)

    # Kinematic closing speed along r_rel = (dr, dc): positive means approaching each other
    if euclid > 1e-6:
        closing = round(-((dr * rel_vx + dc * rel_vy) / euclid), 4)
    else:
        closing = 0.0

    v_sq = rel_vx * rel_vx + rel_vy * rel_vy
    if v_sq > 1e-6 and closing > 0.0:
        t_star = max(0.0, min(5.0, -(dr * rel_vx + dc * rel_vy) / v_sq))
        ttc = round(min(15.0, -(dr * rel_vx + dc * rel_vy) / v_sq), 4)
    elif euclid == 0.0:
        t_star = 0.0
        ttc = 0.0
    else:
        t_star = 0.0
        ttc = 15.0
    min_sep = round(math.hypot(dr + rel_vx * t_star, dc + rel_vy * t_star), 4)

    obs_a, free_a, aisle_a, inter_a = _local_geometry(grid, int(robot_a.row), int(robot_a.col))
    obs_b, free_b, aisle_b, inter_b = _local_geometry(grid, int(robot_b.row), int(robot_b.col))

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

    t_denom = max(1, int(tick))
    replan_a = round(float(getattr(robot_a, "replan_count", 0) or 0) / t_denom, 4)
    replan_b = round(float(getattr(robot_b, "replan_count", 0) or 0) / t_denom, 4)

    return {
        "relative_dr": dr,
        "relative_dc": dc,
        "euclidean_distance": euclid,
        "manhattan_distance": manhattan,
        "dir_a_row": da_r,
        "dir_a_col": da_c,
        "dir_b_row": db_r,
        "dir_b_col": db_c,
        "velocity_a": vel_a,
        "velocity_b": vel_b,
        "rel_vx": rel_vx,
        "rel_vy": rel_vy,
        "relative_speed": rel_speed,
        "relative_direction_cosine": cos_rel,
        "relative_heading_angle": heading_angle,
        "closing_speed": closing,
        "estimated_time_to_conflict": max(0.0, ttc),
        "predicted_min_separation": min_sep,
        "local_obstacle_density_a": obs_a,
        "local_obstacle_density_b": obs_b,
        "free_neighbors_a": int(free_a),
        "free_neighbors_b": int(free_b),
        "aisle_width_a": int(aisle_a),
        "aisle_width_b": int(aisle_b),
        "intersection_proximity_a": inter_a,
        "intersection_proximity_b": inter_b,
        "nearby_robots_a": int(near_a),
        "nearby_robots_b": int(near_b),
        "fleet_size": int(fleet_size),
        "congestion_level": congestion,
        "wait_ticks_a": int(getattr(robot_a, "waiting_ticks", 0) or 0),
        "wait_ticks_b": int(getattr(robot_b, "waiting_ticks", 0) or 0),
        "hist_wait_a": int(getattr(robot_a, "total_wait", 0) or 0),
        "hist_wait_b": int(getattr(robot_b, "total_wait", 0) or 0),
        "replan_freq_a": replan_a,
        "replan_freq_b": replan_b,
        "priority_a": int(getattr(robot_a, "priority", 2) or 2),
        "priority_b": int(getattr(robot_b, "priority", 2) or 2),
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
          1 - Cell Conflict
          2 - Head-On Conflict
          3 - Crossing Conflict
          4 - Swap Conflict
    """
    seq_a = _proposed_horizon(robot_a, horizon)
    seq_b = _proposed_horizon(robot_b, horizon)

    for k in range(1, horizon + 1):
        prev_a, cur_a = seq_a[k - 1], seq_a[k]
        prev_b, cur_b = seq_b[k - 1], seq_b[k]

        if cur_a == prev_b and cur_b == prev_a and cur_a != cur_b:
            return 1, 4

        if cur_a == cur_b:
            va = (cur_a[0] - prev_a[0], cur_a[1] - prev_a[1])
            vb = (cur_b[0] - prev_b[0], cur_b[1] - prev_b[1])
            moving_a = va != (0, 0)
            moving_b = vb != (0, 0)

            if moving_a and moving_b:
                dot = va[0] * vb[0] + va[1] * vb[1]
                if dot < 0:
                    return 1, 2
                if dot == 0:
                    return 1, 3
            return 1, 1

    return 0, 0
