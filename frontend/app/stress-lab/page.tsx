'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { api } from '../../lib/api';

const DISRUPTIONS = [
  { id: 'robot_breakdown', label: '🤖 Robot Breakdown', desc: 'Simulate sudden hardware fault on an active robot & reassign its pending order.' },
  { id: 'restore_robot', label: '🔧 Restore Failed Robot', desc: 'Bring a failed or battery-depleted robot back online.' },
  { id: 'temp_blockade', label: '🚧 Temporary Aisle Blockade', desc: 'Block a warehouse aisle for 25 ticks and force dynamic detouring.' },
  { id: 'permanent_obstacle', label: '🧱 Permanent Obstacle', desc: 'Place an unexpected permanent obstacle and invalidate intersecting paths.' },
  { id: 'charger_failure', label: '⚡ Charging Station Failure', desc: 'Disable a charging station pad so robots reroute to active stations.' },
  { id: 'order_surge', label: '📈 Urgent Order Surge (+10)', desc: 'Inject 10 high-priority urgent orders immediately into the queue.' },
  { id: 'battery_depletion', label: '🪫 Robot Battery Depletion', desc: 'Drop a robot battery to 5% to verify emergency charging & handoff.' },
  { id: 'dropoff_unavailable', label: '🚫 Dropoff Unavailable', desc: 'Take a delivery dock offline and trigger route replanning.' },
  { id: 'comms_interruption', label: '📡 Comms Interruption (25t)', desc: 'Simulate temporary coordination communication outage.' },
];

export default function StressLabPage() {
  const [report, setReport] = useState<any>(null);
  const [log, setLog] = useState<Array<{ time: string; detail: string }>>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const loadReport = useCallback(async () => {
    try {
      const r = await api.getStressReport();
      setReport(r);
    } catch {
      // ignore if waking
    }
  }, []);

  useEffect(() => {
    loadReport();
    const id = setInterval(loadReport, 2500);
    return () => clearInterval(id);
  }, [loadReport]);

  const trigger = async (id: string) => {
    setBusy(id);
    try {
      const res = await api.injectStressDisruption({ disruption_type: id });
      setLog((prev) => [{ time: `t=${res.tick}`, detail: res.detail }, ...prev.slice(0, 19)]);
      await loadReport();
    } catch (err: any) {
      setLog((prev) => [{ time: 'Error', detail: err.message || 'Disruption failed' }, ...prev.slice(0, 19)]);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div>
        <h1 className="text-3xl font-extrabold text-white">Stress Testing & Failure Simulation Lab</h1>
        <p className="text-xs text-gray-400 mt-1">
          Inject live disruptions into the active warehouse simulator and measure fleet recovery and resilience.
        </p>
      </div>

      {/* Live Resilience Report KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          ['Healthy Robots', report?.healthy_robots ?? 0, 'text-emerald-400'],
          ['Failed / Depleted', report?.failed_robots ?? 0, 'text-rose-400'],
          ['Disabled Chargers', report?.disabled_chargers ?? 0, 'text-amber-400'],
          ['Replan Recoveries', report?.replan_count ?? 0, 'text-purple-400'],
          ['Recovery Index', `${report?.recovery_rate_pct ?? 100}%`, 'text-sky-400'],
        ].map(([lbl, val, cls]) => (
          <div key={String(lbl)} className="bg-surface border border-surface-2 rounded-xl p-3.5">
            <span className="text-[11px] text-gray-400 block">{lbl}</span>
            <span className={`text-2xl font-extrabold font-mono ${cls}`}>{val}</span>
          </div>
        ))}
      </div>

      {/* Disruption Controls */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {DISRUPTIONS.map((d) => (
          <div key={d.id} className="bg-surface border border-surface-2 rounded-xl p-4 flex flex-col justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-white">{d.label}</h3>
              <p className="text-xs text-gray-400 mt-1 leading-relaxed">{d.desc}</p>
            </div>
            <button
              type="button"
              onClick={() => trigger(d.id)}
              disabled={busy === d.id}
              className="w-full py-2 rounded-lg bg-rose-950/70 hover:bg-rose-900 border border-rose-800 text-rose-200 text-xs font-bold transition-colors disabled:opacity-50"
            >
              {busy === d.id ? 'Injecting...' : 'Inject Disruption'}
            </button>
          </div>
        ))}
      </div>

      {/* Disruption Log */}
      <div className="bg-surface border border-surface-2 rounded-xl p-4">
        <h2 className="text-sm font-bold text-white mb-2">Disruption & Recovery Log</h2>
        {log.length === 0 ? (
          <p className="text-xs text-gray-500">No disruptions injected yet in this session.</p>
        ) : (
          <div className="space-y-1.5 text-xs font-mono">
            {log.map((item, i) => (
              <div key={i} className="flex gap-3 text-gray-300 border-b border-gray-800/70 pb-1">
                <span className="text-amber-400 shrink-0">{item.time}</span>
                <span>{item.detail}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
