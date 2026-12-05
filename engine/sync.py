"""
Data sync: copy what backtests need from the source DuckDB into local Parquet files.

  options/YYYY-MM.parquet : one row per contract-minute, nearest expiries only (EXPIRY_RANKS)
                            prices in integer paise (exact), opt 0 = CE, 1 = PE
  spot/YYYY-MM.parquet    : NIFTY index close per minute (market_1min.spot), VIX

Incremental: months already synced are skipped, except the last synced month and the
current month, which are always refreshed. Use --full to rebuild everything.

    python -m engine.sync            # incremental
    python -m engine.sync --full     # rebuild all months
"""
import argparse
import json
import time
from datetime import date

import duckdb

from . import config


def _months(con):
    rows = con.execute(
        "select distinct date_trunc('month', trade_date)::date from market_1min order by 1").fetchall()
    return [r[0] for r in rows]


def _next_month(m: date) -> date:
    return date(m.year + (m.month == 12), m.month % 12 + 1, 1)


def sync_month(con, m: date, ranks: int):
    a, b = m, _next_month(m)
    tag = f"{m.year}-{m.month:02d}"
    opt_path = config.OPTIONS_DIR / f"{tag}.parquet"
    spot_path = config.SPOT_DIR / f"{tag}.parquet"
    tmp_o, tmp_s = opt_path.with_suffix(".tmp"), spot_path.with_suffix(".tmp")
    con.execute(f"""
        copy (
          with ex as (
            select trade_date, expiry_date,
                   dense_rank() over (partition by trade_date order by expiry_date) as rk
            from (select distinct trade_date, expiry_date from bt_candles
                  where trade_date >= ? and trade_date < ?)
          )
          select b.datetime, b.trade_date, b.expiry_date, ex.rk::utinyint as expiry_rank,
                 (b.opt_type = 'PE')::utinyint as opt,
                 b.strike::integer as strike,
                 round(b.open * 100)::integer  as o,
                 round(b.high * 100)::integer  as h,
                 round(b.low * 100)::integer   as l,
                 round(b.close * 100)::integer as c,
                 b.volume::bigint as volume
          from bt_candles b join ex
            on b.trade_date = ex.trade_date and b.expiry_date = ex.expiry_date
          where b.trade_date >= ? and b.trade_date < ? and ex.rk <= {int(ranks)}
          order by b.trade_date, ex.rk, opt, strike, b.datetime
        ) to '{tmp_o.as_posix()}' (format parquet, compression zstd)
    """, [a, b, a, b])
    con.execute(f"""
        copy (
          select datetime, trade_date, spot, vix
          from market_1min where trade_date >= ? and trade_date < ? and spot is not null
          order by datetime
        ) to '{tmp_s.as_posix()}' (format parquet, compression zstd)
    """, [a, b])
    tmp_o.replace(opt_path)
    tmp_s.replace(spot_path)
    return tag


def quality(month_tag):
    """Short data-quality summary for one synced month."""
    o = (config.OPTIONS_DIR / f"{month_tag}.parquet").as_posix()
    s = (config.SPOT_DIR / f"{month_tag}.parquet").as_posix()
    con = duckdb.connect()
    days, rows, zero = con.execute(
        f"select count(distinct trade_date), count(*), sum((volume = 0)::int) from '{o}'").fetchone()
    short = con.execute(
        f"select count(*) from (select trade_date, count(*) n from '{s}' group by 1) where n < 370").fetchone()[0]
    return dict(month=month_tag, days=days, rows=rows, zero_volume_pct=round(100 * (zero or 0) / max(rows, 1), 1),
                short_spot_days=short)


def main():
    ap = argparse.ArgumentParser(description="Sync the local Parquet cache from the source DuckDB.")
    ap.add_argument("--full", action="store_true", help="rebuild every month")
    ap.add_argument("--ranks", type=int, default=config.EXPIRY_RANKS, help="expiries per day to keep (1 = nearest)")
    args = ap.parse_args()

    config.OPTIONS_DIR.mkdir(parents=True, exist_ok=True)
    config.SPOT_DIR.mkdir(parents=True, exist_ok=True)
    manifest = json.loads(config.MANIFEST.read_text()) if config.MANIFEST.exists() else {}
    if manifest.get("ranks") != args.ranks:
        args.full = True

    t0 = time.time()
    con = duckdb.connect(config.SOURCE_DB, read_only=True)
    months = _months(con)
    have = {p.stem for p in config.OPTIONS_DIR.glob("*.parquet")}
    todo = []
    for i, m in enumerate(months):
        tag = f"{m.year}-{m.month:02d}"
        if args.full or tag not in have or i >= len(months) - 1 or tag == manifest.get("last_month"):
            todo.append(m)
    print(f"{len(months)} months in source, {len(todo)} to sync -> {config.DATA_DIR}")
    report = manifest.get("quality", {})
    for m in todo:
        t = time.time()
        tag = sync_month(con, m, args.ranks)
        q = quality(tag)
        report[tag] = q
        print(f"  {tag}: {q['days']} days, {q['rows']:,} rows, {time.time() - t:.1f}s")
    last_day = con.execute("select max(trade_date) from bt_candles").fetchone()[0]
    manifest = dict(source=config.SOURCE_DB, ranks=args.ranks, last_month=f"{months[-1].year}-{months[-1].month:02d}",
                    last_day=str(last_day), synced_at=time.strftime("%Y-%m-%d %H:%M:%S"), quality=report)
    config.MANIFEST.write_text(json.dumps(manifest, indent=1))
    print(f"done in {time.time() - t0:.0f}s, data up to {last_day}")


if __name__ == "__main__":
    main()
