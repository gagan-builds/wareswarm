"""
deadlock.py - Deadlock Detection & Resolution via Wait-For Dependency Graphs.

Purpose:
    Identifies circular wait-for dependencies and corridor contention among robots and
    autonomously resolves deadlocks via occupied-aware detours, open-bay pull-overs with
    yield dwell, and BFS transitive chain push-backs that open congested 1-cell aisles.
"""

from __future__ import annotations
from collections import deque
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from app.core.robot import Robot


def build_wait_for_graph(robots: list["Robot"]) -> dict[int, int]:
    """
    Build a wait-for graph as a dict: robot_id -> robot_id_it_waits_for.

    A robot waits for blocker B when its next step path[0] is currently held by B
    (including idle/charging/blocked blockers standing in narrow corridors).
    """
    from app.core.robot import RobotState

    pos_to_robot: dict[tuple[int, int], int] = {
        (r.row, r.col): r.robot_id
        for r in robots
        if r.state != RobotState.DONE
    }

    wait_for: dict[int, int] = {}
    for robot in robots:
        if robot.path and robot.state in (
            RobotState.WAITING,
            RobotState.MOVING_TO_PICKUP,
            RobotState.MOVING_TO_DROPOFF,
            RobotState.CARRYING,
            RobotState.REPLANNING,
        ):
            next_cell = robot.path[0]
            blocking_id = pos_to_robot.get(next_cell)
            if blocking_id is not None and blocking_id != robot.robot_id:
                wait_for[robot.robot_id] = blocking_id

    return wait_for


def find_cycles(wait_for: dict[int, int]) -> list[list[int]]:
    """
    Find all simple cycles in the wait-for graph using bounded DFS.
    Returns a list of cycles; each cycle is a list of robot IDs.
    """
    WHITE, GRAY, BLACK = 0, 1, 2
    color: dict[int, int] = {rid: WHITE for rid in wait_for}
    parent: dict[int, int | None] = {rid: None for rid in wait_for}
    cycles: list[list[int]] = []
    visited_cycles: set[frozenset] = set()

    def dfs(v: int) -> None:
        color[v] = GRAY
        neighbour = wait_for.get(v)
        if neighbour is not None:
            if neighbour not in color:
                color[neighbour] = WHITE
                parent[neighbour] = None
            if color[neighbour] == GRAY:
                cycle = [neighbour]
                cur: int | None = v
                guard = 0
                while cur is not None and cur != neighbour and guard <= len(wait_for) + 2:
                    cycle.append(cur)
                    cur = parent.get(cur)
                    guard += 1
                cycle.reverse()
                key = frozenset(cycle)
                if key not in visited_cycles:
                    visited_cycles.add(key)
                    cycles.append(cycle)
            elif color[neighbour] == WHITE:
                parent[neighbour] = v
                dfs(neighbour)
        color[v] = BLACK

    for node in list(wait_for.keys()):
        if color.get(node, WHITE) == WHITE:
            dfs(node)

    return cycles


def find_accessible_passing_bay(
    robot: "Robot",
    grid,
    occupied_cells: set[tuple[int, int]],
    forbidden_cells: set[tuple[int, int]],
    preferred_bays: set[tuple[int, int]] | None = None,
    max_depth: int = 6,
) -> dict | None:
    """
    Search for an accessible passing bay or open siding cell reachable from *robot*
    without passing through *occupied_cells* or *forbidden_cells*.

    Returns {"bay": (r, c), "escape_path": [(r1, c1), ...], "explored": int} or None.
    """
    start = (robot.row, robot.col)
    q = deque([start])
    parent: dict[tuple[int, int], tuple[int, int] | None] = {start: None}
    depth: dict[tuple[int, int], int] = {start: 0}
    explored = 0
    pref = preferred_bays or set()

    # Check preferred passing bays first if reachable within max_depth
    best_fallback: tuple[int, int] | None = None
    best_preferred: tuple[int, int] | None = None

    while q:
        r, c = q.popleft()
        explored += 1
        d = depth[(r, c)]
        if d >= max_depth:
            continue

        nbrs = list(grid.neighbours(r, c, 4))
        # Prefer designated passing bays first, then higher-degree open cells
        nbrs.sort(
            key=lambda p: (
                1 if p in pref else 0,
                len(list(grid.neighbours(p[0], p[1], 4))),
            ),
            reverse=True,
        )

        for nr, nc in nbrs:
            cell = (nr, nc)
            if cell in parent or cell in occupied_cells or cell in forbidden_cells:
                continue
            parent[cell] = (r, c)
            depth[cell] = d + 1

            if cell in pref:
                best_preferred = cell
                break

            # Open siding / cell off the same narrow row/col
            if best_fallback is None and (nr != robot.row or d >= 1):
                best_fallback = cell

            q.append(cell)

        if best_preferred is not None:
            break

    target = best_preferred or best_fallback
    if target is None:
        return None

    escape_path: list[tuple[int, int]] = []
    cur: tuple[int, int] | None = target
    while cur is not None and cur != start:
        escape_path.append(cur)
        cur = parent.get(cur)
    escape_path.reverse()

    if not escape_path:
        return None

    return {
        "bay": target,
        "escape_path": escape_path,
        "explored": explored,
    }


def _find_push_chain(
    start_robot: "Robot",
    grid,
    pos_to_robot: dict[tuple[int, int], "Robot"],
    reserved_cells: set[tuple[int, int]],
    forbidden_cells: set[tuple[int, int]],
    max_depth: int = 8,
) -> list[tuple["Robot", tuple[int, int]]] | None:
    """
    BFS through adjacent movable robots to find a nearby free pocket cell, returning
    ordered shift steps [(robot, target_cell), ...] tail-first so an open siding
    or adjacent aisle clears the jammed core without colliding.
    """
    from app.core.robot import RobotState

    start_pos = (start_robot.row, start_robot.col)
    q = deque([start_pos])
    parent_cell: dict[tuple[int, int], tuple[int, int] | None] = {start_pos: None}
    depth_map: dict[tuple[int, int], int] = {start_pos: 0}

    free_dest: tuple[int, int] | None = None

    while q:
        r, c = q.popleft()
        d = depth_map[(r, c)]
        if d >= max_depth:
            continue

        # Sort neighbours preferring open bays (higher walkable degree)
        nbrs = list(grid.neighbours(r, c, 4))
        nbrs.sort(key=lambda p: len(list(grid.neighbours(p[0], p[1], 4))), reverse=True)

        for nr, nc in nbrs:
            cell = (nr, nc)
            if cell in parent_cell or cell in forbidden_cells:
                continue

            if cell not in pos_to_robot and cell not in reserved_cells:
                parent_cell[cell] = (r, c)
                free_dest = cell
                break

            blocker = pos_to_robot.get(cell)
            if blocker is None:
                continue
            if blocker.failed or getattr(blocker, "battery_depleted", False):
                continue
            if blocker.state == RobotState.CHARGING:
                continue

            parent_cell[cell] = (r, c)
            depth_map[cell] = d + 1
            q.append(cell)

        if free_dest is not None:
            break

    if free_dest is None:
        return None

    # Walk backwards from free_dest to build shifts tail-first: [(tail_robot, free_dest), ...]
    shifts: list[tuple["Robot", tuple[int, int]]] = []
    cur: tuple[int, int] | None = free_dest
    while cur is not None:
        prev = parent_cell.get(cur)
        if prev is None:
            break
        mover = pos_to_robot.get(prev)
        if mover is not None:
            shifts.append((mover, cur))
        cur = prev
    return shifts


def detect_and_resolve_deadlocks(
    robots: list["Robot"],
    grid,
    tick: int,
) -> list[dict]:
    """
    Detect cycles and multi-robot corridor contention among *robots* and resolve
    them using occupied-aware detours, pull-over bays with yield dwell, and
    transitive chain shifts that clear single-cell bottlenecks.
    """
    from app.core.robot import RobotState
    from app.swarm.priority import compute_priority
    from app.planning.replanner import replan

    wait_for = build_wait_for_graph(robots)
    cycles = find_cycles(wait_for)
    events: list[dict] = []

    robot_map: dict[int, "Robot"] = {r.robot_id: r for r in robots}
    pos_to_robot: dict[tuple[int, int], "Robot"] = {(r.row, r.col): r for r in robots}
    visited_groups: set[frozenset] = {frozenset(c) for c in cycles}

    # Catch bottleneck contention where a robot has waited >= 2 ticks for another agent
    stuck_robots = [r for r in robots if r.waiting_ticks >= 2 and r.path]
    for r in stuck_robots:
        blocker_id = wait_for.get(r.robot_id)
        if blocker_id is not None and blocker_id in robot_map:
            group = frozenset([r.robot_id, blocker_id])
            if group not in visited_groups:
                visited_groups.add(group)
                cycles.append([r.robot_id, blocker_id])

    reserved_pullovers: set[tuple[int, int]] = set(pos_to_robot.keys())
    already_adjusted: set[int] = set()

    for cycle in cycles:
        cycle_robots = [robot_map[rid] for rid in cycle if rid in robot_map]
        if len(cycle_robots) < 2:
            continue

        # Prefer active non-idle agents with a goal as the leader over idle stationary blockers
        cycle_robots.sort(
            key=lambda rb: (1 if rb.goal else 0, compute_priority(rb)),
            reverse=True,
        )
        leader = cycle_robots[0]
        blocked_robots = [r for r in cycle_robots[1:] if r.robot_id not in already_adjusted]
        if not blocked_robots:
            continue

        leader_pos = (leader.row, leader.col)
        contested_cell = leader.path[0] if leader.path else leader_pos
        cluster_cells = {(r.row, r.col) for r in cycle_robots}

        for robot in blocked_robots:
            if robot.failed or getattr(robot, "battery_depleted", False):
                continue

            robot_pos = (robot.row, robot.col)
            resolved = False

            # Strategy A: Occupied-aware detour avoiding leader AND currently occupied neighbours
            if robot.goal:
                avoid = (reserved_pullovers - {robot_pos}) | {leader_pos, contested_cell}
                detour = replan(
                    grid, robot_pos, robot.goal,
                    penalised_cells=avoid,
                )
                if (
                    detour.success
                    and detour.path
                    and detour.path[0] not in reserved_pullovers
                    and detour.path[0] not in (leader_pos, contested_cell)
                ):
                    reserved_pullovers.add(detour.path[0])
                    robot.set_path(detour.path, robot.goal)
                    robot.waiting_ticks = 0
                    robot.state = (
                        RobotState.MOVING_TO_PICKUP
                        if not robot.carrying_task else RobotState.MOVING_TO_DROPOFF
                    )
                    already_adjusted.add(robot.robot_id)
                    resolved = True

            # Strategy B: Step aside to highest-degree adjacent free pocket + dwell tick
            if not resolved:
                candidates = [
                    (nr, nc)
                    for nr, nc in grid.neighbours(robot.row, robot.col, 4)
                    if (nr, nc) not in reserved_pullovers and (nr, nc) not in (leader_pos, contested_cell)
                ]
                if candidates:
                    candidates.sort(
                        key=lambda p: len(list(grid.neighbours(p[0], p[1], 4))),
                        reverse=True,
                    )
                    pullover = candidates[0]
                    reserved_pullovers.add(pullover)
                    after_pullover = (
                        replan(
                            grid,
                            pullover,
                            robot.goal,
                            penalised_cells=cluster_cells | {leader_pos, contested_cell},
                        )
                        if robot.goal else None
                    )
                    # Hold 1 dwell tick at pullover so opposing platoon clears the chokepoint
                    if after_pullover and after_pullover.success and after_pullover.path:
                        robot.set_path([pullover, pullover] + after_pullover.path, robot.goal)
                    else:
                        robot.path = [pullover]
                        if robot.goal:
                            robot.needs_replan = True
                    robot.waiting_ticks = 0
                    robot.state = (
                        RobotState.MOVING_TO_PICKUP
                        if not robot.carrying_task else RobotState.MOVING_TO_DROPOFF
                    )
                    already_adjusted.add(robot.robot_id)
                    resolved = True

            # Strategy C: Transitive BFS push-back wave when 1-hop neighbors are all plugged
            if not resolved:
                chain = _find_push_chain(
                    start_robot=robot,
                    grid=grid,
                    pos_to_robot=pos_to_robot,
                    reserved_cells=reserved_pullovers,
                    forbidden_cells={leader_pos, contested_cell},
                    max_depth=8,
                )
                if chain:
                    # Last cell in chain[0][1] is the newly claimed open siding
                    reserved_pullovers.add(chain[0][1])
                    for mover, target_cell in chain:
                        if mover.robot_id in already_adjusted:
                            continue
                        if mover.goal:
                            after_shift = replan(
                                grid,
                                target_cell,
                                mover.goal,
                                penalised_cells={leader_pos, contested_cell, (mover.row, mover.col)},
                            )
                            if after_shift.success and after_shift.path:
                                mover.set_path([target_cell, target_cell] + after_shift.path, mover.goal)
                            else:
                                mover.set_path([target_cell], mover.goal)
                                mover.needs_replan = True
                            mover.state = (
                                RobotState.MOVING_TO_PICKUP
                                if not mover.carrying_task else RobotState.MOVING_TO_DROPOFF
                            )
                        else:
                            # Idle corridor blocker steps into pocket and returns to idle
                            mover.set_path([target_cell], target_cell)
                            mover.state = RobotState.MOVING_TO_DROPOFF
                        mover.waiting_ticks = 0
                        already_adjusted.add(mover.robot_id)
                    resolved = True

            if not resolved:
                robot.needs_replan = True
                robot.waiting_ticks = 0

        events.append({
            "type": "deadlock_resolved",
            "tick": tick,
            "cycle": [r.robot_id for r in cycle_robots],
            "leader": leader.robot_id,
            "unblocked": [r.robot_id for r in blocked_robots],
        })

    return events
