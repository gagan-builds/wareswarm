'use client';

import React from 'react';
import Link from 'next/link';

const ALGORITHMS = [
  {
    name: 'A* (Single-Agent Heuristic)',
    category: 'Single-Agent Pathfinding',
    complexity: 'O((V + E) log V)',
    coordination: 'Requires Swarm Coordinator wrapper for multi-agent safety',
    limitations: 'Assumes static grid; independently planned paths can collide without reservations.',
    useCase: 'Fast optimal single-agent routing with Manhattan, Euclidean, or Octile heuristics.',
  },
  {
    name: 'Dijkstra',
    category: 'Single-Agent Pathfinding',
    complexity: 'O((V + E) log V)',
    coordination: 'Single-agent baseline (not independently collision-free)',
    limitations: 'Expands more states than A* because h(n) = 0; blind to goal direction.',
    useCase: 'Uniform-cost shortest-path ground truth benchmark.',
  },
  {
    name: 'Breadth-First Search (BFS)',
    category: 'Educational Baseline',
    complexity: 'O(V + E)',
    coordination: 'Unweighted single-agent hop count only',
    limitations: 'Treats diagonal/weighted edges equally; higher memory queue on open floors.',
    useCase: 'Grid reachability validation and baseline node-expansion comparison.',
  },
  {
    name: 'Weighted A*',
    category: 'Bounded Suboptimal Search',
    complexity: 'O((V + E) log V)',
    coordination: 'Single-agent (f = g + w·h); relies on coordinator for conflict avoidance',
    limitations: 'Trades path optimality (bounded by factor w >= 1) for lower search expansions.',
    useCase: 'Low-latency replanning on large maps under tight CPU budgets.',
  },
  {
    name: 'D* Lite',
    category: 'Incremental Replanning',
    complexity: 'O(k log V) per local update',
    coordination: 'Single-agent dynamic planner; requires multi-agent layer for fleet safety',
    limitations: 'Rebuilds affected states backward from goal; benefits diminish if the entire map changes.',
    useCase: 'Dynamic aisle blockages and unexpected stationary floor obstacles.',
  },
  {
    name: 'Space-Time A* (x, y, t)',
    category: 'Time-Aware Single-Agent Trajectory',
    complexity: 'O(V · T log(V · T))',
    coordination: 'Queries shared vertex (x, y, t) and swap-edge reservation tables',
    limitations: 'Search horizon capped (T_max); solution quality depends on agent planning order.',
    useCase: 'Navigating around moving AGVs, supports wait-in-place actions and swap avoidance.',
  },
  {
    name: 'Cooperative A* (CA*)',
    category: 'Decentralized Multi-Agent (MAPF)',
    complexity: 'O(N · V · T log(V · T))',
    coordination: 'Multi-agent space-time reservations sequentially per robot',
    limitations: 'Not guaranteed globally optimal or complete in tight opposing bottlenecks.',
    useCase: 'Real-time medium fleet dispatch prioritizing sub-millisecond planning speed.',
  },
  {
    name: 'WHCA* (Windowed Hierarchical)',
    category: 'Windowed Cooperative MAPF',
    complexity: 'O(N · V · W log(V · W))',
    coordination: 'Finite time window W cooperative space-time reservations + abstract heuristic',
    limitations: 'Finite horizon W can cause greedy short-term turns beyond window boundaries.',
    useCase: 'Sustained lifelong pickup-and-delivery streams in large warehouses.',
  },
  {
    name: 'Prioritized Planning',
    category: 'Priority-Ordered MAPF',
    complexity: 'O(N · V · T log(V · T))',
    coordination: 'Highest-priority robots reserve (x, y, t) trajectories first',
    limitations: 'Lower-priority agents may fail or detour heavily if corridor capacity saturates.',
    useCase: 'SLA-tiered fleets (Critical P4 -> Low P1 right-of-way enforcement).',
  },
  {
    name: 'Conflict-Based Search (CBS)',
    category: 'Optimal Multi-Agent (MAPF)',
    complexity: 'Exponential in conflict count worst-case; fast on sparse conflicts',
    coordination: 'Two-level solver (Constraint Tree + constrained low-level Space-Time A*)',
    limitations: 'Constraint tree branching grows rapidly under extreme congestion (>15 colliding agents).',
    useCase: 'Minimum sum-of-costs collision-free trajectories for tight multi-robot intersections.',
  },
  {
    name: 'Hungarian Algorithm (Kuhn-Munkres)',
    category: 'Combinatorial Assignment (Non-ML)',
    complexity: 'O(n^3)',
    coordination: 'Computes minimum-cost bipartite matching between idle robots and orders',
    limitations: 'Deterministic combinatorial optimizer (not ML); assumes additive pairwise travel costs.',
    useCase: 'Globally minimizing total dispatch distance across concurrent batches.',
  },
  {
    name: 'Genetic Algorithm (GA)',
    category: 'Evolutionary Metaheuristic (Non-ML)',
    complexity: 'O(G · P · Sim_Eval)',
    coordination: 'Evolves station/rack layouts validated by BFS connectivity & headless sim',
    limitations: 'Evaluates discrete candidate designs — selects the best tested layout, not a guaranteed global optimum.',
    useCase: 'Optimizing pickup, dropoff, and charger placement to trim wait ticks and energy.',
  },
  {
    name: 'Cost / Congestion / Battery Allocators',
    category: 'Multi-Objective Heuristics (Non-ML)',
    complexity: 'O(R · T)',
    coordination: 'Scores pickup distance, battery level, queue wait heat, workload & SLA priority',
    limitations: 'Weighted greedy scoring rules — benchmarked empirically across allocation modes.',
    useCase: 'Balanced fleet energy longevity and avoiding congested aisles.',
  },
];

export default function DocumentationPage() {
  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-white">
            WareSwarm Engineering &amp; Algorithm Reference
          </h1>
          <p className="text-xs text-gray-400 mt-1 max-w-2xl">
            Verified technical specification of path planners, multi-agent coordination rules,
            combinatorial task allocators, assumptions, complexity, and failure limitations.
          </p>
        </div>
        <div className="flex gap-2">
          <Link
            href="/simulator"
            className="px-4 py-2 rounded-lg bg-accent hover:opacity-90 text-white text-xs font-bold"
          >
            Open Live Simulator
          </Link>
          <Link
            href="/compare"
            className="px-4 py-2 rounded-lg bg-surface-2 border border-surface-2 hover:bg-gray-700 text-gray-200 text-xs font-semibold"
          >
            Run Benchmarks
          </Link>
        </div>
      </div>

      <div className="bg-surface border border-surface-2 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-surface-2 flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-gray-300">
            Implemented Algorithms (Pathfinding, MAPF &amp; Combinatorial Optimization)
          </h2>
          <span className="text-[11px] font-mono text-gray-400">13 Solvers &amp; Strategies</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-surface-2 text-gray-400 text-[11px]">
              <tr>
                <th className="py-2.5 px-3">Algorithm</th>
                <th className="py-2.5 px-3">Category</th>
                <th className="py-2.5 px-3">Time Complexity</th>
                <th className="py-2.5 px-3">Coordination Scope</th>
                <th className="py-2.5 px-3">Limitations &amp; Assumptions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-2">
              {ALGORITHMS.map((a) => (
                <tr key={a.name} className="hover:bg-surface-2/40 align-top">
                  <td className="py-2.5 px-3 font-bold text-white whitespace-nowrap">{a.name}</td>
                  <td className="py-2.5 px-3 text-sky-400 whitespace-nowrap">{a.category}</td>
                  <td className="py-2.5 px-3 font-mono text-amber-300 whitespace-nowrap">{a.complexity}</td>
                  <td className="py-2.5 px-3 text-gray-300 min-w-[200px]">{a.coordination}</td>
                  <td className="py-2.5 px-3 text-gray-400 min-w-[240px]">
                    <div>{a.limitations}</div>
                    <div className="text-[11px] text-emerald-400 mt-1">Use: {a.useCase}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        <div className="bg-surface border border-surface-2 rounded-xl p-5 space-y-2">
          <h2 className="text-sm font-bold text-white">Swarm Coordination Architecture</h2>
          <ul className="space-y-1.5 text-gray-300 list-disc list-inside">
            <li>
              <strong>Space-Time Reservation Table:</strong> Stores 3D occupancy keys <code>(row, col, t)</code>{' '}
              and swap transitions <code>(r1, c1, r2, c2, t)</code> in O(1) dictionary lookups.
            </li>
            <li>
              <strong>Wait-For Deadlock Recovery:</strong> Builds a directed wait-for dependency graph each tick, runs
              3-color DFS cycle detection (O(R + E)), and backs off the lower-priority agent.
            </li>
            <li>
              <strong>Explainable Robot Decisions:</strong> Every wait, conflict detour, deadlock yield, battery detour,
              and order allocation records live conflict and reservation reasoning on the engine state.
            </li>
          </ul>
        </div>

        <div className="bg-surface border border-surface-2 rounded-xl p-5 space-y-2">
          <h2 className="text-sm font-bold text-white">Simulator Controls &amp; Shortcuts</h2>
          <ul className="space-y-1.5 text-gray-300 list-disc list-inside">
            <li><strong>User Only 2-Click Dispatch:</strong> First grid click locks Pickup (P); second click sets Destination (D).</li>
            <li><strong>60 FPS 3D Warehouse:</strong> Includes Full View auto-framing, Isometric, Angled, Top-Down, Flyover &amp; Follow modes.</li>
            <li><strong>Keyboard Shortcuts:</strong> <code>Space</code> Play/Pause, <code>N</code> Step, <code>R</code> Reset, <code>F</code> Fullscreen, <code>+/-</code> Zoom, <code>Esc</code> Reset Pick, <code>?</code> Help.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
