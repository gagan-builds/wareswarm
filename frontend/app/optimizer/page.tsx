'use client';

import React, { useState, useRef, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '../../lib/api';
import { getActiveCellTheme, useThemeMode } from '../../lib/theme';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import clsx from 'clsx';

function MiniGridPreview({ title, cells, width, height }: { title: string; cells: number[][]; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const themeMode = useThemeMode();
  useEffect(() => {
    const c = ref.current;
    if (!c || !cells.length) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const t = getActiveCellTheme();
    const CELL = Math.floor(Math.min(c.width / width, c.height / height));
    const ox = Math.floor((c.width - CELL * width) / 2);
    const oy = Math.floor((c.height - CELL * height) / 2);
    ctx.fillStyle = t.floor;
    ctx.fillRect(0, 0, c.width, c.height);
    const COLORS = [t.floor, t.shelf, t.pickup, t.dropoff, t.charging];
    for (let r = 0; r < height; r++) {
      for (let col = 0; col < width; col++) {
        ctx.fillStyle = COLORS[cells[r]?.[col] ?? 0] ?? COLORS[0];
        ctx.fillRect(ox + col * CELL, oy + r * CELL, Math.max(1, CELL - 1), Math.max(1, CELL - 1));
      }
    }
  }, [cells, width, height, themeMode]);

  return (
    <div className="bg-surface-2/50 border border-gray-800 rounded-xl p-3">
      <div className="text-xs font-bold text-white mb-2">{title}</div>
      <canvas ref={ref} width={450} height={280} className="w-full h-52 rounded-lg bg-background" />
    </div>
  );
}

export default function OptimizerPage() {
  const router = useRouter();
  const [tab, setTab] = useState<'fleet' | 'layout'>('fleet');

  // Fleet Optimizer state
  const [fleetCfg, setFleetCfg] = useState({
    map_preset: 'warehouse',
    grid_width: 30,
    grid_height: 20,
    num_orders: 24,
    min_robots: 2,
    max_robots: 16,
    planner: 'astar',
    allocation: 'nearest',
    battery_capacity_wh: 100,
    charging_stations: 4,
    duration_ticks: 120,
    objective: 'balanced',
    seed: 42,
  });
  const [fleetRes, setFleetRes] = useState<any>(null);
  const [runningFleet, setRunningFleet] = useState(false);

  // Layout Optimizer state
  const [layoutCfg, setLayoutCfg] = useState({
    map_preset: 'warehouse',
    num_robots: 6,
    generations: 6,
    seed: 42,
    use_current_simulator: false,
  });
  const [layoutRes, setLayoutRes] = useState<any>(null);
  const [runningLayout, setRunningLayout] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runFleet = async () => {
    setRunningFleet(true);
    setError(null);
    try {
      const res = await api.runFleetOptimizer(fleetCfg);
      setFleetRes(res);
    } catch (e: any) {
      setError(e.message || 'Fleet optimization failed');
    } finally {
      setRunningFleet(false);
    }
  };

  const runLayout = async () => {
    setRunningLayout(true);
    setError(null);
    try {
      const res = await api.runLayoutOptimizer(layoutCfg);
      setLayoutRes(res);
    } catch (e: any) {
      setError(e.message || 'Layout optimization failed');
    } finally {
      setRunningLayout(false);
    }
  };

  const applyOptimizedLayout = async () => {
    if (!layoutRes?.optimized) return;
    await api.applyCustomMap({
      cells: layoutRes.optimized.cells,
      width: layoutRes.optimized.width,
      height: layoutRes.optimized.height,
      name: 'GA Optimized Warehouse',
      robot_count: layoutCfg.num_robots,
    });
    router.push('/simulator');
  };

  const inp = 'w-full bg-surface-2 text-white text-xs rounded px-2.5 py-1.5 border border-gray-700 font-mono';

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold text-white">AI Fleet & Layout Optimizers</h1>
          <p className="text-xs text-gray-400 mt-1">
            Empirical simulation-driven fleet sizing and evolutionary warehouse layout optimization.
          </p>
        </div>

        <div className="inline-flex bg-surface border border-surface-2 p-1 rounded-xl text-xs">
          <button
            type="button"
            onClick={() => setTab('fleet')}
            className={clsx('px-4 py-1.5 rounded-lg font-bold', tab === 'fleet' ? 'bg-accent text-white' : 'text-gray-400 hover:text-white')}
          >
            🤖 Fleet Size Optimizer
          </button>
          <button
            type="button"
            onClick={() => setTab('layout')}
            className={clsx('px-4 py-1.5 rounded-lg font-bold', tab === 'layout' ? 'bg-emerald-600 text-white' : 'text-gray-400 hover:text-white')}
          >
            🏗️ Layout Optimizer (GA)
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-rose-950/50 border border-rose-700 text-rose-200 text-xs px-4 py-2.5 rounded-xl">
          {error}
        </div>
      )}

      {tab === 'fleet' && (
        <div className="space-y-6">
          <div className="bg-surface border border-surface-2 rounded-xl p-5 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 items-end">
            <div>
              <label className="text-[11px] text-gray-400 block mb-1">Preset</label>
              <select value={fleetCfg.map_preset} onChange={(e) => setFleetCfg((p) => ({ ...p, map_preset: e.target.value }))} className={inp}>
                <option value="warehouse">Warehouse</option>
                <option value="congested">Congested</option>
                <option value="open_floor">Open Floor</option>
              </select>
            </div>
            <div>
              <label className="text-[11px] text-gray-400 block mb-1">Min Robots</label>
              <input type="number" min={1} max={28} value={fleetCfg.min_robots} onChange={(e) => setFleetCfg((p) => ({ ...p, min_robots: Number(e.target.value) }))} className={inp} />
            </div>
            <div>
              <label className="text-[11px] text-gray-400 block mb-1">Max Robots</label>
              <input type="number" min={2} max={30} value={fleetCfg.max_robots} onChange={(e) => setFleetCfg((p) => ({ ...p, max_robots: Number(e.target.value) }))} className={inp} />
            </div>
            <div>
              <label className="text-[11px] text-gray-400 block mb-1">Orders</label>
              <input type="number" min={5} max={100} value={fleetCfg.num_orders} onChange={(e) => setFleetCfg((p) => ({ ...p, num_orders: Number(e.target.value) }))} className={inp} />
            </div>
            <div>
              <label className="text-[11px] text-gray-400 block mb-1">Objective</label>
              <select value={fleetCfg.objective} onChange={(e) => setFleetCfg((p) => ({ ...p, objective: e.target.value }))} className={inp}>
                <option value="balanced">Balanced</option>
                <option value="throughput">Max Throughput</option>
                <option value="completion_time">Min Completion Time</option>
                <option value="congestion">Min Congestion</option>
                <option value="energy">Min Energy</option>
                <option value="cost">Min Cost</option>
              </select>
            </div>
            <button
              type="button"
              onClick={runFleet}
              disabled={runningFleet}
              className="px-4 py-2 bg-accent hover:bg-blue-500 text-white text-xs font-bold rounded-lg disabled:opacity-50"
            >
              {runningFleet ? 'Sweeping Fleet Sizes...' : '🚀 Optimize Fleet Size'}
            </button>
          </div>

          {fleetRes && (
            <div className="space-y-6">
              <div className="bg-emerald-950/40 border border-emerald-700/70 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                    Recommended Fleet Size ({fleetRes.objective})
                  </div>
                  <div className="text-3xl font-extrabold text-white mt-1">
                    {fleetRes.recommended_robots} Autonomous Robots
                  </div>
                  <p className="text-xs text-gray-300 mt-1 max-w-3xl">{fleetRes.explanation}</p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {[
                  ['Throughput (/100 ticks)', 'throughput', '#10b981'],
                  ['Completion Horizon (ticks)', 'completion_ticks', '#38bdf8'],
                  ['Congestion Wait Ticks', 'congestion_wait_ticks', '#f59e0b'],
                  ['Energy Consumption (Wh)', 'energy_wh', '#a78bfa'],
                ].map(([title, key, color]) => (
                  <div key={String(key)} className="bg-surface border border-surface-2 rounded-xl p-4">
                    <h3 className="text-xs font-bold text-gray-300 mb-3">Robots vs {title}</h3>
                    <ResponsiveContainer width="100%" height={200}>
                      <LineChart data={fleetRes.results}>
                        <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" />
                        <XAxis dataKey="robots" tick={{ fill: '#9ca3af', fontSize: 11 }} />
                        <YAxis tick={{ fill: '#9ca3af', fontSize: 11 }} />
                        <Tooltip contentStyle={{ background: 'var(--surface)', border: '1px solid var(--border-subtle)', color: 'var(--text-main)', borderRadius: 8, fontSize: 12 }} />
                        <Line type="monotone" dataKey={String(key)} stroke={String(color)} strokeWidth={2.5} dot={{ r: 4 }} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                ))}
              </div>

              <div className="bg-surface border border-surface-2 rounded-xl overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-surface-2 text-gray-400 text-left border-b border-surface-2">
                      <th className="py-2.5 px-3">Robots</th>
                      <th className="py-2.5 px-3">Completed</th>
                      <th className="py-2.5 px-3">Throughput</th>
                      <th className="py-2.5 px-3">Completion</th>
                      <th className="py-2.5 px-3">Wait Ticks</th>
                      <th className="py-2.5 px-3">Utilization</th>
                      <th className="py-2.5 px-3">Energy (Wh)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-2 font-mono">
                    {fleetRes.results.map((r: any) => (
                      <tr key={r.robots} className={r.robots === fleetRes.recommended_robots ? 'bg-emerald-950/30 font-bold' : ''}>
                        <td className="py-2 px-3 text-white">{r.robots} {r.robots === fleetRes.recommended_robots && '⭐'}</td>
                        <td className="py-2 px-3 text-emerald-400">{r.tasks_completed}</td>
                        <td className="py-2 px-3 text-sky-400">{r.throughput}</td>
                        <td className="py-2 px-3 text-gray-300">{r.completion_ticks}t</td>
                        <td className="py-2 px-3 text-amber-300">{r.congestion_wait_ticks}</td>
                        <td className="py-2 px-3 text-gray-300">{r.utilization_pct}%</td>
                        <td className="py-2 px-3 text-indigo-300">{r.energy_wh}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'layout' && (
        <div className="space-y-6">
          <div className="bg-surface border border-surface-2 rounded-xl p-5 grid grid-cols-2 sm:grid-cols-5 gap-3 items-end">
            <div>
              <label className="text-[11px] text-gray-400 block mb-1">Base Layout</label>
              <select value={layoutCfg.map_preset} onChange={(e) => setLayoutCfg((p) => ({ ...p, map_preset: e.target.value }))} className={inp}>
                <option value="warehouse">Warehouse</option>
                <option value="congested">Congested</option>
                <option value="open_floor">Open Floor</option>
              </select>
            </div>
            <div>
              <label className="text-[11px] text-gray-400 block mb-1">Robots</label>
              <input type="number" min={2} max={20} value={layoutCfg.num_robots} onChange={(e) => setLayoutCfg((p) => ({ ...p, num_robots: Number(e.target.value) }))} className={inp} />
            </div>
            <div>
              <label className="text-[11px] text-gray-400 block mb-1">GA Generations</label>
              <input type="number" min={2} max={12} value={layoutCfg.generations} onChange={(e) => setLayoutCfg((p) => ({ ...p, generations: Number(e.target.value) }))} className={inp} />
            </div>
            <label className="flex items-center gap-2 text-xs text-gray-300 pb-2 cursor-pointer">
              <input type="checkbox" checked={layoutCfg.use_current_simulator} onChange={(e) => setLayoutCfg((p) => ({ ...p, use_current_simulator: e.target.checked }))} className="accent-emerald-500" />
              Use Active Map
            </label>
            <button
              type="button"
              onClick={runLayout}
              disabled={runningLayout}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg disabled:opacity-50"
            >
              {runningLayout ? 'Evolving Layout...' : '🧬 Optimize Layout'}
            </button>
          </div>

          {layoutRes && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[
                  ['Throughput Delta', `${layoutRes.improvements.throughput_delta >= 0 ? '+' : ''}${layoutRes.improvements.throughput_delta}`, 'text-emerald-400'],
                  ['Distance Delta', `${layoutRes.improvements.distance_delta} cells`, 'text-sky-400'],
                  ['Wait Ticks Delta', `${layoutRes.improvements.wait_delta}`, 'text-amber-300'],
                  ['Energy Delta', `${layoutRes.improvements.energy_delta_wh} Wh`, 'text-indigo-300'],
                ].map(([lbl, val, cls]) => (
                  <div key={String(lbl)} className="bg-surface border border-surface-2 rounded-xl p-3">
                    <span className="text-[11px] text-gray-400 block">{lbl}</span>
                    <span className={`text-lg font-extrabold font-mono ${cls}`}>{val}</span>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <MiniGridPreview
                  title={`Original Layout (Throughput: ${layoutRes.original.metrics.throughput})`}
                  cells={layoutRes.original.cells}
                  width={layoutRes.original.width}
                  height={layoutRes.original.height}
                />
                <MiniGridPreview
                  title={`GA Optimized Layout (Throughput: ${layoutRes.optimized.metrics.throughput})`}
                  cells={layoutRes.optimized.cells}
                  width={layoutRes.optimized.width}
                  height={layoutRes.optimized.height}
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={applyOptimizedLayout}
                  className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl shadow"
                >
                  🚀 Apply Optimized Layout to Live Simulator
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
