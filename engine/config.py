"""Paths and global settings."""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# Source database (read-only). Override with the BT_SOURCE_DB environment variable.
SOURCE_DB = os.environ.get("BT_SOURCE_DB", r"\\ARPAN\Prog\nifty_options.duckdb")

# Local Parquet cache. Override with BT_DATA_DIR (e.g. to put it on another drive).
DATA_DIR = Path(os.environ.get("BT_DATA_DIR", ROOT / "data"))
OPTIONS_DIR = DATA_DIR / "options"
SPOT_DIR = DATA_DIR / "spot"
MANIFEST = DATA_DIR / "manifest.json"

RESULTS_DB = Path(os.environ.get("BT_RESULTS_DB", ROOT / "results" / "results.duckdb"))
STRATEGIES_DIR = ROOT / "strategies"

# How many expiries per day to cache: 1 = nearest only, 2 = nearest + next, ...
EXPIRY_RANKS = int(os.environ.get("BT_EXPIRY_RANKS", "1"))

# Session grid: minute 0 = 09:15 candle. 385 slots cover 09:15..15:39 (extended hours from 2026-08-03).
SESSION_START_MIN = 9 * 60 + 15
N_MIN = 385

# Prices are stored as integer paise. 0.05 tick = 5 paise.
TICK_PAISE = 5
