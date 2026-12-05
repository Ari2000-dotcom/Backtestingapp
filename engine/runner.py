"""Run a strategy on the cube and return the trade log as a Polars DataFrame."""
import time as _time
from datetime import date

import numpy as np
import polars as pl

from . import config, cube as cube_mod, kernels
from .strategy import Strategy

_CUBES = {}

REASONS = {kernels.R_SL: "SL", kernels.R_TGT: "TGT", kernels.R_SQ: "SQUARE_OFF", kernels.R_NOPRICE: "NO_PRICE"}


ALL = (date(2000, 1, 1), date(2100, 1, 1))


def get_cube(start=None, end=None):
    """Load the whole local cache once and keep it in memory; any date range is then sliced from it.
    Pass start/end only to load a smaller range (e.g. a one-off command-line run)."""
    key = (start, end) if start else ALL
    if key not in _CUBES:
        _CUBES.clear()
        _CUBES[key] = cube_mod.load(*key)
    return _CUBES[key]


def _minute(t):
    return t.hour * 60 + t.minute - config.SESSION_START_MIN


def run(s: Strategy, cube=None):
    t0 = _time.time()
    cb = cube or get_cube()
    legs = s.legs
    n_legs = len(legs)
    leg_opt = np.array([0 if g.type == "CE" else 1 for g in legs], np.int64)
    leg_off = np.array([g.strike_offset for g in legs], np.int64)
    ex = [s.leg_exit(g) for g in legs]
    re = [s.leg_reentry(g) for g in legs]
    # SL off -> a level no candle can reach; target off -> level 0 (a low is never <= 0)
    sl_pct100 = np.array([round(e.sl_pct * 100) if e.sl_pct else 10**9 for e in ex], np.int64)
    tgt_pct100 = np.array([round(e.tgt_pct * 100) if e.tgt_pct else 10000 for e in ex], np.int64)
    sl_slip = np.array([round(e.sl_slippage * 100) for e in ex], np.int64)
    tgt_slip = np.array([round(e.tgt_slippage * 100) for e in ex], np.int64)
    max_sl = np.array([r.on_sl for r in re], np.int64)
    max_tgt = np.array([r.on_tgt for r in re], np.int64)
    max_rows = int((max_sl + max_tgt).max()) + 1

    entry_min = _minute(s.entry_time) - 1          # candle T-1
    sq_min = _minute(s.exit_time) - 1              # candle before exit_time
    reentry_cut = _minute(s.no_reentry_after) if s.no_reentry_after else 10**6
    out = np.zeros((len(cb.days), n_legs, max_rows, kernels.N_FIELDS), np.int64)
    counts = np.zeros((len(cb.days), n_legs), np.int64)
    kernels.run_all(leg_opt, leg_off, cb.kmin.astype(np.int64), cb.n_k.astype(np.int64), cb.day_off,
                    cb.O, cb.H, cb.L, cb.CF, cb.HAS, cb.SPOT, entry_min, sq_min, config.N_MIN,
                    sl_pct100, tgt_pct100, sl_slip, tgt_slip, max_sl, max_tgt, reentry_cut,
                    config.TICK_PAISE, cube_mod.STRIKE_STEP, out, counts)
    t_kernel = _time.time() - t0

    # flatten to a table
    d_i, g_i, r_i = np.nonzero(np.arange(max_rows)[None, None, :] < counts[:, :, None])
    rows = out[d_i, g_i, r_i]
    in_range = (cb.days[d_i] >= np.datetime64(s.period.start)) & (cb.days[d_i] <= np.datetime64(s.period.end))
    d_i, g_i, rows = d_i[in_range], g_i[in_range], rows[in_range]
    base = cb.days[d_i].astype("datetime64[m]") + np.timedelta64(config.SESSION_START_MIN + 1, "m")
    qty = np.array([g.qty for g in legs])[g_i]
    entry_px = rows[:, kernels.F_ENTRY_PX] / 100
    exit_px = rows[:, kernels.F_EXIT_PX] / 100
    valid = rows[:, kernels.F_REASON] != kernels.R_NOPRICE
    df = pl.DataFrame({
        "date": cb.days[d_i],
        "leg": g_i.astype(np.int32),
        "type": np.where(leg_opt[g_i] == 0, "CE", "PE"),
        "strike": rows[:, kernels.F_STRIKE].astype(np.int32),
        "entry_time": (base + rows[:, kernels.F_ENTRY_MIN].astype("timedelta64[m]")).astype("datetime64[us]"),
        "entry": np.where(valid, entry_px, np.nan),
        "exit_time": np.where(valid, base + rows[:, kernels.F_EXIT_MIN].astype("timedelta64[m]"),
                              np.datetime64("NaT")).astype("datetime64[us]"),
        "exit": np.where(valid, exit_px, np.nan),
        "reason": np.vectorize(REASONS.get)(rows[:, kernels.F_REASON]),
        "qty": qty,
        "vix": np.round(cb.VIX[d_i, np.clip(rows[:, kernels.F_ENTRY_MIN], 0, config.N_MIN - 1)], 2),
        "dte": (cb.expiry[d_i] - cb.days[d_i]).astype(np.int32),
    }).with_columns(
        expiry=pl.Series(cb.expiry[d_i]),
        points=(pl.col("entry") - pl.col("exit")).round(2),
    ).with_columns(pnl=(pl.col("points") * pl.col("qty")).round(2)).sort(["date", "entry_time", "leg"])
    timing = dict(load_secs=round(cb.load_secs, 2), run_secs=round(_time.time() - t0, 3),
                  kernel_secs=round(t_kernel, 3))
    return df, timing
