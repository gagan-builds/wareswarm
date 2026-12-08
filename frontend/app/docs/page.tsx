'use client';

import React from 'react';
import Link from 'next/link';

const ALGORITHMS = [
  {
    name: 'A* (Single-agent heuristic)',
    category: 'Single-agent pathfinding',
    complexity: 'O((V + E) log V)',
    coordination: 'Requires Swarm Coordinator wrapper for multi-agent safety',
    limitations: 'Static single-agent graph search; independent agents collide without reservations.',
    useCase: 'Fast optimal routing with Manhattan, Euclidean, or Octile heuristics.',
  },
  {
    name: 'Dijkstra',
    category: 'Single-agent pathfinding',
    complexity: 'O((V + E) log V)',
    coordination: 'Single-agent baseline (not independently collision-free)',
    limitations: 'Expands more states than A* because h(n) = 0.',
    useCase: 'Uniform-cost shortest-path ground truth benchmark.',
  },
  {
    name: 'Breadth-First Search (BFS)',
    category: 'Unweighted baseline',
    complexity: 'O(V + E)',
    coordination: 'Unweighted hop-count traversal only',
    limitations: 'Ignores diagonal cost weights; large frontier on open grids.',
    useCase: 'Grid reachability validation and baseline node expansion benchmark.',
  },
  {
    name: 'Weighted A*',
    category: 'Bounded suboptimal search',
    complexity: 'O((V + E) log V)',
    coordination: 'Single-agent (f = g + w·h); relies on coordinator for safety',
    limitations: 'Trades path optimality (bounded by weight w >= 1) for fewer expansions.',
    useCase: 'Low-latency replanning on large layouts under tight compute limits.',
  },
  {
    name: 'D* Lite',
    category: 'Incremental dynamic planning',
    complexity: 'O(k log V) per local update',
    coordination: 'Single-agent incremental planner; relies on fleet layer for multi-agent safety',
    limitations: 'Searches backward from goal; recalculation cost rises on global obstacle churn.',
    useCase: 'Temporary aisle blockages and runtime floor obstacles.',
  },
  {
    name: 'Space-Time A* (x, y, t)',
    category: 'Time-aware trajectory search',
    complexity: 'O(V · T log(V · T))',
    coordination: 'Consults shared vertex (x, y, t) and swap-edge reservation tables',
    limitations: 'Search horizon bounded cleanly; dependent on robot planning priority order.',
    useCase: 'Collision-free corridor planning supporting wait-in-place moves and swap avoidance.',
  },
  {
    name: 'Cooperative A* (CA*)',
    category: 'Decentralized MAPF',
    complexity: 'O(N · V · T log(V · T))',
    coordination: 'Sequential multi-agent space-time reservations per robot',
    limitations: 'Not guaranteed globally optimal or complete in symmetrical head-on chokepoints.',
    useCase: 'Fast multi-agent planning in medium fleet sizes.',
  },
  {
    name: 'WHCA* (Windowed Cooperative)',
    category: 'Windowed MAPF',
    complexity: 'O(N · V · W log(V · W))',
    coordination: 'Finite time window W reservations paired with spatial heuristic guidance',
    limitations: 'Finite horizon W can cause locally optimal detours beyond window boundaries.',
    useCase: 'Sustained pickup-and-delivery streams with lower compute cost than unbounded CBS.',
  },
  {
    name: 'Prioritized Planning',
    category: 'Priority-ordered MAPF',
    complexity: 'O(N · V · T log(V · T))',
    coordination: 'Higher-priority robots book space-time reservations first',
    limitations: 'Lower-priority agents may absorb heavy detours in saturated narrow corridors.',
    useCase: 'SLA-tiered dispatch (Critical P4 -> Low P1 right-of-way precedence).',
  },
  {
    name: 'Conflict-Based Search (CBS)',
    category: 'Two-level MAPF solver',
    complexity: 'Exponential in conflict count worst-case; fast on sparse conflicts',
    coordination: 'Resolves vertex and edge conflicts via Constraint Tree branching over STA*',
    limitations: 'Constraint tree size grows quickly under high congestion (>15 conflicting agents).',
    useCase: 'Minimum sum-of-costs collision-free trajectories on tight multi-robot intersections.',
  },
  {
    name: 'Hungarian Algorithm (Kuhn-Munkres)',
    category: 'Combinatorial assignment (non-ML)',
    complexity: 'O(n^3)',
    coordination: 'Optimal minimum-cost bipartite matching between idle robots and orders',
    limitations: 'Deterministic combinatorial solver (not ML); assumes additive pairwise costs.',
    useCase: 'Minimizing deadhead distance across concurrent order batches.',
  },
  {
    name: 'Genetic Algorithm (GA)',
    category: 'Evolutionary metaheuristic (non-ML)',
    complexity: 'O(G · P · Sim_Eval)',
    coordination: 'Evolves station layouts validated via BFS connectivity and simulation evaluation',
    limitations: 'Returns the best configuration discovered across tested generations, not a global proof.',
    useCase: 'Optimizing pickup, dropoff, and charger placement.',
  },
  {
    name: 'Battery / Congestion / Cost Allocators',
    category: 'Multi-objective heuristics (non-ML)',
    complexity: 'O(R · T)',
    coordination: 'Scores distance, remaining battery %, queue congestion, workload, and priority',
    limitations: 'Weighted heuristic scoring policies benchmarked empirically across experiments.',
    useCase: 'Balancing battery longevity against order throughput.',
  },
];

export default function DocumentationPage() {
  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-ink tracking-tight">
            Engineering &amp; algorithm specification
          </h1>
          <p className="text-sm text-muted mt-1 max-w-2xl">
            Technical reference covering implemented pathfinding algorithms, multi-agent coordination bounds, combinatorial allocators, and runtime assumptions.
          </p>
        </div>
        <div className="flex gap-2">
          <Link
            href="/simulator"
            className="px-3.5 py-1.5 rounded bg-accent hover:opacity-90 text-white text-xs font-medium"
          >
            Launch Simulator
          </Link>
          <Link
            href="/compare"
            className="px-3.5 py-1.5 rounded bg-surface-2 border border-subtle hover:bg-gray-700 text-ink text-xs font-medium"
          >
            Algorithm Lab
          </Link>
        </div>
      </div>

      <div className="bg-surface border border-subtle rounded overflow-hidden">
        <div className="px-4 py-2.5 border-b border-subtle bg-surface-2 flex items-center justify-between">
          <h2 className="text-xs font-medium text-ink">
            Implemented solvers &amp; coordination strategies
          </h2>
          <span className="text-xs font-mono text-muted">13 algorithms</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-surface-2/60 text-muted text-[11px] border-b border-subtle">
              <tr>
                <th className="py-2.5 px-3 font-medium">Algorithm</th>
                <th className="py-2.5 px-3 font-medium">Category</th>
                <th className="py-2.5 px-3 font-medium">Complexity</th>
                <th className="py-2.5 px-3 font-medium">Coordination scope</th>
                <th className="py-2.5 px-3 font-medium">Limitations &amp; use case</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-subtle">
              {ALGORITHMS.map((a) => (
                <tr key={a.name} className="hover:bg-surface-2/40 align-top">
                  <td className="py-2.5 px-3 font-medium text-ink whitespace-nowrap">{a.name}</td>
                  <td className="py-2.5 px-3 text-accent whitespace-nowrap">{a.category}</td>
                  <td className="py-2.5 px-3 font-mono text-warning whitespace-nowrap">{a.complexity}</td>
                  <td className="py-2.5 px-3 text-ink min-w-[200px]">{a.coordination}</td>
                  <td className="py-2.5 px-3 text-muted min-w-[240px]">
                    <div>{a.limitations}</div>
                    <div className="text-[11px] text-success mt-1">Use: {a.useCase}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        <div className="bg-surface border border-subtle rounded p-4 space-y-2">
          <h2 className="text-base font-medium text-ink">Swarm coordination architecture</h2>
          <ul className="space-y-1.5 text-muted list-disc list-inside leading-relaxed">
            <li>
              <strong className="text-ink font-medium">Space-Time reservation table:</strong> Keys vertex occupancies <code className="font-mono text-ink">(row, col, t)</code> and swap transitions <code className="font-mono text-ink">(r1, c1, r2, c2, t)</code> in O(1) lookup time.
            </li>
            <li>
              <strong className="text-ink font-medium">Deadlock recovery &amp; push-back:</strong> Combines DFS cycle detection with bay pull-overs and BFS transitive chain shifts across congested single-cell aisles.
            </li>
            <li>
              <strong className="text-ink font-medium">Explainable telemetry:</strong> Tracks blocker IDs, reserved future slots, detour feasibility, and expanded nodes directly from coordinator ticks.
            </li>
          </ul>
        </div>

        <div className="bg-surface border border-subtle rounded p-4 space-y-2">
          <h2 className="text-base font-medium text-ink">Workstation controls</h2>
          <ul className="space-y-1.5 text-muted list-disc list-inside leading-relaxed">
            <li><strong className="text-ink font-medium">User Only routing:</strong> Click Pickup (P) then Destination (D) directly on the floor grid.</li>
            <li><strong className="text-ink font-medium">60 FPS 3D warehouse:</strong> Includes Full View auto-framing, Isometric, Angled, Top-Down, Flyover, and Follow modes.</li>
            <li><strong className="text-ink font-medium">Shortcuts:</strong> <code className="font-mono text-ink">Space</code> Play/Pause, <code className="font-mono text-ink">N</code> Step, <code className="font-mono text-ink">R</code> Reset, <code className="font-mono text-ink">F</code> Fullscreen, <code className="font-mono text-ink">Esc</code> Reset Pick, <code className="font-mono text-ink">?</code> Help.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
