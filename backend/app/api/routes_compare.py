"""
routes_compare.py - Headless Simulation Benchmark & Planner Comparison REST API.

Purpose:
    Provides automated, 1-click comparison endpoints for evaluating NAIVE vs. SWARM
    coordination on identical seeds and visualizing A* vs. Dijkstra search metrics.

Role in the project:
    The scientific evaluation backend supporting the Compare page (/compare).
    Runs simulations headlessly without real-time delays to produce instant viva results.

Key contents:
    - POST /api/compare/modes: Executes NAIVE and SWARM headlessly on identical seed and returns KPI diff.
    - POST /api/planner/compare: Executes A* and Dijkstra on a given grid from start to goal,
      returning paths, costs, runtimes, and cell-by-cell exploration order.

Talks to:
    - app.core.simulator.Simulator: Instantiates temporary headless simulation engines.
    - app.planning.astar & dijkstra: Compares informed search against uniform-cost search.
    - app.db.models.SimRun: Automatically saves both comparison runs into the database.
    - frontend/app/compare/page.tsx: Powers the visual Compare page tables and Recharts charts.
"""

from __future__ import annotations
import random
import time
from typing import Literal, Optional
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.db.models import SimRun
from app.core.simulator import Simulator, SimConfig
from app.planning.astar import astar
from app.planning.dijkstra import dijkstra
from app.planning.bfs import bfs
from app.planning.weighted_astar import weighted_astar
from app.planning.space_time_astar import space_time_astar
from app.planning.cbs import solve_cbs, solve_prioritized_planning
from app.planning.advanced_planners import dstar_lite, cooperative_astar, whca_star
from app.core.map_generator import get_preset
from app.db.models import Organization
from app.billing.entitlements import get_current_org, require_feature, check_and_consume_sim_run

router = APIRouter(tags=["compare"])


class CompareModesRequest(BaseModel):
    map_preset: str = Field(default="congested")
    num_robots: int = Field(default=10, ge=1, le=30)
    planner: Literal["astar", "dijkstra", "space_time_astar", "bfs", "weighted_astar", "dstar_lite", "cbs"] = "astar"
    heuristic: Literal["manhattan", "euclidean", "octile"] = "manhattan"
    connectivity: Literal[4, 8] = 4
    allocation: Literal["nearest", "fcfs", "round_robin", "hungarian", "priority", "battery_aware", "congestion_aware", "cost_optimized"] = "nearest"
    task_rate: float = Field(default=0.4, ge=0.0, le=1.0)
    seed: Optional[int] = None
    max_ticks: int = Field(default=200, ge=10, le=1000)
    cells: Optional[list[list[int]]] = None


class PlannerCompareRequest(BaseModel):
    start_row: int
    start_col: int
    goal_row: int
    goal_col: int
    heuristic: Literal["manhattan", "euclidean", "octile"] = "manhattan"
    connectivity: Literal[4, 8] = 4
    weighted_astar_weight: float = Field(default=1.5, ge=1.0, le=5.0)
    map_preset: Optional[str] = None
    cells: Optional[list[list[int]]] = None


class SinglePlanRequest(BaseModel):
    planner: Literal["astar", "dijkstra", "bfs", "weighted_astar", "space_time_astar", "dstar_lite"] = "astar"
    start_row: int
    start_col: int
    goal_row: int
    goal_col: int
    heuristic: Literal["manhattan", "euclidean", "octile"] = "manhattan"
    connectivity: Literal[4, 8] = 4
    weighted_astar_weight: float = Field(default=1.5, ge=1.0, le=5.0)
    map_preset: Optional[str] = None
    cells: Optional[list[list[int]]] = None


class BatchCompareRequest(BaseModel):
    map_preset: str = Field(default="congested")
    num_robots: int = Field(default=10, ge=1, le=30)
    planner: Literal["astar", "dijkstra", "space_time_astar", "bfs", "weighted_astar", "dstar_lite", "cbs"] = "astar"
    heuristic: Literal["manhattan", "euclidean", "octile"] = "manhattan"
    connectivity: Literal[4, 8] = 4
    allocation: Literal["nearest", "fcfs", "round_robin", "hungarian", "priority", "battery_aware", "congestion_aware", "cost_optimized"] = "nearest"
    task_rate: float = Field(default=0.4, ge=0.0, le=1.0)
    num_seeds: int = Field(default=3, ge=2, le=10)
    base_seed: int = Field(default=42, ge=0)
    max_ticks: int = Field(default=150, ge=10, le=500)
    cells: Optional[list[list[int]]] = None


class MAPFCompareRequest(BaseModel):
    map_preset: str = Field(default="congested")
    num_agents: int = Field(default=6, ge=2, le=15)
    connectivity: Literal[4, 8] = 4
    seed: int = Field(default=42)
    cells: Optional[list[list[int]]] = None


def _run_headless_sim(coordination: str, seed: int, req: CompareModesRequest, custom_grid=None) -> dict:
    sim = Simulator()
    cfg = SimConfig(
        num_robots=req.num_robots,
        planner=req.planner,
        heuristic=req.heuristic,
        connectivity=req.connectivity,
        coordination=coordination,
        allocation=req.allocation,
        task_rate=req.task_rate,
        seed=seed,
        map_preset=req.map_preset if not custom_grid else "custom",
    )
    if custom_grid:
        sim.set_custom_grid(custom_grid.clone(), robot_count=req.num_robots)
        sim.configure(cfg)
    else:
        sim.configure(cfg)
        sim.reset()

    timed_out = False
    t0 = time.perf_counter()
    for _ in range(req.max_ticks):
        sim._tick_once()
        # 15-second real-time safety cutoff per mode
        if time.perf_counter() - t0 > 15.0:
            timed_out = True
            break

    state = sim.get_state()
    return {
        "metrics": state["metrics"],
        "total_ticks": sim.tick,
        "event_log": sim.events_log[-100:],
        "timed_out": timed_out,
    }


@router.post("/api/compare/modes")
async def compare_modes(
    req: CompareModesRequest,
    db: Session = Depends(get_db),
    org: Organization = Depends(get_current_org),
    _gate = Depends(require_feature("benchmarks_compare")),
):
    """
    Run the same configuration twice headless (once NAIVE, once SWARM)
    with the exact same seed, save both to DB, and return comparison.
    Supports built-in presets, 'current_simulator', and saved custom maps ('custom_{id}').
    """
    from app.core.simulator import simulator
    from app.core.grid import Grid
    from app.db.models import CustomMap

    custom_grid = None
    if req.cells:
        custom_grid = Grid(len(req.cells), len(req.cells[0]))
        custom_grid.from_list(req.cells)
    elif req.map_preset == "current_simulator":
        if simulator.grid:
            custom_grid = simulator.grid.clone()
    elif str(req.map_preset).startswith("custom_"):
        custom_id = int(str(req.map_preset).replace("custom_", ""))
        custom_map = db.query(CustomMap).filter(CustomMap.id == custom_id).first()
        if custom_map and custom_map.cells:
            custom_grid = Grid(custom_map.height, custom_map.width)
            custom_grid.from_list(custom_map.cells)

    seed = req.seed if req.seed is not None else random.randint(1, 999999)

    naive_res = _run_headless_sim("naive", seed, req, custom_grid=custom_grid)
    swarm_res = _run_headless_sim("swarm", seed, req, custom_grid=custom_grid)

    # Save NAIVE run
    naive_run = SimRun(
        map_preset=req.map_preset,
        coordination="naive",
        planner=req.planner,
        heuristic=req.heuristic,
        connectivity=req.connectivity,
        num_robots=req.num_robots,
        seed=seed,
        total_ticks=naive_res["total_ticks"],
        speed=1.0,
        task_rate=req.task_rate,
        metrics=naive_res["metrics"],
        event_log=naive_res["event_log"],
        notes=f"Headless Compare (NAIVE, seed={seed})",
    )
    naive_run.org_id = org.id
    check_and_consume_sim_run(org, db)
    db.add(naive_run)

    # Save SWARM run
    swarm_run = SimRun(
        map_preset=req.map_preset,
        coordination="swarm",
        planner=req.planner,
        heuristic=req.heuristic,
        connectivity=req.connectivity,
        num_robots=req.num_robots,
        seed=seed,
        total_ticks=swarm_res["total_ticks"],
        speed=1.0,
        task_rate=req.task_rate,
        metrics=swarm_res["metrics"],
        event_log=swarm_res["event_log"],
        notes=f"Headless Compare (SWARM, seed={seed})",
    )
    swarm_run.org_id = org.id
    db.add(swarm_run)
    db.commit()
    db.refresh(naive_run)
    db.refresh(swarm_run)

    return {
        "seed": seed,
        "map_preset": req.map_preset,
        "num_robots": req.num_robots,
        "max_ticks": req.max_ticks,
        "naive": {
            "run_id": naive_run.id,
            "metrics": naive_res["metrics"],
            "total_ticks": naive_res["total_ticks"],
            "timed_out": naive_res["timed_out"],
        },
        "swarm": {
            "run_id": swarm_run.id,
            "metrics": swarm_res["metrics"],
            "total_ticks": swarm_res["total_ticks"],
            "timed_out": swarm_res["timed_out"],
        },
    }


@router.post("/api/planner/compare")
@router.post("/api/map/compare-planners")
async def compare_planners_endpoint(req: PlannerCompareRequest, db: Session = Depends(get_db)):
    """
    Run both A* and Dijkstra on the requested grid map and return both PlanResults,
    including paths, costs, expanded nodes, and explored cells in order.
    Supports built-in presets, 'current_simulator', and saved custom maps ('custom_{id}').
    """
    from app.core.simulator import simulator
    from app.core.grid import Grid
    from app.db.models import CustomMap

    if req.cells:
        grid = Grid(len(req.cells), len(req.cells[0]))
        grid.from_list(req.cells)
    elif req.map_preset == "current_simulator":
        grid = simulator.grid.clone() if simulator.grid else get_preset("warehouse")
    elif req.map_preset and str(req.map_preset).startswith("custom_"):
        custom_id = int(str(req.map_preset).replace("custom_", ""))
        custom_map = db.query(CustomMap).filter(CustomMap.id == custom_id).first()
        if not custom_map:
            raise HTTPException(404, f"Custom map ID {custom_id} not found")
        grid = Grid(custom_map.height, custom_map.width)
        grid.from_list(custom_map.cells)
    elif req.map_preset:
        try:
            grid = get_preset(req.map_preset)
        except KeyError:
            raise HTTPException(400, f"Unknown map preset '{req.map_preset}'")
    else:
        grid = simulator.grid.clone() if simulator.grid else get_preset("warehouse")

    start = (req.start_row, req.start_col)
    goal = (req.goal_row, req.goal_col)

    # Auto-adjust if start or goal is out of bounds or on obstacle (e.g. switching between maps)
    if not grid.in_bounds(start[0], start[1]) or not grid.is_traversable(start[0], start[1]):
        free = [(r, c) for r in range(grid.height) for c in range(grid.width) if grid.is_traversable(r, c)]
        if free:
            start = free[0]
            req.start_row, req.start_col = start

    if not grid.in_bounds(goal[0], goal[1]) or not grid.is_traversable(goal[0], goal[1]) or goal == start:
        free_rev = [(r, c) for r in reversed(range(grid.height)) for c in reversed(range(grid.width)) if grid.is_traversable(r, c) and (r, c) != start]
        if free_rev:
            goal = free_rev[0]
            req.goal_row, req.goal_col = goal

    if not grid.in_bounds(start[0], start[1]) or not grid.in_bounds(goal[0], goal[1]):
        raise HTTPException(400, "Start or goal coordinates are out of grid bounds")
    if not grid.is_traversable(start[0], start[1]):
        raise HTTPException(400, f"Start cell ({start[0]}, {start[1]}) is on an obstacle")
    if not grid.is_traversable(goal[0], goal[1]):
        raise HTTPException(400, f"Goal cell ({goal[0]}, {goal[1]}) is on an obstacle")

    a_result = astar(grid, start, goal, heuristic=req.heuristic, connectivity=req.connectivity)
    d_result = dijkstra(grid, start, goal, connectivity=req.connectivity)
    b_result = bfs(grid, start, goal, connectivity=req.connectivity)
    w_result = weighted_astar(
        grid,
        start,
        goal,
        heuristic=req.heuristic,
        connectivity=req.connectivity,
        weight=req.weighted_astar_weight,
    )
    dl_result = dstar_lite(grid, start, goal, connectivity=req.connectivity)
    st_result = space_time_astar(grid, start, goal, connectivity=req.connectivity, max_time=max(grid.width * grid.height, 60))

    def fmt(r, name):
        return {
            "planner": name,
            "success": r.success,
            "cost": round(r.cost, 3) if r.cost != float("inf") else -1,
            "expanded_nodes": r.expanded_nodes,
            "explored_cells": [[row, col] for row, col in r.explored_cells],
            "memory_kb": round((r.expanded_nodes * 128 + len(r.explored_cells) * 48) / 1024.0, 2),
            "runtime_ms": round(r.runtime_ms, 3),
            "path": [[row, col] for row, col in r.path],
            "path_length": len(r.path),
        }

    return {
        "astar": fmt(a_result, "astar"),
        "dijkstra": fmt(d_result, "dijkstra"),
        "bfs": fmt(b_result, "bfs"),
        "weighted_astar": fmt(w_result, "weighted_astar"),
        "dstar_lite": fmt(dl_result, "dstar_lite"),
        "space_time_astar": fmt(st_result, "space_time_astar"),
        "start": [req.start_row, req.start_col],
        "goal": [req.goal_row, req.goal_col],
        "grid": {
            "width": grid.width,
            "height": grid.height,
            "cells": grid.to_list(),
        },
    }


@router.post("/api/planner/calculate")
async def calculate_single_plan(req: SinglePlanRequest, db: Session = Depends(get_db)):
    """Calculate a path + visited search cells using the explicitly chosen pathfinding algorithm."""
    from app.core.simulator import simulator
    from app.core.grid import Grid
    from app.db.models import CustomMap

    if req.cells:
        grid = Grid(len(req.cells), len(req.cells[0]))
        grid.from_list(req.cells)
    elif req.map_preset == "current_simulator" or not req.map_preset:
        grid = simulator.grid.clone() if simulator.grid else get_preset("warehouse")
    elif str(req.map_preset).startswith("custom_"):
        cid = int(str(req.map_preset).replace("custom_", ""))
        cm = db.query(CustomMap).filter(CustomMap.id == cid).first()
        if not cm:
            raise HTTPException(404, f"Custom map ID {cid} not found")
        grid = Grid(cm.height, cm.width)
        grid.from_list(cm.cells)
    else:
        grid = get_preset(req.map_preset)

    start = (req.start_row, req.start_col)
    goal = (req.goal_row, req.goal_col)
    if not grid.in_bounds(start[0], start[1]) or not grid.in_bounds(goal[0], goal[1]):
        raise HTTPException(400, "Start or goal out of bounds")

    if req.planner == "dijkstra":
        res = dijkstra(grid, start, goal, connectivity=req.connectivity)
    elif req.planner == "bfs":
        res = bfs(grid, start, goal, connectivity=req.connectivity)
    elif req.planner == "weighted_astar":
        res = weighted_astar(grid, start, goal, heuristic=req.heuristic, connectivity=req.connectivity, weight=req.weighted_astar_weight)
    elif req.planner == "dstar_lite":
        res = dstar_lite(grid, start, goal, connectivity=req.connectivity)
    elif req.planner == "space_time_astar":
        vr = simulator.coordinator.reservation.get_vertex_reservations() if simulator.coordinator else set()
        er = simulator.coordinator.reservation.get_edge_reservations() if simulator.coordinator else set()
        res = space_time_astar(grid, start, goal, vertex_reservations=vr, edge_reservations=er, start_time=simulator.tick, connectivity=req.connectivity)
    else:
        res = astar(grid, start, goal, heuristic=req.heuristic, connectivity=req.connectivity)

    return {
        "planner": req.planner,
        "success": res.success,
        "cost": round(res.cost, 3) if res.cost != float("inf") else -1,
        "expanded_nodes": res.expanded_nodes,
        "explored_cells": [[r, c] for r, c in res.explored_cells],
        "runtime_ms": round(res.runtime_ms, 3),
        "path": [[r, c] for r, c in res.path],
        "path_length": len(res.path),
        "start": [start[0], start[1]],
        "goal": [goal[0], goal[1]],
    }


@router.post("/api/compare/batch")
async def compare_batch_seeds(
    req: BatchCompareRequest,
    db: Session = Depends(get_db),
):
    """
    Execute multi-seed headless benchmarks for NAIVE vs SWARM coordination and
    aggregate collision, deadlock, waiting time, throughput, and planning metrics.
    """
    from app.core.simulator import simulator
    from app.core.grid import Grid
    from app.db.models import CustomMap

    custom_grid = None
    if req.cells:
        custom_grid = Grid(len(req.cells), len(req.cells[0]))
        custom_grid.from_list(req.cells)
    elif req.map_preset == "current_simulator" and simulator.grid:
        custom_grid = simulator.grid.clone()
    elif str(req.map_preset).startswith("custom_"):
        cid = int(str(req.map_preset).replace("custom_", ""))
        cm = db.query(CustomMap).filter(CustomMap.id == cid).first()
        if cm and cm.cells:
            custom_grid = Grid(cm.height, cm.width)
            custom_grid.from_list(cm.cells)

    seeds = [req.base_seed + i for i in range(req.num_seeds)]
    single_req = CompareModesRequest(
        map_preset=req.map_preset,
        num_robots=req.num_robots,
        planner="dijkstra" if req.planner == "dijkstra" else "astar",
        heuristic=req.heuristic,
        connectivity=req.connectivity,
        allocation=req.allocation,
        task_rate=req.task_rate,
        max_ticks=req.max_ticks,
        cells=req.cells,
    )

    runs_out = []
    for s in seeds:
        n_res = _run_headless_sim("naive", s, single_req, custom_grid=custom_grid)
        sw_res = _run_headless_sim("swarm", s, single_req, custom_grid=custom_grid)
        runs_out.append({
            "seed": s,
            "naive": n_res["metrics"],
            "swarm": sw_res["metrics"],
        })

    def _agg(mode: str) -> dict:
        import math
        import statistics
        items = [r[mode] for r in runs_out]
        n = len(items)

        def stats(k: str) -> dict:
            vals = [float(x.get(k, 0) or 0) for x in items]
            mean_v = round(sum(vals) / n, 2)
            med_v = round(float(statistics.median(vals)), 2)
            std_v = round(float(statistics.pstdev(vals)), 2) if n > 1 else 0.0
            ci95_v = round(1.96 * std_v / math.sqrt(n), 2) if n > 1 else 0.0
            return {
                "mean": mean_v,
                "median": med_v,
                "std": std_v,
                "min": round(min(vals), 2),
                "max": round(max(vals), 2),
                "ci95": ci95_v,
            }

        avg = lambda k: round(sum(float(x.get(k, 0) or 0) for x in items) / n, 2)
        return {
            "avg_collisions": avg("collision_count"),
            "avg_collisions_prevented": avg("collisions_prevented"),
            "avg_deadlocks": avg("deadlocks_detected"),
            "avg_deadlocks_resolved": avg("deadlocks_resolved"),
            "avg_tasks_completed": avg("tasks_completed"),
            "avg_throughput": avg("throughput"),
            "avg_wait_ticks": avg("total_wait_ticks"),
            "avg_distance": avg("total_distance"),
            "avg_planning_time_ms": avg("avg_planning_time_ms"),
            "avg_replan_count": avg("replan_count"),
            "distributions": {
                "collisions": stats("collision_count"),
                "throughput": stats("throughput"),
                "tasks_completed": stats("tasks_completed"),
                "wait_ticks": stats("total_wait_ticks"),
            },
        }

    return {
        "map_preset": req.map_preset,
        "num_robots": req.num_robots,
        "max_ticks": req.max_ticks,
        "seeds": seeds,
        "per_seed": runs_out,
        "summary": {
            "naive": _agg("naive"),
            "swarm": _agg("swarm"),
        },
    }


@router.post("/api/compare/mapf")
async def compare_mapf_solvers(
    req: MAPFCompareRequest,
    db: Session = Depends(get_db),
):
    """
    Compare multi-agent pathfinding solvers (Conflict-Based Search vs Prioritized Space-Time A*)
    on sampled conflict-prone start/goal pairs.
    """
    from app.core.simulator import simulator
    from app.core.grid import Grid
    from app.db.models import CustomMap

    if req.cells:
        grid = Grid(len(req.cells), len(req.cells[0]))
        grid.from_list(req.cells)
    elif req.map_preset == "current_simulator" and simulator.grid:
        grid = simulator.grid.clone()
    elif str(req.map_preset).startswith("custom_"):
        cid = int(str(req.map_preset).replace("custom_", ""))
        cm = db.query(CustomMap).filter(CustomMap.id == cid).first()
        if not cm:
            raise HTTPException(404, f"Custom map ID {cid} not found")
        grid = Grid(cm.height, cm.width)
        grid.from_list(cm.cells)
    else:
        try:
            grid = get_preset(req.map_preset)
        except KeyError:
            raise HTTPException(400, f"Unknown map preset '{req.map_preset}'")

    free_cells = [
        (r, c)
        for r in range(grid.height)
        for c in range(grid.width)
        if grid.is_traversable(r, c)
    ]
    if len(free_cells) < req.num_agents * 2:
        raise HTTPException(400, "Not enough traversable cells for requested agent count")

    rng = random.Random(req.seed)
    sampled = rng.sample(free_cells, req.num_agents * 2)
    starts = sampled[: req.num_agents]
    goals = sampled[req.num_agents :]

    cbs_res = solve_cbs(grid, starts, goals, connectivity=req.connectivity)
    prio_res = solve_prioritized_planning(grid, starts, goals, connectivity=req.connectivity)
    coop_res = cooperative_astar(grid, starts, goals, connectivity=req.connectivity)
    whca_res = whca_star(grid, starts, goals, connectivity=req.connectivity)

    def _fmt(res):
        return {
            "planner": res.planner,
            "success": res.success,
            "sum_of_costs": res.sum_of_costs,
            "makespan": res.makespan,
            "conflicts_resolved": res.conflicts_resolved,
            "expanded_nodes": res.expanded_nodes,
            "ct_nodes_expanded": res.ct_nodes_expanded,
            "runtime_ms": res.runtime_ms,
        }

    return {
        "map_preset": req.map_preset,
        "num_agents": req.num_agents,
        "seed": req.seed,
        "cbs": _fmt(cbs_res),
        "prioritized_sta": _fmt(prio_res),
        "cooperative_astar": _fmt(coop_res),
        "whca_star": _fmt(whca_res),
    }


class ScalingBenchmarkRequest(BaseModel):
    planners: list[Literal["astar", "dijkstra", "space_time_astar", "bfs", "weighted_astar", "dstar_lite", "cbs"]] = ["astar", "dijkstra", "space_time_astar"]
    robot_counts: list[int] = [1, 5, 10, 20, 30]
    seeds: list[int] = [42, 101]
    map_preset: str = "congested"
    max_ticks: int = Field(default=100, ge=20, le=300)
    timeout_ms: float = Field(default=800.0, ge=1.0, le=10000.0)
    cells: Optional[list[list[int]]] = None


@router.post("/api/compare/scaling")
async def run_scaling_benchmark(req: ScalingBenchmarkRequest):
    """
    Benchmark multiple planners across 1..30 robots over multiple seeds using identical
    grids and pre-generated deterministic task sets; slow runs exceeding timeout_ms
    are marked timed out and counted as failures in success_rate_pct.
    """
    from app.core.grid import Grid, CellType

    if req.cells:
        base_grid = Grid(len(req.cells), len(req.cells[0]))
        base_grid.from_list(req.cells)
    else:
        try:
            base_grid = get_preset(req.map_preset)
        except KeyError:
            raise HTTPException(400, f"Unknown map preset '{req.map_preset}'")

    storage = base_grid.find_cells(CellType.STORAGE)
    dropoffs = base_grid.find_cells(CellType.DROPOFF)
    if not storage or not dropoffs:
        raise HTTPException(400, "Map needs Pickup (P) and Dropoff (D) cells for scaling benchmark")

    # Pre-generate identical task stream per seed so every planner sees identical tasks
    seed_tasks: dict[int, list[tuple[int, int, int, int]]] = {}
    max_n = max(req.robot_counts) if req.robot_counts else 30
    for s in req.seeds:
        rng = random.Random(s)
        seed_tasks[s] = [
            (*rng.choice(storage), *rng.choice(dropoffs))
            for _ in range(max_n * 2)
        ]

    rows: list[dict] = []
    for planner in req.planners:
        for n_rob in req.robot_counts:
            n_rob = max(1, min(30, int(n_rob)))
            throughputs: list[float] = []
            plan_times: list[float] = []
            completed_list: list[int] = []
            successes = 0
            timeouts = 0

            for s in req.seeds:
                sim = Simulator()
                cfg = SimConfig(
                    num_robots=n_rob,
                    planner=planner,
                    heuristic="manhattan",
                    connectivity=4,
                    coordination="swarm",
                    allocation="nearest",
                    task_rate=0.0,
                    auto_assign_tasks=True,
                    seed=s,
                    map_preset=req.map_preset,
                    battery_enabled=False,
                )
                sim.set_custom_grid(base_grid.clone(), robot_count=n_rob)
                sim.configure(cfg)
                sim.reset(preserve_grid=True)
                for pr, pc, dr, dc in seed_tasks[s]:
                    sim.task_queue.create_task(pr, pc, dr, dc, created_tick=0)

                timed_out = False
                t0 = time.perf_counter()
                budget_sec = req.timeout_ms / 1000.0
                for _ in range(req.max_ticks):
                    sim._tick_once()
                    if (time.perf_counter() - t0) > budget_sec:
                        timed_out = True
                        break

                elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
                snap = sim.get_state()["metrics"]
                if timed_out:
                    timeouts += 1
                    throughputs.append(0.0)
                    plan_times.append(req.timeout_ms)
                    completed_list.append(0)
                else:
                    successes += 1
                    throughputs.append(snap["throughput"])
                    plan_times.append(snap["avg_planning_time_ms"] or round(elapsed_ms / max(1, sim.tick), 3))
                    completed_list.append(snap["tasks_completed"])

            total_runs = len(req.seeds)
            rows.append({
                "planner": planner,
                "num_robots": n_rob,
                "runs": total_runs,
                "successes": successes,
                "timeouts": timeouts,
                "success_rate_pct": round((successes / total_runs) * 100.0, 1) if total_runs else 0.0,
                "avg_throughput": round(sum(throughputs) / total_runs, 2) if total_runs else 0.0,
                "avg_planning_time_ms": round(sum(plan_times) / total_runs, 3) if total_runs else 0.0,
                "avg_tasks_completed": round(sum(completed_list) / total_runs, 2) if total_runs else 0.0,
            })

    return {
        "map_preset": req.map_preset,
        "planners": req.planners,
        "robot_counts": req.robot_counts,
        "seeds": req.seeds,
        "timeout_ms": req.timeout_ms,
        "rows": rows,
    }


class FestivalCompareRequest(BaseModel):
    planners: list[Literal["astar", "dijkstra", "ai_astar", "ai_dijkstra", "space_time_astar"]] = [
        "astar",
        "dijkstra",
        "ai_astar",
        "ai_dijkstra",
    ]
    seed: int = Field(default=2027, ge=0)
    fallen_package_enabled: bool = True
    compare_fallen_package: bool = False
    max_ticks: int = Field(default=250, ge=50, le=500)


@router.post("/api/compare/festival-sale")
async def compare_festival_sale_algorithms(req: FestivalCompareRequest):
    """
    Run the deterministic Autonomous Festival Sale Warehouse scenario across multiple
    algorithms with identical initial positions, 30 orders, and fault rules.
    Optionally compares with and without the fallen package obstacle.
    """
    variants = [True, False] if req.compare_fallen_package else [req.fallen_package_enabled]
    results: list[dict] = []

    for fallen_flag in variants:
        for planner in req.planners:
            sim = Simulator()
            cfg = SimConfig(
                num_robots=10,
                planner=planner,
                heuristic="manhattan",
                connectivity=4,
                coordination="swarm",
                allocation="cost_optimized",
                auto_assign_tasks=True,
                task_rate=0.0,
                seed=req.seed,
                map_preset="festival_sale",
                grid_width=30,
                grid_height=20,
                battery_enabled=True,
                battery_capacity_wh=100.0,
                low_battery_threshold=22.0,
                charging_speed_pct=12.0,
                ml_enabled=planner in ("ai_astar", "ai_dijkstra"),
                scenario_id="autonomous_festival_sale",
                break_on_deadlock=False,
                fallen_package_enabled=fallen_flag,
            )
            sim.configure(cfg)
            sim.reset()
            t0 = time.perf_counter()
            for _ in range(req.max_ticks):
                sim._tick_once()
                if sim.festival_state.get("completed_stopped"):
                    break
                if time.perf_counter() - t0 > 45.0:
                    break
            snap = sim.get_state()
            m = snap["metrics"]
            results.append({
                "planner": planner,
                "fallen_package_enabled": fallen_flag,
                "seed": req.seed,
                "total_ticks": snap["tick"],
                "completed": bool(snap["festival_state"].get("completed_stopped")),
                "tasks_completed": m["tasks_completed"],
                "total_distance": m["total_distance"],
                "total_wait_ticks": m["total_wait_ticks"],
                "total_nodes_expanded": m["total_nodes_expanded"],
                "total_planning_time_ms": sim.metrics.total_planning_time_ms(),
                "avg_planning_time_ms": m["avg_planning_time_ms"],
                "replan_count": m["replan_count"],
                "deadlocks_detected": m["deadlocks_detected"],
                "deadlocks_resolved": m["deadlocks_resolved"],
                "avg_deadlock_recovery_ticks": m["avg_deadlock_recovery_ticks"],
                "collision_count": m["collision_count"],
                "collisions_prevented": m["collisions_prevented"],
                "total_energy_wh": m["total_energy_wh"],
                "charging_events": m["charging_events"],
                "deadline_violations": m["deadline_violations"],
                "throughput": m["throughput"],
                "ml_warnings_count": snap.get("ml_warnings_count", 0),
                "urgent_eval": snap["festival_state"].get("urgent_eval"),
            })

    return {
        "scenario_id": "autonomous_festival_sale",
        "seed": req.seed,
        "max_ticks": req.max_ticks,
        "results": results,
    }
