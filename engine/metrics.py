"""Summary statistics from a trade log."""
import polars as pl


def daily(trades: pl.DataFrame) -> pl.DataFrame:
    d = (trades.filter(pl.col("pnl").is_not_null())
         .group_by("date").agg(pnl=pl.col("pnl").sum(), legs=pl.len()).sort("date"))
    return d.with_columns(equity=pl.col("pnl").cum_sum()).with_columns(
        drawdown=pl.col("equity") - pl.col("equity").cum_max().clip(lower_bound=0))


def summary(trades: pl.DataFrame) -> dict:
    d = daily(trades)
    if d.height == 0:
        return {"days": 0}
    pnl = d["pnl"]
    wins, losses = pnl.filter(pnl > 0), pnl.filter(pnl < 0)
    reasons = dict(trades.group_by("reason").len().iter_rows())
    # longest losing streak (days)
    streak = best = 0
    for p in pnl:
        streak = streak + 1 if p < 0 else 0
        best = max(best, streak)
    dd_end = d["drawdown"].arg_min()
    peak_idx = d["equity"][: dd_end + 1].arg_max() if dd_end is not None else None
    return {
        "days": d.height,
        "start": str(d["date"][0]), "end": str(d["date"][-1]),
        "legs": trades.height,
        "exits": reasons,
        "total_pnl": round(pnl.sum(), 2),
        "total_points": round(trades["points"].drop_nans().sum(), 2),
        "win_days": wins.len(), "loss_days": losses.len(),
        "win_rate": round(100 * wins.len() / d.height, 1),
        "avg_win": round(wins.mean(), 2) if wins.len() else 0.0,
        "avg_loss": round(losses.mean(), 2) if losses.len() else 0.0,
        "expectancy": round(pnl.mean(), 2),
        "best_day": round(pnl.max(), 2), "worst_day": round(pnl.min(), 2),
        "max_drawdown": round(d["drawdown"].min(), 2),
        "max_dd_from": str(d["date"][peak_idx]) if peak_idx is not None else None,
        "max_dd_to": str(d["date"][dd_end]) if dd_end is not None else None,
        "max_losing_streak": best,
        "return_to_dd": round(pnl.sum() / abs(d["drawdown"].min()), 2) if d["drawdown"].min() < 0 else None,
    }


def by_period(trades: pl.DataFrame, every: str = "1mo") -> pl.DataFrame:
    """P/L per month ('1mo') or year ('1y')."""
    d = daily(trades)
    return (d.sort("date").group_by_dynamic("date", every=every)
            .agg(pnl=pl.col("pnl").sum(), days=pl.len(), win_days=(pl.col("pnl") > 0).sum()))


def print_summary(name: str, s: dict, timing: dict | None = None):
    print(f"\n=== {name} ===")
    if not s.get("days"):
        print("no trades")
        return
    print(f"Period          : {s['start']} -> {s['end']}  ({s['days']} days)")
    print(f"Legs            : {s['legs']}   exits {s['exits']}")
    print(f"Total P/L (Rs)  : {s['total_pnl']:,.2f}   ({s['total_points']:,.2f} points), no costs")
    print(f"Win / loss days : {s['win_days']} / {s['loss_days']}   win rate {s['win_rate']}%")
    print(f"Avg win / loss  : {s['avg_win']:,.2f} / {s['avg_loss']:,.2f}   expectancy/day {s['expectancy']:,.2f}")
    print(f"Best / worst day: {s['best_day']:,.2f} / {s['worst_day']:,.2f}")
    print(f"Max drawdown    : {s['max_drawdown']:,.2f}  ({s['max_dd_from']} -> {s['max_dd_to']})")
    print(f"Losing streak   : {s['max_losing_streak']} days   return/DD {s['return_to_dd']}")
    if timing:
        print(f"Time            : data load {timing['load_secs']}s, backtest {timing['run_secs']}s")
