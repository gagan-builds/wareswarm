"""adaptive.py - AI-Assisted Risk- & Congestion-Aware Adaptive A* and Adaptive Dijkstra Planners."""

from __future__ import annotations

import heapq
import math
import time
from dataclasses import dataclass, field
from typing import Literal

from app.core.grid import Grid
from app.planning.astar import (
    PlanResult,
    _edge_cost,
    heuristic_euclidean,
    heuristic_manhattan,
    heuristic_octile,
    record_search_step,
)

_HEURISTICS = {
    "manhattan": heuristic_manhattan,
    "euclidean": heuristic_euclidean,
    "octile": heuristic_octile,
}


@dataclass
class AdaptiveCostField:
    """
    Spatio-temporal penalty field derived dynamically from active ML conflict predictions,
    local congestion density, and future space-time reservations.
    All penalties are guaranteed >= 0.0 so base costs remain strictly non-negative.
    """

    risk_cells: dict[tuple[int, int], float] = field(default_factory=dict)
    congestion_cells: dict[tuple[int, int], float] = field(default_factory=dict)
    time_reservations: set[tuple[int, int, int]] = field(default_factory=set)
    risk_weight: float = 2.8
    congestion_weight: float = 1.4
    reservation_weight: float = 1.2


def build_adaptive_cost_field(
    grid: Grid,
    robots: list,
    self_robot_id: int,
    ml_predictions: list[dict],
    vertex_reservations: set[tuple[int, int, int]] | None = None,
    current_tick: int = 0,
    horizon: int = 6,
) -> AdaptiveCostField:
    """
    Construct a localized non-constant risk & congestion field for a specific robot's replan.
    Avoids applying uniform global penalties; penalizes predicted conflict zones and partner trajectories.
    """
    risk_cells: dict[tuple[int, int], float] = {}
    cong_cells: dict[tuple[int, int], float] = {}

    # 1. Local ML-predicted conflict zones & conflicting partner corridor rays
    for pred in ml_predictions:
        ra_id = pred.get("robot_a_id")
        rb_id = pred.get("robot_b_id")
        prob = float(pred.get("conflict_probability", 0.0))
        if prob < 0.25:
            continue
        involves_self = (ra_id == self_robot_id or rb_id == self_robot_id)
        weight_scale = prob if involves_self else prob * 0.45

        cc = pred.get("estimated_conflict_cell")
        if cc and len(cc) == 2:
            cr, cc_col = int(cc[0]), int(cc[1])
            for dr in (-1, 0, 1):
                for dc in (-1, 0, 1):
                    rr, rc = cr + dr, cc_col + dc
                    if grid.in_bounds(rr, rc) and grid.is_traversable(rr, rc):
                        decay = 1.0 / (1.0 + abs(dr) + abs(dc))
                        risk_cells[(rr, rc)] = risk_cells.get((rr, rc), 0.0) + weight_scale * decay

        partner_id = (rb_id if ra_id == self_robot_id else ra_id) if involves_self else None
        if partner_id is not None:
            partner = next((x for x in robots if x.robot_id == partner_id), None)
            if partner and getattr(partner, "path", None):
                for step_idx, cell in enumerate(partner.path[:horizon]):
                    cr2, cc2 = int(cell[0]), int(cell[1])
                    step_decay = 1.0 / (1.0 + 0.35 * step_idx)
                    risk_cells[(cr2, cc2)] = risk_cells.get((cr2, cc2), 0.0) + weight_scale * step_decay

    # 2. Local dynamic robot congestion & stalled robot spillover
    for other in robots:
        if other.robot_id == self_robot_id:
            continue
        base_load = 1.0 if getattr(other, "waiting_ticks", 0) > 0 or getattr(other, "failed", False) else 0.4
        orow, ocol = int(other.row), int(other.col)
        for dr in (-1, 0, 1):
            for dc in (-1, 0, 1):
                rr, rc = orow + dr, ocol + dc
                if grid.in_bounds(rr, rc) and grid.is_traversable(rr, rc):
                    d = abs(dr) + abs(dc)
                    cong_cells[(rr, rc)] = cong_cells.get((rr, rc), 0.0) + (base_load / (1.0 + d))

    return AdaptiveCostField(
        risk_cells=risk_cells,
        congestion_cells=cong_cells,
        time_reservations=vertex_reservations or set(),
    )


def _adaptive_step_cost(
    r1: int,
    c1: int,
    r2: int,
    c2: int,
    step_num: int,
    start_time: int,
    grid: Grid,
    goal: tuple[int, int],
    cost_field: AdaptiveCostField | None,
) -> float:
    """
    Compute shared non-negative adaptive edge cost used identically by AI-Assisted A* and AI-Assisted Dijkstra:
      Edge Cost = Base Movement Cost + Conflict Risk Penalty + Congestion Penalty + Reservation Delay Penalty
    """
    base = _edge_cost(r1, c1, r2, c2, grid, goal)
    if cost_field is None:
        return base

    risk_pen = max(0.0, min(6.0, cost_field.risk_weight * cost_field.risk_cells.get((r2, c2), 0.0)))
    cong_pen = max(0.0, min(3.0, cost_field.congestion_weight * cost_field.congestion_cells.get((r2, c2), 0.0)))
    t_arrival = start_time + step_num
    res_pen = cost_field.reservation_weight if (r2, c2, t_arrival) in cost_field.time_reservations else 0.0
    return base + risk_pen + cong_pen + res_pen


def ai_astar(
    grid: Grid,
    start: tuple[int, int],
    goal: tuple[int, int],
    cost_field: AdaptiveCostField | None = None,
    start_time: int = 0,
    heuristic: Literal["manhattan", "euclidean", "octile"] = "manhattan",
    connectivity: int = 4,
    record_trace: bool = False,
    max_trace_steps: int = 240,
) -> PlanResult:
    """
    AI-Assisted Adaptive A*: f(n) = g_adaptive(n) + h(n), combining admissible distance
    heuristic h(n) with time-aware predicted conflict, congestion, and reservation penalties.
    """
    t0 = time.perf_counter()
    h_fn = _HEURISTICS.get(heuristic, heuristic_manhattan)
    sr, sc = start
    gr, gc = goal

    if start == goal:
        return PlanResult(path=[], cost=0.0, expanded_nodes=0, runtime_ms=0.0, success=True, planner="ai_astar")
    if not grid.is_traversable(sr, sc) or not grid.is_traversable(gr, gc):
        return PlanResult(path=[], cost=0.0, expanded_nodes=0, runtime_ms=(time.perf_counter() - t0) * 1000.0, success=False, planner="ai_astar")

    open_list: list[tuple[float, float, int, int, int]] = []
    heapq.heappush(open_list, (h_fn(sr, sc, gr, gc), 0.0, 0, sr, sc))
    g_cost: dict[tuple[int, int], float] = {(sr, sc): 0.0}
    came_from: dict[tuple[int, int], tuple[int, int] | None] = {(sr, sc): None}

    expanded = 0
    explored: list[tuple[int, int]] = []
    closed_set: set[tuple[int, int]] = set()
    search_trace: list[dict] = []
    trace_overhead_ms = 0.0

    while open_list:
        f_val, g, step_num, r, c = heapq.heappop(open_list)
        if g > g_cost.get((r, c), math.inf):
            continue
        expanded += 1
        explored.append((r, c))
        closed_set.add((r, c))
        is_goal = (r, c) == (gr, gc)

        if record_trace and len(search_trace) < max_trace_steps:
            trace_overhead_ms += record_search_step(
                search_trace,
                expanded,
                (r, c),
                came_from.get((r, c)),
                g,
                f_val - g,
                f_val,
                [(item[3], item[4]) for item in open_list],
                closed_set,
                goal_reached=is_goal,
            )

        if is_goal:
            path: list[tuple[int, int]] = []
            cur: tuple[int, int] | None = (gr, gc)
            while cur is not None and cur != (sr, sc):
                path.append(cur)
                cur = came_from[cur]
            path.reverse()
            elapsed = (time.perf_counter() - t0) * 1000.0
            return PlanResult(
                path=path,
                cost=g,
                expanded_nodes=expanded,
                explored_cells=explored,
                runtime_ms=max(0.0, elapsed - trace_overhead_ms),
                success=True,
                planner="ai_astar",
                search_trace=search_trace,
                trace_overhead_ms=round(trace_overhead_ms, 4),
            )

        next_step = step_num + 1
        for nr, nc in grid.neighbours(r, c, connectivity):
            step_c = _adaptive_step_cost(r, c, nr, nc, next_step, start_time, grid, (gr, gc), cost_field)
            new_g = g + step_c
            if new_g < g_cost.get((nr, nc), math.inf):
                g_cost[(nr, nc)] = new_g
                came_from[(nr, nc)] = (r, c)
                f_new = new_g + h_fn(nr, nc, gr, gc)
                heapq.heappush(open_list, (f_new, new_g, next_step, nr, nc))

    return PlanResult(
        path=[],
        cost=math.inf,
        expanded_nodes=expanded,
        explored_cells=explored,
        runtime_ms=(time.perf_counter() - t0) * 1000.0,
        success=False,
        planner="ai_astar",
    )


def ai_dijkstra(
    grid: Grid,
    start: tuple[int, int],
    goal: tuple[int, int],
    cost_field: AdaptiveCostField | None = None,
    start_time: int = 0,
    connectivity: int = 4,
    record_trace: bool = False,
    max_trace_steps: int = 240,
) -> PlanResult:
    """
    AI-Assisted Adaptive Dijkstra: uninformed uniform-cost search using exact same
    non-negative adaptive edge costs (risk + congestion + reservation), with NO heuristic.
    """
    t0 = time.perf_counter()
    sr, sc = start
    gr, gc = goal

    if start == goal:
        return PlanResult(path=[], cost=0.0, expanded_nodes=0, runtime_ms=0.0, success=True, planner="ai_dijkstra")
    if not grid.is_traversable(sr, sc) or not grid.is_traversable(gr, gc):
        return PlanResult(path=[], cost=0.0, expanded_nodes=0, runtime_ms=(time.perf_counter() - t0) * 1000.0, success=False, planner="ai_dijkstra")

    open_list: list[tuple[float, int, int, int]] = []
    heapq.heappush(open_list, (0.0, 0, sr, sc))
    g_cost: dict[tuple[int, int], float] = {(sr, sc): 0.0}
    came_from: dict[tuple[int, int], tuple[int, int] | None] = {(sr, sc): None}

    expanded = 0
    explored: list[tuple[int, int]] = []
    closed_set: set[tuple[int, int]] = set()
    search_trace: list[dict] = []
    trace_overhead_ms = 0.0

    while open_list:
        g, step_num, r, c = heapq.heappop(open_list)
        if g > g_cost.get((r, c), math.inf):
            continue
        expanded += 1
        explored.append((r, c))
        closed_set.add((r, c))
        is_goal = (r, c) == (gr, gc)

        if record_trace and len(search_trace) < max_trace_steps:
            trace_overhead_ms += record_search_step(
                search_trace,
                expanded,
                (r, c),
                came_from.get((r, c)),
                g,
                0.0,
                g,
                [(item[2], item[3]) for item in open_list],
                closed_set,
                goal_reached=is_goal,
            )

        if is_goal:
            path: list[tuple[int, int]] = []
            cur: tuple[int, int] | None = (gr, gc)
            while cur is not None and cur != (sr, sc):
                path.append(cur)
                cur = came_from[cur]
            path.reverse()
            elapsed = (time.perf_counter() - t0) * 1000.0
            return PlanResult(
                path=path,
                cost=g,
                expanded_nodes=expanded,
                explored_cells=explored,
                runtime_ms=max(0.0, elapsed - trace_overhead_ms),
                success=True,
                planner="ai_dijkstra",
                search_trace=search_trace,
                trace_overhead_ms=round(trace_overhead_ms, 4),
            )

        next_step = step_num + 1
        for nr, nc in grid.neighbours(r, c, connectivity):
            step_c = _adaptive_step_cost(r, c, nr, nc, next_step, start_time, grid, (gr, gc), cost_field)
            new_g = g + step_c
            if new_g < g_cost.get((nr, nc), math.inf):
                g_cost[(nr, nc)] = new_g
                came_from[(nr, nc)] = (r, c)
                heapq.heappush(open_list, (new_g, next_step, nr, nc))

    return PlanResult(
        path=[],
        cost=math.inf,
        expanded_nodes=expanded,
        explored_cells=explored,
        runtime_ms=(time.perf_counter() - t0) * 1000.0,
        success=False,
        planner="ai_dijkstra",
    )
