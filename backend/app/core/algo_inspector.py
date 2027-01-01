"""
algo_inspector.py - Reviewed Allowlist of Algorithm Excerpts & Structured Trace Builder.

Exposes only curated, read-only algorithm excerpts from WareSwarm's planning,
coordination, deadlock recovery, and ML modules along with live runtime trace
events (never arbitrary server files, secrets, or environment variables).
"""

from __future__ import annotations
from typing import Any


ALGORITHM_CATALOG: dict[str, dict[str, Any]] = {
    "astar": {
        "id": "astar",
        "label": "A* Search",
        "source_file": "app/planning/astar.py",
        "function": "astar()",
        "start_line": 146,
        "code": [
            "while open_list:",
            "    f, g, r, c = heapq.heappop(open_list)",
            "    if g > g_cost.get((r, c), math.inf):",
            "        continue",
            "    expanded += 1",
            "    explored.append((r, c))",
            "    if (r, c) == (gr, gc):",
            "        return PlanResult(path=reconstruct(came_from), cost=g, expanded_nodes=expanded)",
            "    for nr, nc in grid.neighbours(r, c, connectivity):",
            "        new_g = g + _edge_cost(r, c, nr, nc, grid, (gr, gc))",
            "        if new_g < g_cost.get((nr, nc), math.inf):",
            "            g_cost[(nr, nc)] = new_g",
            "            came_from[(nr, nc)] = (r, c)",
            "            f_new = new_g + h_fn(nr, nc, gr, gc)",
            "            heapq.heappush(open_list, (f_new, new_g, nr, nc))",
        ],
        "branches": {
            "goal_reached": [7, 8],
            "relax_neighbor": [10, 15],
            "no_path": [1, 6],
        },
    },
    "dijkstra": {
        "id": "dijkstra",
        "label": "Dijkstra Search",
        "source_file": "app/planning/dijkstra.py",
        "function": "dijkstra()",
        "start_line": 71,
        "code": [
            "while open_list:",
            "    g, r, c = heapq.heappop(open_list)",
            "    if g > g_cost.get((r, c), math.inf):",
            "        continue",
            "    expanded += 1",
            "    explored.append((r, c))",
            "    if (r, c) == (gr, gc):",
            "        return PlanResult(path=reconstruct(came_from), cost=g, expanded_nodes=expanded)",
            "    for nr, nc in grid.neighbours(r, c, connectivity):",
            "        new_g = g + _edge_cost(r, c, nr, nc, grid, (gr, gc))",
            "        if new_g < g_cost.get((nr, nc), math.inf):",
            "            g_cost[(nr, nc)] = new_g",
            "            came_from[(nr, nc)] = (r, c)",
            "            heapq.heappush(open_list, (new_g, nr, nc))",
        ],
        "branches": {
            "goal_reached": [7, 8],
            "relax_neighbor": [10, 14],
            "no_path": [1, 6],
        },
    },
    "wait_for_graph": {
        "id": "wait_for_graph",
        "label": "Wait-for Graph",
        "source_file": "app/swarm/deadlock.py",
        "function": "build_wait_for_graph()",
        "start_line": 17,
        "code": [
            "pos_to_robot = {(r.row, r.col): r.robot_id for r in robots if r.state != RobotState.DONE}",
            "wait_for: dict[int, int] = {}",
            "for robot in robots:",
            "    if robot.path and robot.state in ACTIVE_MOVING_STATES:",
            "        next_cell = robot.path[0]",
            "        blocking_id = pos_to_robot.get(next_cell)",
            "        if blocking_id is not None and blocking_id != robot.robot_id:",
            "            wait_for[robot.robot_id] = blocking_id",
            "return wait_for",
        ],
        "branches": {
            "edge_added": [5, 8],
            "empty": [1, 2],
        },
    },
    "cycle_detection": {
        "id": "cycle_detection",
        "label": "Cycle Detection",
        "source_file": "app/swarm/deadlock.py",
        "function": "find_cycles()",
        "start_line": 50,
        "code": [
            "def dfs(v: int) -> None:",
            "    color[v] = GRAY",
            "    neighbour = wait_for.get(v)",
            "    if neighbour is not None:",
            "        if color[neighbour] == GRAY:",
            "            cycle = [neighbour]",
            "            cur = v",
            "            while cur is not None and cur != neighbour:",
            "                cycle.append(cur)",
            "                cur = parent.get(cur)",
            "            cycle.reverse()",
            "            cycles.append(cycle)",
            "        elif color[neighbour] == WHITE:",
            "            parent[neighbour] = v",
            "            dfs(neighbour)",
            "    color[v] = BLACK",
        ],
        "branches": {
            "cycle_found": [5, 12],
            "dfs_advance": [13, 15],
        },
    },
    "passing_bay": {
        "id": "passing_bay",
        "label": "Passing Bay Search",
        "source_file": "app/swarm/deadlock.py",
        "function": "find_accessible_passing_bay()",
        "start_line": 92,
        "code": [
            "def find_accessible_passing_bay(robot, grid, occupied, leader_cells):",
            "    q = deque([(robot.row, robot.col)])",
            "    parent = {(robot.row, robot.col): None}",
            "    while q:",
            "        r, c = q.popleft()",
            "        for nr, nc in grid.neighbours(r, c, 4):",
            "            if (nr, nc) in parent or (nr, nc) in occupied:",
            "                continue",
            "            parent[(nr, nc)] = (r, c)",
            "            if (nr, nc) not in leader_cells and is_siding_or_bay(nr, nc):",
            "                return reconstruct_escape_path(parent, (nr, nc))",
            "            q.append((nr, nc))",
            "    return None",
        ],
        "branches": {
            "bay_selected": [10, 11],
            "bfs_expand": [6, 9],
        },
    },
    "reservation_table": {
        "id": "reservation_table",
        "label": "Reservation Table",
        "source_file": "app/swarm/reservation_table.py",
        "function": "ReservationTable.check()",
        "start_line": 68,
        "code": [
            "def has_vertex_conflict(self, row: int, col: int, t: int, robot_id: int) -> bool:",
            "    owner = self.vertex.get((row, col, t))",
            "    return owner is not None and owner != robot_id",
            "",
            "def has_edge_conflict(self, r1: int, c1: int, r2: int, c2: int, t: int, robot_id: int) -> bool:",
            "    owner = self.edge.get((r2, c2, r1, c1, t))",
            "    return owner is not None and owner != robot_id",
        ],
        "branches": {
            "vertex_conflict": [1, 3],
            "edge_conflict": [5, 7],
        },
    },
    "task_allocation": {
        "id": "task_allocation",
        "label": "Task Allocation",
        "source_file": "app/swarm/task_allocator.py",
        "function": "assign_cost_optimized()",
        "start_line": 175,
        "code": [
            "for i, robot in enumerate(idle_robots):",
            "    bat_pen = max(0.0, 85.0 - robot.battery_pct) * 0.45",
            "    load_pen = robot.tasks_done * 0.5",
            "    for j, task in enumerate(pending_tasks):",
            "        dist = _manhattan(robot.row, robot.col, task.pickup_row, task.pickup_col)",
            "        traffic = _local_congestion(task.pickup_row, task.pickup_col, fleet) * 2.0",
            "        prio_bonus = min(40.0, _task_urgency_score(task, current_tick) * 0.25)",
            "        cost[i, j] = max(0.1, dist + bat_pen + load_pen + traffic - prio_bonus)",
            "row_ind, col_ind = linear_sum_assignment(cost)",
        ],
        "branches": {
            "cost_matrix": [5, 8],
            "bipartite_match": [9, 9],
        },
    },
    "dynamic_replan": {
        "id": "dynamic_replan",
        "label": "Dynamic Re-planning",
        "source_file": "app/planning/replanner.py",
        "function": "replan()",
        "start_line": 31,
        "code": [
            "working_grid = grid.clone()",
            "if penalised_cells:",
            "    for r, c in penalised_cells:",
            "        if working_grid.in_bounds(r, c) and (r, c) != start and (r, c) != goal:",
            "            working_grid.set_cell(r, c, CellType.OBSTACLE)",
            "if planner == 'dijkstra':",
            "    return dijkstra(working_grid, start, goal, connectivity=connectivity)",
            "if planner == 'space_time_astar':",
            "    return space_time_astar(working_grid, start, goal, vertex_reservations, edge_reservations)",
            "return astar(working_grid, start, goal, heuristic=heuristic, connectivity=connectivity)",
        ],
        "branches": {
            "dijkstra_replan": [6, 7],
            "sta_replan": [8, 9],
            "astar_replan": [10, 10],
        },
    },
    "ml_conflict": {
        "id": "ml_conflict",
        "label": "ML Conflict Prediction",
        "source_file": "ml/src/ml_service.py",
        "function": "predict_fleet_conflicts()",
        "start_line": 175,
        "code": [
            "X = np.array([[float(rec[2][c]) for c in FEATURE_COLUMNS] for rec in pair_records])",
            "probs = bin_pipe.predict_proba(X)[:, 1]",
            "preds = (probs >= cls_thr).astype(int)",
            "if prob >= int_thr:",
            "    decision = evaluate_and_select_action(ra, rb, prediction, grid, robots, ...)",
            "    if decision.selected_action in ('DETOUR', 'REPLAN'):",
            "        actor.set_path(decision.updated_path, actor.goal, replan_ms=decision.replan_ms)",
        ],
        "branches": {
            "ml_intervention": [4, 7],
            "ml_score": [1, 3],
        },
    },
}


def build_trace(
    algorithm_key: str,
    branch: str,
    tick: int,
    variables: dict[str, Any],
    summary: str = "",
) -> dict[str, Any]:
    """Create a structured, allowlisted algorithm trace entry."""
    spec = ALGORITHM_CATALOG.get(algorithm_key) or ALGORITHM_CATALOG["astar"]
    hl = spec["branches"].get(branch, [1, 1])
    return {
        "tick": tick,
        "algorithm_key": spec["id"],
        "algorithm_name": spec["label"],
        "source_file": spec["source_file"],
        "function": spec["function"],
        "decision_branch": branch,
        "highlight_lines": list(hl),
        "variables": variables,
        "summary": summary,
    }


def get_inspector_catalog() -> dict[str, dict[str, Any]]:
    """Return the reviewed read-only algorithm catalog for the frontend."""
    return ALGORITHM_CATALOG
