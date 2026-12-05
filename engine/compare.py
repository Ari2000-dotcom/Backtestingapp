"""Compare a trade log with an AlgoTest export (Trades.csv)."""
from datetime import datetime

import polars as pl


def read_algotest(path) -> pl.DataFrame:
    """AlgoTest leg rows -> date, type, strike, entry_time, exit_time, entry, exit, pnl."""
    raw = pl.read_csv(path, infer_schema_length=0, encoding="utf8-lossy")
    raw = raw.rename({c: c.strip().lstrip("﻿") for c in raw.columns})
    legs = raw.filter(pl.col("Index").str.contains(r"\.") & pl.col("Type").is_in(["CE", "PE"]))

    def ts(d, t):
        return pl.concat_str([pl.col(d), pl.col(t).str.strip_chars()], separator=" ").str.strptime(
            pl.Datetime("us"), "%Y-%m-%d %I:%M:%S %p")

    return legs.select(
        date=pl.col("Entry Date").str.to_date(),
        type=pl.col("Type"),
        strike=pl.col("Strike").cast(pl.Float64).cast(pl.Int32),
        entry_time=ts("Entry Date", "Entry Time"),
        exit_time=ts("Exit Date", "Exit Time"),
        entry=pl.col("Entry Price").cast(pl.Float64),
        exit=pl.col("Exit Price").cast(pl.Float64),
        pnl=pl.col("P/L").cast(pl.Float64),
    )


def compare(trades: pl.DataFrame, algotest_csv) -> dict:
    a = read_algotest(algotest_csv)
    ours = trades.filter(pl.col("reason") != "NO_PRICE").select(
        "date", "type", "strike", pl.col("entry_time").cast(pl.Datetime("us")),
        pl.col("exit_time").cast(pl.Datetime("us")), "entry", "exit", "pnl")
    lo, hi = ours["date"].min(), ours["date"].max()
    a = a.filter(pl.col("date").is_between(lo, hi))

    key = ["type", "strike", "entry_time", "exit_time"]
    seq_a = a.sort(["date", "type", "entry_time"]).group_by("date", maintain_order=True).agg(
        n=pl.len(), seq=pl.concat_str([pl.col(k).cast(pl.Utf8) for k in key], separator="|"), pnl=pl.col("pnl").sum())
    seq_b = ours.sort(["date", "type", "entry_time"]).group_by("date", maintain_order=True).agg(
        n=pl.len(), seq=pl.concat_str([pl.col(k).cast(pl.Utf8) for k in key], separator="|"), pnl=pl.col("pnl").sum())
    j = seq_a.join(seq_b, on="date", how="full", suffix="_ours", coalesce=True)
    both = j.filter(pl.col("n").is_not_null() & pl.col("n_ours").is_not_null())
    both = both.with_columns(
        same_n=pl.col("n") == pl.col("n_ours"),
        same_seq=pl.col("seq") == pl.col("seq_ours"),
        diff=(pl.col("pnl_ours") - pl.col("pnl")),
    )
    legs_a = a.join(ours, on=["date"] + key, how="semi").height
    worst = both.sort(pl.col("diff").abs(), descending=True).head(10).select(
        "date", pl.col("pnl_ours").alias("ours"), pl.col("pnl").alias("algotest"), "diff")
    return {
        "common_days": both.height,
        "algotest_only_days": j.filter(pl.col("n_ours").is_null()).height,
        "ours_only_days": j.filter(pl.col("n").is_null()).height,
        "same_leg_count_days": int(both["same_n"].sum()),
        "identical_days": int(both["same_seq"].sum()),
        "identical_pct": round(100 * both["same_seq"].mean(), 1) if both.height else 0.0,
        "legs_matched": legs_a, "legs_algotest": a.height, "legs_ours": ours.height,
        "pnl_ours": round(both["pnl_ours"].sum(), 2), "pnl_algotest": round(both["pnl"].sum(), 2),
        "largest_differences": worst.to_dicts(),
    }


def print_compare(c: dict):
    print("\n=== Compare with AlgoTest ===")
    print(f"Common days         : {c['common_days']}  (AlgoTest only {c['algotest_only_days']}, ours only {c['ours_only_days']})")
    print(f"Same leg count      : {c['same_leg_count_days']} days")
    print(f"Identical trades    : {c['identical_days']} days ({c['identical_pct']}%)  [type, strike, entry & exit time]")
    print(f"Legs matched        : {c['legs_matched']} of AlgoTest {c['legs_algotest']} (ours {c['legs_ours']})")
    d = c['pnl_ours'] - c['pnl_algotest']
    print(f"P/L ours / AlgoTest : {c['pnl_ours']:,.2f} / {c['pnl_algotest']:,.2f}  (diff {d:,.2f})")
    print("Largest daily differences:")
    for r in c["largest_differences"]:
        print(f"  {r['date']}  ours {r['ours']:>12,.2f}  algotest {r['algotest']:>12,.2f}")
