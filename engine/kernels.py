"""
Rule kernels (Numba). One function per section of the global strategy template
(D:\\strategymd\\Strategy - SL and Target Logic.md). All prices are integer paise.

Time format   price = close of a candle; label = candle stamp + 1 minute.
1. Entry      strike from spot at the close of candle T-1; price = close of T-1; scan from candle T.
2. Exit       SL/target level rounded to the 0.05 tick (half to even) before checking;
              SL: high >= level, target: low <= level; gap -> fill at the open; both -> SL;
              slippage added only when the candle went past the level (high > SL, low < target),
              exit capped at the candle high; gap -> the open itself, no slippage;
              square-off at the close of the candle before exit_time.
3. Re-entry   at the close of the touch candle, new strike (e.g. new ATM), same type;
              separate SL and target counters per leg; a touch in the last scanned candle
              still re-enters and is squared off.
"""
import numba as nb
import numpy as np

# reason codes
R_NONE, R_SL, R_TGT, R_SQ, R_NOPRICE = 0, 1, 2, 3, 4
# output fields
F_STRIKE, F_ENTRY_MIN, F_ENTRY_PX, F_EXIT_MIN, F_EXIT_PX, F_REASON = range(6)
N_FIELDS = 6


@nb.njit(cache=True)
def round_half_even_div(num, den):
    """num / den rounded to the nearest integer, ties to even (integers, den > 0)."""
    q = num // den
    r = num - q * den
    if 2 * r > den or (2 * r == den and q % 2 == 1):
        q += 1
    return q


@nb.njit(cache=True)
def level_paise(entry, pct100, sign, tick):
    """entry x (1 + sign x pct/100) rounded to the tick, half to even. pct100 = pct x 100 (integer)."""
    num = entry * (10000 + sign * pct100)          # paise x 10000
    return round_half_even_div(num, 10000 * tick) * tick


@nb.njit(cache=True)
def atm_strike(spot, step):
    x = spot / step
    f = np.floor(x)
    r = x - f
    if r > 0.5 or (r == 0.5 and f % 2 == 1):
        f += 1
    return int(f) * step


@nb.njit(cache=True)
def run_leg(d, opt, strike_off, kmin, n_k, day_off, H, L, O, CF, HAS, SPOT,
            entry_min, sq_min, n_min, sl_pct100, tgt_pct100, sl_slip, tgt_slip,
            max_re_sl, max_re_tgt, reentry_cut, tick, step, out, n_out):
    """Simulate one leg (one option type) for one day, with re-entries. Writes rows into out."""
    last_scan = sq_min - 1
    stamp = entry_min
    n_sl = 0
    n_tgt = 0
    n = 0
    while True:
        s = SPOT[d, stamp]
        if np.isnan(s):
            break
        k = atm_strike(s, step) + strike_off * step
        ki = (k - kmin) // step
        if ki < 0 or ki >= n_k or (k - kmin) % step != 0:
            out[n, F_STRIKE] = k; out[n, F_ENTRY_MIN] = stamp; out[n, F_ENTRY_PX] = -1
            out[n, F_EXIT_MIN] = -1; out[n, F_EXIT_PX] = -1; out[n, F_REASON] = R_NOPRICE
            n += 1
            break
        base = day_off + (opt * n_k + ki) * n_min
        entry = CF[base + stamp]
        if entry <= 0:
            out[n, F_STRIKE] = k; out[n, F_ENTRY_MIN] = stamp; out[n, F_ENTRY_PX] = -1
            out[n, F_EXIT_MIN] = -1; out[n, F_EXIT_PX] = -1; out[n, F_REASON] = R_NOPRICE
            n += 1
            break
        sl = level_paise(entry, sl_pct100, 1, tick)
        tg = level_paise(entry, tgt_pct100, -1, tick)
        reason = R_NONE
        t_hit = -1
        px = 0
        for t in range(stamp + 1, last_scan + 1):
            i = base + t
            if HAS[i] == 0:
                continue
            o = O[i]; h = H[i]; lo = L[i]
            if h >= sl:                                     # SL first if both in one candle
                if o >= sl:                                 # gap: exit at the open, no slippage
                    p = o
                else:
                    p = sl
                    if h > sl:                              # slippage only when the high went past the SL
                        p += sl_slip
                px = p if p < h else h
                reason = R_SL
                t_hit = t
                break
            if lo <= tg:
                if o <= tg:                                 # gap: exit at the open, no slippage
                    p = o
                else:
                    p = tg
                    if lo < tg:                             # slippage only when the low went past the target
                        p += tgt_slip
                px = p if p < h else h                      # a buy-back can never fill above the high
                reason = R_TGT
                t_hit = t
                break
        out[n, F_STRIKE] = k
        out[n, F_ENTRY_MIN] = stamp
        out[n, F_ENTRY_PX] = entry
        if reason == R_NONE:
            out[n, F_EXIT_MIN] = sq_min
            out[n, F_EXIT_PX] = CF[base + sq_min]
            out[n, F_REASON] = R_SQ
            n += 1
            break
        out[n, F_EXIT_MIN] = t_hit
        out[n, F_EXIT_PX] = px
        out[n, F_REASON] = reason
        n += 1
        if reason == R_SL:
            n_sl += 1
            if n_sl > max_re_sl:
                break
        else:
            n_tgt += 1
            if n_tgt > max_re_tgt:
                break
        if t_hit >= reentry_cut:                            # "no re-entry after": label t_hit+1 would be too late
            break
        stamp = t_hit                                       # re-enter at the close of the touch candle
    n_out[0] = n


@nb.njit(parallel=True, cache=True)
def run_all(leg_opt, leg_off, kmin, n_k, day_off, O, H, L, CF, HAS, SPOT,
            entry_min, sq_min, n_min, sl_pct100, tgt_pct100, sl_slip, tgt_slip,
            max_re_sl, max_re_tgt, reentry_cut, tick, step, out, counts):
    """All days x all legs. out: [day, leg, row, field]; counts: [day, leg]."""
    n_days = kmin.shape[0]
    n_legs = leg_opt.shape[0]
    for d in nb.prange(n_days):
        n_out = np.zeros(1, np.int64)
        for g in range(n_legs):
            run_leg(d, leg_opt[g], leg_off[g], kmin[d], n_k[d], day_off[d], H, L, O, CF, HAS, SPOT,
                    entry_min, sq_min, n_min, sl_pct100[g], tgt_pct100[g], sl_slip[g], tgt_slip[g],
                    max_re_sl[g], max_re_tgt[g], reentry_cut, tick, step, out[d, g], n_out)
            counts[d, g] = n_out[0]
