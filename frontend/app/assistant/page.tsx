'use client';

import React, { useState } from 'react';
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
      text: 'Ask me anything about your active warehouse simulation, bottlenecks, robot efficiency, energy usage, or saved benchmark runs. Every answer is grounded strictly in live telemetry.',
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
        { role: 'assistant', text: err.message || 'Unable to query telemetry right now.' },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-5">
      <div>
        <h1 className="text-3xl font-extrabold text-white">AI Warehouse Assistant</h1>
        <p className="text-xs text-gray-400 mt-1">
          Context-aware telemetry analyst connected to live simulator metrics, congestion heatmaps, battery logs, and run history.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {SAMPLE_PROMPTS.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => ask(p)}
            className="px-3 py-1.5 rounded-full bg-surface border border-surface-2 hover:border-accent text-xs text-gray-300 hover:text-white transition-colors"
          >
            {p}
          </button>
        ))}
      </div>

      <div className="bg-surface border border-surface-2 rounded-2xl p-4 h-[440px] overflow-y-auto space-y-3">
        {messages.map((m, i) => (
          <div
            key={i}
            className={`p-3 rounded-xl text-xs leading-relaxed ${
              m.role === 'user'
                ? 'bg-accent/20 border border-accent/40 text-white ml-12'
                : 'bg-surface-2/70 border border-gray-800 text-gray-200 mr-12'
            }`}
          >
            <div className="font-bold text-[10px] uppercase tracking-wider text-gray-400 mb-1">
              {m.role === 'user' ? 'You' : 'WareSwarm Telemetry Analyst'}
            </div>
            <p>{m.text}</p>
            {m.evidence && (
              <div className="mt-2 pt-2 border-t border-gray-700/60 flex flex-wrap gap-3 text-[10px] font-mono text-gray-400">
                <span>Tick: {m.evidence.tick}</span>
                <span>Tasks: {m.evidence.tasks_completed}</span>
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
        className="flex gap-2"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about deadlocks, planner comparison, optimal robot count, energy..."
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
