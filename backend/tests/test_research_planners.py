"""
test_research_planners.py - Unit & API Tests for BFS, Weighted A*, CBS, and Compare Lab Endpoints.
"""

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.grid import Grid, CellType
from app.planning.astar import astar
from app.planning.bfs import bfs
from app.planning.weighted_astar import weighted_astar
from app.planning.cbs import solve_cbs, solve_prioritized_planning
from app.db.session import Base
from app.api.routes_compare import (
    PlannerCompareRequest,
    BatchCompareRequest,
    MAPFCompareRequest,
    compare_planners_endpoint,
    compare_batch_seeds,
    compare_mapf_solvers,
)


def test_bfs_finds_shortest_hop_path(small_grid):
    small_grid.set_cell(1, 2, CellType.OBSTACLE)
    small_grid.set_cell(2, 2, CellType.OBSTACLE)
    res = bfs(small_grid, (0, 0), (4, 4), connectivity=4)
    assert res.success is True
    assert res.planner == "bfs"
    assert len(res.path) == 8
    assert res.path[-1] == (4, 4)


def test_bfs_unreachable_goal():
    g = Grid(5, 5)
    for r in range(5):
        g.set_cell(r, 2, CellType.OBSTACLE)
    res = bfs(g, (0, 0), (0, 4))
    assert res.success is False
    assert res.path == []


def test_weighted_astar_reduces_or_matches_nodes(open_grid):
    a_res = astar(open_grid, (1, 1), (18, 28), heuristic="manhattan", connectivity=4)
    w_res = weighted_astar(open_grid, (1, 1), (18, 28), heuristic="manhattan", connectivity=4, weight=2.0)
    assert a_res.success and w_res.success
    assert w_res.planner == "weighted_astar"
    assert w_res.expanded_nodes <= a_res.expanded_nodes


def test_cbs_resolves_head_on_corridor_conflict():
    # Narrow 3x5 grid with side alcove at (0, 2) so agents can pass without colliding
    g = Grid(3, 5)
    for c in range(5):
        g.set_cell(0, c, CellType.OBSTACLE)
        g.set_cell(2, c, CellType.OBSTACLE)
    g.set_cell(0, 2, CellType.FREE)  # Passing alcove

    starts = [(1, 0), (1, 4)]
    goals = [(1, 4), (1, 0)]
    res = solve_cbs(g, starts, goals, connectivity=4, max_time=30)
    assert res.success is True
    assert res.conflicts_resolved >= 1

    # Verify zero vertex or edge conflicts in final CBS solution
    p0, p1 = res.paths[0], res.paths[1]
    horizon = max(len(p0), len(p1))
    for t in range(1, horizon + 1):
        c0 = p0[t - 1] if t - 1 < len(p0) else p0[-1]
        c1 = p1[t - 1] if t - 1 < len(p1) else p1[-1]
        prev0 = starts[0] if t == 1 else (p0[t - 2] if t - 2 < len(p0) else p0[-1])
        prev1 = starts[1] if t == 1 else (p1[t - 2] if t - 2 < len(p1) else p1[-1])
        assert c0 != c1
        assert not (c0 == prev1 and c1 == prev0)


def test_prioritized_planning_succeeds(small_grid):
    res = solve_prioritized_planning(small_grid, [(0, 0), (4, 0)], [(4, 4), (0, 4)])
    assert res.success is True
    assert len(res.paths) == 2


def _run_coro(coro):
    try:
        coro.send(None)
    except StopIteration as exc:
        return exc.value
    finally:
        coro.close()


def test_compare_api_endpoints():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    db = TestingSessionLocal()

    try:
        # 1. Single-agent 4-planner + D* Lite compare
        d1 = _run_coro(compare_planners_endpoint(
            PlannerCompareRequest(
                start_row=1,
                start_col=1,
                goal_row=10,
                goal_col=15,
                heuristic="manhattan",
                connectivity=4,
                weighted_astar_weight=1.5,
                map_preset="warehouse",
            ),
            db=db,
        ))
        for key in ("astar", "dijkstra", "bfs", "weighted_astar", "dstar_lite"):
            assert key in d1
            assert d1[key]["success"] is True

        # 2. Multi-seed batch compare
        d2 = _run_coro(compare_batch_seeds(
            BatchCompareRequest(
                map_preset="congested",
                num_robots=5,
                num_seeds=2,
                base_seed=10,
                max_ticks=25,
            ),
            db=db,
        ))
        assert len(d2["per_seed"]) == 2
        assert "naive" in d2["summary"] and "swarm" in d2["summary"]

        # 3. MAPF CBS vs Prioritized STA* vs Cooperative A* vs WHCA*
        d3 = _run_coro(compare_mapf_solvers(
            MAPFCompareRequest(
                map_preset="warehouse",
                num_agents=4,
                connectivity=4,
                seed=42,
            ),
            db=db,
        ))
        for key in ("cbs", "prioritized_sta", "cooperative_astar", "whca_star"):
            assert key in d3
    finally:
        db.close()
