"""
Run a strategy from the command line.

    python run.py strategies\\NIFTY_SL_100_TG_50_ATM.yaml
    python run.py strategies\\NIFTY_SL_100_TG_50_ATM.yaml --start 2024-01-01 --end 2024-12-31
    python run.py strategies\\NIFTY_SL_100_TG_50_ATM.yaml --compare C:\\path\\Trades.csv --out trades.csv --save
"""
import argparse
import time
from datetime import date

from engine import compare, metrics, runner, strategy


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("strategy", help="strategy YAML file")
    ap.add_argument("--start", type=date.fromisoformat)
    ap.add_argument("--end", type=date.fromisoformat)
    ap.add_argument("--out", help="write the trade log CSV here")
    ap.add_argument("--compare", help="AlgoTest Trades.csv to compare with")
    ap.add_argument("--save", action="store_true", help="save the run to results/results.duckdb")
    a = ap.parse_args()

    t0 = time.time()
    s = strategy.load(a.strategy)
    if a.start:
        s.period.start = a.start
    if a.end:
        s.period.end = a.end
    trades, timing = runner.run(s)
    summ = metrics.summary(trades)
    metrics.print_summary(s.name, summ, timing)
    print(f"Total wall time : {time.time() - t0:.1f}s")
    if a.out:
        trades.write_csv(a.out)
        print(f"Trade log       : {a.out}")
    if a.compare:
        compare.print_compare(compare.compare(trades, a.compare))
    if a.save:
        from engine import store
        print(f"Saved run id    : {store.save_run(s, trades, summ, timing)}")


if __name__ == "__main__":
    main()
