"""
advanced_planners.py - Cooperative A* (CA*) and Windowed Hierarchical Cooperative A* (WHCA*).

Complements A*, Dijkstra, Space-Time A*, and CBS in the Research Lab.
"""

from __future__ import annotations
import time

from app.core.grid import Grid
from app.planning.cbs import CBSResult
from app.planning.space_time_astar import (
    space_time_astar,
    VertexReservation,
    EdgeReservation,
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
