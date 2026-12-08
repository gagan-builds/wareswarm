'use client';

import React from 'react';
import Link from 'next/link';

export default function DocumentationPage() {
  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div>
        <h1 className="text-3xl font-extrabold text-white">WareSwarm Technical Documentation</h1>
        <p className="text-xs text-gray-400 mt-1">
          Architecture, multi-agent pathfinding algorithms, task allocation strategies, and API overview.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        <div className="bg-surface border border-surface-2 rounded-xl p-5 space-y-2">
          <h2 className="text-sm font-bold text-white">Path Planning Algorithms</h2>
          <ul className="space-y-1.5 text-gray-300 list-disc list-inside">
            <li><b>A*</b>: Optimal informed search with Manhattan, Euclidean, or Octile heuristics.</li>
            <li><b>Dijkstra & BFS</b>: Uninformed cost and hop baselines in the Algorithm Research Lab.</li>
            <li><b>Weighted A*</b>: Heuristic inflation f(n) = g(n) + w·h(n) trading optimality for speed.</li>
            <li><b>D* Lite</b>: Backward-from-goal incremental search for dynamic obstacle environments.</li>
            <li><b>Space-Time A* (x, y, t)</b>: 3D vertex and swap-edge collision-free trajectory planning.</li>
            <li><b>CBS, Cooperative A*, WHCA*</b>: Multi-agent solvers evaluated in <Link href="/compare" className="text-accent underline">/compare</Link>.</li>
          </ul>
        </div>

        <div className="bg-surface border border-surface-2 rounded-xl p-5 space-y-2">
          <h2 className="text-sm font-bold text-white">Swarm Coordination & Operations</h2>
          <ul className="space-y-1.5 text-gray-300 list-disc list-inside">
            <li><b>8 Task Allocation Strategies</b>: Nearest, FCFS, Round Robin, Hungarian, Priority, Battery-Aware, Congestion-Aware, Cost-Optimized.</li>
            <li><b>Battery & Charging</b>: Dynamic Wh consumption (movement + payload weight), low-battery charging routing, and task handoff.</li>
            <li><b>Deadlock Recovery</b>: Wait-for dependency graph cycle detection and priority back-off resolution.</li>
            <li><b>Keyboard Shortcuts (Simulator)</b>: <code>Space</code> Start/Pause, <code>N</code> Step, <code>R</code> Reset, <code>F</code> Fullscreen, <code>+/-</code> Zoom, <code>←/→</code> Replay.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
