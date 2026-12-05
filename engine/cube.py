"""
In-memory "cube": dense per-day arrays built from the local Parquet cache.

For day d, option type opt (0 CE, 1 PE), strike index k (strike = kmin[d] + 50*k), minute m (0 = 09:15):
    i = day_off[d] + (opt * n_k[d] + k) * N_MIN + m
    O[i], H[i], L[i], C[i]  integer paise of that candle (valid only when HAS[i] == 1)
    CF[i]                   close forward-filled within the day (-1 before the first candle)
SPOT[d, m]                  NIFTY index close of minute m, forward-filled (NaN before the first)
"""
import time
from dataclasses import dataclass
from datetime import date

import numba as nb
import numpy as np
import polars as pl

from . import config

STRIKE_STEP = 50


@dataclass
class Cube:
    days: np.ndarray          # datetime64[D], one per day
    expiry: np.ndarray        # datetime64[D], expiry used that day
    kmin: np.ndarray          # int32, lowest strike of the day
    n_k: np.ndarray           # int32, strikes on the day's grid
    day_off: np.ndarray       # int64, start of the day's block
    O: np.ndarray
    H: np.ndarray
    L: np.ndarray
    C: np.ndarray
    CF: np.ndarray
    HAS: np.ndarray
    SPOT: np.ndarray
    VIX: np.ndarray           # India VIX close per minute, forward-filled
    load_secs: float = 0.0

    def day_index(self, d) -> int:
        i = int(np.searchsorted(self.days, np.datetime64(d, "D")))
        return i if i < len(self.days) and self.days[i] == np.datetime64(d, "D") else -1


@nb.njit(cache=True)
def _ffill(C, HAS, CF, n_series, n_min):
    for s in range(n_series):
        base = s * n_min
        last = -1
        for m in range(n_min):
            if HAS[base + m]:
                last = C[base + m]
            CF[base + m] = last


@nb.njit(cache=True)
def _scatter(d, opt, strike, m, o, h, lo, c, kmin, n_k, day_off, step, n_min, O, H, L, C, HAS):
    for r in range(d.shape[0]):
        di = d[r]
        mi = m[r]
        rel = strike[r] - kmin[di]
        if mi < 0 or mi >= n_min or rel % step != 0:
            continue
        i = day_off[di] + (opt[r] * n_k[di] + rel // step) * n_min + mi
        O[i] = o[r]; H[i] = h[r]; L[i] = lo[r]; C[i] = c[r]; HAS[i] = 1


@nb.njit(cache=True)
def _spot_grid(d, m, v, n_days, n_min):
    g = np.full((n_days, n_min), np.nan)
    for r in range(d.shape[0]):
        if 0 <= m[r] < n_min:
            g[d[r], m[r]] = v[r]
    for i in range(n_days):
        for j in range(1, n_min):
            if np.isnan(g[i, j]):
                g[i, j] = g[i, j - 1]
    return g


def _files(folder, start, end):
    out = []
    for p in sorted(folder.glob("*.parquet")):
        y, m = map(int, p.stem.split("-"))
        if (y, m) >= (start.year, start.month) and (y, m) <= (end.year, end.month):
            out.append(p)
    return out


def load(start: date, end: date, expiry_rank: int = 1, min_spot_minutes: int = 370) -> Cube:
    t0 = time.time()
    of, sf = _files(config.OPTIONS_DIR, start, end), _files(config.SPOT_DIR, start, end)
    if not of or not sf:
        raise FileNotFoundError(f"No cached data for {start}..{end} in {config.DATA_DIR}. Run: python -m engine.sync")

    minute_expr = (pl.col("datetime").dt.hour().cast(pl.Int32) * 60 + pl.col("datetime").dt.minute().cast(pl.Int32)
                   - config.SESSION_START_MIN).alias("m")
    spot = (pl.scan_parquet(sf)
            .filter(pl.col("trade_date").is_between(start, end))
            .select("trade_date", minute_expr, "spot", pl.col("vix").cast(pl.Float64).fill_null(float("nan")))
            .collect())
    # regular trading days: Mon-Fri with a full index session
    good = (spot.group_by("trade_date").len()
            .filter((pl.col("len") >= min_spot_minutes) & (pl.col("trade_date").dt.weekday() <= 5))
            ["trade_date"])

    # files are sorted by (trade_date, expiry_rank, opt, strike, datetime)
    opt = (pl.scan_parquet(of)
           .filter(pl.col("trade_date").is_between(start, end) & (pl.col("expiry_rank") == expiry_rank)
                   & pl.col("trade_date").is_in(good.implode()))
           .select("trade_date", "expiry_date", "opt", "strike", minute_expr, "o", "h", "l", "c")
           .with_columns(d=pl.col("trade_date").rle_id())
           .collect())
    if opt.height == 0:
        raise ValueError("No option candles in the requested range.")

    per_day = (opt.group_by("d", maintain_order=True)
               .agg(pl.col("trade_date").first(), pl.col("strike").min().alias("kmin"),
                    pl.col("strike").max().alias("kmax"), pl.col("expiry_date").first().alias("expiry")))
    days = per_day["trade_date"].to_numpy().astype("datetime64[D]")
    kmin = per_day["kmin"].to_numpy().astype(np.int32)
    n_k = ((per_day["kmax"].to_numpy() - kmin) // STRIKE_STEP + 1).astype(np.int32)
    block = 2 * n_k.astype(np.int64) * config.N_MIN
    day_off = np.zeros(len(days), np.int64)
    day_off[1:] = np.cumsum(block)[:-1]
    total = int(block.sum())

    O = np.zeros(total, np.int32); H = np.zeros(total, np.int32)
    L = np.zeros(total, np.int32); C = np.zeros(total, np.int32)
    HAS = np.zeros(total, np.uint8)
    _scatter(opt["d"].to_numpy(), opt["opt"].to_numpy(), opt["strike"].to_numpy(), opt["m"].to_numpy(),
             opt["o"].to_numpy(), opt["h"].to_numpy(), opt["l"].to_numpy(), opt["c"].to_numpy(),
             kmin, n_k, day_off, STRIKE_STEP, config.N_MIN, O, H, L, C, HAS)
    CF = np.empty(total, np.int32)
    _ffill(C, HAS, CF, total // config.N_MIN, config.N_MIN)

    # spot grid, forward-filled
    sp = spot.join(per_day.select("trade_date", "d"), on="trade_date", how="inner")
    SPOT = _spot_grid(sp["d"].to_numpy().astype(np.int64), sp["m"].to_numpy().astype(np.int64),
                      sp["spot"].to_numpy().astype(np.float64), len(days), config.N_MIN)
    VIX = _spot_grid(sp["d"].to_numpy().astype(np.int64), sp["m"].to_numpy().astype(np.int64),
                     sp["vix"].to_numpy().astype(np.float64), len(days), config.N_MIN)

    return Cube(days=days, expiry=per_day["expiry"].to_numpy().astype("datetime64[D]"), kmin=kmin, n_k=n_k,
                day_off=day_off, O=O, H=H, L=L, C=C, CF=CF, HAS=HAS, SPOT=SPOT, VIX=VIX, load_secs=time.time() - t0)
