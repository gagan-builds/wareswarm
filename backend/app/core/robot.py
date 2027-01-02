"""
robot.py - Autonomous Mobile Robot (AMR) State Machine & Data Container.

Purpose:
    Defines the robot agent model, its finite-state lifecycle, movement history,
    active cargo status, and serialization for WebSocket streaming.

Role in the project:
    Core agent entity in the simulation engine. Managed by the Simulator and SwarmCoordinator,
    with positions streamed live to the frontend HTML5 Canvas.

Key contents:
    - RobotState: StrEnum of operational states (IDLE, MOVING_TO_PICKUP, CARRYING, MOVING_TO_DROPOFF, WAITING, etc.).
    - Robot: Dataclass tracking position (row, col), remaining path, assigned task, wait ticks, and cargo status.
    - ROBOT_COLORS: Hex color palette for distinct frontend canvas rendering.

Talks to:
    - app.core.simulator.Simulator: Owns the fleet robot instances.
    - app.swarm.coordinator.SwarmCoordinator: Advances positions and updates states.
    - app.swarm.priority: Inspects robot properties to compute right-of-way score.
"""

from __future__ import annotations
from enum import Enum
from dataclasses import dataclass, field


class RobotState(str, Enum):
    IDLE               = "idle"
    ASSIGNED           = "assigned"
    MOVING_TO_PICKUP   = "moving_to_pickup"
    CARRYING           = "carrying"
    MOVING_TO_DROPOFF  = "moving_to_dropoff"
    WAITING            = "waiting"
    REPLANNING         = "replanning"
    BLOCKED            = "blocked"
    CHARGING           = "charging"
    DONE               = "done"


# High-contrast, color-blind-friendly robot palette (no washed-out whites/pastels)
ROBOT_COLORS = [
    "#06b6d4", "#f59e0b", "#a855f7", "#ec4899", "#38bdf8",
    "#14b8a6", "#f97316", "#6366f1", "#eab308", "#3b82f6",
    "#d946ef", "#0ea5e9", "#fb7185", "#22d3ee", "#84cc16",
    "#c084fc", "#f43f5e", "#2dd4bf", "#fbbf24", "#818cf8",
    "#0284c7", "#db2777", "#0d9488", "#ea580c", "#7c3aed",
    "#2563eb", "#ca8a04", "#e11d48", "#059669", "#4f46e5",
]


@dataclass
class Robot:
    """
    Robot data container and state machine.

    Attributes:
        robot_id:       Unique monotonic integer.
        row, col:       Current grid position.
        state:          Current RobotState.
        path:           Remaining planned path [(row,col), …] (next step first).
        task_id:        ID of the currently assigned task (or None).
        carrying_task:  True while carrying a load (between pickup and dropoff).
        goal:           Destination cell (pickup or dropoff).
        color:          Hex colour for the frontend.
        waiting_ticks:  Consecutive ticks spent WAITING (starvation counter).
        replan_count:   Number of re-plans for the current task.
        needs_replan:   Flag set by coordinator to trigger a re-plan.
        total_distance: Cumulative cells travelled.
        total_wait:     Cumulative ticks spent waiting.
        total_moving:   Cumulative ticks spent moving.
        tasks_done:     Number of completed tasks.
    priority:       User-assigned priority level (1=Low, 2=Medium, 3=High, 4=Critical).
    start_pos:      Original spawn or home charging bay (row, col).
    target_destination: Optional user-assigned manual goal / destination (row, col).
    """
    robot_id: int
    row: int
    col: int
    state: RobotState = RobotState.IDLE
    path: list[tuple[int, int]] = field(default_factory=list)
    task_id: int | None = None
    carrying_task: bool = False
    goal: tuple[int, int] | None = None
    color: str = "#FF6B6B"
    waiting_ticks: int = 0
    replan_count: int = 0
    needs_replan: bool = False
    # User priority and custom routing
    priority: int = 2  # 1: Low, 2: Medium, 3: High, 4: Critical
    start_pos: tuple[int, int] | None = None
    target_destination: tuple[int, int] | None = None
    # Metrics
    total_distance: float = 0.0
    total_wait: int = 0
    total_moving: int = 0
    tasks_done: int = 0
    start_task_tick: int | None = None
    # Battery & Industrial Telemetry (Phase 2)
    name: str = ""
    battery_pct: float = 100.0
    battery_capacity_wh: float = 100.0
    energy_consumed_wh: float = 0.0
    battery_health_pct: float = 100.0
    energy_drain_move_wh: float = 0.45
    energy_drain_wait_wh: float = 0.05
    payload_weight_kg: float = 0.0
    charging_target: tuple[int, int] | None = None
    deferred_task_id: int | None = None
    battery_depleted: bool = False
    failed: bool = False
    # Dynamic replan & path telemetry
    previous_path: list[tuple[int, int]] = field(default_factory=list)
    last_replan_ms: float = 0.0
    last_plan_cost: float = 0.0
    previous_plan_cost: float = 0.0
    last_plan_nodes: int = 0
    blocked_reason: str | None = None
    # Visual algorithm search & replay telemetry (captured optionally without changing decisions)
    last_search_planner: str = "astar"
    last_search_tick: int = 0
    last_search_start: tuple[int, int] | None = None
    last_search_goal: tuple[int, int] | None = None
    last_search_explored: list[tuple[int, int]] = field(default_factory=list)
    last_search_frontier: list[list[int]] = field(default_factory=list)
    last_search_trace: list[dict] = field(default_factory=list)
    last_search_path: list[tuple[int, int]] = field(default_factory=list)
    last_search_runtime_ms: float = 0.0
    # Lifecycle & coordination display fields (used by Festival Sale / Inspector)
    loading_ticks_remaining: int = 0
    unloading_ticks_remaining: int = 0
    in_deadlock: bool = False
    in_bay: bool = False
    returning_to_park: bool = False
    parked: bool = False
    requested_next: tuple[int, int] | None = None
    approved_next: tuple[int, int] | None = None
    action_label: str = "Idle"
    # Completed trail & Explainable Decision (Phase 9)
    trail: list[tuple[int, int]] = field(default_factory=list)
    decision: dict = field(default_factory=lambda: {
        "type": "idle",
        "summary": "Idle — awaiting assignment",
        "reason": "No pending task or reservation active",
        "conflicting_robot_id": None,
        "reserved_cells": [],
        "alt_route_available": False,
        "expected_wait_ticks": 0,
    })

    def __post_init__(self) -> None:
        if not self.name:
            self.name = f"AGV-{self.robot_id:02d}"

    def consume_energy(self, wh: float) -> None:
        """Deduct energy in Wh and update remaining battery percentage."""
        if wh <= 0:
            return
        self.energy_consumed_wh += wh
        cap = max(1.0, self.battery_capacity_wh)
        self.battery_pct = max(0.0, self.battery_pct - (wh / cap) * 100.0)

    def charge_tick(self, charge_pct: float) -> None:
        """Recharge battery by charge_pct percent (clamped to 100%)."""
        self.battery_pct = min(100.0, self.battery_pct + max(0.0, charge_pct))

    def assign_task(self, task_id: int, tick: int) -> None:
        """Mark this robot as assigned to a task."""
        self.task_id = task_id
        self.state = RobotState.ASSIGNED
        self.replan_count = 0
        self.waiting_ticks = 0
        self.start_task_tick = tick
        self.previous_path = []

    def set_path(
        self,
        path: list[tuple[int, int]],
        goal: tuple[int, int],
        replan_ms: float | None = None,
        cost: float | None = None,
        nodes: int | None = None,
    ) -> None:
        """Update the robot's planned path and goal."""
        if self.path and goal == self.goal:
            self.previous_path = list(self.path)
            self.previous_plan_cost = self.last_plan_cost
        else:
            self.previous_path = []
            self.previous_plan_cost = 0.0
        self.path = list(path)
        self.goal = goal
        self.blocked_reason = None
        if replan_ms is not None:
            self.last_replan_ms = round(replan_ms, 3)
        if cost is not None:
            self.last_plan_cost = round(float(cost), 2)
        else:
            self.last_plan_cost = float(len(path))
        if nodes is not None:
            self.last_plan_nodes = int(nodes)

    def set_decision(
        self,
        decision_type: str,
        summary: str,
        reason: str = "",
        conflicting_robot_id: int | None = None,
        reserved_cells: list[list[int]] | None = None,
        alt_route_available: bool = False,
        expected_wait_ticks: int = 0,
    ) -> None:
        """Record an engine-grounded explanation for the robot's current action."""
        self.decision = {
            "type": decision_type,
            "summary": summary,
            "reason": reason,
            "conflicting_robot_id": conflicting_robot_id,
            "reserved_cells": reserved_cells or [],
            "alt_route_available": alt_route_available,
            "expected_wait_ticks": expected_wait_ticks,
        }

    def move_to_next(self) -> tuple[int, int]:
        """
        Advance one step along the path.  Returns the new (row, col).
        Caller is responsible for checking path is non-empty.
        """
        self.trail.append((self.row, self.col))
        if len(self.trail) > 24:
            self.trail = self.trail[-24:]
        nr, nc = self.path.pop(0)
        import math
        dist = math.sqrt((nr - self.row) ** 2 + (nc - self.col) ** 2)
        self.total_distance += dist
        self.total_moving += 1
        self.row, self.col = nr, nc
        self.waiting_ticks = 0
        # Energy model: configurable base drive drain + diagonal factor + payload weight penalty
        base_wh = self.energy_drain_move_wh * dist
        weight_wh = (0.04 * self.payload_weight_kg * dist) if self.carrying_task else 0.0
        self.consume_energy(base_wh + weight_wh)
        return nr, nc

    def wait(self) -> None:
        """Increment wait counters."""
        self.waiting_ticks += 1
        self.total_wait += 1
        self.consume_energy(self.energy_drain_wait_wh)

    def to_dict(self) -> dict:
        active_ticks = self.total_moving + self.total_wait
        util_pct = round((self.total_moving / active_ticks) * 100.0, 1) if active_ticks > 0 else 0.0
        return {
            "id": self.robot_id,
            "name": self.name,
            "x": self.col,
            "y": self.row,
            "row": self.row,
            "col": self.col,
            "state": self.state.value,
            "path": [[r, c] for r, c in self.path],
            "previous_path": [[r, c] for r, c in self.previous_path],
            "last_replan_ms": round(self.last_replan_ms, 3),
            "last_plan_cost": round(self.last_plan_cost, 2),
            "previous_plan_cost": round(self.previous_plan_cost, 2),
            "last_plan_nodes": self.last_plan_nodes,
            "blocked_reason": self.blocked_reason,
            "flagged_blocked": self.state == RobotState.BLOCKED,
            "in_deadlock": self.in_deadlock,
            "in_bay": self.in_bay,
            "returning_to_park": self.returning_to_park,
            "parked": self.parked,
            "loading": self.loading_ticks_remaining > 0,
            "unloading": self.unloading_ticks_remaining > 0,
            "requested_next": list(self.requested_next) if self.requested_next else None,
            "approved_next": list(self.approved_next) if self.approved_next else None,
            "action_label": self.action_label,
            "goal": list(self.goal) if self.goal else None,
            "carrying": self.carrying_task,
            "task_id": self.task_id,
            "color": self.color,
            "priority": self.priority,
            "start_pos": list(self.start_pos) if self.start_pos else [self.row, self.col],
            "target_destination": list(self.target_destination) if self.target_destination else None,
            "waiting_ticks": self.waiting_ticks,
            "replan_count": self.replan_count,
            "battery_pct": round(self.battery_pct, 1),
            "battery_capacity_wh": self.battery_capacity_wh,
            "energy_consumed_wh": round(self.energy_consumed_wh, 2),
            "battery_health_pct": round(self.battery_health_pct, 1),
            "payload_weight_kg": self.payload_weight_kg,
            "charging_target": list(self.charging_target) if self.charging_target else None,
            "failed": self.failed,
            "trail": [[r, c] for r, c in self.trail],
            "search_visual": {
                "planner": self.last_search_planner,
                "tick": self.last_search_tick,
                "start": list(self.last_search_start) if self.last_search_start else None,
                "goal": list(self.last_search_goal) if self.last_search_goal else None,
                "explored": [[r, c] for r, c in self.last_search_explored[-250:]],
                "frontier": self.last_search_frontier[:80],
                "path": [[r, c] for r, c in self.last_search_path],
                "runtime_ms": round(self.last_search_runtime_ms, 3),
                "trace": self.last_search_trace,
            } if (self.last_search_explored or self.last_search_trace) else None,
            "decision": self.decision,
            "metrics": {
                "total_distance": round(self.total_distance, 2),
                "total_wait": self.total_wait,
                "total_moving": self.total_moving,
                "tasks_done": self.tasks_done,
                "utilization_pct": util_pct,
            },
        }
