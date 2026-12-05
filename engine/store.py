"""Results store: every saved run (strategy copy, summary, trades) in results/results.duckdb."""
import json
import threading
import time
import uuid

import duckdb
import polars as pl

from . import config
from .strategy import Strategy, dump

_LOCK = threading.Lock()

SCHEMA = """
create table if not exists runs (
  run_id varchar primary key, created_at timestamp, name varchar, kind varchar,
  strategy_yaml varchar, summary_json varchar, timing_json varchar, sweep_id varchar
);
create table if not exists trades (
  run_id varchar, date date, leg integer, type varchar, strike integer, expiry date,
  entry_time timestamp, entry double, exit_time timestamp, exit double,
  reason varchar, qty bigint, points double, pnl double
);
alter table trades add column if not exists vix double;
alter table trades add column if not exists dte integer;
"""


def _con():
    config.RESULTS_DB.parent.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect(str(config.RESULTS_DB))
    con.execute(SCHEMA)
    return con


def save_run(s: Strategy, trades: pl.DataFrame, summary: dict, timing: dict,
             kind: str = "single", sweep_id: str | None = None) -> str:
    run_id = time.strftime("%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:6]
    t = trades.select("date", "leg", "type", "strike", "expiry", "entry_time", "entry", "exit_time", "exit",
                      "reason", "qty", "points", "pnl", "vix", "dte").with_columns(run_id=pl.lit(run_id))
    with _LOCK:
        con = _con()
        con.execute("insert into runs values (?, now(), ?, ?, ?, ?, ?, ?)",
                    [run_id, s.name, kind, dump(s), json.dumps(summary, default=str), json.dumps(timing), sweep_id])
        con.register("t", t.to_arrow())
        con.execute("insert into trades (run_id, date, leg, type, strike, expiry, entry_time, entry, exit_time, "
                    "exit, reason, qty, points, pnl, vix, dte) select run_id, date, leg, type, strike, expiry, "
                    "entry_time, entry, exit_time, exit, reason, qty, points, pnl, vix, dte from t")
        con.close()
    return run_id


def list_runs(limit: int = 200) -> list[dict]:
    with _LOCK:
        con = _con()
        rows = con.execute("select run_id, created_at, name, kind, summary_json, sweep_id from runs "
                           "order by created_at desc limit ?", [limit]).fetchall()
        con.close()
    return [dict(run_id=r[0], created_at=str(r[1]), name=r[2], kind=r[3], summary=json.loads(r[4]), sweep_id=r[5])
            for r in rows]


def get_run(run_id: str):
    with _LOCK:
        con = _con()
        r = con.execute("select run_id, created_at, name, kind, strategy_yaml, summary_json, timing_json "
                        "from runs where run_id = ?", [run_id]).fetchone()
        if r is None:
            con.close()
            return None, None
        trades = con.execute("select * exclude (run_id) from trades where run_id = ? "
                             "order by date, entry_time, leg", [run_id]).pl()
        con.close()
    meta = dict(run_id=r[0], created_at=str(r[1]), name=r[2], kind=r[3], strategy_yaml=r[4],
                summary=json.loads(r[5]), timing=json.loads(r[6]))
    return meta, trades


def delete_run(run_id: str):
    with _LOCK:
        con = _con()
        con.execute("delete from trades where run_id = ?", [run_id])
        con.execute("delete from runs where run_id = ?", [run_id])
        con.close()
