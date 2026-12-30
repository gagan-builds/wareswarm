'use client';

import React from 'react';
import {
  Route,
  Compass,
  Clock,
  GitMerge,
  Network,
  ShieldCheck,
  Layers,
  Lock,
  RefreshCw,
  FlaskConical,
  ArrowDown,
  Zap,
} from 'lucide-react';
import { useSimContext } from '../../lib/SimContext';

const CORE_CARDS = [
  {
    name: 'A* Path Planning',
    icon: Route,
    iconBg: 'bg-[#EEF2FF] text-[#4F46E5]',
    purpose: 'Heuristic-guided optimal shortest path search across static and dynamic warehouse layouts.',
    principle: 'Evaluates priority queue states using actual cost from start g(n) plus admissible heuristic estimate h(n).',
    formula: 'f(n) = g(n) + h(n),  where h(n) = |r1 - r2| + |c1 - c2|',
    advantage: 'Expands dramatically fewer cells than uninformed search while preserving shortest-path optimality.',
    role: 'Primary single-agent baseline planner and lower-bound path length verifier.',
  },
  {
    name: 'Dijkstra Algorithm',
    icon: Compass,
    iconBg: 'bg-sky-50 text-sky-600',
    purpose: 'Guaranteed shortest-cost navigation without relying on geometric heuristics.',
    principle: 'Explores vertices in strictly non-decreasing order of accumulated cost g(n) using a binary min-heap.',
    formula: 'd[v] = min(d[v], d[u] + cost(u, v))',
    advantage: 'Produces exact shortest paths across uniform and congestion-weighted floor layouts.',
    role: 'Exact shortest-path reference baseline integrated into Simulator, Path Planning, and Algorithm Comparison.',
  },
  {
    name: 'Space-Time A*',
    icon: Clock,
    iconBg: 'bg-purple-50 text-purple-600',
    purpose: '3D space-time trajectory search avoiding moving obstacles and reserved robot trajectories.',
    principle: 'Expands states as (row, col, tick) triples, allowing explicit WAIT actions and checking reservation tables.',
    formula: 'State s = (r, c, t); valid iff (r, c, t) not in VertexRes and reverse edge not in EdgeRes',
    advantage: 'Eliminates vertex collisions and head-on edge swaps cleanly in corridors.',
    role: 'Default route solver used by WareSwarm Swarm Coordination mode.',
  },
  {
    name: 'Conflict-Based Search (CBS)',
    icon: GitMerge,
    iconBg: 'bg-emerald-50 text-emerald-600',
    purpose: 'Optimal two-level multi-agent pathfinding (MAPF) solver for multi-robot teams.',
    principle: 'High level builds a binary Constraint Tree on vertex/edge conflicts; low level runs constrained Space-Time A*.',
    formula: 'Min Sum-of-Costs C = sum_i len(path_i) subject to zero vertex & swap conflicts',
    advantage: 'Finds coordinated collision-free multi-agent solutions where sequential planning gets blocked.',
    role: 'Available in both Simulator and MAPF solver comparisons.',
  },
  {
    name: 'Swarm Coordination & Path Reservation',
    icon: Network,
    iconBg: 'bg-indigo-50 text-indigo-600',
    purpose: 'Fleet-wide centralized conflict resolution and space-time slot allocation.',
    principle: 'Robots are prioritized lexicographically; higher-priority trajectories reserve (row, col, t) slots first.',
    formula: 'Priority = (tier, waiting_ticks, starvation_boost)',
    advantage: 'Achieves zero collisions in SWARM mode versus high collision rates in NAIVE mode.',
    role: 'Orchestrates task handoff, battery dispatch, reservations, and yielding.',
  },
  {
    name: 'Collision Detection & Deadlock Recovery',
    icon: Lock,
    iconBg: 'bg-amber-50 text-amber-600',
    purpose: 'Prevents head-on aisle gridlocks and breaks circular wait dependencies.',
    principle: 'Builds directed wait-for dependency graphs and identifies cycles via DFS to assign yielding moves.',
    formula: 'Cycle detected when R_i -> R_j -> ... -> R_i in Wait-For Graph',
    advantage: 'Prevents endless waiting loops in narrow warehouse aisles.',
    role: 'Automatically triggers side-cell backoffs and replanning during Deadlock Challenge runs.',
  },
  {
    name: 'Dynamic Re-planning & Task Allocation',
    icon: RefreshCw,
    iconBg: 'bg-rose-50 text-rose-600',
    purpose: 'Handles sudden dynamic obstacles, robot breakdowns, and battery constraints live.',
    principle: 'Monitors blocked cells, failed robots, and remaining state-of-charge before dispatching pickups.',
    formula: 'Feasible iff E(pos->pickup->dropoff->charger) + safety_margin <= battery_Wh',
    advantage: 'Continuously adapts live fleet routes and preserves cargo handoffs cleanly.',
    role: 'Powers Obstacle Injection, Disable Robot handoff, and Battery-Aware scheduling.',
  },
  {
    name: 'ML Research Integration',
    icon: FlaskConical,
    iconBg: 'bg-slate-100 text-slate-600',
    purpose: 'Offline conflict prediction and operational classification pipeline.',
    principle: 'Exports structured tick telemetry (wait times, battery, cell density) for offline scikit-learn/PyTorch models.',
    formula: 'Configured status: Offline / Not yet trained on external weights',
    advantage: 'Strict empirical honesty — never displays synthetic or fabricated classification scores.',
    role: 'Provides clean telemetry schema for future trained conflict prediction models.',
  },
];

const EXTENDED_CARDS = [
  {
    name: 'Breadth-First Search (BFS)',
    icon: Layers,
    iconBg: 'bg-cyan-50 text-cyan-700',
    purpose: 'Unweighted FIFO layer-by-layer shortest hop pathfinding (Extended Suite).',
    principle: 'Explores every cell at Manhattan hop distance k before distance k+1.',
    formula: 'Complexity: O(|V| + |E|)',
    advantage: 'Simple baseline demonstrating search expansion growth without heuristics.',
    role: 'Enabled via hidden Extended Suite toggle.',
  },
  {
    name: 'Weighted A* & D* Lite',
    icon: Zap,
    iconBg: 'bg-violet-50 text-violet-700',
    purpose: 'Anytime speed boost (Weighted A*) and incremental obstacle replanning (D* Lite).',
    principle: 'Inflates heuristic weight w > 1.0 or reuses rhs/g priority keys on obstacle deltas.',
    formula: 'f(n) = g(n) + w * h(n)',
    advantage: 'Balances suboptimality bound versus rapid replanning speed.',
    role: 'Enabled via hidden Extended Suite toggle.',
  },
];

const FLOW_STEPS = [
  'Frontend / User Interface (Next.js Dashboard & Live 2D/3D Canvas)',
  'Warehouse Environment Grid & Predefined Scenarios',
  'Dataset & Task Generation (Orders, Priority SLA, Battery Awareness)',
  'Task Assignment & Fleet Allocator (Nearest, Priority, Multi-Objective)',
  'Path Planning Engine (A*, Dijkstra, Space-Time A*, CBS)',
  'Swarm Coordination & Space-Time Reservation Table',
  'Collision Detection, Edge-Swap Prevention & Wait-For Deadlock Resolution',
  'Dynamic Re-planning & Battery Charger Routing',
  'Real-Time Telemetry, Heatmaps, Database Snapshots & Research Reports',
];

export default function AlgorithmsUsedPage() {
  const { extendedAlgorithms } = useSimContext();
  const cards = extendedAlgorithms ? [...CORE_CARDS, ...EXTENDED_CARDS] : CORE_CARDS;

  return (
    <div className="space-y-8">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <div key={card.name} className="ws-card p-5 space-y-3">
              <div className="flex items-center gap-3">
                <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${card.iconBg}`}>
                  <Icon className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-[15px] font-semibold text-slate-900">{card.name}</h3>
                  <p className="text-xs text-slate-500">{card.purpose}</p>
                </div>
              </div>
              <div className="space-y-1.5 text-xs text-slate-600 pt-1">
                <p>
                  <strong className="text-slate-800">Principle:</strong> {card.principle}
                </p>
                <p className="font-mono text-[11px] bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-800">
                  {card.formula}
                </p>
                <p>
                  <strong className="text-slate-800">Advantages:</strong> {card.advantage}
                </p>
                <p>
                  <strong className="text-slate-800">Role in WareSwarm:</strong> {card.role}
                </p>
              </div>
            </div>
          );
        })}
      </div>

      {/* System Architecture & Data Flow Diagram matching Screenshot 13 */}
      <div className="ws-card p-6 space-y-4">
        <div className="text-center">
          <h3 className="text-base font-semibold text-slate-900">
            WareSwarm Architecture &amp; Data Flow
          </h3>
          <p className="text-xs text-slate-500">
            End-to-end deterministic control loop from order intake to collision-free multi-agent execution
          </p>
        </div>
        <div className="max-w-xl mx-auto flex flex-col items-center gap-2 pt-2">
          {FLOW_STEPS.map((step, i) => (
            <React.Fragment key={step}>
              <div className="w-full px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-center text-xs font-medium text-slate-800">
                {step}
              </div>
              {i < FLOW_STEPS.length - 1 && (
                <ArrowDown className="w-4 h-4 text-[#4F46E5]" />
              )}
            </React.Fragment>
          ))}
        </div>
      </div>
    </div>
  );
}
