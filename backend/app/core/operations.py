"""
operations.py - Warehouse Inventory & Order Management Engine.

Integrates simulated SKU inventory, stock reservation/deduction, low-stock alerts,
and warehouse order lifecycle directly with the Simulator's TaskQueue.
"""

from __future__ import annotations
import csv
import io
import random
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import TYPE_CHECKING

from app.core.grid import CellType
from app.core.task import Task, TaskStatus

if TYPE_CHECKING:
    from app.core.simulator import Simulator


DEFAULT_CATALOG = [
    ("SKU-101", "Lithium Sensor Pack", "Electronics", 120, 1.8),
    ("SKU-102", "Servo Motor Unit", "Robotics", 85, 4.2),
    ("SKU-103", "Optical Barcode Scanner", "Electronics", 60, 0.9),
    ("SKU-104", "Aluminum Extrusion Kit", "Hardware", 45, 7.5),
    ("SKU-105", "Industrial Relay Box", "Electrical", 95, 2.4),
    ("SKU-106", "Carbon Fiber Gripper", "Robotics", 30, 3.1),
    ("SKU-107", "Thermal Label Roll (24x)", "Packaging", 200, 1.5),
    ("SKU-108", "LiDAR Telemetry Module", "Sensors", 24, 2.1),
    ("SKU-109", "Heavy Duty Caster Set", "Hardware", 55, 6.0),
    ("SKU-110", "Power Distribution Bus", "Electrical", 40, 3.8),
]


@dataclass
class InventoryItem:
    product_id: str
    name: str
    category: str
    shelf_row: int
    shelf_col: int
    available_stock: int
    reserved_stock: int = 0
    weight_kg: float = 2.0
    low_stock_threshold: int = 20
    movements: list[dict] = field(default_factory=list)

    @property
    def low_stock(self) -> bool:
        return self.available_stock <= self.low_stock_threshold

    def to_dict(self) -> dict:
        return {
            "product_id": self.product_id,
            "name": self.name,
            "category": self.category,
            "shelf_row": self.shelf_row,
            "shelf_col": self.shelf_col,
            "available_stock": self.available_stock,
            "reserved_stock": self.reserved_stock,
            "weight_kg": self.weight_kg,
            "low_stock_threshold": self.low_stock_threshold,
            "low_stock": self.low_stock,
            "movements": self.movements[-15:],
        }


class InventoryManager:
    """Manages warehouse SKU stock levels, reservations, and stock movements."""

    def __init__(self) -> None:
        self.items: dict[str, InventoryItem] = {}

    def seed_from_grid(self, storage_cells: list[tuple[int, int]]) -> None:
        if self.items:
            return
        if not storage_cells:
            storage_cells = [(2, 4)]
        for i, (pid, name, cat, stock, weight) in enumerate(DEFAULT_CATALOG):
            sr, sc = storage_cells[i % len(storage_cells)]
            self.items[pid] = InventoryItem(
                product_id=pid,
                name=name,
                category=cat,
                shelf_row=sr,
                shelf_col=sc,
                available_stock=stock,
                reserved_stock=0,
                weight_kg=weight,
                low_stock_threshold=25,
                movements=[{
                    "timestamp": datetime.now(timezone.utc).strftime("%H:%M:%S"),
                    "delta": stock,
                    "reason": "initial_stock",
                }],
            )

    def list_items(self, search: str = "", category: str = "", low_stock_only: bool = False) -> list[dict]:
        out = []
        q = search.strip().lower()
        for item in self.items.values():
            if q and q not in item.product_id.lower() and q not in item.name.lower() and q not in item.category.lower():
                continue
            if category and item.category.lower() != category.lower():
                continue
            if low_stock_only and not item.low_stock:
                continue
            out.append(item.to_dict())
        return out

    def upsert_item(self, data: dict) -> InventoryItem:
        pid = str(data["product_id"]).strip()
        existing = self.items.get(pid)
        if existing:
            existing.name = str(data.get("name", existing.name))
            existing.category = str(data.get("category", existing.category))
            existing.shelf_row = int(data.get("shelf_row", existing.shelf_row))
            existing.shelf_col = int(data.get("shelf_col", existing.shelf_col))
            existing.available_stock = max(0, int(data.get("available_stock", existing.available_stock)))
            existing.weight_kg = max(0.1, float(data.get("weight_kg", existing.weight_kg)))
            existing.low_stock_threshold = max(0, int(data.get("low_stock_threshold", existing.low_stock_threshold)))
            return existing

        item = InventoryItem(
            product_id=pid,
            name=str(data["name"]),
            category=str(data.get("category", "General")),
            shelf_row=int(data.get("shelf_row", 2)),
            shelf_col=int(data.get("shelf_col", 4)),
            available_stock=max(0, int(data.get("available_stock", 50))),
            weight_kg=max(0.1, float(data.get("weight_kg", 2.0))),
            low_stock_threshold=max(0, int(data.get("low_stock_threshold", 20))),
            movements=[{
                "timestamp": datetime.now(timezone.utc).strftime("%H:%M:%S"),
                "delta": int(data.get("available_stock", 50)),
                "reason": "created",
            }],
        )
        self.items[pid] = item
        return item

    def reserve_for_order(self, product_id: str, qty: int, order_code: str) -> InventoryItem | None:
        item = self.items.get(product_id)
        if not item:
            return None
        actual = min(qty, item.available_stock)
        if actual > 0:
            item.available_stock -= actual
            item.reserved_stock += actual
            item.movements.append({
                "timestamp": datetime.now(timezone.utc).strftime("%H:%M:%S"),
                "delta": -actual,
                "reason": f"reserved:{order_code}",
            })
        return item

    def release_reservation(self, product_id: str | None, qty: int, reason: str) -> None:
        if not product_id or product_id not in self.items:
            return
        item = self.items[product_id]
        actual = min(qty, item.reserved_stock)
        if actual > 0:
            item.reserved_stock -= actual
            item.available_stock += actual
            item.movements.append({
                "timestamp": datetime.now(timezone.utc).strftime("%H:%M:%S"),
                "delta": actual,
                "reason": reason,
            })

    def complete_order(self, task: Task) -> None:
        if not task.product_id or task.product_id not in self.items:
            return
        item = self.items[task.product_id]
        qty = min(task.quantity, item.reserved_stock)
        if qty > 0:
            item.reserved_stock -= qty
        else:
            deduct = min(task.quantity, item.available_stock)
            item.available_stock -= deduct
        item.movements.append({
            "timestamp": datetime.now(timezone.utc).strftime("%H:%M:%S"),
            "delta": -task.quantity,
            "reason": f"fulfilled:{task.order_code}",
        })

    def replenish(self, product_id: str, qty: int) -> InventoryItem | None:
        item = self.items.get(product_id)
        if not item:
            return None
        item.available_stock += max(1, qty)
        item.movements.append({
            "timestamp": datetime.now(timezone.utc).strftime("%H:%M:%S"),
            "delta": qty,
            "reason": "replenishment",
        })
        return item

    def export_csv(self) -> str:
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(["product_id", "name", "category", "shelf_row", "shelf_col", "available_stock", "reserved_stock", "weight_kg", "low_stock_threshold"])
        for it in self.items.values():
            writer.writerow([
                it.product_id, it.name, it.category, it.shelf_row, it.shelf_col,
                it.available_stock, it.reserved_stock, it.weight_kg, it.low_stock_threshold,
            ])
        return buf.getvalue()

    def import_csv(self, csv_text: str) -> int:
        reader = csv.DictReader(io.StringIO(csv_text))
        count = 0
        for row in reader:
            if not row.get("product_id") or not row.get("name"):
                continue
            self.upsert_item(row)
            count += 1
        return count


inventory_manager = InventoryManager()


def ensure_operations_wired(sim: "Simulator") -> None:
    """Seed inventory from current grid storage shelves and wire task completion hook."""
    storage_cells = sim.grid.find_cells(CellType.STORAGE) if sim.grid else []
    inventory_manager.seed_from_grid(storage_cells)
    if sim.on_task_completed_cb is None:
        sim.on_task_completed_cb = inventory_manager.complete_order
