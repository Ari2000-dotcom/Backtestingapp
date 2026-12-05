"""Rule tests (no data needed) + golden AlgoTest tests (need the local cache and an AlgoTest export).

    python -m pytest tests -q
Set BT_ALGOTEST_CSV to the AlgoTest Trades.csv of NIFTY_SL_100_TG_50_ATM to run the golden tests.
"""
import os
from datetime import date
from pathlib import Path

import pytest

from engine import kernels

ROOT = Path(__file__).resolve().parent.parent


# ---- template rules ---------------------------------------------------------------------------
def test_level_rounding_half_even():
    # target 50%: 37.15 -> 18.575 -> 18.60 ; 33.05 -> 16.525 -> 16.50 ; 15.85 -> 7.925 -> 7.90
    assert kernels.level_paise(3715, 5000, -1, 5) == 1860
    assert kernels.level_paise(3305, 5000, -1, 5) == 1650
    assert kernels.level_paise(1585, 5000, -1, 5) == 790
    # 42.55 -> 21.275 -> 21.30 (AlgoTest exits at 21.30)
    assert kernels.level_paise(4255, 5000, -1, 5) == 2130
    # SL 100%: exact doubling
    assert kernels.level_paise(10880, 10000, 1, 5) == 21760


def test_atm_rounding():
    assert kernels.atm_strike(18124.9, 50) == 18100
    assert kernels.atm_strike(18125.0, 50) == 18100     # tie -> even multiple
    assert kernels.atm_strike(18175.0, 50) == 18200
    assert kernels.atm_strike(18125.1, 50) == 18150



def _exit(o, h, l, sl_slip=100, tgt_slip=100):
    """One sold CE at 7.50 (SL 15.00, target 3.75), one candle after entry. Returns (exit paise, reason)."""
    import numpy as np
    n_min = 4
    O = np.zeros(2 * n_min, np.int64); H = O.copy(); L = O.copy(); CF = O.copy(); HAS = O.copy()
    CF[0] = 750; HAS[0] = 1
    O[1], H[1], L[1], CF[1], HAS[1] = o, h, l, o, 1
    CF[2:n_min] = o
    SPOT = np.full((1, n_min), 18000.0)
    out = np.zeros((4, kernels.N_FIELDS), np.int64); n = np.zeros(1, np.int64)
    kernels.run_leg(0, 0, 0, 18000, 1, 0, H, L, O, CF, HAS, SPOT, 0, 3, n_min, 10000, 5000,
                    sl_slip, tgt_slip, 0, 0, 10**6, 5, 50, out, n)
    return int(out[0, kernels.F_EXIT_PX]), int(out[0, kernels.F_REASON])


def test_slippage_only_when_candle_goes_past_level():
    assert _exit(1200, 2000, 1100) == (1600, kernels.R_SL)    # high 20 past SL 15 -> 16
    assert _exit(1200, 1540, 1100) == (1540, kernels.R_SL)    # 16 would be above the high 15.40 -> 15.40
    assert _exit(1200, 1500, 1100) == (1500, kernels.R_SL)    # high touches 15 exactly -> 15, no slippage
    assert _exit(1700, 2000, 1600) == (1700, kernels.R_SL)    # gap open 17 -> 17, no slippage
    assert _exit(300, 400, 200) == (300, kernels.R_TGT)       # gap open 3.00 below target 3.75 -> 3.00
    assert _exit(500, 600, 300) == (475, kernels.R_TGT)       # low 3.00 past target 3.75 -> 4.75
    assert _exit(500, 600, 375) == (375, kernels.R_TGT)       # low touches 3.75 exactly -> 3.75
    assert _exit(500, 400, 300, 0, 0)[0] == 375               # no slippage set -> level itself


# ---- golden tests against AlgoTest ---------------------------------------------------------
ALGOTEST = os.environ.get("BT_ALGOTEST_CSV")
needs_data = pytest.mark.skipif(not ALGOTEST or not Path(ALGOTEST).exists(), reason="set BT_ALGOTEST_CSV")


def _run(start, end):
    from engine import runner, strategy
    s = strategy.load(ROOT / "strategies" / "NIFTY_SL_100_TG_50_ATM.yaml")
    s.period.start, s.period.end = start, end
    for e in [s.exit] + [g.exit for g in s.legs if g.exit]:   # AlgoTest exports have no slippage
        e.sl_slippage = e.tgt_slippage = 0
    return runner.run(s)[0]


@needs_data
def test_golden_january_2023_identical():
    from engine import compare
    c = compare.compare(_run(date(2023, 1, 2), date(2023, 1, 31)), ALGOTEST)
    assert c["common_days"] == 21
    assert c["identical_days"] == 21
    assert c["legs_matched"] == c["legs_algotest"] == 118


@needs_data
def test_golden_full_run_close_to_algotest():
    from engine import compare
    c = compare.compare(_run(date(2023, 1, 2), date(2026, 12, 1)), ALGOTEST)
    assert c["identical_pct"] >= 80
    assert abs(c["pnl_ours"] - c["pnl_algotest"]) <= 0.01 * abs(c["pnl_algotest"])
