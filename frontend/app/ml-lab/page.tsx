'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  FlaskConical,
  Download,
  RefreshCw,
  Database,
  ShieldAlert,
  Play,
  Activity,
  Award,
  CheckCircle2,
  BarChart3,
  FolderOpen,
} from 'lucide-react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { useSimContext } from '../../lib/SimContext';
import { api } from '../../lib/api';

const MODEL_LABELS: Record<string, string> = {
  logistic_regression: 'Logistic Regression',
  knn: 'K-Nearest Neighbors (KNN)',
  random_forest: 'Random Forest',
};

const MODEL_COLORS: Record<string, string> = {
  logistic_regression: '#4F46E5',
  knn: '#0EA5E9',
  random_forest: '#059669',
};

export default function MlLabPage() {
  const { state, refresh } = useSimContext();
  const [payload, setPayload] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [selectedModel, setSelectedModel] = useState<string>('random_forest');
  const [livePreds, setLivePreds] = useState<any[]>([]);
  const [expHistory, setExpHistory] = useState<Array<{ time: string; action: string; detail: string }>>([]);

  const mlEnabled = Boolean(state?.config?.ml_enabled);
  const simModel = state?.config?.ml_model || 'random_forest';

  const loadComparison = async () => {
    setLoading(true);
    try {
      const res = await api.getMlComparison();
      setPayload(res);
      if (res?.evaluation?.best_model) {
        setSelectedModel(res.evaluation.best_model);
      }
    } catch {
      setPayload(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadComparison();
  }, []);

  // Poll live fleet conflict predictions when ML assist is enabled or simulation steps
  useEffect(() => {
    if (!state) return;
    if (state.ml_predictions && state.ml_predictions.length > 0) {
      setLivePreds(state.ml_predictions);
      return;
    }
    api
      .getMlLivePredictions(selectedModel)
      .then((res) => setLivePreds(res?.predictions || []))
      .catch(() => {});
  }, [state?.tick, selectedModel, state]);

  const evaluated = Boolean(payload?.evaluated);
  const snapshotMode = Boolean(payload?.snapshot_mode);
  const modelsMap = payload?.evaluation?.models || {};
  const activeStats = modelsMap[selectedModel] || null;
  const ds = payload?.dataset_summary;
  const dsMeta = payload?.dataset_metadata;
  const preproc = payload?.preprocessing_report;
  const corr = payload?.correlation_matrix;
  const ablation = payload?.ablation;
  const external = payload?.external_benchmarks;
  const extEval = payload?.external_evaluation;
  const moroop = payload?.moroop_benchmarks;
  const moroopEval = payload?.moroop_evaluation;
  const graphs: Array<{ category: string; name: string; png_file: string; pdf_file: string }> =
    payload?.graphs || [];

  const [mvMap, setMvMap] = useState('warehouse-10-20-10-2-1');
  const [mvType, setMvType] = useState<'even' | 'random'>('even');
  const [mvRobots, setMvRobots] = useState<number>(20);
  const [mvStatus, setMvStatus] = useState<string | null>(null);

  const [mroShift, setMroShift] = useState('2026_07_27_evening');
  const [mroRobots, setMroRobots] = useState<number>(10);
  const [mroStatus, setMroStatus] = useState<string | null>(null);

  const handleToggleMlSim = async () => {
    await api.configure({
      ml_enabled: !mlEnabled,
      ml_model: selectedModel,
    });
    await refresh();
  };

  const handleGenerateDataset = async () => {
    setBusyAction('Generating 22,000+ interaction samples...');
    try {
      const res = await api.generateMlDataset(22000);
      await loadComparison();
      setExpHistory((h) => [
        {
          time: new Date().toLocaleTimeString(),
          action: 'Dataset Generated',
          detail: `${res?.dataset?.total_samples ?? 0} samples across ${res?.dataset?.num_independent_runs ?? 0} runs`,
        },
        ...h,
      ]);
      setBusyAction(null);
    } catch {
      setBusyAction('Backend server offline — start FastAPI backend to regenerate dataset live.');
    }
  };

  const handleTrainModels = async () => {
    setBusyAction('Training LogReg, KNN, Random Forest + Generating IEEE Graphs...');
    try {
      const res = await api.trainMlModels();
      await loadComparison();
      setExpHistory((h) => [
        {
          time: new Date().toLocaleTimeString(),
          action: 'Training Complete',
          detail: `Best: ${res?.best_model || 'N/A'} · ${res?.graphs_exported ?? 0} files exported`,
        },
        ...h,
      ]);
      setBusyAction(null);
    } catch {
      setBusyAction('Backend server offline — displaying saved offline-trained models & metrics.');
    }
  };

  const exportCsv = () => {
    const entries = Object.entries(modelsMap);
    if (!entries.length) return;
    const headers = [
      'model',
      'accuracy',
      'precision',
      'recall',
      'f1_score',
      'specificity',
      'roc_auc',
      'pr_auc',
      'cv_f1_mean',
      'cv_f1_std',
      'training_time_sec',
      'prediction_time_per_sample_ms',
    ];
    const rows = entries.map(([name, m]: [string, any]) =>
      [
        name,
        m.accuracy,
        m.precision,
        m.recall,
        m.f1_score,
        m.specificity,
        m.roc_auc,
        m.pr_auc,
        m.cv_f1_mean,
        m.cv_f1_std,
        m.training_time_sec,
        m.prediction_time_per_sample_ms,
      ].join(',')
    );
    const blob = new Blob([[headers.join(','), ...rows].join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'wareswarm_ml_model_comparison.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportJson = () => {
    if (!payload) return;
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'wareswarm_ml_research_results.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  // Merge combined ROC points cleanly for Recharts
  const combinedRocData = useMemo(() => {
    if (!evaluated) return [];
    const basePts = modelsMap.random_forest?.roc_curve || modelsMap.logistic_regression?.roc_curve || [];
    return basePts.map((pt: any, idx: number) => ({
      fpr: pt.x,
      logistic_regression: modelsMap.logistic_regression?.roc_curve?.[idx]?.y ?? null,
      knn: modelsMap.knn?.roc_curve?.[idx]?.y ?? null,
      random_forest: modelsMap.random_forest?.roc_curve?.[idx]?.y ?? null,
    }));
  }, [evaluated, modelsMap]);

  const individualRocData = useMemo(() => {
    if (!evaluated) return {};
    const out: Record<string, Array<{ fpr: number; tpr: number; baseline: number }>> = {};
    for (const key of ['logistic_regression', 'knn', 'random_forest']) {
      const pts = modelsMap[key]?.roc_curve || [];
      out[key] = pts.map((pt: any) => ({
        fpr: Number(pt.x),
        tpr: Number(pt.y),
        baseline: Number(pt.x),
      }));
    }
    return out;
  }, [evaluated, modelsMap]);

  // Ablation summary bar data
  const ablationChartData = useMemo(() => {
    if (!ablation?.summary_by_mode) return [];
    return Object.entries(ablation.summary_by_mode).map(([mode, s]: [string, any]) => ({
      mode: mode === 'baseline_no_ml' ? 'No ML' : MODEL_LABELS[mode]?.split(' ')[0] || mode,
      collisions: s.avg_collisions,
      tasks: s.avg_tasks_completed,
      throughput: s.avg_throughput,
      wait: s.avg_waiting_time,
    }));
  }, [ablation]);

  return (
    <div className="space-y-6">
      {/* Top Action & ML Simulator Integration Bar */}
      <div className="ws-card p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-[19px] font-semibold text-slate-900">
              ML Research Lab — Conflict Prediction &amp; Ablation Suite
            </h2>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                evaluated
                  ? snapshotMode
                    ? 'bg-indigo-50 text-[#4F46E5]'
                    : 'bg-emerald-50 text-emerald-700'
                  : 'bg-amber-50 text-amber-700'
              }`}
            >
              {evaluated
                ? snapshotMode
                  ? 'Offline Snapshot (Saved Results)'
                  : 'Evaluated (Genuine Test Results)'
                : 'Not yet evaluated'}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Predicts 5-tick lookahead pairwise movement conflicts using scikit-learn pipelines while retaining deterministic SWARM collision safety.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleToggleMlSim}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors ${
              mlEnabled
                ? 'bg-[#059669] border-[#059669] text-white keep-white'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Play className="w-3.5 h-3.5" />
            <span>{mlEnabled ? `ML Assist Active (${simModel})` : 'Enable ML Assist in Simulator'}</span>
          </button>

          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={handleGenerateDataset}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 disabled:opacity-50"
          >
            <Database className="w-3.5 h-3.5 text-[#4F46E5]" />
            <span>Generate Dataset</span>
          </button>

          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={handleTrainModels}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#4F46E5] hover:bg-indigo-700 text-white keep-white text-xs font-semibold disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busyAction ? 'animate-spin' : ''}`} />
            <span>Train &amp; Evaluate</span>
          </button>

          <button
            type="button"
            disabled={!evaluated}
            onClick={exportCsv}
            className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" /> CSV
          </button>
          <button
            type="button"
            disabled={!evaluated}
            onClick={exportJson}
            className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" /> JSON
          </button>
        </div>
      </div>

      {busyAction && (
        <div className="ws-card px-4 py-3 border-l-4 border-l-[#4F46E5] text-xs font-medium text-[#4F46E5]">
          {busyAction}
        </div>
      )}

      {/* Dataset Overview Row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="ws-card p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Dataset Samples (Raw / Cleaned)
          </div>
          <div className="text-2xl font-bold font-mono text-slate-900 mt-1">
            {dsMeta?.cleaned_sample_count
              ? dsMeta.cleaned_sample_count.toLocaleString()
              : ds?.total_samples
              ? ds.total_samples.toLocaleString()
              : 'Not generated'}
          </div>
          <div className="text-[11px] text-slate-400">
            {dsMeta
              ? `${dsMeta.raw_sample_count?.toLocaleString()} raw · ${dsMeta.duplicates_removed?.toLocaleString()} dups removed (${dsMeta.class_distribution?.raw?.conflict_rate_pct ?? ds?.conflict_rate_pct}% conflicts)`
              : ds
              ? `${ds.num_independent_runs} independent runs · ${ds.conflict_rate_pct}% conflict`
              : '—'}
          </div>
        </div>
        <div className="ws-card p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Verified Group Splits (Train / Val / Test)
          </div>
          <div className="text-base font-bold font-mono text-slate-900 mt-2">
            {dsMeta
              ? `${dsMeta.train_sample_count?.toLocaleString()} / ${dsMeta.val_sample_count?.toLocaleString()} / ${dsMeta.test_sample_count?.toLocaleString()}`
              : preproc
              ? `${preproc.splits.train_samples.toLocaleString()} / ${preproc.splits.val_samples.toLocaleString()} / ${preproc.splits.test_samples.toLocaleString()}`
              : 'Not yet evaluated'}
          </div>
          <div className="text-[11px] text-slate-400">
            {dsMeta
              ? `Sum = ${dsMeta.cleaned_sample_count?.toLocaleString()} across ${dsMeta.independent_simulation_runs?.total_split_runs} runs (0 overlap)`
              : preproc
              ? `Val ${preproc.splits.val_samples} · Test ${preproc.splits.test_samples} (0 leakage)`
              : '70% / 15% / 15% by run_id'}
          </div>
        </div>
        <div className="ws-card p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Best Selected Model &amp; Thresholds
          </div>
          <div className="text-lg font-bold text-[#4F46E5] mt-1.5 flex items-center gap-1.5">
            <Award className="w-4 h-4 shrink-0" />
            <span>
              {evaluated ? MODEL_LABELS[payload.evaluation.best_model] || payload.evaluation.best_model : 'Not yet evaluated'}
            </span>
          </div>
          <div className="text-[11px] text-slate-400">
            {evaluated && activeStats?.classification_threshold !== undefined
              ? `Cls thr: ${Number(activeStats.classification_threshold).toFixed(2)} · Interv thr: ${Number(activeStats.intervention_threshold ?? activeStats.classification_threshold).toFixed(2)}`
              : 'Validation F2 + Recall + PR-AUC'}
          </div>
        </div>
        <div className="ws-card p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            External MAPF &amp; AGV Benchmarks
          </div>
          <div className="text-sm font-semibold text-slate-800 mt-2">
            {external?.available && moroop?.available
              ? `${external.map_files.length} Moving AI + ${moroop.shift_count} MoRoOp Shifts`
              : external?.available
              ? `${external.map_files.length} Moving AI Maps`
              : 'Local Importer Ready'}
          </div>
          <div className="text-[11px] text-slate-400 truncate">
            {moroop?.available
              ? `${(extEval?.external_samples ?? 0).toLocaleString()} Moving AI · ${moroop.total_telemetry_rows?.toLocaleString()} MoRoOp rows`
              : external?.available
              ? external.map_files.join(', ')
              : 'Add .map/.scen or .zip to ml/datasets/external/'}
          </div>
        </div>
      </div>

      {/* Model Selector & KPI Cards */}
      <div className="ws-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FlaskConical className="w-4 h-4 text-[#4F46E5]" />
            <h3 className="text-sm font-semibold text-slate-900">Selected Model Evaluation Metrics</h3>
          </div>
          <div className="flex bg-slate-100 p-1 rounded-xl">
            {(['random_forest', 'logistic_regression', 'knn'] as const).map((mk) => (
              <button
                key={mk}
                type="button"
                onClick={() => setSelectedModel(mk)}
                className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
                  selectedModel === mk ? 'bg-[#4F46E5] text-white keep-white' : 'text-slate-600'
                }`}
              >
                {MODEL_LABELS[mk]}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
          {[
            { label: 'Accuracy', val: activeStats ? `${(activeStats.accuracy * 100).toFixed(2)}%` : 'Not yet evaluated' },
            { label: 'Balanced Acc', val: activeStats?.balanced_accuracy !== undefined ? `${(activeStats.balanced_accuracy * 100).toFixed(2)}%` : '—' },
            { label: 'Precision', val: activeStats ? `${(activeStats.precision * 100).toFixed(2)}%` : 'Not yet evaluated' },
            { label: 'Recall', val: activeStats ? `${(activeStats.recall * 100).toFixed(2)}%` : 'Not yet evaluated' },
            { label: 'F1-Score', val: activeStats ? `${(activeStats.f1_score * 100).toFixed(2)}%` : 'Not yet evaluated' },
            { label: 'F2-Score', val: activeStats?.f2_score !== undefined ? `${(activeStats.f2_score * 100).toFixed(2)}%` : '—' },
            { label: 'Specificity', val: activeStats ? `${(activeStats.specificity * 100).toFixed(2)}%` : 'Not yet evaluated' },
            { label: 'ROC / PR-AUC', val: activeStats ? `${activeStats.roc_auc.toFixed(3)} / ${activeStats.pr_auc.toFixed(3)}` : 'Not yet evaluated' },
          ].map((k) => (
            <div key={k.label} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[11px] font-medium text-slate-500">{k.label}</div>
              <div className="text-base font-bold font-mono text-slate-900 mt-0.5">{k.val}</div>
            </div>
          ))}
        </div>

        {activeStats?.baseline_reference && (
          <div className="p-3 rounded-xl bg-indigo-50/50 border border-indigo-100 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-800">
              Before vs. After ({MODEL_LABELS[selectedModel]} · {activeStats.imbalance_strategy ?? 'tuned'}):
            </span>
            <span className="font-mono text-slate-700">
              Recall {(activeStats.baseline_reference.recall * 100).toFixed(2)}% &rarr;{' '}
              <strong className="text-[#059669]">{(activeStats.recall * 100).toFixed(2)}%</strong>
              {' · '}
              F1 {(activeStats.baseline_reference.f1_score * 100).toFixed(2)}% &rarr;{' '}
              <strong className="text-[#4F46E5]">{(activeStats.f1_score * 100).toFixed(2)}%</strong>
              {' · '}
              PR-AUC {(activeStats.baseline_reference.pr_auc ?? 0).toFixed(3)} &rarr;{' '}
              <strong>{activeStats.pr_auc.toFixed(3)}</strong>
            </span>
          </div>
        )}
      </div>

      {/* Model Comparison Table */}
      <div className="ws-card overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100">
          <h3 className="text-sm font-semibold text-slate-900">
            Held-Out Test Scenarios Comparison Table ({payload?.evaluation?.test_samples ?? 0} samples across {payload?.evaluation?.test_runs ?? 0} unseen runs)
          </h3>
        </div>
        {!evaluated ? (
          <div className="p-8 text-center text-xs text-slate-400">
            Not yet evaluated. Click &quot;Train &amp; Evaluate&quot; above to run genuine model evaluation.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Model</th>
                  <th className="py-3 px-3">Accuracy</th>
                  <th className="py-3 px-3">Precision</th>
                  <th className="py-3 px-3">Recall</th>
                  <th className="py-3 px-3">F1</th>
                  <th className="py-3 px-3">F2</th>
                  <th className="py-3 px-3">Specificity</th>
                  <th className="py-3 px-3">ROC-AUC</th>
                  <th className="py-3 px-3">PR-AUC</th>
                  <th className="py-3 px-3">Thr (Cls/Int)</th>
                  <th className="py-3 px-3">Train (s)</th>
                  <th className="py-3 px-3">Pred (ms/1k)</th>
                  <th className="py-3 px-4">Multi Macro-F1</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                {(['logistic_regression', 'knn', 'random_forest'] as const).map((mk) => {
                  const m = modelsMap[mk];
                  if (!m) return null;
                  return (
                    <tr key={mk} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-sans font-semibold text-slate-900">
                        {MODEL_LABELS[mk]}
                      </td>
                      <td className="py-3 px-3">{(m.accuracy * 100).toFixed(2)}%</td>
                      <td className="py-3 px-3">{(m.precision * 100).toFixed(2)}%</td>
                      <td className="py-3 px-3 font-semibold text-[#059669]">{(m.recall * 100).toFixed(2)}%</td>
                      <td className="py-3 px-3 font-bold text-[#4F46E5]">{(m.f1_score * 100).toFixed(2)}%</td>
                      <td className="py-3 px-3">{m.f2_score !== undefined ? `${(m.f2_score * 100).toFixed(2)}%` : '—'}</td>
                      <td className="py-3 px-3">{(m.specificity * 100).toFixed(2)}%</td>
                      <td className="py-3 px-3">{m.roc_auc.toFixed(4)}</td>
                      <td className="py-3 px-3">{m.pr_auc.toFixed(4)}</td>
                      <td className="py-3 px-3">
                        {m.classification_threshold !== undefined
                          ? `${Number(m.classification_threshold).toFixed(2)} / ${Number(m.intervention_threshold ?? m.classification_threshold).toFixed(2)}`
                          : '0.50'}
                      </td>
                      <td className="py-3 px-3">{m.training_time_sec}s</td>
                      <td className="py-3 px-3">{(m.prediction_time_per_sample_ms * 1000).toFixed(2)}ms</td>
                      <td className="py-3 px-4">{m.multiclass?.macro_f1?.toFixed(4) ?? '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Confusion Matrix + ROC Curves + Feature Importance */}
      {evaluated && activeStats && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Confusion Matrix */}
          <div className="ws-card p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">
              Confusion Matrix — {MODEL_LABELS[selectedModel]}
            </h3>
            <div className="grid grid-cols-2 gap-2 text-center font-mono">
              <div className="p-4 rounded-xl bg-[#440154] text-white keep-white">
                <div className="text-[10px] uppercase opacity-80">True Negative (TN)</div>
                <div className="text-2xl font-bold mt-1">{activeStats.tn}</div>
              </div>
              <div className="p-4 rounded-xl bg-[#31688E] text-white keep-white">
                <div className="text-[10px] uppercase opacity-80">False Positive (FP)</div>
                <div className="text-2xl font-bold mt-1">{activeStats.fp}</div>
              </div>
              <div className="p-4 rounded-xl bg-[#35B779] text-white keep-white">
                <div className="text-[10px] uppercase opacity-80">False Negative (FN)</div>
                <div className="text-2xl font-bold mt-1">{activeStats.fn}</div>
              </div>
              <div className="p-4 rounded-xl bg-[#FDE725] text-slate-900">
                <div className="text-[10px] uppercase font-semibold">True Positive (TP)</div>
                <div className="text-2xl font-bold mt-1">{activeStats.tp}</div>
              </div>
            </div>
            <div className="text-[11px] text-slate-500">
              Multiclass Accuracy: <strong className="font-mono">{(activeStats.multiclass.accuracy * 100).toFixed(2)}%</strong> &middot; Weighted F1:{' '}
              <strong className="font-mono">{activeStats.multiclass.weighted_f1.toFixed(4)}</strong>
            </div>
          </div>

          {/* Combined ROC Curve */}
          <div className="ws-card p-5">
            <h3 className="text-sm font-semibold text-slate-900 mb-3">Combined ROC Curves</h3>
            <div className="h-[220px]">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={combinedRocData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="fpr" type="number" domain={[0, 1]} tick={{ fontSize: 10 }} />
                  <YAxis domain={[0, 1]} tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Line type="monotone" dataKey="logistic_regression" name="LogReg" stroke={MODEL_COLORS.logistic_regression} dot={false} strokeWidth={2} />
                  <Line type="monotone" dataKey="knn" name="KNN" stroke={MODEL_COLORS.knn} dot={false} strokeWidth={2} />
                  <Line type="monotone" dataKey="random_forest" name="RF" stroke={MODEL_COLORS.random_forest} dot={false} strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Feature Importance */}
          <div className="ws-card p-5">
            <h3 className="text-sm font-semibold text-slate-900 mb-3">Top Feature Importances</h3>
            <div className="h-[220px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={(activeStats.feature_importances || []).slice(0, 8)} layout="vertical" margin={{ left: 30 }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#E2E8F0" />
                  <XAxis type="number" tick={{ fontSize: 10 }} />
                  <YAxis type="category" dataKey="feature" width={115} tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="importance" fill="#4F46E5" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* Individual Model ROC Curves (Logistic Regression, KNN, Random Forest) */}
      {evaluated && (
        <div className="ws-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Individual ROC Curves — Logistic Regression, KNN &amp; Random Forest
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                True Positive Rate (Recall) vs False Positive Rate on held-out synthetic test scenarios with random baseline and validated threshold.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[
              { key: 'logistic_regression', figStem: '30_roc_logistic_regression' },
              { key: 'knn', figStem: '31_roc_knn' },
              { key: 'random_forest', figStem: '32_roc_random_forest' },
            ].map(({ key, figStem }) => {
              const stats = modelsMap[key];
              const pts = individualRocData[key] || [];
              if (!stats) return null;
              return (
                <div key={key} className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-900">{MODEL_LABELS[key]}</div>
                    <span
                      className="px-2 py-0.5 rounded-full text-[11px] font-mono font-semibold text-white keep-white"
                      style={{ backgroundColor: MODEL_COLORS[key] }}
                    >
                      AUC {stats.roc_auc.toFixed(4)}
                    </span>
                  </div>
                  <div className="h-[190px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={pts} margin={{ top: 4, right: 8, left: -12, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                        <XAxis dataKey="fpr" type="number" domain={[0, 1]} tick={{ fontSize: 10 }} />
                        <YAxis domain={[0, 1]} tick={{ fontSize: 10 }} />
                        <Tooltip />
                        <Line
                          type="linear"
                          dataKey="baseline"
                          name="Random (0.50)"
                          stroke="#94A3B8"
                          strokeDasharray="4 4"
                          dot={false}
                          strokeWidth={1.3}
                        />
                        <Line
                          type="monotone"
                          dataKey="tpr"
                          name={`${MODEL_LABELS[key]} TPR`}
                          stroke={MODEL_COLORS[key]}
                          dot={false}
                          strokeWidth={2.2}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-500">
                    <span className="font-mono">
                      Thr {(stats.classification_threshold ?? 0.5).toFixed(2)} · Rec {(stats.recall * 100).toFixed(1)}%
                    </span>
                    <div className="flex items-center gap-1.5">
                      <a
                        href={api.getMlGraphUrl('roc_curves', `${figStem}.png`, snapshotMode)}
                        target="_blank"
                        rel="noreferrer"
                        className="px-2 py-0.5 rounded bg-[#4F46E5] text-white keep-white font-medium"
                      >
                        PNG
                      </a>
                      <a
                        href={api.getMlGraphUrl('roc_curves', `${figStem}.pdf`, snapshotMode)}
                        target="_blank"
                        rel="noreferrer"
                        className="px-2 py-0.5 rounded border border-slate-300 bg-white text-slate-700 font-medium"
                      >
                        PDF
                      </a>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Ablation Study + Correlation Heatmap + Live Conflict Risk Predictions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* ML Enabled vs Disabled Comparison */}
        <div className="ws-card p-5 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#4F46E5]" />
            <span>Simulation Ablation: Baseline (No ML) vs ML-Assisted</span>
          </h3>
          {ablationChartData.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              Not yet evaluated. Run &quot;Train &amp; Evaluate&quot; to populate comparative simulations.
            </div>
          ) : (
            <div className="h-[220px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={ablationChartData}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                  <XAxis dataKey="mode" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="throughput" name="Throughput" fill="#4F46E5" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="wait" name="Avg Wait Ticks" fill="#F59E0B" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="collisions" name="Collisions" fill="#EF4444" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Live Conflict Risk Predictions */}
        <div className="ws-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-[#F59E0B]" />
              <span>Live Fleet Conflict Risk Predictions (Tick {state?.tick ?? 0})</span>
            </h3>
            <span className="text-xs font-mono text-slate-400">{livePreds.length} pairs</span>
          </div>
          {livePreds.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              No close robot pairs currently within prediction window (&le; 6 Manhattan cells) or run simulation steps.
            </div>
          ) : (
            <div className="max-h-[220px] overflow-y-auto space-y-1.5 text-xs">
              {livePreds.slice(0, 10).map((p, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 border border-slate-200/80"
                >
                  <span className="font-semibold">
                    R{String(p.robot_a_id).padStart(3, '0')} &harr; R{String(p.robot_b_id).padStart(3, '0')}
                    <span className="ml-2 font-normal text-slate-500">({p.conflict_type})</span>
                  </span>
                  <div className="flex items-center gap-2 font-mono">
                    <span>d={p.manhattan_distance}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                        p.risk_level === 'High'
                          ? 'bg-rose-100 text-rose-700'
                          : p.risk_level === 'Medium'
                          ? 'bg-amber-100 text-amber-700'
                          : 'bg-emerald-50 text-emerald-700'
                      }`}
                    >
                      {(p.conflict_probability * 100).toFixed(1)}%
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Correlation Heatmap Matrix */}
      {corr?.columns?.length > 0 && (
        <div className="ws-card p-5 space-y-3 overflow-x-auto">
          <h3 className="text-sm font-semibold text-slate-900">
            Training Feature Correlation Matrix Heatmap
          </h3>
          <table className="text-[10.5px] font-mono border-collapse">
            <thead>
              <tr>
                <th className="p-1.5 text-left text-slate-500" />
                {corr.columns.map((c: string) => (
                  <th key={c} className="p-1.5 text-slate-600 font-medium whitespace-nowrap">
                    {c.replace(/_/g, ' ').slice(0, 12)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {corr.matrix.map((row: number[], ri: number) => (
                <tr key={ri}>
                  <td className="p-1.5 font-semibold text-slate-700 whitespace-nowrap">
                    {corr.columns[ri]}
                  </td>
                  {row.map((val: number, ci: number) => {
                    const bg =
                      val >= 0.4
                        ? 'bg-indigo-100 text-indigo-900'
                        : val <= -0.4
                        ? 'bg-rose-100 text-rose-900'
                        : 'bg-slate-50 text-slate-600';
                    return (
                      <td key={ci} className={`p-1.5 text-center border border-white ${bg}`}>
                        {val.toFixed(2)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Internal Synthetic vs External Moving AI Benchmark Comparison Dashboard */}
      <div className="ws-card p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Internal Synthetic vs Official Moving AI Lab Benchmark Generalization
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Source: <span className="font-mono">movingai.com/benchmarks/mapf/index.html</span> &middot; Independent evaluation on{' '}
              <code>warehouse-10-20-10-2-1</code>, <code>warehouse-10-20-10-2-2</code>, <code>warehouse-20-40-10-2-1</code>, and <code>warehouse-20-40-10-2-2</code> (even &amp; random scenarios).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={async () => {
                setBusyAction('Downloading official Moving AI maps & scenarios...');
                try {
                  await api.downloadMovingAi(false);
                  await loadComparison();
                  setMvStatus('Official Moving AI benchmarks verified in ml/datasets/external/movingai/.');
                } finally {
                  setBusyAction(null);
                }
              }}
              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
            >
              Sync Moving AI Files
            </button>
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={async () => {
                setBusyAction('Running external Moving AI evaluations (5, 10, 20, 30, 50 robots)...');
                try {
                  await api.runExternalEvaluation([5, 10, 20, 30, 50], 75);
                  await loadComparison();
                  setMvStatus('External Moving AI evaluation updated cleanly.');
                } finally {
                  setBusyAction(null);
                }
              }}
              className="px-3.5 py-1.5 rounded-xl bg-[#4F46E5] hover:bg-indigo-700 text-white keep-white text-xs font-semibold"
            >
              Run External Evaluation
            </button>
            <label className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer">
              Import .map/.scen
              <input
                type="file"
                accept=".map,.scen"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  try {
                    const up = await api.importMovingAiFile(f);
                    setMvStatus(`Imported ${up.filename} (${up.bytes} bytes) into ${up.directory}`);
                    await loadComparison();
                  } catch (err: any) {
                    setMvStatus(err?.message || 'Import failed');
                  }
                }}
              />
            </label>
          </div>
        </div>

        {/* One-Click Load Moving AI Environment into Live Simulator */}
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-700">Load into Live Simulator:</span>
            <select
              value={mvMap}
              onChange={(e) => setMvMap(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
            >
              <option value="warehouse-10-20-10-2-1">warehouse-10-20-10-2-1 (161x63)</option>
              <option value="warehouse-10-20-10-2-2">warehouse-10-20-10-2-2 (161x63)</option>
              <option value="warehouse-20-40-10-2-1">warehouse-20-40-10-2-1 (321x123)</option>
              <option value="warehouse-20-40-10-2-2">warehouse-20-40-10-2-2 (321x123)</option>
            </select>
            <select
              value={mvType}
              onChange={(e) => setMvType(e.target.value as 'even' | 'random')}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
            >
              <option value="even">Even Scenarios</option>
              <option value="random">Random Scenarios</option>
            </select>
            <select
              value={mvRobots}
              onChange={(e) => setMvRobots(Number(e.target.value))}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
            >
              {[5, 10, 20, 30, 50].map((n) => (
                <option key={n} value={n}>{n} Robots</option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={async () => {
              try {
                const res = await api.loadMovingAiIntoSimulator({
                  map_name: mvMap,
                  scenario_type: mvType,
                  num_robots: mvRobots,
                });
                await refresh();
                setMvStatus(
                  `Loaded ${res.map_name} (${res.scenario_file}) with ${res.loaded_robots} robots into Simulator.`
                );
              } catch (err: any) {
                setMvStatus(err?.message || 'Failed loading Moving AI scenario');
              }
            }}
            className="px-3.5 py-1.5 rounded-lg bg-[#059669] hover:bg-emerald-700 text-white keep-white font-semibold"
          >
            Load Scenario Now
          </button>
        </div>

        {mvStatus && (
          <div className="px-3 py-2 rounded-lg bg-[#EEF2FF] text-xs font-medium text-[#4F46E5]">
            {mvStatus}
          </div>
        )}

        {!extEval?.evaluated ? (
          <div className="py-8 text-center text-xs text-slate-400">
            Not yet evaluated on Moving AI external benchmarks. Click &quot;Run External Evaluation&quot; above.
          </div>
        ) : (
          <div className="space-y-5">
            {/* Summary Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-slate-500">External Samples</div>
                <div className="text-xl font-bold font-mono text-slate-900 mt-0.5">
                  {extEval.external_samples.toLocaleString()}
                </div>
                <div className="text-[11px] text-slate-400">
                  {extEval.external_conflict_rate_pct}% future conflict rate
                </div>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-slate-500">Runs Executed</div>
                <div className="text-xl font-bold font-mono text-slate-900 mt-0.5">
                  {extEval.simulation_runs_count}
                </div>
                <div className="text-[11px] text-slate-400">Fleets: 5, 10, 20, 30, 50</div>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-slate-500">Map Validation</div>
                <div className="text-xl font-bold text-[#059669] mt-0.5">
                  {extEval.validation?.all_valid ? '8 / 8 Passed' : 'Partial'}
                </div>
                <div className="text-[11px] text-slate-400">161x63 &amp; 321x123 verified</div>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-slate-500">Best External ROC-AUC</div>
                <div className="text-xl font-bold font-mono text-[#4F46E5] mt-0.5">
                  {Math.max(
                    ...Object.values(extEval.external_models || {}).map((m: any) => m.roc_auc || 0)
                  ).toFixed(4)}
                </div>
                <div className="text-[11px] text-slate-400">Zero retraining leakage</div>
              </div>
            </div>

            {/* Synthetic vs External Model Table */}
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="py-3 px-4">Model</th>
                    <th className="py-3 px-3">Internal Acc</th>
                    <th className="py-3 px-3">External Acc</th>
                    <th className="py-3 px-3">Internal Prec</th>
                    <th className="py-3 px-3">External Prec</th>
                    <th className="py-3 px-3">Internal Rec</th>
                    <th className="py-3 px-3">External Rec</th>
                    <th className="py-3 px-3">Internal F1</th>
                    <th className="py-3 px-3">External F1</th>
                    <th className="py-3 px-3">Internal AUC</th>
                    <th className="py-3 px-4">External AUC</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono">
                  {(['logistic_regression', 'knn', 'random_forest'] as const).map((mk) => {
                    const ext = extEval.external_models?.[mk];
                    const intl = extEval.internal_models_reference?.[mk];
                    if (!ext) return null;
                    return (
                      <tr key={mk} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-sans font-semibold text-slate-900">
                          {MODEL_LABELS[mk]}
                        </td>
                        <td className="py-3 px-3">{intl ? `${(intl.accuracy * 100).toFixed(2)}%` : '—'}</td>
                        <td className="py-3 px-3 font-semibold">{(ext.accuracy * 100).toFixed(2)}%</td>
                        <td className="py-3 px-3">{intl ? `${(intl.precision * 100).toFixed(2)}%` : '—'}</td>
                        <td className="py-3 px-3">{(ext.precision * 100).toFixed(2)}%</td>
                        <td className="py-3 px-3">{intl ? `${(intl.recall * 100).toFixed(2)}%` : '—'}</td>
                        <td className="py-3 px-3">{(ext.recall * 100).toFixed(2)}%</td>
                        <td className="py-3 px-3">{intl ? `${(intl.f1_score * 100).toFixed(2)}%` : '—'}</td>
                        <td className="py-3 px-3">{(ext.f1_score * 100).toFixed(2)}%</td>
                        <td className="py-3 px-3">{intl ? intl.roc_auc.toFixed(4) : '—'}</td>
                        <td className="py-3 px-4 font-bold text-[#4F46E5]">{ext.roc_auc.toFixed(4)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* External Fleet Scalability (5..50 Robots) */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="p-4 rounded-xl border border-slate-200">
                <h4 className="text-xs font-semibold text-slate-800 mb-3">
                  Moving AI Scalability: Fleet Size (5–50) vs Throughput &amp; Exec Time
                </h4>
                <div className="h-[200px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={extEval.simulation_by_fleet || []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="num_robots" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: '11px' }} />
                      <Line type="monotone" dataKey="avg_throughput" name="Throughput" stroke="#059669" strokeWidth={2} />
                      <Line type="monotone" dataKey="avg_execution_time_ms" name="Exec Time (ms)" stroke="#4F46E5" strokeWidth={2} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="py-2.5 px-3">Warehouse Map</th>
                      <th className="py-2.5 px-3">Grid</th>
                      <th className="py-2.5 px-3">Exec (ms)</th>
                      <th className="py-2.5 px-3">Completion</th>
                      <th className="py-2.5 px-3">Prevented</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono">
                    {(extEval.simulation_by_map || []).map((m: any) => (
                      <tr key={m.map_name}>
                        <td className="py-2.5 px-3 font-sans font-semibold text-slate-800">{m.map_name}</td>
                        <td className="py-2.5 px-3">{m.grid_dimensions}</td>
                        <td className="py-2.5 px-3">{m.avg_execution_time_ms}</td>
                        <td className="py-2.5 px-3 text-[#059669]">{m.avg_completion_rate_pct}%</td>
                        <td className="py-2.5 px-3">{m.total_collisions_prevented}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* KTH MoRoOp Robot Operations Dataset Benchmark & Telemetry SLA Evaluation */}
      <div className="ws-card p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              MoRoOp Robot Operations (KTH) — All-Metric ML &amp; Telemetry Evaluation
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Source: <span className="font-mono">datarepository.kth.se/records/sng0b-6s915</span> (V1.1.0) &middot;{' '}
              Evaluates both cross-domain 5-tick fleet conflicts and shift-grouped Job SLA delay predictions from real robot telemetry.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={async () => {
                setBusyAction('Running MoRoOp cross-domain & telemetry SLA ML evaluation (9 shifts)...');
                try {
                  await api.runMoRoOpEvaluation([5, 10, 20, 30], 75);
                  await loadComparison();
                  setMroStatus('MoRoOp evaluation completed across all 9 shifts and telemetry metrics.');
                } finally {
                  setBusyAction(null);
                }
              }}
              className="px-3.5 py-1.5 rounded-xl bg-[#4F46E5] hover:bg-indigo-700 text-white keep-white text-xs font-semibold disabled:opacity-50"
            >
              Run MoRoOp Evaluation
            </button>
            <label className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer">
              Import .zip/.parquet
              <input
                type="file"
                accept=".zip,.parquet"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  try {
                    await api.importMoRoOpFile(f);
                    setMroStatus(`Imported ${f.name} into ml/datasets/external/moroop/.`);
                    await loadComparison();
                  } catch (err: any) {
                    setMroStatus(err?.message || 'MoRoOp import failed');
                  }
                }}
              />
            </label>
          </div>
        </div>

        {/* One-Click Load Real MoRoOp Shift Order Stream into Simulator */}
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-700">Replay Real MoRoOp Shift in Simulator:</span>
            <select
              value={mroShift}
              onChange={(e) => setMroShift(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
            >
              {(moroop?.shifts?.length
                ? moroop.shifts
                : [
                    '2026_07_27_evening',
                    '2026_07_27_morning',
                    '2026_07_28_evening',
                    '2026_07_28_morning',
                    '2026_07_29_evening',
                    '2026_07_29_morning',
                    '2026_07_30_morning',
                    '2026_07_31_evening',
                    '2026_07_31_morning',
                  ]
              ).map((sh: string) => (
                <option key={sh} value={sh}>
                  {sh}
                </option>
              ))}
            </select>
            <select
              value={mroRobots}
              onChange={(e) => setMroRobots(Number(e.target.value))}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
            >
              {[5, 10, 20, 30].map((n) => (
                <option key={n} value={n}>{n} Robots</option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={async () => {
              try {
                const res = await api.loadMoRoOpIntoSimulator({
                  shift_name: mroShift,
                  num_robots: mroRobots,
                });
                await refresh();
                setMroStatus(
                  `Loaded MoRoOp shift ${res.shift_name}: ${res.queued_tasks} kit-supply orders with ${res.loaded_robots} robots.`
                );
              } catch (err: any) {
                setMroStatus(err?.message || 'Failed loading MoRoOp shift');
              }
            }}
            className="px-3.5 py-1.5 rounded-lg bg-[#059669] hover:bg-emerald-700 text-white keep-white font-semibold"
          >
            Load Shift Now
          </button>
        </div>

        {mroStatus && (
          <div className="px-3 py-2 rounded-lg bg-[#EEF2FF] text-xs font-medium text-[#4F46E5]">
            {mroStatus}
          </div>
        )}

        {!moroopEval?.evaluated ? (
          <div className="py-8 text-center text-xs text-slate-400">
            Not yet evaluated on MoRoOp Robot Operations. Click &quot;Run MoRoOp Evaluation&quot; above.
          </div>
        ) : (
          <div className="space-y-5">
            {/* Summary KPIs */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-slate-500">MoRoOp Telemetry &amp; Jobs</div>
                <div className="text-xl font-bold font-mono text-slate-900 mt-0.5">
                  {moroop?.total_telemetry_rows?.toLocaleString() ?? 0}
                </div>
                <div className="text-[11px] text-slate-400">
                  {moroop?.total_jobs?.toLocaleString() ?? 0} jobs &middot; {moroop?.total_operations?.toLocaleString() ?? 0} ops ({moroop?.shift_count ?? 0} shifts)
                </div>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-slate-500">MoRoOp Fleet Samples</div>
                <div className="text-xl font-bold font-mono text-slate-900 mt-0.5">
                  {moroopEval.cross_domain_samples?.toLocaleString() ?? 0}
                </div>
                <div className="text-[11px] text-slate-400">
                  {moroopEval.cross_domain_conflict_rate_pct}% conflict rate across {moroopEval.simulation_runs_count} runs
                </div>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-slate-500">Cross-Domain Conflict AUC</div>
                <div className="text-xl font-bold font-mono text-[#059669] mt-0.5">
                  {Math.max(
                    ...Object.values(moroopEval.cross_domain_models || {}).map((m: any) => m.roc_auc || 0)
                  ).toFixed(4)}
                </div>
                <div className="text-[11px] text-slate-400">Zero retraining on MoRoOp streams</div>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-slate-500">Telemetry Job SLA AUC</div>
                <div className="text-xl font-bold font-mono text-[#4F46E5] mt-0.5">
                  {Math.max(
                    ...Object.values(moroopEval.sla_evaluation?.models || {}).map((m: any) => m.roc_auc || 0)
                  ).toFixed(4)}
                </div>
                <div className="text-[11px] text-slate-400">
                  Best: {MODEL_LABELS[moroopEval.sla_evaluation?.best_model] || moroopEval.sla_evaluation?.best_model} (shift-split)
                </div>
              </div>
            </div>

            {/* Unified All-Metrics Table: Cross-Domain Conflict + Telemetry SLA */}
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="py-3 px-4">Evaluation Track &amp; Model</th>
                    <th className="py-3 px-3">Accuracy</th>
                    <th className="py-3 px-3">Precision</th>
                    <th className="py-3 px-3">Recall</th>
                    <th className="py-3 px-3">F1-Score</th>
                    <th className="py-3 px-3">Specificity</th>
                    <th className="py-3 px-3">ROC-AUC</th>
                    <th className="py-3 px-3">PR-AUC</th>
                    <th className="py-3 px-4">Pred (ms/1k)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono">
                  {(['logistic_regression', 'knn', 'random_forest'] as const).map((mk) => {
                    const mc = moroopEval.cross_domain_models?.[mk];
                    if (!mc) return null;
                    return (
                      <tr key={`mro-cross-${mk}`} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-sans font-semibold text-slate-900">
                          Conflicts &middot; {MODEL_LABELS[mk]}
                        </td>
                        <td className="py-2.5 px-3">{(mc.accuracy * 100).toFixed(2)}%</td>
                        <td className="py-2.5 px-3">{(mc.precision * 100).toFixed(2)}%</td>
                        <td className="py-2.5 px-3">{(mc.recall * 100).toFixed(2)}%</td>
                        <td className="py-2.5 px-3 font-semibold">{(mc.f1_score * 100).toFixed(2)}%</td>
                        <td className="py-2.5 px-3">{(mc.specificity * 100).toFixed(2)}%</td>
                        <td className="py-2.5 px-3 font-bold text-[#059669]">{mc.roc_auc.toFixed(4)}</td>
                        <td className="py-2.5 px-3">{mc.pr_auc.toFixed(4)}</td>
                        <td className="py-2.5 px-4">{(mc.prediction_time_per_sample_ms * 1000).toFixed(2)}ms</td>
                      </tr>
                    );
                  })}
                  {(['logistic_regression', 'knn', 'random_forest'] as const).map((mk) => {
                    const ms = moroopEval.sla_evaluation?.models?.[mk];
                    if (!ms) return null;
                    return (
                      <tr key={`mro-sla-${mk}`} className="bg-indigo-50/20 hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-sans font-semibold text-slate-900">
                          Job SLA &middot; {MODEL_LABELS[mk]}
                        </td>
                        <td className="py-2.5 px-3">{(ms.accuracy * 100).toFixed(2)}%</td>
                        <td className="py-2.5 px-3">{(ms.precision * 100).toFixed(2)}%</td>
                        <td className="py-2.5 px-3">{(ms.recall * 100).toFixed(2)}%</td>
                        <td className="py-2.5 px-3 font-semibold">{(ms.f1_score * 100).toFixed(2)}%</td>
                        <td className="py-2.5 px-3">{(ms.specificity * 100).toFixed(2)}%</td>
                        <td className="py-2.5 px-3 font-bold text-[#4F46E5]">{ms.roc_auc.toFixed(4)}</td>
                        <td className="py-2.5 px-3">{ms.pr_auc.toFixed(4)}</td>
                        <td className="py-2.5 px-4">{(ms.prediction_time_per_sample_ms * 1000).toFixed(2)}ms</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Fleet Replay Scaling & 9 Real Shift Outcomes */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="p-4 rounded-xl border border-slate-200">
                <h4 className="text-xs font-semibold text-slate-800 mb-3">
                  MoRoOp Multi-Robot Replay Scaling (5–30 Robots)
                </h4>
                <div className="h-[200px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={moroopEval.simulation_by_fleet || []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="num_robots" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: '11px' }} />
                      <Line type="monotone" dataKey="avg_throughput" name="Throughput" stroke="#059669" strokeWidth={2} />
                      <Line type="monotone" dataKey="avg_execution_time_ms" name="Exec Time (ms)" stroke="#4F46E5" strokeWidth={2} />
                      <Line type="monotone" dataKey="avg_collisions_prevented" name="Prevented" stroke="#F59E0B" strokeWidth={2} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-[260px]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="py-2.5 px-3">MoRoOp Shift</th>
                      <th className="py-2.5 px-3">Rows</th>
                      <th className="py-2.5 px-3">Idle %</th>
                      <th className="py-2.5 px-3">SOC %</th>
                      <th className="py-2.5 px-3">Jobs</th>
                      <th className="py-2.5 px-3">SLA %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono">
                    {(moroop?.shift_summaries || []).map((s: any) => (
                      <tr key={s.shift}>
                        <td className="py-2 px-3 font-sans font-semibold text-slate-800">{s.shift.replace('2026_07_', '')}</td>
                        <td className="py-2 px-3">{s.telemetry_rows.toLocaleString()}</td>
                        <td className="py-2 px-3">{s.idle_pct}%</td>
                        <td className="py-2 px-3">{s.mean_soc_pct}%</td>
                        <td className="py-2 px-3">{s.jobs}</td>
                        <td className="py-2 px-3 text-[#059669]">{s.sla_ontime_pct}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* IEEE 300 DPI PNG & Vector PDF Download Gallery */}
      {graphs.length > 0 && (
        <div className="ws-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <FolderOpen className="w-4 h-4 text-[#4F46E5]" />
              <span>Exported Research Graphs (300 DPI PNG &amp; Vector PDF)</span>
            </h3>
            <span className="text-xs font-mono text-slate-400">{graphs.length} figures</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {graphs.map((g) => (
              <div
                key={`${g.category}-${g.png_file}`}
                className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 flex flex-col justify-between gap-2 text-xs"
              >
                <div className="font-medium text-slate-800">{g.name}</div>
                <div className="flex items-center gap-2">
                  <a
                    href={api.getMlGraphUrl(g.category, g.png_file, snapshotMode)}
                    target="_blank"
                    rel="noreferrer"
                    className="px-2.5 py-1 rounded-lg bg-[#4F46E5] text-white keep-white text-[11px] font-medium"
                  >
                    PNG (300 DPI)
                  </a>
                  {g.pdf_file && (
                    <a
                      href={api.getMlGraphUrl(g.category, g.pdf_file, snapshotMode)}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-slate-700 text-[11px] font-medium"
                    >
                      Vector PDF
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Experimental History */}
      {expHistory.length > 0 && (
        <div className="ws-card p-4 space-y-2 text-xs">
          <div className="font-semibold text-slate-800 flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-[#4F46E5]" /> Session Experiment Log
          </div>
          {expHistory.map((item, idx) => (
            <div key={idx} className="flex items-center justify-between text-slate-600">
              <span>
                <CheckCircle2 className="w-3 h-3 inline mr-1 text-emerald-500" />
                <strong>{item.action}:</strong> {item.detail}
              </span>
              <span className="font-mono text-slate-400">{item.time}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
