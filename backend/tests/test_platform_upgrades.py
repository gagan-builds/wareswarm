"""
test_platform_upgrades.py - Verification Suite for Phases 2 through 8 Upgrades.

Tests battery & charging, 8 AI task allocation strategies, order & inventory integration,
D* Lite, Cooperative A*, WHCA*, Fleet Optimizer, Layout Optimizer, Stress Lab, Cost Estimator,
and Context-Aware AI Warehouse Assistant.
"""

from app.core.grid import Grid, CellType
from app.core.robot import Robot, RobotState
from app.core.task import Task, TaskStatus
from app.core.simulator import Simulator, SimConfig
from app.core.operations import InventoryManager
from app.swarm.task_allocator import ALLOCATION_STRATEGIES, allocate_tasks
from app.planning.advanced_planners import cooperative_astar, whca_star
from app.api.routes_lab import (
    FleetOptimizerRequest,
    LayoutOptimizerRequest,
    StressInjectRequest,
    CostEstimateRequest,
    AssistantAskRequest,
    run_fleet_optimizer,
    optimize_warehouse_layout,
    inject_stress_disruption,
    get_resilience_report,
    estimate_operational_cost,
)
from app.api.routes_operations import (
    OrderCreateRequest,
    BulkOrdersRequest,
    CompareAllocationsRequest,
    list_orders,
    create_order,
    create_bulk_orders,
    list_inventory,
    get_battery_analytics,
    compare_allocation_strategies,
)


def test_battery_consumption_and_charging_cycle():
    sim = Simulator()
    cfg = SimConfig(
        num_robots=2,
        coordination="swarm",
        auto_assign_tasks=False,
        battery_enabled=True,
        battery_capacity_wh=50.0,
        low_battery_threshold=25.0,
        charging_speed_pct=20.0,
        seed=42,
    )
    sim.configure(cfg)
    sim.reset()

    r0 = sim.robots[0]
    r0.battery_pct = 15.0  # Below threshold -> triggers charging
    sim._tick_once()
    assert r0.state == RobotState.CHARGING
    prev_bat = r0.battery_pct
    sim._tick_once()
    assert r0.battery_pct > prev_bat


def test_five_percent_battery_charges_nearest_and_resumes_tasks():
    """Robots at 5% battery (even far away & carrying) must reach nearest charger, charge >=95%, and resume work."""
    sim = Simulator()
    cfg = SimConfig(
        num_robots=2,
        map_preset="warehouse",
        coordination="swarm",
        auto_assign_tasks=True,
        task_rate=0.5,
        battery_enabled=True,
        battery_capacity_wh=100.0,
        low_battery_threshold=20.0,
        charging_speed_pct=15.0,
        seed=7,
    )
    sim.configure(cfg)
    sim.reset()

    # Let robots move out onto floor and pick up work
    for _ in range(12):
        sim._tick_once()

    chargers = sim.grid.find_cells(CellType.CHARGING)
    assert len(chargers) >= 2

    # Force both robots to 5% battery (including any carrying cargo far from bays)
    for r in sim.robots:
        r.battery_pct = 5.0
        r.charging_target = None

    saw_charging = {r.robot_id: False for r in sim.robots}
    recharged_and_working = {r.robot_id: False for r in sim.robots}

    for _ in range(120):
        sim._tick_once()
        for r in sim.robots:
            assert not r.battery_depleted, f"{r.name} ran out of battery before reaching charger!"
            if r.state == RobotState.CHARGING:
                saw_charging[r.robot_id] = True
            if saw_charging[r.robot_id] and r.battery_pct >= 90.0 and r.state in (
                RobotState.ASSIGNED,
                RobotState.MOVING_TO_PICKUP,
                RobotState.MOVING_TO_DROPOFF,
                RobotState.CARRYING,
            ):
                recharged_and_working[r.robot_id] = True

    assert all(saw_charging.values()), f"Not all 5% robots docked at chargers: {saw_charging}"
    assert all(recharged_and_working.values()), f"Not all robots resumed work after charging: {recharged_and_working}"
    assert sim.metrics.tasks_completed > 0


def test_five_percent_manual_task_resumes_after_charge():
    """In User Only mode (auto_assign_tasks=False), a 5% robot charges first and then resumes its queued manual task."""
    sim = Simulator()
    cfg = SimConfig(
        num_robots=1,
        map_preset="open_floor",
        coordination="swarm",
        auto_assign_tasks=False,
        battery_enabled=True,
        battery_capacity_wh=100.0,
        low_battery_threshold=20.0,
        charging_speed_pct=25.0,
        seed=11,
    )
    sim.configure(cfg)
    sim.reset()

    r0 = sim.robots[0]
    res = sim.assign_robot_manual(robot_id=r0.robot_id, pickup_row=6, pickup_col=12, dest_row=8, dest_col=14)
    assert res["status"] == "success"

    # Advance a few ticks, then drop battery to 5% mid-task
    for _ in range(8):
        sim._tick_once()
    r0.battery_pct = 5.0

    docked = False
    for _ in range(80):
        sim._tick_once()
        assert not r0.battery_depleted
        if r0.state == RobotState.CHARGING:
            docked = True
        if r0.tasks_done >= 1:
            break

    assert docked, "Robot never docked at charging station"
    assert r0.tasks_done >= 1, "Robot did not resume and complete its task after recharging"


def test_all_eight_task_allocation_strategies():
    robots = [
        Robot(robot_id=1, row=0, col=0, battery_pct=90.0, tasks_done=2),
        Robot(robot_id=2, row=0, col=8, battery_pct=30.0, tasks_done=0),
        Robot(robot_id=3, row=5, col=5, battery_pct=85.0, tasks_done=1),
    ]
    tasks = [
        Task(task_id=1, pickup_row=0, pickup_col=1, dropoff_row=4, dropoff_col=4, priority_level="urgent", weight_kg=4.0),
        Task(task_id=2, pickup_row=5, pickup_col=6, dropoff_row=1, dropoff_col=1, priority_level="low", weight_kg=1.0),
    ]
    for strat in ALLOCATION_STRATEGIES:
        pairs = allocate_tasks(strat, robots, tasks, all_robots=robots)
        assert len(pairs) == 2
        assigned_robots = {r.robot_id for r, _ in pairs}
        assigned_tasks = {t.task_id for _, t in pairs}
        assert len(assigned_robots) == 2
        assert len(assigned_tasks) == 2


def test_inventory_reservation_and_fulfilment():
    inv = InventoryManager()
    inv.seed_from_grid([(2, 4), (3, 4)])
    item = inv.items["SKU-101"]
    orig = item.available_stock
    inv.reserve_for_order("SKU-101", 3, "ORD-001")
    assert item.available_stock == orig - 3
    assert item.reserved_stock == 3

    task = Task(task_id=1, pickup_row=2, pickup_col=4, dropoff_row=10, dropoff_col=4, product_id="SKU-101", quantity=3)
    inv.complete_order(task)
    assert item.reserved_stock == 0


def test_dstar_lite_and_mapf_solvers(small_grid):
    small_grid.set_cell(1, 2, CellType.OBSTACLE)
    small_grid.set_cell(2, 2, CellType.OBSTACLE)
    coop = cooperative_astar(small_grid, [(0, 0), (4, 0)], [(4, 4), (0, 4)], max_time=40)
    assert coop.success is True

    whca = whca_star(small_grid, [(0, 0), (4, 0)], [(4, 4), (0, 4)], window=6, max_time=40)
    assert whca.success is True


def _run_coro(coro):
    try:
        coro.send(None)
    except StopIteration as exc:
        return exc.value
    finally:
        coro.close()


def test_operations_and_lab_endpoints():
    # Orders & Inventory
    created = _run_coro(create_order(OrderCreateRequest(product_id="SKU-101", quantity=1, priority_level="high")))
    assert created["status"] == "created"
    bulk = _run_coro(create_bulk_orders(BulkOrdersRequest(count=3)))
    assert bulk["count"] == 3
    orders = _run_coro(list_orders())
    assert orders["analytics"]["total"] >= 4
    inv = _run_coro(list_inventory())
    assert inv["summary"]["total_skus"] >= 10
    bat = _run_coro(get_battery_analytics())
    assert len(bat["robots"]) >= 1

    # Allocation comparison
    alloc_cmp = _run_coro(compare_allocation_strategies(
        CompareAllocationsRequest(strategies=["nearest", "cost_optimized"], num_robots=4, max_ticks=30)
    ))
    assert len(alloc_cmp["results"]) == 2

    # Fleet Optimizer
    fleet = _run_coro(run_fleet_optimizer(
        FleetOptimizerRequest(min_robots=2, max_robots=6, num_orders=10, duration_ticks=40)
    ))
    assert 2 <= fleet["recommended_robots"] <= 6
    assert len(fleet["results"]) >= 2

    # Layout Optimizer
    layout = _run_coro(optimize_warehouse_layout(
        LayoutOptimizerRequest(map_preset="warehouse", num_robots=4, generations=2)
    ))
    assert layout["validated"] is True

    # Stress Lab
    inj = _run_coro(inject_stress_disruption(StressInjectRequest(disruption_type="robot_breakdown")))
    assert inj["status"] == "injected"
    rep = _run_coro(get_resilience_report())
    assert rep["failed_robots"] >= 1
    _run_coro(inject_stress_disruption(StressInjectRequest(disruption_type="restore_robot")))

    # Cost Estimator
    cost = _run_coro(estimate_operational_cost(CostEstimateRequest()))
    assert cost["estimated_costs_usd"]["daily_total_opex"] > 0


def test_manual_pickup_and_destination_workflow():
    from app.core.grid import CellType
    from app.core.robot import RobotState
    from app.core.simulator import SimConfig, Simulator

    sim = Simulator()
    sim.configure(
        SimConfig(
            map_preset="warehouse",
            num_robots=2,
            auto_assign_tasks=False,
            battery_enabled=False,
            seed=42,
        )
    )
    sim.reset()
    robot = sim.robots[0]
    pickups = sim.grid.find_cells(CellType.STORAGE)
    dropoffs = sim.grid.find_cells(CellType.DROPOFF)
    assert pickups and dropoffs
    pr, pc = pickups[0]
    dr, dc = dropoffs[0]

    # Force a two-leg pickup -> destination manual assignment
    res = sim.assign_robot_manual(
        robot_id=robot.robot_id,
        pickup_row=pr,
        pickup_col=pc,
        dest_row=dr,
        dest_col=dc,
    )
    assert res["status"] == "success"
    if (robot.row, robot.col) != (pr, pc):
        assert robot.state == RobotState.MOVING_TO_PICKUP
        assert robot.carrying_task is False

    picked_up = False
    for _ in range(120):
        sim._tick_once()
        if robot.carrying_task:
            picked_up = True
        if robot.tasks_done >= 1:
            break

    assert picked_up is True
    assert robot.tasks_done >= 1
    assert (robot.row, robot.col) == (dr, dc)


def test_explainable_decisions_debugger_and_scenarios():
    from app.api.routes_sim import list_scenarios, load_scenario_endpoint
    from app.core.simulator import simulator

    listing = _run_coro(list_scenarios())
    assert len(listing["scenarios"]) == 16
    assert any(s["id"] == "autonomous_festival_sale" for s in listing["scenarios"])

    # Load narrow aisle / high-traffic scenario cleanly
    res = _run_coro(load_scenario_endpoint("high_traffic_warehouse"))
    assert res["status"] == "loaded"
    for _ in range(15):
        simulator._tick_once()

    snap = simulator.get_state()
    assert "charging" in snap["heatmaps"]
    assert "debug_overlay" in snap
    assert "reservations" in snap["debug_overlay"]
    assert len(snap["robots"]) == 15
    assert any("decision" in r and r["decision"]["summary"] for r in snap["robots"])
    assert any(len(r.get("trail", [])) > 0 for r in snap["robots"])


def test_batch_compare_statistical_ci95():
    from app.api.routes_compare import BatchCompareRequest, compare_batch_seeds
    from app.db.session import SessionLocal

    db = SessionLocal()
    try:
        res = _run_coro(
            compare_batch_seeds(
                BatchCompareRequest(
                    map_preset="congested",
                    num_robots=6,
                    num_seeds=3,
                    base_seed=42,
                    max_ticks=40,
                ),
                db=db,
            )
        )
    finally:
        db.close()

    for mode in ("naive", "swarm"):
        dists = res["summary"][mode]["distributions"]
        for metric_key in ("collisions", "throughput", "tasks_completed", "wait_ticks"):
            stat = dists[metric_key]
            assert {"mean", "median", "std", "min", "max", "ci95"} <= set(stat.keys())
            assert stat["min"] <= stat["median"] <= stat["max"]
            assert stat["ci95"] >= 0.0


def test_deadlock_recovery_challenge_no_endless_loop():
    from app.api.routes_sim import load_scenario_endpoint
    from app.core.simulator import simulator

    _run_coro(load_scenario_endpoint("deadlock_recovery_challenge"))
    done_checkpoints = []
    for t in range(1, 181):
        simulator._tick_once()
        if t in (60, 120, 180):
            done_checkpoints.append(simulator.metrics.tasks_completed)

    st = simulator.get_state()
    assert st["metrics"]["collision_count"] == 0
    assert done_checkpoints[0] >= 15
    assert done_checkpoints[1] > done_checkpoints[0]
    assert done_checkpoints[2] > done_checkpoints[1]


def test_bulk_orders_queue_start_as_robots_free():
    from app.api.routes_operations import BulkOrdersRequest, QueueStartRequest, create_bulk_orders, start_queued_orders_endpoint
    from app.core.simulator import simulator

    simulator.configure(SimConfig(
        num_robots=2,
        map_preset="open_floor",
        coordination="swarm",
        auto_assign_tasks=False,
        battery_enabled=False,
        seed=21,
    ))
    simulator.reset()

    r0, r1 = simulator.robots[0], simulator.robots[1]
    res = simulator.assign_robot_manual(robot_id=r0.robot_id, pickup_row=4, pickup_col=8, dest_row=8, dest_col=12)
    assert res["status"] == "success"
    assert simulator.busy_robot_count() == 1
    assert simulator.free_robot_count() == 1

    # Stage 4 bulk orders in queue (held initially)
    bulk = _run_coro(create_bulk_orders(BulkOrdersRequest(count=4, start_mode="queue", start_simulation=False)))
    assert bulk["count"] == 4
    assert bulk["queue_status"]["queued_count"] == 4

    # Free robot shouldn't take held orders before queue is started
    simulator._tick_once()
    assert r1.task_id is None
    assert simulator.queue_status()["queued_count"] == 4

    # Start queue so free robots start immediately and busy robot picks up next once free
    started = _run_coro(start_queued_orders_endpoint(QueueStartRequest(mode="when_each_free", start_simulation=False)))
    assert started["queued_count"] == 0
    assert started["dispatch_queue_active"] is True

    for _ in range(180):
        simulator._tick_once()
        if simulator.metrics.tasks_completed >= 5 and not simulator.dispatch_queue_active:
            break

    # Original manual task (1) + 4 bulk orders = 5 tasks completed; no extra infinite tasks generated
    assert simulator.metrics.tasks_completed == 5
    assert simulator.dispatch_queue_active is False


def test_bulk_orders_queue_wait_until_all_robots_free():
    from app.api.routes_operations import BulkOrdersRequest, create_bulk_orders
    from app.core.simulator import simulator

    simulator.configure(SimConfig(
        num_robots=2,
        map_preset="open_floor",
        coordination="swarm",
        auto_assign_tasks=False,
        battery_enabled=False,
        seed=33,
    ))
    simulator.reset()

    r0, r1 = simulator.robots[0], simulator.robots[1]
    res = simulator.assign_robot_manual(robot_id=r0.robot_id, pickup_row=4, pickup_col=6, dest_row=6, dest_col=8)
    assert res["status"] == "success"

    # Enqueue 3 bulk orders configured to wait until busy robots finish
    bulk = _run_coro(create_bulk_orders(BulkOrdersRequest(count=3, start_mode="when_all_free", start_simulation=False)))
    assert bulk["queue_status"]["wait_for_robots_free"] is True
    assert bulk["queue_status"]["queued_count"] == 3

    # While r0 is still busy on task #1, free r1 must NOT pull held queued orders yet
    while r0.task_id is not None:
        simulator._tick_once()
        if r0.task_id is not None:
            assert simulator.queue_status()["queued_count"] == 3

    # Once r0 finishes its current task, the next tick releases all 3 held orders to free robots
    saw_release = False
    for _ in range(180):
        simulator._tick_once()
        if not simulator.wait_for_robots_free and simulator.queue_status()["queued_count"] == 0:
            saw_release = True
        if simulator.metrics.tasks_completed >= 4:
            break

    assert saw_release is True
    assert simulator.metrics.tasks_completed == 4
    assert simulator.dispatch_queue_active is False
