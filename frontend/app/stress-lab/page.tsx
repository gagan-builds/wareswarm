'use client';

import React, { useEffect, useState, useCallback } from 'react';
import {
  Ban,
  BatteryWarning,
  Construction,
  PackagePlus,
  ShieldAlert,
  TrendingUp,
  WifiOff,
  Wrench,
  ZapOff,
} from 'lucide-react';
import { api } from '../../lib/api';

const DISRUPTIONS = [
  { id: 'robot_breakdown', label: 'Robot breakdown', desc: 'Simulate hardware fault on an active unit and reassign its pending task.', icon: ShieldAlert },
  { id: 'restore_robot', label: 'Restore failed robot', desc: 'Bring a faulted or battery-depleted robot back into service.', icon: Wrench },
  { id: 'temp_blockade', label: 'Temporary aisle blockade', desc: 'Block a main aisle for 25 ticks to verify dynamic detours.', icon: Construction },
  { id: 'permanent_obstacle', label: 'Permanent obstacle', desc: 'Insert a persistent floor obstacle and invalidate intersecting paths.', icon: Ban },
  { id: 'charger_failure', label: 'Charging station failure', desc: 'Disable a charging bay so low-battery units divert cleanly.', icon: ZapOff },
  { id: 'order_surge', label: 'Urgent order surge (+10)', desc: 'Inject 10 high-priority orders immediately into the queue.', icon: TrendingUp },
  { id: 'battery_depletion', label: 'Low battery event', desc: 'Drop unit battery to 5% to test charging diversion and task handoff.', icon: BatteryWarning },
  { id: 'dropoff_unavailable', label: 'Dropoff dock offline', desc: 'Disable a delivery dock and force destination replanning.', icon: PackagePlus },
  { id: 'comms_interruption', label: 'Comms interruption (25t)', desc: 'Simulate brief fleet coordination link outage.', icon: WifiOff },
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
      // ignore if backend unavailable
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
      setLog((prev) => [{ time: 'Error', detail: err.message || 'Disruption injection failed' }, ...prev.slice(0, 19)]);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-ink tracking-tight">Stress testing &amp; fault lab</h1>
        <p className="text-sm text-muted mt-1">
          Inject controlled disruptions into the live simulator and measure fleet resilience, task handoff, and recovery rate.
        </p>
      </div>

      {/* Live Resilience Readout */}
      <div className="grid grid-cols-2 sm:grid-cols-5 border border-subtle rounded bg-surface divide-y sm:divide-y-0 sm:divide-x divide-subtle">
        {[
          ['Healthy robots', report?.healthy_robots ?? 0, 'text-success'],
          ['Failed / depleted', report?.failed_robots ?? 0, 'text-danger'],
          ['Disabled chargers', report?.disabled_chargers ?? 0, 'text-warning'],
          ['Replan recoveries', report?.replan_count ?? 0, 'text-accent'],
          ['Availability index', `${report?.recovery_rate_pct ?? 100}%`, 'text-ink'],
        ].map(([lbl, val, cls]) => (
          <div key={String(lbl)} className="p-3.5">
            <span className="text-xs text-muted block">{lbl}</span>
            <span className={`text-xl font-semibold font-mono mt-0.5 block ${cls}`}>{val}</span>
          </div>
        ))}
      </div>

      {/* Fault Controls Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {DISRUPTIONS.map((d) => {
          const Icon = d.icon;
          const isRestore = d.id === 'restore_robot';
          return (
            <div key={d.id} className="bg-surface border border-subtle rounded p-4 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-sm font-medium text-ink">
                  <Icon className="w-4 h-4 text-muted shrink-0" />
                  <span>{d.label}</span>
                </div>
                <p className="text-xs text-muted mt-1.5 leading-relaxed">{d.desc}</p>
              </div>
              <button
                type="button"
                onClick={() => trigger(d.id)}
                disabled={busy === d.id}
                className={`w-full py-1.5 px-3 rounded border text-xs font-medium transition-colors duration-150 disabled:opacity-50 ${
                  isRestore
                    ? 'bg-surface-2 hover:bg-gray-700 border-subtle text-ink'
                    : 'bg-danger/10 hover:bg-danger/20 border-danger/30 text-danger'
                }`}
              >
                {busy === d.id ? 'Injecting...' : isRestore ? 'Restore service' : 'Inject fault'}
              </button>
            </div>
          );
        })}
      </div>

      {/* Event Log Table */}
      <div className="bg-surface border border-subtle rounded overflow-hidden">
        <div className="px-4 py-2.5 border-b border-subtle bg-surface-2">
          <h2 className="text-xs font-medium text-ink">Disruption &amp; recovery log</h2>
        </div>
        <div className="p-3">
          {log.length === 0 ? (
            <p className="text-xs text-muted py-3 text-center">No disruptions triggered in this session.</p>
          ) : (
            <div className="divide-y divide-subtle text-xs font-mono">
              {log.map((item, i) => (
                <div key={i} className="flex gap-3 py-1.5 text-ink">
                  <span className="text-warning shrink-0 w-12">{item.time}</span>
                  <span>{item.detail}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
