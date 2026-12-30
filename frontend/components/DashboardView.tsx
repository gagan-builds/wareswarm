'use client';

import React, { useState, useMemo } from 'react';
import Link from 'next/link';
import {
  Bot,
  Activity,
  PauseCircle,
  Navigation,
  CheckCircle2,
  ListTodo,
  Footprints,
  Clock,
  ShieldCheck,
  RefreshCw,
  AlertTriangle,
  Gauge,
  Play,
  Sliders,
  ArrowRight,
  GitCompare,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { useSimContext } from '../lib/SimContext';
import { api } from '../lib/api';

const SCENARIO_PRESETS = [
  { id: 'small_warehouse_demo', label: 'Normal Warehouse Operations' },
  { id: 'high_traffic_warehouse', label: 'High Traffic Congestion' },
  { id: 'dynamic_obstacle_challenge', label: 'Dynamic Obstacle Scenario' },
  { id: 'collision_avoidance_challenge', label: 'Robot Conflict Scenario' },
  { id: 'deadlock_recovery_challenge', label: 'Deadlock Recovery Scenario' },
  { id: 'large_fleet_scalability', label: 'Large Fleet Scenario' },
];

const STATUS_COLORS: Record<string, string> = {
  Assigned: '#4F46E5',
  Moving: '#10B981',
  Idle: '#94A3B8',
  Waiting: '#F59E0B',
  Charging: '#0EA5E9',
  Completed: '#14B8A6',
};

function formatRobotCode(id: number): string {
  return `R${String(id).padStart(3, '0')}`;
}

function formatTaskCode(id: number | null): string {
  if (id === null || id === undefined) return '—';
  return `T${String(id).padStart(3, '0')}`;
}

function formatAlgoName(planner?: string): string {
  const map: Record<string, string> = {
    astar: 'A*',
    dijkstra: 'Dijkstra',
    space_time_astar: 'Space-Time A*',
    cbs: 'CBS',
    bfs: 'BFS',
    weighted_astar: 'Weighted A*',
    dstar_lite: 'D* Lite',
  };
  return map[planner || 'astar'] || (planner || 'A*');
}

function mapStatusCategory(state: string): { label: string; dot: string } {
  switch (state) {
    case 'assigned':
      return { label: 'Assigned', dot: '#4F46E5' };
    case 'moving_to_pickup':
    case 'carrying':
    case 'moving_to_dropoff':
      return { label: 'Moving', dot: '#10B981' };
    case 'waiting':
    case 'replanning':
    case 'blocked':
      return { label: 'Waiting', dot: '#F59E0B' };
    case 'charging':
      return { label: 'Charging', dot: '#0EA5E9' };
    case 'done':
      return { label: 'Completed', dot: '#14B8A6' };
    default:
      return { label: 'Idle', dot: '#94A3B8' };
  }
}

export default function DashboardView() {
  const { state, isOfflineDemo, loadOfflineDemo, runDemoScenario } = useSimContext();
  const [selectedScenario, setSelectedScenario] = useState('small_warehouse_demo');
  const [launchingDemo, setLaunchingDemo] = useState(false);

  // Cost estimator drawer state (preserved functionality)
  const [showCostCalc, setShowCostCalc] = useState(false);
  const [costForm, setCostForm] = useState({
    num_robots: 8,
    robot_unit_cost_usd: 15000,
    electricity_kwh_rate: 0.14,
    operator_hourly_rate: 28,
    shifts_per_day: 2,
  });
  const [costResult, setCostResult] = useState<any>(null);
  const [costLoading, setCostLoading] = useState(false);

  const robots = state?.robots ?? [];
  const metrics = state?.metrics;
  const activePlanner = state?.config?.planner ?? 'astar';

  const totalRobots = robots.length;
  const idleRobots = robots.filter((r) => r.state === 'idle' || r.state === 'done').length;
  const movingRobots = robots.filter(
    (r) =>
      r.state === 'moving_to_pickup' ||
      r.state === 'carrying' ||
      r.state === 'moving_to_dropoff'
  ).length;
  const activeRobots = Math.max(0, totalRobots - idleRobots);

  const moveTicks = metrics?.total_move_ticks ?? 0;
  const waitTicks = metrics?.total_wait_ticks ?? 0;
  const efficiency =
    moveTicks + waitTicks > 0 ? Math.round((moveTicks / (moveTicks + waitTicks)) * 100) : 100;

  const barData = useMemo(
    () =>
      robots.map((r) => ({
        name: formatRobotCode(r.id),
        distance: Math.round((r.metrics?.total_distance ?? 0) * 10) / 10,
      })),
    [robots]
  );

  const distributionData = useMemo(() => {
    const counts: Record<string, number> = {
      Assigned: 0,
      Moving: 0,
      Idle: 0,
      Waiting: 0,
      Charging: 0,
      Completed: 0,
    };
    for (const r of robots) {
      const cat = mapStatusCategory(r.state).label;
      counts[cat] = (counts[cat] || 0) + 1;
    }
    return Object.entries(counts)
      .filter(([, count]) => count > 0)
      .map(([name, value]) => ({ name, value, color: STATUS_COLORS[name] || '#64748B' }));
  }, [robots]);

  const handleRunDemo = async () => {
    setLaunchingDemo(true);
    try {
      await runDemoScenario(selectedScenario);
    } finally {
      setLaunchingDemo(false);
    }
  };

  const handleEstimateCost = async () => {
    setCostLoading(true);
    try {
      const res = await api.estimateCost(costForm);
      setCostResult(res);
    } catch {
      // handled gracefully
    } finally {
      setCostLoading(false);
    }
  };

  const cards = [
    // ROW 1
    {
      label: 'TOTAL ROBOTS',
      value: totalRobots,
      unit: '',
      icon: Bot,
      iconBg: 'bg-[#EEF2FF] text-[#4F46E5]',
    },
    {
      label: 'ACTIVE ROBOTS',
      value: activeRobots,
      unit: '',
      icon: Activity,
      iconBg: 'bg-purple-50 text-purple-600',
    },
    {
      label: 'IDLE ROBOTS',
      value: idleRobots,
      unit: '',
      icon: PauseCircle,
      iconBg: 'bg-slate-100 text-slate-600',
    },
    {
      label: 'ROBOTS MOVING',
      value: movingRobots,
      unit: '',
      icon: Navigation,
      iconBg: 'bg-emerald-50 text-emerald-600',
    },
    // ROW 2
    {
      label: 'COMPLETED TASKS',
      value: metrics?.tasks_completed ?? 0,
      unit: '',
      icon: CheckCircle2,
      iconBg: 'bg-emerald-50 text-emerald-600',
    },
    {
      label: 'PENDING TASKS',
      value: metrics?.tasks_pending ?? 0,
      unit: '',
      icon: ListTodo,
      iconBg: 'bg-amber-50 text-amber-600',
    },
    {
      label: 'TOTAL DISTANCE',
      value: Math.round(metrics?.total_distance ?? 0),
      unit: 'grid cells',
      icon: Footprints,
      iconBg: 'bg-sky-50 text-sky-600',
    },
    {
      label: 'AVG TRAVEL TIME',
      value: metrics?.avg_completion_time ? metrics.avg_completion_time.toFixed(1) : '0',
      unit: 'ticks per task',
      icon: Clock,
      iconBg: 'bg-slate-100 text-slate-600',
    },
    // ROW 3
    {
      label: 'COLLISIONS PREVENTED',
      value: metrics?.collisions_prevented ?? 0,
      unit: `${metrics?.collision_count ?? 0} occurred`,
      icon: AlertTriangle,
      iconBg: 'bg-amber-50 text-amber-600',
    },
    {
      label: 'RE-PLANNING EVENTS',
      value: metrics?.replan_count ?? 0,
      unit: '',
      icon: RefreshCw,
      iconBg: 'bg-rose-50 text-rose-600',
    },
    {
      label: 'DEADLOCKS',
      value: metrics?.deadlocks_detected ?? 0,
      unit: `${metrics?.deadlocks_resolved ?? 0} resolved`,
      icon: ShieldCheck,
      iconBg: 'bg-red-50 text-red-600',
    },
    {
      label: 'OVERALL EFFICIENCY',
      value: `${efficiency}%`,
      unit: '',
      icon: Gauge,
      iconBg: 'bg-emerald-50 text-emerald-600',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Compact Demo Control & Navigation Bar */}
      <div className="ws-card px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Scenario Demo
          </span>
          <select
            value={selectedScenario}
            onChange={(e) => setSelectedScenario(e.target.value)}
            className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#4F46E5]/30"
          >
            {SCENARIO_PRESETS.map((sc) => (
              <option key={sc.id} value={sc.id}>
                {sc.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleRunDemo}
            disabled={launchingDemo}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#059669] hover:bg-emerald-700 text-white keep-white text-xs font-medium transition-colors disabled:opacity-60"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{launchingDemo ? 'Starting...' : 'Run Demo'}</span>
          </button>
          {!state && (
            <button
              type="button"
              onClick={loadOfflineDemo}
              className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-600"
            >
              Load Offline Snapshot
            </button>
          )}
          {isOfflineDemo && (
            <span className="text-xs text-amber-600 font-medium">
              Viewing local demo snapshot
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Link
            href="/simulator"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#4F46E5] hover:bg-indigo-700 text-white keep-white text-xs font-medium transition-colors"
          >
            <span>Open Simulator</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
          <Link
            href="/compare"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 transition-colors"
          >
            <GitCompare className="w-3.5 h-3.5 text-[#4F46E5]" />
            <span>Algorithm Lab</span>
          </Link>
        </div>
      </div>

      {/* 12 Metric Cards (4 columns x 3 rows) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <div key={card.label} className="ws-card p-5 flex items-start justify-between">
              <div className="space-y-1.5 min-w-0">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  {card.label}
                </div>
                <div className="text-[28px] leading-tight font-bold font-mono text-slate-900 dark:text-slate-100">
                  {card.value}
                </div>
                <div className="text-[12px] text-slate-400 h-4">
                  {card.unit || '\u00A0'}
                </div>
              </div>
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${card.iconBg}`}
              >
                <Icon className="w-5 h-5" />
              </div>
            </div>
          );
        })}
      </div>

      {/* Two Charts Row: Distance Travelled (66%) + Robot Status Distribution (34%) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 ws-card p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-[15px] font-semibold text-slate-800 dark:text-slate-100">
              Distance Travelled per Robot
            </h2>
            <span className="text-xs text-slate-400">Grid cells travelled</span>
          </div>
          <div className="h-[240px] w-full">
            {barData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={barData} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                  <XAxis
                    dataKey="name"
                    tick={{ fill: '#64748B', fontSize: 12 }}
                    axisLine={{ stroke: '#CBD5E1' }}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: '#64748B', fontSize: 12 }}
                    axisLine={{ stroke: '#CBD5E1' }}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      border: '1px solid #E2E8F0',
                      borderRadius: '10px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar
                    dataKey="distance"
                    name="Distance (cells)"
                    fill="#4F46E5"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={42}
                  />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-sm text-slate-400">
                No robots loaded yet. Click &quot;Run Demo&quot; or launch simulation.
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-4 ws-card p-5 flex flex-col">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-[15px] font-semibold text-slate-800 dark:text-slate-100">
              Robot Status Distribution
            </h2>
          </div>
          <div className="flex-1 min-h-[200px] w-full flex items-center justify-center">
            {distributionData.length > 0 ? (
              <ResponsiveContainer width="100%" height={200}>
                <PieChart>
                  <Pie
                    data={distributionData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={52}
                    outerRadius={78}
                    paddingAngle={2}
                    stroke="#FFFFFF"
                    strokeWidth={2}
                  >
                    {distributionData.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      border: '1px solid #E2E8F0',
                      borderRadius: '10px',
                      fontSize: '12px',
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="text-sm text-slate-400">Awaiting fleet telemetry...</div>
            )}
          </div>
          {distributionData.length > 0 && (
            <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 pt-2">
              {distributionData.map((entry) => (
                <div key={entry.name} className="flex items-center gap-1.5 text-xs text-slate-600">
                  <span
                    className="w-2.5 h-2.5 rounded-sm"
                    style={{ backgroundColor: entry.color }}
                  />
                  <span>
                    {entry.name} ({entry.value})
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Live Robot Status Table */}
      <div className="ws-card overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold text-slate-800 dark:text-slate-100">
            Live Robot Status
          </h2>
          <Link
            href="/robots"
            className="text-xs font-medium text-[#4F46E5] hover:underline"
          >
            Manage Fleet
          </Link>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/80 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-5">Robot ID</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Current Position</th>
                <th className="py-3 px-4">Destination</th>
                <th className="py-3 px-4">Task</th>
                <th className="py-3 px-4">Path Status</th>
                <th className="py-3 px-5">Selected Algorithm</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-[13.5px]">
              {robots.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-400">
                    No active robots. Start a simulation scenario above.
                  </td>
                </tr>
              ) : (
                robots.map((r) => {
                  const st = mapStatusCategory(r.state);
                  const destText = r.goal ? `${r.goal[0]},${r.goal[1]}` : '—';
                  const pathLen = r.path?.length ?? 0;
                  return (
                    <tr
                      key={r.id}
                      className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <td className="py-3.5 px-5 font-semibold text-slate-900 dark:text-slate-100">
                        {formatRobotCode(r.id)}
                      </td>
                      <td className="py-3.5 px-4">
                        <span className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300">
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{ backgroundColor: st.dot }}
                          />
                          {st.label}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-slate-600 dark:text-slate-300">
                        {r.row},{r.col}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-slate-600 dark:text-slate-300">
                        {destText}
                      </td>
                      <td className="py-3.5 px-4 font-medium text-slate-700 dark:text-slate-200">
                        {formatTaskCode(r.task_id)}
                      </td>
                      <td className="py-3.5 px-4">
                        {r.flagged_blocked ? (
                          <span className="inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium bg-red-50 text-red-700">
                            Blocked
                          </span>
                        ) : pathLen > 0 ? (
                          <span className="inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#EEF2FF] text-[#4F46E5]">
                            {pathLen} cells
                          </span>
                        ) : (
                          <span className="inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-500">
                            —
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-5 text-slate-600 dark:text-slate-300">
                        {formatAlgoName(activePlanner)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Preserved Operational Cost Calculator (Collapsible Panel) */}
      <div className="ws-card overflow-hidden">
        <button
          type="button"
          onClick={() => setShowCostCalc((v) => !v)}
          className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-slate-50/70 transition-colors"
        >
          <div className="flex items-center gap-2.5">
            <Sliders className="w-4 h-4 text-[#4F46E5]" />
            <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">
              Warehouse Operational Cost &amp; ROI Estimator
            </span>
          </div>
          <span className="text-xs font-medium text-[#4F46E5]">
            {showCostCalc ? 'Hide Calculator' : 'Open Calculator'}
          </span>
        </button>
        {showCostCalc && (
          <div className="px-5 pb-5 pt-2 border-t border-slate-100 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <label className="text-xs text-slate-600">
                Robots
                <input
                  type="number"
                  value={costForm.num_robots}
                  onChange={(e) => setCostForm({ ...costForm, num_robots: Number(e.target.value) })}
                  className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-sm font-mono"
                />
              </label>
              <label className="text-xs text-slate-600">
                Unit Cost ($)
                <input
                  type="number"
                  value={costForm.robot_unit_cost_usd}
                  onChange={(e) =>
                    setCostForm({ ...costForm, robot_unit_cost_usd: Number(e.target.value) })
                  }
                  className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-sm font-mono"
                />
              </label>
              <label className="text-xs text-slate-600">
                Power ($/kWh)
                <input
                  type="number"
                  step="0.01"
                  value={costForm.electricity_kwh_rate}
                  onChange={(e) =>
                    setCostForm({ ...costForm, electricity_kwh_rate: Number(e.target.value) })
                  }
                  className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-sm font-mono"
                />
              </label>
              <label className="text-xs text-slate-600">
                Operator ($/hr)
                <input
                  type="number"
                  value={costForm.operator_hourly_rate}
                  onChange={(e) =>
                    setCostForm({ ...costForm, operator_hourly_rate: Number(e.target.value) })
                  }
                  className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-sm font-mono"
                />
              </label>
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={handleEstimateCost}
                  disabled={costLoading}
                  className="w-full py-2 px-3 rounded-lg bg-[#4F46E5] hover:bg-indigo-700 text-white keep-white text-xs font-medium"
                >
                  {costLoading ? 'Calculating...' : 'Calculate ROI'}
                </button>
              </div>
            </div>
            {costResult && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[11px] text-slate-500">Fleet CapEx</div>
                  <div className="text-lg font-bold font-mono text-slate-900">
                    ${Number(costResult.estimated_costs_usd?.fleet_capex ?? 0).toLocaleString()}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[11px] text-slate-500">Daily OpEx</div>
                  <div className="text-lg font-bold font-mono text-slate-900">
                    ${Number(costResult.estimated_costs_usd?.daily_total_opex ?? 0).toFixed(2)}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[11px] text-slate-500">Cost / Delivery</div>
                  <div className="text-lg font-bold font-mono text-slate-900">
                    ${Number(costResult.estimated_costs_usd?.cost_per_delivery ?? 0).toFixed(3)}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[11px] text-slate-500">Throughput / Tick</div>
                  <div className="text-lg font-bold font-mono text-slate-900">
                    {Number(costResult.measured_basis?.tasks_completed ?? 0)} tasks
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
