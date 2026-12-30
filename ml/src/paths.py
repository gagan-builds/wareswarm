from __future__ import annotations

import sys
from pathlib import Path

ML_DIR = Path(__file__).resolve().parent.parent
WARESWARM_DIR = ML_DIR.parent
BACKEND_DIR = WARESWARM_DIR / "backend"
DATASETS_DIR = ML_DIR / "datasets"
SYNTHETIC_DIR = DATASETS_DIR / "synthetic"
EXTERNAL_DIR = DATASETS_DIR / "external"
MOVINGAI_DIR = EXTERNAL_DIR / "movingai"
MOROOP_DIR = EXTERNAL_DIR / "moroop"
PROCESSED_DIR = DATASETS_DIR / "processed"
NOTEBOOKS_DIR = ML_DIR / "notebooks"
MODELS_DIR = ML_DIR / "models"
RESULTS_DIR = ML_DIR / "results"
CM_DIR = RESULTS_DIR / "confusion_matrices"
ROC_DIR = RESULTS_DIR / "roc_curves"
PERF_DIR = RESULTS_DIR / "performance_graphs"
REPORTS_DIR = RESULTS_DIR / "classification_reports"


def ensure_backend_on_path() -> None:
    """Ensure backend/ is importable so ML scripts reuse genuine WareSwarm planners & simulator."""
    b_str = str(BACKEND_DIR)
    if b_str not in sys.path:
        sys.path.insert(0, b_str)
    m_str = str(ML_DIR)
    if m_str not in sys.path:
        sys.path.insert(0, m_str)


def ensure_directories() -> None:
    for d in (
        SYNTHETIC_DIR,
        EXTERNAL_DIR,
        MOVINGAI_DIR,
        MOROOP_DIR,
        PROCESSED_DIR,
        NOTEBOOKS_DIR,
        MODELS_DIR,
        CM_DIR,
        ROC_DIR,
        PERF_DIR,
        REPORTS_DIR,
    ):
        d.mkdir(parents=True, exist_ok=True)
