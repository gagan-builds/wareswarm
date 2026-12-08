'use client';

import React, { useEffect, useState, useMemo } from 'react';
import { Download, Printer } from 'lucide-react';
import { api } from '../../lib/api';
import type { SavedRun, SimState } from '../../lib/types';

export default function ReportsPage() {
  const [runs, setRuns] = useState<SavedRun[]>([]);
  const [liveState, setLiveState] = useState<SimState | null>(null);

  useEffect(() => {
    api.getRuns().then((r) => Array.isArray(r) && setRuns(r as SavedRun[])).catch(() => {});
    api.getState().then((s) => setLiveState(s as SimState)).catch(() => {});
  }, []);

  const stats = useMemo(() => {
    if (runs.length === 0) return null;
    const calc = (arr: number[]) => {
      if (!arr.length) return { mean: 0, std: 0 };
      const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
      const variance = arr.reduce((a, b) => a + (b - mean) ** 2, 0) / arr.length;
      return { mean: Number(mean.toFixed(2)), std: Number(Math.sqrt(variance).toFixed(2)) };
    };
    const swarm = runs.filter((r) => r.coordination === 'swarm' && r.metrics);
    const naive = runs.filter((r) => r.coordination === 'naive' && r.metrics);
    return {
      totalRuns: runs.length,
      swarmCount: swarm.length,
      naiveCount: naive.length,
      swarmCollisions: calc(swarm.map((r) => r.metrics?.collision_count ?? 0)),
      naiveCollisions: calc(naive.map((r) => r.metrics?.collision_count ?? 0)),
      swarmThroughput: calc(swarm.map((r) => r.metrics?.throughput ?? 0)),
      naiveThroughput: calc(naive.map((r) => r.metrics?.throughput ?? 0)),
    };
  }, [runs]);

  const exportCsv = () => {
    const cols = ['id', 'map_preset', 'coordination', 'planner', 'num_robots', 'seed', 'total_ticks', 'tasks_completed', 'collisions', 'deadlocks', 'throughput'];
    const lines = runs.map((r) =>
      [
        r.id, r.map_preset, r.coordination, r.planner, r.num_robots, r.seed ?? '', r.total_ticks,
        r.metrics?.tasks_completed ?? 0, r.metrics?.collision_count ?? 0,
        r.metrics?.deadlocks_detected ?? 0, r.metrics?.throughput ?? 0,
      ].join(',')
    );
    const blob = new Blob([[cols.join(','), ...lines].join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'wareswarm_research_report.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportExcel = () => {
    const rowsHtml = runs
      .map(
        (r) =>
          `<tr><td>${r.id}</td><td>${r.map_preset}</td><td>${r.coordination}</td><td>${r.planner}</td><td>${r.num_robots}</td><td>${r.seed ?? ''}</td><td>${r.total_ticks}</td><td>${r.metrics?.tasks_completed ?? 0}</td><td>${r.metrics?.collision_count ?? 0}</td><td>${r.metrics?.throughput ?? 0}</td></tr>`
      )
      .join('');
    const html = `<html><body><table><tr><th>ID</th><th>Preset</th><th>Mode</th><th>Planner</th><th>Robots</th><th>Seed</th><th>Ticks</th><th>Tasks</th><th>Collisions</th><th>Throughput</th></tr>${rowsHtml}</table></body></html>`;
    const blob = new Blob([html], { type: 'application/vnd.ms-excel' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'wareswarm_research_report.xls';
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportJson = () => {
    const payload = { generated_at: new Date().toISOString(), summary: stats, live_metrics: liveState?.metrics ?? null, runs };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'wareswarm_research_report.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 print:hidden">
        <div>
          <h1 className="text-2xl font-semibold text-ink tracking-tight">Experimental reports</h1>
          <p className="text-sm text-muted mt-1">
            Statistical summary across saved simulation runs with printable PDF, CSV, Excel, and JSON export.
          </p>
        </div>

        <div className="flex flex-wrap gap-2 text-xs">
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3.5 py-1.5 bg-accent hover:opacity-90 text-white font-medium rounded inline-flex items-center gap-1.5"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print / PDF</span>
          </button>
          <button
            type="button"
            onClick={exportCsv}
            className="px-3 py-1.5 bg-surface-2 hover:bg-gray-700 border border-subtle text-ink font-medium rounded inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={exportExcel}
            className="px-3 py-1.5 bg-surface-2 hover:bg-gray-700 border border-subtle text-ink font-medium rounded inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Excel</span>
          </button>
          <button
            type="button"
            onClick={exportJson}
            className="px-3 py-1.5 bg-surface-2 hover:bg-gray-700 border border-subtle text-ink font-medium rounded inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>JSON</span>
          </button>
        </div>
      </div>

      <div className="bg-surface border border-subtle rounded p-6 space-y-6">
        <div className="border-b border-subtle pb-4">
          <h2 className="text-lg font-medium text-ink">WareSwarm quantitative evaluation report</h2>
          <p className="text-xs text-muted mt-1 leading-relaxed">
            Methodology: Discrete-tick simulation benchmark evaluating uncoordinated single-agent navigation (Naive) against Space-Time (x, y, t) reservation tables paired with cycle/push-back deadlock recovery (Swarm).
          </p>
        </div>

        {stats ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-subtle rounded divide-y sm:divide-y-0 sm:divide-x divide-subtle text-xs">
            <div className="p-3.5">
              <span className="text-muted block">Recorded experiments</span>
              <span className="text-xl font-semibold text-ink font-mono mt-1 block">{stats.totalRuns}</span>
              <span className="text-[11px] text-muted font-mono">Swarm: {stats.swarmCount} · Naive: {stats.naiveCount}</span>
            </div>
            <div className="p-3.5">
              <span className="text-muted block">Swarm collisions (Mean ± SD)</span>
              <span className="text-xl font-semibold text-success font-mono mt-1 block">
                {stats.swarmCollisions.mean} ± {stats.swarmCollisions.std}
              </span>
            </div>
            <div className="p-3.5">
              <span className="text-muted block">Naive collisions (Mean ± SD)</span>
              <span className="text-xl font-semibold text-danger font-mono mt-1 block">
                {stats.naiveCollisions.mean} ± {stats.naiveCollisions.std}
              </span>
            </div>
            <div className="p-3.5">
              <span className="text-muted block">Swarm throughput (Mean ± SD)</span>
              <span className="text-xl font-semibold text-accent font-mono mt-1 block">
                {stats.swarmThroughput.mean} ± {stats.swarmThroughput.std}
              </span>
            </div>
          </div>
        ) : (
          <p className="text-xs text-muted">
            No saved runs available yet. Run or save benchmarks in the Simulator or Algorithm Lab to populate statistics.
          </p>
        )}

        {liveState && (
          <div className="border border-subtle rounded p-3.5 bg-surface-2/40 text-xs">
            <div className="font-medium text-ink mb-1.5">Active session telemetry (Tick {liveState.tick})</div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-muted">
              <span>Mode: {liveState.coordination}</span>
              <span>Planner: {liveState.config?.planner}</span>
              <span>Deliveries: {liveState.metrics.tasks_completed}</span>
              <span>Energy: {liveState.metrics.total_energy_wh ?? 0} Wh</span>
            </div>
          </div>
        )}

        <div className="overflow-x-auto border border-subtle rounded">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-surface-2 text-muted text-left border-b border-subtle">
                <th className="py-2 px-3 font-medium">Run</th>
                <th className="py-2 px-3 font-medium">Preset</th>
                <th className="py-2 px-3 font-medium">Mode</th>
                <th className="py-2 px-3 font-medium">Planner</th>
                <th className="py-2 px-3 font-medium">Robots</th>
                <th className="py-2 px-3 font-medium">Seed</th>
                <th className="py-2 px-3 font-medium">Tasks</th>
                <th className="py-2 px-3 font-medium">Collisions</th>
                <th className="py-2 px-3 font-medium">Throughput</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-subtle font-mono">
              {runs.slice(0, 25).map((r) => (
                <tr key={r.id} className="hover:bg-surface-2/40">
                  <td className="py-2 px-3 text-ink">#{r.id}</td>
                  <td className="py-2 px-3 text-muted">{r.map_preset}</td>
                  <td className="py-2 px-3 text-ink">{r.coordination}</td>
                  <td className="py-2 px-3 text-muted">{r.planner}</td>
                  <td className="py-2 px-3 text-ink">{r.num_robots}</td>
                  <td className="py-2 px-3 text-muted">{r.seed ?? '—'}</td>
                  <td className="py-2 px-3 text-ink">{r.metrics?.tasks_completed ?? 0}</td>
                  <td className={`py-2 px-3 ${(r.metrics?.collision_count ?? 0) > 0 ? 'text-danger' : 'text-success'}`}>
                    {r.metrics?.collision_count ?? 0}
                  </td>
                  <td className="py-2 px-3 text-ink">{r.metrics?.throughput ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
