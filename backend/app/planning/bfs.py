"""
bfs.py - Breadth-First Search (Educational Baseline Planner).

Purpose:
    Computes the minimum-hop path on the warehouse 2D grid without heuristic
    guidance or edge-cost weighting, serving as an educational baseline alongside
    Dijkstra and A* in the Compare Algorithm Lab.
"""

from __future__ import annotations
from collections import deque
import math
import time

from app.core.grid import Grid
from app.planning.astar import PlanResult, _edge_cost


def bfs(
    grid: Grid,
    start: tuple[int, int],
    goal: tuple[int, int],
    connectivity: int = 4,
) -> PlanResult:
    """
    Run Breadth-First Search on *grid* from *start* to *goal*.

    Returns:
        PlanResult with minimum-hop path, computed edge cost along the path,
        expanded_nodes, explored_cells, runtime_ms, and success flag.
    """
    t0 = time.perf_counter()
    sr, sc = start
    gr, gc = goal

    if start == goal:
        return PlanResult(
            path=[],
            cost=0.0,
            expanded_nodes=0,
            runtime_ms=0.0,
            success=True,
            planner="bfs",
        )

    if not grid.is_traversable(sr, sc) or not grid.is_traversable(gr, gc):
        elapsed = (time.perf_counter() - t0) * 1000
        return PlanResult(
            path=[],
            cost=0.0,
            expanded_nodes=0,
            runtime_ms=elapsed,
            success=False,
            planner="bfs",
        )

    queue: deque[tuple[int, int]] = deque([(sr, sc)])
    came_from: dict[tuple[int, int], tuple[int, int] | None] = {(sr, sc): None}
    expanded = 0
    explored: list[tuple[int, int]] = []

    while queue:
        r, c = queue.popleft()
        expanded += 1
        explored.append((r, c))

        if (r, c) == (gr, gc):
            path: list[tuple[int, int]] = []
            cur: tuple[int, int] | None = (gr, gc)
            while cur is not None and cur != (sr, sc):
                path.append(cur)
                cur = came_from[cur]
            path.reverse()

            total_cost = 0.0
            prev = (sr, sc)
            for nxt in path:
                total_cost += _edge_cost(prev[0], prev[1], nxt[0], nxt[1], grid, (gr, gc))
                prev = nxt

            elapsed = (time.perf_counter() - t0) * 1000
            return PlanResult(
                path=path,
                cost=total_cost,
                expanded_nodes=expanded,
                explored_cells=explored,
                runtime_ms=elapsed,
                success=True,
                planner="bfs",
            )

        for nr, nc in grid.neighbours(r, c, connectivity):
            if (nr, nc) not in came_from:
                came_from[(nr, nc)] = (r, c)
                queue.append((nr, nc))

    elapsed = (time.perf_counter() - t0) * 1000
    return PlanResult(
        path=[],
        cost=math.inf,
        expanded_nodes=expanded,
        explored_cells=explored,
        runtime_ms=elapsed,
        success=False,
        planner="bfs",
    )
