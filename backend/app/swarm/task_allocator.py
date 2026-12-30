"""
task_allocator.py - Multi-Robot AI Task Assignment Strategies.

Strategies implemented:
  1. nearest          - Greedy nearest Manhattan distance
  2. fcfs             - First Come First Served
  3. round_robin      - Fair cyclic workload balancing
  4. hungarian        - Global optimal bipartite matching (scipy)
  5. priority         - Urgent/High order priority first, matched to highest-priority/closest robot
  6. battery_aware    - Factors remaining battery % and payload weight
  7. congestion_aware - Penalizes crowded pickup corridors based on active robot density
  8. cost_optimized   - Multi-objective cost combining distance, battery, workload, congestion, and order urgency
"""

from __future__ import annotations
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from app.core.robot import Robot
    from app.core.task import Task

PRIORITY_WEIGHT = {
    "urgent": 4,
    "high": 3,
    "normal": 2,
    "low": 1,
}

ALLOCATION_STRATEGIES = [
    "nearest",
    "fcfs",
    "round_robin",
    "hungarian",
    "priority",
    "battery_aware",
    "congestion_aware",
    "cost_optimized",
]


def _manhattan(r1: int, c1: int, r2: int, c2: int) -> int:
    return abs(r1 - r2) + abs(c1 - c2)


def _local_congestion(row: int, col: int, all_robots: list["Robot"], radius: int = 3) -> int:
    return sum(1 for r in all_robots if _manhattan(r.row, r.col, row, col) <= radius)


def assign_nearest(
    idle_robots: list["Robot"],
    pending_tasks: list["Task"],
) -> list[tuple["Robot", "Task"]]:
    assignments: list[tuple["Robot", "Task"]] = []
    available = list(idle_robots)

    for task in pending_tasks:
        if not available:
            break
        best_robot = min(
            available,
            key=lambda r: _manhattan(r.row, r.col, task.pickup_row, task.pickup_col),
        )
        assignments.append((best_robot, task))
        available.remove(best_robot)

    return assignments


def assign_fcfs(
    idle_robots: list["Robot"],
    pending_tasks: list["Task"],
) -> list[tuple["Robot", "Task"]]:
    ordered_tasks = sorted(pending_tasks, key=lambda t: (t.created_tick, t.task_id))
    ordered_robots = sorted(idle_robots, key=lambda r: r.robot_id)
    return list(zip(ordered_robots, ordered_tasks))


def assign_round_robin(
    idle_robots: list["Robot"],
    pending_tasks: list["Task"],
) -> list[tuple["Robot", "Task"]]:
    # Balance assignments by selecting robots with fewest completed tasks first
    ordered_robots = sorted(idle_robots, key=lambda r: (r.tasks_done, r.robot_id))
    return list(zip(ordered_robots, pending_tasks))


def assign_hungarian(
    idle_robots: list["Robot"],
    pending_tasks: list["Task"],
) -> list[tuple["Robot", "Task"]]:
    if not idle_robots or not pending_tasks:
        return []
    try:
        import numpy as np
        from scipy.optimize import linear_sum_assignment  # type: ignore[import]
    except ImportError:
        return assign_nearest(idle_robots, pending_tasks)

    n_robots = len(idle_robots)
    n_tasks = len(pending_tasks)
    size = max(n_robots, n_tasks)
    BIG = 10_000.0
    cost = np.full((size, size), BIG, dtype=float)

    for i, robot in enumerate(idle_robots):
        for j, task in enumerate(pending_tasks):
            cost[i, j] = _manhattan(robot.row, robot.col, task.pickup_row, task.pickup_col)

    row_ind, col_ind = linear_sum_assignment(cost)
    assignments: list[tuple["Robot", "Task"]] = []
    for ri, ci in zip(row_ind, col_ind):
        if ri < n_robots and ci < n_tasks and cost[ri, ci] < BIG:
            assignments.append((idle_robots[ri], pending_tasks[ci]))
    return assignments


def _task_urgency_score(task: "Task", current_tick: int = 0) -> float:
    """
    Favor urgent orders while accruing waiting-age fairness so normal orders never starve.
    Higher score = dispatched earlier.
    """
    prio = getattr(task, "priority_level", "normal")
    base = PRIORITY_WEIGHT.get(prio, 2) * 25.0
    age = max(0, current_tick - getattr(task, "created_tick", 0))
    deadline = getattr(task, "deadline_tick", None)
    slack_bonus = 0.0
    if deadline is not None:
        slack = deadline - current_tick
        if slack <= 15:
            slack_bonus = 20.0
        elif slack <= 30:
            slack_bonus = 10.0
    return base + age * 1.5 + slack_bonus


def assign_priority(
    idle_robots: list["Robot"],
    pending_tasks: list["Task"],
    current_tick: int = 0,
) -> list[tuple["Robot", "Task"]]:
    ordered_tasks = sorted(
        pending_tasks,
        key=lambda t: (-_task_urgency_score(t, current_tick), t.created_tick, t.task_id),
    )
    available = list(idle_robots)
    assignments: list[tuple["Robot", "Task"]] = []
    for task in ordered_tasks:
        if not available:
            break
        best_robot = min(
            available,
            key=lambda r: (-r.priority, _manhattan(r.row, r.col, task.pickup_row, task.pickup_col)),
        )
        assignments.append((best_robot, task))
        available.remove(best_robot)
    return assignments


def assign_battery_aware(
    idle_robots: list["Robot"],
    pending_tasks: list["Task"],
) -> list[tuple["Robot", "Task"]]:
    available = [r for r in idle_robots if getattr(r, "battery_pct", 100.0) > 15.0]
    assignments: list[tuple["Robot", "Task"]] = []
    for task in pending_tasks:
        if not available:
            break
        weight = getattr(task, "weight_kg", 2.0)
        best_robot = min(
            available,
            key=lambda r: (
                _manhattan(r.row, r.col, task.pickup_row, task.pickup_col)
                + max(0.0, 90.0 - getattr(r, "battery_pct", 100.0)) * (0.4 + 0.05 * weight)
            ),
        )
        assignments.append((best_robot, task))
        available.remove(best_robot)
    return assignments


def assign_congestion_aware(
    idle_robots: list["Robot"],
    pending_tasks: list["Task"],
    all_robots: list["Robot"] | None = None,
) -> list[tuple["Robot", "Task"]]:
    fleet = all_robots if all_robots is not None else idle_robots
    available = list(idle_robots)
    assignments: list[tuple["Robot", "Task"]] = []
    # Sort tasks with less congested pickup zones first to prevent pileups
    ordered_tasks = sorted(
        pending_tasks,
        key=lambda t: (_local_congestion(t.pickup_row, t.pickup_col, fleet), t.created_tick),
    )
    for task in ordered_tasks:
        if not available:
            break
        pickup_traffic = _local_congestion(task.pickup_row, task.pickup_col, fleet)
        best_robot = min(
            available,
            key=lambda r: (
                _manhattan(r.row, r.col, task.pickup_row, task.pickup_col)
                + pickup_traffic * 2.5
                + _local_congestion(r.row, r.col, fleet) * 1.5
            ),
        )
        assignments.append((best_robot, task))
        available.remove(best_robot)
    return assignments


def assign_cost_optimized(
    idle_robots: list["Robot"],
    pending_tasks: list["Task"],
    all_robots: list["Robot"] | None = None,
    current_tick: int = 0,
) -> list[tuple["Robot", "Task"]]:
    if not idle_robots or not pending_tasks:
        return []
    fleet = all_robots if all_robots is not None else idle_robots
    try:
        import numpy as np
        from scipy.optimize import linear_sum_assignment  # type: ignore[import]
    except ImportError:
        return assign_battery_aware(idle_robots, pending_tasks)

    n_robots = len(idle_robots)
    n_tasks = len(pending_tasks)
    size = max(n_robots, n_tasks)
    BIG = 100_000.0
    cost = np.full((size, size), BIG, dtype=float)

    for i, robot in enumerate(idle_robots):
        bat = getattr(robot, "battery_pct", 100.0)
        bat_pen = max(0.0, 85.0 - bat) * 0.45
        load_pen = robot.tasks_done * 0.5
        for j, task in enumerate(pending_tasks):
            dist = _manhattan(robot.row, robot.col, task.pickup_row, task.pickup_col)
            traffic = _local_congestion(task.pickup_row, task.pickup_col, fleet) * 2.0
            prio_bonus = min(40.0, _task_urgency_score(task, current_tick) * 0.25)
            cost[i, j] = max(0.1, dist + bat_pen + load_pen + traffic - prio_bonus)

    row_ind, col_ind = linear_sum_assignment(cost)
    assignments: list[tuple["Robot", "Task"]] = []
    for ri, ci in zip(row_ind, col_ind):
        if ri < n_robots and ci < n_tasks and cost[ri, ci] < BIG:
            assignments.append((idle_robots[ri], pending_tasks[ci]))
    return assignments


def allocate_tasks(
    strategy: str,
    idle_robots: list["Robot"],
    pending_tasks: list["Task"],
    all_robots: list["Robot"] | None = None,
    current_tick: int = 0,
) -> list[tuple["Robot", "Task"]]:
    """Dispatch task assignment to the requested AI allocation strategy."""
    if not idle_robots or not pending_tasks:
        return []
    # Apply gentle urgent + anti-starvation ordering when urgent/normal deadlines exist
    has_urgent = any(getattr(t, "priority_level", "normal") in ("urgent", "high") for t in pending_tasks)
    ordered_input = (
        sorted(pending_tasks, key=lambda t: (-_task_urgency_score(t, current_tick), t.created_tick, t.task_id))
        if has_urgent
        else pending_tasks
    )
    if strategy == "fcfs":
        return assign_fcfs(idle_robots, ordered_input)
    if strategy == "round_robin":
        return assign_round_robin(idle_robots, ordered_input)
    if strategy == "hungarian":
        return assign_hungarian(idle_robots, ordered_input)
    if strategy == "priority":
        return assign_priority(idle_robots, ordered_input, current_tick=current_tick)
    if strategy == "battery_aware":
        return assign_battery_aware(idle_robots, ordered_input)
    if strategy == "congestion_aware":
        return assign_congestion_aware(idle_robots, ordered_input, all_robots)
    if strategy == "cost_optimized":
        return assign_cost_optimized(idle_robots, ordered_input, all_robots, current_tick=current_tick)
    return assign_nearest(idle_robots, ordered_input)
