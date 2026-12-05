# BACKTEST

NIFTY options backtester, 1-minute candles. The rules come from the global strategy template
(`D:\strategymd\Strategy - SL and Target Logic.md`). A strategy is only a YAML file of parameters.

## Start

Double-click `start.bat`, or run:

```
python -m uvicorn api.main:app --port 8000
```

then open http://localhost:8000.

## Command line

```
python run.py strategies\NIFTY_SL_100_TG_50_ATM.yaml
python run.py strategies\NIFTY_SL_100_TG_50_ATM.yaml --start 2024-01-01 --end 2024-12-31 --out trades.csv
python run.py strategies\NIFTY_SL_100_TG_50_ATM.yaml --compare C:\Users\SSEI\Downloads\Trades.csv --save
```

## Data

Backtests read a local Parquet cache in `data\`, never the network. Update it after each data load:

```
python -m engine.sync          # only new months (plus the latest one)
python -m engine.sync --full   # rebuild everything
```

Source: `\\ARPAN\Prog\nifty_options.duckdb` (read-only). Prices are stored as integer paise.
Change locations with the `BT_SOURCE_DB` and `BT_DATA_DIR` environment variables.

## Layout

| Path | What |
|---|---|
| `engine/sync.py` | source DuckDB → local Parquet (nearest expiry, all strikes, spot) |
| `engine/cube.py` | Parquet → in-memory arrays (day × CE/PE × strike × minute) |
| `engine/kernels.py` | the template rules (entry, SL/target exit, re-entry), compiled with Numba |
| `engine/strategy.py` | strategy YAML schema (pydantic) |
| `engine/runner.py` | runs a strategy, returns the trade log |
| `engine/metrics.py`, `compare.py` | statistics; comparison with an AlgoTest export |
| `engine/sweep.py`, `store.py` | parameter sweeps; saved runs (`results/results.duckdb`) |
| `api/main.py` | FastAPI backend, also serves the web app |
| `web/` | React app (`npm install`, `npm run dev` for development, `npm run build` to rebuild `web/dist`) |
| `strategies/` | one YAML file per strategy |
| `tests/` | rule tests and golden AlgoTest tests |
| `NIFTY_SL_100_TG_50_ATM.py` | the first standalone script (reads the network database directly; kept for reference) |

## Tests

```
set BT_ALGOTEST_CSV=C:\Users\SSEI\Downloads\Trades.csv
python -m pytest tests -q
```

The golden tests check that January 2023 matches AlgoTest leg for leg (118/118) and that the full
2023–2026 run stays within 1% of AlgoTest's P/L with at least 80% identical days.

## Speed (12-core PC)

| Step | Time |
|---|---|
| First sync from `\\ARPAN` | ~4.5 min (once) |
| Load cache into memory | ~1.5 s (once per app start) |
| One full 2023–2026 backtest | ~0.01 s in the app, ~1.3 s from the command line |
| 25-combination sweep | ~2–3 s |
