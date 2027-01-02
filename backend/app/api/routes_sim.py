"""

routes_sim.py - Simulation Lifecycle & Control REST API Endpoints.



Purpose:

    Exposes REST endpoints to configure, start, pause, resume, single-step,

    and reset the simulation engine, as well as manually injecting tasks, robots, and obstacles.



Role in the project:

    The primary control interface between the frontend control panel and the backend Simulator.



Key contents:

    - POST /api/sim/start: Starts simulation loop.

    - POST /api/sim/pause: Pauses without resetting ticks.

    - POST /api/sim/resume: Resumes paused run.

    - POST /api/sim/step: Advances simulation by exactly 1 tick.

    - POST /api/sim/reset: Halts simulation, clears events, and resets tick to 0.

    - GET & PUT /api/sim/config: Reads and applies fleet configuration parameters.

    - POST /api/sim/tasks, /robots, /obstacle, /cell: Interactive world modification.



Talks to:

    - app.core.simulator.Simulator: Dispatches operational commands to singleton simulator.

    - frontend/components/ControlPanel.tsx: Invoked by frontend UI control buttons.

"""



from __future__ import annotations

from typing import Literal, Optional

from fastapi import APIRouter, HTTPException, Depends
from sqlalchemy.orm import Session
from app.db.session import get_db
from app.db.models import Organization
from app.billing.entitlements import get_current_org, validate_sim_config, check_and_consume_sim_run

from pydantic import BaseModel, Field



from app.core.simulator import simulator, SimConfig



router = APIRouter(prefix="/api/sim", tags=["simulation"])





class SimConfigRequest(BaseModel):

    num_robots: int = Field(default=5, ge=1, le=50)

    planner: Literal["astar", "dijkstra", "ai_astar", "ai_dijkstra", "space_time_astar", "bfs", "weighted_astar", "dstar_lite", "cbs"] = "astar"

    heuristic: Literal["manhattan", "euclidean", "octile"] = "manhattan"

    connectivity: Literal[4, 8] = 4

    coordination: Literal["swarm", "naive"] = "swarm"

    allocation: Literal[
        "nearest",
        "fcfs",
        "round_robin",
        "hungarian",
        "priority",
        "battery_aware",
        "congestion_aware",
        "workload_balanced",
        "cost_optimized",
    ] = "nearest"

    task_rate: float = Field(default=0.0, ge=0.0, le=1.0)

    auto_assign_tasks: Optional[bool] = False

    seed: Optional[int] = None

    speed: float = Field(default=1.0, ge=0.25, le=10.0)

    map_preset: str = "warehouse"

    grid_width: int = Field(default=30, ge=5, le=400)

    grid_height: int = Field(default=20, ge=5, le=200)

    battery_enabled: Optional[bool] = True

    battery_capacity_wh: Optional[float] = Field(default=100.0, ge=10.0, le=1000.0)

    low_battery_threshold: Optional[float] = Field(default=20.0, ge=5.0, le=50.0)

    charging_speed_pct: Optional[float] = Field(default=8.0, ge=1.0, le=50.0)

    energy_drain_move_wh: Optional[float] = Field(default=0.45, ge=0.05, le=5.0)

    energy_drain_wait_wh: Optional[float] = Field(default=0.05, ge=0.0, le=1.0)

    battery_safety_margin_pct: Optional[float] = Field(default=10.0, ge=0.0, le=40.0)

    ml_enabled: Optional[bool] = False

    ml_model: Optional[str] = "random_forest"

    scenario_id: Optional[str] = None

    break_on_deadlock: Optional[bool] = None

    fallen_package_enabled: Optional[bool] = None

    tracing_enabled: Optional[bool] = None

    detailed_tracing: Optional[bool] = None

    break_on_conflict: Optional[bool] = None

    break_on_replan: Optional[bool] = None

    break_on_ml_intervention: Optional[bool] = None

    break_on_task_completion: Optional[bool] = None

    preserve_grid: Optional[bool] = False

    cells: Optional[list[list[int]]] = None





class ResetRequest(BaseModel):

    preserve_grid: Optional[bool] = False





class TaskRequest(BaseModel):

    pickup_row: int

    pickup_col: int

    dropoff_row: int

    dropoff_col: int





class RobotRequest(BaseModel):

    row: Optional[int] = None

    col: Optional[int] = None


class RobotEditRequest(BaseModel):
    name: Optional[str] = None
    priority: Optional[int] = Field(default=None, ge=1, le=4)
    battery_pct: Optional[float] = Field(default=None, ge=0.0, le=100.0)





class AssignRobotRouteRequest(BaseModel):
    robot_id: int
    start_row: Optional[int] = None
    start_col: Optional[int] = None
    pickup_row: Optional[int] = None
    pickup_col: Optional[int] = None
    dest_row: Optional[int] = None
    dest_col: Optional[int] = None
    priority: Optional[int] = None  # 1: Low, 2: Med, 3: High, 4: Critical


class RobotPriorityRequest(BaseModel):
    robot_id: int
    priority: int = Field(default=2, ge=1, le=4)


class AutoAssignRequest(BaseModel):
    enabled: bool
    task_rate: Optional[float] = 0.3


class ObstacleRequest(BaseModel):

    row: int

    col: int





class CellToggleRequest(BaseModel):

    row: int

    col: int

    cell_type: int = Field(default=1, ge=0, le=4)





async def _notify():

    """Broadcast current state over WebSocket immediately."""

    if simulator._broadcast_fn:

        try:

            await simulator._broadcast_fn(simulator.get_state())

        except Exception:

            pass





@router.post("/start")
async def start_sim(
    org: Organization = Depends(get_current_org),
    db: Session = Depends(get_db),
):

    """Start (or restart) the simulation."""

    simulator.start()

    await _notify()

    return {"status": "started", "tick": simulator.tick}





@router.post("/pause")

async def pause_sim():

    simulator.pause()

    await _notify()

    return {"status": "paused"}





@router.post("/resume")

async def resume_sim():

    simulator.resume()

    await _notify()

    return {"status": "resumed"}





@router.post("/step")
async def step_sim(
    org: Organization = Depends(get_current_org),
    db: Session = Depends(get_db),
):

    """Advance one tick (only when paused)."""

    state = await simulator.step()

    await _notify()

    return state


@router.post("/next-event")
async def next_event_sim(
    max_ticks: int = 200,
    org: Organization = Depends(get_current_org),
    db: Session = Depends(get_db),
):
    """Advance simulation tick-by-tick until the next meaningful event occurs."""
    state = await simulator.step_to_next_event(max_ticks=max(1, min(500, int(max_ticks))))
    await _notify()
    return state


@router.get("/inspector/catalog")
async def get_inspector_catalog_endpoint():
    """Return the reviewed allowlist of algorithm source excerpts for the inspector."""
    from app.core.algo_inspector import get_inspector_catalog
    return {"algorithms": get_inspector_catalog()}





@router.post("/reset")

async def reset_sim(req: Optional[ResetRequest] = None):

    preserve = req.preserve_grid if req else False

    simulator.reset(preserve_grid=preserve)

    await _notify()

    return {"status": "reset", "tick": 0}





@router.get("/config")

async def get_config():

    """Return current simulation configuration (single source of truth)."""

    cfg = simulator.config

    return {

        "num_robots": cfg.num_robots,

        "planner": cfg.planner,

        "heuristic": cfg.heuristic,

        "connectivity": cfg.connectivity,

        "coordination": cfg.coordination,

        "allocation": cfg.allocation,

        "task_rate": cfg.task_rate,

        "auto_assign_tasks": getattr(cfg, "auto_assign_tasks", False),

        "seed": cfg.seed,

        "speed": cfg.speed,

        "map_preset": cfg.map_preset,

        "grid_width": cfg.grid_width,

        "grid_height": cfg.grid_height,

        "battery_enabled": getattr(cfg, "battery_enabled", True),

        "battery_capacity_wh": getattr(cfg, "battery_capacity_wh", 100.0),

        "low_battery_threshold": getattr(cfg, "low_battery_threshold", 20.0),

        "charging_speed_pct": getattr(cfg, "charging_speed_pct", 8.0),

        "energy_drain_move_wh": getattr(cfg, "energy_drain_move_wh", 0.45),

        "energy_drain_wait_wh": getattr(cfg, "energy_drain_wait_wh", 0.05),

        "battery_safety_margin_pct": getattr(cfg, "battery_safety_margin_pct", 10.0),

        "ml_enabled": getattr(cfg, "ml_enabled", False),

        "ml_model": getattr(cfg, "ml_model", "random_forest"),

        "scenario_id": getattr(cfg, "scenario_id", None),

        "break_on_deadlock": getattr(cfg, "break_on_deadlock", False),

        "fallen_package_enabled": getattr(cfg, "fallen_package_enabled", True),

    }





@router.put("/config")
async def update_config(
    cfg: SimConfigRequest,
    org: Organization = Depends(get_current_org),
    db: Session = Depends(get_db),
):
    """Merge partial or full simulation configuration without wiping untouched settings."""
    cur = simulator.config
    patch = cfg.model_dump(exclude_unset=True)
    preserve_grid = bool(patch.pop("preserve_grid", False))
    cells = patch.pop("cells", None)

    merged = {
        "num_robots": patch.get("num_robots", cur.num_robots),
        "planner": patch.get("planner", cur.planner),
        "heuristic": patch.get("heuristic", cur.heuristic),
        "connectivity": patch.get("connectivity", cur.connectivity),
        "coordination": patch.get("coordination", cur.coordination),
        "allocation": patch.get("allocation", cur.allocation),
        "task_rate": patch.get("task_rate", cur.task_rate),
        "auto_assign_tasks": patch.get("auto_assign_tasks", getattr(cur, "auto_assign_tasks", False)),
        "seed": patch.get("seed", cur.seed),
        "speed": patch.get("speed", cur.speed),
        "map_preset": patch.get("map_preset", cur.map_preset),
        "grid_width": patch.get("grid_width", cur.grid_width),
        "grid_height": patch.get("grid_height", cur.grid_height),
        "battery_enabled": patch.get("battery_enabled", getattr(cur, "battery_enabled", True)),
        "battery_capacity_wh": patch.get("battery_capacity_wh", getattr(cur, "battery_capacity_wh", 100.0)),
        "low_battery_threshold": patch.get("low_battery_threshold", getattr(cur, "low_battery_threshold", 20.0)),
        "charging_speed_pct": patch.get("charging_speed_pct", getattr(cur, "charging_speed_pct", 8.0)),
        "energy_drain_move_wh": patch.get("energy_drain_move_wh", getattr(cur, "energy_drain_move_wh", 0.45)),
        "energy_drain_wait_wh": patch.get("energy_drain_wait_wh", getattr(cur, "energy_drain_wait_wh", 0.05)),
        "battery_safety_margin_pct": patch.get("battery_safety_margin_pct", getattr(cur, "battery_safety_margin_pct", 10.0)),
        "ml_enabled": patch.get("ml_enabled", getattr(cur, "ml_enabled", False)),
        "ml_model": patch.get("ml_model", getattr(cur, "ml_model", "random_forest")),
        "scenario_id": patch.get("scenario_id", getattr(cur, "scenario_id", None)),
        "break_on_deadlock": patch.get("break_on_deadlock", getattr(cur, "break_on_deadlock", False)),
        "fallen_package_enabled": patch.get("fallen_package_enabled", getattr(cur, "fallen_package_enabled", True)),
        "tracing_enabled": patch.get("tracing_enabled", getattr(cur, "tracing_enabled", True)),
        "detailed_tracing": patch.get("detailed_tracing", getattr(cur, "detailed_tracing", True)),
        "break_on_conflict": patch.get("break_on_conflict", getattr(cur, "break_on_conflict", False)),
        "break_on_replan": patch.get("break_on_replan", getattr(cur, "break_on_replan", False)),
        "break_on_ml_intervention": patch.get("break_on_ml_intervention", getattr(cur, "break_on_ml_intervention", False)),
        "break_on_task_completion": patch.get("break_on_task_completion", getattr(cur, "break_on_task_completion", False)),
    }
    if (
        "auto_assign_tasks" in patch
        and patch["auto_assign_tasks"]
        and "task_rate" not in patch
        and merged["task_rate"] == 0.0
        and merged.get("scenario_id") != "autonomous_festival_sale"
        and merged.get("map_preset") != "festival_sale"
    ):
        merged["task_rate"] = 0.45
    if "planner" in patch and "ml_enabled" not in patch:
        if patch["planner"] in ("ai_astar", "ai_dijkstra"):
            merged["ml_enabled"] = True
        elif patch["planner"] in ("astar", "dijkstra"):
            merged["ml_enabled"] = False
    if "ml_enabled" in patch and "planner" not in patch:
        if patch["ml_enabled"] and merged["planner"] == "astar":
            merged["planner"] = "ai_astar"
        elif patch["ml_enabled"] and merged["planner"] == "dijkstra":
            merged["planner"] = "ai_dijkstra"
        elif not patch["ml_enabled"] and merged["planner"] == "ai_astar":
            merged["planner"] = "astar"
        elif not patch["ml_enabled"] and merged["planner"] == "ai_dijkstra":
            merged["planner"] = "dijkstra"

    validate_sim_config(merged, org, db)
    new_cfg = SimConfig(**merged)
    preset_changed = (new_cfg.map_preset != cur.map_preset)
    is_festival = (
        new_cfg.scenario_id == "autonomous_festival_sale"
        or new_cfg.map_preset == "festival_sale"
    )
    needs_world_reset = any(
        k in patch for k in ("num_robots", "map_preset", "grid_width", "grid_height", "seed")
    ) or (is_festival and any(k in patch for k in ("planner", "fallen_package_enabled", "scenario_id"))) or preserve_grid or (cells is not None)

    simulator.configure(new_cfg)
    if simulator.coordinator:
        simulator.coordinator.planner = new_cfg.planner
        simulator.coordinator.heuristic = new_cfg.heuristic
        simulator.coordinator.connectivity = new_cfg.connectivity
        simulator.coordinator.allocation = new_cfg.allocation
        simulator.coordinator.auto_assign_tasks = new_cfg.auto_assign_tasks
        simulator.coordinator.battery_enabled = new_cfg.battery_enabled
        simulator.coordinator.low_battery_threshold = new_cfg.low_battery_threshold
        simulator.coordinator.charging_speed_pct = new_cfg.charging_speed_pct
        simulator.coordinator.battery_safety_margin_pct = new_cfg.battery_safety_margin_pct
        simulator.coordinator.ml_enabled = getattr(new_cfg, "ml_enabled", False)
        simulator.coordinator.tracing_enabled = getattr(new_cfg, "tracing_enabled", True)
        simulator.coordinator.detailed_tracing = getattr(new_cfg, "detailed_tracing", True)

    if cells is not None:
        from app.core.grid import Grid
        g = Grid(len(cells), len(cells[0]))
        g.from_list(cells)
        simulator.grid = g
        simulator._custom_grid = g.clone()
        simulator.config.grid_height = len(cells)
        simulator.config.grid_width = len(cells[0])
        simulator.reset(preserve_grid=True)
    elif needs_world_reset:
        simulator.reset(preserve_grid=preserve_grid and not preset_changed)

    if any(k in patch for k in ("ml_enabled", "planner", "ml_model")):
        simulator.refresh_ml_preview()

    await _notify()
    return {"status": "configured", "config": merged}





@router.get("/state")

async def get_state():

    """Return current simulation state snapshot."""

    return simulator.get_state()





@router.post("/tasks")

async def add_task(req: TaskRequest):

    """Manually create a task."""

    task = simulator.add_task(req.pickup_row, req.pickup_col, req.dropoff_row, req.dropoff_col)

    await _notify()

    return task.to_dict()





@router.post("/robots")

async def add_robot(req: RobotRequest):

    """Add a robot at the specified cell (or auto-place when omitted)."""

    robot = simulator.add_robot(req.row, req.col)

    if not robot:

        raise HTTPException(400, "Cannot place robot at that cell")

    await _notify()

    return robot.to_dict()


@router.put("/robots/{robot_id}")
async def update_robot_endpoint(robot_id: int, req: RobotEditRequest):
    """Edit a robot's name, priority, or battery level."""
    res = simulator.edit_robot(
        robot_id=robot_id,
        name=req.name,
        priority=req.priority,
        battery_pct=req.battery_pct,
    )
    if res.get("status") == "error":
        raise HTTPException(404, res.get("message", "Robot not found"))
    await _notify()
    return res


@router.delete("/robots/{robot_id}")
async def remove_robot_endpoint(robot_id: int):
    """Remove a robot from the active fleet."""
    res = simulator.remove_robot(robot_id)
    if res.get("status") == "error":
        raise HTTPException(404, res.get("message", "Robot not found"))
    await _notify()
    return res





@router.post("/robots/assign")
async def assign_robot_route(req: AssignRobotRouteRequest):
    """
    User manually assigns start, destination, and/or priority to an individual robot.
    Bypasses automated task pairing for this robot.
    """
    res = simulator.assign_robot_manual(
        robot_id=req.robot_id,
        start_row=req.start_row,
        start_col=req.start_col,
        pickup_row=req.pickup_row,
        pickup_col=req.pickup_col,
        dest_row=req.dest_row,
        dest_col=req.dest_col,
        priority=req.priority,
    )
    if res.get("status") == "error":
        raise HTTPException(400, res.get("message", "Failed to assign robot"))
    await _notify()
    return res


@router.post("/robots/priority")
async def set_robot_priority_endpoint(req: RobotPriorityRequest):
    """Update priority for an individual robot."""
    ok = simulator.set_robot_priority(req.robot_id, req.priority)
    if not ok:
        raise HTTPException(404, f"Robot {req.robot_id} not found")
    await _notify()
    return {"status": "success", "robot_id": req.robot_id, "priority": req.priority}


@router.post("/auto-assign")
async def toggle_auto_assign(req: AutoAssignRequest):
    """Enable or disable automated system task generation and assignment."""
    res = simulator.set_auto_assign(req.enabled, req.task_rate or 0.3)
    await _notify()
    return res


@router.post("/obstacle")

async def add_obstacle(req: ObstacleRequest):

    """Place a dynamic obstacle during a running simulation."""

    ok = simulator.add_obstacle(req.row, req.col)

    if not ok:

        raise HTTPException(400, "Invalid cell")

    await _notify()

    return {"status": "obstacle_placed", "row": req.row, "col": req.col}





@router.post("/cell")

async def toggle_cell(req: CellToggleRequest):

    """Toggle a cell type (map editor)."""

    ok = simulator.toggle_cell(req.row, req.col, req.cell_type)

    if not ok:

        raise HTTPException(400, "Invalid cell coordinates")

    await _notify()

    return {"status": "ok", "row": req.row, "col": req.col, "cell_type": req.cell_type}





@router.get("/metrics/live")

async def live_metrics():

    """Return the current metrics snapshot."""

    state = simulator.get_state()

    return state.get("metrics", {})


@router.get("/scenarios")
async def list_scenarios():
    """Return all 15 built-in industrial and research simulation scenarios."""
    from app.core.scenarios import SCENARIOS
    return {"scenarios": SCENARIOS}


@router.post("/scenarios/{scenario_id}/load")
async def load_scenario_endpoint(scenario_id: str):
    """Apply one of the 15 curated simulation scenarios cleanly and reset the world."""
    from app.core.scenarios import get_scenario_by_id
    from app.core.simulator import SimConfig
    from app.core.grid import CellType
    import random

    sc = get_scenario_by_id(scenario_id)
    if not sc:
        raise HTTPException(404, f"Unknown scenario '{scenario_id}'")

    cfg = SimConfig(
        num_robots=int(sc.get("num_robots", 5)),
        planner=sc.get("planner", "astar"),
        heuristic="manhattan",
        connectivity=4,
        coordination=sc.get("coordination", "swarm"),
        allocation=sc.get("allocation", "nearest"),
        task_rate=float(sc.get("task_rate", 0.45)),
        auto_assign_tasks=bool(sc.get("auto_assign_tasks", True)),
        seed=sc.get("seed", 42),
        speed=1.0,
        map_preset=sc.get("map_preset", "warehouse"),
        grid_width=int(sc.get("grid_width", 30)),
        grid_height=int(sc.get("grid_height", 20)),
        battery_enabled=bool(sc.get("battery_enabled", True)),
        battery_capacity_wh=float(sc.get("battery_capacity_wh", 100.0)),
        low_battery_threshold=float(sc.get("low_battery_threshold", 20.0)),
        charging_speed_pct=float(sc.get("charging_speed_pct", 8.0)),
        battery_safety_margin_pct=float(sc.get("battery_safety_margin_pct", 10.0)),
        scenario_id=sc["id"],
        break_on_deadlock=bool(sc.get("break_on_deadlock", False)),
        fallen_package_enabled=bool(sc.get("fallen_package_enabled", True)),
    )
    simulator.configure(cfg)
    simulator.reset(preserve_grid=False)

    # Seed initial order backlog when scenario requires peak rush
    initial_orders = int(sc.get("initial_orders", 0))
    if initial_orders > 0:
        storage = simulator.grid.find_cells(CellType.STORAGE)
        dropoffs = simulator.grid.find_cells(CellType.DROPOFF)
        rng = random.Random(sc.get("seed", 42))
        if storage and dropoffs:
            for _ in range(initial_orders):
                pr, pc = rng.choice(storage)
                dr, dc = rng.choice(dropoffs)
                simulator.task_queue.create_task(pr, pc, dr, dc, 0)

    # Optional initial disruption (breakdown / charger failure / aisle blockage)
    disruption = sc.get("initial_disruption")
    if disruption == "robot_breakdown" and simulator.robots:
        target = simulator.robots[0]
        target.failed = True
        target.set_decision("failed", "Hardware fault — immobilized", reason=f"Scenario {sc['id']} fault")
    elif disruption == "charger_failure":
        chargers = simulator.grid.find_cells(CellType.CHARGING)
        if chargers:
            simulator.disabled_chargers.add(chargers[0])
    elif disruption == "aisle_blockage":
        cx, cy = simulator.grid.height // 2, simulator.grid.width // 2
        for dr, dc in [(0, 0), (0, 1)]:
            rr, cc = cx + dr, cy + dc
            if simulator.grid.in_bounds(rr, cc) and simulator.grid.cell_type(rr, cc) == CellType.FREE:
                simulator.grid.set_cell(rr, cc, CellType.OBSTACLE)
                simulator.temp_obstacles[(rr, cc)] = 150

    await _notify()
    return {
        "status": "loaded",
        "scenario": sc,
        "state": simulator.get_state(),
    }


class DisableRobotRequest(BaseModel):
    robot_id: int
    disabled: bool = True


@router.post("/robot/disable")
async def disable_robot_endpoint(req: DisableRobotRequest):
    """Disable (simulate hardware fault -> static obstacle + cargo handoff) or re-enable a robot."""
    res = simulator.disable_robot(req.robot_id, disabled=req.disabled)
    if res.get("status") == "error":
        raise HTTPException(404, res.get("message", "Robot not found"))
    await _notify()
    return res


class DemoPhaseRequest(BaseModel):
    phase: Literal["naive_collisions", "swarm_avoidance", "deadlock_recovery"]
    start_simulation: bool = True


@router.post("/demo/phase")
async def start_demo_phase(req: DemoPhaseRequest):
    """Configure real deterministic simulation phases for the 60-second Guided Demo."""
    if req.phase == "deadlock_recovery":
        res = await load_scenario_endpoint("deadlock_recovery_challenge")
        if req.start_simulation:
            try:
                simulator.start()
            except RuntimeError:
                pass
            await _notify()
        return {"status": "ok", "phase": req.phase, "state": res.get("state")}

    coord = "naive" if req.phase == "naive_collisions" else "swarm"
    planner = "astar" if req.phase == "naive_collisions" else "space_time_astar"
    cfg = SimConfig(
        num_robots=8,
        planner=planner,
        heuristic="manhattan",
        connectivity=4,
        coordination=coord,
        allocation="nearest",
        task_rate=0.65,
        auto_assign_tasks=True,
        seed=101,
        speed=1.5,
        map_preset="congested",
        battery_enabled=False,
    )
    simulator.configure(cfg)
    simulator.reset(preserve_grid=False)
    if req.start_simulation:
        try:
            simulator.start()
        except RuntimeError:
            pass
    await _notify()
    return {"status": "ok", "phase": req.phase, "state": simulator.get_state()}


class ShareScenarioPayload(BaseModel):
    map_preset: str = "warehouse"
    seed: Optional[int] = 42
    num_robots: int = Field(default=5, ge=1, le=50)
    planner: Literal["astar", "dijkstra", "ai_astar", "ai_dijkstra", "space_time_astar", "bfs", "weighted_astar", "dstar_lite", "cbs"] = "astar"
    heuristic: Literal["manhattan", "euclidean", "octile"] = "manhattan"
    connectivity: Literal[4, 8] = 4
    coordination: Literal["swarm", "naive"] = "swarm"
    allocation: Literal[
        "nearest", "fcfs", "round_robin", "hungarian",
        "priority", "battery_aware", "congestion_aware", "cost_optimized"
    ] = "nearest"
    speed: float = Field(default=1.0, ge=0.25, le=10.0)
    auto_assign_tasks: bool = False
    task_rate: float = Field(default=0.0, ge=0.0, le=1.0)
    battery_enabled: bool = True
    battery_capacity_wh: float = Field(default=100.0, ge=10.0, le=1000.0)
    low_battery_threshold: float = Field(default=20.0, ge=5.0, le=50.0)
    charging_speed_pct: float = Field(default=8.0, ge=1.0, le=50.0)
    energy_drain_move_wh: float = Field(default=0.45, ge=0.05, le=5.0)
    energy_drain_wait_wh: float = Field(default=0.05, ge=0.0, le=1.0)
    battery_safety_margin_pct: float = Field(default=10.0, ge=0.0, le=40.0)
    grid_width: int = Field(default=30, ge=5, le=60)
    grid_height: int = Field(default=20, ge=5, le=40)
    cells: Optional[list[list[int]]] = None


@router.post("/share")
async def create_shared_scenario(payload: ShareScenarioPayload, db: Session = Depends(get_db)):
    """Validate and persist a shareable scenario snapshot under a short ID."""
    import secrets
    from app.db.models import SharedScenario

    data = payload.model_dump()
    if data.get("cells") is not None:
        rows = data["cells"]
        if not rows or not rows[0] or len(rows) > 40 or len(rows[0]) > 60:
            raise HTTPException(422, "Invalid grid dimensions in shared scenario")
        row_len = len(rows[0])
        for row in rows:
            if len(row) != row_len or any(v not in (0, 1, 2, 3, 4) for v in row):
                raise HTTPException(422, "Invalid cell data in shared scenario")

    short_id = secrets.token_urlsafe(6).replace("-", "").replace("_", "")[:8]
    rec = SharedScenario(short_id=short_id, payload=data)
    db.add(rec)
    db.commit()
    return {"status": "created", "short_id": short_id}


@router.get("/traces")
async def get_execution_traces(limit: int = 250):
    """Export bounded structured backend execution traces for Algorithm Inspector / JSON download."""
    lim = max(1, min(250, limit))
    return {
        "tracing_enabled": getattr(simulator.config, "tracing_enabled", True),
        "detailed_tracing": getattr(simulator.config, "detailed_tracing", True),
        "tracing_overhead_ms": round(simulator.last_trace_overhead_ms, 4),
        "count": len(simulator.trace_history[-lim:]),
        "traces": simulator.trace_history[-lim:],
    }


@router.get("/share/{short_id}")
async def load_shared_scenario(short_id: str, db: Session = Depends(get_db)):
    """Retrieve and validate a persisted shareable scenario by short ID."""
    from app.db.models import SharedScenario

    rec = db.query(SharedScenario).filter(SharedScenario.short_id == short_id).first()
    if not rec:
        raise HTTPException(404, f"Shared scenario '{short_id}' not found")
    validated = ShareScenarioPayload(**rec.payload)
    return {"status": "ok", "short_id": short_id, "scenario": validated.model_dump()}

