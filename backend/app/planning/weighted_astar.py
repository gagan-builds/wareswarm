"""
weighted_astar.py - Weighted A* Path Planner.

Purpose:
    Trades guaranteed strict optimality for faster search and fewer expanded nodes
    by inflating the heuristic term: f(n) = g(n) + weight * h(n) (with weight >= 1.0).
"""

from __future__ import annotations
import heapq
import math
import time
from typing import Literal

from app.core.grid import Grid
from app.planning.astar import PlanResult, _HEURISTICS, _edge_cost, heuristic_manhattan


def weighted_astar(
    grid: Grid,
    start: tuple[int, int],
    goal: tuple[int, int],
    heuristic: Literal["manhattan", "euclidean", "octile"] = "manhattan",
    connectivity: int = 4,
    weight: float = 1.5,
) -> PlanResult:
    """
    Run Weighted A* on *grid* from *start* to *goal* with heuristic inflation *weight*.
    """
    t0 = time.perf_counter()
    w = max(1.0, float(weight))
    h_fn = _HEURISTICS.get(heuristic, heuristic_manhattan)
    sr, sc = start
    gr, gc = goal

    if start == goal:
        return PlanResult(
            path=[],
            cost=0.0,
            expanded_nodes=0,
            runtime_ms=0.0,
            success=True,
            planner="weighted_astar",
        )

    if not grid.is_traversable(sr, sc) or not grid.is_traversable(gr, gc):
        elapsed = (time.perf_counter() - t0) * 1000
        return PlanResult(
            path=[],
            cost=0.0,
            expanded_nodes=0,
            runtime_ms=elapsed,
            success=False,
            planner="weighted_astar",
        )

    open_list: list[tuple[float, float, int, int]] = []
    heapq.heappush(open_list, (w * h_fn(sr, sc, gr, gc), 0.0, sr, sc))

    g_cost: dict[tuple[int, int], float] = {(sr, sc): 0.0}
    came_from: dict[tuple[int, int], tuple[int, int] | None] = {(sr, sc): None}
    expanded = 0
    explored: list[tuple[int, int]] = []

    while open_list:
        _, g, r, c = heapq.heappop(open_list)

        if g > g_cost.get((r, c), math.inf):
            continue

        expanded += 1
        explored.append((r, c))

        if (r, c) == (gr, gc):
            path: list[tuple[int, int]] = []
            cur: tuple[int, int] | None = (gr, gc)
            while cur is not None and cur != (sr, sc):
                path.append(cur)
                cur = came_from[cur]
            path.reverse()
            elapsed = (time.perf_counter() - t0) * 1000
            return PlanResult(
                path=path,
                cost=g,
                expanded_nodes=expanded,
                explored_cells=explored,
                runtime_ms=elapsed,
                success=True,
                planner="weighted_astar",
            )

        for nr, nc in grid.neighbours(r, c, connectivity):
            new_g = g + _edge_cost(r, c, nr, nc, grid, (gr, gc))
            if new_g < g_cost.get((nr, nc), math.inf):
                g_cost[(nr, nc)] = new_g
                came_from[(nr, nc)] = (r, c)
                f_new = new_g + w * h_fn(nr, nc, gr, gc)
                heapq.heappush(open_list, (f_new, new_g, nr, nc))

    elapsed = (time.perf_counter() - t0) * 1000
    return PlanResult(
        path=[],
        cost=math.inf,
        expanded_nodes=expanded,
        explored_cells=explored,
        runtime_ms=elapsed,
        success=False,
        planner="weighted_astar",
    )
