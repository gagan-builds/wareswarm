'use client';

import React, { useMemo } from 'react';
import {
  Footprints,
  Clock,
  CheckCircle2,
  ShieldCheck,
  RefreshCw,
  Gauge,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  PieChart,
  Pie,
  Cell,
  LineChart,
  Line,
} from 'recharts';
import { useSimContext } from '../../lib/SimContext';

export default function PerformanceAnalysisPage() {
  const { state, timeline } = useSimContext();
  const robots = state?.robots ?? [];
  const tasks = state?.tasks ?? [];
  const metrics = state?.metrics;
  const tick = state?.tick ?? 0;

  const moveTicks = metrics?.total_move_ticks ?? 0;
  const waitTicks = metrics?.total_wait_ticks ?? 0;
  const efficiency =
    moveTicks + waitTicks > 0 ? Math.round((moveTicks / (moveTicks + waitTicks)) * 100) : 100;

  const perRobotData = useMemo(
    () =>
      robots.map((r) => {
        const mov = r.metrics?.total_moving ?? 0;
        const util = tick > 0 ? Math.round((mov / tick) * 1000) / 10 : 0;
        return {
          id: `R${String(r.id).padStart(3, '0')}`,
          distance: Math.round((r.metrics?.total_distance ?? 0) * 10) / 10,
          travelTime: mov,
          waits: r.metrics?.total_wait ?? 0,
          utilization: util,
          energyWh: Math.round((r.energy_consumed_wh ?? 0) * 100) / 100,
          replans: r.replan_count ?? 0,
          completed: r.metrics?.tasks_done ?? 0,
          battery: Math.round(r.battery_pct ?? 100),
          state: r.failed ? 'Disabled' : r.state.replace(/_/g, ' '),
        };
      }),
    [robots, tick]
  );

  const coordEventsData = useMemo(
    () => [
      { name: 'Prevented', count: metrics?.collisions_prevented ?? 0 },
      { name: 'Re-plans', count: metrics?.replan_count ?? 0 },
      { name: 'Deadlocks', count: metrics?.deadlocks_detected ?? 0 },
      { name: 'Collisions', count: metrics?.collision_count ?? 0 },
    ],
    [metrics]
  );

  const taskSplitData = useMemo(() => {
    const done = tasks.filter((t) => t.status === 'done').length;
    const active = tasks.filter((t) => t.status === 'assigned' || t.status === 'in_flight').length;
    const pending = tasks.filter((t) => t.status === 'pending').length;
    return [
      { name: 'Completed', value: done, color: '#059669' },
      { name: 'In Progress', value: active, color: '#4F46E5' },
      { name: 'Pending', value: pending, color: '#F59E0B' },
    ].filter((d) => d.value > 0);
  }, [tasks]);

  const completedTasksSeries = useMemo(
    () =>
      tasks
        .filter((t) => t.status === 'done' && t.completion_time !== null)
        .map((t) => ({
          task: `T${String(t.task_id).padStart(3, '0')}`,
          ticks: t.completion_time ?? 0,
        })),
    [tasks]
  );

  const throughputSeries = useMemo(() => {
    const src = state?.time_series && state.time_series.length > 0 ? state.time_series : timeline;
    return src.map((pt) => ({
      tick: pt.tick,
      throughput: Math.round((pt.throughput ?? 0) * 10) / 10,
      completed: pt.tasks_completed ?? 0,
    }));
  }, [state?.time_series, timeline]);

  const summaryCards = [
    { label: 'TOTAL DISTANCE', value: Math.round(metrics?.total_distance ?? 0), unit: 'cells', icon: Footprints, bg: 'bg-sky-50 text-sky-600' },
    { label: 'AVG TRAVEL TIME', value: metrics?.avg_completion_time ? metrics.avg_completion_time.toFixed(1) : 'N/A', unit: 'ticks/task', icon: Clock, bg: 'bg-slate-100 text-slate-600' },
    { label: 'COMPLETED TASKS', value: metrics?.tasks_completed ?? 0, unit: 'delivered', icon: CheckCircle2, bg: 'bg-emerald-50 text-emerald-600' },
    { label: 'COLLISIONS PREVENTED', value: metrics?.collisions_prevented ?? 0, unit: `${metrics?.collision_count ?? 0} occurred`, icon: ShieldCheck, bg: 'bg-[#EEF2FF] text-[#4F46E5]' },
    { label: 'RE-PLANS', value: metrics?.replan_count ?? 0, unit: 'events', icon: RefreshCw, bg: 'bg-amber-50 text-amber-600' },
    { label: 'EFFICIENCY', value: `${efficiency}%`, unit: 'move / active', icon: Gauge, bg: 'bg-emerald-50 text-emerald-600' },
  ];

  const plannerName = state?.config?.planner ?? 'astar';

  return (
    <div className="space-y-6">
      {/* 6 Summary Cards in Single Row */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-4">
        {summaryCards.map((c) => {
          const Icon = c.icon;
          return (
            <div key={c.label} className="ws-card p-4 flex items-start justify-between gap-2">
              <div>
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                  {c.label}
                </div>
                <div className="text-2xl font-bold font-mono text-slate-900 mt-1">{c.value}</div>
                <div className="text-[11px] text-slate-400">{c.unit}</div>
              </div>
              <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${c.bg}`}>
                <Icon className="w-4 h-4" />
              </div>
            </div>
          );
        })}
      </div>

      {/* Formula Documentation Strip */}
      <div className="ws-card px-4 py-3 text-xs text-slate-600 flex flex-wrap gap-x-6 gap-y-1">
        <span>
          <strong>Efficiency:</strong> (Total Moving Ticks / (Moving Ticks + Waiting Ticks)) &times; 100
        </span>
        <span>
          <strong>Robot Utilization:</strong> (Robot Moving Ticks / Elapsed Simulation Ticks) &times; 100
        </span>
      </div>

      {/* Extended Engineering Telemetry Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-3">
        {[
          { label: 'Nodes Expanded', val: metrics?.total_nodes_expanded ?? 0 },
          { label: 'Total Plan Time', val: `${(state?.performance_details?.total_planning_time_ms ?? 0).toFixed(1)} ms` },
          { label: 'Deadlocks', val: `${metrics?.deadlocks_resolved ?? 0} / ${metrics?.deadlocks_detected ?? 0}` },
          { label: 'Avg Recovery', val: `${(metrics?.avg_deadlock_recovery_ticks ?? 0).toFixed(1)} t` },
          { label: 'Total Wait Ticks', val: `${metrics?.total_wait_ticks ?? 0} t` },
          { label: 'Energy Used', val: `${(metrics?.total_energy_wh ?? 0).toFixed(1)} Wh` },
          { label: 'Charging Events', val: metrics?.charging_events ?? 0 },
          { label: 'Deadline Violations', val: metrics?.deadline_violations ?? 0 },
        ].map((item) => (
          <div key={item.label} className="ws-card px-3 py-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              {item.label}
            </div>
            <div className="text-sm font-bold font-mono text-slate-900 mt-0.5">{item.val}</div>
          </div>
        ))}
      </div>

      {/* Two-Column 8 Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Chart 1: Distance and Travel Time per Robot */}
        <div className="ws-card p-5">
          <h3 className="text-sm font-semibold text-slate-800 mb-3">
            1. Distance &amp; Travel Time per Robot
          </h3>
          <div className="h-[220px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={perRobotData}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                <XAxis dataKey="id" tick={{ fontSize: 11, fill: '#64748B' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="distance" name="Distance (cells)" fill="#4F46E5" radius={[4, 4, 0, 0]} />
                <Bar dataKey="travelTime" name="Moving Ticks" fill="#0EA5E9" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 2: Coordination Events */}
        <div className="ws-card p-5">
          <h3 className="text-sm font-semibold text-slate-800 mb-3">
            2. Coordination Events
          </h3>
          <div className="h-[220px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={coordEventsData} layout="vertical" margin={{ left: 20 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#E2E8F0" />
                <XAxis type="number" tick={{ fontSize: 11, fill: '#64748B' }} />
                <YAxis type="category" dataKey="name" tick={{ fontSize: 11, fill: '#64748B' }} width={80} />
                <Tooltip />
                <Bar dataKey="count" name="Events" fill="#6366F1" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 3: Completed vs Pending Tasks */}
        <div className="ws-card p-5">
          <h3 className="text-sm font-semibold text-slate-800 mb-3">
            3. Completed vs Pending Tasks
          </h3>
          <div className="h-[220px] flex items-center justify-center">
            {taskSplitData.length === 0 ? (
              <span className="text-xs text-slate-400">No tasks generated in current run.</span>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={taskSplitData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={48}
                    outerRadius={76}
                    paddingAngle={2}
                  >
                    {taskSplitData.map((d) => (
                      <Cell key={d.name} fill={d.color} />
                    ))}
                  </Pie>
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Chart 4: Travel Time per Completed Task */}
        <div className="ws-card p-5">
          <h3 className="text-sm font-semibold text-slate-800 mb-3">
            4. Travel Time per Completed Task
          </h3>
          <div className="h-[220px] flex items-center justify-center">
            {completedTasksSeries.length === 0 ? (
              <span className="text-xs text-slate-400">
                No completed tasks recorded yet in this run.
              </span>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={completedTasksSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="task" tick={{ fontSize: 11, fill: '#64748B' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                  <Tooltip />
                  <Line type="monotone" dataKey="ticks" name="Completion Ticks" stroke="#4F46E5" strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Chart 5: Individual Robot Waiting Time */}
        <div className="ws-card p-5">
          <h3 className="text-sm font-semibold text-slate-800 mb-3">
            5. Individual Robot Waiting Time (ticks)
          </h3>
          <div className="h-[220px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={perRobotData}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                <XAxis dataKey="id" tick={{ fontSize: 11, fill: '#64748B' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                <Tooltip />
                <Bar dataKey="waits" name="Wait Ticks" fill="#F59E0B" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 6: Individual Robot Utilization */}
        <div className="ws-card p-5">
          <h3 className="text-sm font-semibold text-slate-800 mb-3">
            6. Individual Robot Utilization (%)
          </h3>
          <div className="h-[220px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={perRobotData}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                <XAxis dataKey="id" tick={{ fontSize: 11, fill: '#64748B' }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#64748B' }} />
                <Tooltip />
                <Bar dataKey="utilization" name="Utilization %" fill="#059669" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 7: Battery Consumption per Robot */}
        <div className="ws-card p-5">
          <h3 className="text-sm font-semibold text-slate-800 mb-3">
            7. Energy Consumption per Robot (Wh)
          </h3>
          <div className="h-[220px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={perRobotData}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                <XAxis dataKey="id" tick={{ fontSize: 11, fill: '#64748B' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                <Tooltip />
                <Bar dataKey="energyWh" name="Energy (Wh)" fill="#8B5CF6" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 8: Throughput over Simulation Time */}
        <div className="ws-card p-5">
          <h3 className="text-sm font-semibold text-slate-800 mb-3">
            8. Throughput Over Simulation Time (tasks/100 ticks)
          </h3>
          <div className="h-[220px] flex items-center justify-center">
            {throughputSeries.length === 0 ? (
              <span className="text-xs text-slate-400">Run simulation to record throughput curve.</span>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={throughputSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="tick" tick={{ fontSize: 11, fill: '#64748B' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                  <Tooltip />
                  <Line type="monotone" dataKey="throughput" name="Throughput" stroke="#0EA5E9" strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      {/* Per-Robot Performance Table */}
      <div className="ws-card overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100">
          <h3 className="text-sm font-semibold text-slate-800">Per-Robot Performance</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/80 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-5">Robot ID</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Algorithm</th>
                <th className="py-3 px-4">Distance</th>
                <th className="py-3 px-4">Travel Ticks</th>
                <th className="py-3 px-4">Tasks Done</th>
                <th className="py-3 px-4">Re-plans</th>
                <th className="py-3 px-4">Wait Ticks</th>
                <th className="py-3 px-4">Battery</th>
                <th className="py-3 px-5">Utilization</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-[13px]">
              {perRobotData.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50/60">
                  <td className="py-3 px-5 font-semibold">{r.id}</td>
                  <td className="py-3 px-4 capitalize text-slate-600">{r.state}</td>
                  <td className="py-3 px-4 font-mono text-xs text-slate-600">{plannerName}</td>
                  <td className="py-3 px-4 font-mono">{r.distance}</td>
                  <td className="py-3 px-4 font-mono">{r.travelTime}</td>
                  <td className="py-3 px-4 font-mono">{r.completed}</td>
                  <td className="py-3 px-4 font-mono">{r.replans}</td>
                  <td className="py-3 px-4 font-mono">{r.waits}</td>
                  <td className="py-3 px-4 font-mono">{r.battery}%</td>
                  <td className="py-3 px-5 font-mono font-semibold text-[#4F46E5]">
                    {tick > 0 ? `${r.utilization}%` : 'N/A'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
