'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { api } from '../../lib/api';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend } from 'recharts';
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
    deadline_ticks: 80,
  });
  const [bulkCount, setBulkCount] = useState(5);
  const [bulkPriority, setBulkPriority] = useState<string>('');
  const [bulkStartMode, setBulkStartMode] = useState<'queue' | 'when_each_free' | 'when_all_free'>('when_each_free');
  const [queueInfo, setQueueInfo] = useState<any>(null);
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
      if ((o as any)?.queue_status) setQueueInfo((o as any).queue_status);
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
      const res = await api.createBulkOrders(bulkCount, bulkPriority || undefined, bulkStartMode);
      if (res.queue_status) setQueueInfo(res.queue_status);
      const label =
        bulkStartMode === 'when_all_free'
          ? 'queued — will start automatically when all busy robots become free'
          : bulkStartMode === 'when_each_free'
          ? 'queued & dispatching to free robots'
          : 'staged in queue';
      notify(`Added ${bulkCount} bulk orders (${label})`);
      loadAll();
    } catch (err: any) {
      notify(err.message || 'Bulk order failed');
    }
  };

  const handleStartQueue = async (mode: 'when_each_free' | 'when_all_free') => {
    try {
      const res = await api.startOrderQueue(mode);
      setQueueInfo(res);
      notify(
        res.wait_for_robots_free
          ? `Waiting for ${res.busy_robots} busy robot(s) before starting queued orders`
          : `Queue active — dispatching orders as robots become free`
      );
      loadAll();
    } catch (err: any) {
      notify(err.message || 'Failed to start queued orders');
    }
  };

  const handleClearQueue = async () => {
    try {
      const res = await api.clearOrderQueue();
      setQueueInfo(res.queue_status);
      notify(`Cleared ${res.cleared_count} held orders from queue`);
      loadAll();
    } catch (err: any) {
      notify(err.message || 'Failed to clear queue');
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
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold text-white">Warehouse Operations</h1>
          <p className="text-xs text-gray-400 mt-1">
            Order fulfilment, SKU inventory sync, robot battery/charging stations, and AI task allocation benchmarks.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5 bg-surface border border-surface-2 p-1 rounded-xl text-xs">
          {([
            ['orders', '📦 Orders'],
            ['inventory', '📋 Inventory'],
            ['battery', '🔋 Fleet & Battery'],
            ['allocation', '🧠 Task Allocation Lab'],
          ] as Array<[Tab, string]>).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={clsx(
                'px-3 py-1.5 rounded-lg font-bold transition-colors',
                tab === id ? 'bg-accent text-white' : 'text-gray-400 hover:text-white'
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {statusMsg && (
        <div className="bg-blue-950/60 border border-blue-600 text-blue-200 text-xs px-4 py-2 rounded-xl">
          {statusMsg}
        </div>
      )}

      {/* ==================== TAB 1: ORDERS ==================== */}
      {tab === 'orders' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
            {[
              ['Total Orders', ordersData.analytics.total ?? 0, 'text-white'],
              ['Queued (Held)', ordersData.analytics.queued ?? 0, 'text-amber-300'],
              ['Pending Dispatch', ordersData.analytics.pending ?? 0, 'text-amber-400'],
              ['In Progress', (ordersData.analytics.assigned ?? 0) + (ordersData.analytics.in_flight ?? 0), 'text-sky-400'],
              ['Completed', ordersData.analytics.done ?? 0, 'text-emerald-400'],
              ['Avg Fulfilment', `${ordersData.analytics.avg_fulfilment_ticks ?? 0}t`, 'text-indigo-400'],
              [
                'Urgent SLA',
                `${ordersData.analytics.urgent_on_time_pct ?? 100}% (${ordersData.analytics.urgent_avg_delay ?? 0}t dly)`,
                'text-rose-400',
              ],
              [
                'Normal SLA',
                `${ordersData.analytics.normal_on_time_pct ?? 100}% (${ordersData.analytics.normal_avg_delay ?? 0}t dly)`,
                'text-cyan-400',
              ],
            ].map(([lbl, val, cls]) => (
              <div key={String(lbl)} className="bg-surface border border-surface-2 rounded-xl p-3">
                <span className="text-[11px] text-gray-400 block">{lbl}</span>
                <span className={`text-base sm:text-lg font-extrabold font-mono ${cls}`}>{val}</span>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <form onSubmit={handleCreateOrder} className="bg-surface border border-surface-2 rounded-xl p-4 space-y-3">
              <h2 className="text-sm font-bold text-white">Create Warehouse Order</h2>
              <div>
                <label className="text-[11px] text-gray-400 block mb-1">Product SKU</label>
                <select
                  value={newOrder.product_id}
                  onChange={(e) => setNewOrder((p) => ({ ...p, product_id: e.target.value }))}
                  className="w-full bg-surface-2 text-white text-xs rounded px-2.5 py-1.5 border border-gray-700"
                >
                  {invData.items.map((it) => (
                    <option key={it.product_id} value={it.product_id}>
                      {it.product_id} — {it.name} ({it.available_stock} avail)
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-[11px] text-gray-400 block mb-1">Quantity</label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={newOrder.quantity}
                    onChange={(e) => setNewOrder((p) => ({ ...p, quantity: Number(e.target.value) }))}
                    className="w-full bg-surface-2 text-white text-xs rounded px-2.5 py-1.5 border border-gray-700"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-gray-400 block mb-1">Priority</label>
                  <select
                    value={newOrder.priority_level}
                    onChange={(e) => {
                      const pr = e.target.value;
                      setNewOrder((p) => ({
                        ...p,
                        priority_level: pr,
                        deadline_ticks: pr === 'urgent' ? 40 : pr === 'high' ? 55 : 80,
                      }));
                    }}
                    className="w-full bg-surface-2 text-white text-xs rounded px-2.5 py-1.5 border border-gray-700"
                  >
                    <option value="low">Low</option>
                    <option value="normal">Normal</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-gray-400 block mb-1">SLA (ticks)</label>
                  <input
                    type="number"
                    min={15}
                    max={500}
                    value={newOrder.deadline_ticks}
                    onChange={(e) => setNewOrder((p) => ({ ...p, deadline_ticks: Number(e.target.value) }))}
                    className="w-full bg-surface-2 text-white text-xs rounded px-2.5 py-1.5 border border-gray-700 font-mono"
                  />
                </div>
              </div>
              <button type="submit" className="w-full py-2 bg-accent hover:bg-blue-500 text-white text-xs font-bold rounded-lg">
                + Dispatch Order
              </button>
            </form>

            <div className="bg-surface border border-surface-2 rounded-xl p-4 space-y-3 lg:col-span-2 flex flex-col justify-between">
              <div>
                <h2 className="text-sm font-bold text-white mb-2">Bulk Orders & CSV Sync</h2>
                <p className="text-xs text-gray-400 mb-3">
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
                  className="w-16 bg-surface-2 text-white text-xs rounded px-2.5 py-2 border border-gray-700 font-mono"
                  title="Order count"
                />
                <select
                  value={bulkPriority}
                  onChange={(e) => setBulkPriority(e.target.value)}
                  className="bg-surface-2 text-white text-xs rounded px-2.5 py-2 border border-gray-700"
                >
                  <option value="">Priority: Mixed</option>
                  <option value="normal">Priority: Normal</option>
                  <option value="high">Priority: High</option>
                  <option value="urgent">Priority: Urgent</option>
                  <option value="low">Priority: Low</option>
                </select>
                <select
                  value={bulkStartMode}
                  onChange={(e) => setBulkStartMode(e.target.value as any)}
                  className="bg-surface-2 text-white text-xs rounded px-2.5 py-2 border border-gray-700"
                >
                  <option value="when_each_free">Start as robots free up</option>
                  <option value="when_all_free">Wait until all robots free</option>
                  <option value="queue">Stage in queue (manual start)</option>
                </select>
                <button
                  type="button"
                  onClick={handleBulkOrders}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg"
                >
                  ⚡ Add Bulk Orders to Queue
                </button>
                <button
                  type="button"
                  onClick={() => handleStartQueue('when_each_free')}
                  className="px-3 py-2 bg-sky-700 hover:bg-sky-600 text-white text-xs font-bold rounded-lg"
                >
                  ▶ Start as Robots Free
                </button>
                <button
                  type="button"
                  onClick={() => handleStartQueue('when_all_free')}
                  className="px-3 py-2 bg-indigo-700 hover:bg-indigo-600 text-white text-xs font-bold rounded-lg"
                >
                  ⏳ Start After All Free
                </button>
                {(queueInfo?.queued_count ?? 0) > 0 && (
                  <button
                    type="button"
                    onClick={handleClearQueue}
                    className="px-3 py-2 bg-rose-950/70 hover:bg-rose-900 border border-rose-800 text-rose-300 text-xs font-semibold rounded-lg"
                  >
                    Clear Queue ({queueInfo?.queued_count})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleExportCsv('orders')}
                  className="px-3 py-2 bg-surface-2 hover:bg-gray-700 border border-gray-700 text-gray-200 text-xs rounded-lg"
                >
                  ↓ Export CSV
                </button>
                <label className="px-3 py-2 bg-surface-2 hover:bg-gray-700 border border-gray-700 text-gray-200 text-xs rounded-lg cursor-pointer">
                  ↑ Import CSV
                  <input type="file" accept=".csv" className="hidden" onChange={(e) => handleImportCsv('orders', e)} />
                </label>
              </div>
              {queueInfo && (
                <div className="mt-2 pt-2 border-t border-surface-2 flex flex-wrap items-center gap-3 text-[11px] font-mono text-gray-400">
                  <span>Queued: <strong className="text-amber-300">{queueInfo.queued_count}</strong></span>
                  <span>Pending: <strong className="text-sky-300">{queueInfo.pending_count}</strong></span>
                  <span>Free Robots: <strong className="text-emerald-400">{queueInfo.free_robots}</strong></span>
                  <span>Busy Robots: <strong className="text-indigo-300">{queueInfo.busy_robots}</strong></span>
                  {queueInfo.wait_for_robots_free && (
                    <span className="text-amber-300 font-sans font-semibold">⏳ Waiting for busy robots to finish...</span>
                  )}
                  {queueInfo.dispatch_queue_active && (
                    <span className="text-emerald-400 font-sans font-semibold">▶ Dispatching to free robots</span>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="bg-surface border border-surface-2 rounded-xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-surface-2 text-gray-400 text-left border-b border-surface-2">
                  <th className="py-2.5 px-3">Order ID</th>
                  <th className="py-2.5 px-3">Product</th>
                  <th className="py-2.5 px-3">Qty / Weight</th>
                  <th className="py-2.5 px-3">Pickup → Dropoff</th>
                  <th className="py-2.5 px-3">Priority</th>
                  <th className="py-2.5 px-3">Deadline / SLA</th>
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
                    <td className="py-2 px-3 font-mono text-[11px]">
                      {o.deadline_tick !== null && o.deadline_tick !== undefined ? (
                        <span className={
                          o.on_time === false ? 'text-rose-400' :
                          o.on_time === true ? 'text-emerald-400' : 'text-gray-300'
                        }>
                          T{o.deadline_tick}{o.delay_ticks > 0 ? ` (+${o.delay_ticks}t late)` : o.on_time === true ? ' (on time)' : ''}
                        </span>
                      ) : '—'}
                    </td>
                    <td className="py-2 px-3 font-mono text-sky-400">{o.assigned_robot_id ? `R${o.assigned_robot_id}` : '—'}</td>
                    <td className="py-2 px-3 uppercase font-bold text-[10px]">
                      {o.held ? (
                        <span className="px-1.5 py-0.5 rounded bg-amber-950/70 text-amber-300 border border-amber-700/60">
                          queued (held)
                        </span>
                      ) : (
                        o.status
                      )}
                    </td>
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
            <div className="bg-surface border border-surface-2 rounded-xl p-3">
              <span className="text-[11px] text-gray-400 block">Total SKUs</span>
              <span className="text-xl font-extrabold font-mono text-white">{invData.summary.total_skus ?? 0}</span>
            </div>
            <div className="bg-surface border border-surface-2 rounded-xl p-3">
              <span className="text-[11px] text-gray-400 block">Available Units</span>
              <span className="text-xl font-extrabold font-mono text-emerald-400">{invData.summary.total_available ?? 0}</span>
            </div>
            <div className="bg-surface border border-surface-2 rounded-xl p-3">
              <span className="text-[11px] text-gray-400 block">Reserved in Orders</span>
              <span className="text-xl font-extrabold font-mono text-sky-400">{invData.summary.total_reserved ?? 0}</span>
            </div>
            <div className="bg-surface border border-surface-2 rounded-xl p-3">
              <span className="text-[11px] text-gray-400 block">Low-Stock Alerts</span>
              <span className="text-xl font-extrabold font-mono text-rose-400">{invData.summary.low_stock_count ?? 0}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 bg-surface border border-surface-2 rounded-xl p-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                placeholder="Search SKU, name, category..."
                value={invSearch}
                onChange={(e) => setInvSearch(e.target.value)}
                className="bg-surface-2 text-white text-xs rounded px-3 py-1.5 border border-gray-700 w-56"
              />
              <label className="flex items-center gap-1.5 text-xs text-gray-300 cursor-pointer">
                <input type="checkbox" checked={lowStockOnly} onChange={(e) => setLowStockOnly(e.target.checked)} className="accent-rose-500" />
                Low Stock Only
              </label>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => handleExportCsv('inventory')} className="px-3 py-1.5 bg-surface-2 border border-gray-700 text-xs text-gray-200 rounded">
                ↓ Export CSV
              </button>
              <label className="px-3 py-1.5 bg-surface-2 border border-gray-700 text-xs text-gray-200 rounded cursor-pointer">
                ↑ Import CSV
                <input type="file" accept=".csv" className="hidden" onChange={(e) => handleImportCsv('inventory', e)} />
              </label>
            </div>
          </div>

          <form onSubmit={handleUpsertSku} className="grid grid-cols-2 sm:grid-cols-6 gap-2 bg-surface border border-surface-2 rounded-xl p-3 text-xs">
            <input placeholder="SKU ID (e.g. SKU-111)" value={newSku.product_id} onChange={(e) => setNewSku((p) => ({ ...p, product_id: e.target.value }))} className="bg-surface-2 text-white px-2.5 py-1.5 rounded border border-gray-700" />
            <input placeholder="Product Name" value={newSku.name} onChange={(e) => setNewSku((p) => ({ ...p, name: e.target.value }))} className="bg-surface-2 text-white px-2.5 py-1.5 rounded border border-gray-700 sm:col-span-2" />
            <input placeholder="Category" value={newSku.category} onChange={(e) => setNewSku((p) => ({ ...p, category: e.target.value }))} className="bg-surface-2 text-white px-2.5 py-1.5 rounded border border-gray-700" />
            <input type="number" placeholder="Stock" value={newSku.available_stock} onChange={(e) => setNewSku((p) => ({ ...p, available_stock: Number(e.target.value) }))} className="bg-surface-2 text-white px-2.5 py-1.5 rounded border border-gray-700" />
            <button type="submit" className="bg-accent hover:bg-blue-500 text-white font-bold rounded px-3 py-1.5">+ Add / Update SKU</button>
          </form>

          <div className="bg-surface border border-surface-2 rounded-xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-surface-2 text-gray-400 text-left border-b border-surface-2">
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
              <tbody className="divide-y divide-surface-2">
                {invData.items.map((it) => (
                  <tr key={it.product_id} className="hover:bg-surface-2/40">
                    <td className="py-2 px-3 font-mono font-bold text-white">{it.product_id}</td>
                    <td className="py-2 px-3 text-gray-200">{it.name}</td>
                    <td className="py-2 px-3 text-gray-400">{it.category}</td>
                    <td className="py-2 px-3 font-mono text-gray-400">({it.shelf_row}, {it.shelf_col})</td>
                    <td className={clsx('py-2 px-3 font-mono font-bold', it.low_stock ? 'text-rose-400' : 'text-emerald-400')}>
                      {it.available_stock} {it.low_stock && '⚠ Low'}
                    </td>
                    <td className="py-2 px-3 font-mono text-sky-400">{it.reserved_stock}</td>
                    <td className="py-2 px-3 font-mono text-gray-300">{it.weight_kg} kg</td>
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
            <div className="bg-surface border border-surface-2 rounded-xl p-3">
              <span className="text-[11px] text-gray-400 block">Avg Fleet Battery</span>
              <span className="text-xl font-extrabold font-mono text-emerald-400">{batData.summary.avg_battery_pct ?? 100}%</span>
            </div>
            <div className="bg-surface border border-surface-2 rounded-xl p-3">
              <span className="text-[11px] text-gray-400 block">Total Energy Used</span>
              <span className="text-xl font-extrabold font-mono text-sky-400">{batData.summary.total_energy_wh ?? 0} Wh</span>
            </div>
            <div className="bg-surface border border-surface-2 rounded-xl p-3">
              <span className="text-[11px] text-gray-400 block">Charging Now</span>
              <span className="text-xl font-extrabold font-mono text-indigo-400">{batData.summary.charging_count ?? 0}</span>
            </div>
            <div className="bg-surface border border-surface-2 rounded-xl p-3">
              <span className="text-[11px] text-gray-400 block">Low Battery</span>
              <span className="text-xl font-extrabold font-mono text-rose-400">{batData.summary.low_battery_count ?? 0}</span>
            </div>
            <div className="bg-surface border border-surface-2 rounded-xl p-3">
              <span className="text-[11px] text-gray-400 block">Charging Stations</span>
              <span className="text-xl font-extrabold font-mono text-white">{batData.charging_stations.length}</span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-surface border border-surface-2 rounded-xl p-4 space-y-2.5">
              <h3 className="text-sm font-bold text-white">Individual Robot Battery Health</h3>
              <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                {batData.robots.map((r) => (
                  <div key={r.id} className="bg-surface-2/60 border border-gray-800 rounded-lg p-2.5 text-xs">
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-bold text-white">{r.name || `AGV-${r.id}`} · <span className="text-gray-400 uppercase font-mono">{r.state}</span></span>
                      <span className="font-mono font-bold text-emerald-400">{r.battery_pct}% · {r.energy_consumed_wh} Wh</span>
                    </div>
                    <div className="w-full h-1.5 bg-gray-800 rounded-full overflow-hidden">
                      <div
                        className={clsx('h-full', r.battery_pct > 50 ? 'bg-emerald-500' : r.battery_pct > 20 ? 'bg-amber-500' : 'bg-rose-500')}
                        style={{ width: `${r.battery_pct}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-surface border border-surface-2 rounded-xl p-4 space-y-2.5">
              <h3 className="text-sm font-bold text-white">Charging Station Availability & Queues</h3>
              <div className="grid grid-cols-2 gap-2 max-h-80 overflow-y-auto">
                {batData.charging_stations.map((st, idx) => (
                  <div key={idx} className="bg-surface-2/60 border border-gray-800 rounded-lg p-2.5 text-xs">
                    <div className="font-mono font-bold text-indigo-300">Pad ({st.row}, {st.col})</div>
                    <div className="text-[11px] text-gray-400 mt-0.5">
                      {st.disabled ? '🔴 Disabled' : st.occupied_by ? `⚡ Charging R${st.occupied_by}` : '🟢 Available'}
                    </div>
                    <div className="text-[10px] text-gray-500 font-mono">Queue: {st.queued_count}</div>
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
          <div className="bg-surface border border-surface-2 rounded-xl p-5 space-y-4">
            <h2 className="text-base font-bold text-white">Compare AI Task Allocation Strategies</h2>
            <div className="flex flex-wrap gap-2">
              {ALL_STRATEGIES.map((s) => {
                const checked = selectedStrategies.includes(s);
                return (
                  <label key={s} className={clsx('px-3 py-1.5 rounded-lg border text-xs cursor-pointer font-semibold', checked ? 'bg-accent/20 border-accent text-white' : 'bg-surface-2 border-gray-700 text-gray-400')}>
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
                <label className="text-[11px] text-gray-400 block mb-1">Map Preset</label>
                <select value={allocPreset} onChange={(e) => setAllocPreset(e.target.value)} className="w-full bg-surface-2 text-white text-xs rounded px-2.5 py-1.5 border border-gray-700">
                  <option value="warehouse">Warehouse</option>
                  <option value="congested">Congested</option>
                  <option value="open_floor">Open Floor</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] text-gray-400 block mb-1">Robots</label>
                <input type="number" min={2} max={30} value={allocRobots} onChange={(e) => setAllocRobots(Number(e.target.value))} className="w-full bg-surface-2 text-white text-xs rounded px-2.5 py-1.5 border border-gray-700 font-mono" />
              </div>
              <div>
                <label className="text-[11px] text-gray-400 block mb-1">Seed</label>
                <input type="number" value={allocSeed} onChange={(e) => setAllocSeed(Number(e.target.value))} className="w-full bg-surface-2 text-white text-xs rounded px-2.5 py-1.5 border border-gray-700 font-mono" />
              </div>
              <button
                type="button"
                onClick={handleCompareAllocations}
                disabled={comparingAlloc || selectedStrategies.length === 0}
                className="px-4 py-2 bg-accent hover:bg-blue-500 text-white text-xs font-bold rounded-lg disabled:opacity-50"
              >
                {comparingAlloc ? 'Running Benchmark...' : '⚡ Run Allocation Comparison'}
              </button>
            </div>
          </div>

          {allocResults && (
            <div className="space-y-5">
              <div className="bg-surface border border-surface-2 rounded-xl overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-surface-2 text-gray-400 text-left border-b border-surface-2">
                      <th className="py-2.5 px-3">Strategy</th>
                      <th className="py-2.5 px-3">Tasks Completed</th>
                      <th className="py-2.5 px-3">Throughput (/100t)</th>
                      <th className="py-2.5 px-3">Avg Fulfilment</th>
                      <th className="py-2.5 px-3">Wait Ticks</th>
                      <th className="py-2.5 px-3">Distance</th>
                      <th className="py-2.5 px-3">Energy (Wh)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-2 font-mono">
                    {allocResults.map((r) => (
                      <tr key={r.strategy}>
                        <td className="py-2 px-3 font-sans font-bold text-white capitalize">{r.strategy.replace(/_/g, ' ')}</td>
                        <td className="py-2 px-3 text-emerald-400 font-bold">{r.tasks_completed}</td>
                        <td className="py-2 px-3 text-sky-400">{r.throughput}</td>
                        <td className="py-2 px-3 text-gray-300">{r.avg_completion_time}t</td>
                        <td className="py-2 px-3 text-amber-300">{r.total_wait_ticks}</td>
                        <td className="py-2 px-3 text-gray-300">{r.total_distance}</td>
                        <td className="py-2 px-3 text-indigo-300">{r.total_energy_wh}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="bg-surface border border-surface-2 rounded-xl p-4">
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
