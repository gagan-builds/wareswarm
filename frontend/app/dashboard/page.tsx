/**
 * Purpose: Advanced Real-Time Analytics Dashboard & Operational Cost Estimator.
 * Displays fleet state breakdown, time-series performance charts, robot efficiency,
 * battery/energy telemetry, and transparent operational cost assumptions.
 */

'use client';

import { useState, useMemo } from 'react';
import Link from 'next/link';
import { useSimWebSocket } from '../../lib/useSimWebSocket';
import { api } from '../../lib/api';
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import clsx from 'clsx';

const PIE_COLORS = ['#10b981', '#64748b', '#6366f1', '#ef4444'];

export default function DashboardPage() {
  const { state, healthStatus, isOfflineDemo } = useSimWebSocket();
  const m = state?.metrics;
  const robots = state?.robots ?? [];

  // Operational Cost Estimator inputs
  const [costInput, setCostInput] = useState({
    robot_acquisition_usd: 18000,
    electricity_usd_per_kwh: 0.14,
    maintenance_usd_per_robot_month: 120,
    charger_cost_usd: 2500,
    operating_hours_per_day: 16,
  });
  const [costResult, setCostResult] = useState<any>(null);
  const [estimating, setEstimating] = useState(false);

  const statusBreakdown = useMemo(() => {
    const active = robots.filter((r) => ['assigned', 'moving_to_pickup', 'carrying', 'moving_to_dropoff', 'waiting', 'replanning'].includes(r.state)).length;
    const idle = robots.filter((r) => r.state === 'idle' || r.state === 'done').length;
    const charging = robots.filter((r) => r.state === 'charging').length;
    const failed = robots.filter((r) => r.failed || r.state === 'blocked').length;
    return [
      { name: 'Active', value: active },
      { name: 'Idle', value: idle },
      { name: 'Charging', value: charging },
      { name: 'Blocked/Failed', value: failed },
    ].filter((x) => x.value > 0);
  }, [robots]);

  const robotEfficiency = useMemo(
    () =>
      robots.map((r) => ({
        name: r.name || `R${r.id}`,
        tasks: r.metrics?.tasks_done ?? 0,
        energy: Number((r.energy_consumed_wh ?? 0).toFixed(1)),
        battery: r.battery_pct ?? 100,
      })),
    [robots]
  );

  const runCostEstimate = async () => {
    setEstimating(true);
    try {
      const res = await api.estimateCost(costInput);
      setCostResult(res);
    } catch {
      // ignore if offline
    } finally {
      setEstimating(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-ink tracking-tight">Fleet analytics &amp; cost modeling</h1>
          <p className="text-sm text-muted mt-1">
            Fleet utilization, battery state, throughput time series, and operational expenditure projections.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs px-2.5 py-1 rounded bg-surface border border-subtle text-muted font-mono">
            {isOfflineDemo ? 'Offline demo' : healthStatus}
          </span>
          <Link href="/simulator" className="px-3.5 py-1.5 bg-accent hover:opacity-90 rounded text-white text-xs font-medium">
            Simulator
          </Link>
          <Link href="/reports" className="px-3.5 py-1.5 bg-surface-2 hover:bg-gray-700 rounded text-ink text-xs font-medium border border-subtle">
            Export report
          </Link>
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 border border-subtle rounded bg-surface divide-y sm:divide-y-0 sm:divide-x divide-subtle">
        {[
          ['Total robots', robots.length, 'text-ink'],
          ['Charging', m?.charging_robots ?? 0, 'text-accent'],
          ['Failed', m?.failed_robots ?? 0, 'text-danger'],
          ['Avg battery', `${m?.avg_battery_pct ?? 100}%`, 'text-success'],
          ['Energy used', `${m?.total_energy_wh ?? 0} Wh`, 'text-ink'],
          ['Throughput', `${m?.throughput ?? 0}/100t`, 'text-warning'],
        ].map(([lbl, val, cls]) => (
          <div key={String(lbl)} className="p-3.5">
            <p className="text-xs text-muted mb-1">{lbl}</p>
            <p className={clsx('text-xl font-semibold font-mono', cls)}>{val}</p>
          </div>
        ))}
      </div>

      {/* Charts Row 1: Time Series */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-surface border border-surface-2 rounded-xl p-4">
          <h3 className="text-xs font-bold text-gray-300 mb-3">Orders Completed & Throughput Over Time</h3>
          <ResponsiveContainer width="100%" height={230}>
            <LineChart data={state?.time_series ?? []}>
              <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" />
              <XAxis dataKey="tick" tick={{ fill: '#9ca3af', fontSize: 10 }} />
              <YAxis tick={{ fill: '#9ca3af', fontSize: 10 }} />
              <Tooltip contentStyle={{ background: 'var(--surface)', border: '1px solid var(--border-subtle)', color: 'var(--text-main)', borderRadius: 8, fontSize: 12 }} />
              <Legend />
              <Line type="monotone" dataKey="tasks_completed" stroke="#10b981" name="Completed" strokeWidth={2} dot={false} />
              <Line type="monotone" dataKey="throughput" stroke="#38bdf8" name="Throughput" strokeWidth={2} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>

        <div className="bg-surface border border-surface-2 rounded-xl p-4">
          <h3 className="text-xs font-bold text-gray-300 mb-3">Fleet Utilization (%) & Avg Battery (%) Over Time</h3>
          <ResponsiveContainer width="100%" height={230}>
            <LineChart data={state?.time_series ?? []}>
              <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" />
              <XAxis dataKey="tick" tick={{ fill: '#9ca3af', fontSize: 10 }} />
              <YAxis domain={[0, 100]} tick={{ fill: '#9ca3af', fontSize: 10 }} />
              <Tooltip contentStyle={{ background: 'var(--surface)', border: '1px solid var(--border-subtle)', color: 'var(--text-main)', borderRadius: 8, fontSize: 12 }} />
              <Legend />
              <Line type="monotone" dataKey="utilisation_moving" stroke="#f59e0b" name="Utilization %" strokeWidth={2} dot={false} />
              <Line type="monotone" dataKey="avg_battery_pct" stroke="#6366f1" name="Avg Battery %" strokeWidth={2} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Charts Row 2: Distribution & Efficiency */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="bg-surface border border-surface-2 rounded-xl p-4">
          <h3 className="text-xs font-bold text-gray-300 mb-3">Robot Status Distribution</h3>
          <ResponsiveContainer width="100%" height={220}>
            <PieChart>
              <Pie data={statusBreakdown.length ? statusBreakdown : [{ name: 'No Robots', value: 1 }]} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={75} label>
                {(statusBreakdown.length ? statusBreakdown : [{ name: 'No Robots', value: 1 }]).map((_, idx) => (
                  <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                ))}
              </Pie>
              <Tooltip contentStyle={{ background: 'var(--surface)', border: '1px solid var(--border-subtle)', color: 'var(--text-main)', borderRadius: 8, fontSize: 12 }} />
              <Legend />
            </PieChart>
          </ResponsiveContainer>
        </div>

        <div className="bg-surface border border-surface-2 rounded-xl p-4 lg:col-span-2">
          <h3 className="text-xs font-bold text-gray-300 mb-3">Robot Efficiency & Energy Consumption (Wh)</h3>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={robotEfficiency}>
              <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" />
              <XAxis dataKey="name" tick={{ fill: '#9ca3af', fontSize: 10 }} />
              <YAxis tick={{ fill: '#9ca3af', fontSize: 10 }} />
              <Tooltip contentStyle={{ background: 'var(--surface)', border: '1px solid var(--border-subtle)', color: 'var(--text-main)', borderRadius: 8, fontSize: 12 }} />
              <Legend />
              <Bar dataKey="tasks" fill="#10b981" name="Tasks Completed" />
              <Bar dataKey="energy" fill="#818cf8" name="Energy (Wh)" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Operational Cost Estimator */}
      <div className="bg-surface border border-subtle rounded p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-medium text-ink">Operational cost estimator</h2>
            <p className="text-xs text-muted">
              Combines measured simulation energy and delivery rates with CapEx and electricity inputs.
            </p>
          </div>
          <button
            type="button"
            onClick={runCostEstimate}
            disabled={estimating}
            className="px-3.5 py-1.5 bg-accent hover:opacity-90 text-white text-xs font-medium rounded disabled:opacity-50"
          >
            {estimating ? 'Calculating...' : 'Calculate cost estimate'}
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
          {[
            ['Robot CapEx ($)', 'robot_acquisition_usd', 500],
            ['Electricity ($/kWh)', 'electricity_usd_per_kwh', 0.01],
            ['Maint ($/robot/mo)', 'maintenance_usd_per_robot_month', 10],
            ['Charger cost ($)', 'charger_cost_usd', 100],
            ['Operating hrs/day', 'operating_hours_per_day', 1],
          ].map(([lbl, key, step]) => (
            <div key={String(key)}>
              <label className="text-[11px] text-muted block mb-1">{lbl}</label>
              <input
                type="number"
                step={Number(step)}
                value={(costInput as any)[String(key)]}
                onChange={(e) => setCostInput((p) => ({ ...p, [String(key)]: Number(e.target.value) }))}
                className="w-full bg-surface-2 text-ink text-xs rounded px-2.5 py-1.5 border border-subtle font-mono"
              />
            </div>
          ))}
        </div>

        {costResult && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 text-xs">
            <div className="bg-surface-2/50 border border-subtle rounded p-3.5 space-y-1">
              <div className="font-medium text-accent text-xs">Measured simulation basis</div>
              <div className="font-mono text-muted">
                Ticks: {costResult.measured_basis.ticks_observed} · Tasks: {costResult.measured_basis.tasks_completed} · Energy: {costResult.measured_basis.energy_consumed_wh} Wh · Fleet: {costResult.measured_basis.fleet_size}
              </div>
            </div>
            <div className="bg-success/10 border border-success/30 rounded p-3.5 space-y-1">
              <div className="font-medium text-success text-xs">Projected OpEx (USD)</div>
              <div className="font-mono text-ink">
                Daily: <b>${costResult.estimated_costs_usd.daily_total_opex}</b> · Monthly: <b>${costResult.estimated_costs_usd.monthly_total_opex}</b> · Per delivery: <b>${costResult.estimated_costs_usd.estimated_cost_per_delivery}</b>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
