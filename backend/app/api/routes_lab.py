"""
routes_lab.py - Fleet Size Optimizer, Layout Optimizer, Stress Testing Lab,
Operational Cost Estimator, and Context-Aware AI Warehouse Assistant.
"""

from __future__ import annotations
import os
import random
from collections import deque
from typing import Literal, Optional
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.grid import Grid, CellType
from app.core.map_generator import get_preset
from app.core.robot import RobotState
from app.core.task import TaskStatus
from app.core.simulator import Simulator, SimConfig, simulator
from app.db.session import get_db
from app.db.models import SimRun

router = APIRouter(prefix="/api/lab", tags=["research-lab"])


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _is_layout_valid(grid: Grid) -> bool:
    starts = grid.find_cells(CellType.CHARGING)
    pickups = grid.find_cells(CellType.STORAGE)
    dropoffs = grid.find_cells(CellType.DROPOFF)
    if not starts or not pickups or not dropoffs:
        return False

    visited = set(starts)
    q = deque(starts)
    while q:
        r, c = q.popleft()
        for nr, nc in grid.neighbours(r, c, 4):
            if (nr, nc) not in visited:
                visited.add((nr, nc))
                q.append((nr, nc))

    return all(p in visited for p in pickups) and all(d in visited for d in dropoffs)


def _run_eval_sim(
    grid: Grid | None,
    map_preset: str,
    num_robots: int,
    planner: str = "astar",
    allocation: str = "nearest",
    battery_capacity_wh: float = 100.0,
    num_orders: int = 20,
    duration_ticks: int = 120,
    seed: int = 42,
) -> dict:
    sim = Simulator()
    cfg = SimConfig(
        num_robots=num_robots,
        planner="dijkstra" if planner == "dijkstra" else "astar",
        coordination="swarm",
        allocation=allocation,
        task_rate=0.0,
        auto_assign_tasks=True,
        seed=seed,
        map_preset=map_preset if grid is None else "custom",
        grid_width=grid.width if grid else 30,
        grid_height=grid.height if grid else 20,
        battery_enabled=True,
        battery_capacity_wh=battery_capacity_wh,
    )
    if grid is not None:
        sim.set_custom_grid(grid.clone(), robot_count=num_robots)
        sim.configure(cfg)
    else:
        sim.configure(cfg)
        sim.reset()

    storage = sim.grid.find_cells(CellType.STORAGE)
    dropoffs = sim.grid.find_cells(CellType.DROPOFF)
    rng = random.Random(seed)
    if storage and dropoffs:
        for _ in range(num_orders):
            pr, pc = rng.choice(storage)
            dr, dc = rng.choice(dropoffs)
            sim.task_queue.create_task(pr, pc, dr, dc, 0)

    first_all_done_tick = duration_ticks
    for t in range(1, duration_ticks + 1):
        sim._tick_once()
        if sim.metrics.tasks_completed >= num_orders and first_all_done_tick == duration_ticks:
            first_all_done_tick = t

    snap = sim.get_state()["metrics"]
    return {
        "metrics": snap,
        "completion_ticks": first_all_done_tick,
    }


# ---------------------------------------------------------------------------
# 1. Fleet Size Optimizer
# ---------------------------------------------------------------------------

class FleetOptimizerRequest(BaseModel):
    map_preset: str = "warehouse"
    grid_width: int = Field(default=30, ge=10, le=60)
    grid_height: int = Field(default=20, ge=10, le=40)
    num_orders: int = Field(default=24, ge=5, le=100)
    min_robots: int = Field(default=2, ge=1, le=28)
    max_robots: int = Field(default=16, ge=2, le=30)
    planner: Literal["astar", "dijkstra", "space_time_astar"] = "astar"
    allocation: str = "nearest"
    battery_capacity_wh: float = Field(default=100.0, ge=20.0, le=500.0)
    charging_stations: int = Field(default=4, ge=1, le=30)
    duration_ticks: int = Field(default=120, ge=30, le=300)
    objective: Literal["throughput", "completion_time", "congestion", "energy", "cost", "balanced"] = "balanced"
    seed: int = 42


@router.post("/fleet-optimizer")
async def run_fleet_optimizer(req: FleetOptimizerRequest):
    lo = min(req.min_robots, req.max_robots)
    hi = max(req.min_robots, req.max_robots)
    span = hi - lo + 1
    step = max(1, span // 8)
    candidates = list(range(lo, hi + 1, step))
    if hi not in candidates:
        candidates.append(hi)

    base_grid = get_preset(req.map_preset, req.grid_width, req.grid_height)
    # Ensure requested charging station count exists on grid
    existing_c = base_grid.find_cells(CellType.CHARGING)
    if len(existing_c) < req.charging_stations:
        free = [(r, c) for r in range(base_grid.height) for c in range(base_grid.width) if base_grid.cell_type(r, c) == CellType.FREE]
        for pos in free[: req.charging_stations - len(existing_c)]:
            base_grid.set_cell(pos[0], pos[1], CellType.CHARGING)

    rows = []
    for n in candidates:
        res = _run_eval_sim(
            grid=base_grid,
            map_preset=req.map_preset,
            num_robots=n,
            planner=req.planner,
            allocation=req.allocation,
            battery_capacity_wh=req.battery_capacity_wh,
            num_orders=req.num_orders,
            duration_ticks=req.duration_ticks,
            seed=req.seed,
        )
        m = res["metrics"]
        est_cost = round(n * 18.0 + m["total_energy_wh"] * 0.00025, 2)
        rows.append({
            "robots": n,
            "tasks_completed": m["tasks_completed"],
            "throughput": m["throughput"],
            "completion_ticks": res["completion_ticks"],
            "congestion_wait_ticks": m["total_wait_ticks"],
            "energy_wh": m["total_energy_wh"],
            "utilization_pct": m["utilisation_moving"],
            "est_daily_cost_usd": est_cost,
        })

    def score_row(r: dict) -> float:
        if req.objective == "throughput":
            return r["throughput"] * 10.0 - r["congestion_wait_ticks"] * 0.05
        if req.objective == "completion_time":
            return -r["completion_ticks"] * 10.0 + r["tasks_completed"] * 2.0
        if req.objective == "congestion":
            return -r["congestion_wait_ticks"] + r["tasks_completed"] * 1.5
        if req.objective == "energy":
            return -r["energy_wh"] + r["tasks_completed"] * 5.0
        if req.objective == "cost":
            return -r["est_daily_cost_usd"] + r["tasks_completed"] * 3.0
        # balanced multi-objective
        return (
            r["throughput"] * 3.0
            - r["completion_ticks"] * 0.25
            - r["congestion_wait_ticks"] * 0.08
            - r["energy_wh"] * 0.04
            + r["utilization_pct"] * 0.15
        )

    best = max(rows, key=score_row)
    explanation = (
        f"Across {len(rows)} simulated fleet sizes ({lo}–{hi} AGVs) on '{req.map_preset}', "
        f"{best['robots']} robots achieved the best '{req.objective}' score: "
        f"{best['tasks_completed']} tasks completed, {best['throughput']} tasks/100t throughput, "
        f"{best['completion_ticks']} ticks completion horizon, {best['congestion_wait_ticks']} wait ticks, "
        f"and {best['energy_wh']} Wh energy consumed."
    )

    return {
        "objective": req.objective,
        "recommended_robots": best["robots"],
        "explanation": explanation,
        "results": rows,
    }


# ---------------------------------------------------------------------------
# 2. Warehouse Layout Optimizer (Evolutionary / GA Search)
# ---------------------------------------------------------------------------

class LayoutOptimizerRequest(BaseModel):
    map_preset: str = "warehouse"
    num_robots: int = Field(default=6, ge=2, le=20)
    generations: int = Field(default=6, ge=2, le=12)
    seed: int = 42
    use_current_simulator: bool = False


@router.post("/layout-optimizer")
async def optimize_warehouse_layout(req: LayoutOptimizerRequest):
    if req.use_current_simulator and simulator.grid:
        orig_grid = simulator.grid.clone()
    else:
        orig_grid = get_preset(req.map_preset)

    if not _is_layout_valid(orig_grid):
        raise HTTPException(400, "Source layout is missing reachable C, P, or D stations.")

    baseline = _run_eval_sim(
        grid=orig_grid,
        map_preset=req.map_preset,
        num_robots=req.num_robots,
        num_orders=18,
        duration_ticks=90,
        seed=req.seed,
    )["metrics"]

    def fitness(m: dict) -> float:
        return (
            m["tasks_completed"] * 12.0
            + m["throughput"] * 4.0
            - m["total_distance"] * 0.06
            - m["total_wait_ticks"] * 0.15
            - m["total_energy_wh"] * 0.05
        )

    best_grid = orig_grid.clone()
    best_metrics = baseline
    best_score = fitness(baseline)

    rng = random.Random(req.seed)
    population = [orig_grid.clone()]

    for _ in range(req.generations):
        next_pop = [best_grid.clone()]
        for _child in range(3):
            cand = best_grid.clone()
            free_cells = [(r, c) for r in range(cand.height) for c in range(cand.width) if cand.cell_type(r, c) == CellType.FREE]
            pickups = cand.find_cells(CellType.STORAGE)
            dropoffs = cand.find_cells(CellType.DROPOFF)
            chargers = cand.find_cells(CellType.CHARGING)

            # Mutate by relocating a dropoff or charger closer to centroid of pickups
            if free_cells and pickups and dropoffs and rng.random() < 0.7:
                avg_pr = sum(p[0] for p in pickups) / len(pickups)
                avg_pc = sum(p[1] for p in pickups) / len(pickups)
                old_d = rng.choice(dropoffs)
                near_free = sorted(free_cells, key=lambda x: abs(x[0] - avg_pr) + abs(x[1] - avg_pc))[:12]
                new_d = rng.choice(near_free)
                cand.set_cell(old_d[0], old_d[1], CellType.FREE)
                cand.set_cell(new_d[0], new_d[1], CellType.DROPOFF)
            elif free_cells and chargers:
                old_c = rng.choice(chargers)
                new_c = rng.choice(free_cells)
                cand.set_cell(old_c[0], old_c[1], CellType.FREE)
                cand.set_cell(new_c[0], new_c[1], CellType.CHARGING)

            if not _is_layout_valid(cand):
                continue

            m = _run_eval_sim(
                grid=cand,
                map_preset="custom",
                num_robots=req.num_robots,
                num_orders=18,
                duration_ticks=90,
                seed=req.seed,
            )["metrics"]
            sc = fitness(m)
            next_pop.append(cand)
            if sc > best_score:
                best_score = sc
                best_grid = cand.clone()
                best_metrics = m
        population = next_pop

    return {
        "original": {
            "width": orig_grid.width,
            "height": orig_grid.height,
            "cells": orig_grid.to_list(),
            "metrics": baseline,
        },
        "optimized": {
            "width": best_grid.width,
            "height": best_grid.height,
            "cells": best_grid.to_list(),
            "metrics": best_metrics,
        },
        "validated": _is_layout_valid(best_grid),
        "improvements": {
            "throughput_delta": round(best_metrics["throughput"] - baseline["throughput"], 2),
            "distance_delta": round(best_metrics["total_distance"] - baseline["total_distance"], 2),
            "wait_delta": best_metrics["total_wait_ticks"] - baseline["total_wait_ticks"],
            "energy_delta_wh": round(best_metrics["total_energy_wh"] - baseline["total_energy_wh"], 2),
        },
    }


# ---------------------------------------------------------------------------
# 3. Stress Testing & Failure Simulation Lab
# ---------------------------------------------------------------------------

class StressInjectRequest(BaseModel):
    disruption_type: Literal[
        "robot_breakdown",
        "restore_robot",
        "temp_blockade",
        "permanent_obstacle",
        "charger_failure",
        "order_surge",
        "battery_depletion",
        "dropoff_unavailable",
        "comms_interruption",
    ]
    robot_id: Optional[int] = None
    row: Optional[int] = None
    col: Optional[int] = None
    duration_ticks: int = Field(default=25, ge=5, le=200)
    surge_count: int = Field(default=10, ge=2, le=40)


@router.post("/stress/inject")
async def inject_stress_disruption(req: StressInjectRequest):
    sim = simulator
    dtype = req.disruption_type
    detail = ""

    if dtype == "robot_breakdown":
        target = next((r for r in sim.robots if r.robot_id == req.robot_id), None) or next((r for r in sim.robots if not r.failed), None)
        if not target:
            raise HTTPException(400, "No healthy robot available to fail.")
        target.failed = True
        target.state = RobotState.BLOCKED
        target.path = []
        if sim.coordinator:
            sim.coordinator._release_task_for_reassignment(target)
        detail = f"Robot {target.name} marked FAILED; pending task reassigned."

    elif dtype == "restore_robot":
        target = next((r for r in sim.robots if r.robot_id == req.robot_id), None) or next((r for r in sim.robots if r.failed or r.battery_depleted), None)
        if not target:
            raise HTTPException(400, "No failed robot found.")
        target.failed = False
        target.battery_depleted = False
        target.battery_pct = max(50.0, target.battery_pct)
        target.state = RobotState.IDLE
        detail = f"Robot {target.name} restored to IDLE."

    elif dtype in ("temp_blockade", "permanent_obstacle"):
        free = [(r, c) for r in range(sim.grid.height) for c in range(sim.grid.width) if sim.grid.cell_type(r, c) == CellType.FREE]
        if req.row is not None and req.col is not None and sim.grid.in_bounds(req.row, req.col):
            pos = (req.row, req.col)
        elif free:
            pos = random.choice(free)
        else:
            raise HTTPException(400, "No free aisle cell to block.")
        sim.add_obstacle(pos[0], pos[1])
        if dtype == "temp_blockade":
            sim.temp_obstacles[pos] = sim.tick + req.duration_ticks
            detail = f"Temporary aisle blockade at {pos} for {req.duration_ticks} ticks."
        else:
            detail = f"Permanent obstacle placed at {pos}; affected robots flagged for replan."

    elif dtype == "charger_failure":
        chargers = [p for p in sim.grid.find_cells(CellType.CHARGING) if p not in sim.disabled_chargers]
        if not chargers:
            raise HTTPException(400, "No active charging stations remaining.")
        pos = random.choice(chargers)
        sim.disabled_chargers.add(pos)
        detail = f"Charging station at {pos} disabled."

    elif dtype == "order_surge":
        storage = sim.grid.find_cells(CellType.STORAGE)
        dropoffs = sim.grid.find_cells(CellType.DROPOFF)
        if not storage or not dropoffs:
            raise HTTPException(400, "Grid needs P and D cells for order surge.")
        for _ in range(req.surge_count):
            pr, pc = random.choice(storage)
            dr, dc = random.choice(dropoffs)
            sim.task_queue.create_task(pr, pc, dr, dc, sim.tick, priority=True, priority_level="urgent")
        detail = f"Injected urgent order surge ({req.surge_count} orders)."

    elif dtype == "battery_depletion":
        target = next((r for r in sim.robots if r.robot_id == req.robot_id), None) or (sim.robots[0] if sim.robots else None)
        if not target:
            raise HTTPException(400, "No robots available.")
        target.battery_pct = 5.0
        target.battery_depleted = False
        target.charging_target = None
        detail = f"{target.name} battery dropped to 5% (triggers emergency charging & task handoff)."

    elif dtype == "dropoff_unavailable":
        dropoffs = [p for p in sim.grid.find_cells(CellType.DROPOFF) if p not in sim.disabled_dropoffs]
        if not dropoffs:
            raise HTTPException(400, "No active dropoff stations remaining.")
        pos = random.choice(dropoffs)
        sim.disabled_dropoffs.add(pos)
        sim.grid.set_cell(pos[0], pos[1], CellType.OBSTACLE)
        for r in sim.robots:
            if pos in r.path or r.goal == pos:
                r.needs_replan = True
        detail = f"Dropoff station {pos} marked unavailable."

    elif dtype == "comms_interruption":
        sim.comms_blackout_until = sim.tick + req.duration_ticks
        detail = f"Simulated communication interruption for {req.duration_ticks} ticks."

    sim.events_log.append({"type": "conflict_resolved", "tick": sim.tick, "collision": detail})
    return {"status": "injected", "disruption": dtype, "detail": detail, "tick": sim.tick}


@router.get("/stress/report")
async def get_resilience_report():
    tasks = simulator.task_queue.get_all()
    total = len(tasks)
    done = sum(1 for t in tasks if t.status == TaskStatus.DONE)
    failed = sum(1 for t in tasks if t.status == TaskStatus.FAILED)
    pending = sum(1 for t in tasks if t.status == TaskStatus.PENDING)
    active_robots = sum(1 for r in simulator.robots if not r.failed and not r.battery_depleted)
    total_robots = len(simulator.robots)
    recovery_pct = round(((done + active_robots) / max(1, total + total_robots)) * 100.0, 1)
    return {
        "tick": simulator.tick,
        "healthy_robots": active_robots,
        "failed_robots": total_robots - active_robots,
        "disabled_chargers": len(simulator.disabled_chargers),
        "active_temp_obstacles": len(simulator.temp_obstacles),
        "comms_interrupted": simulator.tick <= simulator.comms_blackout_until,
        "replan_count": simulator.metrics.replan_count,
        "tasks_completed": done,
        "tasks_pending": pending,
        "tasks_failed": failed,
        "throughput": simulator.metrics.snapshot(simulator.tick, simulator.robots, pending, 0).throughput,
        "recovery_rate_pct": recovery_pct,
    }


# ---------------------------------------------------------------------------
# 4. Operational Cost Estimator
# ---------------------------------------------------------------------------

class CostEstimateRequest(BaseModel):
    num_robots: Optional[int] = None
    charging_stations: Optional[int] = None
    robot_acquisition_usd: float = Field(default=18000.0, ge=0)
    electricity_usd_per_kwh: float = Field(default=0.14, ge=0)
    maintenance_usd_per_robot_month: float = Field(default=120.0, ge=0)
    charger_cost_usd: float = Field(default=2500.0, ge=0)
    operating_hours_per_day: float = Field(default=16.0, ge=1, le=24)


@router.post("/cost-estimate")
async def estimate_operational_cost(req: CostEstimateRequest):
    st = simulator.get_state()
    m = st["metrics"]
    n_robots = req.num_robots if req.num_robots is not None else len(st["robots"])
    n_chargers = req.charging_stations if req.charging_stations is not None else max(1, len(simulator.grid.find_cells(CellType.CHARGING)))

    # Measured simulation basis
    ticks = max(1, st["tick"])
    measured_wh = float(m["total_energy_wh"])
    measured_deliveries = int(m["tasks_completed"])

    # Extrapolated operating assumptions (clearly separated from measured values)
    kwh_per_tick = (measured_wh / 1000.0) / ticks
    ticks_per_hour = 3600.0 * 0.5  # 0.5 ticks/sec baseline assumption
    daily_kwh = kwh_per_tick * ticks_per_hour * req.operating_hours_per_day
    daily_electricity = daily_kwh * req.electricity_usd_per_kwh
    daily_maintenance = (n_robots * req.maintenance_usd_per_robot_month) / 30.0
    capex_total = n_robots * req.robot_acquisition_usd + n_chargers * req.charger_cost_usd
    daily_capex_amortized = capex_total / (365.0 * 3.0)  # 3-year amortization
    daily_total = daily_electricity + daily_maintenance + daily_capex_amortized

    est_daily_deliveries = max(1.0, (measured_deliveries / ticks) * ticks_per_hour * req.operating_hours_per_day)
    cost_per_delivery = daily_total / est_daily_deliveries

    return {
        "measured_basis": {
            "ticks_observed": ticks,
            "tasks_completed": measured_deliveries,
            "energy_consumed_wh": round(measured_wh, 2),
            "fleet_size": n_robots,
            "charging_stations": n_chargers,
        },
        "estimated_costs_usd": {
            "capex_total": round(capex_total, 2),
            "daily_capex_amortized": round(daily_capex_amortized, 2),
            "daily_electricity": round(daily_electricity, 2),
            "daily_maintenance": round(daily_maintenance, 2),
            "daily_total_opex": round(daily_total, 2),
            "monthly_total_opex": round(daily_total * 30.0, 2),
            "estimated_cost_per_delivery": round(cost_per_delivery, 3),
        },
    }


# ---------------------------------------------------------------------------
# 5. Context-Aware AI Warehouse Assistant
# ---------------------------------------------------------------------------

class AssistantAskRequest(BaseModel):
    question: str


@router.post("/assistant")
async def ask_ai_assistant(req: AssistantAskRequest, db: Session = Depends(get_db)):
    q = req.question.strip()
    if not q:
        raise HTTPException(400, "Question cannot be empty.")

    st = simulator.get_state()
    m = st["metrics"]
    cfg = st["config"]
    robots = st["robots"]
    runs = db.query(SimRun).order_by(SimRun.id.desc()).limit(10).all()

    # Summarize real observed telemetry
    least_eff = min(robots, key=lambda r: r["metrics"]["tasks_done"]) if robots else None
    most_wait = max(robots, key=lambda r: r["metrics"]["total_wait"]) if robots else None
    low_bat = [r["name"] for r in robots if r.get("battery_pct", 100.0) <= cfg.get("low_battery_threshold", 20.0)]
    waiting_robots = [r for r in robots if r.get("waiting_ticks", 0) > 0 or r.get("state") == "waiting"]
    blocked_robots = [r for r in robots if r.get("flagged_blocked") or r.get("state") == "blocked"]
    failed_robots = [r for r in robots if r.get("failed")]

    # Use engine bottleneck_insights (combined waits + prevented conflicts), fallback to wait matrix
    bottlenecks = st.get("bottleneck_insights") or []
    if bottlenecks:
        top_b = bottlenecks[0]
        max_wait_cell = (top_b["row"], top_b["col"])
        max_wait_val = float(top_b.get("total_congestion", top_b.get("wait_ticks", 0)))
    else:
        wait_heat = st["heatmaps"]["waiting"]
        max_wait_val = 0.0
        max_wait_cell = None
        for r_idx, row in enumerate(wait_heat):
            for c_idx, val in enumerate(row):
                if val > max_wait_val:
                    max_wait_val = val
                    max_wait_cell = (r_idx, c_idx)

    # Compare recent saved SWARM vs NAIVE runs from DB
    swarm_runs = [r for r in runs if r.coordination == "swarm" and r.metrics]
    naive_runs = [r for r in runs if r.coordination == "naive" and r.metrics]

    # Build grounded, data-backed evidence
    evidence = {
        "tick": st["tick"],
        "coordination": st["coordination"],
        "planner": cfg["planner"],
        "allocation": cfg["allocation"],
        "tasks_completed": m["tasks_completed"],
        "tasks_pending": m.get("tasks_pending", 0),
        "collision_count": m["collision_count"],
        "collisions_prevented": m.get("collisions_prevented", 0),
        "deadlocks_detected": m["deadlocks_detected"],
        "deadlocks_resolved": m["deadlocks_resolved"],
        "total_wait_ticks": m["total_wait_ticks"],
        "total_energy_wh": m.get("total_energy_wh", 0.0),
        "avg_battery_pct": m.get("avg_battery_pct", 100.0),
        "blocked_count": len(blocked_robots),
        "failed_count": len(failed_robots),
        "urgent_on_time_pct": m.get("urgent_on_time_pct", 100.0),
        "urgent_avg_delay": m.get("urgent_avg_delay", 0.0),
        "normal_on_time_pct": m.get("normal_on_time_pct", 100.0),
        "normal_avg_delay": m.get("normal_avg_delay", 0.0),
        "hottest_congestion_cell": list(max_wait_cell) if max_wait_cell else None,
        "hottest_wait_score": round(max_wait_val, 1),
    }

    ql = q.lower()
    bullets: list[str] = []
    recommendations: list[dict[str, str]] = []

    if any(k in ql for k in ("wait", "why", "block", "obstacle", "disable", "fail", "stuck", "deadlock", "collision", "stop", "pause", "crash")):
        bullets.append(
            f"Right now (tick {st['tick']}, {st['coordination'].upper()} mode): "
            f"{m['collision_count']} collisions happened, {m.get('collisions_prevented', 0)} near-misses were prevented, "
            f"{m['deadlocks_resolved']} traffic jams were cleared, "
            f"{len(blocked_robots)} robots are blocked, and {len(failed_robots)} are disabled."
        )
        for wr in (waiting_robots + blocked_robots)[:3]:
            dec = wr.get("decision") or {}
            reason_txt = wr.get("blocked_reason") or dec.get("summary") or "Waiting for path to clear"
            replan_ms = wr.get("last_replan_ms", 0.0)
            bullets.append(f"{wr['name']}: {reason_txt} (rerouted in {replan_ms:.2f} ms).")
        if failed_robots:
            bullets.append(
                f"Turned-off robots ({', '.join(fr['name'] for fr in failed_robots)}) act like obstacles — nearby robots go around them and pick up any dropped goods."
            )
        if st["coordination"] == "naive":
            bullets.append("Tip: Turn on SWARM coordination in the simulator so robots reserve space ahead of time instead of crashing.")
        if max_wait_cell:
            bullets.append(f"Most waiting happens at spot {max_wait_cell} (score {round(max_wait_val, 1)}).")
        recommendations.append({"label": "Inspect Robots in Simulator", "href": "/simulator"})
        recommendations.append({"label": "Run Stress Lab", "href": "/stress-lab"})

    elif any(k in ql for k in ("urgent", "priority", "sla", "deadline", "delay", "order", "on time", "finish", "deliver", "late")):
        bullets.append(
            f"Order timing — Urgent On-Time: {m.get('urgent_on_time_pct', 100.0):.1f}% "
            f"(avg delay {m.get('urgent_avg_delay', 0.0):.1f} ticks) · "
            f"Normal On-Time: {m.get('normal_on_time_pct', 100.0):.1f}% "
            f"(avg delay {m.get('normal_avg_delay', 0.0):.1f} ticks)."
        )
        bullets.append(
            f"Orders summary: {m['tasks_completed']} delivered, {m.get('tasks_pending', 0)} waiting to start, "
            f"{m.get('tasks_in_flight', 0)} on the move using '{cfg['allocation']}' assignment."
        )
        if cfg["allocation"] not in ("priority", "cost_optimized"):
            bullets.append("Tip: Switch task assignment to Priority or Cost-Optimized so urgent orders finish faster without ignoring normal orders.")
        recommendations.append({"label": "Manage Orders & SLA", "href": "/operations"})
        recommendations.append({"label": "Open Simulator", "href": "/simulator"})

    elif any(k in ql for k in ("algorithm", "better", "planner", "scaling", "compare")):
        bullets.append(
            f"Active routing mode is '{cfg['planner']}' (avg planning time {m['avg_planning_time_ms']} ms, "
            f"{m['avg_nodes_expanded']} steps checked per route)."
        )
        if swarm_runs and naive_runs:
            avg_sw_col = round(sum(r.metrics.get("collision_count", 0) for r in swarm_runs) / len(swarm_runs), 2)
            avg_nv_col = round(sum(r.metrics.get("collision_count", 0) for r in naive_runs) / len(naive_runs), 2)
            bullets.append(f"In saved runs, SWARM averaged {avg_sw_col} crashes compared to {avg_nv_col} in uncoordinated NAIVE mode.")
        bullets.append("You can test A*, Dijkstra, Space-Time A*, CBS, and 1–30 robot scaling side by side in Algorithm Lab.")
        recommendations.append({"label": "Open Algorithm Lab", "href": "/compare"})

    elif any(k in ql for k in ("congest", "throughput", "improve", "layout", "bottleneck", "heatmap", "crowd", "traffic", "busy", "area", "jam")):
        bullets.append(
            f"Warehouse pace is {m['throughput']} deliveries per 100 ticks: robots spend {m['utilisation_moving']}% of the time moving, "
            f"{m['utilisation_waiting']}% waiting, with {m.get('collisions_prevented', 0)} traffic conflicts avoided."
        )
        if bottlenecks:
            top_list = ", ".join(
                f"({b['row']},{b['col']}): {b.get('wait_ticks', 0)}w/{b.get('conflicts_prevented', 0)}c"
                for b in bottlenecks[:5]
            )
            bullets.append(f"Most crowded spots: {top_list}.")
        elif max_wait_cell:
            bullets.append(f"Busiest spot is near {max_wait_cell} ({round(max_wait_val, 1)} wait ticks).")
        if cfg["allocation"] == "nearest":
            bullets.append("Tip: Switch assignment away from 'nearest' to 'congestion_aware' or 'cost_optimized' to spread robots out.")
        recommendations.append({"label": "Run Layout Optimizer", "href": "/optimizer"})
        recommendations.append({"label": "View Congestion Heatmap", "href": "/simulator"})

    elif any(k in ql for k in ("battery", "charg", "energy", "margin", "drain", "power")):
        bullets.append(
            f"Fleet power used: {m.get('total_energy_wh', 0.0)} Wh across {len(robots)} robots "
            f"(average battery {m.get('avg_battery_pct', 100.0)}%, {m.get('charging_robots', 0)} charging right now)."
        )
        bullets.append(
            f"Power settings: {cfg.get('energy_drain_move_wh', 0.45)} Wh per move, "
            f"{cfg.get('energy_drain_wait_wh', 0.05)} Wh while waiting, +{cfg.get('charging_speed_pct', 8.0)}%/tick charging speed, "
            f"and {cfg.get('battery_safety_margin_pct', 10.0)}% safety reserve to reach a charger."
        )
        if low_bat:
            bullets.append(f"Robots below {cfg.get('low_battery_threshold', 20.0)}% battery: {', '.join(low_bat)}.")
        else:
            bullets.append("No robots are currently below the low-battery limit.")
        bullets.append("Enable battery-aware assignment or place Charging pads (C) near main aisles so robots charge before running low.")
        recommendations.append({"label": "View Battery Analytics", "href": "/operations"})

    elif any(k in ql for k in ("optimal", "robot", "least efficient", "fleet", "least", "work", "lazy", "idle", "slow")):
        if least_eff:
            bullets.append(
                f"Least busy robot right now is {least_eff['name']} ({least_eff['metrics']['tasks_done']} deliveries, "
                f"{least_eff['metrics']['utilization_pct']}% active, {least_eff['battery_pct']}% battery, state={least_eff['state']})."
            )
            dec = least_eff.get("decision") or {}
            if dec.get("summary"):
                bullets.append(f"What {least_eff['name']} is doing: {dec['summary']}.")
        if most_wait:
            bullets.append(f"Most delayed robot is {most_wait['name']} ({most_wait['metrics']['total_wait']} ticks spent waiting).")
        bullets.append("Try the Fleet Optimizer to see the right number of robots before aisles get too crowded.")
        recommendations.append({"label": "Open Fleet Optimizer", "href": "/optimizer"})
        recommendations.append({"label": "Inspect Fleet", "href": "/simulator"})

    else:
        bullets.append(
            f"Warehouse overview (tick {st['tick']}): {len(robots)} robots active ({len(failed_robots)} turned off, {len(blocked_robots)} blocked), "
            f"{m['tasks_completed']} deliveries done ({m['throughput']}/100t), {m['total_wait_ticks']} wait ticks, "
            f"{m.get('collisions_prevented', 0)} conflicts prevented, and {m.get('avg_battery_pct', 100.0)}% average battery."
        )
        if least_eff:
            bullets.append(f"Quietest robot: {least_eff['name']} ({least_eff['metrics']['tasks_done']} deliveries, {least_eff['battery_pct']}% battery).")
        recommendations.append({"label": "Open Simulator", "href": "/simulator"})
        recommendations.append({"label": "View Orders", "href": "/operations"})

    answer = " ".join(bullets)
    mode = "telemetry-rule-engine"

    # Optional backend-only LLM synthesis if configured (never exposes API keys to client)
    if os.environ.get("OPENAI_API_KEY"):
        mode = "telemetry-rule-engine (backend key ready)"

    return {
        "question": q,
        "answer": answer,
        "highlights": bullets,
        "recommendations": recommendations,
        "mode": mode,
        "evidence": evidence,
    }
