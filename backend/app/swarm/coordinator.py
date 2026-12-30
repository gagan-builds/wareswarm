"""
coordinator.py - Swarm Fleet Coordination Engine.

Purpose:
    Orchestrates collision-free multi-agent fleet movement every simulation tick by
    combining task allocation, priority ordering, space-time reservation, and deadlock breaking.

Role in the project:
    The brain of the SWARM coordination mode. Invoked by Simulator._tick_once() to execute
    the step-by-step coordination pipeline across all robots.

Key contents:
    - SwarmCoordinator: Main coordination class managing fleet state, reservations, and metrics.
    - tick(): Orchestrates the 7-phase coordination pipeline for one simulation tick.
    - _check_and_move(): Verifies vertex/edge safety before committing an individual robot move.
    - _handle_arrival(): Transitions robot from moving-to-pickup to carrying, or completes delivery.

Talks to:
    - app.core.simulator.Simulator: Called every tick during active simulation.
    - app.swarm.reservation_table.ReservationTable: Rebuilds space-time slots each tick.
    - app.swarm.priority: Orders robot dispatch by lexicographic priority.
    - app.swarm.deadlock: Resolves wait-for dependency cycles.
    - app.swarm.task_allocator: Matches pending orders to idle robots.
    - app.planning.space_time_astar & astar: Calculates collision-free routes.

Algorithm Details:
    - Idea: Centralized monitoring with priority-based space-time reservations. Robots are
      sorted by multi-attribute priority. Higher-priority robots book their path trajectories
      first into the reservation table; lower-priority robots route around these reservations
      using Space-Time A* or wait in place.
    - Time Complexity: O(R log R + R * Cost(STA*)) per tick, where R is the number of robots.
    - Project Objective: Core coordination layer achieving 0 collisions and 100% deadlock resolution.
"""

from __future__ import annotations
import random
import time
from typing import TYPE_CHECKING

from app.core.grid import Grid, CellType
from app.core.robot import Robot, RobotState, ROBOT_COLORS
from app.core.task import Task, TaskStatus, TaskQueue
from app.core.metrics import MetricsCollector
from app.planning.astar import astar, PlanResult
from app.planning.dijkstra import dijkstra
from app.planning.adaptive import ai_astar, ai_dijkstra, build_adaptive_cost_field
from app.planning.bfs import bfs
from app.planning.weighted_astar import weighted_astar
from app.planning.advanced_planners import dstar_lite
from app.planning.space_time_astar import space_time_astar
from app.planning.replanner import replan
from app.swarm.reservation_table import ReservationTable
from app.swarm.priority import compute_priority
from app.swarm.deadlock import detect_and_resolve_deadlocks
from app.swarm.task_allocator import allocate_tasks, assign_nearest, assign_hungarian
from app.config import settings


class SwarmCoordinator:
    """
    Central swarm coordinator – runs in SWARM mode.

    Attributes:
        grid:             The warehouse grid (shared reference; mutated by
                          dynamic obstacle events).
        robots:           List of active robots.
        task_queue:       Task queue.
        metrics:          MetricsCollector updated by this coordinator.
        reservation:      Space-time reservation table.
        planner:          "astar" or "dijkstra".
        heuristic:        A* heuristic name.
        connectivity:     4 or 8.
        allocation:       "nearest", "cost_optimized", etc.
        events:           Per-tick event log (cleared each tick).
    """

    def __init__(
        self,
        grid: Grid,
        robots: list[Robot],
        task_queue: TaskQueue,
        metrics: MetricsCollector,
        planner: str = "astar",
        heuristic: str = "manhattan",
        connectivity: int = 4,
        allocation: str = "nearest",
        auto_assign_tasks: bool = False,
        battery_enabled: bool = True,
        low_battery_threshold: float = 20.0,
        charging_speed_pct: float = 8.0,
        battery_safety_margin_pct: float = 10.0,
        disabled_chargers: set[tuple[int, int]] | None = None,
        ml_enabled: bool = False,
    ) -> None:
        self.grid = grid
        self.robots = robots
        self.task_queue = task_queue
        self.metrics = metrics
        self.reservation = ReservationTable()
        self.planner = planner
        self.heuristic = heuristic
        self.connectivity = connectivity
        self.allocation = allocation
        self.auto_assign_tasks = auto_assign_tasks
        self.battery_enabled = battery_enabled
        self.low_battery_threshold = low_battery_threshold
        self.charging_speed_pct = charging_speed_pct
        self.battery_safety_margin_pct = battery_safety_margin_pct
        self.disabled_chargers: set[tuple[int, int]] = disabled_chargers if disabled_chargers is not None else set()
        self.ml_enabled: bool = ml_enabled
        self.latest_ml_predictions: list[dict] = []
        self.events: list[dict] = []
        self.last_wait_for_edges: list[dict] = []
        self.last_conflict_cells: list[tuple[int, int]] = []
        self.tick_expanded_nodes: int = 0
        self._current_tick: int = 0

    # ------------------------------------------------------------------
    # Public entry point
    # ------------------------------------------------------------------

    def tick(self, current_tick: int, allow_queue_dispatch: bool = False) -> list[dict]:
        """
        Execute one coordination tick.

        Returns the list of events generated this tick.
        """
        self.events = []
        self.tick_expanded_nodes = 0
        self.last_wait_for_edges = []
        self.last_conflict_cells = []
        self._current_tick = current_tick

        # 0. Battery, failure, & charging management
        self._manage_batteries_and_charging(current_tick)

        # 1. Allocate pending tasks to idle robots (auto_assign_tasks or active bulk queue dispatch)
        if self.auto_assign_tasks or allow_queue_dispatch:
            self._allocate_tasks(current_tick)

        # 2. Plan / re-plan paths for robots that need it
        self._plan_paths(current_tick)

        # 3. Deadlock detection & resolution (runs before reservation rebuild so shift/detour waves reserve)
        from app.swarm.deadlock import build_wait_for_graph
        wf = build_wait_for_graph(self.robots)
        self.last_wait_for_edges = [{"waiter": w, "blocker": b} for w, b in wf.items()]
        dl_events = detect_and_resolve_deadlocks(self.robots, self.grid, current_tick)
        for ev in dl_events:
            self.metrics.record_deadlock_detected()
            self.metrics.record_deadlock_resolved()
            yielder = next((r for r in self.robots if r.robot_id == ev.get("leader")), None)
            for uid in ev.get("unblocked", []):
                unb = next((r for r in self.robots if r.robot_id == uid), None)
                if unb:
                    unb.set_decision(
                        "deadlock_recovery",
                        f"Yielded & stepped aside to unblock R{ev.get('leader', '?')}",
                        reason=f"Cycle/contention {ev.get('cycle')} cleared via bay/chain shift",
                        conflicting_robot_id=ev.get("leader"),
                    )
        self.events.extend(dl_events)

        # 4. Rebuild reservation table from resolved paths
        self._rebuild_reservations(current_tick)

        # 5. Move robots (multi-pass platoon flush with zero swap/vertex collisions)
        self._execute_moves(current_tick)

        # Preserve limp-home reserve while actively en route to an enabled charging bay
        if self.battery_enabled:
            active_chargers = {
                pos for pos in self.grid.find_cells(CellType.CHARGING)
                if pos not in self.disabled_chargers
            }
            for robot in self.robots:
                if (
                    robot.charging_target is not None
                    and robot.charging_target in active_chargers
                    and robot.battery_pct < 1.0
                ):
                    robot.battery_pct = 1.0

        return self.events

    # ------------------------------------------------------------------
    # Battery & Charging management
    # ------------------------------------------------------------------

    def _active_charging_pads(self) -> list[tuple[int, int]]:
        return [
            pos for pos in self.grid.find_cells(CellType.CHARGING)
            if pos not in self.disabled_chargers
        ]

    def _manage_batteries_and_charging(self, tick: int) -> None:
        if not self.battery_enabled:
            return

        charging_pads = self._active_charging_pads()
        effective_threshold = max(self.low_battery_threshold, 5.0)
        emergency_cutoff = 5.0

        # Count robots currently claiming each charging pad (charging queue / occupancy)
        pad_load: dict[tuple[int, int], int] = {p: 0 for p in charging_pads}
        non_charging_occ: set[tuple[int, int]] = set()
        for r in self.robots:
            if r.charging_target in pad_load:
                pad_load[r.charging_target] += 1
            elif (r.row, r.col) in pad_load and r.state == RobotState.CHARGING:
                pad_load[(r.row, r.col)] += 1
            if r.state != RobotState.CHARGING:
                non_charging_occ.add((r.row, r.col))

        for robot in self.robots:
            if robot.failed:
                robot.state = RobotState.BLOCKED
                robot.path = []
                robot.set_decision("failed", "Hardware fault — immobilized", reason="Simulated breakdown active")
                continue

            # Keep 1% limp-home reserve while actively navigating to a valid charging pad
            if robot.charging_target is not None and robot.charging_target in pad_load and robot.battery_pct < 1.0:
                robot.battery_pct = 1.0

            if robot.battery_pct <= 0.0:
                if not robot.battery_depleted:
                    robot.battery_depleted = True
                    robot.state = RobotState.BLOCKED
                    robot.path = []
                    robot.charging_target = None
                    self._release_task_for_reassignment(robot)
                    robot.set_decision("battery_depleted", "Battery depleted (0%)", reason="Task released to fleet")
                    self.events.append({
                        "type": "battery_depleted",
                        "tick": tick,
                        "robot_id": robot.robot_id,
                    })
                continue

            # Clear stale charging target if that pad went offline
            if robot.charging_target is not None and robot.charging_target not in pad_load:
                robot.charging_target = None
                if robot.goal and robot.goal not in pad_load:
                    pass
                else:
                    robot.goal = None
                    robot.path = []

            # Currently docked at charging station
            if robot.state == RobotState.CHARGING:
                if (robot.row, robot.col) in self.disabled_chargers or (robot.row, robot.col) not in pad_load:
                    robot.state = RobotState.IDLE
                    robot.charging_target = None
                    robot.set_decision("idle", "Charger offline — seeking alternative bay")
                else:
                    robot.charge_tick(self.charging_speed_pct)
                    robot.set_decision(
                        "charging",
                        f"Charging at ({robot.row}, {robot.col}) — {robot.battery_pct:.0f}%",
                        reason=f"Recharging at +{self.charging_speed_pct:.0f}%/tick toward 95%",
                    )
                    if robot.battery_pct >= 95.0:
                        robot.state = RobotState.IDLE
                        robot.charging_target = None
                        robot.battery_depleted = False
                        robot.set_decision("idle", "Charge complete (>=95%) — ready for dispatch")
                        self.events.append({
                            "type": "charging_completed",
                            "tick": tick,
                            "robot_id": robot.robot_id,
                        })
                        # Resume interrupted manual task when auto-assign is disabled
                        if robot.deferred_task_id is not None:
                            d_task = self.task_queue.get_by_id(robot.deferred_task_id)
                            robot.deferred_task_id = None
                            if d_task and d_task.status == TaskStatus.PENDING:
                                d_task.status = TaskStatus.ASSIGNED
                                d_task.assigned_robot_id = robot.robot_id
                                d_task.assigned_tick = tick
                                robot.assign_task(d_task.task_id, tick)
                                robot.payload_weight_kg = getattr(d_task, "weight_kg", 2.0)
                                robot.set_decision(
                                    "task_assigned",
                                    f"Resumed ORD-{d_task.task_id:03d} after recharge",
                                    reason="Battery recharged (>=95%); resuming queued task",
                                )
                    continue

            # Needs charging when at or below threshold (or already holding a charging_target)
            needs_charge = bool(charging_pads) and (
                robot.battery_pct <= effective_threshold or robot.charging_target is not None
            )
            if not needs_charge:
                continue

            # Hand off un-picked-up tasks, or release any cargo/task immediately on <=5% emergency battery
            if robot.task_id and (not robot.carrying_task or robot.battery_pct <= emergency_cutoff):
                if not self.auto_assign_tasks and robot.deferred_task_id is None:
                    robot.deferred_task_id = robot.task_id
                self._release_task_for_reassignment(robot)

            # Already standing on any active charger and not carrying cargo -> dock immediately
            if (robot.row, robot.col) in pad_load and not robot.carrying_task:
                robot.state = RobotState.CHARGING
                robot.path = []
                robot.goal = None
                robot.charging_target = (robot.row, robot.col)
                robot.set_decision("charging", f"Docked at charger ({robot.row}, {robot.col})")
                self.events.append({
                    "type": "charging_started",
                    "tick": tick,
                    "robot_id": robot.robot_id,
                })
                continue

            if not robot.carrying_task:
                # Re-select if unassigned, blocked in queue when an empty charger opens up, or path missing
                should_switch_to_free = (
                    robot.charging_target is not None
                    and robot.waiting_ticks >= 2
                    and pad_load.get(robot.charging_target, 0) > 1
                    and any(load == 0 for load in pad_load.values())
                )
                if robot.charging_target is None or should_switch_to_free:
                    if should_switch_to_free and robot.charging_target in pad_load:
                        pad_load[robot.charging_target] = max(0, pad_load[robot.charging_target] - 1)
                    occ_others = non_charging_occ - {(robot.row, robot.col)}
                    candidates = sorted(
                        charging_pads,
                        key=lambda p: (
                            pad_load[p],
                            1 if p in occ_others else 0,
                            abs(robot.row - p[0]) + abs(robot.col - p[1]),
                        ),
                    )
                    chosen_pad = None
                    for pad in candidates:
                        if self._plan_for_robot(robot, pad, tick):
                            chosen_pad = pad
                            break
                    if chosen_pad is not None:
                        robot.charging_target = chosen_pad
                        pad_load[chosen_pad] += 1
                        robot.state = RobotState.MOVING_TO_DROPOFF
                        robot.set_decision(
                            "battery_charge",
                            f"Routing to nearest charger {chosen_pad} — battery {robot.battery_pct:.1f}%",
                            reason=f"Below {effective_threshold:.0f}% threshold; selected nearest available charging bay",
                        )
                    else:
                        fallback_pad = candidates[0]
                        robot.charging_target = fallback_pad
                        robot.goal = fallback_pad
                        robot.state = RobotState.WAITING
                        pad_load[fallback_pad] += 1
                        robot.set_decision(
                            "battery_charge",
                            f"Awaiting clear path to charger {fallback_pad} — battery {robot.battery_pct:.1f}%",
                            reason="All corridors to charging bays momentarily congested",
                        )
                elif not robot.path or robot.goal != robot.charging_target:
                    if self._plan_for_robot(robot, robot.charging_target, tick):
                        robot.state = RobotState.MOVING_TO_DROPOFF
                        robot.set_decision(
                            "battery_charge",
                            f"Routing to charger {robot.charging_target} — battery {robot.battery_pct:.1f}%",
                            reason="Planned route to charging bay",
                        )

    def _release_task_for_reassignment(self, robot: Robot) -> None:
        if not robot.task_id:
            return
        task = self.task_queue.get_by_id(robot.task_id)
        if task and task.status in (TaskStatus.ASSIGNED, TaskStatus.IN_FLIGHT):
            task.status = TaskStatus.PENDING
            task.assigned_robot_id = None
        robot.task_id = None
        robot.carrying_task = False
        robot.payload_weight_kg = 0.0
        robot.goal = None
        robot.path = []

    # ------------------------------------------------------------------
    # Task allocation
    # ------------------------------------------------------------------

    def _estimate_task_battery_pct(
        self,
        robot: Robot,
        task: Task,
        charging_pads: list[tuple[int, int]],
    ) -> float:
        """Estimate % battery needed for pickup -> dropoff -> nearest charger leg."""
        d1 = abs(robot.row - task.pickup_row) + abs(robot.col - task.pickup_col)
        d2 = abs(task.pickup_row - task.dropoff_row) + abs(task.pickup_col - task.dropoff_col)
        d3 = (
            min(abs(task.dropoff_row - p[0]) + abs(task.dropoff_col - p[1]) for p in charging_pads)
            if charging_pads else 0
        )
        # Apply slight 1.15x detour allowance over Manhattan shortest bound
        steps = (d1 + d2 + d3) * 1.15
        move_wh = steps * getattr(robot, "energy_drain_move_wh", 0.45)
        carry_wh = d2 * 1.15 * 0.04 * getattr(task, "weight_kg", 2.0)
        cap = max(1.0, getattr(robot, "battery_capacity_wh", 100.0))
        return ((move_wh + carry_wh) / cap) * 100.0

    def _send_robot_to_charger(self, robot: Robot, charging_pads: list[tuple[int, int]], tick: int, reason: str) -> None:
        pad_load: dict[tuple[int, int], int] = {p: 0 for p in charging_pads}
        for r in self.robots:
            if r.charging_target in pad_load:
                pad_load[r.charging_target] += 1
        candidates = sorted(
            charging_pads,
            key=lambda p: (pad_load[p], abs(robot.row - p[0]) + abs(robot.col - p[1])),
        )
        for pad in candidates:
            if self._plan_for_robot(robot, pad, tick):
                robot.charging_target = pad
                robot.state = RobotState.MOVING_TO_DROPOFF
                robot.set_decision(
                    "battery_charge",
                    f"Routing to charger {pad} — battery {robot.battery_pct:.1f}%",
                    reason=reason,
                )
                return

    def _allocate_tasks(self, tick: int) -> None:
        charging_pads = self._active_charging_pads() if self.battery_enabled else []
        effective_threshold = max(self.low_battery_threshold, 5.0)
        idle = [
            r for r in self.robots
            if r.state == RobotState.IDLE
            and not r.failed
            and not getattr(r, "battery_depleted", False)
            and r.charging_target is None
            and not (charging_pads and r.battery_pct <= effective_threshold)
        ]
        pending = self.task_queue.get_pending()
        if not idle or not pending:
            return

        pairs = allocate_tasks(
            self.allocation, idle, pending, all_robots=self.robots, current_tick=tick
        )

        for robot, task in pairs:
            if self.battery_enabled and charging_pads:
                est_pct = self._estimate_task_battery_pct(robot, task, charging_pads)
                if robot.battery_pct - est_pct < self.battery_safety_margin_pct:
                    self._send_robot_to_charger(
                        robot,
                        charging_pads,
                        tick,
                        reason=(
                            f"Battery {robot.battery_pct:.1f}% insufficient for task ({est_pct:.1f}%) "
                            f"+ {self.battery_safety_margin_pct:.0f}% safety margin"
                        ),
                    )
                    continue

            task.status = TaskStatus.ASSIGNED
            task.assigned_robot_id = robot.robot_id
            task.assigned_tick = tick
            robot.assign_task(task.task_id, tick)
            robot.payload_weight_kg = getattr(task, "weight_kg", 2.0)
            dist = abs(robot.row - task.pickup_row) + abs(robot.col - task.pickup_col)
            robot.set_decision(
                "task_assigned",
                f"Assigned ORD-{task.task_id:03d} ({task.priority_level}) via {self.allocation}",
                reason=f"Pickup ({task.pickup_row}, {task.pickup_col}) dist {dist}, SLA t={task.deadline_tick}",
            )
            self.events.append({
                "type": "task_assigned",
                "tick": tick,
                "robot_id": robot.robot_id,
                "task_id": task.task_id,
            })

    # ------------------------------------------------------------------
    # Path planning
    # ------------------------------------------------------------------

    def _plan_for_robot(self, robot: Robot, goal: tuple[int, int], tick: int) -> bool:
        """Plan a path for a robot.  Returns True on success."""
        t0 = time.perf_counter()
        result = self._run_planner(robot, goal)
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        replan_ms = round(max(result.runtime_ms, elapsed_ms), 3)
        self.tick_expanded_nodes += result.expanded_nodes
        self.metrics.record_plan(result.expanded_nodes, replan_ms)

        if result.success and result.path:
            robot.set_path(result.path, goal, replan_ms=replan_ms)
            self.reservation.release_robot(robot.robot_id)
            self.reservation.reserve_path(
                robot.robot_id, result.path, (robot.row, robot.col), tick
            )
            return True
        else:
            robot.replan_count += 1
            robot.last_replan_ms = replan_ms
            robot.path = []
            robot.state = RobotState.BLOCKED
            robot.blocked_reason = f"No collision-free path from ({robot.row},{robot.col}) to ({goal[0]},{goal[1]})"
            robot.set_decision(
                "blocked",
                f"Blocked at ({robot.row},{robot.col}) — no reachable path to ({goal[0]},{goal[1]})",
                reason="Dynamic obstacle or corridor blockage prevents reaching goal",
                alt_route_available=False,
            )
            self.events.append({
                "type": "robot_blocked",
                "tick": tick,
                "robot_id": robot.robot_id,
                "goal": list(goal),
            })
            return False

    def _run_planner(self, robot: Robot, goal: tuple[int, int]) -> PlanResult:
        """Select and call the appropriate planner."""
        start = (robot.row, robot.col)
        # Treat failed/disabled robots strictly as static obstacles; other idle/blocked robots except goal
        stationary_obstacles = {
            (r.row, r.col)
            for r in self.robots
            if r.robot_id != robot.robot_id
            and (
                r.failed
                or (r.state in (RobotState.IDLE, RobotState.BLOCKED) and (r.row, r.col) != goal)
            )
        }

        # In swarm mode, consult the space-time reservation table aligned at current tick
        vr = self.reservation.get_vertex_reservations()
        er = self.reservation.get_edge_reservations()
        if (self.planner in ("space_time_astar", "cbs")) or (self.planner == "astar" and not self.ml_enabled and vr):
            # Block static/failed obstacles across planning horizon
            static_vr = set(vr)
            if stationary_obstacles:
                for sr, sc in stationary_obstacles:
                    for t_step in range(self._current_tick, self._current_tick + 46):
                        static_vr.add((sr, sc, t_step))
            st_res = space_time_astar(
                self.grid, start, goal,
                vertex_reservations=static_vr,
                edge_reservations=er,
                start_time=self._current_tick,
                max_time=45,
                connectivity=self.connectivity,
                max_expansions=3000,
            )
            if st_res.success and len(st_res.path) > 0:
                return st_res

        if self.planner in ("ai_astar", "ai_dijkstra") or (self.ml_enabled and self.planner in ("astar", "dijkstra")):
            cost_field = build_adaptive_cost_field(
                grid=self.grid,
                robots=self.robots,
                self_robot_id=robot.robot_id,
                ml_predictions=self.latest_ml_predictions,
                vertex_reservations=vr,
                current_tick=self._current_tick,
            )
            for sr, sc in stationary_obstacles:
                cost_field.congestion_cells[(sr, sc)] = cost_field.congestion_cells.get((sr, sc), 0.0) + 2.5
            if "dijkstra" in self.planner:
                return ai_dijkstra(
                    self.grid, start, goal,
                    cost_field=cost_field,
                    start_time=self._current_tick,
                    connectivity=self.connectivity,
                )
            return ai_astar(
                self.grid, start, goal,
                cost_field=cost_field,
                start_time=self._current_tick,
                heuristic=self.heuristic,
                connectivity=self.connectivity,
            )

        if stationary_obstacles:
            return replan(
                self.grid, start, goal,
                planner=self.planner,
                heuristic=self.heuristic,
                connectivity=self.connectivity,
                penalised_cells=stationary_obstacles,
            )

        if self.planner == "dijkstra":
            return dijkstra(self.grid, start, goal, connectivity=self.connectivity)
        elif self.planner == "bfs":
            return bfs(self.grid, start, goal, connectivity=self.connectivity)
        elif self.planner == "weighted_astar":
            return weighted_astar(
                self.grid, start, goal,
                heuristic=self.heuristic,
                connectivity=self.connectivity,
                weight=1.5,
            )
        elif self.planner == "dstar_lite":
            return dstar_lite(self.grid, start, goal, connectivity=self.connectivity)
        else:
            return astar(
                self.grid, start, goal,
                heuristic=self.heuristic,
                connectivity=self.connectivity,
            )

    def _plan_paths(self, tick: int) -> None:
        for robot in self.robots:
            if robot.failed or getattr(robot, "battery_depleted", False):
                continue
            if robot.state == RobotState.ASSIGNED:
                task = self.task_queue.get_by_id(robot.task_id)
                if task:
                    goal = (task.pickup_row, task.pickup_col)
                    if self._plan_for_robot(robot, goal, tick):
                        robot.state = RobotState.MOVING_TO_PICKUP

            elif (
                robot.needs_replan
                or (robot.state == RobotState.WAITING and robot.waiting_ticks >= settings.max_wait_ticks)
                or (robot.state == RobotState.BLOCKED and robot.goal is not None)
            ):
                robot.needs_replan = False
                robot.state = RobotState.REPLANNING
                task = self.task_queue.get_by_id(robot.task_id)
                if robot.goal and (task or robot.charging_target):
                    self.metrics.record_replan()
                    success = self._plan_for_robot(robot, robot.goal, tick)
                    if success:
                        robot.state = (
                            RobotState.MOVING_TO_DROPOFF
                            if (robot.carrying_task or robot.charging_target is not None)
                            else RobotState.MOVING_TO_PICKUP
                        )
                        robot.waiting_ticks = 0
                        self.events.append({
                            "type": "replan",
                            "tick": tick,
                            "robot_id": robot.robot_id,
                            "replan_ms": robot.last_replan_ms,
                        })

    # ------------------------------------------------------------------
    # Reservation rebuild
    # ------------------------------------------------------------------

    def _rebuild_reservations(self, tick: int) -> None:
        self.reservation.clear()
        for robot in self.robots:
            if robot.path:
                self.reservation.reserve_path(
                    robot.robot_id, robot.path, (robot.row, robot.col), tick
                )

    # ------------------------------------------------------------------
    # Move execution (SWARM mode – with conflict checking)
    # ------------------------------------------------------------------

    def _execute_moves(self, tick: int) -> None:
        # Sort robots highest-priority-first
        ordered = sorted(self.robots, key=compute_priority, reverse=True)

        # Track live occupancy & swaps during this tick
        occupied: dict[tuple[int, int], int] = {
            (r.row, r.col): r.robot_id
            for r in self.robots
        }
        step_edges: set[tuple[tuple[int, int], tuple[int, int]]] = set()
        moved_ids: set[int] = set()
        pending: list[Robot] = []

        for robot in ordered:
            if robot.state in (RobotState.IDLE, RobotState.DONE, RobotState.BLOCKED, RobotState.CHARGING) and not robot.path:
                if robot.state == RobotState.IDLE and self.battery_enabled:
                    robot.consume_energy(0.05)
                continue

            if not robot.path:
                self._handle_arrival(robot, tick, occupied)
                continue

            pending.append(robot)

        def _try_advance(robot: Robot) -> bool:
            if not robot.path:
                return False
            next_r, next_c = robot.path[0]
            old_pos = (robot.row, robot.col)

            # Intentional 1-tick dwell step in place (e.g., pullover yield pause or STA* wait)
            if (next_r, next_c) == old_pos:
                robot.path.pop(0)
                robot.waiting_ticks += 1
                robot.total_wait += 1
                if self.battery_enabled:
                    robot.consume_energy(getattr(robot, "energy_drain_wait_wh", 0.05))
                next_cell = robot.path[0] if robot.path else old_pos
                holder = (
                    self.reservation.vertex.get((next_cell[0], next_cell[1], tick + 1))
                    or self.reservation.vertex.get((next_cell[0], next_cell[1], tick))
                )
                b_label = f"R{holder}" if holder and holder != robot.robot_id else "higher-priority AGV"
                t_res = tick + 1 if holder else tick
                robot.set_decision(
                    "conflict_wait",
                    f"Waiting {robot.waiting_ticks} tick{'s' if robot.waiting_ticks != 1 else ''}: {b_label} reserved ({next_cell[0]},{next_cell[1]}) at t={t_res}",
                    reason="Planned Space-Time A* dwell step to avoid reservation conflict",
                    conflicting_robot_id=holder if holder != robot.robot_id else None,
                    reserved_cells=[[next_cell[0], next_cell[1]]],
                    alt_route_available=True,
                    expected_wait_ticks=1,
                )
                if holder and holder != robot.robot_id:
                    self.last_wait_for_edges.append({
                        "waiter": robot.robot_id,
                        "blocker": holder,
                        "cell": [next_cell[0], next_cell[1]],
                    })
                    self.metrics.record_collision_prevented()
                    self.last_conflict_cells.append(next_cell)
                if not robot.path:
                    self._handle_arrival(robot, tick, occupied)
                return True

            blocker_id = occupied.get((next_r, next_c))
            vertex_conflict = blocker_id is not None and blocker_id != robot.robot_id
            swapped = ((next_r, next_c), old_pos) in step_edges
            edge_conflict = swapped or self.reservation.has_edge_conflict(
                robot.row, robot.col, next_r, next_c, tick, robot.robot_id
            )
            if vertex_conflict or edge_conflict:
                return False

            del occupied[old_pos]
            robot.move_to_next()
            new_pos = (robot.row, robot.col)
            occupied[new_pos] = robot.robot_id
            step_edges.add((old_pos, new_pos))

            if robot.state in (RobotState.WAITING, RobotState.REPLANNING):
                robot.state = (
                    RobotState.CARRYING if robot.carrying_task
                    else (RobotState.MOVING_TO_DROPOFF if robot.charging_target is not None else RobotState.MOVING_TO_PICKUP)
                )

            if robot.path and robot.goal:
                leg = "Dropoff" if robot.carrying_task else ("Charger" if robot.charging_target else "Pickup")
                robot.set_decision(
                    "transit",
                    f"En route to {leg} {list(robot.goal)} (ETA {len(robot.path)}t)",
                    reason=f"Following space-time reserved corridor via {self.planner}",
                    reserved_cells=[[r, c] for r, c in robot.path[:3]],
                    alt_route_available=True,
                )

            if not robot.path:
                self._handle_arrival(robot, tick, occupied)
            return True

        # Multi-pass platoon flush so tail-pullbacks & trains advance cleanly in 1 tick
        remaining = list(pending)
        for _ in range(4):
            if not remaining:
                break
            next_remaining: list[Robot] = []
            progressed = False
            for robot in remaining:
                if _try_advance(robot):
                    moved_ids.add(robot.robot_id)
                    progressed = True
                else:
                    next_remaining.append(robot)
            remaining = next_remaining
            if not progressed:
                break

        # Any robot still blocked after platoon flush handles conflict / detour / wait
        for robot in remaining:
            if not robot.path:
                continue
            next_r, next_c = robot.path[0]
            blocker_id = occupied.get((next_r, next_c))
            vertex_conflict = blocker_id is not None and blocker_id != robot.robot_id
            res_vertex_holder = self.reservation.vertex.get((next_r, next_c, tick + 1)) or self.reservation.vertex.get((next_r, next_c, tick))
            edge_holder = self.reservation.edge.get((next_r, next_c, robot.row, robot.col, tick))
            actual_blocker = (
                blocker_id if vertex_conflict
                else (res_vertex_holder if res_vertex_holder and res_vertex_holder != robot.robot_id else edge_holder)
            )
            conflict_type = "vertex" if (vertex_conflict or (res_vertex_holder and res_vertex_holder != robot.robot_id)) else "edge"
            conflict_tick = tick + 1 if res_vertex_holder == actual_blocker and not vertex_conflict else tick

            self.metrics.record_collision_prevented()
            self.last_conflict_cells.append((next_r, next_c))

            resolved_by_detour = False
            if robot.waiting_ticks >= 1 and robot.goal:
                detour_avoid = (set(occupied.keys()) - {(robot.row, robot.col)}) | {
                    (r.row, r.col) for r in self.robots if r.failed
                }
                detour_avoid.add((next_r, next_c))
                t_det = time.perf_counter()
                detour = replan(
                    self.grid, (robot.row, robot.col), robot.goal,
                    planner=self.planner, heuristic=self.heuristic,
                    connectivity=self.connectivity,
                    penalised_cells=detour_avoid,
                )
                detour_ms = round(max(detour.runtime_ms, (time.perf_counter() - t_det) * 1000.0), 3)
                self.tick_expanded_nodes += detour.expanded_nodes
                if detour.success and detour.path and detour.path[0] != (next_r, next_c):
                    detour_next = detour.path[0]
                    detour_edge = (
                        (detour_next, (robot.row, robot.col)) in step_edges
                        or self.reservation.has_edge_conflict(
                            robot.row, robot.col, detour_next[0], detour_next[1], tick, robot.robot_id
                        )
                    )
                    if detour_next not in occupied and not detour_edge:
                        robot.set_path(detour.path, robot.goal, replan_ms=detour_ms)
                        robot.waiting_ticks = 0
                        if _try_advance(robot):
                            resolved_by_detour = True
                            b_str = f"R{actual_blocker}" if actual_blocker is not None else "agent"
                            robot.set_decision(
                                "detour_replan",
                                f"Detour planned ({detour_ms:.2f} ms): {b_str} held ({next_r},{next_c}) at t={conflict_tick}",
                                reason=(
                                    f"Avoided {conflict_type} conflict via alternative route ({detour_ms:.2f} ms)"
                                ),
                                conflicting_robot_id=actual_blocker,
                                reserved_cells=[[next_r, next_c]],
                                alt_route_available=True,
                                expected_wait_ticks=0,
                            )
                            self.events.append({
                                "type": "replan",
                                "tick": tick,
                                "robot_id": robot.robot_id,
                                "reason": "conflict_detour",
                                "replan_ms": detour_ms,
                            })

            if not resolved_by_detour:
                robot.state = RobotState.WAITING
                robot.wait()
                b_label = f"R{actual_blocker}" if actual_blocker is not None else "higher-priority AGV"
                action_verb = "reserved" if conflict_tick > tick or res_vertex_holder == actual_blocker else "occupied"
                robot.set_decision(
                    "conflict_wait",
                    f"Waiting {robot.waiting_ticks} tick{'s' if robot.waiting_ticks != 1 else ''}: {b_label} {action_verb} ({next_r},{next_c}) at t={conflict_tick}",
                    reason=f"Priority P{robot.priority} yielded on {conflict_type} conflict at t={conflict_tick}",
                    conflicting_robot_id=actual_blocker,
                    reserved_cells=[[next_r, next_c]],
                    alt_route_available=bool(robot.goal),
                    expected_wait_ticks=max(1, 2 - robot.waiting_ticks),
                )
                if actual_blocker is not None:
                    self.last_wait_for_edges.append({
                        "waiter": robot.robot_id,
                        "blocker": actual_blocker,
                        "cell": [next_r, next_c],
                    })
                self.events.append({
                    "type": "conflict_resolved",
                    "tick": tick,
                    "robot_id": robot.robot_id,
                    "conflict": conflict_type,
                    "blocker": actual_blocker,
                })

    def _handle_arrival(self, robot: Robot, tick: int, occupied: dict) -> None:
        """Called when a robot has reached the end of its current path."""
        if robot.charging_target and (robot.row, robot.col) == robot.charging_target and not robot.carrying_task:
            robot.state = RobotState.CHARGING
            robot.goal = None
            robot.path = []
            self.events.append({
                "type": "charging_started",
                "tick": tick,
                "robot_id": robot.robot_id,
            })
            return

        task = self.task_queue.get_by_id(robot.task_id) if robot.task_id else None
        if not task:
            robot.state = RobotState.IDLE
            return

        if robot.state in (RobotState.MOVING_TO_PICKUP, RobotState.ASSIGNED) and not robot.carrying_task:
            # Arrived at pickup
            robot.carrying_task = True
            robot.state = RobotState.CARRYING
            task.status = TaskStatus.IN_FLIGHT
            goal = (task.dropoff_row, task.dropoff_col)
            if self._plan_for_robot(robot, goal, tick):
                robot.state = RobotState.MOVING_TO_DROPOFF
            self.events.append({
                "type": "pickup",
                "tick": tick,
                "robot_id": robot.robot_id,
                "task_id": task.task_id,
            })

        elif robot.state in (RobotState.MOVING_TO_DROPOFF, RobotState.CARRYING) and robot.carrying_task:
            # Arrived at dropoff
            robot.carrying_task = False
            robot.payload_weight_kg = 0.0
            robot.state = RobotState.IDLE
            task.status = TaskStatus.DONE
            task.completed_tick = tick
            robot.tasks_done += 1
            ct = task.completion_time or 0
            self.metrics.record_task_completion(
                ct,
                priority_level=getattr(task, "priority_level", "normal"),
                completed_tick=tick,
                deadline_tick=getattr(task, "deadline_tick", None),
            )
            robot.task_id = None
            robot.goal = None
            robot.path = []
            robot.set_decision(
                "idle",
                f"Completed ORD-{task.task_id:03d} in {ct} ticks — awaiting dispatch",
                reason="Delivery confirmed at dropoff station",
            )
            self.events.append({
                "type": "task_completed",
                "tick": tick,
                "robot_id": robot.robot_id,
                "task_id": task.task_id,
                "completion_time": ct,
            })
