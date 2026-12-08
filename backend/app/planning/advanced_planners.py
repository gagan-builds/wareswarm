"""
advanced_planners.py - D* Lite, Cooperative A* (CA*), and Windowed Hierarchical Cooperative A* (WHCA*).

Complements A*, Dijkstra, BFS, Weighted A*, Space-Time A*, and CBS in the Research Lab.
"""

from __future__ import annotations
import heapq
import math
import time

from app.core.grid import Grid
from app.planning.astar import PlanResult, _edge_cost, heuristic_manhattan
from app.planning.cbs import CBSResult
from app.planning.space_time_astar import (
    space_time_astar,
    VertexReservation,
    EdgeReservation,
)


def dstar_lite(
    grid: Grid,
    start: tuple[int, int],
    goal: tuple[int, int],
    connectivity: int = 4,
) -> PlanResult:
    """
    D* Lite backward-from-goal incremental search on Grid.
    Maintains rhs/g estimates and priority keys (k1, k2) from goal -> start,
    reconstructing the optimal path from start to goal.
    """
    t0 = time.perf_counter()
    sr, sc = start
    gr, gc = goal

    if start == goal:
        return PlanResult(path=[], cost=0.0, expanded_nodes=0, runtime_ms=0.0, success=True, planner="dstar_lite")

    if not grid.is_traversable(sr, sc) or not grid.is_traversable(gr, gc):
        return PlanResult(
            path=[], cost=0.0, expanded_nodes=0,
            runtime_ms=(time.perf_counter() - t0) * 1000, success=False, planner="dstar_lite",
        )

    INF = math.inf
    g: dict[tuple[int, int], float] = {}
    rhs: dict[tuple[int, int], float] = {goal: 0.0}
    open_heap: list[tuple[tuple[float, float], tuple[int, int]]] = []
    open_keys: dict[tuple[int, int], tuple[float, float]] = {}

    def calc_key(s: tuple[int, int]) -> tuple[float, float]:
        val = min(g.get(s, INF), rhs.get(s, INF))
        return (val + heuristic_manhattan(sr, sc, s[0], s[1]), val)

    k0 = calc_key(goal)
    heapq.heappush(open_heap, (k0, goal))
    open_keys[goal] = k0

    expanded = 0
    explored: list[tuple[int, int]] = []

    def update_vertex(u: tuple[int, int]) -> None:
        if u != goal:
            best = INF
            for nr, nc in grid.neighbours(u[0], u[1], connectivity):
                cand = _edge_cost(u[0], u[1], nr, nc, grid, goal) + g.get((nr, nc), INF)
                if cand < best:
                    best = cand
            rhs[u] = best
        open_keys.pop(u, None)
        if g.get(u, INF) != rhs.get(u, INF):
            k = calc_key(u)
            open_keys[u] = k
            heapq.heappush(open_heap, (k, u))

    max_iters = grid.width * grid.height * 6
    while open_heap and expanded < max_iters:
        k_old, u = open_heap[0]
        if u not in open_keys or open_keys[u] != k_old:
            heapq.heappop(open_heap)
            continue
        k_start = calc_key(start)
        if not (k_old < k_start or rhs.get(start, INF) != g.get(start, INF)):
            break

        heapq.heappop(open_heap)
        open_keys.pop(u, None)
        expanded += 1
        explored.append(u)

        g_u = g.get(u, INF)
        rhs_u = rhs.get(u, INF)
        if g_u > rhs_u:
            g[u] = rhs_u
            for pr, pc in grid.neighbours(u[0], u[1], connectivity):
                update_vertex((pr, pc))
        else:
            g[u] = INF
            update_vertex(u)
            for pr, pc in grid.neighbours(u[0], u[1], connectivity):
                update_vertex((pr, pc))

    if g.get(start, INF) == INF:
        return PlanResult(
            path=[], cost=INF, expanded_nodes=expanded, explored_cells=explored,
            runtime_ms=(time.perf_counter() - t0) * 1000, success=False, planner="dstar_lite",
        )

    # Reconstruct forward path from start -> goal using steepest g-descent
    path: list[tuple[int, int]] = []
    cur = start
    visited = {start}
    while cur != goal and len(path) < grid.width * grid.height:
        best_next = None
        best_score = INF
        for nr, nc in grid.neighbours(cur[0], cur[1], connectivity):
            nxt = (nr, nc)
            if nxt in visited and nxt != goal:
                continue
            sc_val = _edge_cost(cur[0], cur[1], nr, nc, grid, goal) + g.get(nxt, INF)
            if sc_val < best_score:
                best_score = sc_val
                best_next = nxt
        if best_next is None:
            break
        path.append(best_next)
        visited.add(best_next)
        cur = best_next

    success = bool(path and path[-1] == goal)
    return PlanResult(
        path=path if success else [],
        cost=g.get(start, INF) if success else INF,
        expanded_nodes=expanded,
        explored_cells=explored,
        runtime_ms=(time.perf_counter() - t0) * 1000,
        success=success,
        planner="dstar_lite",
    )


def cooperative_astar(
    grid: Grid,
    starts: list[tuple[int, int]],
    goals: list[tuple[int, int]],
    connectivity: int = 4,
    max_time: int = 120,
) -> CBSResult:
    """
    Cooperative A* (CA*): Plans agents sequentially in a shared 3D space-time
    reservation table without high-level constraint tree branching.
    """
    t0 = time.perf_counter()
    vr: VertexReservation = set()
    er: EdgeReservation = set()
    paths: list[list[tuple[int, int]]] = []
    expanded = 0

    for s, g in zip(starts, goals):
        res = space_time_astar(
            grid, s, g,
            vertex_reservations=vr,
            edge_reservations=er,
            connectivity=connectivity,
            max_time=max_time,
        )
        expanded += res.expanded_nodes
        if not res.success:
            return CBSResult("cooperative_astar", False, [], 0, 0, 0, expanded, 0, round((time.perf_counter() - t0) * 1000, 3))
        paths.append(res.path)
        prev = s
        for t_idx, cell in enumerate(res.path, start=1):
            vr.add((cell[0], cell[1], t_idx))
            er.add((cell[0], cell[1], prev[0], prev[1], t_idx - 1))
            prev = cell
        for hold_t in range(len(res.path) + 1, max_time + 1):
            vr.add((prev[0], prev[1], hold_t))

    return CBSResult(
        planner="cooperative_astar",
        success=True,
        paths=paths,
        sum_of_costs=sum(len(p) for p in paths),
        makespan=max((len(p) for p in paths), default=0),
        conflicts_resolved=0,
        expanded_nodes=expanded,
        ct_nodes_expanded=len(starts),
        runtime_ms=round((time.perf_counter() - t0) * 1000, 3),
    )


def whca_star(
    grid: Grid,
    starts: list[tuple[int, int]],
    goals: list[tuple[int, int]],
    window: int = 16,
    connectivity: int = 4,
    max_time: int = 120,
) -> CBSResult:
    """
    Windowed Hierarchical Cooperative A* (WHCA*):
    Limits space-time reservations to a receding horizon window W while rotating
    agent priority each window to reduce search overhead and deadlocks.
    """
    t0 = time.perf_counter()
    n = len(starts)
    if n == 0:
        return CBSResult("whca_star", True, [], 0, 0, 0, 0, 0, 0.0)

    positions = list(starts)
    paths: list[list[tuple[int, int]]] = [[] for _ in range(n)]
    total_expanded = 0
    window_rounds = 0

    max_rounds = max(1, (max_time + window - 1) // window)
    for round_idx in range(max_rounds):
        if all(positions[i] == goals[i] for i in range(n)):
            break
        window_rounds += 1
        vr: VertexReservation = set()
        er: EdgeReservation = set()

        # Rotate agent priority order every window
        order = [(i + round_idx) % n for i in range(n)]
        round_segments: dict[int, list[tuple[int, int]]] = {}

        for i in order:
            if positions[i] == goals[i]:
                for t_idx in range(1, window + 1):
                    vr.add((positions[i][0], positions[i][1], t_idx))
                round_segments[i] = []
                continue

            res = space_time_astar(
                grid,
                positions[i],
                goals[i],
                vertex_reservations=vr,
                edge_reservations=er,
                connectivity=connectivity,
                max_time=max_time,
            )
            total_expanded += res.expanded_nodes
            if not res.success:
                return CBSResult("whca_star", False, [], 0, 0, 0, total_expanded, window_rounds, round((time.perf_counter() - t0) * 1000, 3))

            seg = res.path[:window]
            round_segments[i] = seg
            prev = positions[i]
            for t_idx, cell in enumerate(seg, start=1):
                vr.add((cell[0], cell[1], t_idx))
                er.add((cell[0], cell[1], prev[0], prev[1], t_idx - 1))
                prev = cell
            for t_idx in range(len(seg) + 1, window + 1):
                vr.add((prev[0], prev[1], t_idx))

        for i in range(n):
            seg = round_segments.get(i, [])
            if seg:
                paths[i].extend(seg)
                positions[i] = seg[-1]

    solved = all(positions[i] == goals[i] for i in range(n))
    return CBSResult(
        planner="whca_star",
        success=solved,
        paths=paths if solved else [],
        sum_of_costs=sum(len(p) for p in paths) if solved else 0,
        makespan=max((len(p) for p in paths), default=0) if solved else 0,
        conflicts_resolved=window_rounds,
        expanded_nodes=total_expanded,
        ct_nodes_expanded=window_rounds,
        runtime_ms=round((time.perf_counter() - t0) * 1000, 3),
    )
