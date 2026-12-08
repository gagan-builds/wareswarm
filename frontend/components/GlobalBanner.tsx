'use client';

import React from 'react';
import { Zap } from 'lucide-react';

/**
 * Global status banner informing users that all features are free and unlocked.
 */
export default function GlobalBanner() {
  return (
    <div className="bg-surface-2/80 border-b border-subtle text-xs py-1.5 px-4 flex items-center justify-between flex-wrap gap-2">
      <div className="flex items-center gap-2">
        <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-success/15 text-success border border-success/30">
          OPEN ACCESS
        </span>
        <span className="text-muted">
          All path planners, swarm coordination algorithms, and benchmarks are unlocked.
        </span>
      </div>
      <div className="flex items-center gap-1.5 text-success font-medium text-[11px] ml-auto">
        <Zap className="w-3 h-3" />
        <span>All features active</span>
      </div>
    </div>
  );
}
