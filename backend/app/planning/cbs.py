"""
cbs.py - Conflict-Based Search (CBS) Multi-Agent Pathfinding Solver.

Purpose:
    Two-level optimal MAPF solver for the WareSwarm Algorithm Research Lab.
    High level searches a Constraint Tree (CT) resolving vertex and edge (swap)
    conflicts between agents; low level uses Space-Time A* subject to per-agent
    space-time constraints.
"""

from __future__ import annotations
import heapq
import time
from dataclasses import dataclass, field

from app.core.grid import Grid
from app.planning.space_time_astar import (
    space_time_astar,
    VertexReservation,
    EdgeReservation,
)


@dataclass
class CBSResult:
    """Result returned by Conflict-Based Search and Prioritized MAPF baseline."""
    planner: str
    success: bool
    paths: list[list[tuple[int, int]]]
    sum_of_costs: int
    makespan: int
    conflicts_resolved: int
    expanded_nodes: int
    ct_nodes_expanded: int
    runtime_ms: float


@dataclass(order=True)
class _CTNode:
    cost: int
    seq: int
    constraints: dict[int, tuple[VertexReservation, EdgeReservation]] = field(compare=False)
    paths: list[list[tuple[int, int]]] = field(compare=False)


def _pos_at(start: tuple[int, int], path: list[tuple[int, int]], t: int) -> tuple[int, int]:
    """Return agent's position at tick t (staying at goal once arrived)."""
    if t == 0 or not path:
        return start
    idx = t - 1
    if idx < len(path):
        return path[idx]
    return path[-1]


def _find_first_conflict(
    starts: list[tuple[int, int]],
    paths: list[list[tuple[int, int]]],
) -> tuple[str, int, int, tuple[int, int], tuple[int, int], int] | None:
    """
    Detect earliest vertex or edge (swap) conflict across all agent pairs.
    Returns ('vertex', i, j, pos, pos, t) or ('edge', i, j, pos_i_next, pos_j_next, t) or None.
    """
    max_t = max((len(p) for p in paths), default=0)
    n = len(starts)
    for t in range(1, max_t + 1):
        for i in range(n):
            pi_prev = _pos_at(starts[i], paths[i], t - 1)
            pi_curr = _pos_at(starts[i], paths[i], t)
            for j in range(i + 1, n):
                pj_prev = _pos_at(starts[j], paths[j], t - 1)
                pj_curr = _pos_at(starts[j], paths[j], t)
                if pi_curr == pj_curr:
                    return ("vertex", i, j, pi_curr, pj_curr, t)
                if pi_curr == pj_prev and pj_curr == pi_prev:
                    return ("edge", i, j, pi_curr, pj_curr, t)
    return None


def solve_cbs(
    grid: Grid,
    starts: list[tuple[int, int]],
    goals: list[tuple[int, int]],
    connectivity: int = 4,
    max_time: int = 120,
    max_ct_nodes: int = 250,
    timeout_s: float = 3.0,
) -> CBSResult:
    """
    Run Conflict-Based Search (CBS) for a set of (start, goal) agent pairs.
    """
    t0 = time.perf_counter()
    n = len(starts)
    if n == 0:
        return CBSResult("cbs", True, [], 0, 0, 0, 0, 0, 0.0)

    low_level_expanded = 0
    initial_constraints: dict[int, tuple[VertexReservation, EdgeReservation]] = {
        i: (set(), set()) for i in range(n)
    }
    initial_paths: list[list[tuple[int, int]]] = []

    for i in range(n):
        res = space_time_astar(
            grid, starts[i], goals[i],
            connectivity=connectivity, max_time=max_time,
        )
        low_level_expanded += res.expanded_nodes
        if not res.success:
            return CBSResult(
                "cbs", False, [], 0, 0, 0, low_level_expanded, 0,
                round((time.perf_counter() - t0) * 1000, 3),
            )
        initial_paths.append(res.path)

    seq = 0
    root = _CTNode(
        cost=sum(len(p) for p in initial_paths),
        seq=seq,
        constraints=initial_constraints,
        paths=initial_paths,
    )
    open_ct: list[_CTNode] = [root]
    ct_expanded = 0
    conflicts_resolved = 0

    while open_ct and ct_expanded < max_ct_nodes:
        if time.perf_counter() - t0 > timeout_s:
            break
        node = heapq.heappop(open_ct)
        ct_expanded += 1

        conflict = _find_first_conflict(starts, node.paths)
        if conflict is None:
            makespan = max((len(p) for p in node.paths), default=0)
            return CBSResult(
                planner="cbs",
                success=True,
                paths=node.paths,
                sum_of_costs=node.cost,
                makespan=makespan,
                conflicts_resolved=conflicts_resolved,
                expanded_nodes=low_level_expanded,
                ct_nodes_expanded=ct_expanded,
                runtime_ms=round((time.perf_counter() - t0) * 1000, 3),
            )

        ctype, i, j, pos_i, pos_j, t = conflict
        conflicts_resolved += 1

        for agent, forbidden_cell, prev_cell in (
            (i, pos_i, _pos_at(starts[i], node.paths[i], t - 1)),
            (j, pos_j, _pos_at(starts[j], node.paths[j], t - 1)),
        ):
            new_constraints = {
                k: (set(v[0]), set(v[1])) for k, v in node.constraints.items()
            }
            vr, er = new_constraints[agent]
            if ctype == "vertex":
                vr.add((forbidden_cell[0], forbidden_cell[1], t))
            else:
                # space_time_astar checks (nr, nc, r, c, t) in er to forbid (r,c)->(nr,nc) at tick t
                er.add((forbidden_cell[0], forbidden_cell[1], prev_cell[0], prev_cell[1], t - 1))

            res = space_time_astar(
                grid,
                starts[agent],
                goals[agent],
                vertex_reservations=vr,
                edge_reservations=er,
                connectivity=connectivity,
                max_time=max_time,
            )
            low_level_expanded += res.expanded_nodes
            if not res.success:
                continue

            new_paths = list(node.paths)
            new_paths[agent] = res.path
            seq += 1
            heapq.heappush(
                open_ct,
                _CTNode(
                    cost=sum(len(p) for p in new_paths),
                    seq=seq,
                    constraints=new_constraints,
                    paths=new_paths,
                ),
            )

    return CBSResult(
        planner="cbs",
        success=False,
        paths=[],
        sum_of_costs=0,
        makespan=0,
        conflicts_resolved=conflicts_resolved,
        expanded_nodes=low_level_expanded,
        ct_nodes_expanded=ct_expanded,
        runtime_ms=round((time.perf_counter() - t0) * 1000, 3),
    )


def solve_prioritized_planning(
    grid: Grid,
    starts: list[tuple[int, int]],
    goals: list[tuple[int, int]],
    connectivity: int = 4,
    max_time: int = 120,
) -> CBSResult:
    """
    Fast prioritized Space-Time A* baseline for direct comparison with CBS.
    """
    t0 = time.perf_counter()
    vr: VertexReservation = set()
    er: EdgeReservation = set()
    paths: list[list[tuple[int, int]]] = []
    expanded = 0

    for i, (s, g) in enumerate(zip(starts, goals)):
        res = space_time_astar(
            grid, s, g,
            vertex_reservations=vr,
            edge_reservations=er,
            connectivity=connectivity,
            max_time=max_time,
        )
        expanded += res.expanded_nodes
        if not res.success:
            return CBSResult(
                "prioritized_sta", False, [], 0, 0, 0, expanded, 1,
                round((time.perf_counter() - t0) * 1000, 3),
            )
        paths.append(res.path)
        prev = s
        for t_idx, cell in enumerate(res.path, start=1):
            vr.add((cell[0], cell[1], t_idx))
            er.add((cell[0], cell[1], prev[0], prev[1], t_idx - 1))
            prev = cell
        # Hold goal briefly so later agents don't collide at arrival
        for hold_t in range(len(res.path) + 1, max_time + 1):
            vr.add((prev[0], prev[1], hold_t))

    soc = sum(len(p) for p in paths)
    makespan = max((len(p) for p in paths), default=0)
    return CBSResult(
        planner="prioritized_sta",
        success=True,
        paths=paths,
        sum_of_costs=soc,
        makespan=makespan,
        conflicts_resolved=0,
        expanded_nodes=expanded,
        ct_nodes_expanded=1,
        runtime_ms=round((time.perf_counter() - t0) * 1000, 3),
    )
