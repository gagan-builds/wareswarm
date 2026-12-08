# ⬡ WareSwarm – AI-Powered Multi-Agent Warehouse Robotics Simulation & Optimization Platform

> **Autonomous Warehouse Robot Fleet Simulation, MAPF Research Lab & Operations Platform**  
> 2D/3D Simulation · Space-Time A\* `(x, y, t)` · Conflict-Based Search (CBS) · D\* Lite · WHCA\* · Battery & Charging · Order/Inventory Sync · Fleet & Layout Optimizers · Stress Lab · Analytics & Cost Modeling

---

## Core Capabilities

- **2D & 3D Fleet Simulator (`/simulator`)**: 60 FPS LERP 2D Canvas + synchronized Three.js 3D warehouse view, zoom/pan/fullscreen, individual Robot Inspector, real-time Congestion Heatmaps, and simulation Replay timeline with jump-to-alert & JSON recording export.
- **Battery & Charging Management**: Per-robot Wh consumption (drive + payload weight + idle drain), configurable capacity/threshold/charge speed, automatic low-battery charger routing & queueing, and task reassignment during charging.
- **Warehouse Operations (`/operations`)**: Order lifecycle CRUD, bulk creation, CSV import/export, SKU inventory reservation/auto-deduction, and 8 AI task allocation strategies (`nearest`, `fcfs`, `round_robin`, `hungarian`, `priority`, `battery_aware`, `congestion_aware`, `cost_optimized`).
- **Algorithm Research Lab (`/compare`)**: Side-by-side single-agent benchmarks (A\*, Dijkstra, BFS, Weighted A\*, D\* Lite), multi-agent MAPF solvers (CBS, Prioritized STA\*, Cooperative A\*, WHCA\*), and multi-seed NAIVE vs SWARM experiments.
- **Fleet & Layout Optimizers (`/optimizer`)**: Empirical fleet-size sweeping across objectives plus evolutionary Genetic Algorithm layout optimization with BFS reachability validation.
- **Stress Testing Lab (`/stress-lab`)**: Live fault injection (robot breakdowns, aisle blockades, charger failures, order surges, comms interruptions) with resilience telemetry.
- **Analytics, Reports & AI Assistant (`/dashboard`, `/reports`, `/assistant`)**: Time-series performance charts, Operational Cost Estimator, PDF/CSV/Excel/JSON research reports, and context-aware telemetry AI assistant.

---

## Tech Stack

- **Backend:** Python 3.11 / 3.14, FastAPI, SQLAlchemy ORM, Alembic migrations, Pydantic v2, SciPy, Pytest.
- **Frontend:** Next.js 14 (App Router), TypeScript, Tailwind CSS, HTML5 Canvas, Three.js, Recharts.
- **Database:** SQLite (default `wareswarm.db`) or PostgreSQL via `DATABASE_URL`.

---

## Quickstart: How to Run

### 1. Backend Setup
```powershell
cd wareswarm/backend
pip install -r requirements.txt
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```
*Backend API will run at `http://localhost:8000`. OpenAPI documentation available at `http://localhost:8000/docs`.*

### 2. Frontend Setup
```powershell
cd wareswarm/frontend
npm install
npm run dev
```
*Frontend will run at `http://localhost:3000`.*

### 3. Seed Demo Data (1-Click Setup)
In a new terminal window, navigate to the `wareswarm` folder first:
```powershell
cd "c:\Users\user\Downloads\Ware AI\wareswarm"
python scripts/seed_demo.py
```
*Populates all four organization workspaces, test users, historical runs, custom maps, API keys, and invoices.*

---

## Preloaded Demo Accounts

After running `python scripts/seed_demo.py`, you can log into any of these preloaded personas:

| Role | Username | Password | Access / Tier |
|---|---|---|---|
| **Platform Administrator** | `admin` | `AdminPassword123!` | Global Admin Console (`/admin`), MRR analytics, plan overrides |
| **Platform Admin (Owner)** | `putin` | `putin123` | Platform Admin (`/admin`), Enterprise Tier |
| **Pro Engineer** | `pro_engineer` | `ProPassword123!` | Active 14-day Pro trial (20 robots, Space-Time A\*, heatmaps) |
| **Team Lead** | `team_lead` | `TeamPassword123!` | 10 team seats, member invites, annual billing |
| **Fleet Operator** | `fleet_operator` | `TeamPassword123!` | Collaborative member (can run simulations) |
| **Enterprise Director** | `vp_automation` | `TitanPassword123!` | Custom unlimited capacity fleet |

### Promo Coupons (Test Mode)
- `LAUNCH50`: 50% discount on subscription checkout.
- `SWARM20`: 20% recurring discount for 3 months.

---

## Testing & Verification

Run the full automated test suite (all 384 tests passing):
```powershell
python -m pytest backend/tests -v
```

Run specific test modules:
```powershell
# SaaS Billing API & Limits
python -m pytest backend/tests/test_billing_api_and_limits.py -v

# Team Seats & Invitations
python -m pytest backend/tests/test_team_routes.py -v

# API v1 & Platform Admin Operations
python -m pytest backend/tests/test_api_v1_and_admin.py -v
```

Verify the Next.js production build:
```powershell
cd frontend
npm run build
```

---

## Public REST API v1

Authenticate with Bearer API Key (`Authorization: Bearer ws_live_...`):

### 1. Run Headless Simulation (Requires 'write' scope)
```bash
curl -X POST http://localhost:8000/api/v1/simulations/run \
  -H "Authorization: Bearer ws_live_team_full_demo_18a2bc4499ff" \
  -H "Content-Type: application/json" \
  -d '{"map_preset": "warehouse", "num_robots": 5, "max_ticks": 100}'
```

### 2. Compare Path Planners (Requires 'read' scope)
```bash
curl -X POST http://localhost:8000/api/v1/planners/compare \
  -H "Authorization: Bearer ws_live_team_full_demo_18a2bc4499ff" \
  -H "Content-Type: application/json" \
  -d '{"map_preset": "warehouse", "start": [1, 1], "goal": [15, 20]}'
```

---

## 5-Minute Demo Script (Viva / Presentation)

1. **Landing Page (`/`):** Point out the clean architecture, live benchmark indicators, and the multi-tier plans teaser section.
2. **Pricing Matrix (`/pricing`):** Toggle between **Monthly** and **Annual** billing to show dynamic price adjustments and the **Save 17%** badge. Review the full capability comparison table and FAQ accordion.
3. **Billing Dashboard (`/settings/billing`):** Log in as `pro_engineer` (`ProPassword123!`). Demonstrate:
   - Visible **"Test mode, no real charges"** banner.
   - 14-day Pro trial countdown timer.
   - Real-time monthly usage progress bars that change to amber at 80% and red at 100%.
   - Test coupon redemption (`LAUNCH50`).
   - One-click QA simulation box (*Simulate Payment Failure*, *Simulate Renewal*).
4. **Interactive Simulator (`/simulator`):**
   - Start simulation to see 60 FPS multi-robot navigation.
   - Show how the robot slider is capped at the plan limit (5 on Free, 20 on Pro).
   - Attempting to unlock premium planners or exceed quotas triggers the **Upgrade Prompt Modal**.
5. **Team Collaboration (`/settings/team`):** Log in as `team_lead` (`TeamPassword123!`). Show seat usage (3 of 10 seats used), member role switches, and dev-mode console invitation generation.
6. **API Automation (`/settings/api`):** Create a new hashed API key and demonstrate the copy-once secret reveal and cURL integration.
7. **Platform Admin Dashboard (`/admin`):** Log in as `admin` (`AdminPassword123!`). View live MRR, active trials, churn, plan distribution, and execute a complimentary plan override on any workspace with an audit trail entry.
