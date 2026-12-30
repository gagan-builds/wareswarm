'use client';

import React, { useEffect, useState, useMemo } from 'react';
import { api } from '../../lib/api';
import type { SavedRun, SimState } from '../../lib/types';

export default function ReportsPage() {
  const [runs, setRuns] = useState<SavedRun[]>([]);
  const [liveState, setLiveState] = useState<SimState | null>(null);
  const [mlSummary, setMlSummary] = useState<any>(null);

  useEffect(() => {
    api.getRuns().then((r) => Array.isArray(r) && setRuns(r as SavedRun[])).catch(() => {});
    api.getState().then((s) => setLiveState(s as SimState)).catch(() => {});
    api.getMlComparison().then(setMlSummary).catch(() => {});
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
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 print:hidden">
        <div>
          <h1 className="text-3xl font-extrabold text-white">Automated Research Reports</h1>
          <p className="text-xs text-gray-400 mt-1">
            Statistical analysis across recorded runs (mean ± std dev) with PDF/Print, CSV, Excel, and JSON export.
          </p>
        </div>

        <div className="flex flex-wrap gap-2 text-xs">
          <button type="button" onClick={() => window.print()} className="px-4 py-2 bg-accent hover:bg-blue-500 text-white font-bold rounded-lg">
            🖨️ Print / Save PDF
          </button>
          <button type="button" onClick={exportCsv} className="px-3.5 py-2 bg-surface-2 hover:bg-gray-700 border border-gray-700 text-gray-200 font-semibold rounded-lg">
            ↓ CSV
          </button>
          <button type="button" onClick={exportExcel} className="px-3.5 py-2 bg-surface-2 hover:bg-gray-700 border border-gray-700 text-gray-200 font-semibold rounded-lg">
            ↓ Excel (.xls)
          </button>
          <button type="button" onClick={exportJson} className="px-3.5 py-2 bg-surface-2 hover:bg-gray-700 border border-gray-700 text-gray-200 font-semibold rounded-lg">
            ↓ JSON
          </button>
        </div>
      </div>

      <div className="bg-surface border border-surface-2 rounded-2xl p-6 space-y-6">
        <div className="border-b border-surface-2 pb-4">
          <h2 className="text-xl font-extrabold text-white">WareSwarm Experimental Evaluation Report</h2>
          <p className="text-xs text-gray-400 mt-1">
            Methodology: Discrete-tick warehouse robotics simulation comparing uncoordinated single-agent navigation (NAIVE) against priority-ordered Space-Time (x, y, t) reservation & cycle deadlock recovery (SWARM).
          </p>
        </div>

        {stats ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div className="bg-surface-2/60 border border-gray-800 rounded-xl p-3.5">
              <span className="text-gray-400 block">Recorded Experiments</span>
              <span className="text-2xl font-extrabold text-white font-mono">{stats.totalRuns}</span>
              <span className="text-[11px] text-gray-500 block mt-0.5">SWARM: {stats.swarmCount} · NAIVE: {stats.naiveCount}</span>
            </div>
            <div className="bg-surface-2/60 border border-gray-800 rounded-xl p-3.5">
              <span className="text-gray-400 block">SWARM Collisions (Mean ± SD)</span>
              <span className="text-2xl font-extrabold text-emerald-400 font-mono">
                {stats.swarmCollisions.mean} ± {stats.swarmCollisions.std}
              </span>
            </div>
            <div className="bg-surface-2/60 border border-gray-800 rounded-xl p-3.5">
              <span className="text-gray-400 block">NAIVE Collisions (Mean ± SD)</span>
              <span className="text-2xl font-extrabold text-rose-400 font-mono">
                {stats.naiveCollisions.mean} ± {stats.naiveCollisions.std}
              </span>
            </div>
            <div className="bg-surface-2/60 border border-gray-800 rounded-xl p-3.5">
              <span className="text-gray-400 block">SWARM Throughput (Mean ± SD)</span>
              <span className="text-2xl font-extrabold text-sky-400 font-mono">
                {stats.swarmThroughput.mean} ± {stats.swarmThroughput.std}
              </span>
            </div>
          </div>
        ) : (
          <p className="text-xs text-gray-400">
            No saved runs found yet. Run a simulation or NAIVE vs SWARM comparison to populate statistical summaries.
          </p>
        )}

        {mlSummary?.dataset_metadata && (
          <div className="bg-surface-2/40 border border-gray-800 rounded-xl p-4 text-xs space-y-1.5">
            <div className="font-bold text-white">Verified ML Dataset &amp; Model Metadata ({mlSummary.dataset_metadata.dataset_version})</div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-gray-300">
              <span>Raw: {mlSummary.dataset_metadata.raw_sample_count?.toLocaleString()}</span>
              <span>Cleaned: {mlSummary.dataset_metadata.cleaned_sample_count?.toLocaleString()}</span>
              <span>Splits: {mlSummary.dataset_metadata.train_sample_count} / {mlSummary.dataset_metadata.val_sample_count} / {mlSummary.dataset_metadata.test_sample_count}</span>
              <span>Best Model: {mlSummary.evaluation?.best_model ?? '—'}</span>
            </div>
          </div>
        )}

        {liveState && (
          <div className="bg-surface-2/40 border border-gray-800 rounded-xl p-4 text-xs space-y-1">
            <div className="font-bold text-white mb-1">Active Simulator Snapshot (Tick {liveState.tick})</div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-gray-300">
              <span>Mode: {liveState.coordination.toUpperCase()}</span>
              <span>Planner: {liveState.config?.planner}</span>
              <span>Completed: {liveState.metrics.tasks_completed}</span>
              <span>Energy: {liveState.metrics.total_energy_wh ?? 0} Wh</span>
            </div>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-surface-2 text-gray-400 text-left border-b border-surface-2">
                <th className="py-2 px-3">Run</th>
                <th className="py-2 px-3">Map</th>
                <th className="py-2 px-3">Mode</th>
                <th className="py-2 px-3">Planner</th>
                <th className="py-2 px-3">Robots</th>
                <th className="py-2 px-3">Seed</th>
                <th className="py-2 px-3">Tasks</th>
                <th className="py-2 px-3">Collisions</th>
                <th className="py-2 px-3">Throughput</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-2 font-mono">
              {runs.slice(0, 25).map((r) => (
                <tr key={r.id}>
                  <td className="py-2 px-3 text-white">#{r.id}</td>
                  <td className="py-2 px-3 text-gray-300">{r.map_preset}</td>
                  <td className="py-2 px-3 uppercase">{r.coordination}</td>
                  <td className="py-2 px-3">{r.planner}</td>
                  <td className="py-2 px-3">{r.num_robots}</td>
                  <td className="py-2 px-3">{r.seed ?? '—'}</td>
                  <td className="py-2 px-3 text-emerald-400">{r.metrics?.tasks_completed ?? 0}</td>
                  <td className="py-2 px-3 text-rose-400">{r.metrics?.collision_count ?? 0}</td>
                  <td className="py-2 px-3 text-sky-400">{r.metrics?.throughput ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
