/**
 * Purpose: Product-focused landing page for WareSwarm.
 * Role in the project: Demonstrates live swarm vs naive coordination immediately,
 * highlights core robotics and MAPF capabilities, and provides direct launches
 * into the Simulator, Map Builder, and Algorithm Research Lab.
 */

'use client';

import React, { useState } from 'react';
import Link from 'next/link';

const TERM_TOOLTIPS = {
  MAPF: 'Multi-Agent Path Finding — finding collision-free paths for many robots on a shared floor at the same time.',
  'Space-Time A*': 'Plans paths across grid coordinates and future time ticks (row, col, t) so robots avoid stepping into reserved spaces.',
  CBS: 'Conflict-Based Search — plans paths independently, then adds constraints whenever robots collide until every path is conflict-free.',
} as const;

type TermKey = keyof typeof TERM_TOOLTIPS;

export default function LandingPage() {
  const [activeTerm, setActiveTerm] = useState<TermKey | null>(null);
  return (
    <div className="min-h-screen bg-background text-white selection:bg-cyan-600 selection:text-white overflow-x-clip">
      {/* Subtle Ambient Hero Glow (radial gradient avoids heavy CSS blur repaints while scrolling) */}
      <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[720px] h-[340px] bg-[radial-gradient(ellipse_at_top,rgba(6,182,212,0.14),rgba(56,189,248,0.06)_50%,transparent_75%)] pointer-events-none" />

      {/* =================================================================== */}
      {/* 1. HERO & INTERACTIVE DEMO                                          */}
      {/* =================================================================== */}
      <section className="relative pt-12 pb-16 px-6 max-w-6xl mx-auto text-center flex flex-col items-center">
        <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-surface-2 border border-gray-700/80 text-xs font-medium text-gray-300 mb-6 shadow-sm">
          <span className="flex h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
          <span className="text-accent font-semibold">Autonomous Fleet Simulation & MAPF Lab</span>
        </div>

        <h1 className="text-3xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight leading-[1.12] mb-4 max-w-5xl">
          Intelligent Warehouse Robotics{' '}
          <span className="text-accent">Simulation &amp; Optimization</span>{' '}
          Platform
        </h1>

        <p className="max-w-2xl text-base sm:text-lg text-white font-medium mb-3">
          WareSwarm helps warehouse robots move goods without crashing or getting stuck.
        </p>

        <p className="max-w-2xl text-sm sm:text-base text-gray-400 leading-relaxed mb-4">
          Simulate multi-agent AGV fleets, inspect live coordination decisions, and test pathfinding strategies in seconds — no registration required.
        </p>

        {/* Mobile-Friendly Interactive Term Tooltips (MAPF, Space-Time A*, CBS) */}
        <div className="max-w-2xl w-full flex flex-col items-center gap-2 mb-8">
          <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
            <span className="text-gray-500">Key terms (tap or hover):</span>
            {(Object.keys(TERM_TOOLTIPS) as TermKey[]).map((term) => {
              const isOpen = activeTerm === term;
              return (
                <button
                  key={term}
                  type="button"
                  onMouseEnter={() => setActiveTerm(term)}
                  onFocus={() => setActiveTerm(term)}
                  onClick={() => setActiveTerm((prev) => (prev === term ? null : term))}
                  aria-expanded={isOpen}
                  className={`px-2.5 py-1 rounded-full border font-mono text-[11px] transition-colors ${
                    isOpen
                      ? 'bg-accent text-white border-sky-400'
                      : 'bg-surface-2 text-sky-300 border-gray-700 hover:border-sky-500/60'
                  }`}
                >
                  {term} ⓘ
                </button>
              );
            })}
          </div>
          {activeTerm && (
            <div className="w-full max-w-xl px-4 py-2.5 rounded-xl bg-surface border border-sky-500/40 text-xs text-gray-200 text-center shadow-lg">
              <strong className="text-sky-300 font-mono mr-1.5">{activeTerm}:</strong>
              {TERM_TOOLTIPS[activeTerm]}
            </div>
          )}
        </div>

        {/* Product-First Action Buttons */}
        <div className="flex flex-wrap items-center justify-center gap-3 mb-10">
          <Link
            href="/simulator"
            className="flex items-center gap-2 px-7 py-3.5 rounded-2xl bg-accent hover:opacity-90 text-white font-extrabold text-sm shadow-xl transition-all transform hover:scale-[1.02] active:scale-[0.98]"
          >
            <span>🚀</span>
            <span>Launch Live Demo →</span>
          </Link>

          <Link
            href="/compare"
            className="flex items-center gap-2 px-6 py-3.5 rounded-2xl bg-surface-2 hover:bg-gray-800 text-gray-200 border border-gray-700 font-semibold text-sm shadow transition-colors"
          >
            <span>🔬</span>
            <span>Explore Research Lab</span>
          </Link>

          <Link
            href="/docs"
            className="flex items-center gap-2 px-5 py-3.5 rounded-2xl bg-surface/80 hover:bg-surface-2 text-gray-300 hover:text-white border border-gray-800 text-sm font-semibold transition-colors"
          >
            <span>📖</span>
            <span>Algorithm Docs</span>
          </Link>
        </div>

        {/* Accurate Technical Capabilities Bar */}
        <div className="w-full grid grid-cols-2 md:grid-cols-4 gap-3 bg-surface border border-surface-2 p-5 rounded-2xl shadow-lg">
          <div className="text-left p-2.5">
            <span className="text-xs text-gray-400 block mb-1">Collision Avoidance</span>
            <span className="text-xl sm:text-2xl font-extrabold text-emerald-400 font-mono">(x, y, t) Table</span>
            <span className="text-[11px] text-gray-500 block mt-0.5">3D space-time vertex & swap checks</span>
          </div>

          <div className="text-left p-2.5 border-l border-gray-800">
            <span className="text-xs text-gray-400 block mb-1">Deadlock Recovery</span>
            <span className="text-xl sm:text-2xl font-extrabold text-blue-400 font-mono">Cycle Detection</span>
            <span className="text-[11px] text-gray-500 block mt-0.5">Wait-for graph back-off resolution</span>
          </div>

          <div className="text-left p-2.5 border-l border-gray-800">
            <span className="text-xs text-gray-400 block mb-1">Search Algorithms</span>
            <span className="text-xl sm:text-2xl font-extrabold text-indigo-400 font-mono">6 Planners</span>
            <span className="text-[11px] text-gray-500 block mt-0.5">A*, Dijkstra, BFS, Weighted A*, STA*, CBS</span>
          </div>

          <div className="text-left p-2.5 border-l border-gray-800">
            <span className="text-xs text-gray-400 block mb-1">Fleet Scaling</span>
            <span className="text-xl sm:text-2xl font-extrabold text-amber-400 font-mono">1–30 AGVs</span>
            <span className="text-[11px] text-gray-500 block mt-0.5">Deterministic seeded benchmarks</span>
          </div>
        </div>
      </section>

      {/* =================================================================== */}
      {/* 1.5 HOW IT WORKS (3-STEP WALKTHROUGH)                               */}
      {/* =================================================================== */}
      <section className="py-12 px-6 max-w-6xl mx-auto border-t border-surface-2">
        <div className="text-center max-w-2xl mx-auto mb-8">
          <h2 className="text-xs font-bold text-accent uppercase tracking-widest mb-2">
            How It Works
          </h2>
          <h3 className="text-2xl sm:text-3xl font-extrabold text-white">
            Three Steps From Warehouse Layout to Safe Routing
          </h3>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div className="bg-surface border border-surface-2 rounded-2xl p-5 space-y-2">
            <span className="inline-block px-2.5 py-0.5 rounded-full bg-blue-950 border border-blue-700/60 text-blue-300 font-mono text-xs font-bold">
              Step 1
            </span>
            <h4 className="text-base font-bold text-white">Set Up Floor &amp; Orders</h4>
            <p className="text-xs text-gray-400 leading-relaxed">
              Choose a warehouse preset or paint custom shelves, pickup bays, dropoffs, and chargers, then queue normal or urgent orders.
            </p>
          </div>

          <div className="bg-surface border border-surface-2 rounded-2xl p-5 space-y-2">
            <span className="inline-block px-2.5 py-0.5 rounded-full bg-sky-950 border border-sky-700/60 text-sky-300 font-mono text-xs font-bold">
              Step 2
            </span>
            <h4 className="text-base font-bold text-white">Allocate &amp; Reserve Paths</h4>
            <p className="text-xs text-gray-400 leading-relaxed">
              Python task allocators check distance, priority deadlines, and battery margin, while Space-Time planners reserve future cells step by step.
            </p>
          </div>

          <div className="bg-surface border border-surface-2 rounded-2xl p-5 space-y-2">
            <span className="inline-block px-2.5 py-0.5 rounded-full bg-emerald-950 border border-emerald-700/60 text-emerald-300 font-mono text-xs font-bold">
              Step 3
            </span>
            <h4 className="text-base font-bold text-white">Re-plan &amp; Recover Live</h4>
            <p className="text-xs text-gray-400 leading-relaxed">
              Block an aisle or disable a robot anytime — remaining AGVs detour cleanly, resolve deadlocks automatically, and explain every wait on screen.
            </p>
          </div>
        </div>
      </section>

      {/* =================================================================== */}
      {/* 2. CLICKABLE CORE WORKFLOWS                                         */}
      {/* =================================================================== */}
      <section className="py-16 px-6 max-w-6xl mx-auto border-t border-surface-2">
        <div className="text-center max-w-3xl mx-auto mb-12">
          <h2 className="text-xs font-bold text-accent uppercase tracking-widest mb-2">
            Core Simulation Modules
          </h2>
          <h3 className="text-2xl sm:text-4xl font-extrabold text-white">
            From Custom Floor Design to Multi-Seed Benchmarks
          </h3>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <Link
            href="/simulator"
            className="bg-surface border border-surface-2 rounded-2xl p-6 hover:border-accent transition-colors flex flex-col justify-between group shadow-lg"
          >
            <div>
              <div className="h-12 w-12 rounded-xl bg-blue-950/70 border border-blue-700/80 flex items-center justify-center text-2xl mb-4 group-hover:scale-110 transition-transform">
                🤖
              </div>
              <h4 className="text-lg font-bold text-white mb-2">Live Fleet Simulator</h4>
              <p className="text-xs text-gray-400 leading-relaxed">
                Control up to 30 AGVs in real time, inspect individual robot telemetry, zoom/pan the floor,
                scrub simulation replay ticks, and toggle SWARM vs NAIVE coordination.
              </p>
            </div>
            <div className="mt-5 pt-4 border-t border-surface-2 flex items-center justify-between text-xs text-blue-400 font-semibold">
              <span>Explore Simulator</span>
              <span className="group-hover:translate-x-1 transition-transform">→</span>
            </div>
          </Link>

          <Link
            href="/compare"
            className="bg-surface border border-surface-2 rounded-2xl p-6 hover:border-amber-500 transition-colors flex flex-col justify-between group shadow-lg"
          >
            <div>
              <div className="h-12 w-12 rounded-xl bg-amber-950/70 border border-amber-700/80 flex items-center justify-center text-2xl mb-4 group-hover:scale-110 transition-transform">
                ⚡
              </div>
              <h4 className="text-lg font-bold text-white mb-2">Algorithm Research Lab</h4>
              <p className="text-xs text-gray-400 leading-relaxed">
                Compare A*, Dijkstra, BFS, and Weighted A* side-by-side, run Conflict-Based Search (CBS) vs
                Prioritized STA*, and execute multi-seed NAIVE vs SWARM benchmarks.
              </p>
            </div>
            <div className="mt-5 pt-4 border-t border-surface-2 flex items-center justify-between text-xs text-amber-400 font-semibold">
              <span>Run Benchmarks</span>
              <span className="group-hover:translate-x-1 transition-transform">→</span>
            </div>
          </Link>

          <Link
            href="/builder"
            className="bg-surface border border-surface-2 rounded-2xl p-6 hover:border-emerald-500 transition-colors flex flex-col justify-between group shadow-lg"
          >
            <div>
              <div className="h-12 w-12 rounded-xl bg-emerald-950/70 border border-emerald-700/80 flex items-center justify-center text-2xl mb-4 group-hover:scale-110 transition-transform">
                🛠️
              </div>
              <h4 className="text-lg font-bold text-white mb-2">Warehouse Map Builder</h4>
              <p className="text-xs text-gray-400 leading-relaxed">
                Paint shelves, charging bays (C), pickups (P), and dropoffs (D) with rectangle drawing,
                undo/redo, BFS reachability validation, and JSON import/export.
              </p>
            </div>
            <div className="mt-5 pt-4 border-t border-surface-2 flex items-center justify-between text-xs text-emerald-400 font-semibold">
              <span>Launch Map Designer</span>
              <span className="group-hover:translate-x-1 transition-transform">→</span>
            </div>
          </Link>
        </div>
      </section>

      {/* =================================================================== */}
      {/* 3. CALL TO ACTION BANNER                                            */}
      {/* =================================================================== */}
      <section className="py-12 px-6 max-w-5xl mx-auto">
        <div className="bg-gradient-to-r from-blue-900/50 via-indigo-900/50 to-emerald-900/40 border border-blue-600/40 rounded-3xl p-8 sm:p-10 text-center shadow-2xl">
          <div className="max-w-2xl mx-auto space-y-4">
            <h3 className="text-2xl sm:text-3xl font-extrabold text-white">
              Test Multi-Agent Coordination in Seconds
            </h3>
            <p className="text-sm text-blue-200">
              Jump directly into the live fleet simulator or compare planners side-by-side with reproducible seeds.
            </p>
            <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/simulator"
                className="px-7 py-3 bg-accent hover:bg-blue-500 text-white font-bold text-xs rounded-xl shadow-lg transition-transform hover:scale-105"
              >
                Explore Simulator
              </Link>
              <Link
                href="/history"
                className="px-6 py-3 bg-surface-2 hover:bg-gray-800 text-white border border-gray-600 font-bold text-xs rounded-xl transition-colors"
              >
                View Run History
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* =================================================================== */}
      {/* 4. FOOTER                                                           */}
      {/* =================================================================== */}
      <footer className="border-t border-surface-2 py-8 px-6 text-xs text-gray-500">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-6">
          <div className="flex items-center gap-2">
            <span className="text-accent text-lg">⬡</span>
            <span className="font-bold text-gray-300">WareSwarm</span>
            <span>— Autonomous Warehouse Robotics & MAPF Simulation</span>
          </div>

          <div className="flex flex-wrap items-center gap-5 text-gray-400">
            <Link href="/simulator" className="hover:text-white transition-colors">Simulator</Link>
            <Link href="/builder" className="hover:text-white transition-colors">Map Builder</Link>
            <Link href="/compare" className="hover:text-white transition-colors">Algorithm Lab</Link>
            <Link href="/history" className="hover:text-white transition-colors">History</Link>
            <Link href="/dashboard" className="hover:text-white transition-colors">Dashboard</Link>
            <Link href="/docs" className="hover:text-accent transition-colors font-mono">
              Documentation
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
