"""
metrics.py - Real-Time Simulation Metrics Collection & KPI Aggregation.

Purpose:
    Collects, aggregates, and computes live performance indicators (collisions,
    deadlocks, travel distances, waiting times, throughput, and fleet utilization).

Role in the project:
    Telemetry engine of WareSwarm. Updated every tick, broadcast to the frontend
    Key Metrics panel, and persisted to SQLite for run history and comparisons.

Key contents:
    - MetricsSnapshot: Immutable dataclass capturing all 18 simulation KPIs at tick t.
    - MetricsCollector: Stateful aggregator updated by the Simulator and SwarmCoordinator.

Talks to:
    - app.core.simulator.Simulator: Records collisions, distance, waiting ticks, and tick snapshots.
    - app.swarm.coordinator: Records collisions prevented and deadlocks resolved.
    - app.db.models.SimRun: Persists final metrics dictionary to the database.
"""

from __future__ import annotations
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from app.core.robot import Robot


@dataclass
class MetricsSnapshot:
    """Immutable snapshot of metrics at a given tick."""
    tick: int
    # Task metrics
    tasks_completed: int = 0
    tasks_pending: int = 0
    tasks_in_flight: int = 0
    throughput: float = 0.0          # tasks per 100 ticks
    avg_completion_time: float = 0.0
    # Collision / safety
    collision_count: int = 0
    collisions_prevented: int = 0
    # Deadlock
    deadlocks_detected: int = 0
    deadlocks_resolved: int = 0
    # Planning
    replan_count: int = 0
    total_nodes_expanded: int = 0
    avg_nodes_expanded: float = 0.0
    avg_planning_time_ms: float = 0.0
    # Fleet utilisation (%)
    utilisation_moving: float = 0.0
    utilisation_waiting: float = 0.0
    utilisation_idle: float = 0.0
    # Aggregate travel
    total_distance: float = 0.0
    total_wait_ticks: int = 0
    total_move_ticks: int = 0
    # Battery & energy analytics
    total_energy_wh: float = 0.0
    avg_battery_pct: float = 100.0
    charging_robots: int = 0
    charging_events: int = 0
    failed_robots: int = 0
    # Deadlock recovery timing
    avg_deadlock_recovery_ticks: float = 0.0
    # Priority SLA timeliness metrics
    urgent_completed: int = 0
    urgent_on_time_pct: float = 100.0
    urgent_avg_delay: float = 0.0
    normal_completed: int = 0
    normal_on_time_pct: float = 100.0
    normal_avg_delay: float = 0.0
    deadline_violations: int = 0

    def to_dict(self) -> dict:
        return self.__dict__.copy()


class MetricsCollector:
    """Mutable metrics store updated by the simulator each tick."""

    def __init__(self) -> None:
        self.reset()

    def reset(self) -> None:
        self.collision_count: int = 0
        self.collisions_prevented: int = 0
        self.deadlocks_detected: int = 0
        self.deadlocks_resolved: int = 0
        self.replan_count: int = 0
        self.charging_events: int = 0
        self._deadlock_recovery_ticks: list[int] = []
        self._completion_times: list[int] = []
        self._plan_nodes: list[int] = []
        self._plan_times: list[float] = []
        self.tasks_completed: int = 0
        self._urgent_on_time: list[bool] = []
        self._urgent_delays: list[int] = []
        self._normal_on_time: list[bool] = []
        self._normal_delays: list[int] = []
        self.deadline_violations: int = 0

    def record_collision(self) -> None:
        self.collision_count += 1

    def record_collision_prevented(self) -> None:
        self.collisions_prevented += 1

    def record_deadlock_detected(self) -> None:
        self.deadlocks_detected += 1

    def record_deadlock_resolved(self, recovery_ticks: int | None = None) -> None:
        self.deadlocks_resolved += 1
        if recovery_ticks is not None:
            self._deadlock_recovery_ticks.append(max(0, int(recovery_ticks)))

    def record_charging_event(self) -> None:
        self.charging_events += 1

    def record_replan(self) -> None:
        self.replan_count += 1

    def record_task_completion(
        self,
        completion_time: int,
        priority_level: str = "normal",
        completed_tick: int | None = None,
        deadline_tick: int | None = None,
    ) -> None:
        self.tasks_completed += 1
        self._completion_times.append(completion_time)
        if completed_tick is not None and deadline_tick is not None:
            on_time = completed_tick <= deadline_tick
            delay = max(0, completed_tick - deadline_tick)
            if not on_time:
                self.deadline_violations += 1
            if priority_level in ("urgent", "high"):
                self._urgent_on_time.append(on_time)
                self._urgent_delays.append(delay)
            else:
                self._normal_on_time.append(on_time)
                self._normal_delays.append(delay)

    def record_plan(self, nodes_expanded: int, runtime_ms: float) -> None:
        self._plan_nodes.append(nodes_expanded)
        self._plan_times.append(runtime_ms)

    def total_planning_time_ms(self) -> float:
        return round(sum(self._plan_times), 2)

    def snapshot(self, tick: int, robots: list["Robot"], pending: int, in_flight: int) -> MetricsSnapshot:
        """Compute and return a MetricsSnapshot from current state."""
        from app.core.robot import RobotState

        total_ticks = sum(r.total_moving + r.total_wait for r in robots) or 1
        total_move = sum(r.total_moving for r in robots)
        total_wait = sum(r.total_wait for r in robots)
        total_idle = max(0, total_ticks - total_move - total_wait)

        total_energy = round(sum(getattr(r, "energy_consumed_wh", 0.0) for r in robots), 2)
        avg_bat = round(
            sum(getattr(r, "battery_pct", 100.0) for r in robots) / len(robots), 1
        ) if robots else 100.0
        charging_cnt = sum(1 for r in robots if r.state == RobotState.CHARGING)
        failed_cnt = sum(1 for r in robots if getattr(r, "failed", False) or getattr(r, "battery_depleted", False))

        return MetricsSnapshot(
            tick=tick,
            tasks_completed=self.tasks_completed,
            tasks_pending=pending,
            tasks_in_flight=in_flight,
            throughput=round(self.tasks_completed / max(tick, 1) * 100, 2),
            avg_completion_time=round(
                sum(self._completion_times) / len(self._completion_times), 2
            ) if self._completion_times else 0.0,
            collision_count=self.collision_count,
            collisions_prevented=self.collisions_prevented,
            deadlocks_detected=self.deadlocks_detected,
            deadlocks_resolved=self.deadlocks_resolved,
            replan_count=self.replan_count,
            total_nodes_expanded=sum(self._plan_nodes),
            avg_nodes_expanded=round(
                sum(self._plan_nodes) / len(self._plan_nodes), 1
            ) if self._plan_nodes else 0.0,
            avg_planning_time_ms=round(
                sum(self._plan_times) / len(self._plan_times), 3
            ) if self._plan_times else 0.0,
            utilisation_moving=round(total_move / total_ticks * 100, 1),
            utilisation_waiting=round(total_wait / total_ticks * 100, 1),
            utilisation_idle=round(total_idle / total_ticks * 100, 1),
            total_distance=round(sum(r.total_distance for r in robots), 2),
            total_wait_ticks=total_wait,
            total_move_ticks=total_move,
            total_energy_wh=total_energy,
            avg_battery_pct=avg_bat,
            charging_robots=charging_cnt,
            charging_events=self.charging_events,
            failed_robots=failed_cnt,
            avg_deadlock_recovery_ticks=round(
                sum(self._deadlock_recovery_ticks) / len(self._deadlock_recovery_ticks), 2
            ) if self._deadlock_recovery_ticks else 0.0,
            urgent_completed=len(self._urgent_on_time),
            urgent_on_time_pct=round(
                sum(1 for ok in self._urgent_on_time if ok) / len(self._urgent_on_time) * 100.0, 1
            ) if self._urgent_on_time else 100.0,
            urgent_avg_delay=round(
                sum(self._urgent_delays) / len(self._urgent_delays), 2
            ) if self._urgent_delays else 0.0,
            normal_completed=len(self._normal_on_time),
            normal_on_time_pct=round(
                sum(1 for ok in self._normal_on_time if ok) / len(self._normal_on_time) * 100.0, 1
            ) if self._normal_on_time else 100.0,
            normal_avg_delay=round(
                sum(self._normal_delays) / len(self._normal_delays), 2
            ) if self._normal_delays else 0.0,
            deadline_violations=self.deadline_violations,
        )
