"""Parameter sweep: run every combination of a grid on one loaded cube."""
import itertools
import time

from . import metrics, runner
from .strategy import Strategy

# parameters a sweep may vary -> how to set them on a strategy copy
def _exit(attr, cast):
    """Set an exit rule on the strategy and on every leg that has its own exit rules."""
    def f(s, v):
        setattr(s.exit, attr, cast(v))
        for g in s.legs:
            if g.exit is not None:
                setattr(g.exit, attr, cast(v))
    return f


def _reentry(attr):
    """Set a re-entry limit on the strategy and on every leg; a limit above 0 switches re-entry on."""
    def f(s, v):
        for r in [s.reentry] + [g.reentry for g in s.legs if g.reentry is not None]:
            setattr(r, attr, int(v))
            if int(v) > 0:
                r.mode = "ASAP"
    return f


SETTERS = {
    "sl_pct": _exit("sl_pct", float),
    "tgt_pct": _exit("tgt_pct", float),
    "on_sl": _reentry("on_sl"),
    "on_tgt": _reentry("on_tgt"),
    "entry_time": lambda s, v: setattr(s, "entry_time", v),
    "exit_time": lambda s, v: setattr(s, "exit_time", v),
}


def combos(grid: dict) -> list[dict]:
    keys = [k for k in grid if k in SETTERS]
    return [dict(zip(keys, vals)) for vals in itertools.product(*(grid[k] for k in keys))]


def run_sweep(base: Strategy, grid: dict, progress=None):
    """Yields (params, summary, trades) for every combination."""
    from datetime import time as dtime
    cb = runner.get_cube()
    todo = combos(grid)
    t0 = time.time()
    for i, p in enumerate(todo):
        s = base.model_copy(deep=True)
        for k, v in p.items():
            if k in ("entry_time", "exit_time") and isinstance(v, str):
                v = dtime.fromisoformat(v)
            SETTERS[k](s, v)
        s = Strategy.model_validate(s.model_dump())
        trades, _ = runner.run(s, cube=cb)
        summ = metrics.summary(trades)
        if progress:
            progress(i + 1, len(todo), time.time() - t0)
        yield p, s, summ, trades
