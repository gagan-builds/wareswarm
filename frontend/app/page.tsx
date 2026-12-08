/**
 * Purpose: Minimal, engineering-focused landing page for WareSwarm.
 * Split hero with live interactive simulation preview, core product modules,
 * solver capability overview, and system pipeline summary.
 */

'use client';

import React from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowRight,
  BookOpen,
  ClipboardList,
  Cpu,
  FlaskConical,
  PencilRuler,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';
import HomeDemoCanvas from '../components/HomeDemoCanvas';

const CORE_MODULES = [
  {
    href: '/simulator',
    title: 'Live Fleet Simulator',
    description:
      'Execute up to 30 autonomous agents in 2D/3D views with Space-Time A* collision prevention, deadlock breakouts, battery charging, and step-by-step replay.',
    icon: Activity,
  },
  {
    href: '/builder',
    title: 'Warehouse Designer',
    description:
      'Draw shelf racks, pickup bays, delivery docks, and charging stations with BFS connectivity verification and JSON layout export.',
    icon: PencilRuler,
  },
  {
    href: '/compare',
    title: 'Algorithm Lab',
    description:
      'Benchmark A*, Dijkstra, BFS, Weighted A*, D* Lite, CBS, Cooperative A*, and WHCA* across deterministic seeds with 95% confidence summaries.',
    icon: FlaskConical,
  },
  {
    href: '/operations',
    title: 'Operations & Orders',
    description:
      'Manage order queues with CSV import/export, weight-adjusted battery draw, and eight allocation rules including Hungarian matching.',
    icon: ClipboardList,
  },
];

const SECONDARY_MODULES = [
  { href: '/optimizer', title: 'Fleet & Layout Optimizers', icon: SlidersHorizontal, detail: 'Parameter sweeps and evolutionary layout tuning' },
  { href: '/stress-lab', title: 'Stress Testing Lab', icon: ShieldAlert, detail: 'Robot breakdowns, aisle blockages, and charger outages' },
  { href: '/docs', title: 'Solver Specifications', icon: BookOpen, detail: 'Time complexity, coordination scope, and failure limits' },
];

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-background text-ink">
      {/* Split Hero Section */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 pt-10 pb-14 lg:pt-14 lg:pb-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
          {/* Left: Product Positioning & Actions */}
          <div className="lg:col-span-5 space-y-5">
            <div className="text-xs font-mono text-accent font-medium">
              Warehouse robotics &amp; multi-agent simulation
            </div>

            <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-ink leading-tight">
              Warehouse robotics, simulated.
            </h1>

            <p className="text-sm sm:text-[15px] text-muted leading-relaxed">
              Design industrial warehouse layouts, benchmark discrete-time multi-agent pathfinding algorithms,
              inspect decision logic per robot, and measure throughput, congestion, and energy consumption
              in deterministic experiments.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                href="/simulator"
                className="inline-flex items-center gap-2 px-4 py-2 rounded bg-accent hover:opacity-90 text-white text-sm font-medium transition-opacity duration-150"
              >
                <span>Launch Simulator</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                href="/docs"
                className="inline-flex items-center gap-2 px-4 py-2 rounded border border-subtle bg-surface hover:bg-surface-2 text-ink text-sm font-medium transition-colors duration-150"
              >
                <BookOpen className="w-4 h-4 text-muted" />
                <span>Documentation</span>
              </Link>
            </div>

            <div className="pt-4 border-t border-subtle grid grid-cols-3 gap-4 text-xs">
              <div>
                <div className="font-mono text-base font-semibold text-ink">13 Solvers</div>
                <div className="text-muted mt-0.5">Pathfinding &amp; MAPF</div>
              </div>
              <div>
                <div className="font-mono text-base font-semibold text-ink">8 Allocators</div>
                <div className="text-muted mt-0.5">Hungarian to battery</div>
              </div>
              <div>
                <div className="font-mono text-base font-semibold text-ink">15 Scenarios</div>
                <div className="text-muted mt-0.5">Deterministic presets</div>
              </div>
            </div>
          </div>

          {/* Right: Live Interactive Simulation Preview */}
          <div className="lg:col-span-7">
            <HomeDemoCanvas />
          </div>
        </div>
      </section>

      {/* Core Capabilities Bar */}
      <section className="border-y border-subtle bg-surface">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-subtle">
          <div className="py-5 sm:pr-6">
            <div className="text-xs font-mono text-muted">Coordination layer</div>
            <div className="text-sm font-medium text-ink mt-1">Space-Time (x, y, t) tables</div>
            <p className="text-xs text-muted mt-1 leading-relaxed">
              Vertex and swap-edge reservation checks prevent corridor collisions across priority tiers.
            </p>
          </div>
          <div className="py-5 sm:px-6">
            <div className="text-xs font-mono text-muted">Deadlock handling</div>
            <div className="text-sm font-medium text-ink mt-1">Cycle &amp; push-back recovery</div>
            <p className="text-xs text-muted mt-1 leading-relaxed">
              Wait-for graph cycle detection paired with bay pull-overs and BFS chain shifts in narrow aisles.
            </p>
          </div>
          <div className="py-5 sm:px-6">
            <div className="text-xs font-mono text-muted">Explainable telemetry</div>
            <div className="text-sm font-medium text-ink mt-1">Decision &amp; reservation debugger</div>
            <p className="text-xs text-muted mt-1 leading-relaxed">
              Inspect exact wait blockers, reserved future cells, expanded nodes, and delivery utilization live.
            </p>
          </div>
          <div className="py-5 sm:pl-6">
            <div className="text-xs font-mono text-muted">Energy modeling</div>
            <div className="text-sm font-medium text-ink mt-1">Battery &amp; station queues</div>
            <p className="text-xs text-muted mt-1 leading-relaxed">
              Simulates Wh draw from distance and payload weight with automatic charger routing and task handoff.
            </p>
          </div>
        </div>
      </section>

      {/* Core Product Modules */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 py-12 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold text-ink">Platform modules</h2>
            <p className="text-sm text-muted mt-1">
              Integrated simulation, layout validation, benchmarking, and order orchestration workflows.
            </p>
          </div>
          <Link href="/compare" className="text-xs font-medium text-accent hover:underline inline-flex items-center gap-1">
            <span>Compare planners in Algorithm Lab</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 border border-subtle rounded-md bg-surface divide-y md:divide-y-0 md:divide-x divide-subtle">
          <div className="divide-y divide-subtle">
            {CORE_MODULES.slice(0, 2).map((mod) => {
              const Icon = mod.icon;
              return (
                <Link
                  key={mod.href}
                  href={mod.href}
                  className="block p-5 hover:bg-surface-2 transition-colors duration-150 group"
                >
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2 text-sm font-medium text-ink">
                      <Icon className="w-4 h-4 text-accent" />
                      <span>{mod.title}</span>
                    </div>
                    <ArrowRight className="w-4 h-4 text-muted group-hover:text-ink transition-colors duration-150" />
                  </div>
                  <p className="text-xs text-muted leading-relaxed">{mod.description}</p>
                </Link>
              );
            })}
          </div>
          <div className="divide-y divide-subtle">
            {CORE_MODULES.slice(2, 4).map((mod) => {
              const Icon = mod.icon;
              return (
                <Link
                  key={mod.href}
                  href={mod.href}
                  className="block p-5 hover:bg-surface-2 transition-colors duration-150 group"
                >
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2 text-sm font-medium text-ink">
                      <Icon className="w-4 h-4 text-accent" />
                      <span>{mod.title}</span>
                    </div>
                    <ArrowRight className="w-4 h-4 text-muted group-hover:text-ink transition-colors duration-150" />
                  </div>
                  <p className="text-xs text-muted leading-relaxed">{mod.description}</p>
                </Link>
              );
            })}
          </div>
        </div>

        {/* How WareSwarm Works + Secondary Tools */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-2">
          <div className="lg:col-span-7 border border-subtle rounded-md bg-surface p-5">
            <h3 className="text-base font-medium text-ink mb-3">How the simulation tick executes</h3>
            <ol className="space-y-3 text-xs">
              <li className="flex gap-3">
                <span className="font-mono text-accent font-semibold shrink-0">01</span>
                <div>
                  <div className="font-medium text-ink">Battery check &amp; order dispatch</div>
                  <div className="text-muted mt-0.5">
                    Low-battery units yield pending orders to healthier peers and route to open charging docks while active allocators pair pending deliveries.
                  </div>
                </div>
              </li>
              <li className="flex gap-3">
                <span className="font-mono text-accent font-semibold shrink-0">02</span>
                <div>
                  <div className="font-medium text-ink">Space-Time trajectory planning</div>
                  <div className="text-muted mt-0.5">
                    Agents plan shortest paths using the selected heuristic while consulting booked (x, y, t) slots and priority right-of-way rules.
                  </div>
                </div>
              </li>
              <li className="flex gap-3">
                <span className="font-mono text-accent font-semibold shrink-0">03</span>
                <div>
                  <div className="font-medium text-ink">Conflict resolution, execution &amp; telemetry</div>
                  <div className="text-muted mt-0.5">
                    Deadlock dependency cycles trigger corridor push-backs before multi-pass collision-free steps update wait heatmaps and per-robot metrics.
                  </div>
                </div>
              </li>
            </ol>
          </div>

          <div className="lg:col-span-5 border border-subtle rounded-md bg-surface divide-y divide-subtle">
            {SECONDARY_MODULES.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="p-4 flex items-center justify-between gap-3 hover:bg-surface-2 transition-colors duration-150"
                >
                  <div className="flex items-start gap-2.5">
                    <Icon className="w-4 h-4 text-muted mt-0.5 shrink-0" />
                    <div>
                      <div className="text-sm font-medium text-ink">{item.title}</div>
                      <div className="text-xs text-muted mt-0.5">{item.detail}</div>
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-muted shrink-0" />
                </Link>
              );
            })}
          </div>
        </div>
      </section>

      {/* Minimal Footer */}
      <footer className="border-t border-subtle bg-surface py-6 px-4 sm:px-6 text-xs text-muted">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-accent" />
            <span className="font-medium text-ink">WareSwarm</span>
            <span>Warehouse robotics simulation &amp; MAPF research workbench</span>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <Link href="/simulator" className="hover:text-ink transition-colors duration-150">Simulator</Link>
            <Link href="/builder" className="hover:text-ink transition-colors duration-150">Designer</Link>
            <Link href="/compare" className="hover:text-ink transition-colors duration-150">Algorithm Lab</Link>
            <Link href="/operations" className="hover:text-ink transition-colors duration-150">Operations</Link>
            <Link href="/docs" className="hover:text-ink transition-colors duration-150">Documentation</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
