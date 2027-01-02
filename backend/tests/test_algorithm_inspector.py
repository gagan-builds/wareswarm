"""
test_algorithm_inspector.py - Comprehensive verification of Live Algorithm Inspector,
execution tracing determinism, search trace replay data, debugging breakpoints,
dynamic obstacle replanning traces, and REST trace export endpoints.
"""

from __future__ import annotations

import time
from app.api.routes_sim import (
    get_execution_traces,
    get_inspector_catalog_endpoint,
    load_scenario_endpoint,
    step_sim,
    resume_sim,
)
from app.core.grid import CellType
from app.core.scenarios import SCENARIOS, get_scenario_by_id
from app.core.simulator import SimConfig, Simulator, simulator


def _run(coro):
    try:
        while True:
            coro.send(None)
    except StopIteration as exc:
        return exc.value


def _make_festival_sim(*, tracing_enabled: bool, detailed_tracing: bool) -> Simulator:
    sc = get_scenario_by_id("autonomous_festival_sale")
    assert sc is not None
    sim = Simulator()
    sim.configure(
        SimConfig(
            num_robots=int(sc.get("num_robots", 10)),
            planner=sc.get("planner", "astar"),
            heuristic="manhattan",
            connectivity=4,
            coordination=sc.get("coordination", "swarm"),
            allocation=sc.get("allocation", "nearest"),
            task_rate=float(sc.get("task_rate", 0.0)),
            auto_assign_tasks=bool(sc.get("auto_assign_tasks", True)),
            seed=sc.get("seed", 42),
            speed=1.0,
            map_preset=sc.get("map_preset", "festival_sale"),
            grid_width=int(sc.get("grid_width", 30)),
            grid_height=int(sc.get("grid_height", 20)),
            battery_enabled=bool(sc.get("battery_enabled", True)),
            scenario_id=sc["id"],
            break_on_deadlock=False,
            fallen_package_enabled=bool(sc.get("fallen_package_enabled", True)),
            tracing_enabled=tracing_enabled,
            detailed_tracing=detailed_tracing,
        )
    )
    sim.reset(preserve_grid=False)
    return sim


def test_inspector_catalog_allowlist_and_completeness():
    """Verify reviewed allowlist contains all required algorithm modules and no private files."""
    catalog_resp = _run(get_inspector_catalog_endpoint())
    catalog = catalog_resp["algorithms"]

    expected_keys = {
        "astar",
        "dijkstra",
        "ai_astar",
        "ai_dijkstra",
        "task_allocation",
        "reserve_path",
        "reservation_table",
        "collision_avoidance",
        "wait_for_graph",
        "cycle_detection",
        "passing_bay",
        "deadlock_resolution",
        "dynamic_replan",
        "ml_conflict",
        "robot_movement",
        "task_completion",
    }
    assert expected_keys.issubset(set(catalog.keys()))

    allowed_prefixes = ("app/planning/", "app/swarm/", "ml/src/ml_service.py")
    for key, entry in catalog.items():
        src = entry["source_file"]
        assert src.startswith(allowed_prefixes), (
            f"Unexpected source file exposed in catalog[{key}]: {src}"
        )
        assert ".env" not in src and "secret" not in src.lower()
        assert len(entry["code"]) >= 3
        assert "complexity" in entry
        comp = entry["complexity"]
        assert comp["formula"]
        assert comp["time_complexity"]
        assert comp["space_complexity"]
        assert len(comp["data_structures"]) >= 1
        assert "default_explanation" in entry and entry["default_explanation"]


def test_tracing_does_not_alter_simulation_determinism_festival_sale():
    """
    Critical Section 16 requirement:
    Identical Festival Sale scenarios run with tracing enabled vs disabled MUST
    produce bit-identical robot positions, path costs, tasks completed, collisions,
    and deadlock counts. Tracing overhead is measured separately.
    """
    sim_traced = _make_festival_sim(tracing_enabled=True, detailed_tracing=True)
    sim_untraced = _make_festival_sim(tracing_enabled=False, detailed_tracing=False)

    max_ticks = 95
    overhead_samples = []
    t0 = time.perf_counter()
    for _ in range(max_ticks):
        _run(sim_traced.step())
        overhead_samples.append(sim_traced.last_trace_overhead_ms)
    traced_wall_ms = (time.perf_counter() - t0) * 1000.0

    t1 = time.perf_counter()
    for _ in range(max_ticks):
        _run(sim_untraced.step())
    untraced_wall_ms = (time.perf_counter() - t1) * 1000.0

    assert sim_traced.tick == max_ticks
    assert sim_untraced.tick == max_ticks

    # Compare final state and metrics strictly
    pos_t = [(r.robot_id, r.row, r.col, r.state.value, r.total_distance) for r in sim_traced.robots]
    pos_u = [(r.robot_id, r.row, r.col, r.state.value, r.total_distance) for r in sim_untraced.robots]
    assert pos_t == pos_u, f"Final robot state diverged: {pos_t} != {pos_u}"

    mt = sim_traced.get_state()["metrics"]
    mu = sim_untraced.get_state()["metrics"]
    assert mt["tasks_completed"] == mu["tasks_completed"]
    assert mt["collision_count"] == mu["collision_count"]
    assert mt["collisions_prevented"] == mu["collisions_prevented"]
    assert mt["deadlocks_detected"] == mu["deadlocks_detected"]
    assert mt["deadlocks_resolved"] == mu["deadlocks_resolved"]
    assert mt["total_move_ticks"] == mu["total_move_ticks"]
    assert mt["total_distance"] == mu["total_distance"]

    # Traced run collected traces while untraced collected none
    assert len(sim_traced.trace_history) > 10
    assert len(sim_untraced.trace_history) == 0
    avg_overhead_ms = sum(overhead_samples) / max(1, len(overhead_samples))
    assert avg_overhead_ms >= 0.0
    print(
        f"\n[Tracing Overhead] avg_planner_trace_ms={avg_overhead_ms:.4f}ms/tick, "
        f"total_95ticks_traced={traced_wall_ms:.1f}ms vs untraced={untraced_wall_ms:.1f}ms"
    )


def test_planners_produce_valid_search_traces_and_traces_by_robot():
    """Verify A*, Dijkstra, AI-A*, and AI-Dijkstra emit valid search_visual trace steps."""
    for planner in ("astar", "dijkstra", "ai_astar", "ai_dijkstra"):
        sim = Simulator()
        sim.configure(
            SimConfig(
                num_robots=4,
                planner=planner,
                coordination="swarm",
                allocation="nearest",
                auto_assign_tasks=True,
                task_rate=0.5,
                seed=17,
                map_preset="warehouse",
                grid_width=24,
                grid_height=16,
                ml_enabled=planner.startswith("ai_"),
                tracing_enabled=True,
                detailed_tracing=True,
            )
        )
        sim.reset(preserve_grid=False)
        for _ in range(15):
            _run(sim.step())

        state = sim.get_state()
        assert state["tick"] == 15
        assert state["algo_inspector"]["latest_trace"] is not None
        assert len(state["algo_inspector"]["traces_by_key"]) >= 1
        assert len(state["algo_inspector"]["traces_by_robot"]) >= 1

        found_visual = False
        for r_dict in state["robots"]:
            sv = r_dict.get("search_visual")
            if sv and len(sv.get("trace", [])) > 0:
                found_visual = True
                for step in sv["trace"]:
                    assert len(step["node"]) == 2
                    if planner in ("astar", "ai_astar"):
                        assert abs(step["f"] - (step["g"] + step["h"])) < 1e-3
                    assert step["open_size"] >= 0
                    assert step["closed_size"] >= 0
                break
        assert found_visual, f"Planner {planner} produced no search_visual trace"


def test_dynamic_obstacle_insertion_and_removal_replan_traces():
    """Verify inserting an obstacle on an active route triggers dynamic_replan & removal restores cell."""
    sim = Simulator()
    sim.configure(
        SimConfig(
            num_robots=2,
            planner="astar",
            coordination="swarm",
            auto_assign_tasks=False,
            task_rate=0.0,
            seed=42,
            map_preset="open_floor",
            grid_width=16,
            grid_height=12,
            tracing_enabled=True,
            detailed_tracing=True,
        )
    )
    sim.reset(preserve_grid=False)
    r0 = sim.robots[0]
    p_cell = sim.grid.find_cells(CellType.STORAGE)[0]
    d_cell = sim.grid.find_cells(CellType.DROPOFF)[0]
    sim.assign_robot_manual(
        robot_id=r0.robot_id,
        pickup_row=p_cell[0],
        pickup_col=p_cell[1],
        dest_row=d_cell[0],
        dest_col=d_cell[1],
    )
    for _ in range(3):
        _run(sim.step())

    assert len(r0.path) >= 3
    block_r, block_c = r0.path[min(2, len(r0.path) - 2)]
    if sim.grid.cells[block_r][block_c] == CellType.FREE:
        placed = sim.add_obstacle(block_r, block_c)
        assert placed is True
        _run(sim.step())
        st_obs = sim.get_state()
        assert st_obs["metrics"]["replan_count"] >= 1
        assert "dynamic_replan" in sim.algo_traces_by_key

        # Remove obstacle cleanly via toggle_cell back to FREE
        cleared = sim.toggle_cell(block_r, block_c, CellType.FREE)
        assert cleared is True
        assert sim.grid.cells[block_r][block_c] == CellType.FREE


def test_debugging_breakpoints_and_bounded_trace_history():
    """Verify optional breakpoints pause simulation with active_breakpoint metadata and bounded traces."""
    _run(load_scenario_endpoint("autonomous_festival_sale"))
    simulator.config.break_on_deadlock = True
    simulator.config.tracing_enabled = True
    simulator.running = True
    simulator.paused = False

    hit_deadlock = False
    for _ in range(60):
        st = _run(step_sim(org=None, db=None))
        bp = st.get("active_breakpoint")
        if st.get("paused") and bp and bp["type"] == "deadlock":
            hit_deadlock = True
            break

    assert hit_deadlock, "Expected break_on_deadlock to pause on circular wait deadlock"
    assert simulator.active_breakpoint["tick"] == simulator.tick
    assert len(simulator.trace_history) <= 250

    # Resume clears active breakpoint cleanly
    _run(resume_sim())
    assert simulator.paused is False

    # Verify break_on_task_completion pauses cleanly on task completion
    sim2 = Simulator()
    sim2.configure(
        SimConfig(
            num_robots=2,
            planner="astar",
            coordination="swarm",
            auto_assign_tasks=True,
            task_rate=0.8,
            seed=99,
            map_preset="warehouse",
            grid_width=14,
            grid_height=10,
            break_on_task_completion=True,
            tracing_enabled=True,
        )
    )
    sim2.reset(preserve_grid=False)
    hit_completion = False
    for _ in range(100):
        _run(sim2.step())
        if sim2.paused and sim2.active_breakpoint and sim2.active_breakpoint["type"] == "task_completion":
            hit_completion = True
            break
    assert hit_completion, "Expected break_on_task_completion to trigger when first task finishes"


def test_all_scenarios_step_cleanly_and_traces_endpoint():
    """Verify existing scenarios step cleanly without exceptions and /api/sim/traces returns valid payload."""
    for sc in SCENARIOS[:5] + [s for s in SCENARIOS if s["id"] == "autonomous_festival_sale"]:
        res = _run(load_scenario_endpoint(sc["id"]))
        assert res["status"] == "loaded"
        for _ in range(8):
            st = _run(step_sim(org=None, db=None))
        assert st["tick"] == 8
        assert len(st["robots"]) >= 1

    tr_resp = _run(get_execution_traces(limit=50))
    assert "tracing_enabled" in tr_resp
    assert "tracing_overhead_ms" in tr_resp
    assert "traces" in tr_resp and isinstance(tr_resp["traces"], list)
