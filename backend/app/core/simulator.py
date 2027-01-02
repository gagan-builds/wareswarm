"""
simulator.py - Discrete-Time Simulation Engine & WebSocket Publisher.

Purpose:
    Manages the authoritative warehouse simulation loop, advancing time tick-by-tick,
    executing fleet movements in SWARM or NAIVE mode, and broadcasting state to WebSockets.

Role in the project:
    The central backend runtime. Controls the lifecycle of the grid, robots, tasks,
    and coordinator, and exposes playback controls (start, pause, resume, step, reset).

Key contents:
    - SimConfig: Configuration parameters (robots, seed, map preset, coordination mode, speed).
    - Simulator: Singleton simulation engine driving the world loop and WebSocket broadcasts.
    - _tick_once(): Advances simulation by one discrete tick in SWARM or NAIVE mode.
    - _state_snapshot(): Serializes full world state for WebSocket clients.

Talks to:
    - app.swarm.coordinator.SwarmCoordinator: Runs SWARM multi-agent coordination pipeline.
    - app.api.ws: Broadcasts state snapshots to connected frontend clients.
    - app.api.routes_sim: Controlled via REST API endpoints (/start, /pause, /reset, /step).
"""

from __future__ import annotations
import asyncio
import json
import math
import random
import time
from typing import Any, Callable, Literal

from app.core.grid import Grid, CellType
from app.core.robot import Robot, RobotState, ROBOT_COLORS
from app.core.task import Task, TaskStatus, TaskQueue
from app.core.metrics import MetricsCollector, MetricsSnapshot
from app.core.map_generator import (
    get_preset,
    generate_random,
    FESTIVAL_CHARGERS,
    FESTIVAL_DELIVERIES,
    FESTIVAL_PARKING,
    FESTIVAL_PASSING_BAY,
    get_festival_sale_metadata,
)
from app.core.algo_inspector import build_trace
from app.planning.astar import astar
from app.planning.dijkstra import dijkstra
from app.planning.replanner import replan
from app.swarm.coordinator import SwarmCoordinator
from app.config import settings


# ---------------------------------------------------------------------------
# Simulation configuration (validated by Pydantic in the API layer)
# ---------------------------------------------------------------------------

class SimConfig:
    """All parameters that define one simulation run."""

    def __init__(
        self,
        num_robots: int = 5,
        planner: str = "astar",
        heuristic: str = "manhattan",
        connectivity: int = 4,
        coordination: str = "swarm",   # "swarm" | "naive"
        allocation: str = "nearest",
        task_rate: float = 0.0,
        auto_assign_tasks: bool | None = None,
        seed: int | None = None,
        speed: float = 1.0,
        map_preset: str = "warehouse",
        grid_width: int = 30,
        grid_height: int = 20,
        battery_enabled: bool = True,
        battery_capacity_wh: float = 100.0,
        low_battery_threshold: float = 20.0,
        charging_speed_pct: float = 8.0,
        energy_drain_move_wh: float = 0.45,
        energy_drain_wait_wh: float = 0.05,
        battery_safety_margin_pct: float = 10.0,
        ml_enabled: bool = False,
        ml_model: str = "random_forest",
        scenario_id: str | None = None,
        break_on_deadlock: bool = False,
        fallen_package_enabled: bool = True,
        tracing_enabled: bool = True,
        detailed_tracing: bool = True,
        break_on_conflict: bool = False,
        break_on_replan: bool = False,
        break_on_ml_intervention: bool = False,
        break_on_task_completion: bool = False,
    ) -> None:
        self.num_robots = max(1, min(num_robots, settings.max_robots))
        self.planner = planner
        self.heuristic = heuristic
        self.connectivity = connectivity
        self.coordination = coordination
        self.allocation = allocation
        if auto_assign_tasks is None:
            self.auto_assign_tasks = (task_rate > 0.0)
        else:
            self.auto_assign_tasks = auto_assign_tasks
        self.task_rate = task_rate if self.auto_assign_tasks else 0.0
        self.seed = seed
        self.speed = speed
        self.map_preset = map_preset
        self.grid_width = min(grid_width, settings.max_grid_width)
        self.grid_height = min(grid_height, settings.max_grid_height)
        self.battery_enabled = battery_enabled
        self.battery_capacity_wh = max(10.0, float(battery_capacity_wh))
        self.low_battery_threshold = max(5.0, min(50.0, float(low_battery_threshold)))
        self.charging_speed_pct = max(1.0, min(50.0, float(charging_speed_pct)))
        self.energy_drain_move_wh = max(0.05, min(5.0, float(energy_drain_move_wh)))
        self.energy_drain_wait_wh = max(0.0, min(1.0, float(energy_drain_wait_wh)))
        self.battery_safety_margin_pct = max(0.0, min(40.0, float(battery_safety_margin_pct)))
        self.ml_enabled = bool(ml_enabled)
        self.ml_model = str(ml_model or "random_forest")
        self.scenario_id = scenario_id
        self.break_on_deadlock = bool(break_on_deadlock)
        self.fallen_package_enabled = bool(fallen_package_enabled)
        self.tracing_enabled = bool(tracing_enabled)
        self.detailed_tracing = bool(detailed_tracing)
        self.break_on_conflict = bool(break_on_conflict)
        self.break_on_replan = bool(break_on_replan)
        self.break_on_ml_intervention = bool(break_on_ml_intervention)
        self.break_on_task_completion = bool(break_on_task_completion)


# ---------------------------------------------------------------------------
# The simulation engine
# ---------------------------------------------------------------------------

class Simulator:
    """
    Singleton (per-process) tick-based simulation engine.

    Only one simulation runs at a time.  The frontend can reconfigure and
    reset via REST endpoints.
    """

    def __init__(self) -> None:
        self.config = SimConfig(
            num_robots=4,
            planner="astar",
            coordination="swarm",
            auto_assign_tasks=True,
            task_rate=0.45,
            map_preset="warehouse",
        )
        self.grid: Grid = Grid(20, 30)
        self._custom_grid: Grid | None = None
        self.custom_map_name: str | None = None
        self.robots: list[Robot] = []
        self.task_queue = TaskQueue()
        self.metrics = MetricsCollector()
        self.coordinator: SwarmCoordinator | None = None
        self.tick: int = 0
        self.running: bool = False
        self.paused: bool = False
        self._task: asyncio.Task | None = None
        self._rng: random.Random = random.Random()
        self._broadcast_fn: Callable[[dict], Any] | None = None
        self.events_log: list[dict] = []
        self.run_id: int | None = None
        # Heatmap & Analytics telemetry
        self.movement_heat: list[list[float]] = []
        self.wait_heat: list[list[float]] = []
        self.conflict_heat: list[list[float]] = []
        self.congestion_heat: list[list[float]] = []
        self.deadlock_heat: list[list[float]] = []
        self.energy_heat: list[list[float]] = []
        self.charging_heat: list[list[float]] = []
        self.time_series: list[dict] = []
        self.ml_predictions: list[dict] = []
        self.ml_warnings_count: int = 0
        self.ml_startup_status: dict = {}
        self.ai_decision_log: list[dict] = []
        self.ml_conflict_cells: list[list[int]] = []
        self._last_ai_replan_tick: dict[int, int] = {}
        self._recent_ai_pairs: dict[tuple[int, int], int] = {}
        self._last_ml_latency_ms: float = 0.0
        self._last_ml_model_used: str = "random_forest"
        self._ml_runtime_error: str | None = None
        # Failure / Stress simulation tracking
        self.disabled_chargers: set[tuple[int, int]] = set()
        self.disabled_dropoffs: set[tuple[int, int]] = set()
        self.temp_obstacles: dict[tuple[int, int], int] = {}  # (r,c) -> expiry_tick
        self.dynamic_obstacles: set[tuple[int, int]] = set()
        self.comms_blackout_until: int = 0
        self.dispatch_queue_active: bool = False
        self.wait_for_robots_free: bool = False
        self.on_task_completed_cb: Callable[[Task], None] | None = None
        # Algorithm Inspector & Autonomous Festival Sale telemetry
        self.algo_traces_by_key: dict[str, dict] = {}
        self.algo_traces_by_robot: dict[int, dict] = {}
        self.latest_algo_trace: dict | None = None
        self.trace_history: list[dict] = []
        self.trace_seq: int = 0
        self.last_trace_overhead_ms: float = 0.0
        self.active_breakpoint: dict | None = None
        self.festival_state: dict[str, Any] = {}
        self._build_world()

    def set_broadcast(self, fn: Callable[[dict], Any]) -> None:
        """Register a coroutine that broadcasts a dict to all WS clients."""
        self._broadcast_fn = fn

    def set_custom_grid(self, grid: Grid, robot_count: int | None = None, name: str | None = None) -> None:
        """Set a user-designed custom map with custom dimensions and placement."""
        self._custom_grid = grid.clone()
        self.custom_map_name = name or "Custom Map"
        self.config.map_preset = "custom"
        self.config.grid_width = grid.width
        self.config.grid_height = grid.height
        charging = grid.find_cells(CellType.CHARGING)
        if charging:
            self.config.num_robots = len(charging) if robot_count is None else min(robot_count, len(charging))
        elif robot_count:
            self.config.num_robots = robot_count
        self.reset()

    # ------------------------------------------------------------------
    # Start / Stop / Control
    # ------------------------------------------------------------------

    def _ensure_ml_warmed(self) -> None:
        """Populate ml_startup_status lazily if startup lifespan did not run."""
        if self.ml_startup_status:
            return
        try:
            import sys as _sys
            from pathlib import Path as _Path

            _root = _Path(__file__).resolve().parents[3]
            if str(_root) not in _sys.path:
                _sys.path.insert(0, str(_root))
            from ml.src.ml_service import startup_warm_ml_models

            self.ml_startup_status = startup_warm_ml_models()
        except Exception as exc:
            self.ml_startup_status = {
                "loaded": False,
                "models_available": [],
                "feature_compatible": False,
                "error": str(exc),
            }

    def refresh_ml_preview(self) -> None:
        """Warm ML pipelines and compute a non-mutating conflict score pass when AI is enabled."""
        self._ensure_ml_warmed()
        cfg = self.config
        self._last_ml_model_used = str(getattr(cfg, "ml_model", "random_forest"))
        ai_active = getattr(cfg, "ml_enabled", False) or cfg.planner in ("ai_astar", "ai_dijkstra")
        if not ai_active or len(self.robots) < 2:
            self.ml_predictions = []
            self.ml_conflict_cells = []
            if not ai_active:
                self._last_ml_latency_ms = 0.0
            if self.coordinator:
                self.coordinator.latest_ml_predictions = []
            return
        try:
            import sys as _sys
            from pathlib import Path as _Path

            _root = _Path(__file__).resolve().parents[3]
            if str(_root) not in _sys.path:
                _sys.path.insert(0, str(_root))
            from ml.src.ml_service import predict_fleet_conflicts

            preds = predict_fleet_conflicts(
                robots=self.robots,
                grid=self.grid,
                tick=self.tick,
                map_preset=cfg.map_preset,
                planner=cfg.planner,
                model_name=self._last_ml_model_used,
            )
            self._ml_runtime_error = None
            self.ml_predictions = preds
            if self.coordinator:
                self.coordinator.latest_ml_predictions = preds
            if preds:
                self._last_ml_latency_ms = float(preds[0].get("batch_latency_ms", 0.0))
                self._last_ml_model_used = str(preds[0].get("model_used", self._last_ml_model_used))
            self.ml_conflict_cells = [
                pr["estimated_conflict_cell"]
                for pr in preds
                if pr.get("conflict_predicted") and pr.get("estimated_conflict_cell")
            ][:15]
        except Exception as exc:
            self._ml_runtime_error = str(exc)
            self.ml_predictions = []
            self.ml_conflict_cells = []

    def configure(self, cfg: SimConfig) -> None:
        """Apply new configuration (call before start or after reset)."""
        self.config = cfg

    def reset(self, preserve_grid: bool = False) -> None:
        """Stop simulation and reset to a clean state."""
        self.running = False
        self.paused = False
        if self._task and not self._task.done():
            self._task.cancel()
        self._task = None
        self.tick = 0
        self.events_log = []
        self.ai_decision_log = []
        self.ml_conflict_cells = []
        self._ml_runtime_error = None
        self._last_ai_replan_tick = {}
        self._recent_ai_pairs = {}
        self.algo_traces_by_key = {}
        self.algo_traces_by_robot = {}
        self.latest_algo_trace = None
        self.trace_history = []
        self.trace_seq = 0
        self.last_trace_overhead_ms = 0.0
        self.active_breakpoint = None
        self.dynamic_obstacles.clear()
        self.festival_state = {}
        self._build_world(preserve_grid=preserve_grid)

    def _is_festival_sale(self) -> bool:
        return (
            getattr(self.config, "scenario_id", None) == "autonomous_festival_sale"
            or self.config.map_preset == "festival_sale"
        )

    def _seed_festival_sale_orders(self) -> None:
        """
        Seed the 29 initial customer orders + 1 reserved urgent order (T030)
        using valid Festival Sale pickup ('P') and delivery ('D1..D4') stations.
        """
        d1, d2, d3, d4 = (18, 2), (18, 10), (18, 19), (18, 27)
        # First 10 orders align naturally with R001..R010 starting at FESTIVAL_PARKING
        orders: list[tuple[tuple[int, int], tuple[int, int], str]] = [
            ((6, 9), d3, "normal"),    # T001 -> R001 (9,0)->(6,9)->(18,19) via (14,9)->(15,9)
            ((6, 20), d2, "normal"),   # T002 -> R002 (20,0)->(6,20)->(18,10) via (15,9)->(14,9)
            ((11, 4), d1, "normal"),   # T003 -> R003 (4,0)->(11,4)->(18,2)
            ((5, 4), d1, "normal"),    # T004 -> R004 (0,0)->(5,4)->(18,2)
            ((14, 24), d4, "normal"),  # T005 -> R005 (24,0)->(14,24)->(18,27)
            ((12, 24), d4, "normal"),  # T006 -> R006 (21,0)->(12,24)->(18,27)
            ((14, 25), d4, "normal"),  # T007 -> R007 (25,0)->(14,25)->(18,27)
            ((11, 25), d4, "high"),    # T008 -> R008 (26,0)->(11,25)->(18,27) (D4 congestion!)
            ((5, 25), d4, "normal"),   # T009 -> R009 (29,0)->(5,25)->(18,27) (low battery R009)
            ((12, 10), d2, "normal"),  # T010 -> R010 (10,0)->(12,10)->(18,10)
            # Wave 2 & 3 (T011..T029) across all 12 racks and 4 delivery stations
            ((6, 9), d3, "low"),    # T011: from D2 -> (6,9) -> D3 via (14,9)->(15,9)
            ((6, 9), d2, "low"),    # T012: from D3 -> (6,9) -> D2 via (15,9)->(14,9)
            ((13, 25), d4, "low"),  # T013
            ((5, 4), d1, "low"),    # T014
            ((6, 24), d3, "low"),   # T015
            ((11, 5), d2, "low"),   # T016
            ((14, 5), d1, "low"),   # T017
            ((12, 20), d3, "low"),  # T018
            ((6, 5), d1, "low"),    # T019
            ((12, 25), d3, "low"),  # T020
            ((13, 9), d3, "low"),   # T021
            ((14, 9), d2, "low"),   # T022
            ((14, 10), d1, "low"),  # T023
            ((13, 20), d2, "low"),  # T024
            ((6, 25), d4, "low"),   # T025
            ((12, 25), d3, "low"),  # T026
            ((13, 24), d4, "low"),  # T027
            ((6, 4), d1, "low"),    # T028
            ((14, 24), d2, "low"),  # T029
        ]
        for idx, ((pr, pc), (dr, dc), prio) in enumerate(orders, start=1):
            self.task_queue.create_task(
                pickup_row=pr,
                pickup_col=pc,
                dropoff_row=dr,
                dropoff_col=dc,
                created_tick=0,
                priority=(prio == "high"),
                priority_level=prio,
                order_code=f"T{idx:03d}",
                deadline_tick=120,
            )

        # T030: Urgent customer order held until tick 40
        t30 = self.task_queue.create_task(
            pickup_row=6,
            pickup_col=9,
            dropoff_row=d3[0],
            dropoff_col=d3[1],
            created_tick=0,
            priority=False,
            priority_level="urgent",
            order_code="T030",
            held=True,
            deadline_tick=75,
        )
        self.festival_state = {
            "active": True,
            "urgent_order_id": t30.task_id,
            "urgent_release_tick": 40,
            "urgent_released": False,
            "urgent_eval": None,
            "fallen_package_enabled": bool(getattr(self.config, "fallen_package_enabled", True)),
            "fallen_package_triggered": False,
            "fallen_package_cell": None,
            "fallen_package_robot_id": None,
            "fallen_package_replan": None,
            "deadlock_breakpoint_hit": False,
            "completed_stopped": False,
            "r009_low_battery_logged": False,
        }

    def _build_world(self, preserve_grid: bool = False) -> None:
        """(Re-)initialise grid, robots, task queue, and coordinator."""
        cfg = self.config
        self._rng = random.Random(cfg.seed)

        # Grid
        if preserve_grid:
            if self._custom_grid is not None:
                self.grid = self._custom_grid.clone()
            elif self.grid is None or self.grid.width != cfg.grid_width or self.grid.height != cfg.grid_height:
                self.grid = get_preset(cfg.map_preset, cfg.grid_width, cfg.grid_height)
        elif cfg.map_preset == "random":
            self.grid = generate_random(
                cfg.grid_width, cfg.grid_height,
                obstacle_density=0.15, seed=cfg.seed,
            )
        elif cfg.map_preset == "custom":
            if self._custom_grid is not None:
                self.grid = self._custom_grid.clone()
            else:
                self.grid = get_preset("warehouse", cfg.grid_width, cfg.grid_height)
        else:
            self.grid = get_preset(cfg.map_preset, cfg.grid_width, cfg.grid_height)

        is_festival = self._is_festival_sale()
        if is_festival and not preserve_grid:
            self.grid = get_preset("festival_sale", 30, 20)
            charging_positions = list(FESTIVAL_PARKING[:cfg.num_robots])
        else:
            # Configure CHARGING ('C') start bays equal to num_robots and spawn robots there
            existing_charging = self.grid.find_cells(CellType.CHARGING)
            charging_positions = []
            if (cfg.map_preset == "custom" or preserve_grid) and existing_charging:
                num = min(cfg.num_robots, len(existing_charging))
                charging_positions = list(existing_charging[:num])
                if not preserve_grid:
                    for r, c in existing_charging[num:]:
                        self.grid.set_cell(r, c, CellType.FREE)

            # Ensure all requested robots have a charging spot
            if len(charging_positions) < cfg.num_robots:
                needed = cfg.num_robots - len(charging_positions)
                already_set = set(charging_positions)
                row_0_free = [
                    (0, c) for c in range(1, self.grid.width - 1)
                    if self.grid.cell_type(0, c) == CellType.FREE and (0, c) not in already_set
                ]
                row_1_free = [
                    (1, c) for c in range(1, self.grid.width - 1)
                    if self.grid.cell_type(1, c) == CellType.FREE and (1, c) not in already_set
                ]
                all_free = [
                    (r, c)
                    for r in range(2, self.grid.height)
                    for c in range(self.grid.width)
                    if self.grid.cell_type(r, c) == CellType.FREE and (r, c) not in already_set
                ]
                candidates = row_0_free + row_1_free + all_free
                charging_positions.extend(candidates[:needed])

            for r, c in charging_positions:
                self.grid.set_cell(r, c, CellType.CHARGING)

        # Spawn all robots on their respective start/parking bays
        self.robots = []
        for i, (r, c) in enumerate(charging_positions):
            robot = Robot(
                robot_id=i + 1,
                row=r, col=c,
                color=ROBOT_COLORS[i % len(ROBOT_COLORS)],
                start_pos=(r, c),
                battery_capacity_wh=getattr(cfg, "battery_capacity_wh", 100.0),
                energy_drain_move_wh=getattr(cfg, "energy_drain_move_wh", 0.45),
                energy_drain_wait_wh=getattr(cfg, "energy_drain_wait_wh", 0.05),
            )
            if is_festival and robot.robot_id == 9:
                # Event 7: configure R009 with lower initial battery level
                robot.battery_pct = 40.0
                robot.energy_consumed_wh = 60.0
            self.robots.append(robot)

        # Reset heatmaps & stress state
        self.movement_heat = [[0.0] * self.grid.width for _ in range(self.grid.height)]
        self.wait_heat = [[0.0] * self.grid.width for _ in range(self.grid.height)]
        self.conflict_heat = [[0.0] * self.grid.width for _ in range(self.grid.height)]
        self.congestion_heat = [[0.0] * self.grid.width for _ in range(self.grid.height)]
        self.deadlock_heat = [[0.0] * self.grid.width for _ in range(self.grid.height)]
        self.energy_heat = [[0.0] * self.grid.width for _ in range(self.grid.height)]
        self.charging_heat = [[0.0] * self.grid.width for _ in range(self.grid.height)]
        self.time_series = []
        self.disabled_chargers.clear()
        self.disabled_dropoffs.clear()
        self.temp_obstacles.clear()
        self.dynamic_obstacles.clear()
        self.comms_blackout_until = 0
        self.dispatch_queue_active = False
        self.wait_for_robots_free = False
        self.algo_traces_by_key = {}
        self.algo_traces_by_robot = {}
        self.latest_algo_trace = None
        self.trace_history = []
        self.trace_seq = 0
        self.last_trace_overhead_ms = 0.0
        self.active_breakpoint = None
        self.festival_state = {}

        # Tasks
        self.task_queue = TaskQueue()
        self.metrics = MetricsCollector()

        if is_festival:
            self._seed_festival_sale_orders()
            self.dispatch_queue_active = True
            self.events_log.append({
                "type": "scenario_init",
                "tick": 0,
                "details": "29 orders released · T030 urgent order queued for t=40",
            })
        elif getattr(cfg, "auto_assign_tasks", False) and cfg.task_rate > 0:
            storage_cells = self.grid.find_cells(CellType.STORAGE)
            dropoff_cells = self.grid.find_cells(CellType.DROPOFF)
            if storage_cells and dropoff_cells:
                # Guarantee tasks for all pickup cells; prioritize user-placed or custom storage cells
                task_cells = list(reversed(storage_cells)) if (preserve_grid or cfg.map_preset == "custom") else storage_cells
                for pr, pc in task_cells:
                    dr, dc = self._rng.choice(dropoff_cells)
                    self.task_queue.create_task(pr, pc, dr, dc, self.tick)
                # If robots outnumber storage cells, generate additional random tasks up to num_robots
                while len(self.task_queue.get_pending()) < cfg.num_robots:
                    self._generate_random_task()
            else:
                for _ in range(cfg.num_robots):
                    self._generate_random_task()

        # Coordinator
        self.coordinator = SwarmCoordinator(
            grid=self.grid,
            robots=self.robots,
            task_queue=self.task_queue,
            metrics=self.metrics,
            planner=cfg.planner,
            heuristic=cfg.heuristic,
            connectivity=cfg.connectivity,
            allocation=cfg.allocation,
            auto_assign_tasks=getattr(cfg, "auto_assign_tasks", False),
            battery_enabled=getattr(cfg, "battery_enabled", True),
            low_battery_threshold=getattr(cfg, "low_battery_threshold", 20.0),
            charging_speed_pct=getattr(cfg, "charging_speed_pct", 8.0),
            battery_safety_margin_pct=getattr(cfg, "battery_safety_margin_pct", 10.0),
            disabled_chargers=self.disabled_chargers,
            ml_enabled=getattr(cfg, "ml_enabled", False) or cfg.planner in ("ai_astar", "ai_dijkstra"),
            festival_mode=is_festival,
            passing_bays={FESTIVAL_PASSING_BAY} if is_festival else None,
            delivery_stations={(d["row"], d["col"]) for d in FESTIVAL_DELIVERIES} if is_festival else None,
            parking_positions=FESTIVAL_PARKING if is_festival else None,
            tracing_enabled=getattr(cfg, "tracing_enabled", True),
            detailed_tracing=getattr(cfg, "detailed_tracing", True),
        )
        if is_festival:
            # Immediately assign initial wave (T001..T010) at t=0 so grid shows initial state before Start
            self.coordinator._allocate_tasks(0)
            self.coordinator._plan_paths(0)
            self.coordinator._rebuild_reservations(0)
            self.coordinator._sync_robot_display_fields()
            if getattr(cfg, "tracing_enabled", True):
                for tr in self.coordinator.tick_traces:
                    self._record_trace(tr)
            self._append_events(self.coordinator.events)

    def start(self) -> None:
        """Start the simulation loop."""
        if self.running:
            if self.paused:
                self.paused = False
            return
        if not self.robots or self.grid is None:
            self._build_world(preserve_grid=True)
        self.running = True
        self.paused = False
        loop = asyncio.get_event_loop()
        self._task = loop.create_task(self._loop())

    def pause(self) -> None:
        self.paused = True

    def resume(self) -> None:
        self.paused = False

    async def step(self) -> dict:
        """Advance exactly one tick and return the state snapshot."""
        self._tick_once()
        return self._state_snapshot()

    async def step_to_next_event(self, max_ticks: int = 200) -> dict:
        """Advance tick-by-tick until the next meaningful simulation event occurs."""
        meaningful = {
            "deadlock_detected",
            "deadlock_yielding",
            "deadlock_resolved",
            "dynamic_obstacle",
            "replan",
            "urgent_order_released",
            "charging_started",
            "charging_completed",
            "ml_conflict_warning",
            "task_completed",
            "simulation_completed",
        }
        start_len = len(self.events_log)
        for _ in range(max_ticks):
            if self._is_festival_sale() and self.festival_state.get("completed_stopped"):
                break
            self._tick_once()
            new_events = self.events_log[start_len:]
            start_len = len(self.events_log)
            if any(ev.get("type") in meaningful for ev in new_events):
                break
            if self._is_festival_sale() and self.festival_state.get("completed_stopped"):
                break
        if self.running:
            self.paused = True
        return self._state_snapshot()

    # ------------------------------------------------------------------
    # Main loop
    # ------------------------------------------------------------------

    async def _loop(self) -> None:
        """Asyncio task: advance ticks at the configured speed."""
        try:
            while self.running:
                if self.paused:
                    await asyncio.sleep(0.05)
                    continue
                t0 = time.perf_counter()
                self._tick_once()
                state = self._state_snapshot()
                if self._broadcast_fn:
                    await self._broadcast_fn(state)
                # Sleep to maintain tick rate (speed multiplier)
                target_period = 1.0 / (settings.default_tick_rate_hz * self.config.speed)
                elapsed = time.perf_counter() - t0
                sleep_time = max(0.0, target_period - elapsed)
                await asyncio.sleep(sleep_time)
        except asyncio.CancelledError:
            pass

    # ------------------------------------------------------------------
    # Core tick logic
    # ------------------------------------------------------------------

    def _tick_once(self) -> None:
        """Advance the simulation by exactly one tick."""
        if self._is_festival_sale() and self.festival_state.get("completed_stopped"):
            self.running = False
            self.paused = False
            return

        self.tick += 1
        cfg = self.config
        pre_events: list[dict] = []

        if self._is_festival_sale():
            pre_events.extend(self._run_festival_pre_tick_events())

        # Expire temporary obstacles from stress testing
        expired = [pos for pos, exp in self.temp_obstacles.items() if self.tick >= exp]
        for pos in expired:
            del self.temp_obstacles[pos]
            if self.grid.in_bounds(pos[0], pos[1]) and self.grid.cell_type(pos[0], pos[1]) == CellType.OBSTACLE:
                self.grid.set_cell(pos[0], pos[1], CellType.FREE)

        # If waiting for currently busy robots to finish before starting queued orders:
        if self.wait_for_robots_free and self.busy_robot_count() == 0:
            released = self.task_queue.release_held()
            self.wait_for_robots_free = False
            self.dispatch_queue_active = True
            self.events_log.append({
                "type": "queue_started_after_free",
                "tick": self.tick,
                "released": released,
            })

        # Auto-generate tasks only if auto_assign_tasks is True
        if getattr(cfg, "auto_assign_tasks", False) and self._rng.random() < cfg.task_rate:
            self._generate_random_task()

        tick_events: list[dict] = []

        # Real-time ML conflict prediction & cost-aware coordination (retains 100% deterministic safety)
        ml_events: list[dict] = []
        ai_active = getattr(cfg, "ml_enabled", False) or cfg.planner in ("ai_astar", "ai_dijkstra")
        if ai_active and len(self.robots) >= 2:
            try:
                import sys as _sys
                from pathlib import Path as _Path
                _root = _Path(__file__).resolve().parents[3]
                if str(_root) not in _sys.path:
                    _sys.path.insert(0, str(_root))
                from ml.src.ml_service import predict_fleet_conflicts
                from app.swarm.adaptive_coordinator import evaluate_and_select_action

                preds = predict_fleet_conflicts(
                    robots=self.robots,
                    grid=self.grid,
                    tick=self.tick,
                    map_preset=cfg.map_preset,
                    planner=cfg.planner,
                    model_name=getattr(cfg, "ml_model", "random_forest"),
                )
                self._ml_runtime_error = None
                self.ml_predictions = preds
                if self.coordinator:
                    self.coordinator.latest_ml_predictions = preds
                if preds:
                    self._last_ml_latency_ms = float(preds[0].get("batch_latency_ms", 0.0))
                    self._last_ml_model_used = str(preds[0].get("model_used", getattr(cfg, "ml_model", "random_forest")))

                self.ml_conflict_cells = [
                    pr["estimated_conflict_cell"]
                    for pr in preds
                    if pr.get("conflict_predicted") and pr.get("estimated_conflict_cell")
                ][:15]

                if cfg.coordination == "swarm" and self.coordinator:
                    vr = self.coordinator.reservation.get_vertex_reservations()
                    intervened = 0
                    for pr in preds:
                        if intervened >= 2:
                            break
                        if not pr.get("intervention_recommended") and pr.get("conflict_probability", 0.0) < 0.50:
                            continue
                        pair_key = (min(pr["robot_a_id"], pr["robot_b_id"]), max(pr["robot_a_id"], pr["robot_b_id"]))
                        if self.tick - self._recent_ai_pairs.get(pair_key, -999) < 3:
                            continue
                        ra = next((x for x in self.robots if x.robot_id == pr["robot_a_id"]), None)
                        rb = next((x for x in self.robots if x.robot_id == pr["robot_b_id"]), None)
                        if not ra or not rb or not (ra.path or rb.path):
                            continue
                        if not ra.path or not rb.path:
                            continue

                        decision = evaluate_and_select_action(
                            ra=ra,
                            rb=rb,
                            prediction=pr,
                            grid=self.grid,
                            robots=self.robots,
                            planner_name=cfg.planner,
                            heuristic=cfg.heuristic,
                            connectivity=cfg.connectivity,
                            vertex_reservations=vr,
                            all_predictions=preds,
                            current_tick=self.tick,
                            last_replan_tick_by_robot=self._last_ai_replan_tick,
                            cooldown_ticks=3,
                        )
                        actor = next((x for x in self.robots if x.robot_id == decision.acting_robot_id), None)
                        orig_route = [[r, c] for r, c in (actor.path[:10] if actor else [])]

                        if actor and decision.updated_path is not None and decision.selected_action != "CONTINUE":
                            self.ml_warnings_count += 1
                            actor.set_path(decision.updated_path, actor.goal, replan_ms=decision.replan_ms or None)
                            self.coordinator.reservation.release_robot(actor.robot_id)
                            self.coordinator.reservation.reserve_path(
                                actor.robot_id, actor.path, (actor.row, actor.col), self.tick
                            )
                            if decision.selected_action in ("DETOUR", "REPLAN"):
                                self._last_ai_replan_tick[actor.robot_id] = self.tick
                                actor.replan_count += 1
                                self.metrics.record_replan()
                            actor.set_decision(
                                f"ai_{decision.selected_action.lower()}",
                                f"AI {decision.selected_action} vs R{decision.partner_robot_id} ({pr['conflict_probability'] * 100:.0f}% risk)",
                                reason=decision.reason,
                                conflicting_robot_id=decision.partner_robot_id,
                                reserved_cells=[pr["estimated_conflict_cell"]] if pr.get("estimated_conflict_cell") else [],
                                alt_route_available=True,
                                expected_wait_ticks=decision.yield_ticks,
                            )

                        self._recent_ai_pairs[pair_key] = self.tick
                        intervened += 1

                        rec_entry = {
                            "tick": self.tick,
                            "robot_ids": f"R{pr['robot_a_id']:03d} & R{pr['robot_b_id']:03d}",
                            "acting_robot": f"R{decision.acting_robot_id:03d}",
                            "algorithm": cfg.planner,
                            "ml_model": pr.get("model_used", self._last_ml_model_used),
                            "conflict_probability": round(float(pr["conflict_probability"]), 4),
                            "conflict_type": pr.get("conflict_type", "Cell Conflict"),
                            "conflict_cell": pr.get("estimated_conflict_cell"),
                            "original_route": orig_route,
                            "candidate_costs": decision.candidate_costs,
                            "selected_action": decision.selected_action,
                            "reason": decision.reason,
                            "updated_route": [[r, c] for r, c in (actor.path[:10] if actor else [])],
                            "outcome": "Conflict mitigated deterministically",
                        }
                        self.ai_decision_log.append(rec_entry)
                        if len(self.ai_decision_log) > 120:
                            self.ai_decision_log = self.ai_decision_log[-120:]
                        self._persist_ai_decision(rec_entry)

                        if decision.selected_action != "CONTINUE":
                            ml_events.append({
                                "type": "ml_conflict_warning",
                                "tick": self.tick,
                                "robot_id": decision.acting_robot_id,
                                "details": (
                                    f"AI {decision.selected_action} for R{decision.acting_robot_id:03d} & "
                                    f"R{decision.partner_robot_id:03d} ({pr['conflict_type']}, "
                                    f"p={pr['conflict_probability'] * 100:.0f}%): {decision.reason}"
                                ),
                            })
            except Exception as exc:
                self._ml_runtime_error = str(exc)
                self.ml_predictions = []
                self.ml_conflict_cells = []
        else:
            self.ml_predictions = []
            self.ml_conflict_cells = []
            if self.coordinator:
                self.coordinator.latest_ml_predictions = []

        if self.tick <= self.comms_blackout_until:
            # Communication interruption: freeze new allocations/replans briefly
            tick_events.append({"type": "comms_interrupted", "tick": self.tick})
        elif cfg.coordination == "swarm" and self.coordinator:
            # --- SWARM mode: coordinator handles everything ---
            tick_events = self.coordinator.tick(
                self.tick, allow_queue_dispatch=self.dispatch_queue_active
            )
        else:
            # --- NAIVE mode: each robot moves independently ---
            tick_events = self._naive_tick()

        # Turn off one-shot queue dispatch automatically once all pending/active orders finish
        if self.dispatch_queue_active and not getattr(cfg, "auto_assign_tasks", False):
            remaining_work = (
                len(self.task_queue.get_pending())
                + sum(
                    1
                    for t in self.task_queue.get_all()
                    if t.status in (TaskStatus.ASSIGNED, TaskStatus.IN_FLIGHT)
                )
            )
            if remaining_work == 0:
                self.dispatch_queue_active = False
                self.events_log.append({
                    "type": "queue_completed",
                    "tick": self.tick,
                })

        # Accumulate heatmaps & notify completion hooks
        if ml_events:
            tick_events = [*ml_events, *tick_events]
        if pre_events:
            tick_events = [*pre_events, *tick_events]

        if self._is_festival_sale():
            post_events = self._run_festival_post_tick_events(tick_events)
            if post_events:
                tick_events.extend(post_events)

        self._record_general_traces_and_breakpoints(tick_events, ml_events)
        self._update_telemetry(tick_events)
        self._append_events(tick_events)

    def _record_trace(self, trace: dict) -> None:
        if not getattr(self.config, "tracing_enabled", True):
            return
        self.trace_seq += 1
        tr = dict(trace)
        tr["run_id"] = self.run_id
        if not tr.get("event_id"):
            tr["event_id"] = f"tr-{tr.get('tick', self.tick)}-{self.trace_seq}"
        self.algo_traces_by_key[tr["algorithm_key"]] = tr
        if tr.get("robot_id") is not None:
            self.algo_traces_by_robot[int(tr["robot_id"])] = tr
        self.latest_algo_trace = tr
        self.trace_history.append(tr)
        if len(self.trace_history) > 250:
            self.trace_history = self.trace_history[-250:]

    def _append_events(self, events: list[dict]) -> None:
        """Annotate events with trace/algorithm metadata and append to bounded log."""
        if not events:
            return
        ev_map = {
            "task_assigned": ("task_allocation", "allocate_tasks()"),
            "pickup": ("robot_movement", "_process_dwell_phases()"),
            "task_completed": ("task_completion", "_handle_arrival()"),
            "deadlock_detected": ("cycle_detection", "find_cycles()"),
            "deadlock_yielding": ("passing_bay", "find_accessible_passing_bay()"),
            "deadlock_resolved": ("deadlock_resolution", "detect_and_resolve_deadlocks()"),
            "dynamic_obstacle": ("dynamic_replan", "replan()"),
            "replan": ("dynamic_replan", "replan()"),
            "conflict_resolved": ("collision_avoidance", "_execute_moves()"),
            "ml_conflict_warning": ("ml_conflict", "predict_fleet_conflicts()"),
        }
        for raw in events:
            ev = dict(raw)
            etype = str(ev.get("type", ""))
            algo_key, fn_name = ev_map.get(etype, (self.config.planner, "_tick_once()"))
            ev.setdefault("algorithm", algo_key)
            ev.setdefault("function_name", fn_name)
            if not ev.get("trace_id"):
                rid = ev.get("robot_id")
                match = next(
                    (
                        t for t in reversed(self.trace_history)
                        if t.get("tick") == ev.get("tick")
                        and t.get("algorithm_key") == algo_key
                        and (rid is None or t.get("robot_id") == rid)
                    ),
                    self.algo_traces_by_key.get(algo_key),
                )
                if match:
                    ev["trace_id"] = match.get("event_id")
                    ev.setdefault("selected_action", match.get("decision"))
                    ev.setdefault("outcome", match.get("summary"))
            self.events_log.append(ev)
        if len(self.events_log) > 500:
            self.events_log = self.events_log[-500:]

    def _record_general_traces_and_breakpoints(
        self, tick_events: list[dict], ml_events: list[dict]
    ) -> None:
        """Record structured execution traces across all scenarios and evaluate breakpoints."""
        cfg = self.config
        self.active_breakpoint = None
        if getattr(cfg, "tracing_enabled", True):
            t0_trace = time.perf_counter()
            if self.coordinator and self.coordinator.tick_traces and not self._is_festival_sale():
                prio_order = {
                    "cycle_detection": 6,
                    "deadlock_resolution": 6,
                    "passing_bay": 5,
                    "dynamic_replan": 4,
                    "collision_avoidance": 3,
                    "reservation_table": 3,
                    "task_allocation": 2,
                    "task_completion": 2,
                    "wait_for_graph": 1,
                    "reserve_path": 1,
                    "astar": 1,
                    "dijkstra": 1,
                    "ai_astar": 1,
                    "ai_dijkstra": 1,
                    "robot_movement": 0,
                }
                sorted_traces = sorted(
                    self.coordinator.tick_traces,
                    key=lambda tr: prio_order.get(tr["algorithm_key"], 0),
                )
                for tr in sorted_traces:
                    self._record_trace(tr)

            if ml_events or (self.ml_predictions and not self._is_festival_sale()):
                preds_src = self.ml_predictions
                if preds_src:
                    top_p = preds_src[0]
                    latest_dec = self.ai_decision_log[-1] if self.ai_decision_log else None
                    ml_tr = build_trace(
                        "ml_conflict",
                        "ml_intervention" if (ml_events or top_p.get("intervention_recommended")) else "ml_score",
                        self.tick,
                        {
                            "model_used": top_p.get("model_used"),
                            "pair": f"R{top_p['robot_a_id']:03d} & R{top_p['robot_b_id']:03d}",
                            "conflict_probability": top_p.get("conflict_probability"),
                            "conflict_cell": top_p.get("estimated_conflict_cell"),
                            "conflict_type": top_p.get("conflict_type"),
                            "selected_action": latest_dec.get("selected_action") if latest_dec else "Monitor",
                            "threshold": top_p.get("intervention_threshold", 0.5),
                            "horizon_ticks": 5,
                            "latency_ms": top_p.get("batch_latency_ms"),
                        },
                        summary=(
                            str(ml_events[0].get("details"))
                            if ml_events
                            else f"ML {top_p.get('model_used')}: p={top_p.get('conflict_probability', 0)*100:.0f}%"
                        ),
                        robot_id=top_p["robot_a_id"],
                        event_type="ml_prediction",
                        execution_time_ms=top_p.get("batch_latency_ms"),
                        decision=latest_dec.get("selected_action") if latest_dec else "Monitor",
                        explanation=(
                            latest_dec.get("reason")
                            if latest_dec
                            else f"{top_p.get('model_used')} scored R{top_p['robot_a_id']:03d} & R{top_p['robot_b_id']:03d} at {top_p.get('conflict_probability', 0)*100:.0f}% risk."
                        ),
                    )
                    self._record_trace(ml_tr)
            coord_ov = float(getattr(self.coordinator, "tick_trace_overhead_ms", 0.0)) if self.coordinator else 0.0
            self.last_trace_overhead_ms = round(coord_ov + (time.perf_counter() - t0_trace) * 1000.0, 4)
        else:
            self.last_trace_overhead_ms = 0.0

        # Evaluate configurable debugging breakpoints cleanly across all scenarios
        bp: dict | None = None
        if getattr(cfg, "break_on_deadlock", False) and any(ev.get("type") == "deadlock_detected" for ev in tick_events):
            ev = next(ev for ev in tick_events if ev.get("type") == "deadlock_detected")
            bp = {"type": "deadlock", "tick": self.tick, "details": ev.get("details", "Deadlock detected"), "robot_id": ev.get("leader")}
        elif getattr(cfg, "break_on_conflict", False) and any(ev.get("type") in ("conflict_resolved", "collision") for ev in tick_events):
            ev = next(ev for ev in tick_events if ev.get("type") in ("conflict_resolved", "collision"))
            bp = {"type": "conflict", "tick": self.tick, "details": f"Conflict check on R{ev.get('robot_id', '?')}", "robot_id": ev.get("robot_id")}
        elif getattr(cfg, "break_on_replan", False) and any(ev.get("type") in ("replan", "dynamic_obstacle") for ev in tick_events):
            ev = next(ev for ev in tick_events if ev.get("type") in ("replan", "dynamic_obstacle"))
            bp = {"type": "replan", "tick": self.tick, "details": ev.get("details", "Dynamic re-planning triggered"), "robot_id": ev.get("robot_id")}
        elif getattr(cfg, "break_on_ml_intervention", False) and ml_events:
            ev = ml_events[0]
            bp = {"type": "ml_intervention", "tick": self.tick, "details": ev.get("details", "ML conflict intervention"), "robot_id": ev.get("robot_id")}
        elif getattr(cfg, "break_on_task_completion", False) and any(ev.get("type") == "task_completed" for ev in tick_events):
            ev = next(ev for ev in tick_events if ev.get("type") == "task_completed")
            bp = {"type": "task_completion", "tick": self.tick, "details": f"Order T{ev.get('task_id', '?')} completed", "robot_id": ev.get("robot_id")}

        if bp is not None:
            self.paused = True
            self.active_breakpoint = bp

    def _run_festival_pre_tick_events(self) -> list[dict]:
        """Execute Festival Sale timed releases and dynamic obstacle checks cleanly."""
        events: list[dict] = []
        fs = self.festival_state

        # Event 5: Urgent order T030 release at tick 40
        if not fs.get("urgent_released") and self.tick >= int(fs.get("urgent_release_tick", 40)):
            t30 = self.task_queue.get_by_id(int(fs.get("urgent_order_id", 30)))
            if t30:
                t30.held = False
                t30.created_tick = self.tick
                fs["urgent_released"] = True
                events.append({
                    "type": "urgent_order_released",
                    "tick": self.tick,
                    "task_id": t30.task_id,
                    "deadline_tick": t30.deadline_tick,
                    "details": f"T{t30.task_id:03d} urgent order released (deadline t={t30.deadline_tick})",
                })

        # Event 4: Fallen package dynamic obstacle on R005's (or eligible robot's) remaining path
        if (
            getattr(self.config, "fallen_package_enabled", True)
            and not fs.get("fallen_package_triggered")
            and self.tick >= 28
        ):
            occupied = {(r.row, r.col) for r in self.robots}
            protected = (
                {FESTIVAL_PASSING_BAY}
                | set(FESTIVAL_PARKING)
                | set(FESTIVAL_CHARGERS)
                | {(d["row"], d["col"]) for d in FESTIVAL_DELIVERIES}
            )
            all_goals = {r.goal for r in self.robots if r.goal is not None}

            # Prioritize R005 first, then any active robot with >= 4 steps left
            candidates = sorted(
                [r for r in self.robots if not r.failed and len(r.path) >= 4 and r.goal is not None],
                key=lambda r: (0 if r.robot_id == 5 else 1, r.robot_id),
            )
            for target_r in candidates:
                # Prefer an unobstructed cell 1-3 steps ahead (e.g. bottom aisle row >= 14)
                path_indices = sorted(
                    range(1, len(target_r.path) - 1),
                    key=lambda idx: (0 if target_r.path[idx][0] >= 14 else 1, abs(idx - 2)),
                )
                chosen_cell: tuple[int, int] | None = None
                alt_res = None
                for idx in path_indices:
                    cell = target_r.path[idx]
                    if cell in occupied or cell in protected or cell in all_goals:
                        continue
                    if self.grid.cell_type(cell[0], cell[1]) != CellType.FREE:
                        continue
                    # Verify an alternative path exists around this obstacle
                    test_res = replan(
                        self.grid,
                        (target_r.row, target_r.col),
                        target_r.goal,
                        planner=self.config.planner,
                        heuristic=self.config.heuristic,
                        connectivity=self.config.connectivity,
                        penalised_cells={cell},
                    )
                    if test_res.success and test_res.path and cell not in test_res.path:
                        chosen_cell = cell
                        alt_res = test_res
                        break

                if chosen_cell is not None and alt_res is not None:
                    prev_path = list(target_r.path)
                    prev_cost = target_r.last_plan_cost or float(len(prev_path))
                    self.grid.set_cell(chosen_cell[0], chosen_cell[1], CellType.OBSTACLE)
                    self.dynamic_obstacles.add(chosen_cell)
                    if self.coordinator:
                        self.coordinator.reservation.release_robot(target_r.robot_id)
                    target_r.set_path(
                        alt_res.path,
                        target_r.goal,
                        replan_ms=alt_res.runtime_ms,
                        cost=alt_res.cost,
                        nodes=alt_res.expanded_nodes,
                    )
                    target_r.previous_path = prev_path
                    target_r.replan_count += 1
                    self.metrics.record_replan()
                    self.metrics.record_plan(alt_res.expanded_nodes, alt_res.runtime_ms)
                    if self.coordinator:
                        self.coordinator.reservation.reserve_path(
                            target_r.robot_id, alt_res.path, (target_r.row, target_r.col), self.tick
                        )
                    target_r.set_decision(
                        "detour_replan",
                        f"Fallen package at ({chosen_cell[1]},{chosen_cell[0]}) — replanned {len(prev_path)}->{len(alt_res.path)} steps",
                        reason=f"{self.config.planner.upper()} expanded {alt_res.expanded_nodes} nodes ({alt_res.runtime_ms:.2f} ms)",
                        reserved_cells=[[chosen_cell[0], chosen_cell[1]]],
                        alt_route_available=True,
                    )
                    fs["fallen_package_triggered"] = True
                    fs["fallen_package_cell"] = [chosen_cell[0], chosen_cell[1]]
                    fs["fallen_package_robot_id"] = target_r.robot_id
                    fs["fallen_package_replan"] = {
                        "robot": f"R{target_r.robot_id:03d}",
                        "obstacle": [chosen_cell[0], chosen_cell[1]],
                        "previous_cost": round(prev_cost, 2),
                        "new_cost": round(alt_res.cost, 2),
                        "previous_steps": len(prev_path),
                        "new_steps": len(alt_res.path),
                        "nodes_expanded": alt_res.expanded_nodes,
                        "runtime_ms": round(alt_res.runtime_ms, 3),
                        "planner": self.config.planner,
                    }
                    events.append({
                        "type": "dynamic_obstacle",
                        "tick": self.tick,
                        "robot_id": target_r.robot_id,
                        "cell": [chosen_cell[0], chosen_cell[1]],
                        "details": f"Carton at ({chosen_cell[1]},{chosen_cell[0]}) · aisle closed",
                    })
                    events.append({
                        "type": "replan",
                        "tick": self.tick,
                        "robot_id": target_r.robot_id,
                        "replan_ms": round(alt_res.runtime_ms, 3),
                        "nodes_expanded": alt_res.expanded_nodes,
                        "details": (
                            f"R{target_r.robot_id:03d} {self.config.planner.upper()} · "
                            f"{len(prev_path)} -> {len(alt_res.path)} steps · {alt_res.expanded_nodes} expanded"
                        ),
                    })
                    self._record_trace(build_trace(
                        "dynamic_replan",
                        "dijkstra_replan" if "dijkstra" in self.config.planner else "astar_replan",
                        self.tick,
                        {
                            "obstacle": f"({chosen_cell[1]},{chosen_cell[0]})",
                            "robot": f"R{target_r.robot_id:03d}",
                            "previous_cost": round(prev_cost, 2),
                            "new_cost": round(alt_res.cost, 2),
                            "nodes_expanded": alt_res.expanded_nodes,
                            "replan_ms": round(alt_res.runtime_ms, 3),
                        },
                        summary=f"Obstacle ({chosen_cell[1]},{chosen_cell[0]}) · {self.config.planner} recalculated R{target_r.robot_id:03d}",
                    ))
                    break

        return events

    def _run_festival_post_tick_events(self, tick_events: list[dict]) -> list[dict]:
        """Handle traces, MoRoOp SLA eval for T030, Break on Deadlock, and automatic completion."""
        events: list[dict] = []
        fs = self.festival_state

        # Record traces from coordinator & ML predictions (prioritizing critical events)
        if getattr(self.config, "tracing_enabled", True) and self.coordinator and self.coordinator.tick_traces:
            prio_order = {
                "cycle_detection": 6,
                "deadlock_resolution": 6,
                "passing_bay": 5,
                "dynamic_replan": 4,
                "collision_avoidance": 3,
                "reservation_table": 3,
                "task_allocation": 2,
                "task_completion": 2,
                "wait_for_graph": 1,
                "reserve_path": 1,
                "astar": 0,
                "dijkstra": 0,
                "ai_astar": 0,
                "ai_dijkstra": 0,
                "robot_movement": 0,
            }
            sorted_traces = sorted(
                self.coordinator.tick_traces,
                key=lambda tr: prio_order.get(tr["algorithm_key"], 0),
            )
            for tr in sorted_traces:
                self._record_trace(tr)

        if getattr(self.config, "tracing_enabled", True) and self.ml_predictions:
            top_p = self.ml_predictions[0]
            ml_trace = build_trace(
                "ml_conflict",
                "ml_intervention" if top_p.get("intervention_recommended") else "ml_score",
                self.tick,
                {
                    "model_used": top_p.get("model_used"),
                    "pair": f"R{top_p['robot_a_id']:03d} & R{top_p['robot_b_id']:03d}",
                    "conflict_probability": top_p.get("conflict_probability"),
                    "conflict_cell": top_p.get("estimated_conflict_cell"),
                    "conflict_type": top_p.get("conflict_type"),
                },
                summary=f"ML {top_p.get('model_used')}: p={top_p.get('conflict_probability', 0)*100:.0f}%",
                robot_id=top_p["robot_a_id"],
                event_type="ml_prediction",
                execution_time_ms=top_p.get("batch_latency_ms"),
            )
            self._record_trace(ml_trace)
            if any(ev.get("type") == "ml_conflict_warning" for ev in tick_events):
                self.latest_algo_trace = ml_trace

        # Log R009 low-battery trigger once
        r009 = next((r for r in self.robots if r.robot_id == 9), None)
        if r009 and not fs.get("r009_low_battery_logged") and r009.charging_target is not None:
            fs["r009_low_battery_logged"] = True
            events.append({
                "type": "battery_low_reroute",
                "tick": self.tick,
                "robot_id": 9,
                "details": f"R009 battery {r009.battery_pct:.0f}% -> routing to charger ({r009.charging_target[1]},{r009.charging_target[0]})",
            })

        # Event 5: MoRoOp SLA evaluation once T030 is assigned and completed
        t30 = self.task_queue.get_by_id(int(fs.get("urgent_order_id", 30)))
        if t30 and fs.get("urgent_released"):
            if t30.assigned_robot_id is not None and fs.get("urgent_eval") is None:
                assigned_r = next((r for r in self.robots if r.robot_id == t30.assigned_robot_id), None)
                moroop_res: dict[str, Any] = {"available": False, "status": "Unavailable"}
                if assigned_r:
                    try:
                        import sys as _sys
                        from pathlib import Path as _Path
                        _root = _Path(__file__).resolve().parents[3]
                        if str(_root) not in _sys.path:
                            _sys.path.insert(0, str(_root))
                        from ml.src.ml_service import predict_job_delay_moroop
                        moroop_res = predict_job_delay_moroop(
                            assigned_r, t30, self.robots, self.tick,
                            model_name=getattr(self.config, "ml_model", "random_forest"),
                        )
                    except Exception:
                        moroop_res = {"available": False, "status": "MoRoOp SLA model unavailable"}
                fs["urgent_eval"] = {
                    "order_code": t30.order_code,
                    "assigned_robot": f"R{t30.assigned_robot_id:03d}",
                    "assigned_tick": t30.assigned_tick,
                    "deadline_tick": t30.deadline_tick,
                    "completed_tick": t30.completed_tick,
                    "delay_ticks": t30.delay_ticks,
                    "on_time": t30.on_time,
                    "moroop_prediction": moroop_res,
                }
            elif fs.get("urgent_eval") is not None and t30.status in (TaskStatus.DONE, TaskStatus.FAILED):
                fs["urgent_eval"]["completed_tick"] = t30.completed_tick
                fs["urgent_eval"]["delay_ticks"] = t30.delay_ticks
                fs["urgent_eval"]["on_time"] = t30.on_time

        # Break on Deadlock (Section 10)
        if self.coordinator and self.coordinator.new_deadlock_this_tick:
            if getattr(self.config, "break_on_deadlock", False):
                self.paused = True
                fs["deadlock_breakpoint_hit"] = True
        elif self.coordinator and not self.coordinator.active_deadlocks:
            fs["deadlock_breakpoint_hit"] = False

        # Event 8 & Dock Clearance: once no pending orders remain, idle robots vacate delivery
        # stations / return to parking immediately so remaining in-flight deliveries can dock.
        pending_now = self.task_queue.get_pending(include_held=True)
        if not pending_now and self.coordinator:
            for r in self.robots:
                if r.failed or getattr(r, "battery_depleted", False):
                    continue
                if r.state == RobotState.IDLE and not r.returning_to_park and not r.parked and r.charging_target is None:
                    if r.start_pos and (r.row, r.col) != r.start_pos:
                        r.returning_to_park = True
                        r.goal = r.start_pos
                        if self.coordinator._plan_for_robot(r, r.start_pos, self.tick):
                            r.state = RobotState.MOVING_TO_PICKUP
                            r.action_label = "Returning"
                    elif r.start_pos and (r.row, r.col) == r.start_pos:
                        r.parked = True
                        r.action_label = "Parked"

        # Event 8: All 30 orders completed -> return all robots to parking -> stop simulation
        all_tasks = self.task_queue.get_all()
        if (
            fs.get("urgent_released")
            and all_tasks
            and all(t.status in (TaskStatus.DONE, TaskStatus.FAILED) for t in all_tasks)
        ):
            self.dispatch_queue_active = False
            all_parked = True
            for r in self.robots:
                if r.failed or getattr(r, "battery_depleted", False):
                    continue
                if r.state == RobotState.CHARGING or r.charging_target is not None:
                    all_parked = False
                    continue
                if r.start_pos and (r.row, r.col) == r.start_pos:
                    r.parked = True
                    r.returning_to_park = False
                    r.action_label = "Parked"
                    continue
                all_parked = False
                if r.state == RobotState.IDLE and not r.returning_to_park and r.start_pos and self.coordinator:
                    r.returning_to_park = True
                    r.goal = r.start_pos
                    if self.coordinator._plan_for_robot(r, r.start_pos, self.tick):
                        r.state = RobotState.MOVING_TO_PICKUP
                        r.action_label = "Returning"

            if all_parked and not fs.get("completed_stopped"):
                fs["completed_stopped"] = True
                self.running = False
                self.paused = False
                events.append({
                    "type": "simulation_completed",
                    "tick": self.tick,
                    "details": f"All {len(all_tasks)} orders processed · all robots parked",
                })

        return events

    def _update_telemetry(self, tick_events: list[dict]) -> None:
        """Record per-cell heatmaps, time-series analytics, and order completion hooks."""
        if len(self.movement_heat) == self.grid.height and (not self.movement_heat or len(self.movement_heat[0]) == self.grid.width):
            for r in self.robots:
                if not (0 <= r.row < self.grid.height and 0 <= r.col < self.grid.width):
                    continue
                if r.state in (RobotState.MOVING_TO_PICKUP, RobotState.MOVING_TO_DROPOFF, RobotState.CARRYING):
                    self.movement_heat[r.row][r.col] += 1.0
                    self.energy_heat[r.row][r.col] += 0.45 + (0.04 * r.payload_weight_kg if r.carrying_task else 0.0)
                elif r.state == RobotState.WAITING:
                    self.wait_heat[r.row][r.col] += 1.0
                    if len(self.congestion_heat) == self.grid.height:
                        self.congestion_heat[r.row][r.col] += 1.0
                    self.energy_heat[r.row][r.col] += r.energy_drain_wait_wh
                elif r.state == RobotState.CHARGING and len(self.charging_heat) == self.grid.height:
                    self.charging_heat[r.row][r.col] += 1.0
            if self.coordinator and len(self.conflict_heat) == self.grid.height:
                for cr, cc in self.coordinator.last_conflict_cells:
                    if 0 <= cr < self.grid.height and 0 <= cc < self.grid.width:
                        self.conflict_heat[cr][cc] += 1.0
                        if len(self.congestion_heat) == self.grid.height:
                            self.congestion_heat[cr][cc] += 1.0
            for ev in tick_events:
                if ev.get("type") in ("deadlock_detected", "deadlock_resolved"):
                    rid = ev.get("leader") or ev.get("robot_id")
                    rob = next((x for x in self.robots if x.robot_id == rid), None)
                    if rob and 0 <= rob.row < self.grid.height and 0 <= rob.col < self.grid.width:
                        self.deadlock_heat[rob.row][rob.col] += 1.0

        # Trigger inventory/order completion hook
        if self.on_task_completed_cb:
            for ev in tick_events:
                if ev.get("type") == "task_completed" and ev.get("task_id"):
                    t = self.task_queue.get_by_id(int(ev["task_id"]))
                    if t:
                        self.on_task_completed_cb(t)

        # Sample time-series every 5 ticks (or first 5 ticks)
        if self.tick <= 5 or self.tick % 5 == 0:
            pending = len(self.task_queue.get_pending())
            in_flight = sum(1 for t in self.task_queue.get_all() if t.status.value == "in_flight")
            snap = self.metrics.snapshot(self.tick, self.robots, pending, in_flight)
            self.time_series.append({
                "tick": self.tick,
                "tasks_completed": snap.tasks_completed,
                "throughput": snap.throughput,
                "utilisation_moving": snap.utilisation_moving,
                "avg_battery_pct": snap.avg_battery_pct,
                "total_energy_wh": snap.total_energy_wh,
                "collisions": snap.collision_count,
                "deadlocks": snap.deadlocks_detected,
            })
            if len(self.time_series) > 200:
                self.time_series = self.time_series[-200:]

    # ------------------------------------------------------------------
    # NAIVE mode
    # ------------------------------------------------------------------

    def _naive_tick(self) -> list[dict]:
        """
        Naive tick: robots follow their own A* paths with no coordination.

        Collisions are detected (but not prevented) and logged.
        """
        events: list[dict] = []
        cfg = self.config

        if getattr(cfg, "battery_enabled", True) and self.coordinator:
            self.coordinator.events = []
            self.coordinator._manage_batteries_and_charging(self.tick)
            events.extend(self.coordinator.events)

        # Assign tasks to idle robots if auto_assign_tasks is True or bulk queue dispatch is active
        if getattr(cfg, "auto_assign_tasks", False) or self.dispatch_queue_active:
            charging_pads = (
                [p for p in self.grid.find_cells(CellType.CHARGING) if p not in self.disabled_chargers]
                if getattr(cfg, "battery_enabled", True) else []
            )
            eff_threshold = max(getattr(cfg, "low_battery_threshold", 20.0), 5.0)
            idle = [
                r for r in self.robots
                if r.state == RobotState.IDLE
                and r.charging_target is None
                and not (charging_pads and r.battery_pct <= eff_threshold)
            ]
            pending = self.task_queue.get_pending()
            for robot, task in zip(idle, pending):
                task.status = TaskStatus.ASSIGNED
                task.assigned_robot_id = robot.robot_id
                task.assigned_tick = self.tick
                robot.assign_task(task.task_id, self.tick)

        # Plan paths for assigned robots
        for robot in self.robots:
            if getattr(robot, "failed", False) or getattr(robot, "battery_depleted", False):
                continue
            if robot.state == RobotState.ASSIGNED:
                task = self.task_queue.get_by_id(robot.task_id)
                if task:
                    goal = (task.pickup_row, task.pickup_col)
                    result = self._run_planner_naive(robot, goal)
                    if result.success:
                        robot.set_path(result.path, goal)
                        robot.state = RobotState.MOVING_TO_PICKUP
                    else:
                        robot.state = RobotState.BLOCKED

        # Move all robots (no conflict checking)
        new_positions: dict[tuple[int, int], list[int]] = {}

        for robot in self.robots:
            if robot.state not in (
                RobotState.MOVING_TO_PICKUP,
                RobotState.MOVING_TO_DROPOFF,
                RobotState.CARRYING,
            ):
                continue

            if not robot.path:
                self._naive_handle_arrival(robot, events)
                continue

            robot.move_to_next()
            if (
                getattr(cfg, "battery_enabled", True)
                and robot.charging_target is not None
                and robot.charging_target not in self.disabled_chargers
                and robot.battery_pct < 1.0
            ):
                robot.battery_pct = 1.0
            pos = (robot.row, robot.col)
            new_positions.setdefault(pos, []).append(robot.robot_id)

            if not robot.path:
                self._naive_handle_arrival(robot, events)

        # Detect collisions (multiple robots at same cell)
        for pos, robot_ids in new_positions.items():
            if len(robot_ids) > 1:
                self.metrics.record_collision()
                events.append({
                    "type": "collision",
                    "tick": self.tick,
                    "cell": list(pos),
                    "robots": robot_ids,
                })

        return events

    def _naive_handle_arrival(self, robot: Robot, events: list[dict]) -> None:
        if robot.charging_target and (robot.row, robot.col) == robot.charging_target and not robot.carrying_task:
            robot.state = RobotState.CHARGING
            robot.goal = None
            robot.path = []
            events.append({
                "type": "charging_started",
                "tick": self.tick,
                "robot_id": robot.robot_id,
            })
            return

        task = self.task_queue.get_by_id(robot.task_id) if robot.task_id else None
        if not task:
            robot.state = RobotState.IDLE
            return

        if not robot.carrying_task:
            robot.carrying_task = True
            robot.state = RobotState.CARRYING
            task.status = TaskStatus.IN_FLIGHT
            goal = (task.dropoff_row, task.dropoff_col)
            result = self._run_planner_naive(robot, goal)
            if result.success:
                robot.set_path(result.path, goal)
                robot.state = RobotState.MOVING_TO_DROPOFF
        else:
            robot.carrying_task = False
            robot.state = RobotState.IDLE
            task.status = TaskStatus.DONE
            task.completed_tick = self.tick
            robot.tasks_done += 1
            ct = task.completion_time or 0
            self.metrics.record_task_completion(ct)
            robot.task_id = None
            robot.goal = None
            robot.path = []
            events.append({
                "type": "task_completed",
                "tick": self.tick,
                "robot_id": robot.robot_id,
                "task_id": task.task_id,
                "completion_time": ct,
            })

    def _run_planner_naive(self, robot: Robot, goal: tuple[int, int]):
        cfg = self.config
        start = (robot.row, robot.col)
        if cfg.planner == "dijkstra":
            return dijkstra(self.grid, start, goal, connectivity=cfg.connectivity)
        return astar(self.grid, start, goal, heuristic=cfg.heuristic, connectivity=cfg.connectivity)

    # ------------------------------------------------------------------
    # Task generation
    # ------------------------------------------------------------------

    def _generate_random_task(self) -> Task | None:
        storage = self.grid.find_cells(CellType.STORAGE)
        dropoff = self.grid.find_cells(CellType.DROPOFF)
        if not storage or not dropoff:
            return None
        pr, pc = self._rng.choice(storage)
        dr, dc = self._rng.choice(dropoff)
        return self.task_queue.create_task(pr, pc, dr, dc, self.tick)

    def add_task(self, pickup_row: int, pickup_col: int, dropoff_row: int, dropoff_col: int) -> Task:
        """Manually create a task (called from REST API) and dispatch to an idle robot if available."""
        task = self.task_queue.create_task(pickup_row, pickup_col, dropoff_row, dropoff_col, self.tick)
        if self.coordinator and self.config.coordination == "swarm":
            self.coordinator._allocate_tasks(self.tick)
            self.coordinator._plan_paths(self.tick)
        return task

    def assign_robot_manual(
        self,
        robot_id: int,
        start_row: int | None = None,
        start_col: int | None = None,
        pickup_row: int | None = None,
        pickup_col: int | None = None,
        dest_row: int | None = None,
        dest_col: int | None = None,
        priority: int | None = None,
    ) -> dict:
        """
        Assign manual start/pickup/destination and priority to an individual robot.
        If pickup coordinates are provided, the robot drives to pickup first, picks up the object,
        then navigates to destination. Otherwise it heads straight to destination from its current cell.
        """
        robot = next((r for r in self.robots if r.robot_id == robot_id), None)
        if not robot:
            return {"status": "error", "message": f"Robot {robot_id} not found"}

        # 1. Update priority if provided
        if priority is not None:
            robot.priority = max(1, min(4, int(priority)))

        # 2. Relocate start position if specified and valid
        if start_row is not None and start_col is not None:
            if not self.grid.is_traversable(start_row, start_col):
                return {"status": "error", "message": f"Start position ({start_row}, {start_col}) is not traversable"}
            # Check not occupied by another robot
            for other in self.robots:
                if other.robot_id != robot_id and other.row == start_row and other.col == start_col:
                    return {"status": "error", "message": f"Cell ({start_row}, {start_col}) is occupied by Robot {other.robot_id}"}
            robot.row = start_row
            robot.col = start_col
            robot.start_pos = (start_row, start_col)
            if self.grid.cell_type(start_row, start_col) == CellType.FREE:
                self.grid.set_cell(start_row, start_col, CellType.CHARGING)

        # Validate explicit pickup if provided
        has_pickup = pickup_row is not None and pickup_col is not None
        if has_pickup and not self.grid.is_traversable(pickup_row, pickup_col):
            return {"status": "error", "message": f"Pickup position ({pickup_row}, {pickup_col}) is not traversable"}

        # 3. Assign manual task (pickup -> destination, or direct destination)
        if dest_row is not None and dest_col is not None:
            if not self.grid.is_traversable(dest_row, dest_col):
                return {"status": "error", "message": f"Destination ({dest_row}, {dest_col}) is an obstacle"}

            robot.target_destination = (dest_row, dest_col)

            # Cancel any existing task
            if robot.task_id:
                old_task = self.task_queue.get_by_id(robot.task_id)
                if old_task and old_task.status in (TaskStatus.ASSIGNED, TaskStatus.IN_FLIGHT):
                    old_task.status = TaskStatus.FAILED

            p_row = pickup_row if has_pickup else robot.row
            p_col = pickup_col if has_pickup else robot.col

            task = self.task_queue.create_task(
                pickup_row=p_row,
                pickup_col=p_col,
                dropoff_row=dest_row,
                dropoff_col=dest_col,
                created_tick=self.tick,
                priority=True,
            )
            task.status = TaskStatus.ASSIGNED
            task.assigned_robot_id = robot.robot_id
            task.assigned_tick = self.tick
            robot.assign_task(task.task_id, self.tick)
            robot.charging_target = None

            need_pickup_leg = has_pickup and (robot.row != p_row or robot.col != p_col)
            if need_pickup_leg:
                robot.carrying_task = False
                pickup_goal = (p_row, p_col)
                if self.coordinator:
                    if self.coordinator._plan_for_robot(robot, pickup_goal, self.tick):
                        robot.state = RobotState.MOVING_TO_PICKUP
                else:
                    res = self._run_planner_naive(robot, pickup_goal)
                    if res.success:
                        robot.set_path(res.path, pickup_goal)
                        robot.state = RobotState.MOVING_TO_PICKUP
                robot.set_decision(
                    "manual_route",
                    f"User dispatch: Pickup ({p_row}, {p_col}) -> Dest ({dest_row}, {dest_col})",
                    reason="Manually assigned two-leg route via User Only grid selection",
                )
            else:
                robot.carrying_task = True
                task.status = TaskStatus.IN_FLIGHT
                goal = (dest_row, dest_col)
                if self.coordinator:
                    if self.coordinator._plan_for_robot(robot, goal, self.tick):
                        robot.state = RobotState.MOVING_TO_DROPOFF
                else:
                    res = self._run_planner_naive(robot, goal)
                    if res.success:
                        robot.set_path(res.path, goal)
                        robot.state = RobotState.MOVING_TO_DROPOFF
                robot.set_decision(
                    "manual_route",
                    f"User dispatch direct to Dest ({dest_row}, {dest_col})",
                    reason="Manually assigned direct destination route",
                )

            self.events_log.append({
                "type": "user_assigned_route",
                "tick": self.tick,
                "robot_id": robot.robot_id,
                "start": [robot.row, robot.col],
                "pickup": [p_row, p_col],
                "destination": [dest_row, dest_col],
                "priority": robot.priority,
            })

        return {
            "status": "success",
            "robot": robot.to_dict(),
        }

    def set_robot_priority(self, robot_id: int, priority: int) -> bool:
        """Update individual robot priority (1: Low, 2: Medium, 3: High, 4: Critical)."""
        robot = next((r for r in self.robots if r.robot_id == robot_id), None)
        if not robot:
            return False
        robot.priority = max(1, min(4, int(priority)))
        return True

    def set_auto_assign(self, enabled: bool, task_rate: float = 0.3) -> dict:
        """Enable or disable automated task generation and assignment."""
        self.config.auto_assign_tasks = enabled
        self.config.task_rate = task_rate if enabled else 0.0
        if self.coordinator:
            self.coordinator.auto_assign_tasks = enabled
        return {
            "status": "success",
            "auto_assign_tasks": self.config.auto_assign_tasks,
            "task_rate": self.config.task_rate,
        }

    def busy_robot_count(self) -> int:
        """Count healthy robots currently busy with a task (not free/idle)."""
        return sum(
            1
            for r in self.robots
            if not r.failed
            and not getattr(r, "battery_depleted", False)
            and (
                r.task_id is not None
                or r.state
                in (
                    RobotState.ASSIGNED,
                    RobotState.MOVING_TO_PICKUP,
                    RobotState.CARRYING,
                    RobotState.MOVING_TO_DROPOFF,
                    RobotState.WAITING,
                    RobotState.REPLANNING,
                )
            )
        )

    def free_robot_count(self) -> int:
        """Count healthy idle robots immediately available to start queued orders."""
        return sum(
            1
            for r in self.robots
            if not r.failed
            and not getattr(r, "battery_depleted", False)
            and r.state == RobotState.IDLE
            and r.task_id is None
            and r.charging_target is None
        )

    def queue_status(self) -> dict:
        return {
            "queued_count": len(self.task_queue.get_held()),
            "pending_count": len(self.task_queue.get_pending()),
            "free_robots": self.free_robot_count(),
            "busy_robots": self.busy_robot_count(),
            "dispatch_queue_active": self.dispatch_queue_active,
            "wait_for_robots_free": self.wait_for_robots_free,
        }

    def start_queued_orders(
        self,
        wait_until_free: bool = False,
        start_sim: bool = True,
    ) -> dict:
        """
        Arm or start queued orders cleanly without requiring infinite random task generation.
        - wait_until_free=False: release held orders now so free robots start immediately and
          busy robots pick up remaining queued orders as soon as they finish.
        - wait_until_free=True: if any robots are currently busy, wait until all healthy robots
          are free of active tasks, then release and dispatch the queued batch together.
        """
        busy = self.busy_robot_count()
        if wait_until_free and busy > 0:
            self.wait_for_robots_free = True
            self.dispatch_queue_active = False
            mode = "waiting_for_all_robots_free"
        else:
            released = self.task_queue.release_held()
            self.wait_for_robots_free = False
            self.dispatch_queue_active = True
            mode = "dispatching_to_free_robots"
            self.events_log.append({
                "type": "queue_dispatch_started",
                "tick": self.tick,
                "released": released,
            })

        if start_sim and (not self.running or self.paused):
            try:
                asyncio.get_running_loop()
                if not self.running:
                    self.start()
                elif self.paused:
                    self.resume()
            except RuntimeError:
                pass

        return {"mode": mode, **self.queue_status()}

    def clear_queued_orders(self) -> int:
        """Cancel all held (not yet started) orders from the queue and disarm queue waiting."""
        removed = 0
        for t in self.task_queue.get_held():
            t.status = TaskStatus.FAILED
            t.held = False
            removed += 1
        self.wait_for_robots_free = False
        if len(self.task_queue.get_pending()) == 0:
            self.dispatch_queue_active = False
        return removed

    def add_robot(self, row: int | None = None, col: int | None = None) -> Robot | None:
        """Add a new robot at position (row, col), or auto-place on a free cell when omitted."""
        occupied = {(r.row, r.col) for r in self.robots}
        if row is None or col is None:
            candidates = (
                self.grid.find_cells(CellType.CHARGING)
                + self.grid.find_cells(CellType.FREE)
            )
            spot = next(
                ((r, c) for (r, c) in candidates if (r, c) not in occupied and self.grid.is_traversable(r, c)),
                None,
            )
            if not spot:
                return None
            row, col = spot
        if not self.grid.is_traversable(row, col) or (row, col) in occupied:
            return None
        rid = max((r.robot_id for r in self.robots), default=0) + 1
        robot = Robot(
            robot_id=rid, row=row, col=col,
            color=ROBOT_COLORS[(rid - 1) % len(ROBOT_COLORS)],
            start_pos=(row, col),
        )
        self.robots.append(robot)
        if self.grid.cell_type(row, col) == CellType.FREE:
            self.grid.set_cell(row, col, CellType.CHARGING)
        if self.coordinator:
            self.coordinator.robots = self.robots
        self.events_log.append({
            "type": "robot_created",
            "tick": self.tick,
            "robot_id": robot.robot_id,
            "details": f"{robot.name} created at ({row}, {col})",
        })
        return robot

    def edit_robot(
        self,
        robot_id: int,
        name: str | None = None,
        priority: int | None = None,
        battery_pct: float | None = None,
    ) -> dict:
        """Update editable robot metadata (name, priority, battery percentage)."""
        target = next((r for r in self.robots if r.robot_id == robot_id), None)
        if not target:
            return {"status": "error", "message": f"Robot R{robot_id} not found"}
        if name is not None and name.strip():
            target.name = name.strip()[:32]
        if priority is not None:
            target.priority = max(1, min(4, int(priority)))
        if battery_pct is not None:
            target.battery_pct = round(max(0.0, min(100.0, float(battery_pct))), 2)
            target.battery_depleted = target.battery_pct <= 0.0
        self.events_log.append({
            "type": "robot_updated",
            "tick": self.tick,
            "robot_id": target.robot_id,
            "details": f"{target.name} updated (prio={target.priority}, bat={target.battery_pct:.0f}%)",
        })
        return {"status": "ok", "robot": target.to_dict()}

    def remove_robot(self, robot_id: int) -> dict:
        """Remove a robot from the active fleet and return any unfinished task to pending."""
        target = next((r for r in self.robots if r.robot_id == robot_id), None)
        if not target:
            return {"status": "error", "message": f"Robot R{robot_id} not found"}
        if target.task_id:
            task = self.task_queue.get_by_id(target.task_id)
            if task and task.status in (TaskStatus.ASSIGNED, TaskStatus.IN_FLIGHT):
                if target.carrying_task:
                    task.pickup_row = target.row
                    task.pickup_col = target.col
                task.assigned_robot_id = None
                task.status = TaskStatus.PENDING
                task.held = False
        self.robots = [r for r in self.robots if r.robot_id != robot_id]
        if self.coordinator:
            self.coordinator.robots = self.robots
            self.coordinator.reservation.release_robot(robot_id)
        self.events_log.append({
            "type": "robot_removed",
            "tick": self.tick,
            "robot_id": robot_id,
            "details": f"{target.name} removed from fleet",
        })
        return {"status": "removed", "robot_id": robot_id}

    def disable_robot(self, robot_id: int, disabled: bool = True) -> dict:
        """Disable/fail or re-enable a robot; disabled robots act as static obstacles and hand off tasks."""
        target = next((r for r in self.robots if r.robot_id == robot_id), None)
        if not target:
            return {"status": "error", "message": f"Robot R{robot_id} not found"}

        if not disabled:
            target.failed = False
            target.battery_depleted = False
            target.blocked_reason = None
            target.state = RobotState.IDLE
            target.set_decision("idle", f"R{target.robot_id} re-enabled — ready for dispatch")
            self.events_log.append({
                "type": "robot_restored",
                "tick": self.tick,
                "robot_id": target.robot_id,
            })
            return {"status": "restored", "robot": target.to_dict()}

        target.failed = True
        target.state = RobotState.BLOCKED
        target.blocked_reason = "Disabled by operator (static obstacle)"
        target.set_decision(
            "failed",
            f"R{target.robot_id} disabled at ({target.row},{target.col}) — static obstacle",
            reason="Robot disabled; active task reassigned to healthy fleet",
        )

        # Reassign unfinished task (and relocate pickup to failed robot position if carrying goods)
        reassigned_to: int | None = None
        if target.task_id:
            task = self.task_queue.get_by_id(target.task_id)
            was_carrying = target.carrying_task
            target.carrying_task = False
            target.payload_weight_kg = 0.0
            target.task_id = None
            target.goal = None
            target.path = []
            if task and task.status in (TaskStatus.ASSIGNED, TaskStatus.IN_FLIGHT):
                if was_carrying:
                    # Drop cargo on nearest accessible cell next to disabled robot for collection
                    failed_cells = {(r.row, r.col) for r in self.robots if r.failed}
                    adj = [
                        (nr, nc)
                        for nr, nc in self.grid.neighbours(target.row, target.col, self.config.connectivity)
                        if (nr, nc) not in failed_cells
                    ]
                    handoff_r, handoff_c = adj[0] if adj else (target.row, target.col)
                    task.pickup_row = handoff_r
                    task.pickup_col = handoff_c
                    task.handoff_from_robot_id = target.robot_id
                    self.events_log.append({
                        "type": "cargo_handoff",
                        "tick": self.tick,
                        "robot_id": target.robot_id,
                        "task_id": task.task_id,
                        "pickup": [handoff_r, handoff_c],
                    })
                task.status = TaskStatus.PENDING
                task.assigned_robot_id = None
                task.assigned_tick = None

                # Immediately run optimizer to reassign to best healthy idle robot
                from app.swarm.task_allocator import allocate_tasks
                idle_healthy = [
                    r for r in self.robots
                    if r.robot_id != target.robot_id
                    and not r.failed
                    and not getattr(r, "battery_depleted", False)
                    and r.state == RobotState.IDLE
                    and r.charging_target is None
                ]
                if idle_healthy:
                    pairs = allocate_tasks(
                        self.config.allocation,
                        idle_healthy,
                        [task],
                        all_robots=self.robots,
                        current_tick=self.tick,
                    )
                    if pairs:
                        rep, t_obj = pairs[0]
                        t_obj.status = TaskStatus.ASSIGNED
                        t_obj.assigned_robot_id = rep.robot_id
                        t_obj.assigned_tick = self.tick
                        rep.assign_task(t_obj.task_id, self.tick)
                        rep.payload_weight_kg = getattr(t_obj, "weight_kg", 2.0)
                        reassigned_to = rep.robot_id
                        if self.coordinator:
                            self.coordinator._plan_for_robot(rep, (t_obj.pickup_row, t_obj.pickup_col), self.tick)
                            rep.state = RobotState.MOVING_TO_PICKUP
                        self.events_log.append({
                            "type": "task_reassigned",
                            "tick": self.tick,
                            "from_robot_id": target.robot_id,
                            "robot_id": rep.robot_id,
                            "task_id": t_obj.task_id,
                            "pickup": [t_obj.pickup_row, t_obj.pickup_col],
                        })
        else:
            target.path = []
            target.goal = None

        # Force other robots whose route passes through disabled robot cell to replan immediately
        disabled_pos = (target.row, target.col)
        for other in self.robots:
            if other.robot_id == target.robot_id or other.failed:
                continue
            if disabled_pos in other.path or other.goal == disabled_pos:
                other.needs_replan = True
                if self.coordinator and other.goal and other.goal != disabled_pos:
                    self.coordinator._plan_for_robot(other, other.goal, self.tick)

        self.events_log.append({
            "type": "robot_disabled",
            "tick": self.tick,
            "robot_id": target.robot_id,
            "position": [target.row, target.col],
            "reassigned_to": reassigned_to,
        })
        return {"status": "disabled", "disabled": True, "robot": target.to_dict(), "reassigned_to": reassigned_to, "handoff_task_id": reassigned_to}

    def _replan_for_inserted_obstacle(self, row: int, col: int) -> None:
        """Invalidate paths intersecting (row, col), replan affected robots, and record traces/events."""
        self.dynamic_obstacles.add((row, col))
        affected = 0
        max_ms = 0.0
        for robot in self.robots:
            if robot.failed:
                continue
            if (row, col) in robot.path or robot.goal == (row, col) or (row, col) == (robot.row, robot.col):
                robot.needs_replan = True
                affected += 1
                prev_len = len(robot.path)
                prev_cost = robot.last_plan_cost
                if self.coordinator and robot.goal and (row, col) != (robot.row, robot.col):
                    ok = self.coordinator._plan_for_robot(robot, robot.goal, self.tick)
                    max_ms = max(max_ms, robot.last_replan_ms)
                    if ok:
                        robot.state = (
                            RobotState.MOVING_TO_DROPOFF
                            if (robot.carrying_task or robot.charging_target is not None)
                            else RobotState.MOVING_TO_PICKUP
                        )
                        self._record_trace(build_trace(
                            "dynamic_replan",
                            "dijkstra_replan" if "dijkstra" in self.config.planner else "astar_replan",
                            self.tick,
                            {
                                "robot": f"R{robot.robot_id:03d}",
                                "obstacle": f"({col},{row})",
                                "previous_steps": prev_len,
                                "previous_cost": round(prev_cost, 2),
                                "new_cost": round(robot.last_plan_cost, 2),
                                "nodes_expanded": robot.last_plan_nodes,
                                "replan_ms": round(robot.last_replan_ms, 3),
                            },
                            summary=f"R{robot.robot_id:03d} replanned around ({col},{row})",
                            robot_id=robot.robot_id,
                            task_id=robot.task_id,
                            event_type="dynamic_obstacle",
                            execution_time_ms=robot.last_replan_ms,
                            decision="Replan detour",
                            explanation=f"R{robot.robot_id:03d}'s planned route became blocked at ({col},{row}). {self.config.planner.upper()} calculated a {len(robot.path)}-step detour.",
                        ))
        self._append_events([{
            "type": "dynamic_obstacle",
            "tick": self.tick,
            "action": "blocked",
            "cell": [row, col],
            "affected_robots": affected,
            "replan_ms": round(max_ms, 3),
            "details": f"Obstacle placed at ({col},{row}) · {affected} robot(s) replanned",
        }])

    def add_obstacle(self, row: int, col: int) -> bool:
        """
        Place a dynamic obstacle at (row, col).

        Triggers re-planning and algorithm trace recording for any affected robot.
        """
        if not self.grid.in_bounds(row, col):
            return False
        self.grid.set_cell(row, col, CellType.OBSTACLE)
        self._replan_for_inserted_obstacle(row, col)
        return True

    def toggle_cell(self, row: int, col: int, cell_type: int) -> bool:
        """Toggle a cell type during simulation and immediately replan affected robots."""
        if not self.grid.in_bounds(row, col):
            return False
        target_ct = CellType(cell_type)
        current_ct = self.grid.cell_type(row, col)
        # Prevent placing an obstacle right on top of an occupied robot cell
        if target_ct == CellType.OBSTACLE and current_ct != CellType.OBSTACLE:
            if any(r.row == row and r.col == col for r in self.robots):
                return False

        if target_ct == CellType.FREE:
            new_ct = CellType.FREE
        elif current_ct == target_ct:
            new_ct = CellType.FREE
        else:
            new_ct = target_ct

        self.grid.set_cell(row, col, new_ct)
        # Keep custom grid copy updated with interactive changes
        self._custom_grid = self.grid.clone()

        if new_ct == CellType.OBSTACLE:
            self._replan_for_inserted_obstacle(row, col)
        elif new_ct == CellType.FREE:
            self.dynamic_obstacles.discard((row, col))
            recovered = 0
            for robot in self.robots:
                if robot.failed:
                    continue
                if (robot.state == RobotState.BLOCKED or robot.needs_replan) and robot.goal:
                    if self.coordinator and self.coordinator._plan_for_robot(robot, robot.goal, self.tick):
                        robot.state = (
                            RobotState.MOVING_TO_DROPOFF
                            if (robot.carrying_task or robot.charging_target is not None)
                            else RobotState.MOVING_TO_PICKUP
                        )
                        recovered += 1
            self.events_log.append({
                "type": "dynamic_obstacle",
                "tick": self.tick,
                "action": "unblocked",
                "cell": [row, col],
                "recovered_robots": recovered,
            })
        elif new_ct == CellType.STORAGE:
            dropoffs = self.grid.find_cells(CellType.DROPOFF)
            if dropoffs:
                dr, dc = self._rng.choice(dropoffs)
                task = self.task_queue.create_task(row, col, dr, dc, self.tick, priority=True)
                self.events_log.append({
                    "type": "task_assigned",
                    "tick": self.tick,
                    "task_id": task.task_id,
                    "pickup": [row, col],
                    "dropoff": [dr, dc],
                    "status": "pending",
                })
        elif new_ct == CellType.DROPOFF:
            pickups = self.grid.find_cells(CellType.STORAGE)
            if pickups:
                pr, pc = self._rng.choice(pickups)
                task = self.task_queue.create_task(pr, pc, row, col, self.tick, priority=True)
                self.events_log.append({
                    "type": "task_assigned",
                    "tick": self.tick,
                    "task_id": task.task_id,
                    "pickup": [pr, pc],
                    "dropoff": [row, col],
                    "status": "pending",
                })
        return True

    # ------------------------------------------------------------------
    # State snapshot (sent over WebSocket)
    # ------------------------------------------------------------------

    def _persist_ai_decision(self, rec: dict) -> None:
        """Persist meaningful AI adaptive coordination decisions to SQLite via existing session."""
        try:
            from app.db.session import SessionLocal
            from app.db.models import AIDecisionRecord

            db = SessionLocal()
            try:
                row = AIDecisionRecord(
                    run_id=self.run_id,
                    tick=int(rec["tick"]),
                    robot_ids=str(rec["robot_ids"]),
                    algorithm=str(rec["algorithm"]),
                    ml_model=str(rec["ml_model"]),
                    conflict_probability=float(rec["conflict_probability"]),
                    conflict_type=str(rec.get("conflict_type") or ""),
                    conflict_cell=rec.get("conflict_cell"),
                    original_route=rec.get("original_route"),
                    candidate_costs=rec.get("candidate_costs"),
                    selected_action=str(rec["selected_action"]),
                    reason=str(rec["reason"]),
                    updated_route=rec.get("updated_route"),
                    outcome=str(rec.get("outcome") or ""),
                )
                db.add(row)
                db.commit()
            finally:
                db.close()
        except Exception:
            pass

    def _state_snapshot(self) -> dict:
        pending = self.task_queue.get_pending()
        in_flight = [t for t in self.task_queue.get_all() if t.status.value == "in_flight"]
        metrics = self.metrics.snapshot(
            self.tick, self.robots, len(pending), len(in_flight)
        )
        reservations_preview: list[dict] = []
        wait_edges: list[dict] = []
        expanded_nodes = 0
        if self.coordinator:
            expanded_nodes = self.coordinator.tick_expanded_nodes
            wait_edges = list(self.coordinator.last_wait_for_edges)
            max_t = self.tick + 3
            for (rr, cc, rt), rid in self.coordinator.reservation.vertex.items():
                if self.tick <= rt <= max_t:
                    reservations_preview.append({
                        "row": rr,
                        "col": cc,
                        "t_offset": rt - self.tick,
                        "robot_id": rid,
                    })
                    if len(reservations_preview) >= 200:
                        break

        # Compute top 5 congestion bottleneck hotspots (waits + prevented conflicts)
        hotspots: list[dict] = []
        for hr in range(len(self.wait_heat)):
            for hc in range(len(self.wait_heat[hr])):
                wv = int(self.wait_heat[hr][hc])
                cv = int(self.conflict_heat[hr][hc]) if hr < len(self.conflict_heat) else 0
                total_c = wv + cv
                if total_c >= 1:
                    hotspots.append({
                        "row": hr,
                        "col": hc,
                        "wait_ticks": wv,
                        "conflicts_prevented": cv,
                        "total_congestion": total_c,
                    })
        hotspots.sort(key=lambda x: x["total_congestion"], reverse=True)
        hotspots = hotspots[:5]

        self._ensure_ml_warmed()
        return {
            "tick": self.tick,
            "running": self.running,
            "paused": self.paused,
            "coordination": self.config.coordination,
            "config": {
                "num_robots": self.config.num_robots,
                "planner": self.config.planner,
                "heuristic": self.config.heuristic,
                "connectivity": self.config.connectivity,
                "coordination": self.config.coordination,
                "allocation": self.config.allocation,
                "task_rate": self.config.task_rate,
                "auto_assign_tasks": getattr(self.config, "auto_assign_tasks", False),
                "seed": self.config.seed,
                "speed": self.config.speed,
                "map_preset": self.config.map_preset,
                "custom_map_name": self.custom_map_name,
                "grid_width": self.config.grid_width,
                "grid_height": self.config.grid_height,
                "battery_enabled": getattr(self.config, "battery_enabled", True),
                "battery_capacity_wh": getattr(self.config, "battery_capacity_wh", 100.0),
                "low_battery_threshold": getattr(self.config, "low_battery_threshold", 20.0),
                "charging_speed_pct": getattr(self.config, "charging_speed_pct", 8.0),
                "energy_drain_move_wh": getattr(self.config, "energy_drain_move_wh", 0.45),
                "energy_drain_wait_wh": getattr(self.config, "energy_drain_wait_wh", 0.05),
                "battery_safety_margin_pct": getattr(self.config, "battery_safety_margin_pct", 10.0),
                "ml_enabled": getattr(self.config, "ml_enabled", False),
                "ml_model": getattr(self.config, "ml_model", "random_forest"),
                "scenario_id": getattr(self.config, "scenario_id", None),
                "break_on_deadlock": getattr(self.config, "break_on_deadlock", False),
                "fallen_package_enabled": getattr(self.config, "fallen_package_enabled", True),
                "tracing_enabled": getattr(self.config, "tracing_enabled", True),
                "detailed_tracing": getattr(self.config, "detailed_tracing", True),
                "break_on_conflict": getattr(self.config, "break_on_conflict", False),
                "break_on_replan": getattr(self.config, "break_on_replan", False),
                "break_on_ml_intervention": getattr(self.config, "break_on_ml_intervention", False),
                "break_on_task_completion": getattr(self.config, "break_on_task_completion", False),
            },
            "dynamic_obstacles": [[r, c] for r, c in sorted(self.dynamic_obstacles)],
            "layout_meta": get_festival_sale_metadata() if self._is_festival_sale() else None,
            "festival_state": self.festival_state if self._is_festival_sale() else None,
            "active_breakpoint": self.active_breakpoint,
            "algo_inspector": {
                "latest_trace": self.latest_algo_trace,
                "traces_by_key": self.algo_traces_by_key,
                "traces_by_robot": {str(k): v for k, v in self.algo_traces_by_robot.items()},
                "recent_traces": self.trace_history[-60:],
                "tracing_enabled": getattr(self.config, "tracing_enabled", True),
                "detailed_tracing": getattr(self.config, "detailed_tracing", True),
                "tracing_overhead_ms": round(self.last_trace_overhead_ms, 4),
            },
            "station_status": {
                f"{r},{c}": {
                    "holder": self.coordinator.station_locks.get((r, c)) if self.coordinator else None,
                    "queue": list(self.coordinator.station_queues.get((r, c), [])) if self.coordinator else [],
                }
                for r, c in (self.coordinator.delivery_stations if self.coordinator else [])
            },
            "ml_predictions": self.ml_predictions[:12],
            "ml_warnings_count": self.ml_warnings_count,
            "ml_conflict_cells": self.ml_conflict_cells[:20],
            "ai_decision_log": self.ai_decision_log[-30:],
            "ai_assistance": {
                "enabled": bool(getattr(self.config, "ml_enabled", False) or self.config.planner in ("ai_astar", "ai_dijkstra")),
                "active_algorithm": self.config.planner,
                "loaded_model": self._last_ml_model_used or getattr(self.config, "ml_model", "random_forest"),
                "model_ready": bool(self.ml_startup_status.get("loaded", False)),
                "feature_compatible": bool(self.ml_startup_status.get("feature_compatible", False)),
                "models_available": list(self.ml_startup_status.get("models_available", [])),
                "error": self._ml_runtime_error or self.ml_startup_status.get("error"),
                "horizon_ticks": 5,
                "prediction_latency_ms": round(self._last_ml_latency_ms, 3),
                "latest_decision": self.ai_decision_log[-1] if self.ai_decision_log else None,
            },
            "robots": [r.to_dict() for r in self.robots],
            "tasks": [t.to_dict() for t in self.task_queue.get_all()[-100:]],
            "obstacles": [
                [r, c]
                for r in range(self.grid.height)
                for c in range(self.grid.width)
                if self.grid.cell_type(r, c).value == 1
            ],
            "events": self.events_log[-100:],
            "metrics": metrics.to_dict(),
            "performance_details": {
                "total_planning_time_ms": self.metrics.total_planning_time_ms(),
            },
            "heatmaps": {
                "congestion": self.congestion_heat,
                "conflicts": self.conflict_heat,
                "movement": self.movement_heat,
                "waiting": self.wait_heat,
                "deadlock": self.deadlock_heat,
                "energy": self.energy_heat,
                "charging": self.charging_heat,
            },
            "debug_overlay": {
                "reservations": reservations_preview,
                "wait_edges": wait_edges,
                "expanded_nodes": expanded_nodes,
            },
            "bottleneck_insights": hotspots,
            "order_queue": self.queue_status(),
            "time_series": self.time_series[-60:],
            "grid": {
                "width": self.grid.width,
                "height": self.grid.height,
                "cells": self.grid.to_list(),
            },
        }

    def get_state(self) -> dict:
        """Public accessor for REST snapshot."""
        return self._state_snapshot()


# Global singleton shared by API routers
simulator = Simulator()
