'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { api } from '../../lib/api';
import type { SimState } from '../../lib/types';

interface Message {
  role: 'user' | 'assistant';
  text: string;
  highlights?: string[];
  recommendations?: Array<{ label: string; href: string }>;
  evidence?: Record<string, any>;
}

const SAMPLE_PROMPTS = [
  'Why are robots waiting or blocked?',
  'Top congestion bottlenecks right now',
  'Urgent vs normal order SLA performance',
  'Battery safety margin & energy report',
  'Which planner is performing best?',
  'Which robot is least efficient & why?',
];

const INITIAL_MESSAGE: Message = {
  role: 'assistant',
  text: 'Ask me about waiting or blocked robots, congestion bottlenecks, priority SLA deadlines, battery safety margins, planner performance, or robot efficiency. Every answer is computed directly from live simulator telemetry and saved runs.',
};

export default function AssistantPage() {
  const [messages, setMessages] = useState<Message[]>([INITIAL_MESSAGE]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [liveState, setLiveState] = useState<SimState | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const refreshLiveContext = useCallback(async () => {
    try {
      const s = (await api.getState()) as SimState;
      setLiveState(s);
    } catch {
      // backend waking or offline
    }
  }, []);

  useEffect(() => {
    refreshLiveContext();
    const id = setInterval(refreshLiveContext, 4000);
    return () => clearInterval(id);
  }, [refreshLiveContext]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const ask = async (q: string) => {
    const question = q.trim();
    if (!question || loading) return;
    setMessages((prev) => [...prev, { role: 'user', text: question }]);
    setInput('');
    setLoading(true);
    try {
      const res = await api.askAssistant(question);
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: res.answer,
          highlights: res.highlights,
          recommendations: res.recommendations,
          evidence: res.evidence,
        },
      ]);
      refreshLiveContext();
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: err.message || 'Unable to query telemetry right now.' },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const lm = liveState?.metrics;
  const blockedCount = liveState?.robots?.filter((r) => r.flagged_blocked || r.state === 'blocked').length ?? 0;
  const failedCount = liveState?.robots?.filter((r) => r.failed).length ?? 0;

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-extrabold text-white">AI Warehouse Assistant</h1>
          <p className="text-xs text-gray-400 mt-1">
            Context-aware telemetry analyst grounded in live simulator decisions, congestion bottlenecks, battery margins, and priority SLAs.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={refreshLiveContext}
            className="px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-gray-700 border border-gray-700 text-xs text-gray-200 font-semibold"
          >
            ↻ Sync Telemetry
          </button>
          <button
            type="button"
            onClick={() => setMessages([INITIAL_MESSAGE])}
            className="px-3 py-1.5 rounded-lg bg-surface hover:bg-surface-2 border border-surface-2 text-xs text-gray-400 hover:text-white"
          >
            Clear Chat
          </button>
        </div>
      </div>

      {/* Live Telemetry Context Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 bg-surface border border-surface-2 rounded-xl p-3 text-xs">
        <div>
          <span className="text-[10px] text-gray-500 uppercase block">Tick / Mode</span>
          <span className="font-mono font-bold text-white">
            T{liveState?.tick ?? 0} · {(liveState?.coordination ?? 'swarm').toUpperCase()}
          </span>
        </div>
        <div>
          <span className="text-[10px] text-gray-500 uppercase block">Planner / Alloc</span>
          <span className="font-mono font-semibold text-sky-300 truncate block">
            {liveState?.config?.planner ?? '—'} / {liveState?.config?.allocation ?? '—'}
          </span>
        </div>
        <div>
          <span className="text-[10px] text-gray-500 uppercase block">Blocked / Failed</span>
          <span className={`font-mono font-bold ${blockedCount + failedCount > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
            {blockedCount} blk · {failedCount} off
          </span>
        </div>
        <div>
          <span className="text-[10px] text-gray-500 uppercase block">Conflicts Saved</span>
          <span className="font-mono font-bold text-emerald-400">
            {lm?.collisions_prevented ?? 0} ({lm?.collision_count ?? 0} col)
          </span>
        </div>
        <div>
          <span className="text-[10px] text-gray-500 uppercase block">Urgent SLA</span>
          <span className="font-mono font-bold text-amber-300">
            {(lm?.urgent_on_time_pct ?? 100).toFixed(0)}% ({(lm?.urgent_avg_delay ?? 0).toFixed(1)}t dly)
          </span>
        </div>
        <div>
          <span className="text-[10px] text-gray-500 uppercase block">Avg Battery</span>
          <span className="font-mono font-bold text-indigo-300">
            {(lm?.avg_battery_pct ?? 100).toFixed(1)}% ({lm?.total_energy_wh ?? 0} Wh)
          </span>
        </div>
      </div>

      {/* Quick Prompts */}
      <div className="flex flex-wrap gap-2">
        {SAMPLE_PROMPTS.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => ask(p)}
            disabled={loading}
            className="px-3 py-1.5 rounded-full bg-surface border border-surface-2 hover:border-accent text-xs text-gray-300 hover:text-white transition-colors disabled:opacity-50"
          >
            {p}
          </button>
        ))}
      </div>

      {/* Conversation History */}
      <div className="bg-surface border border-surface-2 rounded-2xl p-4 h-[430px] overflow-y-auto space-y-3">
        {messages.map((m, i) => (
          <div
            key={i}
            className={`p-3.5 rounded-xl text-xs leading-relaxed ${
              m.role === 'user'
                ? 'bg-accent/20 border border-accent/40 text-white ml-12'
                : 'bg-surface-2/70 border border-gray-800 text-gray-200 mr-8'
            }`}
          >
            <div className="font-bold text-[10px] uppercase tracking-wider text-gray-400 mb-1.5">
              {m.role === 'user' ? 'You' : 'WareSwarm Telemetry Analyst'}
            </div>

            {m.highlights && m.highlights.length > 1 ? (
              <ul className="space-y-1.5 list-disc list-inside text-gray-200">
                {m.highlights.map((h, idx) => (
                  <li key={idx}>{h}</li>
                ))}
              </ul>
            ) : (
              <p>{m.text}</p>
            )}

            {m.recommendations && m.recommendations.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-2">
                {m.recommendations.map((rec) => (
                  <Link
                    key={`${rec.href}-${rec.label}`}
                    href={rec.href}
                    className="px-2.5 py-1 rounded-lg bg-accent/15 hover:bg-accent/30 border border-accent/40 text-sky-300 font-semibold text-[11px] transition-colors"
                  >
                    {rec.label} →
                  </Link>
                ))}
              </div>
            )}

            {m.evidence && (
              <div className="mt-2.5 pt-2 border-t border-gray-700/60 flex flex-wrap gap-3 text-[10px] font-mono text-gray-400">
                <span>Tick: {m.evidence.tick}</span>
                <span>Tasks: {m.evidence.tasks_completed}</span>
                <span>Collisions: {m.evidence.collision_count}</span>
                <span>Saved: {m.evidence.collisions_prevented ?? 0}</span>
                <span>Blocked: {m.evidence.blocked_count ?? 0}</span>
                <span>Wait: {m.evidence.total_wait_ticks}t</span>
                <span>Urg SLA: {m.evidence.urgent_on_time_pct ?? 100}%</span>
                <span>Energy: {m.evidence.total_energy_wh} Wh</span>
                {m.evidence.hottest_congestion_cell && (
                  <span>Hotspot: ({m.evidence.hottest_congestion_cell.join(',')})</span>
                )}
              </div>
            )}
          </div>
        ))}
        <div ref={chatEndRef} />
      </div>

      {/* Input Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(input);
        }}
        className="flex gap-2"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about waiting/blocked robots, congestion hotspots, urgent SLA delays, battery margin, or planners..."
          className="flex-1 bg-surface border border-surface-2 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-accent"
        />
        <button
          type="submit"
          disabled={loading}
          className="px-6 py-2.5 bg-accent hover:bg-blue-500 text-white text-xs font-bold rounded-xl disabled:opacity-50"
        >
          {loading ? 'Analyzing...' : 'Ask'}
        </button>
      </form>
    </div>
  );
}
