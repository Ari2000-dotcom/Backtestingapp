"""
FastAPI backend.

    python -m uvicorn api.main:app --port 8000          (from the BACKTEST folder)
Serves the built React app from web/dist at http://localhost:8000 when it exists.
"""
import json
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from datetime import date
from pathlib import Path

import polars as pl
import yaml
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ValidationError

from engine import compare as cmp, config, cube as cube_mod, kernels, metrics, runner, store, sweep as sweep_mod
from engine.strategy import Strategy, dump

app = FastAPI(title="BACKTEST")
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
                   allow_methods=["*"], allow_headers=["*"])

_SWEEPS: dict[str, dict] = {}
_SYNC = {"running": False, "log": ""}
_RUN_LOCK = threading.Lock()
_WARM = {"ready": False, "secs": None, "error": None}


def _warm():
    """Load the data cache into memory and compile the kernels once, so the first run is fast."""
    t = time.time()
    try:
        with _RUN_LOCK:
            runner.get_cube()
            files = sorted(config.STRATEGIES_DIR.glob("*.yaml"))
            if files:
                runner.run(Strategy.model_validate(yaml.safe_load(files[0].read_text(encoding="utf-8"))))
        _WARM.update(ready=True, secs=round(time.time() - t, 1))
    except Exception as e:                       # e.g. no data synced yet
        _WARM.update(ready=False, error=str(e))


@app.on_event("startup")
def _startup():
    threading.Thread(target=_warm, daemon=True).start()


def _jsonable(df: pl.DataFrame) -> list[dict]:
    return json.loads(df.write_json())


def _result(s: Strategy, trades: pl.DataFrame, summ: dict, timing: dict, run_id=None):
    return {
        "run_id": run_id, "strategy": s.model_dump(mode="json"), "summary": summ, "timing": timing,
        "daily": _jsonable(metrics.daily(trades)),
        "monthly": _jsonable(metrics.by_period(trades, "1mo")),
        "yearly": _jsonable(metrics.by_period(trades, "1y")),
        "trades": _jsonable(trades),
    }


def _validate(body: dict) -> Strategy:
    try:
        return Strategy.model_validate(body)
    except ValidationError as e:
        raise HTTPException(422, json.loads(e.json()))


# ---- strategies -----------------------------------------------------------------------------
@app.get("/api/strategies")
def list_strategies():
    out = []
    for p in sorted(config.STRATEGIES_DIR.glob("*.yaml")):
        try:
            out.append(Strategy.model_validate(yaml.safe_load(p.read_text(encoding="utf-8"))).model_dump(mode="json"))
        except Exception as e:                                   # show broken files instead of hiding them
            out.append({"name": p.stem, "error": str(e)})
    return out


@app.post("/api/strategies")
def save_strategy(body: dict):
    s = _validate(body)
    safe = "".join(ch for ch in s.name if ch.isalnum() or ch in "_-")
    if not safe:
        raise HTTPException(422, "name must contain letters or digits")
    config.STRATEGIES_DIR.mkdir(exist_ok=True)
    (config.STRATEGIES_DIR / f"{safe}.yaml").write_text(dump(s), encoding="utf-8")
    return {"saved": f"strategies/{safe}.yaml"}


# ---- runs -----------------------------------------------------------------------------------
@app.post("/api/run")
def run(body: dict, save: bool = True):
    s = _validate(body)
    with _RUN_LOCK:
        try:
            trades, timing = runner.run(s)
        except (FileNotFoundError, ValueError) as e:
            raise HTTPException(400, str(e))
    summ = metrics.summary(trades)
    run_id = store.save_run(s, trades, summ, timing) if save else None
    return _result(s, trades, summ, timing, run_id)


@app.get("/api/runs")
def runs():
    return store.list_runs()


@app.get("/api/runs/{run_id}")
def get_run(run_id: str):
    meta, trades = store.get_run(run_id)
    if meta is None:
        raise HTTPException(404, "run not found")
    s = Strategy.model_validate(yaml.safe_load(meta["strategy_yaml"]))
    r = _result(s, trades, meta["summary"], meta["timing"], run_id)
    r["created_at"] = meta["created_at"]
    return r


@app.delete("/api/runs/{run_id}")
def delete_run(run_id: str):
    store.delete_run(run_id)
    return {"deleted": run_id}


@app.post("/api/runs/{run_id}/compare")
async def compare_run(run_id: str, file: UploadFile = File(...)):
    meta, trades = store.get_run(run_id)
    if meta is None:
        raise HTTPException(404, "run not found")
    with tempfile.NamedTemporaryFile(delete=False, suffix=".csv") as f:
        f.write(await file.read())
        path = f.name
    try:
        c = cmp.compare(trades, path)
    except Exception as e:
        raise HTTPException(400, f"could not read the AlgoTest file: {e}")
    finally:
        Path(path).unlink(missing_ok=True)
    c["largest_differences"] = [{k: str(v) if k == "date" else v for k, v in r.items()} for r in c["largest_differences"]]
    return c


# ---- day replay -----------------------------------------------------------------------------
@app.get("/api/runs/{run_id}/day/{day}")
def day_replay(run_id: str, day: date):
    meta, trades = store.get_run(run_id)
    if meta is None:
        raise HTTPException(404, "run not found")
    t = trades.filter(pl.col("date") == day)
    if t.height == 0:
        raise HTTPException(404, "no trades that day")
    # SL / target levels of each trade, exactly as the kernel computed them
    s = Strategy.model_validate(yaml.safe_load(meta["strategy_yaml"]))
    lv = []
    for leg, entry in zip(t["leg"], t["entry"]):
        ex = s.leg_exit(s.legs[leg])
        if entry is None or entry != entry:
            lv.append((None, None))
            continue
        e = round(entry * 100)
        lv.append((kernels.level_paise(e, round(ex.sl_pct * 100), 1, config.TICK_PAISE) / 100,
                   kernels.level_paise(e, round(ex.tgt_pct * 100), -1, config.TICK_PAISE) / 100))
    t = t.with_columns(sl=pl.Series([a for a, _ in lv], dtype=pl.Float64),
                       tgt=pl.Series([b for _, b in lv], dtype=pl.Float64))
    cb = runner.get_cube()
    d = cb.day_index(day)
    if d < 0:
        raise HTTPException(404, "day not in the local data")
    series = []
    for (typ, strike), g in t.group_by(["type", "strike"], maintain_order=True):
        k = (strike - int(cb.kmin[d])) // cube_mod.STRIKE_STEP
        base = int(cb.day_off[d]) + ((0 if typ == "CE" else 1) * int(cb.n_k[d]) + k) * config.N_MIN
        candles = []
        for m in range(config.N_MIN):
            i = base + m
            if cb.HAS[i]:
                ts = int((cb.days[d].astype("datetime64[m]") + config.SESSION_START_MIN + m).astype("int64")) * 60
                candles.append({"time": ts, "open": cb.O[i] / 100, "high": cb.H[i] / 100,
                                "low": cb.L[i] / 100, "close": cb.C[i] / 100})
        series.append({"type": typ, "strike": int(strike), "candles": candles,
                       "trades": _jsonable(g)})
    spot = [{"time": int((cb.days[d].astype("datetime64[m]") + config.SESSION_START_MIN + m).astype("int64")) * 60,
             "value": float(cb.SPOT[d, m])} for m in range(config.N_MIN) if cb.SPOT[d, m] == cb.SPOT[d, m]]
    return {"date": str(day), "expiry": str(cb.expiry[d]), "series": series, "spot": spot}


# ---- sweeps ---------------------------------------------------------------------------------
class SweepBody(BaseModel):
    strategy: dict
    grid: dict[str, list]


@app.post("/api/sweep")
def start_sweep(body: SweepBody):
    base = _validate(body.strategy)
    n = len(sweep_mod.combos(body.grid))
    if n == 0:
        raise HTTPException(422, f"grid needs at least one of {list(sweep_mod.SETTERS)}")
    if n > 2000:
        raise HTTPException(422, f"{n} combinations; keep it under 2000")
    sid = uuid.uuid4().hex[:8]
    st = _SWEEPS[sid] = {"id": sid, "name": base.name, "grid": body.grid, "total": n, "done": 0,
                         "elapsed": 0.0, "status": "running", "results": [], "error": None}

    def work():
        try:
            with _RUN_LOCK:
                def prog(i, tot, el):
                    st["done"], st["elapsed"] = i, round(el, 1)
                for p, s, summ, trades in sweep_mod.run_sweep(base, body.grid, prog):
                    # only the summary is kept; "open" re-runs the combination (milliseconds) and saves it then
                    st["results"].append({"params": {k: str(v) for k, v in p.items()}, "id": len(st["results"]),
                                          "strategy": s.model_dump(mode="json"),
                                          **{k: summ.get(k) for k in ("total_pnl", "max_drawdown", "win_rate",
                                                                      "return_to_dd", "days", "legs")}})
            st["status"] = "done"
        except Exception as e:
            st["status"], st["error"] = "error", str(e)

    threading.Thread(target=work, daemon=True).start()
    return {"sweep_id": sid, "total": n}


@app.get("/api/sweep/{sid}")
def sweep_status(sid: str):
    if sid not in _SWEEPS:
        raise HTTPException(404, "sweep not found")
    return _SWEEPS[sid]


# ---- data -----------------------------------------------------------------------------------
@app.get("/api/data")
def data_status():
    m = json.loads(config.MANIFEST.read_text()) if config.MANIFEST.exists() else {}
    files = list(config.OPTIONS_DIR.glob("*.parquet")) + list(config.SPOT_DIR.glob("*.parquet"))
    q = m.get("quality", {})
    return {"data_dir": str(config.DATA_DIR), "source": m.get("source", config.SOURCE_DB),
            "last_day": m.get("last_day"), "synced_at": m.get("synced_at"),
            "months": len(q), "size_mb": round(sum(f.stat().st_size for f in files) / 1e6, 1),
            "quality": sorted(q.values(), key=lambda r: r["month"], reverse=True),
            "sync": _SYNC, "engine": _WARM}


@app.post("/api/sync")
def sync():
    if _SYNC["running"]:
        return _SYNC

    def work():
        _SYNC.update(running=True, log="")
        p = subprocess.run([sys.executable, "-m", "engine.sync"], cwd=config.ROOT, capture_output=True, text=True)
        _SYNC.update(running=False, log=(p.stdout + p.stderr)[-4000:], finished=time.strftime("%H:%M:%S"))
        with _RUN_LOCK:
            runner._CUBES.clear()
        _warm()

    threading.Thread(target=work, daemon=True).start()
    return {"running": True}


# ---- frontend -------------------------------------------------------------------------------
DIST = config.ROOT / "web" / "dist"
if DIST.exists():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/{path:path}")
    def spa(path: str):
        f = DIST / path
        # no-cache: the browser re-checks the page each time, so a rebuilt app shows without a hard refresh
        return FileResponse(f if path and f.is_file() else DIST / "index.html", headers={"Cache-Control": "no-cache"})
