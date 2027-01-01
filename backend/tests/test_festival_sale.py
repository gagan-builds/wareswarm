"""
test_festival_sale.py - End-to-End Verification for the Autonomous Festival Sale Warehouse Scenario.

Tests all required behaviors from Section 16 without mocking or relaxing assertions:
- Scenario listing & loading (including existing scenarios)
- 10 robots, 30 unique orders (29 initial + T030 urgent at t=40), zero random task leakage
- Genuine deadlock detection, Break on Deadlock, single-tick Step, passing bay recovery, verified resolution
- Zero position overlaps and zero head-on swap collisions
- Dynamic fallen-package obstacle avoidance & re-planning
- Packing station exclusive lock / congestion handling
- R009 low-battery charging & resumption
- ML conflict prediction & MoRoOp SLA delay evaluation
- Algorithm Inspector allowlist & live backend trace variables
- Auto-completion, return to parking, reproducible Reset, Next Event, A* & Dijkstra execution
"""

from __future__ import annotations

from app.core.grid import CellType
from app.core.robot import RobotState
from app.core.simulator import Simulator, SimConfig, simulator
from app.api.routes_sim import (
    list_scenarios,
    load_scenario_endpoint,
    step_sim,
    next_event_sim,
    reset_sim,
    get_inspector_catalog_endpoint,
)
from app.api.routes_compare import FestivalCompareRequest, compare_festival_sale_algorithms
from app.db.session import SessionLocal, init_db


def _run(coro):
    try:
        while True:
            coro.send(None)
    except StopIteration as exc:
        return exc.value


def test_scenario_dropdown_and_existing_scenario():
    listing = _run(list_scenarios())
    ids = [s["id"] for s in listing["scenarios"]]
    assert "small_warehouse_demo" in ids
    assert "autonomous_festival_sale" in ids
    fest = next(s for s in listing["scenarios"] if s["id"] == "autonomous_festival_sale")
    assert fest["title"].startswith("16.")

    # Existing scenario still loads cleanly
    res_small = _run(load_scenario_endpoint("small_warehouse_demo"))
    assert res_small["status"] == "loaded"
    assert len(res_small["state"]["robots"]) == 3


def test_festival_sale_full_autonomous_execution_and_safety():
    res = _run(load_scenario_endpoint("autonomous_festival_sale"))
    assert res["status"] == "loaded"
    snap0 = res["state"]
    assert snap0["grid"]["width"] == 30
    assert snap0["grid"]["height"] == 20
    assert len(snap0["robots"]) == 10
    assert len(snap0["tasks"]) == 30
    assert snap0["robots"][8]["battery_pct"] == 40.0  # R009 low initial battery
    assert snap0["config"]["break_on_deadlock"] is True

    # All 10 robots begin assigned automatically
    assert all(r["task_id"] is not None for r in snap0["robots"])

    prev_positions = {(r["id"]): (r["row"], r["col"]) for r in snap0["robots"]}
    saw_breakpoint_pause = False
    saw_passing_bay = False
    saw_charging = False
    saw_station_lock = False

    # Simulate running state with Break on Deadlock enabled
    simulator.running = True
    simulator.paused = False

    for _ in range(250):
        # Verify Step advances exactly 1 tick
        tick_before = simulator.tick
        state = _run(step_sim(org=None, db=None))
        assert state["tick"] == tick_before + 1

        # Verify no two robots share the same cell (no overlaps)
        coords = [(r["row"], r["col"]) for r in state["robots"]]
        assert len(coords) == len(set(coords)), f"Robot overlap at tick {state['tick']}: {coords}"

        # Verify no head-on swap and no teleportation (Manhattan step <= 1 per tick)
        cur_positions = {r["id"]: (r["row"], r["col"]) for r in state["robots"]}
        for rid, cur in cur_positions.items():
            prev = prev_positions[rid]
            dist = abs(cur[0] - prev[0]) + abs(cur[1] - prev[1])
            assert dist <= 1, f"Robot {rid} teleported from {prev} to {cur} at tick {state['tick']}"
            for other_id, other_cur in cur_positions.items():
                if other_id != rid:
                    assert not (cur == prev_positions[other_id] and prev == other_cur), (
                        f"Head-on swap between R{rid} and R{other_id} at tick {state['tick']}"
                    )
        prev_positions = cur_positions

        if state["festival_state"].get("deadlock_breakpoint_hit") and state["paused"]:
            saw_breakpoint_pause = True
            simulator.paused = False

        if any(r.get("in_bay") for r in state["robots"]):
            saw_passing_bay = True

        if any(r["state"] == "charging" for r in state["robots"]):
            saw_charging = True

        if any(v.get("holder") is not None for v in (state.get("station_status") or {}).values()):
            saw_station_lock = True

        if state["festival_state"].get("completed_stopped"):
            break

    final = simulator.get_state()
    m = final["metrics"]

    assert final["festival_state"]["completed_stopped"] is True
    assert m["tasks_completed"] == 30
    assert len(simulator.task_queue.get_all()) == 30
    assert m["collision_count"] == 0
    assert m["deadlocks_detected"] >= 1
    assert m["deadlocks_resolved"] == m["deadlocks_detected"]
    assert saw_breakpoint_pause is True
    assert saw_passing_bay is True
    assert saw_charging is True
    assert m["charging_events"] >= 1
    assert saw_station_lock is True
    assert final["festival_state"]["fallen_package_triggered"] is True
    assert m["replan_count"] >= 1
    assert final["festival_state"]["urgent_released"] is True
    assert final["festival_state"]["urgent_eval"] is not None
    assert final["festival_state"]["urgent_eval"]["completed_tick"] is not None
    assert all(r["parked"] for r in final["robots"])
    assert final["running"] is False


def test_festival_sale_reproducible_reset_and_next_event():
    _run(load_scenario_endpoint("autonomous_festival_sale"))
    st1 = _run(next_event_sim(max_ticks=60, org=None, db=None))
    assert st1["tick"] >= 1

    # Advance 40 ticks and record snapshot
    for _ in range(40):
        simulator._tick_once()
    run1_metrics = {
        k: v
        for k, v in simulator.get_state()["metrics"].items()
        if k != "avg_planning_time_ms"
    }

    # Reset must restore reproducible state
    _run(reset_sim())
    assert simulator.tick == 0
    assert simulator.metrics.tasks_completed == 0
    assert simulator.metrics.deadlocks_detected == 0

    _run(next_event_sim(max_ticks=60, org=None, db=None))
    for _ in range(40):
        simulator._tick_once()
    run2_metrics = {
        k: v
        for k, v in simulator.get_state()["metrics"].items()
        if k != "avg_planning_time_ms"
    }
    assert run1_metrics == run2_metrics


def test_inspector_catalog_and_ml_compare_astar_dijkstra():
    cat = _run(get_inspector_catalog_endpoint())["algorithms"]
    for key in (
        "astar",
        "dijkstra",
        "wait_for_graph",
        "cycle_detection",
        "passing_bay",
        "reservation_table",
        "task_allocation",
        "dynamic_replan",
        "ml_conflict",
    ):
        assert key in cat
        assert not cat[key]["source_file"].startswith("/")
        assert "SECRET" not in "\n".join(cat[key]["code"])

    cmp_res = _run(
        compare_festival_sale_algorithms(
            FestivalCompareRequest(
                planners=["astar", "dijkstra", "ai_astar", "ai_dijkstra"],
                seed=2027,
                fallen_package_enabled=True,
                compare_fallen_package=False,
                max_ticks=250,
            )
        )
    )
    by_planner = {r["planner"]: r for r in cmp_res["results"]}
    for pl in ("astar", "dijkstra", "ai_astar", "ai_dijkstra"):
        assert by_planner[pl]["completed"] is True
        assert by_planner[pl]["tasks_completed"] == 30
        assert by_planner[pl]["collision_count"] == 0
    # Dijkstra expands more nodes than A* on identical problem
    assert by_planner["dijkstra"]["total_nodes_expanded"] > by_planner["astar"]["total_nodes_expanded"]
