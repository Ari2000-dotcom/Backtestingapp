@echo off
rem Start the BACKTEST app at http://localhost:8000
cd /d "%~dp0"
start "" http://localhost:8000
python -m uvicorn api.main:app --port 8000
