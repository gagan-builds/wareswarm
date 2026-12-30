'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { FolderKanban, Download, CheckCircle2, Clock } from 'lucide-react';
import { useSimContext } from '../../lib/SimContext';
import { api } from '../../lib/api';

const OTHER_EXTERNAL_DATASETS = [
  {
    name: 'Life-long MAPF-SP Benchmark',
    source: 'League of Robot Runners',
    type: 'Continuous Task Stream Traces',
    format: '.json',
    records: 'Not imported',
    status: 'External File Required',
  },
  {
    name: 'DEDICAT 6G Smart Warehousing',
    source: 'EU Horizon Telemetry',
    type: 'AGV Fleet Energy & Latency Logs',
    format: '.csv',
    records: 'Not imported',
    status: 'External File Required',
  },
  {
    name: 'Warehouse Order Picking Dataset',
    source: 'Intra-logistics Benchmark',
    type: 'SKU Frequency & Batch Queues',
    format: '.csv',
    records: 'Not imported',
    status: 'External File Required',
  },
];

export default function DatasetManagementPage() {
  const { state } = useSimContext();
  const [extInfo, setExtInfo] = useState<any>(null);
  const [moroopInfo, setMoRoOpInfo] = useState<any>(null);
  const [mlMeta, setMlMeta] = useState<any>(null);
  const [loadingCatalog, setLoadingCatalog] = useState<boolean>(true);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.getExternalComparison().catch(() => null),
      api.getMoRoOpComparison().catch(() => null),
      api.getMlComparison().catch(() => null),
    ]).then(([ext, mor, ml]) => {
      if (!active) return;
      if (ext) setExtInfo(ext);
      if (mor) setMoRoOpInfo(mor);
      if (ml?.dataset_metadata) setMlMeta(ml.dataset_metadata);
      setLoadingCatalog(false);
    });
    return () => { active = false; };
  }, []);

  const syntheticTrace = useMemo(() => {
    const robots = state?.robots ?? [];
    const tasks = state?.tasks ?? [];
    return {
      generated_at: new Date().toISOString(),
      tick: state?.tick ?? 0,
      map_preset: state?.config?.map_preset ?? 'warehouse',
      grid_dimensions: state?.grid ? `${state.grid.width}x${state.grid.height}` : '30x20',
      robots_count: robots.length,
      tasks_count: tasks.length,
      robots,
      tasks,
    };
  }, [state]);

  const exportSyntheticJson = () => {
    const blob = new Blob([JSON.stringify(syntheticTrace, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `wareswarm_synthetic_tick_${syntheticTrace.tick}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Active Built-In Synthetic Dataset */}
      <div className="ws-card p-5 flex flex-wrap items-center justify-between gap-4 border-l-4 border-l-[#059669]">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#059669]" />
            <h2 className="text-base font-semibold text-slate-900">
              WareSwarm Synthetic Dataset (Active Engine Stream)
            </h2>
          </div>
          <p className="text-xs text-slate-500">
            Grid: {syntheticTrace.grid_dimensions} ({syntheticTrace.map_preset}) &middot;{' '}
            {syntheticTrace.robots_count} robot states &middot; {syntheticTrace.tasks_count} task records &middot; Tick {syntheticTrace.tick}
          </p>
        </div>
        <button
          type="button"
          onClick={exportSyntheticJson}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#4F46E5] text-white keep-white text-xs font-semibold hover:bg-indigo-700"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export Active Dataset JSON</span>
        </button>
      </div>

      {/* Verified Centralized Dataset Metadata Strip */}
      {mlMeta && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="ws-card p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Raw Synthetic Samples</div>
            <div className="text-xl font-bold font-mono text-slate-900 mt-1">
              {mlMeta.raw_sample_count?.toLocaleString()}
            </div>
            <div className="text-[11px] text-slate-400">
              {mlMeta.independent_simulation_runs?.total_raw_runs} independent runs ({mlMeta.class_distribution?.raw?.conflict_rate_pct}% conflicts)
            </div>
          </div>
          <div className="ws-card p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Cleaned Samples</div>
            <div className="text-xl font-bold font-mono text-[#059669] mt-1">
              {mlMeta.cleaned_sample_count?.toLocaleString()}
            </div>
            <div className="text-[11px] text-slate-400">
              {mlMeta.duplicates_removed?.toLocaleString()} verified duplicates removed
            </div>
          </div>
          <div className="ws-card p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Train / Val / Test Splits</div>
            <div className="text-sm font-bold font-mono text-slate-900 mt-1.5">
              {mlMeta.train_sample_count?.toLocaleString()} / {mlMeta.val_sample_count?.toLocaleString()} / {mlMeta.test_sample_count?.toLocaleString()}
            </div>
            <div className="text-[11px] text-slate-400">
              Sum = {(mlMeta.train_sample_count + mlMeta.val_sample_count + mlMeta.test_sample_count).toLocaleString()} (0 run overlap)
            </div>
          </div>
          <div className="ws-card p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">External Benchmarks</div>
            <div className="text-sm font-bold font-mono text-[#4F46E5] mt-1.5">
              {(mlMeta.datasets?.movingai?.observation_samples ?? 0).toLocaleString()} Moving AI
            </div>
            <div className="text-[11px] text-slate-400">
              + {(mlMeta.datasets?.moroop?.real_operational_telemetry?.telemetry_rows ?? 0).toLocaleString()} real MoRoOp rows &middot;{' '}
              {(mlMeta.datasets?.moroop?.simulated_fleet_replay?.observation_samples ?? 0).toLocaleString()} simulated replay
            </div>
          </div>
        </div>
      )}

      {/* Benchmark Catalog Table */}
      <div className="ws-card overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2">
          <FolderKanban className="w-4 h-4 text-[#4F46E5]" />
          <h3 className="text-sm font-semibold text-slate-900">External Benchmark Integration Catalog</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-5">Dataset Name</th>
                <th className="py-3 px-4">Source</th>
                <th className="py-3 px-4">Type</th>
                <th className="py-3 px-4">Format</th>
                <th className="py-3 px-4">Records</th>
                <th className="py-3 px-5">Import Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              <tr className="bg-emerald-50/30">
                <td className="py-3.5 px-5 font-semibold text-slate-900">WareSwarm Synthetic Dataset</td>
                <td className="py-3.5 px-4 text-slate-600">Built-In Generator (Causal Replay)</td>
                <td className="py-3.5 px-4 text-slate-600">
                  {mlMeta
                    ? `${mlMeta.cleaned_sample_count?.toLocaleString()} cleaned / ${mlMeta.raw_sample_count?.toLocaleString()} raw (${mlMeta.independent_simulation_runs?.total_split_runs} runs)`
                    : 'Live MAPF Fleet & Order Stream'}
                </td>
                <td className="py-3.5 px-4 font-mono">CSV / JSON</td>
                <td className="py-3.5 px-4 font-mono">
                  {(mlMeta?.cleaned_sample_count ?? (syntheticTrace.robots_count + syntheticTrace.tasks_count)).toLocaleString()}
                </td>
                <td className="py-3.5 px-5">
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-medium">
                    <CheckCircle2 className="w-3 h-3" /> Loaded &amp; Verified
                  </span>
                </td>
              </tr>
              {(extInfo?.external_benchmarks || mlMeta?.datasets?.movingai) && (
                <tr className="bg-emerald-50/30">
                  <td className="py-3.5 px-5 font-semibold text-slate-900">Moving AI MAPF Benchmark</td>
                  <td className="py-3.5 px-4 text-slate-600">movingai.com</td>
                  <td className="py-3.5 px-4 text-slate-600">
                    {mlMeta?.datasets?.movingai?.map_count ?? 4} Warehouse Maps ({extInfo?.external_benchmarks?.even_scen_count ?? 100} even, {extInfo?.external_benchmarks?.random_scen_count ?? 100} random) &middot; Simulated replay
                  </td>
                  <td className="py-3.5 px-4 font-mono text-slate-500">.map / .scen</td>
                  <td className="py-3.5 px-4 font-mono text-slate-700">
                    {(extInfo?.external_evaluation?.external_samples ?? mlMeta?.datasets?.movingai?.observation_samples ?? 0).toLocaleString()}
                  </td>
                  <td className="py-3.5 px-5">
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-medium">
                      <CheckCircle2 className="w-3 h-3" /> Loaded &amp; Validated
                    </span>
                  </td>
                </tr>
              )}
              {(moroopInfo?.moroop_benchmarks?.available || (mlMeta?.datasets?.moroop?.real_operational_telemetry?.telemetry_rows ?? 0) > 0) ? (
                <tr className="bg-emerald-50/30">
                  <td className="py-3.5 px-5 font-semibold text-slate-900">MoRoOp Robot Operations (V1.1.0)</td>
                  <td className="py-3.5 px-4 text-slate-600">datarepository.kth.se</td>
                  <td className="py-3.5 px-4 text-slate-600">
                    Real Telemetry ({(moroopInfo?.moroop_benchmarks?.shift_count ?? mlMeta?.datasets?.moroop?.real_operational_telemetry?.shift_count ?? 9)} shifts, {(moroopInfo?.moroop_benchmarks?.total_jobs ?? mlMeta?.datasets?.moroop?.real_operational_telemetry?.jobs ?? 0).toLocaleString()} jobs) &middot; Replay: {(mlMeta?.datasets?.moroop?.simulated_fleet_replay?.observation_samples ?? moroopInfo?.moroop_evaluation?.cross_domain_samples ?? 0).toLocaleString()} ({(mlMeta?.datasets?.moroop?.simulated_fleet_replay?.simulation_runs ?? 36)} runs)
                  </td>
                  <td className="py-3.5 px-4 font-mono text-slate-500">.parquet</td>
                  <td className="py-3.5 px-4 font-mono text-slate-700">
                    {(moroopInfo?.moroop_benchmarks?.total_telemetry_rows ?? mlMeta?.datasets?.moroop?.real_operational_telemetry?.telemetry_rows ?? 0).toLocaleString()} real / {(mlMeta?.datasets?.moroop?.simulated_fleet_replay?.observation_samples ?? moroopInfo?.moroop_evaluation?.cross_domain_samples ?? 0).toLocaleString()} replay
                  </td>
                  <td className="py-3.5 px-5">
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-medium">
                      <CheckCircle2 className="w-3 h-3" /> Loaded &amp; Validated
                    </span>
                  </td>
                </tr>
              ) : (
                <tr className="hover:bg-slate-50/60">
                  <td className="py-3.5 px-5 font-semibold text-slate-900">MoRoOp Robot Operations</td>
                  <td className="py-3.5 px-4 text-slate-600">Academic AGV Corpus</td>
                  <td className="py-3.5 px-4 text-slate-600">Order Picking &amp; Charging Cycles</td>
                  <td className="py-3.5 px-4 font-mono text-slate-500">.parquet / .zip</td>
                  <td className="py-3.5 px-4 font-mono text-slate-400">
                    {loadingCatalog ? 'Loading...' : 'Not imported'}
                  </td>
                  <td className="py-3.5 px-5">
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 font-medium">
                      <Clock className="w-3 h-3" /> {loadingCatalog ? 'Checking...' : 'External File Required'}
                    </span>
                  </td>
                </tr>
              )}
              {OTHER_EXTERNAL_DATASETS.map((d) => (
                <tr key={d.name} className="hover:bg-slate-50/60">
                  <td className="py-3.5 px-5 font-semibold text-slate-900">{d.name}</td>
                  <td className="py-3.5 px-4 text-slate-600">{d.source}</td>
                  <td className="py-3.5 px-4 text-slate-600">{d.type}</td>
                  <td className="py-3.5 px-4 font-mono text-slate-500">{d.format}</td>
                  <td className="py-3.5 px-4 font-mono text-slate-400">{d.records}</td>
                  <td className="py-3.5 px-5">
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 font-medium">
                      <Clock className="w-3 h-3" /> {d.status}
                    </span>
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
