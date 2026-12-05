"""
NIFTY_SL_100_TG_50_ATM
======================
Short ATM straddle on NIFTY (nearest weekly expiry), 1-minute candles.
Rules follow D:\\strategymd\\Strategy - SL and Target Logic.md (global template):

  1. Entry      09:30 -> sell ATM CE + ATM PE at the close of the 09:29 candle (09:29:59).
  2. Exit       per leg: SL 100% (candle high >= 2 x entry), target 50% (candle low <= 0.5 x entry).
                SL/target levels are rounded to the 0.05 tick (half to even) BEFORE checking candles.
                gap candle -> fill at the open; SL and target in one candle -> SL.
                exit label = touch candle + 1 minute. Square-off 15:30 at the close of 15:29.
  3. Re-entry   RE-ASAP: at the close of the touch candle, sell the NEW ATM of the same type.
                max 5 re-entries after SL and 5 after target, per leg, per day.
                a touch in the 15:28 candle still re-enters at 15:29 (then squared off at 15:30).

Checked against the AlgoTest run (Trades.csv, 2023-01-02 -> 2026-11-03, 943 common days):
identical trades on 82% of days, total P/L within 0.6%. Remaining differences are price-feed differences
(AlgoTest's candle touched a level that the database candle did not), mostly on expiry days.

Data: \\\\ARPAN\\Prog\\nifty_options.duckdb (read-only), tables bt_candles + market_1min. Prices in rupees.

Usage:
  python NIFTY_SL_100_TG_50_ATM.py                       # full default range
  python NIFTY_SL_100_TG_50_ATM.py --start 2023-01-02 --end 2023-03-31
  python NIFTY_SL_100_TG_50_ATM.py --out trades.csv      # also write the trade log
  python NIFTY_SL_100_TG_50_ATM.py --compare Trades.csv  # compare with an AlgoTest trade log
"""
import argparse
import csv
import sys
from collections import defaultdict
from datetime import date, datetime, time, timedelta
from decimal import ROUND_HALF_EVEN, Decimal

import duckdb

# ----------------------------------------------------------------------------------------------
# Parameters (the strategy)
# ----------------------------------------------------------------------------------------------
DB_PATH = r"\\ARPAN\Prog\nifty_options.duckdb"

START = "2023-01-02"
END = "2026-12-01"

ENTRY_TIME = time(9, 30)     # wall-clock; price = close of the 09:29 candle
EXIT_TIME = time(15, 30)     # wall-clock; price = close of the 15:29 candle

LEGS = ("CE", "PE")          # sell ATM CE + ATM PE
STRIKE_STEP = 50             # NIFTY strike gap

SL_PCT = 100                 # SL  = entry x (1 + 100%)
TGT_PCT = 50                 # TGT = entry x (1 - 50%)
SL_SLIPPAGE = 0.0            # Rs added to an SL exit
TGT_SLIPPAGE = 0.0           # Rs added to a target exit

REENTRY_ON_SL = 5            # max re-entries per leg after an SL
REENTRY_ON_TGT = 5           # max re-entries per leg after a target

QTY = 1300                   # units per leg (same as the AlgoTest run)

TICK = 0.05

# ----------------------------------------------------------------------------------------------


def r2(x):
    """Round to the 0.05 tick, half to even (as AlgoTest does: 18.575 -> 18.60, 16.525 -> 16.50)."""
    ticks = (Decimal(str(round(x, 6))) / Decimal(str(TICK))).quantize(Decimal(1), rounding=ROUND_HALF_EVEN)
    return float(ticks * Decimal(str(TICK)))


def label(stamp):
    """AlgoTest label of a candle close: stamp + 1 minute."""
    return stamp + timedelta(minutes=1)


class Day:
    """All candles of one trading day for the nearest expiry, plus spot."""

    def __init__(self, con, d):
        self.date = d
        self.expiry = con.execute(
            "select min(expiry_date) from bt_candles where trade_date = ?", [d]).fetchone()[0]
        self.bars = defaultdict(dict)          # (type, strike) -> {stamp: (o, h, l, c)}
        self.stamps = defaultdict(list)        # (type, strike) -> sorted stamps
        if self.expiry is None:
            return
        rows = con.execute(
            "select datetime, opt_type, strike, open, high, low, close from bt_candles "
            "where trade_date = ? and expiry_date = ? order by datetime", [d, self.expiry]).fetchall()
        for dt, ot, k, o, h, l, c in rows:
            key = (ot, float(k))
            self.bars[key][dt] = (o, h, l, c)
            self.stamps[key].append(dt)
        self.spot = dict(con.execute(
            "select datetime, spot from market_1min where trade_date = ? and spot is not null",
            [d]).fetchall())

    def atm(self, stamp):
        """ATM strike from the spot at the close of candle `stamp`."""
        s = self.spot.get(stamp)
        if s is None:
            prev = [t for t in self.spot if t <= stamp]
            if not prev:
                return None
            s = self.spot[max(prev)]
        return float(round(s / STRIKE_STEP) * STRIKE_STEP)

    def close_at(self, key, stamp):
        """Close of the contract's latest candle at or before `stamp` (forward-fill)."""
        b = self.bars.get(key)
        if not b:
            return None
        if stamp in b:
            return b[stamp][3]
        prev = [t for t in self.stamps[key] if t <= stamp]
        return b[max(prev)][3] if prev else None


def run_leg(day, opt, first_stamp, last_scan, sq_stamp, trades):
    """Simulate one leg type (CE or PE) for the whole day, with re-entries."""
    n_sl = n_tgt = 0
    stamp = first_stamp                    # candle whose close is the entry price
    while True:
        k = day.atm(stamp)
        if k is None:
            return
        key = (opt, k)
        entry = day.close_at(key, stamp)
        if entry is None or entry <= 0:
            trades.append(dict(date=day.date, type=opt, strike=k, entry_t=label(stamp), entry=None,
                               exit_t=None, exit=None, reason="NO_PRICE"))
            return
        # levels are rounded to the tick BEFORE checking candles (AlgoTest: 42.55 x 0.5 = 21.275 -> 21.30)
        sl = r2(entry * (1 + SL_PCT / 100))
        tg = r2(entry * (1 - TGT_PCT / 100))
        hit = None
        b = day.bars[key]
        for t in day.stamps[key]:
            if t <= stamp or t > last_scan:
                continue
            o, h, l, c = b[t]
            if h >= sl - 1e-9:                     # SL first if both in one candle
                px = o if o >= sl else sl
                hit = ("SL", t, r2(min(px + SL_SLIPPAGE, h)))
                break
            if l <= tg + 1e-9:
                px = o if o <= tg else tg
                hit = ("TGT", t, r2(max(px + TGT_SLIPPAGE, l)))
                break
        if hit is None:                            # square-off
            xp = day.close_at(key, sq_stamp)
            trades.append(dict(date=day.date, type=opt, strike=k, entry_t=label(stamp), entry=entry,
                               exit_t=label(sq_stamp), exit=xp, reason="SQUARE_OFF"))
            return
        reason, t, xp = hit
        trades.append(dict(date=day.date, type=opt, strike=k, entry_t=label(stamp), entry=entry,
                           exit_t=label(t), exit=xp, reason=reason))
        if reason == "SL":
            n_sl += 1
            if n_sl > REENTRY_ON_SL:
                return
        else:
            n_tgt += 1
            if n_tgt > REENTRY_ON_TGT:
                return
        # a touch in the last scanned candle (15:28) still re-enters at 15:29 and is squared off at 15:30
        stamp = t                                 # re-enter at the close of the touch candle


def trading_days(con, start, end):
    rows = con.execute(
        "select trade_date, count(*) from market_1min where trade_date between ? and ? "
        "group by 1 order by 1", [start, end]).fetchall()
    return [d for d, n in rows if d.weekday() < 5 and n >= 370]


def backtest(start, end, quiet=False):
    con = duckdb.connect(DB_PATH, read_only=True)
    days = trading_days(con, start, end)
    trades = []
    for i, d in enumerate(days):
        day = Day(con, d)
        if day.expiry is None:
            continue
        base = datetime.combine(d, time(0))
        first_stamp = base + timedelta(hours=ENTRY_TIME.hour, minutes=ENTRY_TIME.minute - 1)
        sq_stamp = base + timedelta(hours=EXIT_TIME.hour, minutes=EXIT_TIME.minute - 1)
        last_scan = sq_stamp - timedelta(minutes=1)
        for opt in LEGS:
            run_leg(day, opt, first_stamp, last_scan, sq_stamp, trades)
        if not quiet and (i + 1) % 50 == 0:
            print(f"  {i + 1}/{len(days)} days ...", file=sys.stderr)
    for t in trades:
        t["pnl"] = None if t["entry"] is None or t["exit"] is None else round((t["entry"] - t["exit"]) * QTY, 2)
    return days, trades


def summary(days, trades):
    daily = defaultdict(float)
    for t in trades:
        if t["pnl"] is not None:
            daily[t["date"]] += t["pnl"]
    pl = [daily[d] for d in sorted(daily)]
    eq = pk = dd = 0.0
    for p in pl:
        eq += p
        pk = max(pk, eq)
        dd = min(dd, eq - pk)
    reasons = defaultdict(int)
    for t in trades:
        reasons[t["reason"]] += 1
    yearly = defaultdict(float)
    for d, p in daily.items():
        yearly[d.year] += p
    print("\n=== NIFTY_SL_100_TG_50_ATM ===")
    print(f"Days           : {len(pl)}  ({min(daily)} -> {max(daily)})" if pl else "Days: 0")
    print(f"Legs traded    : {len(trades)}   {dict(reasons)}")
    print(f"Total P/L (Rs) : {sum(pl):,.2f}   qty {QTY}/leg, no costs")
    print(f"Win / loss days: {sum(p > 0 for p in pl)} / {sum(p < 0 for p in pl)}")
    print(f"Best / worst   : {max(pl):,.2f} / {min(pl):,.2f}")
    print(f"Max drawdown   : {dd:,.2f}")
    for y in sorted(yearly):
        print(f"  {y}: {yearly[y]:,.2f}")
    return daily


def write_csv(path, trades):
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["Entry Date", "Entry Time", "Exit Date", "Exit Time", "Type", "Strike", "B/S", "Qty",
                    "Entry Price", "Exit Price", "Reason", "P/L"])
        for t in trades:
            w.writerow([t["date"], t["entry_t"].strftime("%H:%M") if t["entry_t"] else "",
                        t["exit_t"].date() if t["exit_t"] else "", t["exit_t"].strftime("%H:%M") if t["exit_t"] else "",
                        t["type"], int(t["strike"]), "Sell", QTY, t["entry"], t["exit"], t["reason"], t["pnl"]])
    print(f"Trade log written: {path}")


def compare(path, trades, daily):
    """Compare with an AlgoTest trade log (same CSV layout as AlgoTest's export)."""
    rows = list(csv.DictReader(open(path, encoding="utf-8-sig")))
    a_day, a_legs = {}, defaultdict(list)
    for r in rows:
        d = date.fromisoformat(r["Entry Date"])
        if "." not in r["Index"]:
            a_day[d] = float(r["P/L"])
        elif r["Type"] in LEGS:
            a_legs[d].append(r)
    my_legs = defaultdict(list)
    for t in trades:
        my_legs[t["date"]].append(t)

    common = sorted(set(a_day) & set(daily))
    same_n = same_seq = 0
    pos = 0
    exact_legs = tot_legs = 0
    diffs = []
    for d in common:
        A = sorted(a_legs[d], key=lambda r: (r["Type"], datetime.strptime(r["Entry Time"].strip(), "%I:%M:%S %p")))
        B = sorted(my_legs[d], key=lambda t: (t["type"], t["entry_t"]))
        same_n += len(A) == len(B)
        seq_ok = len(A) == len(B)
        for ra, tb in zip(A, B):
            tot_legs += 1
            et = datetime.strptime(ra["Entry Time"].strip(), "%I:%M:%S %p").time()
            xt = datetime.strptime(ra["Exit Time"].strip(), "%I:%M:%S %p").time()
            ok = (ra["Type"] == tb["type"] and float(ra["Strike"]) == tb["strike"]
                  and et == tb["entry_t"].time() and tb["exit_t"] is not None and xt == tb["exit_t"].time())
            seq_ok &= ok
            exact_legs += ok
        same_seq += seq_ok
        diffs.append((abs(daily[d] - a_day[d]), d, daily[d], a_day[d]))
    tot_a = sum(a_day[d] for d in common)
    tot_b = sum(daily[d] for d in common)
    print("\n=== Compare with AlgoTest ===")
    print(f"Common days                 : {len(common)}  (AlgoTest only: {len(set(a_day) - set(daily))}, "
          f"ours only: {len(set(daily) - set(a_day))})")
    print(f"Same number of legs         : {same_n} days ({same_n / max(len(common), 1):.0%})")
    print(f"Identical trade sequence    : {same_seq} days ({same_seq / max(len(common), 1):.0%})  "
          f"(type, strike, entry time, exit time)")
    print(f"Legs matching (in order)    : {exact_legs} / {tot_legs}")
    print(f"Total P/L  ours / AlgoTest  : {tot_b:,.2f} / {tot_a:,.2f}  (diff {tot_b - tot_a:,.2f})")
    diffs.sort(reverse=True)
    within = sum(x[0] <= 0.01 * QTY * 10 for x in diffs)
    print(f"Days within Rs {QTY * 0.1:,.0f} (0.1 pt x qty): {within} ({within / max(len(diffs), 1):.0%})")
    print("Largest daily differences (date, ours, AlgoTest):")
    for x in diffs[:10]:
        print(f"  {x[1]}  {x[2]:>12,.2f}  {x[3]:>12,.2f}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--start", default=START)
    ap.add_argument("--end", default=END)
    ap.add_argument("--out", help="write the trade log CSV here")
    ap.add_argument("--compare", help="AlgoTest trade log CSV to compare with")
    a = ap.parse_args()
    days, trades = backtest(a.start, a.end)
    daily = summary(days, trades)
    if a.out:
        write_csv(a.out, trades)
    if a.compare:
        compare(a.compare, trades, daily)


if __name__ == "__main__":
    main()
