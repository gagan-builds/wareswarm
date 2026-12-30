"""
test_new_features.py - Verification tests for all 10 WareSwarm upgrades:
1. Dynamic obstacles + dashed/solid path replanning + unreachable "blocked" flagging
2. Robot failure / disable + static obstacle + replacement pickup/handoff
3. "Why did it wait?" real reservation/conflict explanations
4. Congestion heatmap + top-5 bottlenecks + reset per run
5. Battery-aware task assignment + configurable move/wait drain & safety margin
6. Priority orders + deadline aging + on-time% & avg delay SLA metrics
7. Multi-robot scaling benchmark + timeout failures
8. Shareable scenarios endpoint validation & short-ID round-trip
9. Guided 60-second demo phases
"""

import asyncio
from app.core.grid import CellType
from app.core.robot import RobotState
from app.core.task import Task, TaskStatus
from app.core.simulator import Simulator, SimConfig
from app.swarm.task_allocator import _task_urgency_score


def _run(coro):
    """Drive a pure-Python coroutine without spawning a Windows socketpair event loop."""
    try:
        while True:
            coro.send(None)
    except StopIteration as exc:
        return exc.value


def test_dynamic_obstacle_replans_and_flags_blocked():
    sim = Simulator()
    sim.configure(SimConfig(
        num_robots=1,
        coordination="swarm",
        planner="astar",
        auto_assign_tasks=False,
        task_rate=0.0,
        map_preset="open_floor",
        grid_width=14,
        grid_height=10,
        seed=11,
        battery_enabled=False,
    ))
    sim.reset()
    # Clear center rows so (5, 2) -> (5, 10) is guaranteed unobstructed initially
    for rr in range(3, 8):
        for cc in range(1, 13):
            sim.grid.set_cell(rr, cc, CellType.FREE)

    r = sim.robots[0]
    r.row, r.col = 5, 2
    sim.task_queue._tasks.clear()
    task = sim.task_queue.create_task(5, 8, 5, 10, created_tick=0)
    task.status = TaskStatus.ASSIGNED
    task.assigned_robot_id = r.robot_id
    r.assign_task(task.task_id, 0)
    r.goal = (task.pickup_row, task.pickup_col)
    sim._tick_once()
    assert len(r.path) > 0

    # Block the next cell on the robot's planned path dynamically
    next_r, next_c = r.path[0]
    sim.toggle_cell(next_r, next_c, CellType.OBSTACLE)
    assert sim.grid.cell_type(next_r, next_c) == CellType.OBSTACLE
    assert len(r.previous_path) > 0
    assert (next_r, next_c) not in r.path
    assert r.last_replan_ms >= 0.0

    # Now completely cage the robot so no path exists -> flagged blocked
    for dr, dc in [(-1, 0), (1, 0), (0, -1), (0, 1)]:
        nr, nc = r.row + dr, r.col + dc
        if sim.grid.in_bounds(nr, nc) and sim.grid.cell_type(nr, nc) != CellType.OBSTACLE:
            sim.toggle_cell(nr, nc, CellType.OBSTACLE)
    sim._tick_once()
    d = r.to_dict()
    assert d["flagged_blocked"] is True
    assert r.state == RobotState.BLOCKED
    assert r.blocked_reason


def test_disable_robot_static_obstacle_and_cargo_handoff():
    sim = Simulator()
    sim.configure(SimConfig(
        num_robots=2,
        coordination="swarm",
        planner="astar",
        auto_assign_tasks=False,
        task_rate=0.0,
        map_preset="open_floor",
        grid_width=14,
        grid_height=10,
        seed=7,
        battery_enabled=False,
    ))
    sim.reset()
    for rr in range(1, 9):
        for cc in range(1, 13):
            sim.grid.set_cell(rr, cc, CellType.FREE)

    r1, r2 = sim.robots[0], sim.robots[1]
    r1.row, r1.col = 4, 4
    r2.row, r2.col = 4, 9
    sim.task_queue._tasks.clear()
    task = sim.task_queue.create_task(2, 2, 4, 12, created_tick=0)
    task.status = TaskStatus.IN_FLIGHT
    task.assigned_robot_id = r1.robot_id
    r1.assign_task(task.task_id, 0)
    r1.carrying_task = True
    r1.goal = (task.dropoff_row, task.dropoff_col)
    r1.state = RobotState.MOVING_TO_DROPOFF

    res = sim.disable_robot(r1.robot_id, disabled=True)
    assert res["status"] == "disabled"
    assert r1.failed is True
    # Replacement collects cargo from disabled robot's position/adjacent cell
    assert task.handoff_from_robot_id == r1.robot_id
    assert abs(task.pickup_row - r1.row) + abs(task.pickup_col - r1.col) <= 1
    assert r2.task_id == task.task_id or task.status == TaskStatus.PENDING
    # Stepping should never collide with disabled obstacle r1
    for _ in range(20):
        sim._tick_once()
    assert (r2.row, r2.col) != (r1.row, r1.col)


def test_why_did_it_wait_real_reservation_reason():
    sim = Simulator()
    sim.configure(SimConfig(
        num_robots=2,
        coordination="swarm",
        planner="astar",
        auto_assign_tasks=False,
        task_rate=0.0,
        map_preset="open_floor",
        grid_width=12,
        grid_height=9,
        seed=42,
        battery_enabled=False,
    ))
    sim.reset()
    # Two robots converging at (4, 4) at t=2 along narrow single-cell intersecting aisles
    for rr in range(9):
        for cc in range(12):
            if rr != 4 and cc != 4:
                sim.grid.set_cell(rr, cc, CellType.OBSTACLE)

    r1, r2 = sim.robots[0], sim.robots[1]
    r1.row, r1.col = 4, 2
    r2.row, r2.col = 2, 4
    r1.priority = 4
    r2.priority = 1
    t1 = sim.task_queue.create_task(4, 8, 4, 9, created_tick=0)
    t2 = sim.task_queue.create_task(6, 4, 7, 4, created_tick=0)
    t1.status = TaskStatus.ASSIGNED
    t1.assigned_robot_id = r1.robot_id
    t2.status = TaskStatus.ASSIGNED
    t2.assigned_robot_id = r2.robot_id
    r1.assign_task(t1.task_id, 0)
    r2.assign_task(t2.task_id, 0)

    seen_real_reason = False
    decisions = []
    for _ in range(6):
        sim._tick_once()
        dec = r2.decision or {}
        decisions.append(dec)
        summary = dec.get("summary", "")
        if ("Waiting " in summary or "Detour" in summary) and "R1" in summary and "at t=" in summary:
            seen_real_reason = True
            break
    assert seen_real_reason, f"Expected real reservation wait/detour reason citing R1 and t=, got: {decisions}"


def test_congestion_heatmap_and_reset():
    sim = Simulator()
    sim.configure(SimConfig(
        num_robots=8,
        coordination="swarm",
        planner="astar",
        auto_assign_tasks=True,
        task_rate=0.5,
        map_preset="congested",
        seed=42,
    ))
    sim.reset()
    for _ in range(30):
        sim._tick_once()

    snap = sim.get_state()
    assert "congestion" in snap["heatmaps"]
    assert "conflicts" in snap["heatmaps"]
    assert isinstance(snap["bottleneck_insights"], list)
    assert len(snap["bottleneck_insights"]) <= 5
    # Verify reset clears congestion and conflict heatmaps completely
    sim.reset()
    snap_after = sim.get_state()
    assert sum(sum(row) for row in snap_after["heatmaps"]["congestion"]) == 0
    assert sum(sum(row) for row in snap_after["heatmaps"]["conflicts"]) == 0
    assert snap_after["bottleneck_insights"] == []


def test_battery_aware_feasibility_and_drain_rates():
    sim = Simulator()
    sim.configure(SimConfig(
        num_robots=1,
        coordination="swarm",
        planner="astar",
        auto_assign_tasks=False,
        task_rate=0.0,
        map_preset="warehouse",
        seed=42,
        battery_enabled=True,
        battery_capacity_wh=100.0,
        low_battery_threshold=15.0,
        energy_drain_move_wh=1.2,
        energy_drain_wait_wh=0.1,
        battery_safety_margin_pct=15.0,
        charging_speed_pct=10.0,
    ))
    sim.reset()
    r = sim.robots[0]
    r.battery_pct = 24.0
    r.energy_consumed_wh = 76.0
    charger_cells = sim.grid.find_cells(CellType.CHARGING)
    pickup_cells = sim.grid.find_cells(CellType.STORAGE)
    dropoff_cells = sim.grid.find_cells(CellType.DROPOFF)
    assert charger_cells and pickup_cells and dropoff_cells
    far_pick = pickup_cells[-1]
    far_drop = dropoff_cells[-1]
    task = sim.task_queue.create_task(far_pick[0], far_pick[1], far_drop[0], far_drop[1], created_tick=0)

    sim.coordinator._allocate_tasks(sim.tick)
    assert task.status == TaskStatus.PENDING
    assert r.charging_target is not None or r.state == RobotState.CHARGING

    # Verify move drain > wait drain
    r.battery_pct = 80.0
    r.consume_energy(r.energy_drain_move_wh)
    after_move = r.battery_pct
    r.consume_energy(r.energy_drain_wait_wh)
    after_wait = r.battery_pct
    assert (80.0 - after_move) > (after_move - after_wait) > 0


def test_priority_orders_sla_and_aging_prevents_starvation():
    urgent = Task(1, 0, 1, 0, 2, created_tick=90, priority_level="urgent")
    aged_normal = Task(2, 0, 2, 0, 3, created_tick=0, priority_level="normal")
    assert _task_urgency_score(aged_normal, current_tick=160) > _task_urgency_score(urgent, current_tick=160)

    sim = Simulator()
    sim.configure(SimConfig(num_robots=2, map_preset="open_floor", auto_assign_tasks=False, battery_enabled=False))
    sim.reset()
    t_ok = sim.task_queue.create_task(1, 1, 2, 2, created_tick=0, priority=True, priority_level="urgent", deadline_tick=30)
    t_ok.status = TaskStatus.DONE
    t_ok.completed_tick = 20
    t_late = sim.task_queue.create_task(1, 1, 2, 2, created_tick=0, priority=False, priority_level="normal", deadline_tick=25)
    t_late.status = TaskStatus.DONE
    t_late.completed_tick = 35
    sim.metrics.record_task_completion(t_ok.completion_time, t_ok.priority_level, t_ok.completed_tick, t_ok.deadline_tick)
    sim.metrics.record_task_completion(t_late.completion_time, t_late.priority_level, t_late.completed_tick, t_late.deadline_tick)
    snap = sim.metrics.snapshot(sim.tick, sim.robots, 0, 0).to_dict()
    assert snap["urgent_on_time_pct"] == 100.0
    assert snap["urgent_avg_delay"] == 0.0
    assert snap["normal_on_time_pct"] == 0.0
    assert snap["normal_avg_delay"] == 10.0


def test_scaling_benchmark_and_share_and_demo():
    from app.api.routes_compare import ScalingBenchmarkRequest, run_scaling_benchmark
    from app.api.routes_sim import (
        ShareScenarioPayload,
        DemoPhaseRequest,
        create_shared_scenario,
        load_shared_scenario,
        start_demo_phase,
    )
    from app.db.session import SessionLocal, init_db

    init_db()

    # Scaling benchmark (including timeout handling)
    res_fast = _run(run_scaling_benchmark(ScalingBenchmarkRequest(
        map_preset="warehouse",
        planners=["astar", "space_time_astar"],
        robot_counts=[1, 5],
        seeds=[42],
        max_ticks=25,
        timeout_ms=5000,
    )))
    assert len(res_fast["rows"]) == 4
    assert all(r["success_rate_pct"] == 100.0 for r in res_fast["rows"])

    res_timeout = _run(run_scaling_benchmark(ScalingBenchmarkRequest(
        map_preset="congested",
        planners=["astar"],
        robot_counts=[5],
        seeds=[42],
        max_ticks=100,
        timeout_ms=1.0,  # Force timeout -> must count as failure
    )))
    assert res_timeout["rows"][0]["timeouts"] == 1
    assert res_timeout["rows"][0]["success_rate_pct"] == 0.0

    # Share scenario round-trip in SQLite
    db = SessionLocal()
    try:
        payload = ShareScenarioPayload(
            map_preset="congested",
            num_robots=6,
            planner="space_time_astar",
            coordination="swarm",
            seed=99,
        )
        created = _run(create_shared_scenario(payload, db=db))
        loaded = _run(load_shared_scenario(created["short_id"], db=db))
        assert loaded["scenario"]["num_robots"] == 6
        assert loaded["scenario"]["planner"] == "space_time_astar"
    finally:
        db.close()

    # Guided demo phases
    for phase in ("naive_collisions", "swarm_avoidance", "deadlock_recovery"):
        d = _run(start_demo_phase(DemoPhaseRequest(phase=phase, start_simulation=False)))
        assert d["phase"] == phase


def test_ai_warehouse_assistant_grounded_insights():
    from app.api.routes_lab import AssistantAskRequest, ask_ai_assistant
    from app.db.session import SessionLocal, init_db
    from app.core.simulator import simulator

    init_db()
    simulator.configure(SimConfig(
        num_robots=4,
        planner="astar",
        coordination="swarm",
        map_preset="warehouse",
        auto_assign_tasks=True,
        task_rate=0.5,
        seed=42,
        battery_safety_margin_pct=14.0,
    ))
    simulator.reset()
    for _ in range(10):
        simulator._tick_once()

    db = SessionLocal()
    try:
        r_wait = _run(ask_ai_assistant(AssistantAskRequest(question="Why are robots waiting or blocked?"), db=db))
        assert "tick" in r_wait["evidence"]
        assert isinstance(r_wait["highlights"], list) and len(r_wait["highlights"]) >= 1
        assert any(rec["href"] == "/simulator" for rec in r_wait["recommendations"])

        r_sla = _run(ask_ai_assistant(AssistantAskRequest(question="Urgent vs normal order SLA performance"), db=db))
        assert "Urgent On-Time" in r_sla["answer"]
        assert "urgent_on_time_pct" in r_sla["evidence"]

        r_bat = _run(ask_ai_assistant(AssistantAskRequest(question="Do any robots need charging?"), db=db))
        assert "14.0%" in r_bat["answer"]

        r_alg = _run(ask_ai_assistant(AssistantAskRequest(question="Which planner is performing best?"), db=db))
        assert "BFS" not in r_alg["answer"] and "Weighted A*" not in r_alg["answer"] and "D* Lite" not in r_alg["answer"]
    finally:
        db.close()


def test_ai_assisted_adaptive_planners_and_safety():
    """Verify AI-Assisted A*, AI-Assisted Dijkstra, cost-aware decisions, Standard invariance & fallback."""
    from app.core.grid import Grid
    from app.core.robot import Robot
    from app.planning.adaptive import AdaptiveCostField, ai_astar, ai_dijkstra
    from app.planning.astar import astar
    from app.planning.dijkstra import dijkstra
    from app.swarm.adaptive_coordinator import evaluate_and_select_action
    from app.api.routes_ml import get_ai_decisions
    from app.db.session import init_db

    init_db()
    # 1. With localized predicted risk cell, ai_astar & ai_dijkstra detour around the risky cell while standard planners stay unchanged
    g = Grid(10, 10)
    std_a = astar(g, (4, 1), (4, 7), connectivity=4)
    std_d = dijkstra(g, (4, 1), (4, 7), connectivity=4)
    assert std_a.success and std_d.success
    assert abs(std_a.cost - std_d.cost) < 1e-6

    cf = AdaptiveCostField(risk_cells={(4, 4): 2.0, (4, 3): 1.5}, risk_weight=3.0)
    adp_a = ai_astar(g, (4, 1), (4, 7), cost_field=cf, start_time=0, connectivity=4)
    adp_d = ai_dijkstra(g, (4, 1), (4, 7), cost_field=cf, start_time=0, connectivity=4)
    assert adp_a.success and adp_d.success
    assert (4, 4) not in adp_a.path
    assert (4, 4) not in adp_d.path

    # 2. Cost-aware action evaluator considers CONTINUE, WAIT, YIELD, DETOUR, REPLAN without invalid paths
    sim = Simulator()
    sim.configure(SimConfig(
        num_robots=6,
        planner="ai_astar",
        coordination="swarm",
        map_preset="congested",
        auto_assign_tasks=True,
        task_rate=0.6,
        seed=77,
        ml_enabled=True,
    ))
    sim.reset()
    for _ in range(18):
        sim._tick_once()
    snap = sim.get_state()
    assert snap["metrics"]["collision_count"] == 0
    assert snap["ai_assistance"]["enabled"] is True
    assert snap["ai_assistance"]["active_algorithm"] == "ai_astar"

    # Evaluate explicit action selector on crossing robots
    ra = Robot(robot_id=1, row=3, col=2, path=[(3, 3), (3, 4), (3, 5)], goal=(3, 5), priority=4, carrying_task=True)
    rb = Robot(robot_id=2, row=4, col=4, path=[(3, 4), (2, 4)], goal=(2, 4), priority=1, carrying_task=False)
    res_act = evaluate_and_select_action(
        ra=ra,
        rb=rb,
        prediction={
            "robot_a_id": 1,
            "robot_b_id": 2,
            "conflict_probability": 0.88,
            "conflict_type": "Crossing Conflict",
            "estimated_time_to_conflict": 2.0,
            "estimated_conflict_cell": [3, 4],
        },
        grid=g,
        robots=[ra, rb],
        planner_name="ai_astar",
        heuristic="manhattan",
        connectivity=4,
        vertex_reservations=set(),
        all_predictions=[],
        current_tick=5,
        last_replan_tick_by_robot={},
    )
    assert res_act.acting_robot_id == 2  # Higher priority cargo-carrying robot keeps right-of-way
    assert res_act.selected_action in ("CONTINUE", "WAIT", "YIELD", "DETOUR", "REPLAN")
    assert len(res_act.candidate_costs) >= 3

    # 3. Standard A* & Standard Dijkstra remain unchanged with ml_enabled=False
    sim_std = Simulator()
    sim_std.configure(SimConfig(num_robots=4, planner="dijkstra", coordination="swarm", map_preset="warehouse", seed=12, ml_enabled=False))
    sim_std.reset()
    for _ in range(10):
        sim_std._tick_once()
    snap_std = sim_std.get_state()
    assert snap_std["config"]["ml_enabled"] is False
    assert snap_std["metrics"]["collision_count"] == 0

    dec_api = _run(get_ai_decisions(limit=10))
    assert "live_decisions" in dec_api and "persisted_decisions" in dec_api
