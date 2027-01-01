"""
routes_operations.py - Warehouse Orders, Inventory, Battery & Allocation Comparison API.
"""

from __future__ import annotations
import csv
import io
import random
from typing import Literal, Optional
from fastapi import APIRouter, HTTPException
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field

from app.core.grid import CellType
from app.core.task import TaskStatus
from app.core.simulator import simulator, Simulator, SimConfig
from app.core.operations import inventory_manager, ensure_operations_wired
from app.swarm.task_allocator import ALLOCATION_STRATEGIES

router = APIRouter(prefix="/api/operations", tags=["operations"])


class OrderCreateRequest(BaseModel):
    product_id: Optional[str] = None
    quantity: int = Field(default=1, ge=1, le=50)
    weight_kg: Optional[float] = Field(default=None, ge=0.1, le=100.0)
    priority_level: Literal["low", "normal", "high", "urgent"] = "normal"
    deadline_ticks: Optional[int] = Field(default=None, ge=10, le=2000)
    pickup_row: Optional[int] = None
    pickup_col: Optional[int] = None
    dropoff_row: Optional[int] = None
    dropoff_col: Optional[int] = None


class OrderUpdateRequest(BaseModel):
    priority_level: Optional[Literal["low", "normal", "high", "urgent"]] = None
    pickup_row: Optional[int] = None
    pickup_col: Optional[int] = None
    dropoff_row: Optional[int] = None
    dropoff_col: Optional[int] = None


class BulkOrdersRequest(BaseModel):
    count: int = Field(default=5, ge=1, le=50)
    priority_level: Optional[Literal["low", "normal", "high", "urgent"]] = None
    start_mode: Literal["queue", "when_each_free", "when_all_free"] = "when_each_free"
    start_simulation: bool = True
    product_id: Optional[str] = None
    pickup_row: Optional[int] = None
    pickup_col: Optional[int] = None
    dropoff_row: Optional[int] = None
    dropoff_col: Optional[int] = None


class QueueStartRequest(BaseModel):
    mode: Literal["when_each_free", "when_all_free"] = "when_each_free"
    start_simulation: bool = True


class CsvPayload(BaseModel):
    csv_text: str


class InventoryUpsertRequest(BaseModel):
    product_id: str
    name: str
    category: str = "General"
    shelf_row: int = 2
    shelf_col: int = 4
    available_stock: int = Field(default=50, ge=0)
    weight_kg: float = Field(default=2.0, ge=0.1)
    low_stock_threshold: int = Field(default=20, ge=0)


class ReplenishRequest(BaseModel):
    quantity: int = Field(default=25, ge=1, le=500)


class CompareAllocationsRequest(BaseModel):
    strategies: list[str] = Field(
        default_factory=lambda: ["nearest", "fcfs", "round_robin", "hungarian", "priority", "battery_aware", "congestion_aware", "cost_optimized"]
    )
    map_preset: str = "warehouse"
    num_robots: int = Field(default=8, ge=2, le=30)
    seed: int = 42
    max_ticks: int = Field(default=150, ge=20, le=400)


@router.get("/orders")
async def list_orders(status: Optional[str] = None, priority: Optional[str] = None):
    ensure_operations_wired(simulator)
    tasks = simulator.task_queue.get_all()
    if status:
        tasks = [t for t in tasks if t.status.value == status]
    if priority:
        tasks = [t for t in tasks if t.priority_level == priority]

    all_tasks = simulator.task_queue.get_all()
    done_tasks = [t for t in all_tasks if t.status == TaskStatus.DONE]
    done_times = [t.completion_time for t in done_tasks if t.completion_time is not None]
    total = len(all_tasks)
    done_cnt = len(done_tasks)
    urgent_done = [t for t in done_tasks if t.priority_level in ("urgent", "high")]
    normal_done = [t for t in done_tasks if t.priority_level in ("normal", "low")]
    return {
        "orders": [t.to_dict() for t in reversed(tasks)],
        "analytics": {
            "total": total,
            "queued": sum(1 for t in all_tasks if t.status == TaskStatus.PENDING and t.held),
            "pending": sum(1 for t in all_tasks if t.status == TaskStatus.PENDING and not t.held),
            "assigned": sum(1 for t in all_tasks if t.status == TaskStatus.ASSIGNED),
            "in_flight": sum(1 for t in all_tasks if t.status == TaskStatus.IN_FLIGHT),
            "done": done_cnt,
            "failed": sum(1 for t in all_tasks if t.status == TaskStatus.FAILED),
            "avg_fulfilment_ticks": round(sum(done_times) / len(done_times), 2) if done_times else 0.0,
            "completion_rate_pct": round((done_cnt / total) * 100, 1) if total > 0 else 0.0,
            "urgent_done": len(urgent_done),
            "urgent_on_time_pct": round(sum(1 for t in urgent_done if t.on_time) / len(urgent_done) * 100, 1) if urgent_done else 100.0,
            "urgent_avg_delay": round(sum(t.delay_ticks for t in urgent_done) / len(urgent_done), 2) if urgent_done else 0.0,
            "normal_done": len(normal_done),
            "normal_on_time_pct": round(sum(1 for t in normal_done if t.on_time) / len(normal_done) * 100, 1) if normal_done else 100.0,
            "normal_avg_delay": round(sum(t.delay_ticks for t in normal_done) / len(normal_done), 2) if normal_done else 0.0,
        },
        "queue_status": simulator.queue_status(),
    }


@router.post("/orders")
async def create_order(req: OrderCreateRequest):
    ensure_operations_wired(simulator)
    storage = simulator.grid.find_cells(CellType.STORAGE)
    dropoffs = simulator.grid.find_cells(CellType.DROPOFF)
    if not storage or not dropoffs:
        raise HTTPException(400, "Active warehouse grid needs at least 1 Pickup (P) and 1 Dropoff (D) cell.")

    item = inventory_manager.items.get(req.product_id) if req.product_id else None
    if req.pickup_row is not None and req.pickup_col is not None:
        pr, pc = req.pickup_row, req.pickup_col
    elif item and simulator.grid.is_traversable(item.shelf_row, item.shelf_col):
        pr, pc = item.shelf_row, item.shelf_col
    else:
        pr, pc = random.choice(storage)
    dr, dc = (req.dropoff_row, req.dropoff_col) if (req.dropoff_row is not None and req.dropoff_col is not None) else random.choice(dropoffs)

    weight = req.weight_kg if req.weight_kg is not None else (item.weight_kg if item else 2.0)
    is_urgent = req.priority_level in ("high", "urgent")

    deadline_tick = (simulator.tick + req.deadline_ticks) if req.deadline_ticks is not None else None
    task = simulator.task_queue.create_task(
        pickup_row=pr,
        pickup_col=pc,
        dropoff_row=dr,
        dropoff_col=dc,
        created_tick=simulator.tick,
        priority=is_urgent,
        priority_level=req.priority_level,
        deadline_tick=deadline_tick,
        quantity=req.quantity,
        weight_kg=weight,
        product_id=item.product_id if item else req.product_id,
        product_name=item.name if item else None,
    )
    if item:
        inventory_manager.reserve_for_order(item.product_id, req.quantity, task.order_code)

    simulator.events_log.append({
        "type": "task_assigned",
        "tick": simulator.tick,
        "task_id": task.task_id,
        "order_code": task.order_code,
    })
    return {"status": "created", "order": task.to_dict()}


@router.post("/orders/bulk")
async def create_bulk_orders(req: BulkOrdersRequest):
    ensure_operations_wired(simulator)
    storage = simulator.grid.find_cells(CellType.STORAGE)
    dropoffs = simulator.grid.find_cells(CellType.DROPOFF)
    if not storage or not dropoffs:
        raise HTTPException(400, "Active grid requires Pickup (P) and Dropoff (D) cells.")

    skus = list(inventory_manager.items.values())
    forced_item = inventory_manager.items.get(req.product_id) if req.product_id else None
    priorities = ["low", "normal", "high", "urgent"]
    hold_orders = req.start_mode in ("queue", "when_all_free")
    created = []
    for _ in range(req.count):
        item = forced_item or (random.choice(skus) if skus else None)
        if req.pickup_row is not None and req.pickup_col is not None:
            pr, pc = req.pickup_row, req.pickup_col
        elif item and simulator.grid.is_traversable(item.shelf_row, item.shelf_col):
            pr, pc = item.shelf_row, item.shelf_col
        else:
            pr, pc = random.choice(storage)
        if req.dropoff_row is not None and req.dropoff_col is not None:
            dr, dc = req.dropoff_row, req.dropoff_col
        else:
            dr, dc = random.choice(dropoffs)
        prio = req.priority_level or random.choice(priorities)
        task = simulator.task_queue.create_task(
            pickup_row=pr,
            pickup_col=pc,
            dropoff_row=dr,
            dropoff_col=dc,
            created_tick=simulator.tick,
            priority=prio in ("high", "urgent"),
            priority_level=prio,
            quantity=1,
            weight_kg=item.weight_kg if item else 2.0,
            product_id=item.product_id if item else None,
            product_name=item.name if item else None,
            held=hold_orders,
        )
        if item:
            inventory_manager.reserve_for_order(item.product_id, 1, task.order_code)
        created.append(task.to_dict())

    if req.start_mode == "when_each_free":
        q_info = simulator.start_queued_orders(wait_until_free=False, start_sim=req.start_simulation)
    elif req.start_mode == "when_all_free":
        q_info = simulator.start_queued_orders(wait_until_free=True, start_sim=req.start_simulation)
    else:
        q_info = simulator.queue_status()

    return {"status": "created", "count": len(created), "start_mode": req.start_mode, "queue_status": q_info, "orders": created}


@router.post("/orders/queue/start")
async def start_queued_orders_endpoint(req: QueueStartRequest):
    """Start queued bulk orders immediately as robots become free, or once all busy robots finish."""
    ensure_operations_wired(simulator)
    info = simulator.start_queued_orders(
        wait_until_free=(req.mode == "when_all_free"),
        start_sim=req.start_simulation,
    )
    return {"status": "ok", **info}


@router.post("/orders/queue/clear")
async def clear_queued_orders_endpoint():
    """Clear staged (not-yet-started) orders from the queue."""
    ensure_operations_wired(simulator)
    for t in simulator.task_queue.get_held():
        inventory_manager.release_reservation(t.product_id, t.quantity, f"queue_cleared:{t.order_code}")
    cleared = simulator.clear_queued_orders()
    return {"status": "cleared", "cleared_count": cleared, "queue_status": simulator.queue_status()}


@router.put("/orders/{task_id}")
async def update_order(task_id: int, req: OrderUpdateRequest):
    task = simulator.task_queue.get_by_id(task_id)
    if not task:
        raise HTTPException(404, f"Order #{task_id} not found")
    if req.priority_level:
        task.priority_level = req.priority_level
        if req.priority_level in ("high", "urgent"):
            simulator.task_queue.prioritize_task(task_id)
    if req.pickup_row is not None and req.pickup_col is not None:
        task.pickup_row, task.pickup_col = req.pickup_row, req.pickup_col
    if req.dropoff_row is not None and req.dropoff_col is not None:
        task.dropoff_row, task.dropoff_col = req.dropoff_row, req.dropoff_col
    return {"status": "updated", "order": task.to_dict()}


@router.delete("/orders/{task_id}")
async def cancel_order(task_id: int):
    task = simulator.task_queue.get_by_id(task_id)
    if not task:
        raise HTTPException(404, f"Order #{task_id} not found")
    if task.status in (TaskStatus.PENDING, TaskStatus.ASSIGNED):
        inventory_manager.release_reservation(task.product_id, task.quantity, f"cancelled:{task.order_code}")
    task.status = TaskStatus.FAILED
    if task.assigned_robot_id:
        rob = next((r for r in simulator.robots if r.robot_id == task.assigned_robot_id), None)
        if rob and rob.task_id == task.task_id:
            rob.task_id = None
            rob.path = []
            rob.goal = None
            rob.carrying_task = False
            rob.state = rob.state.IDLE
    return {"status": "cancelled", "task_id": task_id}


@router.get("/orders/export/csv", response_class=PlainTextResponse)
async def export_orders_csv():
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["order_code", "task_id", "product_id", "quantity", "weight_kg", "priority_level", "status", "pickup_row", "pickup_col", "dropoff_row", "dropoff_col", "assigned_robot_id", "completion_time"])
    for t in simulator.task_queue.get_all():
        w.writerow([
            t.order_code, t.task_id, t.product_id or "", t.quantity, t.weight_kg,
            t.priority_level, t.status.value, t.pickup_row, t.pickup_col,
            t.dropoff_row, t.dropoff_col, t.assigned_robot_id or "", t.completion_time or "",
        ])
    return buf.getvalue()


@router.post("/orders/import/csv")
async def import_orders_csv(payload: CsvPayload):
    ensure_operations_wired(simulator)
    reader = csv.DictReader(io.StringIO(payload.csv_text))
    storage = simulator.grid.find_cells(CellType.STORAGE)
    dropoffs = simulator.grid.find_cells(CellType.DROPOFF)
    imported = 0
    for row in reader:
        pr = int(row.get("pickup_row") or (storage[0][0] if storage else 2))
        pc = int(row.get("pickup_col") or (storage[0][1] if storage else 4))
        dr = int(row.get("dropoff_row") or (dropoffs[0][0] if dropoffs else 18))
        dc = int(row.get("dropoff_col") or (dropoffs[0][1] if dropoffs else 4))
        prio = row.get("priority_level", "normal").strip().lower()
        if prio not in ("low", "normal", "high", "urgent"):
            prio = "normal"
        qty = int(row.get("quantity") or 1)
        weight = float(row.get("weight_kg") or 2.0)
        pid = row.get("product_id") or None
        simulator.task_queue.create_task(
            pickup_row=pr, pickup_col=pc, dropoff_row=dr, dropoff_col=dc,
            created_tick=simulator.tick, priority=prio in ("high", "urgent"),
            priority_level=prio, quantity=qty, weight_kg=weight, product_id=pid,
        )
        if pid:
            inventory_manager.reserve_for_order(pid, qty, f"CSV-{imported + 1}")
        imported += 1
    return {"status": "imported", "count": imported}


# ---------------------------------------------------------------------------
# Inventory endpoints
# ---------------------------------------------------------------------------

@router.get("/inventory")
async def list_inventory(search: str = "", category: str = "", low_stock_only: bool = False):
    ensure_operations_wired(simulator)
    items = inventory_manager.list_items(search=search, category=category, low_stock_only=low_stock_only)
    all_items = list(inventory_manager.items.values())
    return {
        "items": items,
        "summary": {
            "total_skus": len(all_items),
            "total_available": sum(i.available_stock for i in all_items),
            "total_reserved": sum(i.reserved_stock for i in all_items),
            "low_stock_count": sum(1 for i in all_items if i.low_stock),
        },
    }


@router.post("/inventory")
async def upsert_inventory(req: InventoryUpsertRequest):
    ensure_operations_wired(simulator)
    item = inventory_manager.upsert_item(req.model_dump())
    return {"status": "saved", "item": item.to_dict()}


@router.post("/inventory/{product_id}/replenish")
async def replenish_inventory(product_id: str, req: ReplenishRequest):
    ensure_operations_wired(simulator)
    item = inventory_manager.replenish(product_id, req.quantity)
    if not item:
        raise HTTPException(404, f"Product {product_id} not found")
    return {"status": "replenished", "item": item.to_dict()}


@router.get("/inventory/export/csv", response_class=PlainTextResponse)
async def export_inventory_csv():
    ensure_operations_wired(simulator)
    return inventory_manager.export_csv()


@router.post("/inventory/import/csv")
async def import_inventory_csv(payload: CsvPayload):
    ensure_operations_wired(simulator)
    cnt = inventory_manager.import_csv(payload.csv_text)
    return {"status": "imported", "count": cnt}


# ---------------------------------------------------------------------------
# Battery & Allocation Strategy Comparison
# ---------------------------------------------------------------------------

@router.get("/battery")
async def get_battery_analytics():
    robots = [r.to_dict() for r in simulator.robots]
    total_energy = round(sum(r["energy_consumed_wh"] for r in robots), 2)
    avg_bat = round(sum(r["battery_pct"] for r in robots) / len(robots), 1) if robots else 100.0
    charging_pads = simulator.grid.find_cells(CellType.CHARGING) if simulator.grid else []
    return {
        "robots": robots,
        "charging_stations": [
            {
                "row": r,
                "col": c,
                "disabled": (r, c) in simulator.disabled_chargers,
                "occupied_by": next((rb.robot_id for rb in simulator.robots if rb.row == r and rb.col == c and rb.state.value == "charging"), None),
                "queued_count": sum(1 for rb in simulator.robots if rb.charging_target == (r, c)),
            }
            for r, c in charging_pads
        ],
        "summary": {
            "total_energy_wh": total_energy,
            "avg_battery_pct": avg_bat,
            "charging_count": sum(1 for r in robots if r["state"] == "charging"),
            "low_battery_count": sum(1 for r in robots if r["battery_pct"] <= simulator.config.low_battery_threshold),
            "threshold_pct": simulator.config.low_battery_threshold,
            "charging_speed_pct": simulator.config.charging_speed_pct,
        },
    }


@router.post("/compare-allocations")
async def compare_allocation_strategies(req: CompareAllocationsRequest):
    valid = [s for s in req.strategies if s in ALLOCATION_STRATEGIES]
    if not valid:
        raise HTTPException(400, "No valid allocation strategies selected.")

    results = []
    for strat in valid:
        sim = Simulator()
        cfg = SimConfig(
            num_robots=req.num_robots,
            planner="astar",
            coordination="swarm",
            allocation=strat,
            task_rate=0.45,
            auto_assign_tasks=True,
            seed=req.seed,
            map_preset=req.map_preset,
        )
        sim.configure(cfg)
        sim.reset()
        for _ in range(req.max_ticks):
            sim._tick_once()
        st = sim.get_state()
        m = st["metrics"]
        results.append({
            "strategy": strat,
            "tasks_completed": m["tasks_completed"],
            "throughput": m["throughput"],
            "avg_completion_time": m["avg_completion_time"],
            "total_distance": m["total_distance"],
            "total_wait_ticks": m["total_wait_ticks"],
            "total_energy_wh": m["total_energy_wh"],
            "collision_count": m["collision_count"],
        })

    return {
        "map_preset": req.map_preset,
        "num_robots": req.num_robots,
        "seed": req.seed,
        "max_ticks": req.max_ticks,
        "results": results,
    }
