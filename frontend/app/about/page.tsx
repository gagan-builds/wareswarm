'use client';

import React from 'react';
import { Cpu, Target, Layers, Code2, AlertTriangle, Sparkles } from 'lucide-react';

export default function AboutProjectPage() {
  return (
    <div className="space-y-6">
      <div className="ws-card p-6 space-y-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#4F46E5] flex items-center justify-center text-white keep-white shrink-0">
            <Cpu className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              WareSwarm: Intelligent Warehouse Robotics Simulation &amp; Multi-Agent Optimization Platform
            </h2>
            <p className="text-xs text-slate-500">
              Engineering System Overview &amp; Technical Specification
            </p>
          </div>
        </div>
        <p className="text-sm text-slate-600 leading-relaxed pt-2">
          WareSwarm is an interactive multi-agent pathfinding (MAPF), swarm coordination, and warehouse operations research platform. It bridges classical graph-search algorithms (A*, Dijkstra, Space-Time A*, and Conflict-Based Search) with real-time fleet simulation, energy-aware task allocation, dynamic obstacle replanning, and congestion diagnostics inside a 2D/3D monitoring interface.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="ws-card p-5 space-y-2">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Target className="w-4 h-4 text-[#4F46E5]" /> Problem Statement &amp; Objectives
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed">
            Automated fulfilment warehouses operate fleets of autonomous mobile robots (AMRs) through narrow storage aisles. Uncoordinated path planning causes head-on corridor deadlocks, vertex collisions, and battery depletion bottlenecks. WareSwarm quantitatively measures and eliminates these failures through space-time reservations and wait-for dependency resolution.
          </p>
        </div>

        <div className="ws-card p-5 space-y-2">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Code2 className="w-4 h-4 text-[#4F46E5]" /> Technology Stack
          </h3>
          <ul className="text-xs text-slate-600 space-y-1 list-disc list-inside">
            <li>Frontend: Next.js 15, React 18, TypeScript, Tailwind CSS, Recharts, Three.js WebGL</li>
            <li>Backend: Python 3, FastAPI, WebSockets, SQLAlchemy SQLite persistence</li>
            <li>Search &amp; MAPF Engine: A*, Dijkstra, Space-Time A*, Conflict-Based Search (CBS), plus toggleable BFS / Weighted A* / D* Lite / Hungarian</li>
          </ul>
        </div>

        <div className="ws-card p-5 space-y-2">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Layers className="w-4 h-4 text-[#059669]" /> Implemented Capabilities
          </h3>
          <ul className="text-xs text-slate-600 space-y-1 list-disc list-inside">
            <li>15 pre-built warehouse scenarios plus 1-click guided NAIVE vs SWARM vs Deadlock demonstration</li>
            <li>Live obstacle injection, robot disable cargo handoff, and explainable decision inspection</li>
            <li>Multi-seed scaling benchmarks, fleet size optimization, and genetic layout optimization</li>
            <li>Battery-aware task dispatch, priority SLA aging, and CSV/JSON database snapshots</li>
          </ul>
        </div>

        <div className="ws-card p-5 space-y-2">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-500" /> Scope &amp; Limitations
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed">
            WareSwarm models discrete 4-connected or 8-connected grid kinematics rather than continuous-acceleration ROS2 wheel dynamics. Central CBS and scaling experiments enforce time budgets to prevent unbounded state explosion at larger fleet sizes. Offline ML models are intentionally left unconfigured until trained externally on exported telemetry.
          </p>
        </div>
      </div>

      <div className="ws-card p-5 space-y-2">
        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-[#4F46E5]" /> Future Enhancements
        </h3>
        <p className="text-xs text-slate-600 leading-relaxed">
          Planned research extensions include importing Moving AI `.map`/`.scen` benchmark suites directly from the Dataset Management module, plugging trained GNN/Random Forest congestion predictors into the ML Research Lab, and streaming ROS2 navigation waypoints over WebSockets.
        </p>
      </div>
    </div>
  );
}
