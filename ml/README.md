# WareSwarm Machine Learning & Jupyter Research Module

Integrates leak-free pairwise robot conflict prediction (`0 = No Conflict`, `1 = Conflict` and 5-class interaction types) into the **WareSwarm** multi-agent warehouse simulation engine without replacing classical deterministic planners (`A*`, `Dijkstra`, `Space-Time A*`, `CBS`).

---

## 1. Installation & Environment Setup

A dedicated CPU-compatible virtual environment is configured at `wareswarm/.venv`:

```powershell
cd wareswarm
python -m venv --system-site-packages .venv
.\.venv\Scripts\python.exe -m pip install -r ml/requirements.txt
.\.venv\Scripts\python.exe -m ipykernel install --user --name wareswarm-ml --display-name "WareSwarm ML (.venv)"
```

Pinned core libraries in `ml/requirements.txt`: `ipykernel`, `numpy`, `pandas`, `matplotlib`, `seaborn`, `scikit-learn`, `joblib`, `scipy`, `fastapi`, `uvicorn`, `nbformat`, `nbclient`.

---

## 2. Running Jupyter Notebooks in VS Code

1. Open `wareswarm/` in VS Code (`.vscode/settings.json` automatically configures `${workspaceFolder}/.venv/Scripts/python.exe`).
2. Open any notebook inside `ml/notebooks/` in numerical sequence:
   - `01_dataset_generation.ipynb`
   - `02_data_preprocessing.ipynb`
   - `03_exploratory_analysis.ipynb`
   - `04_model_training.ipynb`
   - `05_model_evaluation.ipynb`
   - `06_model_comparison.ipynb`
3. Select the **`WareSwarm ML (.venv)`** kernel in the top-right kernel picker and execute cells top to bottom.

---

## 3. Dataset Methodology & Feature Descriptions

All synthetic data (`ml/datasets/synthetic/wareswarm_interactions.csv`) is generated directly from live deterministic runs across varied warehouse maps (`warehouse`, `congested`, `open_floor`, `random`), fleet sizes (`8–22`), planners (`astar`, `dijkstra`, `space_time_astar`), allocation strategies, speeds, and random seeds.

### Causal Input Features (Strictly Recorded at Tick `t`)

| Feature | Description |
|---|---|
| `robot_a_row`, `robot_a_col`, `robot_b_row`, `robot_b_col` | Current grid coordinates |
| `relative_dr`, `relative_dc` | Signed spatial offset $(r_B - r_A, c_B - c_A)$ |
| `euclidean_distance`, `manhattan_distance` | $L_2$ and $L_1$ distances between robots |
| `dir_a_row`, `dir_a_col`, `dir_b_row`, `dir_b_col` | Current unit heading vector at tick $t$ |
| `relative_direction_cosine` | Alignment cosine ($-1$ head-on, $0$ crossing, $+1$ parallel) |
| `velocity_a`, `velocity_b` | Active movement flag (`1.0` moving, `0.0` stationary/waiting) |
| `local_obstacle_density_a`, `local_obstacle_density_b` | Obstacle/shelf occupancy fraction in $3\times 3$ window |
| `nearby_robots_a`, `nearby_robots_b` | Neighbor robots within Manhattan radius $\le 3$ |
| `wait_ticks_a`, `wait_ticks_b` | Accumulated consecutive wait ticks at tick $t$ |
| `fleet_size`, `congestion_level` | Total fleet count and fraction of fleet blocked/waiting |
| `map_preset_code`, `planner_code`, `tick` | Topology encoding, planner encoding, and simulation step |

### Independent Ground-Truth Labelling Rules (`[t+1 .. t+5]`)

Proposed uncoordinated future positions $P_A[0..5], P_B[0..5]$ are checked before conflict resolution:
- **0 — No Conflict**: No shared vertex or swapped edge over the next 5 ticks.
- **1 — Cell Conflict**: Merging/static occupancy onto identical cell at tick $t+k$.
- **2 — Head-On Conflict**: Opposing heading vectors ($\vec{v}_A \cdot \vec{v}_B < 0$) entering the same cell.
- **3 — Crossing Conflict**: Orthogonal heading vectors ($\vec{v}_A \cdot \vec{v}_B = 0$) intersecting at the same cell.
- **4 — Swap Conflict**: Opposing edge transition $P_A[k]=P_B[k-1] \land P_B[k]=P_A[k-1]$.

**Leakage Prevention**: Splitting (`70% Train / 15% Validation / 15% Test`) uses `GroupShuffleSplit` strictly grouped by `run_id`. `StandardScaler` is fit inside cross-validated pipelines on training folds only.

---

## 4. Mathematical Evaluation Formulas

- $\text{Accuracy} = \frac{TP + TN}{TP + TN + FP + FN}$
- $\text{Precision} = \frac{TP}{TP + FP}$, $\quad \text{Recall} = \frac{TP}{TP + FN}$, $\quad \text{Specificity} = \frac{TN}{TN + FP}$
- $F_1 = \frac{2 \cdot \text{Precision} \cdot \text{Recall}}{\text{Precision} + \text{Recall}}$
- **ROC-AUC** & **PR-AUC**: Computed directly from continuous `predict_proba[:, 1]` predictions across thresholds.

---

## 5. Official Moving AI Lab Benchmark Integration

Source: **Moving AI Lab Multi-Agent Pathfinding Benchmarks** (`https://movingai.com/benchmarks/mapf/index.html`, Nathan R. Sturtevant & Roni Stern et al.).

Original maps and `even` + `random` scenario archives are stored unmodified inside `ml/datasets/external/movingai/`:
- `warehouse-10-20-10-2-1.map` ($161 \times 63$) + 25 `-even-*.scen` + 25 `-random-*.scen`
- `warehouse-10-20-10-2-2.map` ($161 \times 63$) + 25 `-even-*.scen` + 25 `-random-*.scen`
- `warehouse-20-40-10-2-1.map` ($321 \times 123$) + 25 `-even-*.scen` + 25 `-random-*.scen`
- `warehouse-20-40-10-2-2.map` ($321 \times 123$) + 25 `-even-*.scen` + 25 `-random-*.scen`

**Validation & Execution (`ml/src/external_loader.py` & `ml/src/external_evaluator.py`)**:
- Strictly validates map headers vs grid row lengths, obstacle cells, bounds, and start/goal traversability (`Grid` limit raised to `400 x 200` and `50` robots).
- Executes scenarios automatically across fleet sizes **5, 10, 20, 30, and 50 robots** (`setup_movingai_simulation`), extracts causal interaction features (`movingai_external_observations.csv`), and evaluates the pre-trained internal Logistic Regression, KNN, and Random Forest models independently without retraining in **`07_external_dataset_evaluation.ipynb`**.
- Supports manual `.map`/`.scen` import via UI or `POST /api/ml/external/import` when offline.

---

## 6. Architecture & FastAPI Endpoints

- **Standalone Service**: `uvicorn ml.api:app --port 8001`
- **Unified Backend Mount**: All endpoints are mounted under `/api/ml/*` inside `backend/app/main.py` (`routes_ml.py`).
- Endpoints:
  - `GET /health` (`/api/ml/health`)
  - `POST /predict` (`/api/ml/predict`)
  - `GET /model-metrics` (`/api/ml/model-metrics`)
  - `GET /model-comparison` (`/api/ml/model-comparison`)
  - `GET /confusion-matrix` (`/api/ml/confusion-matrix`)
  - `GET /roc-data` (`/api/ml/roc-data`)
  - `GET /api/ml/live-predictions`

ML assist mode runs strictly as an **advisory early conflict warning layer** triggering proactive replanning when risk probability $\ge 0.72$, while deterministic reservation tables, edge-swap guards, and deadlock cycle recovery remain active at all times.

---

## 7. Automated Testing & Export Artifacts

Run automated tests from `wareswarm/`:
```powershell
.\.venv\Scripts\python.exe -m pytest ml/tests/test_ml_pipeline.py backend/tests/ -v
```
High-resolution **300 DPI PNG** and **vector PDF** research graphs are saved in `ml/results/` (`confusion_matrices/`, `roc_curves/`, `performance_graphs/`) alongside `evaluation_summary.json` and `ablation_experiments.json`.
