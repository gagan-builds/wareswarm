"""export_frontend_snapshot.py - Export offline-trained ML metrics, summaries, and IEEE graphs to frontend/public/."""

from __future__ import annotations

import json
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .paths import CM_DIR, PERF_DIR, ROC_DIR, WARESWARM_DIR


def export_frontend_snapshot(frontend_public_dir: Path | None = None) -> dict[str, Any]:
    """
    Copy genuine evaluation results and high-resolution figures into `frontend/public/`
    so `/ml-lab` and `/datasets` preserve offline-trained ML research metrics even
    when the backend server is offline or hosted on static CDN (e.g., Netlify/Vercel).
    """
    from .ml_service import get_full_research_payload

    public_dir = frontend_public_dir or (WARESWARM_DIR / "frontend" / "public")
    if not public_dir.parent.exists():
        return {"exported": False, "reason": "frontend directory not present"}

    public_dir.mkdir(parents=True, exist_ok=True)
    graphs_root = public_dir / "ml_graphs"

    copied_files = 0
    for cat_name, src_dir in (
        ("confusion_matrices", CM_DIR),
        ("roc_curves", ROC_DIR),
        ("performance_graphs", PERF_DIR),
    ):
        if not src_dir.exists():
            continue
        dst_dir = graphs_root / cat_name
        dst_dir.mkdir(parents=True, exist_ok=True)
        for ext in ("*.png", "*.pdf"):
            for src_file in src_dir.glob(ext):
                shutil.copy2(src_file, dst_dir / src_file.name)
                copied_files += 1

    payload = get_full_research_payload()
    payload["snapshot_mode"] = True
    payload["snapshot_exported_at"] = datetime.now(timezone.utc).isoformat()

    snap_path = public_dir / "ml_research_snapshot.json"
    snap_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    return {
        "exported": True,
        "snapshot_path": str(snap_path),
        "graphs_copied": copied_files,
        "figures": len(payload.get("graphs") or []),
    }


if __name__ == "__main__":
    res = export_frontend_snapshot()
    print(json.dumps(res, indent=2))
