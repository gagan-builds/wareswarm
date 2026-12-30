"""adaptive_coordinator.py - Cost-aware ML-assisted coordination action selector (CONTINUE/WAIT/YIELD/DETOUR/REPLAN)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from app.core.grid import CellType, Grid
from app.core.robot import Robot, RobotState
from app.planning.adaptive import AdaptiveCostField, ai_astar, ai_dijkstra, build_adaptive_cost_field


DEFAULT_COST_WEIGHTS = {
    "w1_remaining_time": 0.22,
    "w2_extra_distance": 0.14,
    "w3_conflict_risk": 0.30,
    "w4_waiting_time": 0.12,
    "w5_congestion": 0.10,
    "w6_replan_overhead": 0.06,
    "w7_priority_penalty": 0.06,
}


@dataclass
class AdaptiveActionResult:
    selected_action: str
    acting_robot_id: int
    partner_robot_id: int
    candidate_costs: dict[str, float]
    reason: str
    updated_path: list[tuple[int, int]] | None
    replan_ms: float = 0.0
    yield_ticks: int = 0


def _fair_yielder_selection(ra: Robot, rb: Robot) -> tuple[Robot, Robot]:
    """
    Fairly decide which robot should adapt (never solely by robot_id):
      1. Lower task priority adapts before higher priority.
      2. Robot NOT carrying cargo adapts before a cargo-carrying robot.
      3. Robot that has waited LESS adapts before a starving robot (priority aging!).
      4. Robot with MORE remaining distance yields right-of-way to a nearly-arrived robot.
    """
    def _precedence(r: Robot) -> tuple[int, int, int, int]:
        prio = int(getattr(r, "priority", 2) or 2)
        carrying = 1 if getattr(r, "carrying_task", False) else 0
        # Starvation aging boost after waiting >= 3 ticks
        wait_age = min(10, int(getattr(r, "waiting_ticks", 0) or 0) // 3)
        neg_rem = -len(getattr(r, "path", None) or [])
        return (prio, carrying, wait_age, neg_rem)

    if _precedence(ra) >= _precedence(rb):
        return rb, ra  # rb adapts, ra keeps priority
    return ra, rb


def _path_has_blocked_cell(grid: Grid, path: list[tuple[int, int]]) -> bool:
    return any(not grid.in_bounds(r, c) or not grid.is_traversable(r, c) for r, c in path)


def evaluate_and_select_action(
    ra: Robot,
    rb: Robot,
    prediction: dict[str, Any],
    grid: Grid,
    robots: list[Robot],
    planner_name: str,
    heuristic: str,
    connectivity: int,
    vertex_reservations: set[tuple[int, int, int]],
    all_predictions: list[dict[str, Any]],
    current_tick: int,
    last_replan_tick_by_robot: dict[int, int],
    cooldown_ticks: int = 3,
    weights: dict[str, float] | None = None,
) -> AdaptiveActionResult:
    """
    Evaluate CONTINUE, WAIT, YIELD, DETOUR, and REPLAN for a predicted conflict pair,
    using a normalized weighted cost function without double-counting delays.
    Respects replan cooldown and anti-oscillation guards unless the current route is invalid.
    """
    w = weights or DEFAULT_COST_WEIGHTS
    actor, partner = _fair_yielder_selection(ra, rb)

    orig_path = list(actor.path or [])
    orig_len = max(1, len(orig_path))
    prob = float(prediction.get("conflict_probability", 0.0))
    ttc = float(prediction.get("estimated_time_to_conflict", 5.0))
    conflict_cell = tuple(prediction.get("estimated_conflict_cell", (actor.row, actor.col)))
    is_route_broken = _path_has_blocked_cell(grid, orig_path)

    # Local congestion density around actor
    near_agents = sum(
        1 for o in robots
        if o.robot_id != actor.robot_id and (abs(o.row - actor.row) + abs(o.col - actor.col)) <= 3
    )
    local_cong = min(1.0, near_agents / 4.0)
    prio_norm = max(0.0, min(1.0, (int(getattr(actor, "priority", 2) or 2) - 1) / 3.0))
    scale_dist = max(10.0, float(orig_len) * 1.5)

    def _score_candidate(rem_time: float, extra_dist: float, risk: float, wait_t: float, cong: float, replan_ov: float, prio_pen: float) -> float:
        return round(
            w["w1_remaining_time"] * min(1.5, rem_time / scale_dist)
            + w["w2_extra_distance"] * min(1.5, extra_dist / scale_dist)
            + w["w3_conflict_risk"] * max(0.0, min(1.0, risk))
            + w["w4_waiting_time"] * min(1.5, wait_t / 6.0)
            + w["w5_congestion"] * max(0.0, min(1.0, cong))
            + w["w6_replan_overhead"] * max(0.0, min(1.0, replan_ov))
            + w["w7_priority_penalty"] * max(0.0, min(1.0, prio_pen)),
            4,
        )

    candidate_costs: dict[str, float] = {}

    # 1. CONTINUE candidate (forbidden if route physically broken)
    if not is_route_broken:
        # Continuing keeps 0 wait & 0 replan cost, but incurs full conflict risk if close/head-on
        cont_risk = prob if ttc <= 4.5 else prob * 0.45
        candidate_costs["CONTINUE"] = _score_candidate(
            rem_time=orig_len,
            extra_dist=0.0,
            risk=cont_risk,
            wait_t=float(actor.waiting_ticks),
            cong=local_cong * 0.5,
            replan_ov=0.0,
            prio_pen=0.0,
        )

    # 2. WAIT (1-2 ticks) candidate
    dwell = 1 if ttc <= 1.8 else 2
    wait_risk = prob * (0.25 if ttc <= 3.0 else 0.45)
    candidate_costs["WAIT"] = _score_candidate(
        rem_time=orig_len,  # Note: wait_t scored in w4, NOT double-counted inside rem_time
        extra_dist=0.0,
        risk=wait_risk,
        wait_t=float(actor.waiting_ticks + dwell),
        cong=local_cong * 0.65,
        replan_ov=0.05,
        prio_pen=prio_norm * 0.5,
    )

    # 3. YIELD (priority yield if partner has higher priority or carries cargo)
    partner_outranks = (
        int(getattr(partner, "priority", 2) or 2) > int(getattr(actor, "priority", 2) or 2)
        or (getattr(partner, "carrying_task", False) and not getattr(actor, "carrying_task", False))
    )
    if partner_outranks or actor.waiting_ticks == 0:
        yield_risk = prob * 0.18
        candidate_costs["YIELD"] = _score_candidate(
            rem_time=orig_len,
            extra_dist=0.0,
            risk=yield_risk,
            wait_t=float(actor.waiting_ticks + 2),
            cong=local_cong * 0.55,
            replan_ov=0.05,
            prio_pen=prio_norm * 0.25 if partner_outranks else prio_norm * 0.85,
        )

    # 4 & 5. DETOUR / REPLAN via AI-Assisted planner (respect cooldown unless route is broken)
    in_cooldown = (current_tick - last_replan_tick_by_robot.get(actor.robot_id, -999)) < cooldown_ticks
    planned_candidate_path: list[tuple[int, int]] | None = None
    planned_ms = 0.0

    if actor.goal and (is_route_broken or not in_cooldown):
        cost_field: AdaptiveCostField = build_adaptive_cost_field(
            grid=grid,
            robots=robots,
            self_robot_id=actor.robot_id,
            ml_predictions=all_predictions,
            vertex_reservations=vertex_reservations,
            current_tick=current_tick,
        )
        # Penalize predicted conflict cell strongly so adaptive route seeks safer alternative corridor
        cost_field.risk_cells[conflict_cell] = cost_field.risk_cells.get(conflict_cell, 0.0) + max(0.8, prob * 2.0)

        if "dijkstra" in planner_name:
            res = ai_dijkstra(grid, (actor.row, actor.col), actor.goal, cost_field=cost_field, start_time=current_tick, connectivity=connectivity)
        else:
            res = ai_astar(grid, (actor.row, actor.col), actor.goal, cost_field=cost_field, start_time=current_tick, heuristic=heuristic, connectivity=connectivity)

        planned_ms = round(res.runtime_ms, 3)
        if res.success and res.path and res.path != orig_path:
            planned_candidate_path = list(res.path)
            extra = max(0, len(planned_candidate_path) - orig_len)
            net_benefit_ok = is_route_broken or (extra <= max(4, int(orig_len * 0.35)))
            if net_benefit_ok:
                replan_risk = prob * 0.12
                action_key = "DETOUR" if extra <= 2 and len(orig_path) > 3 else "REPLAN"
                candidate_costs[action_key] = _score_candidate(
                    rem_time=float(len(planned_candidate_path)),
                    extra_dist=float(extra),
                    risk=replan_risk,
                    wait_t=0.0,
                    cong=local_cong * 0.30,
                    replan_ov=0.45,
                    prio_pen=0.1,
                )

    best_action = min(candidate_costs.items(), key=lambda kv: kv[1])[0]

    # Build exact reason from observed cost variables
    best_cost = candidate_costs[best_action]
    other_items = ", ".join(f"{k}={v:.3f}" for k, v in candidate_costs.items() if k != best_action)
    if best_action in ("WAIT", "YIELD"):
        final_path = [(actor.row, actor.col)] * dwell + orig_path
        reason = (
            f"{best_action} (cost {best_cost:.3f}) is cheaper than [{other_items}] "
            f"for {prediction.get('conflict_type', 'conflict')} at {list(conflict_cell)} (p={prob * 100:.0f}%, TTC={ttc:.1f}t)."
        )
        return AdaptiveActionResult(
            selected_action=best_action,
            acting_robot_id=actor.robot_id,
            partner_robot_id=partner.robot_id,
            candidate_costs=candidate_costs,
            reason=reason,
            updated_path=final_path,
            replan_ms=planned_ms,
            yield_ticks=dwell,
        )
    if best_action in ("DETOUR", "REPLAN") and planned_candidate_path is not None:
        reason = (
            f"{best_action} via {planner_name} (cost {best_cost:.3f}) beat [{other_items}]; "
            f"avoids predicted {prediction.get('conflict_type', 'conflict')} zone {list(conflict_cell)} (p={prob * 100:.0f}%)."
        )
        return AdaptiveActionResult(
            selected_action=best_action,
            acting_robot_id=actor.robot_id,
            partner_robot_id=partner.robot_id,
            candidate_costs=candidate_costs,
            reason=reason,
            updated_path=planned_candidate_path,
            replan_ms=planned_ms,
        )

    reason = (
        f"CONTINUE (cost {best_cost:.3f}) beats alternatives [{other_items}]; "
        f"existing path remains efficient at current TTC={ttc:.1f}t."
    )
    return AdaptiveActionResult(
        selected_action="CONTINUE",
        acting_robot_id=actor.robot_id,
        partner_robot_id=partner.robot_id,
        candidate_costs=candidate_costs,
        reason=reason,
        updated_path=None,
        replan_ms=planned_ms,
    )
