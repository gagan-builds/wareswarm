"""build_notebooks.py - Generates the 6 reproducible Jupyter notebooks in ml/notebooks/."""

from __future__ import annotations

import nbformat
from nbformat.v4 import new_code_cell, new_markdown_cell, new_notebook

from .paths import NOTEBOOKS_DIR, ensure_directories

KERNEL_SPEC = {
    "kernelspec": {
        "display_name": "WareSwarm ML (.venv)",
        "language": "python",
        "name": "wareswarm-ml",
    },
    "language_info": {
        "name": "python",
        "version": "3.14",
    },
}

BOOTSTRAP_CELL = (
    "import sys, json\n"
    "from pathlib import Path\n"
    "ROOT = Path.cwd().resolve().parent.parent\n"
    "if str(ROOT) not in sys.path:\n"
    "    sys.path.insert(0, str(ROOT))\n"
    "if str(ROOT / 'backend') not in sys.path:\n"
    "    sys.path.insert(0, str(ROOT / 'backend'))\n"
    "print('Workspace root:', ROOT)"
)


def _save_nb(filename: str, cells: list) -> None:
    nb = new_notebook(cells=cells, metadata=KERNEL_SPEC)
    nbformat.write(nb, NOTEBOOKS_DIR / filename)


def build_all_notebooks() -> list[str]:
    ensure_directories()

    # 1. 01_dataset_generation.ipynb
    _save_nb("01_dataset_generation.ipynb", [
        new_markdown_cell(
            "# 01 — Synthetic Warehouse Interaction Dataset Generation\n"
            "Generates reproducible pairwise robot interaction records directly from the WareSwarm simulation engine.\n"
            "- **Causal features at tick `t` only** (zero future data leakage).\n"
            "- **Independent ground-truth labels** evaluated over future proposed paths `[t+1, t+5]` prior to conflict avoidance.\n"
            "- Supports Binary (`0=No Conflict, 1=Conflict`) and Multiclass (`0=None, 1=Cell, 2=Head-On, 3=Crossing, 4=Swap`)."
        ),
        new_code_cell(BOOTSTRAP_CELL),
        new_code_cell(
            "import pandas as pd\n"
            "from ml.src.dataset_generator import generate_synthetic_dataset\n"
            "from ml.src.external_loader import discover_external_benchmarks\n"
            "from ml.src.paths import SYNTHETIC_DIR\n\n"
            "csv_path = SYNTHETIC_DIR / 'wareswarm_interactions.csv'\n"
            "if csv_path.exists():\n"
            "    df = pd.read_csv(csv_path)\n"
            "    summary = json.loads((SYNTHETIC_DIR / 'dataset_summary.json').read_text())\n"
            "else:\n"
            "    df, summary = generate_synthetic_dataset(target_samples=22000)\n\n"
            "print('Total samples:', len(df))\n"
            "print('Independent runs:', df['run_id'].nunique())\n"
            "print('Binary distribution:', summary['binary_distribution'])\n"
            "print('Multiclass distribution:', summary['multiclass_distribution'])\n"
            "df.head()"
        ),
        new_code_cell(
            "ext = discover_external_benchmarks()\n"
            "print('External Moving AI Benchmarks Available:', ext['available'])\n"
            "print(ext['instructions'])"
        ),
    ])

    # 2. 02_data_preprocessing.ipynb
    _save_nb("02_data_preprocessing.ipynb", [
        new_markdown_cell(
            "# 02 — Data Quality Audit, Leakage-Free Splitting & Preprocessing\n"
            "Performs missing-value audit, duplicate detection, IQR outlier reporting, and **group-aware 70% / 15% / 15% splitting by `run_id`**."
        ),
        new_code_cell(BOOTSTRAP_CELL),
        new_code_cell(
            "from ml.src.preprocessing import run_preprocessing\n"
            "report = run_preprocessing()\n"
            "print(json.dumps(report, indent=2))"
        ),
        new_code_cell(
            "import pandas as pd\n"
            "from ml.src.paths import PROCESSED_DIR\n"
            "tr = pd.read_csv(PROCESSED_DIR / 'train.csv')\n"
            "va = pd.read_csv(PROCESSED_DIR / 'val.csv')\n"
            "te = pd.read_csv(PROCESSED_DIR / 'test.csv')\n"
            "assert set(tr['run_id']).isdisjoint(va['run_id'])\n"
            "assert set(tr['run_id']).isdisjoint(te['run_id'])\n"
            "assert set(va['run_id']).isdisjoint(te['run_id'])\n"
            "print(f'Verified zero run overlap -> Train={len(tr)}, Val={len(va)}, Test={len(te)}')"
        ),
    ])

    # 3. 03_exploratory_analysis.ipynb
    _save_nb("03_exploratory_analysis.ipynb", [
        new_markdown_cell(
            "# 03 — Exploratory Data Analysis & Feature Correlations\n"
            "Inspects descriptive statistics, binary/multiclass imbalance, and training correlation structure."
        ),
        new_code_cell(BOOTSTRAP_CELL),
        new_code_cell(
            "import pandas as pd\n"
            "import seaborn as sns\n"
            "import matplotlib.pyplot as plt\n"
            "from ml.src.paths import PROCESSED_DIR\n\n"
            "train_df = pd.read_csv(PROCESSED_DIR / 'train.csv')\n"
            "corr_payload = json.loads((PROCESSED_DIR / 'correlation_matrix.json').read_text())\n"
            "print(train_df[['euclidean_distance', 'manhattan_distance', 'relative_direction_cosine', 'congestion_level']].describe())\n\n"
            "fig, ax = plt.subplots(figsize=(8, 6))\n"
            "sns.heatmap(corr_payload['matrix'], xticklabels=corr_payload['columns'], yticklabels=corr_payload['columns'], cmap='coolwarm', center=0, annot=True, fmt='.2f', ax=ax)\n"
            "ax.set_title('Feature Correlation Heatmap (Train Set)')\n"
            "plt.tight_layout()\n"
            "plt.show()"
        ),
    ])

    # 4. 04_model_training.ipynb
    _save_nb("04_model_training.ipynb", [
        new_markdown_cell(
            "# 04 — Pipeline Training & GroupKFold Hyperparameter Tuning\n"
            "Trains scikit-learn pipelines (fit strictly inside folds) for:\n"
            "1. Logistic Regression (`class_weight='balanced'`)\n"
            "2. K-Nearest Neighbors (KNN)\n"
            "3. Random Forest Classifier (`class_weight='balanced_subsample'`)"
        ),
        new_code_cell(BOOTSTRAP_CELL),
        new_code_cell(
            "from ml.src.train_models import train_all_models\n"
            "from ml.src.paths import MODELS_DIR\n\n"
            "meta_path = MODELS_DIR / 'training_metadata.json'\n"
            "if meta_path.exists():\n"
            "    meta = json.loads(meta_path.read_text())\n"
            "else:\n"
            "    meta = train_all_models()\n"
            "print('Best model selected on validation:', meta['best_model'])\n"
            "print(json.dumps(meta['models'], indent=2))"
        ),
    ])

    # 5. 05_model_evaluation.ipynb
    _save_nb("05_model_evaluation.ipynb", [
        new_markdown_cell(
            "# 05 — Genuine Held-Out Model Evaluation & Classification Reports\n"
            "Computes genuine Accuracy, Precision, Recall, F1, Specificity, TP/TN/FP/FN, ROC-AUC, PR-AUC, latency, learning curves, and Multiclass per-class metrics."
        ),
        new_code_cell(BOOTSTRAP_CELL),
        new_code_cell(
            "import pandas as pd\n"
            "from ml.src.evaluate_models import evaluate_all_models\n"
            "from ml.src.paths import RESULTS_DIR\n\n"
            "eval_path = RESULTS_DIR / 'evaluation_summary.json'\n"
            "res = json.loads(eval_path.read_text()) if eval_path.exists() else evaluate_all_models()\n\n"
            "summary_rows = []\n"
            "for name, s in res['models'].items():\n"
            "    summary_rows.append({\n"
            "        'model': name,\n"
            "        'accuracy': s['accuracy'],\n"
            "        'precision': s['precision'],\n"
            "        'recall': s['recall'],\n"
            "        'f1_score': s['f1_score'],\n"
            "        'specificity': s['specificity'],\n"
            "        'roc_auc': s['roc_auc'],\n"
            "        'pr_auc': s['pr_auc'],\n"
            "        'multi_macro_f1': s['multiclass']['macro_f1'],\n"
            "    })\n"
            "pd.DataFrame(summary_rows)"
        ),
    ])

    # 6. 06_model_comparison.ipynb
    _save_nb("06_model_comparison.ipynb", [
        new_markdown_cell(
            "# 06 — Ablation Study & Research Graphs (No ML vs LogReg vs KNN vs Random Forest)\n"
            "Executes identical seeded warehouse scenarios comparing baseline WareSwarm coordination against ML-assisted early conflict warnings, then exports 20 300-DPI IEEE figures."
        ),
        new_code_cell(BOOTSTRAP_CELL),
        new_code_cell(
            "import pandas as pd\n"
            "from ml.src.simulator_experiments import run_ablation_suite\n"
            "from ml.src.plot_research_graphs import generate_all_20_graphs\n"
            "from ml.src.paths import RESULTS_DIR\n\n"
            "ab_path = RESULTS_DIR / 'ablation_experiments.json'\n"
            "ab = json.loads(ab_path.read_text()) if ab_path.exists() else run_ablation_suite()\n"
            "print(json.dumps(ab['summary_by_mode'], indent=2))\n"
            "pd.DataFrame(ab['rows']).head(12)"
        ),
        new_code_cell(
            "figs = generate_all_20_graphs()\n"
            "print(f'Verified {len(figs)} publication graph files in ml/results/')"
        ),
    ])

    # 7. 07_external_dataset_evaluation.ipynb
    _save_nb("07_external_dataset_evaluation.ipynb", [
        new_markdown_cell(
            "# 07 — External Benchmark Generalization: Moving AI Lab MAPF Warehouses\n"
            "Independently evaluates pre-trained internal models (Logistic Regression, KNN, Random Forest) on authentic external warehouse layouts from [Moving AI Lab MAPF Benchmarks](https://movingai.com/benchmarks/mapf/index.html):\n"
            "- `warehouse-10-20-10-2-1` (161×63)\n"
            "- `warehouse-10-20-10-2-2` (161×63)\n"
            "- `warehouse-20-40-10-2-1` (321×123)\n"
            "- `warehouse-20-40-10-2-2` (321×123)\n\n"
            "Scenarios covered: `even` and `random` across fleet sizes **5, 10, 20, 30, and 50 robots**."
        ),
        new_code_cell(BOOTSTRAP_CELL),
        new_code_cell(
            "from ml.src.external_loader import discover_external_benchmarks, WAREHOUSE_BENCHMARK_NAMES\n"
            "from ml.src.external_evaluator import validate_all_movingai_files, run_external_benchmark_evaluation\n"
            "from ml.src.paths import RESULTS_DIR\n\n"
            "disc = discover_external_benchmarks()\n"
            "print('Directory:', disc['directory'])\n"
            "print('Maps:', disc['map_files'], '| Even scens:', disc['even_scen_count'], '| Random scens:', disc['random_scen_count'])\n"
            "val = validate_all_movingai_files()\n"
            "print('All 4 maps & scenarios validated:', val['all_valid'])"
        ),
        new_code_cell(
            "import pandas as pd\n"
            "ext_path = RESULTS_DIR / 'external_evaluation_summary.json'\n"
            "ext = json.loads(ext_path.read_text(encoding='utf-8')) if ext_path.exists() else run_external_benchmark_evaluation()\n\n"
            "print('External interaction samples:', ext['external_samples'], 'Conflict rate:', ext['external_conflict_rate_pct'], '%')\n"
            "rows = []\n"
            "for m, stats in ext['external_models'].items():\n"
            "    ref = ext.get('internal_models_reference', {}).get(m, {})\n"
            "    rows.append({\n"
            "        'model': m,\n"
            "        'internal_acc': ref.get('accuracy'),\n"
            "        'external_acc': stats['accuracy'],\n"
            "        'internal_f1': ref.get('f1_score'),\n"
            "        'external_f1': stats['f1_score'],\n"
            "        'internal_roc_auc': ref.get('roc_auc'),\n"
            "        'external_roc_auc': stats['roc_auc'],\n"
            "    })\n"
            "pd.DataFrame(rows)"
        ),
        new_code_cell(
            "print('=== Fleet Scalability Summary (5 to 50 Robots) ===')\n"
            "pd.DataFrame(ext['simulation_by_fleet'])"
        ),
    ])

    return [
        "01_dataset_generation.ipynb",
        "02_data_preprocessing.ipynb",
        "03_exploratory_analysis.ipynb",
        "04_model_training.ipynb",
        "05_model_evaluation.ipynb",
        "06_model_comparison.ipynb",
        "07_external_dataset_evaluation.ipynb",
    ]


if __name__ == "__main__":
    nbs = build_all_notebooks()
    print("Created notebooks:", nbs)
