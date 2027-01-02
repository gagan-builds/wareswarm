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
from app.swarm.deadlock import detect_and_resolve_deadlocks, build_wait_for_graph, find_cycles, find_accessible_passing_bay
from app.swarm.task_allocator import allocate_tasks, assign_nearest, assign_hungarian
from app.core.algo_inspector import build_trace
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
        festival_mode: bool = False,
        passing_bays: set[tuple[int, int]] | None = None,
        delivery_stations: set[tuple[int, int]] | None = None,
        parking_positions: list[tuple[int, int]] | None = None,
        tracing_enabled: bool = True,
        detailed_tracing: bool = True,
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
        self.festival_mode: bool = festival_mode
        self.passing_bays: set[tuple[int, int]] = set(passing_bays or set())
        self.delivery_stations: set[tuple[int, int]] = set(delivery_stations or set())
        self.parking_positions: list[tuple[int, int]] = list(parking_positions or [])
        self.latest_ml_predictions: list[dict] = []
        self.events: list[dict] = []
        self.last_wait_for_edges: list[dict] = []
        self.last_conflict_cells: list[tuple[int, int]] = []
        self.tick_expanded_nodes: int = 0
        self._current_tick: int = 0
        # Verified deadlock tracking (detection -> yielding -> verified resolution)
        self.active_deadlocks: dict[frozenset[int], dict] = {}
        self.held_robot_ids: set[int] = set()
        self.new_deadlock_this_tick: bool = False
        # Packing / delivery station exclusive lock + queue
        self.station_locks: dict[tuple[int, int], int] = {}
        self.station_queues: dict[tuple[int, int], list[int]] = {}
        # Structured algorithm inspector traces
        self.tracing_enabled: bool = tracing_enabled
        self.detailed_tracing: bool = detailed_tracing
        self.tick_traces: list[dict] = []
        self.tick_trace_overhead_ms: float = 0.0
        self._counted_cycles: set[frozenset[int]] = set()

    # ------------------------------------------------------------------
    # Public entry point
    # ------------------------------------------------------------------

    def tick(self, current_tick: int, allow_queue_dispatch: bool = False) -> list[dict]:
        """
        Execute one coordination tick.

        Returns the list of events generated this tick.
        """
        self.events = []
        self.tick_traces = []
        self.tick_trace_overhead_ms = 0.0
        self.tick_expanded_nodes = 0
        self.last_wait_for_edges = []
        self.last_conflict_cells = []
        self.held_robot_ids = set()
        self.new_deadlock_this_tick = False
        self._current_tick = current_tick

        # 0. Battery, failure, & charging management
        self._manage_batteries_and_charging(current_tick)

        # 0.5 Process loading / unloading dwell ticks (Festival Sale lifecycle)
        if self.festival_mode:
            self._process_dwell_phases(current_tick)

        # 1. Allocate pending tasks to idle robots (auto_assign_tasks or active bulk queue dispatch)
        if self.auto_assign_tasks or allow_queue_dispatch:
            self._allocate_tasks(current_tick)

        # 2. Plan / re-plan paths for robots that need it
        self._plan_paths(current_tick)

        # 3. Deadlock detection & resolution (verified detection -> yield -> resolution)
        self._process_deadlocks(current_tick)

        # 4. Rebuild reservation table from resolved paths
        self._rebuild_reservations(current_tick)

        # 5. Move robots (multi-pass platoon flush with zero swap/vertex collisions)
        self._execute_moves(current_tick)

        # 6. Refresh readable robot action labels & next-cell metadata
        self._sync_robot_display_fields()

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
    # Dwell lifecycle & Deadlock state machine
    # ------------------------------------------------------------------

    def _process_dwell_phases(self, tick: int) -> None:
        for robot in self.robots:
            if robot.loading_ticks_remaining > 0:
                robot.loading_ticks_remaining -= 1
                self.held_robot_ids.add(robot.robot_id)
                if robot.loading_ticks_remaining == 0:
                    task = self.task_queue.get_by_id(robot.task_id) if robot.task_id else None
                    if task:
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
                continue

            if robot.unloading_ticks_remaining > 0:
                robot.unloading_ticks_remaining -= 1
                self.held_robot_ids.add(robot.robot_id)
                if robot.unloading_ticks_remaining == 0:
                    st_pos = (robot.row, robot.col)
                    if self.station_locks.get(st_pos) == robot.robot_id:
                        del self.station_locks[st_pos]
                    q = self.station_queues.get(st_pos)
                    if q and robot.robot_id in q:
                        q.remove(robot.robot_id)
                    task = self.task_queue.get_by_id(robot.task_id) if robot.task_id else None
                    if task:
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
                            f"Completed T{task.task_id:03d} in {ct} ticks",
                            reason="Delivery unloaded at packing station",
                        )
                        self.events.append({
                            "type": "task_completed",
                            "tick": tick,
                            "robot_id": robot.robot_id,
                            "task_id": task.task_id,
                            "completion_time": ct,
                        })
                        if self.tracing_enabled:
                            self.tick_traces.append(build_trace(
                                "task_completion",
                                "completed",
                                tick,
                                {
                                    "robot": f"R{robot.robot_id:03d}",
                                    "task_id": f"T{task.task_id:03d}",
                                    "completion_time": ct,
                                    "priority": getattr(task, "priority_level", "normal"),
                                    "current_tick": tick,
                                },
                                summary=f"R{robot.robot_id:03d} completed T{task.task_id:03d} in {ct}t",
                                robot_id=robot.robot_id,
                                task_id=task.task_id,
                                event_type="task_completion",
                                decision="Completed",
                                explanation=f"R{robot.robot_id:03d} unloaded T{task.task_id:03d} at ({robot.col},{robot.row}) in {ct} ticks and returned to idle dispatch.",
                            ))

    def _process_deadlocks(self, current_tick: int) -> None:
        wf = build_wait_for_graph(self.robots)
        self.last_wait_for_edges = [{"waiter": w, "blocker": b} for w, b in wf.items()]
        cycles = find_cycles(wf)
        robot_map = {r.robot_id: r for r in self.robots}
        occupied_cells = {(r.row, r.col) for r in self.robots}

        if not self.festival_mode:
            current_cycle_keys = {frozenset(c) for c in cycles if len(c) >= 2}
            # Resolve any previously counted cycle that no longer exists
            cleared = self._counted_cycles - current_cycle_keys
            for ck in cleared:
                self.metrics.record_deadlock_resolved()
            self._counted_cycles -= cleared

            dl_events = detect_and_resolve_deadlocks(self.robots, self.grid, current_tick)
            for ev in dl_events:
                ck = frozenset(ev.get("cycle", []))
                if ck and ck not in self._counted_cycles:
                    self.metrics.record_deadlock_detected()
                    self._counted_cycles.add(ck)
                for uid in ev.get("unblocked", []):
                    unb = robot_map.get(uid)
                    if unb:
                        unb.set_decision(
                            "deadlock_recovery",
                            f"Yielded & stepped aside to unblock R{ev.get('leader', '?')}",
                            reason=f"Cycle/contention {ev.get('cycle')} cleared via bay/chain shift",
                            conflicting_robot_id=ev.get("leader"),
                        )
            self.events.extend(dl_events)
            if self.tracing_enabled:
                for ev in dl_events:
                    cyc = ev.get("cycle", [])
                    wf_pretty = {f"R{w:03d}": f"R{b:03d}" for w, b in wf.items()}
                    cycle_pretty = [f"R{rid:03d}" for rid in cyc]
                    leader_id = ev.get("leader")
                    yielder_ids = ev.get("unblocked") or []
                    yielder_id = yielder_ids[0] if yielder_ids else None
                    self.tick_traces.append(build_trace(
                        "cycle_detection",
                        "cycle_found",
                        current_tick,
                        {
                            "participating_robots": cycle_pretty,
                            "wait_for": wf_pretty,
                            "cycle": cycle_pretty,
                            "leader": f"R{leader_id:03d}" if leader_id else "—",
                            "yielding_robot": f"R{yielder_id:03d}" if yielder_id else "—",
                            "resolution_status": "resolved",
                            "current_tick": current_tick,
                        },
                        summary=f"Deadlock cycle detected & resolved: {' -> '.join(cycle_pretty)}",
                        robot_id=yielder_id or leader_id,
                        event_type="deadlock_detected",
                        decision="Yield / Detour",
                        explanation=f"Cycle {' -> '.join(cycle_pretty)} detected in wait-for graph; coordinator unblocked {', '.join(f'R{u:03d}' for u in yielder_ids)}.",
                    ))
            return

        # --- Festival Mode: explicit multi-step deadlock lifecycle ---
        # 1) Check ongoing "yielding" deadlocks for verified resolution
        for ckey, info in list(self.active_deadlocks.items()):
            if info["phase"] != "yielding":
                continue
            leader = robot_map.get(info["leader_id"])
            yielder = robot_map.get(info["yielding_id"])
            bay = info.get("passing_bay")
            if not leader or not yielder:
                del self.active_deadlocks[ckey]
                continue

            if bay and (yielder.row, yielder.col) == bay:
                yielder.in_bay = True
                yielder.in_deadlock = False

            leader_cleared = (
                (leader.row, leader.col) != info["leader_origin"]
                and (leader.row, leader.col) != info["yielder_origin"]
            ) or (not leader.path) or ((current_tick - int(info["detected_tick"])) >= 4)

            active_cycle_keys = {frozenset(c) for c in cycles}
            if yielder.in_bay and leader_cleared and ckey not in active_cycle_keys:
                # Cycle genuinely disappeared & leader passed -> recalculate yielder route & resolve!
                if yielder.goal:
                    self._plan_for_robot(yielder, yielder.goal, current_tick)
                    yielder.state = (
                        RobotState.MOVING_TO_DROPOFF
                        if (yielder.carrying_task or yielder.charging_target is not None)
                        else RobotState.MOVING_TO_PICKUP
                    )
                yielder.in_bay = False
                yielder.in_deadlock = False
                leader.in_deadlock = False
                rec_ticks = max(1, current_tick - int(info["detected_tick"]))
                self.metrics.record_deadlock_resolved(recovery_ticks=rec_ticks)
                self.events.append({
                    "type": "deadlock_resolved",
                    "tick": current_tick,
                    "cycle": info["cycle"],
                    "leader": leader.robot_id,
                    "unblocked": [yielder.robot_id],
                    "passing_bay": list(bay) if bay else None,
                    "recovery_ticks": rec_ticks,
                    "details": (
                        f"Circular dependency resolved (R{yielder.robot_id:03d} resumed from bay "
                        f"({bay[1]},{bay[0]}) after {rec_ticks}t)" if bay else "Circular dependency resolved"
                    ),
                })
                if self.tracing_enabled:
                    self.tick_traces.append(build_trace(
                        "deadlock_resolution",
                        "resolved",
                        current_tick,
                        {
                            "participating_robots": [f"R{rid:03d}" for rid in info["cycle"]],
                            "cycle": [f"R{rid:03d}" for rid in info["cycle"]],
                            "yielding_robot": f"R{yielder.robot_id:03d}",
                            "passing_bay": f"({bay[1]},{bay[0]})" if bay else "—",
                            "resolution_strategy": "Passing Bay Recovery",
                            "recovery_ticks": rec_ticks,
                            "resolution_status": "resolved",
                            "new_path_steps": len(yielder.path),
                        },
                        summary=f"Deadlock resolved; R{yielder.robot_id:03d} & R{leader.robot_id:03d} resumed",
                        robot_id=yielder.robot_id,
                        event_type="deadlock_resolved",
                        decision="Resume routes",
                        explanation=(
                            f"R{yielder.robot_id:03d} entered passing bay ({bay[1]},{bay[0]}), allowing "
                            f"R{leader.robot_id:03d} to clear the aisle. Both robots can now resume their assigned routes."
                        ) if bay else f"Circular dependency cleared for R{yielder.robot_id:03d} and R{leader.robot_id:03d}.",
                    ))
                del self.active_deadlocks[ckey]
            elif yielder.in_bay and not leader_cleared:
                # Hold yielder in bay while leader finishes clearing the narrow aisle
                self.held_robot_ids.add(yielder.robot_id)
            elif not yielder.in_bay and (current_tick - int(info["detected_tick"])) >= 6:
                # Recovery stalled (e.g., bay became unreachable); release & force clean replan
                yielder.in_deadlock = False
                leader.in_deadlock = False
                if yielder.goal:
                    self._plan_for_robot(yielder, yielder.goal, current_tick)
                self.metrics.record_deadlock_resolved(recovery_ticks=max(1, current_tick - int(info["detected_tick"])))
                self.events.append({
                    "type": "deadlock_resolved",
                    "tick": current_tick,
                    "cycle": info["cycle"],
                    "leader": leader.robot_id,
                    "unblocked": [yielder.robot_id],
                    "details": f"Circular dependency cleared for R{yielder.robot_id:03d}",
                })
                del self.active_deadlocks[ckey]

        # 2) Transition newly "detected" deadlocks into "yielding" recovery
        for ckey, info in list(self.active_deadlocks.items()):
            if info["phase"] != "detected":
                continue
            leader = robot_map.get(info["leader_id"])
            yielder = robot_map.get(info["yielding_id"])
            if not leader or not yielder:
                del self.active_deadlocks[ckey]
                continue

            leader_pos = (leader.row, leader.col)
            contested = leader.path[0] if leader.path else leader_pos
            bay_res = find_accessible_passing_bay(
                yielder,
                self.grid,
                occupied_cells=occupied_cells - {(yielder.row, yielder.col)},
                forbidden_cells={leader_pos, contested},
                preferred_bays=self.passing_bays,
            )
            if bay_res:
                bay = bay_res["bay"]
                escape_path = bay_res["escape_path"]
                self.tick_expanded_nodes += bay_res["explored"]
                yielder.set_path(escape_path, yielder.goal or bay)
                yielder.in_deadlock = False
                leader.in_deadlock = False
                yielder.waiting_ticks = 0
                leader.waiting_ticks = 0
                info["phase"] = "yielding"
                info["passing_bay"] = bay
                yielder.set_decision(
                    "deadlock_recovery",
                    f"Yielding to passing bay ({bay[1]}, {bay[0]}) for R{leader.robot_id:03d}",
                    reason=f"Reserved bay ({bay[1]}, {bay[0]}) to clear cycle",
                    conflicting_robot_id=leader.robot_id,
                    reserved_cells=[[bay[0], bay[1]]],
                    alt_route_available=True,
                )
                self.events.append({
                    "type": "deadlock_yielding",
                    "tick": current_tick,
                    "robot_id": yielder.robot_id,
                    "leader": leader.robot_id,
                    "passing_bay": list(bay),
                    "details": f"R{yielder.robot_id:03d} moving to passing bay ({bay[1]},{bay[0]})",
                })
                if self.tracing_enabled:
                    self.tick_traces.append(build_trace(
                        "passing_bay",
                        "bay_selected",
                        current_tick,
                        {
                            "participating_robots": [f"R{leader.robot_id:03d}", f"R{yielder.robot_id:03d}"],
                            "yielding_robot": f"R{yielder.robot_id:03d}",
                            "available_passing_bay": f"({bay[1]},{bay[0]})",
                            "passing_bay": f"({bay[1]},{bay[0]})",
                            "escape_path": [[c, r] for r, c in escape_path],
                            "explored_cells": bay_res["explored"],
                            "resolution_strategy": "Passing Bay Pull-Over",
                            "resolution_status": "yielding",
                        },
                        summary=f"R{yielder.robot_id:03d} yielding into passing bay ({bay[1]},{bay[0]})",
                        robot_id=yielder.robot_id,
                        event_type="deadlock_yielding",
                        decision="Yield to bay",
                        explanation=(
                            f"R{yielder.robot_id:03d} temporarily moves into passing bay ({bay[1]},{bay[0]}), "
                            f"allowing R{leader.robot_id:03d} to continue through the narrow aisle."
                        ),
                    ))
            else:
                # Fallback if no bay reachable
                detect_and_resolve_deadlocks([leader, yielder], self.grid, current_tick)
                leader.in_deadlock = False
                yielder.in_deadlock = False
                self.metrics.record_deadlock_resolved(recovery_ticks=max(1, current_tick - info["detected_tick"]))
                del self.active_deadlocks[ckey]

        # 3) Detect brand new circular wait-for cycles
        for cycle in cycles:
            if len(cycle) < 2:
                continue
            ckey = frozenset(cycle)
            if ckey in self.active_deadlocks:
                continue
            cycle_robots = [robot_map[rid] for rid in cycle if rid in robot_map]
            if len(cycle_robots) < 2:
                continue
            # Only classify as a true deadlock if at least one robot is in a narrow 1-lane
            # bottleneck (<= 2 walkable neighbours) OR the cycle has persisted (waiting_ticks >= 1).
            # Open 3/4-way aisles resolve via standard conflict detour without false deadlock alarms.
            in_bottleneck = any(
                len(list(self.grid.neighbours(rb.row, rb.col, 4))) <= 2
                for rb in cycle_robots
            )
            persisted_wait = any(rb.waiting_ticks >= 1 for rb in cycle_robots)
            if not in_bottleneck and not persisted_wait:
                continue
            cycle_robots.sort(
                key=lambda rb: (1 if rb.goal else 0, compute_priority(rb)),
                reverse=True,
            )
            leader = cycle_robots[0]
            yielder = cycle_robots[-1]

            self.metrics.record_deadlock_detected()
            self.new_deadlock_this_tick = True
            for rb in cycle_robots:
                rb.in_deadlock = True
                self.held_robot_ids.add(rb.robot_id)

            wf_pretty = {f"R{w:03d}": f"R{b:03d}" for w, b in wf.items() if w in ckey}
            cycle_pretty = [f"R{r.robot_id:03d}" for r in cycle_robots]
            self.active_deadlocks[ckey] = {
                "cycle": [r.robot_id for r in cycle_robots],
                "detected_tick": current_tick,
                "leader_id": leader.robot_id,
                "yielding_id": yielder.robot_id,
                "leader_origin": (leader.row, leader.col),
                "yielder_origin": (yielder.row, yielder.col),
                "phase": "detected",
                "passing_bay": None,
            }
            self.events.append({
                "type": "deadlock_detected",
                "tick": current_tick,
                "cycle": [r.robot_id for r in cycle_robots],
                "leader": leader.robot_id,
                "yielder": yielder.robot_id,
                "wait_for": wf_pretty,
                "details": f"{' -> '.join(cycle_pretty)} -> {cycle_pretty[0]} · moves held",
            })
            if self.tracing_enabled:
                self.tick_traces.append(build_trace(
                    "wait_for_graph",
                    "edge_added",
                    current_tick,
                    {"wait_for": wf_pretty, "current_tick": current_tick},
                    summary=f"Wait-for graph edges: {wf_pretty}",
                    robot_id=leader.robot_id,
                    event_type="wait_for_graph",
                ))
                self.tick_traces.append(build_trace(
                    "cycle_detection",
                    "cycle_found",
                    current_tick,
                    {
                        "participating_robots": cycle_pretty,
                        "wait_for": wf_pretty,
                        "cycle": cycle_pretty,
                        "blocked_positions": [[r.col, r.row] for r in cycle_robots],
                        "leader": f"R{leader.robot_id:03d}",
                        "yielding_robot": f"R{yielder.robot_id:03d}",
                        "resolution_strategy": "Passing Bay Pull-Over",
                        "resolution_status": "detected",
                        "current_tick": current_tick,
                    },
                    summary=f"Deadlock detected: {' -> '.join(cycle_pretty)} -> {cycle_pretty[0]}",
                    robot_id=leader.robot_id,
                    event_type="deadlock_detected",
                    decision="Hold moves",
                    explanation=(
                        f"{cycle_pretty[0]} is requesting ({yielder.col},{yielder.row}) occupied by {cycle_pretty[-1]}. "
                        f"{cycle_pretty[-1]} is requesting ({leader.col},{leader.row}) occupied by {cycle_pretty[0]}. "
                        f"A circular dependency has been detected."
                    ),
                ))

    def _sync_robot_display_fields(self) -> None:
        """Update requested_next, approved_next, and concise action_label for every robot."""
        for r in self.robots:
            r.requested_next = r.path[0] if r.path else None
            if r.in_deadlock:
                r.action_label = "Deadlock"
                r.approved_next = None
            elif r.in_bay:
                r.action_label = "In bay"
                r.approved_next = None
            elif r.state == RobotState.CHARGING:
                r.action_label = "Charging"
                r.approved_next = None
            elif r.loading_ticks_remaining > 0:
                r.action_label = "Loading"
                r.approved_next = None
            elif r.unloading_ticks_remaining > 0:
                r.action_label = "Unload"
                r.approved_next = None
            elif r.failed or r.state == RobotState.BLOCKED:
                r.action_label = "Blocked"
                r.approved_next = None
            elif r.state == RobotState.WAITING:
                r.action_label = "Wait"
                r.approved_next = None
            elif r.returning_to_park:
                r.action_label = "Returning"
                r.approved_next = r.path[0] if r.path else None
            elif r.parked:
                r.action_label = "Parked"
                r.approved_next = None
            elif r.charging_target is not None:
                r.action_label = "To charger"
                r.approved_next = r.path[0] if r.path else None
            elif r.carrying_task or r.state in (RobotState.CARRYING, RobotState.MOVING_TO_DROPOFF):
                r.action_label = "Delivery"
                r.approved_next = r.path[0] if r.path else None
            elif r.state in (RobotState.MOVING_TO_PICKUP, RobotState.ASSIGNED):
                r.action_label = "Pickup"
                r.approved_next = r.path[0] if r.path else None
            else:
                r.action_label = "Idle"
                r.approved_next = None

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
                self.metrics.record_charging_event()
                self.events.append({
                    "type": "charging_started",
                    "tick": tick,
                    "robot_id": robot.robot_id,
                    "details": f"R{robot.robot_id:03d} docked at charger ({robot.col},{robot.row})",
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
            and not r.returning_to_park
            and not r.in_deadlock
            and not r.in_bay
            and r.loading_ticks_remaining == 0
            and r.unloading_ticks_remaining == 0
            and not (charging_pads and r.battery_pct <= effective_threshold)
        ]
        pending = self.task_queue.get_pending()
        if not idle or not pending:
            return

        pairs = allocate_tasks(
            self.allocation, idle, pending, all_robots=self.robots, current_tick=tick
        )

        assigned_pairs_summary: list[str] = []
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
            robot.parked = False
            robot.returning_to_park = False
            robot.assign_task(task.task_id, tick)
            robot.payload_weight_kg = getattr(task, "weight_kg", 2.0)
            dist = abs(robot.row - task.pickup_row) + abs(robot.col - task.pickup_col)
            robot.set_decision(
                "task_assigned",
                f"Assigned ORD-{task.task_id:03d} ({task.priority_level}) via {self.allocation}",
                reason=f"Pickup ({task.pickup_row}, {task.pickup_col}) dist {dist}, SLA t={task.deadline_tick}",
            )
            assigned_pairs_summary.append(f"R{robot.robot_id:03d}->T{task.task_id:03d}")
            self.events.append({
                "type": "task_assigned",
                "tick": tick,
                "robot_id": robot.robot_id,
                "task_id": task.task_id,
                "details": (
                    f"R{robot.robot_id:03d}  T{task.task_id:03d}  "
                    f"({task.pickup_col},{task.pickup_row}) -> ({task.dropoff_col},{task.dropoff_row})"
                ),
            })

        if self.tracing_enabled and assigned_pairs_summary:
            first_robot, first_task = pairs[0]
            self.tick_traces.append(build_trace(
                "task_allocation",
                "bipartite_match",
                tick,
                {
                    "strategy": self.allocation,
                    "idle_robots": len(idle),
                    "pending_orders": len(pending),
                    "assignments": assigned_pairs_summary[:6],
                    "current_tick": tick,
                },
                summary=f"Allocated {len(assigned_pairs_summary)} order(s) via {self.allocation}",
                robot_id=first_robot.robot_id,
                task_id=first_task.task_id,
                event_type="task_allocation",
                decision=f"Assigned {len(assigned_pairs_summary)} task(s)",
                explanation=f"allocate_tasks({self.allocation}) evaluated {len(idle)} idle robots across {len(pending)} pending orders and assigned {', '.join(assigned_pairs_summary[:4])}.",
            ))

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
            start_pos = (robot.row, robot.col)
            robot.set_path(
                result.path,
                goal,
                replan_ms=replan_ms,
                cost=result.cost,
                nodes=result.expanded_nodes,
            )
            if self.tracing_enabled:
                self.tick_trace_overhead_ms += float(getattr(result, "trace_overhead_ms", 0.0))
                robot.last_search_planner = result.planner
                robot.last_search_tick = tick
                robot.last_search_start = start_pos
                robot.last_search_goal = goal
                robot.last_search_explored = list(result.explored_cells or [])[-250:]
                robot.last_search_frontier = list(
                    (result.search_trace[-1].get("frontier") if result.search_trace else []) or []
                )
                robot.last_search_trace = list(result.search_trace or [])
                robot.last_search_path = list(result.path)
                robot.last_search_runtime_ms = replan_ms
            else:
                robot.last_search_trace = []
                robot.last_search_explored = []
                robot.last_search_frontier = []

            self.reservation.release_robot(robot.robot_id)
            self.reservation.reserve_path(
                robot.robot_id, result.path, start_pos, tick
            )
            if self.tracing_enabled:
                algo_key = (
                    result.planner
                    if result.planner in ("astar", "dijkstra", "ai_astar", "ai_dijkstra")
                    else ("dijkstra" if "dijkstra" in self.planner else "astar")
                )
                last_step = result.search_trace[-1] if result.search_trace else None
                g_val = last_step.get("g") if last_step else round(result.cost, 2)
                h_val = last_step.get("h") if last_step else 0.0
                f_val = last_step.get("f") if last_step else round(result.cost, 2)
                parent_node = last_step.get("parent") if last_step else None
                open_sz = last_step.get("open_size", 0) if last_step else 0
                closed_sz = last_step.get("closed_size", result.expanded_nodes) if last_step else result.expanded_nodes
                self.tick_traces.append(build_trace(
                    algo_key,
                    "goal_reached",
                    tick,
                    {
                        "robot": f"R{robot.robot_id:03d}",
                        "start": f"({start_pos[1]},{start_pos[0]})",
                        "current_node": f"({goal[1]},{goal[0]})",
                        "goal": f"({goal[1]},{goal[0]})",
                        "parent_node": f"({parent_node[1]},{parent_node[0]})" if parent_node else "—",
                        "g_cost": g_val,
                        "h_cost": h_val,
                        "f_cost": f_val,
                        "open_list_size": open_sz,
                        "closed_set_size": closed_sz,
                        "steps": len(result.path),
                        "cost": round(result.cost, 2),
                        "nodes_expanded": result.expanded_nodes,
                        "runtime_ms": replan_ms,
                    },
                    summary=f"{algo_key.upper()} planned R{robot.robot_id:03d}: {len(result.path)} steps, {result.expanded_nodes} expanded",
                    robot_id=robot.robot_id,
                    task_id=robot.task_id,
                    event_type="path_planned",
                    current_node=[goal[0], goal[1]],
                    goal_node=[goal[0], goal[1]],
                    g_cost=g_val,
                    h_cost=h_val,
                    f_cost=f_val,
                    expanded_nodes=result.expanded_nodes,
                    frontier_size=open_sz,
                    execution_time_ms=replan_ms,
                    decision=f"Path len {len(result.path)}",
                    explanation=(
                        f"{algo_key.upper()} computed a {len(result.path)}-step path for R{robot.robot_id:03d} from "
                        f"({start_pos[1]},{start_pos[0]}) to ({goal[1]},{goal[0]}) with cost {result.cost:.1f} "
                        f"after expanding {result.expanded_nodes} nodes in {replan_ms:.2f} ms."
                    ),
                ))
                self.tick_traces.append(build_trace(
                    "reserve_path",
                    "path_reserved",
                    tick,
                    {
                        "robot": f"R{robot.robot_id:03d}",
                        "reserved_cells": [[c, r] for r, c in result.path[:6]],
                        "steps": len(result.path),
                        "start_tick": tick,
                    },
                    summary=f"Reserved {len(result.path)} future cells for R{robot.robot_id:03d}",
                    robot_id=robot.robot_id,
                    task_id=robot.task_id,
                    event_type="path_reserved",
                    decision="Reserved trajectory",
                    explanation=f"ReservationTable.reserve_path() claimed {len(result.path)} space-time vertices and corridor edges from t={tick}.",
                ))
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
        # Treat failed/disabled robots strictly as static obstacles; other idle/blocked/waiting robots except goal
        stationary_obstacles = {
            (r.row, r.col)
            for r in self.robots
            if r.robot_id != robot.robot_id
            and (
                r.failed
                or (r.state in (RobotState.IDLE, RobotState.BLOCKED) and (r.row, r.col) != goal)
                or (self.festival_mode and r.state == RobotState.WAITING and (r.row, r.col) != goal)
            )
        }

        # In swarm mode, consult the space-time reservation table aligned at current tick
        # Note: in festival_mode, R001/R002 on their initial delivery leg use pure spatial planning
        # so they naturally meet in the central narrow aisle; other legs and wide aisles use STA*/detours.
        vr = self.reservation.get_vertex_reservations()
        er = self.reservation.get_edge_reservations()
        skip_sta_for_narrow_demo = (
            self.festival_mode
            and self._current_tick <= 55
            and robot.robot_id in (1, 2)
        )
        capture_steps = bool(self.tracing_enabled and self.detailed_tracing)
        if not skip_sta_for_narrow_demo and (
            (self.planner in ("space_time_astar", "cbs"))
            or (self.planner == "astar" and not self.ml_enabled and vr)
        ):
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
                record_trace=capture_steps,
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
                    record_trace=capture_steps,
                )
            return ai_astar(
                self.grid, start, goal,
                cost_field=cost_field,
                start_time=self._current_tick,
                heuristic=self.heuristic,
                connectivity=self.connectivity,
                record_trace=capture_steps,
            )

        if stationary_obstacles:
            return replan(
                self.grid, start, goal,
                planner=self.planner,
                heuristic=self.heuristic,
                connectivity=self.connectivity,
                penalised_cells=stationary_obstacles,
                record_trace=capture_steps,
            )

        if self.planner == "dijkstra":
            return dijkstra(self.grid, start, goal, connectivity=self.connectivity, record_trace=capture_steps)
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
                record_trace=capture_steps,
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
                or (
                    robot.state == RobotState.WAITING
                    and robot.waiting_ticks >= settings.max_wait_ticks
                    and not robot.in_deadlock
                    and not robot.in_bay
                    and not (
                        self.festival_mode
                        and robot.goal in self.delivery_stations
                        and robot.path
                        and robot.path[0] == robot.goal
                    )
                )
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
            if robot.robot_id in self.held_robot_ids:
                continue
            if robot.state in (RobotState.IDLE, RobotState.DONE, RobotState.BLOCKED, RobotState.CHARGING) and not robot.path:
                if robot.state == RobotState.IDLE and not robot.parked and self.battery_enabled:
                    robot.consume_energy(0.05)
                continue

            if not robot.path:
                self._handle_arrival(robot, tick, occupied)
                continue

            pending.append(robot)

        def _try_advance(robot: Robot) -> bool:
            if not robot.path:
                return False
            if robot.robot_id in self.held_robot_ids:
                return False
            next_r, next_c = robot.path[0]
            old_pos = (robot.row, robot.col)

            # Packing / delivery station exclusive occupancy & queue fairness (Event 6)
            if (
                self.festival_mode
                and (next_r, next_c) in self.delivery_stations
                and robot.goal == (next_r, next_c)
                and robot.carrying_task
            ):
                holder_id = self.station_locks.get((next_r, next_c))
                q = self.station_queues.setdefault((next_r, next_c), [])
                if robot.robot_id not in q:
                    q.append(robot.robot_id)
                if (holder_id is not None and holder_id != robot.robot_id) or (q and q[0] != robot.robot_id):
                    return False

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
            elif self.tracing_enabled:
                self.tick_traces.append(build_trace(
                    "robot_movement",
                    "step_moved",
                    tick,
                    {
                        "robot": f"R{robot.robot_id:03d}",
                        "from": f"({old_pos[1]},{old_pos[0]})",
                        "position": f"({new_pos[1]},{new_pos[0]})",
                        "next_cell": f"({robot.path[0][1]},{robot.path[0][0]})" if robot.path else "—",
                        "remaining_steps": len(robot.path),
                        "moves": robot.total_moving,
                    },
                    summary=f"R{robot.robot_id:03d} moved to ({new_pos[1]},{new_pos[0]})",
                    robot_id=robot.robot_id,
                    task_id=robot.task_id,
                    event_type="robot_moved",
                    current_node=[new_pos[0], new_pos[1]],
                    goal_node=list(robot.goal) if robot.goal else None,
                    decision="Proceed",
                    explanation=f"R{robot.robot_id:03d} proposed ({new_pos[1]},{new_pos[0]}), passed vertex/edge collision checks, and stepped along its reserved route.",
                ))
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
            in_active_dl = any(
                robot.robot_id in info.get("cycle", [])
                for info in self.active_deadlocks.values()
            )
            waiting_for_station = (
                self.festival_mode
                and (next_r, next_c) in self.delivery_stations
                and robot.goal == (next_r, next_c)
                and robot.carrying_task
            )
            if robot.waiting_ticks >= 1 and robot.goal and not in_active_dl and not waiting_for_station:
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
                if self.tracing_enabled:
                    b_str = f"R{actual_blocker:03d}" if actual_blocker is not None else "unknown"
                    self.tick_traces.append(build_trace(
                        "collision_avoidance",
                        "conflict_blocked",
                        tick,
                        {
                            "robot": f"R{robot.robot_id:03d}",
                            "position": f"({robot.col},{robot.row})",
                            "requested_next": f"({next_c},{next_r})",
                            "blocking_robot": b_str,
                            "robot_priority": robot.priority,
                            "waiting_ticks": robot.waiting_ticks,
                            "conflict_type": conflict_type,
                            "selected_action": "WAIT",
                            "tick": conflict_tick,
                        },
                        summary=f"Conflict prevented: R{robot.robot_id:03d} held before ({next_c},{next_r}) ({b_str})",
                        robot_id=robot.robot_id,
                        task_id=robot.task_id,
                        event_type="conflict_prevented",
                        current_node=[robot.row, robot.col],
                        conflict_details={"type": conflict_type, "blocker": actual_blocker, "cell": [next_r, next_c]},
                        decision="WAIT",
                        explanation=f"Two robots requested incompatible movements: R{robot.robot_id:03d} wanted ({next_c},{next_r}), held by {b_str} ({conflict_type} conflict).",
                    ))

    def _handle_arrival(self, robot: Robot, tick: int, occupied: dict) -> None:
        """Called when a robot has reached the end of its current path."""
        if self.festival_mode:
            for info in self.active_deadlocks.values():
                if info.get("yielding_id") == robot.robot_id and info.get("passing_bay") == (robot.row, robot.col):
                    robot.in_bay = True
                    robot.in_deadlock = False
                    robot.path = []
                    return

        if robot.returning_to_park and robot.start_pos and (robot.row, robot.col) == robot.start_pos:
            robot.returning_to_park = False
            robot.parked = True
            robot.state = RobotState.IDLE
            robot.goal = None
            robot.path = []
            robot.set_decision("parked", f"Parked at home bay ({robot.col}, {robot.row})")
            return

        if robot.charging_target and (robot.row, robot.col) == robot.charging_target and not robot.carrying_task:
            robot.state = RobotState.CHARGING
            robot.goal = None
            robot.path = []
            self.metrics.record_charging_event()
            self.events.append({
                "type": "charging_started",
                "tick": tick,
                "robot_id": robot.robot_id,
                "details": f"R{robot.robot_id:03d} docked at charger ({robot.col},{robot.row})",
            })
            return

        task = self.task_queue.get_by_id(robot.task_id) if robot.task_id else None
        if not task:
            robot.state = RobotState.IDLE
            return

        if robot.state in (RobotState.MOVING_TO_PICKUP, RobotState.ASSIGNED) and not robot.carrying_task:
            if self.festival_mode:
                # 1-tick loading dwell at pickup station
                robot.loading_ticks_remaining = 1
                robot.path = []
                robot.set_decision("loading", f"Loading T{task.task_id:03d} at ({robot.col}, {robot.row})")
                return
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
            if self.festival_mode:
                st_pos = (robot.row, robot.col)
                self.station_locks[st_pos] = robot.robot_id
                robot.unloading_ticks_remaining = 1
                robot.path = []
                robot.set_decision("unloading", f"Unloading T{task.task_id:03d} at ({robot.col}, {robot.row})")
                return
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
            if self.tracing_enabled:
                self.tick_traces.append(build_trace(
                    "task_completion",
                    "completed",
                    tick,
                    {
                        "robot": f"R{robot.robot_id:03d}",
                        "task_id": f"T{task.task_id:03d}",
                        "completion_time": ct,
                        "priority": getattr(task, "priority_level", "normal"),
                        "current_tick": tick,
                    },
                    summary=f"R{robot.robot_id:03d} completed T{task.task_id:03d} in {ct}t",
                    robot_id=robot.robot_id,
                    task_id=task.task_id,
                    event_type="task_completion",
                    decision="Completed",
                    explanation=f"R{robot.robot_id:03d} delivered T{task.task_id:03d} to ({robot.col},{robot.row}) in {ct} ticks.",
                ))
