'use client';

import React, { useState } from 'react';
import { SendHorizontal, Terminal } from 'lucide-react';
import { api } from '../../lib/api';

interface Message {
  role: 'user' | 'assistant';
  text: string;
  evidence?: Record<string, any>;
}

const SAMPLE_PROMPTS = [
  'Why are my robots getting stuck?',
  'Which algorithm performed better?',
  'How can I reduce congestion?',
  'Which robot is least efficient?',
  'How can I reduce energy consumption?',
];

export default function AssistantPage() {
  const [messages, setMessages] = useState<Message[]>([
    {
      role: 'assistant',
      text: 'Telemetry assistant ready. Query live simulator throughput, waiting bottlenecks, battery draw, or saved comparison runs.',
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);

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
        { role: 'assistant', text: res.answer, evidence: res.evidence },
      ]);
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: err.message || 'Unable to query telemetry server.' },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 space-y-5">
      <div>
        <h1 className="text-2xl font-semibold text-ink tracking-tight">Telemetry assistant</h1>
        <p className="text-sm text-muted mt-1">
          Read-only diagnostics grounded directly in live simulation metrics, wait heatmaps, energy logs, and saved runs.
        </p>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {SAMPLE_PROMPTS.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => ask(p)}
            className="px-2.5 py-1 rounded border border-subtle bg-surface hover:bg-surface-2 text-xs text-muted hover:text-ink transition-colors duration-150"
          >
            {p}
          </button>
        ))}
      </div>

      <div className="bg-surface border border-subtle rounded divide-y divide-subtle overflow-hidden">
        <div className="px-3.5 py-2 bg-surface-2 flex items-center gap-2 text-xs text-muted font-mono">
          <Terminal className="w-3.5 h-3.5 text-accent" />
          <span>telemetry-session</span>
        </div>

        <div className="p-4 h-[420px] overflow-y-auto space-y-3">
          {messages.map((m, i) => (
            <div
              key={i}
              className={`p-3 rounded border text-xs leading-relaxed ${
                m.role === 'user'
                  ? 'bg-accent/10 border-accent/30 text-ink ml-12'
                  : 'bg-surface-2/60 border-subtle text-ink mr-12'
              }`}
            >
              <div className="text-[11px] font-medium text-muted mb-1">
                {m.role === 'user' ? 'Operator' : 'Telemetry analyst'}
              </div>
              <p>{m.text}</p>
              {m.evidence && (
                <div className="mt-2 pt-2 border-t border-subtle flex flex-wrap gap-4 text-[11px] font-mono text-muted">
                  <span>Tick: {m.evidence.tick}</span>
                  <span>Deliveries: {m.evidence.tasks_completed}</span>
                  <span>Collisions: {m.evidence.collision_count}</span>
                  <span>Wait: {m.evidence.total_wait_ticks}t</span>
                  <span>Energy: {m.evidence.total_energy_wh} Wh</span>
                  {m.evidence.hottest_congestion_cell && (
                    <span>Hotspot: ({m.evidence.hottest_congestion_cell.join(',')})</span>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            ask(input);
          }}
          className="p-3 bg-surface flex gap-2"
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about deadlock causes, planner efficiency, battery draw..."
            className="flex-1 bg-surface-2 border border-subtle rounded px-3 py-2 text-sm text-ink focus:outline-none focus:border-accent"
          />
          <button
            type="submit"
            disabled={loading}
            className="px-4 py-2 bg-accent hover:opacity-90 text-white text-xs font-medium rounded disabled:opacity-50 inline-flex items-center gap-1.5 transition-opacity duration-150"
          >
            <span>{loading ? 'Querying...' : 'Send'}</span>
            <SendHorizontal className="w-3.5 h-3.5" />
          </button>
        </form>
      </div>
    </div>
  );
}
