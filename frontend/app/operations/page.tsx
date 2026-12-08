'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { api } from '../../lib/api';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import {
  Package,
  ClipboardList,
  BatteryCharging,
  Cpu,
  Zap,
  Download,
  Upload,
  AlertTriangle,
  Plus,
  Play,
} from 'lucide-react';
import clsx from 'clsx';

type Tab = 'orders' | 'inventory' | 'battery' | 'allocation';

const ALL_STRATEGIES = [
  'nearest',
  'fcfs',
  'round_robin',
  'hungarian',
  'priority',
  'battery_aware',
  'congestion_aware',
  'cost_optimized',
];

export default function OperationsPage() {
  const [tab, setTab] = useState<Tab>('orders');
  const [ordersData, setOrdersData] = useState<{ orders: any[]; analytics: any }>({ orders: [], analytics: {} });
  const [invData, setInvData] = useState<{ items: any[]; summary: any }>({ items: [], summary: {} });
  const [batData, setBatData] = useState<{ robots: any[]; charging_stations: any[]; summary: any }>({
    robots: [],
    charging_stations: [],
    summary: {},
  });

  // Order creation form
  const [newOrder, setNewOrder] = useState({
    product_id: 'SKU-101',
    quantity: 1,
    priority_level: 'normal',
  });
  const [bulkCount, setBulkCount] = useState(5);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Inventory filters & form
  const [invSearch, setInvSearch] = useState('');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [newSku, setNewSku] = useState({
    product_id: '',
    name: '',
    category: 'Robotics',
    available_stock: 40,
    weight_kg: 2.5,
  });

  // Allocation compare
  const [selectedStrategies, setSelectedStrategies] = useState<string[]>([
    'nearest',
    'hungarian',
    'priority',
    'battery_aware',
    'congestion_aware',
    'cost_optimized',
  ]);
  const [allocPreset, setAllocPreset] = useState('warehouse');
  const [allocRobots, setAllocRobots] = useState(8);
  const [allocSeed, setAllocSeed] = useState(42);
  const [allocResults, setAllocResults] = useState<any[] | null>(null);
  const [comparingAlloc, setComparingAlloc] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [o, inv, bat] = await Promise.all([
        api.getOrders(),
        api.getInventory(invSearch, '', lowStockOnly),
        api.getBatteryAnalytics(),
      ]);
      setOrdersData(o);
      setInvData(inv);
      setBatData(bat);
    } catch {
      // ignore if backend waking
    }
  }, [invSearch, lowStockOnly]);

  useEffect(() => {
    loadAll();
    const id = setInterval(loadAll, 3000);
    return () => clearInterval(id);
  }, [loadAll]);

  const notify = (msg: string) => {
    setStatusMsg(msg);
    setTimeout(() => setStatusMsg(null), 3500);
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res: any = await api.createOrder(newOrder);
      notify(`Created ${res.order?.order_code || 'order'}`);
      loadAll();
    } catch (err: any) {
      notify(err.message || 'Failed to create order');
    }
  };

  const handleBulkOrders = async () => {
    try {
      await api.createBulkOrders(bulkCount);
      notify(`Created ${bulkCount} bulk warehouse orders`);
      loadAll();
    } catch (err: any) {
      notify(err.message || 'Bulk order failed');
    }
  };

  const handleExportCsv = async (kind: 'orders' | 'inventory') => {
    const csv = kind === 'orders' ? await api.exportOrdersCsv() : await api.exportInventoryCsv();
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `wareswarm_${kind}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportCsv = async (kind: 'orders' | 'inventory', e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    if (kind === 'orders') await api.importOrdersCsv(text);
    else await api.importInventoryCsv(text);
    notify(`Imported ${kind} CSV`);
    e.target.value = '';
    loadAll();
  };

  const handleUpsertSku = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSku.product_id.trim() || !newSku.name.trim()) return;
    await api.upsertInventory(newSku);
    notify(`Saved ${newSku.product_id}`);
    setNewSku({ product_id: '', name: '', category: 'Robotics', available_stock: 40, weight_kg: 2.5 });
    loadAll();
  };

  const handleCompareAllocations = async () => {
    setComparingAlloc(true);
    try {
      const res = await api.compareAllocations({
        strategies: selectedStrategies,
        map_preset: allocPreset,
        num_robots: allocRobots,
        seed: allocSeed,
        max_ticks: 140,
      });
      setAllocResults(res.results);
    } catch (err: any) {
      notify(err.message || 'Comparison failed');
    } finally {
      setComparingAlloc(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-subtle pb-4">
        <div>
          <h1 className="text-2xl font-semibold text-ink tracking-tight">Warehouse operations</h1>
          <p className="text-xs text-muted mt-1">
            Order fulfilment, SKU inventory sync, robot battery/charging stations, and task allocation benchmarks.
          </p>
        </div>

        <div className="flex flex-wrap gap-1 bg-surface border border-subtle p-1 rounded text-xs">
          {([
            ['orders', 'Orders', Package],
            ['inventory', 'Inventory', ClipboardList],
            ['battery', 'Fleet & battery', BatteryCharging],
            ['allocation', 'Task allocation lab', Cpu],
          ] as Array<[Tab, string, React.ElementType]>).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={clsx(
                'flex items-center gap-1.5 px-3 py-1.5 rounded font-medium transition-colors',
                tab === id ? 'bg-accent text-white' : 'text-muted hover:text-ink'
              )}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>
      </div>

      {statusMsg && (
        <div className="bg-accent/10 border border-accent/30 text-accent text-xs px-4 py-2 rounded">
          {statusMsg}
        </div>
      )}

      {/* ==================== TAB 1: ORDERS ==================== */}
      {tab === 'orders' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {[
              ['Total orders', ordersData.analytics.total ?? 0, 'text-ink'],
              ['Pending', ordersData.analytics.pending ?? 0, 'text-warning'],
              ['In progress', (ordersData.analytics.assigned ?? 0) + (ordersData.analytics.in_flight ?? 0), 'text-accent'],
              ['Completed', ordersData.analytics.done ?? 0, 'text-success'],
              ['Avg fulfilment', `${ordersData.analytics.avg_fulfilment_ticks ?? 0}t`, 'text-ink'],
            ].map(([lbl, val, cls]) => (
              <div key={String(lbl)} className="bg-surface border border-subtle rounded p-3">
                <span className="text-[11px] text-muted block">{lbl}</span>
                <span className={`text-xl font-semibold font-mono ${cls}`}>{val}</span>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <form onSubmit={handleCreateOrder} className="bg-surface border border-subtle rounded p-4 space-y-3">
              <h2 className="text-sm font-semibold text-ink">Create warehouse order</h2>
              <div>
                <label className="text-[11px] text-muted block mb-1">Product SKU</label>
                <select
                  value={newOrder.product_id}
                  onChange={(e) => setNewOrder((p) => ({ ...p, product_id: e.target.value }))}
                  className="w-full bg-surface-2 text-ink text-xs rounded px-2.5 py-1.5 border border-subtle"
                >
                  {invData.items.map((it) => (
                    <option key={it.product_id} value={it.product_id}>
                      {it.product_id} — {it.name} ({it.available_stock} avail)
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] text-muted block mb-1">Quantity</label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={newOrder.quantity}
                    onChange={(e) => setNewOrder((p) => ({ ...p, quantity: Number(e.target.value) }))}
                    className="w-full bg-surface-2 text-ink text-xs rounded px-2.5 py-1.5 border border-subtle"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-muted block mb-1">Priority</label>
                  <select
                    value={newOrder.priority_level}
                    onChange={(e) => setNewOrder((p) => ({ ...p, priority_level: e.target.value }))}
                    className="w-full bg-surface-2 text-ink text-xs rounded px-2.5 py-1.5 border border-subtle"
                  >
                    <option value="low">Low</option>
                    <option value="normal">Normal</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>
              </div>
              <button type="submit" className="w-full flex items-center justify-center gap-1.5 py-2 bg-accent hover:bg-blue-500 text-white text-xs font-medium rounded">
                <Plus className="w-3.5 h-3.5" />
                Dispatch order
              </button>
            </form>

            <div className="bg-surface border border-subtle rounded p-4 space-y-3 lg:col-span-2 flex flex-col justify-between">
              <div>
                <h2 className="text-sm font-semibold text-ink mb-2">Bulk orders & CSV sync</h2>
                <p className="text-xs text-muted mb-3">
                  Generate randomized multi-SKU orders or import/export CSV queues directly into the active Simulator.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={bulkCount}
                  onChange={(e) => setBulkCount(Number(e.target.value))}
                  className="w-20 bg-surface-2 text-ink text-xs rounded px-2.5 py-2 border border-subtle font-mono"
                />
                <button
                  type="button"
                  onClick={handleBulkOrders}
                  className="flex items-center gap-1.5 px-3 py-2 bg-surface-2 hover:bg-surface border border-subtle text-ink text-xs font-medium rounded"
                >
                  <Zap className="w-3.5 h-3.5 text-accent" />
                  Generate bulk orders
                </button>
                <button
                  type="button"
                  onClick={() => handleExportCsv('orders')}
                  className="flex items-center gap-1.5 px-3 py-2 bg-surface-2 hover:bg-surface border border-subtle text-ink text-xs rounded"
                >
                  <Download className="w-3.5 h-3.5 text-muted" />
                  Export CSV
                </button>
                <label className="flex items-center gap-1.5 px-3 py-2 bg-surface-2 hover:bg-surface border border-subtle text-ink text-xs rounded cursor-pointer">
                  <Upload className="w-3.5 h-3.5 text-muted" />
                  Import CSV
                  <input type="file" accept=".csv" className="hidden" onChange={(e) => handleImportCsv('orders', e)} />
                </label>
              </div>
            </div>
          </div>

          <div className="bg-surface border border-subtle rounded overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-surface-2 text-gray-400 text-left border-b border-surface-2">
                  <th className="py-2.5 px-3">Order ID</th>
                  <th className="py-2.5 px-3">Product</th>
                  <th className="py-2.5 px-3">Qty / Weight</th>
                  <th className="py-2.5 px-3">Pickup → Dropoff</th>
                  <th className="py-2.5 px-3">Priority</th>
                  <th className="py-2.5 px-3">Robot</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-2">
                {ordersData.orders.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-6 text-center text-gray-500">
                      No orders in queue yet. Create an order or start the simulator with Auto-Assign.
                    </td>
                  </tr>
                )}
                {ordersData.orders.map((o) => (
                  <tr key={o.task_id} className="hover:bg-surface-2/40">
                    <td className="py-2 px-3 font-mono font-bold text-white">{o.order_code || `ORD-${o.task_id}`}</td>
                    <td className="py-2 px-3 text-gray-300">{o.product_name || o.product_id || 'Standard Parcel'}</td>
                    <td className="py-2 px-3 font-mono text-gray-300">{o.quantity ?? 1} · {o.weight_kg ?? 2}kg</td>
                    <td className="py-2 px-3 font-mono text-gray-400">
                      P({o.pickup?.[0]},{o.pickup?.[1]}) → D({o.dropoff?.[0]},{o.dropoff?.[1]})
                    </td>
                    <td className="py-2 px-3 uppercase font-bold">
                      <span className={clsx(
                        'px-1.5 py-0.5 rounded text-[10px]',
                        o.priority_level === 'urgent' ? 'bg-rose-950 text-rose-300' :
                        o.priority_level === 'high' ? 'bg-amber-950 text-amber-300' :
                        'bg-gray-800 text-gray-300'
                      )}>
                        {o.priority_level || 'normal'}
                      </span>
                    </td>
                    <td className="py-2 px-3 font-mono text-sky-400">{o.assigned_robot_id ? `R${o.assigned_robot_id}` : '—'}</td>
                    <td className="py-2 px-3 uppercase font-bold text-[10px]">{o.status}</td>
                    <td className="py-2 px-3">
                      <button
                        type="button"
                        onClick={async () => {
                          await api.deleteOrder(o.task_id);
                          loadAll();
                        }}
                        className="text-rose-400 hover:underline text-[11px]"
                      >
                        Cancel
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: INVENTORY ==================== */}
      {tab === 'inventory' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-surface border border-subtle rounded p-3">
              <span className="text-[11px] text-muted block">Total SKUs</span>
              <span className="text-xl font-semibold font-mono text-ink">{invData.summary.total_skus ?? 0}</span>
            </div>
            <div className="bg-surface border border-subtle rounded p-3">
              <span className="text-[11px] text-muted block">Available units</span>
              <span className="text-xl font-semibold font-mono text-success">{invData.summary.total_available ?? 0}</span>
            </div>
            <div className="bg-surface border border-subtle rounded p-3">
              <span className="text-[11px] text-muted block">Reserved in orders</span>
              <span className="text-xl font-semibold font-mono text-accent">{invData.summary.total_reserved ?? 0}</span>
            </div>
            <div className="bg-surface border border-subtle rounded p-3">
              <span className="text-[11px] text-muted block">Low-stock alerts</span>
              <span className="text-xl font-semibold font-mono text-danger">{invData.summary.low_stock_count ?? 0}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 bg-surface border border-subtle rounded p-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                placeholder="Search SKU, name, category..."
                value={invSearch}
                onChange={(e) => setInvSearch(e.target.value)}
                className="bg-surface-2 text-ink text-xs rounded px-3 py-1.5 border border-subtle w-56"
              />
              <label className="flex items-center gap-1.5 text-xs text-muted cursor-pointer">
                <input type="checkbox" checked={lowStockOnly} onChange={(e) => setLowStockOnly(e.target.checked)} className="accent-danger" />
                Low stock only
              </label>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => handleExportCsv('inventory')} className="flex items-center gap-1.5 px-3 py-1.5 bg-surface-2 border border-subtle text-xs text-ink rounded">
                <Download className="w-3.5 h-3.5 text-muted" />
                Export CSV
              </button>
              <label className="flex items-center gap-1.5 px-3 py-1.5 bg-surface-2 border border-subtle text-xs text-ink rounded cursor-pointer">
                <Upload className="w-3.5 h-3.5 text-muted" />
                Import CSV
                <input type="file" accept=".csv" className="hidden" onChange={(e) => handleImportCsv('inventory', e)} />
              </label>
            </div>
          </div>

          <form onSubmit={handleUpsertSku} className="grid grid-cols-2 sm:grid-cols-6 gap-2 bg-surface border border-subtle rounded p-3 text-xs">
            <input placeholder="SKU ID (e.g. SKU-111)" value={newSku.product_id} onChange={(e) => setNewSku((p) => ({ ...p, product_id: e.target.value }))} className="bg-surface-2 text-ink px-2.5 py-1.5 rounded border border-subtle" />
            <input placeholder="Product name" value={newSku.name} onChange={(e) => setNewSku((p) => ({ ...p, name: e.target.value }))} className="bg-surface-2 text-ink px-2.5 py-1.5 rounded border border-subtle sm:col-span-2" />
            <input placeholder="Category" value={newSku.category} onChange={(e) => setNewSku((p) => ({ ...p, category: e.target.value }))} className="bg-surface-2 text-ink px-2.5 py-1.5 rounded border border-subtle" />
            <input type="number" placeholder="Stock" value={newSku.available_stock} onChange={(e) => setNewSku((p) => ({ ...p, available_stock: Number(e.target.value) }))} className="bg-surface-2 text-ink px-2.5 py-1.5 rounded border border-subtle" />
            <button type="submit" className="flex items-center justify-center gap-1 bg-accent hover:bg-blue-500 text-white font-medium rounded px-3 py-1.5">
              <Plus className="w-3.5 h-3.5" />
              Add / update SKU
            </button>
          </form>

          <div className="bg-surface border border-subtle rounded overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-surface-2 text-muted text-left border-b border-subtle">
                  <th className="py-2.5 px-3">SKU</th>
                  <th className="py-2.5 px-3">Name</th>
                  <th className="py-2.5 px-3">Category</th>
                  <th className="py-2.5 px-3">Shelf</th>
                  <th className="py-2.5 px-3">Available</th>
                  <th className="py-2.5 px-3">Reserved</th>
                  <th className="py-2.5 px-3">Weight</th>
                  <th className="py-2.5 px-3">Replenish</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle">
                {invData.items.map((it) => (
                  <tr key={it.product_id} className="hover:bg-surface-2/40">
                    <td className="py-2 px-3 font-mono font-semibold text-ink">{it.product_id}</td>
                    <td className="py-2 px-3 text-ink">{it.name}</td>
                    <td className="py-2 px-3 text-muted">{it.category}</td>
                    <td className="py-2 px-3 font-mono text-muted">({it.shelf_row}, {it.shelf_col})</td>
                    <td className={clsx('py-2 px-3 font-mono font-semibold', it.low_stock ? 'text-danger' : 'text-success')}>
                      <span className="inline-flex items-center gap-1">
                        {it.available_stock}
                        {it.low_stock && <AlertTriangle className="w-3 h-3" />}
                      </span>
                    </td>
                    <td className="py-2 px-3 font-mono text-accent">{it.reserved_stock}</td>
                    <td className="py-2 px-3 font-mono text-muted">{it.weight_kg} kg</td>
                    <td className="py-2 px-3">
                      <button
                        type="button"
                        onClick={async () => {
                          await api.replenishInventory(it.product_id, 25);
                          loadAll();
                        }}
                        className="px-2 py-1 rounded bg-emerald-950/60 hover:bg-emerald-900 border border-emerald-700 text-emerald-300 font-semibold"
                      >
                        +25 Units
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: FLEET & BATTERY ==================== */}
      {tab === 'battery' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="bg-surface border border-subtle rounded p-3">
              <span className="text-[11px] text-muted block">Avg fleet battery</span>
              <span className="text-xl font-semibold font-mono text-success">{batData.summary.avg_battery_pct ?? 100}%</span>
            </div>
            <div className="bg-surface border border-subtle rounded p-3">
              <span className="text-[11px] text-muted block">Total energy used</span>
              <span className="text-xl font-semibold font-mono text-accent">{batData.summary.total_energy_wh ?? 0} Wh</span>
            </div>
            <div className="bg-surface border border-subtle rounded p-3">
              <span className="text-[11px] text-muted block">Charging now</span>
              <span className="text-xl font-semibold font-mono text-ink">{batData.summary.charging_count ?? 0}</span>
            </div>
            <div className="bg-surface border border-subtle rounded p-3">
              <span className="text-[11px] text-muted block">Low battery</span>
              <span className="text-xl font-semibold font-mono text-danger">{batData.summary.low_battery_count ?? 0}</span>
            </div>
            <div className="bg-surface border border-subtle rounded p-3">
              <span className="text-[11px] text-muted block">Charging stations</span>
              <span className="text-xl font-semibold font-mono text-ink">{batData.charging_stations.length}</span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-surface border border-subtle rounded p-4 space-y-2.5">
              <h3 className="text-sm font-semibold text-ink">Individual robot battery health</h3>
              <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                {batData.robots.map((r) => (
                  <div key={r.id} className="bg-surface-2/60 border border-subtle rounded p-2.5 text-xs">
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-medium text-ink">{r.name || `AGV-${r.id}`} · <span className="text-muted uppercase font-mono">{r.state}</span></span>
                      <span className="font-mono font-medium text-success">{r.battery_pct}% · {r.energy_consumed_wh} Wh</span>
                    </div>
                    <div className="w-full h-1.5 bg-surface-2 rounded-full overflow-hidden">
                      <div
                        className={clsx('h-full', r.battery_pct > 50 ? 'bg-success' : r.battery_pct > 20 ? 'bg-warning' : 'bg-danger')}
                        style={{ width: `${r.battery_pct}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-surface border border-subtle rounded p-4 space-y-2.5">
              <h3 className="text-sm font-semibold text-ink">Charging station availability & queues</h3>
              <div className="grid grid-cols-2 gap-2 max-h-80 overflow-y-auto">
                {batData.charging_stations.map((st, idx) => (
                  <div key={idx} className="bg-surface-2/60 border border-subtle rounded p-2.5 text-xs">
                    <div className="font-mono font-semibold text-ink">Pad ({st.row}, {st.col})</div>
                    <div className="text-[11px] text-muted flex items-center gap-1.5 mt-0.5">
                      <span className={clsx('w-1.5 h-1.5 rounded-full', st.disabled ? 'bg-danger' : st.occupied_by ? 'bg-warning' : 'bg-success')} />
                      {st.disabled ? 'Disabled' : st.occupied_by ? `Charging R${st.occupied_by}` : 'Available'}
                    </div>
                    <div className="text-[10px] text-muted font-mono">Queue: {st.queued_count}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 4: AI TASK ALLOCATION BENCHMARK ==================== */}
      {tab === 'allocation' && (
        <div className="space-y-5">
          <div className="bg-surface border border-subtle rounded p-5 space-y-4">
            <h2 className="text-base font-semibold text-ink">Compare task allocation strategies</h2>
            <div className="flex flex-wrap gap-2">
              {ALL_STRATEGIES.map((s) => {
                const checked = selectedStrategies.includes(s);
                return (
                  <label key={s} className={clsx('px-3 py-1.5 rounded border text-xs cursor-pointer font-medium', checked ? 'bg-accent/15 border-accent text-accent' : 'bg-surface-2 border-subtle text-muted')}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedStrategies((prev) =>
                          prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]
                        )
                      }
                      className="mr-1.5 accent-accent"
                    />
                    {s.replace(/_/g, ' ')}
                  </label>
                );
              })}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-end">
              <div>
                <label className="text-[11px] text-muted block mb-1">Map preset</label>
                <select value={allocPreset} onChange={(e) => setAllocPreset(e.target.value)} className="w-full bg-surface-2 text-ink text-xs rounded px-2.5 py-1.5 border border-subtle">
                  <option value="warehouse">Warehouse</option>
                  <option value="congested">Congested</option>
                  <option value="open_floor">Open floor</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] text-muted block mb-1">Robots</label>
                <input type="number" min={2} max={30} value={allocRobots} onChange={(e) => setAllocRobots(Number(e.target.value))} className="w-full bg-surface-2 text-ink text-xs rounded px-2.5 py-1.5 border border-subtle font-mono" />
              </div>
              <div>
                <label className="text-[11px] text-muted block mb-1">Seed</label>
                <input type="number" value={allocSeed} onChange={(e) => setAllocSeed(Number(e.target.value))} className="w-full bg-surface-2 text-ink text-xs rounded px-2.5 py-1.5 border border-subtle font-mono" />
              </div>
              <button
                type="button"
                onClick={handleCompareAllocations}
                disabled={comparingAlloc || selectedStrategies.length === 0}
                className="flex items-center justify-center gap-1.5 px-4 py-2 bg-accent hover:bg-blue-500 text-white text-xs font-medium rounded disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                {comparingAlloc ? 'Running benchmark...' : 'Run allocation comparison'}
              </button>
            </div>
          </div>

          {allocResults && (
            <div className="space-y-5">
              <div className="bg-surface border border-subtle rounded overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-surface-2 text-muted text-left border-b border-subtle">
                      <th className="py-2.5 px-3">Strategy</th>
                      <th className="py-2.5 px-3">Tasks completed</th>
                      <th className="py-2.5 px-3">Throughput (/100t)</th>
                      <th className="py-2.5 px-3">Avg fulfilment</th>
                      <th className="py-2.5 px-3">Wait ticks</th>
                      <th className="py-2.5 px-3">Distance</th>
                      <th className="py-2.5 px-3">Energy (Wh)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-subtle font-mono">
                    {allocResults.map((r) => (
                      <tr key={r.strategy}>
                        <td className="py-2 px-3 font-sans font-medium text-ink capitalize">{r.strategy.replace(/_/g, ' ')}</td>
                        <td className="py-2 px-3 text-success font-semibold">{r.tasks_completed}</td>
                        <td className="py-2 px-3 text-accent">{r.throughput}</td>
                        <td className="py-2 px-3 text-ink">{r.avg_completion_time}t</td>
                        <td className="py-2 px-3 text-warning">{r.total_wait_ticks}</td>
                        <td className="py-2 px-3 text-muted">{r.total_distance}</td>
                        <td className="py-2 px-3 text-ink">{r.total_energy_wh}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="bg-surface border border-subtle rounded p-4">
                <ResponsiveContainer width="100%" height={260}>
                  <BarChart data={allocResults}>
                    <XAxis dataKey="strategy" tick={{ fill: '#9ca3af', fontSize: 10 }} />
                    <YAxis tick={{ fill: '#9ca3af', fontSize: 11 }} />
                    <Tooltip contentStyle={{ background: 'var(--surface)', border: '1px solid var(--border-subtle)', color: 'var(--text-main)', borderRadius: 8, fontSize: 12 }} />
                    <Legend />
                    <Bar dataKey="tasks_completed" fill="#10b981" name="Tasks Completed" />
                    <Bar dataKey="throughput" fill="#38bdf8" name="Throughput" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
