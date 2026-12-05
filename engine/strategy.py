"""Strategy file (YAML) -> validated parameters. The rules themselves live in kernels.py."""
from datetime import date, time
from pathlib import Path
from typing import Literal, Optional

import yaml
from pydantic import BaseModel, Field, field_validator, model_validator


class ExitRules(BaseModel):
    sl_pct: Optional[float] = Field(None, gt=0, description="Stop loss as % above entry (empty = no SL)")
    tgt_pct: Optional[float] = Field(None, gt=0, lt=100, description="Target as % below entry (empty = no target)")
    sl_slippage: float = Field(0, ge=0, description="Rs added to an SL exit")
    tgt_slippage: float = Field(0, ge=0, description="Rs added to a target exit")


class ReentryRules(BaseModel):
    mode: Literal["ASAP", "OFF"] = "ASAP"
    on_sl: int = Field(0, ge=0, le=50, description="Max re-entries per leg after an SL")
    on_tgt: int = Field(0, ge=0, le=50, description="Max re-entries per leg after a target")


class Leg(BaseModel):
    type: Literal["CE", "PE"]
    strike: str = Field("ATM", description="ATM, ATM+1 (one strike up), ATM-2, ...")
    side: Literal["sell"] = "sell"
    qty: int = Field(gt=0)
    exit: Optional[ExitRules] = None          # overrides the strategy-level exit rules
    reentry: Optional[ReentryRules] = None    # overrides the strategy-level re-entry rules

    @field_validator("strike")
    @classmethod
    def _strike(cls, v):
        v = v.replace(" ", "").upper()
        if v == "ATM":
            return v
        if v.startswith("ATM") and v[3] in "+-" and v[4:].isdigit():
            return v
        raise ValueError("strike must be ATM, ATM+N or ATM-N")

    @property
    def strike_offset(self) -> int:
        return 0 if self.strike == "ATM" else int(self.strike[3:])


class Period(BaseModel):
    start: date
    end: date


class Strategy(BaseModel):
    name: str
    underlying: Literal["NIFTY"] = "NIFTY"
    expiry: Literal["nearest"] = "nearest"
    entry_time: time
    exit_time: time
    legs: list[Leg] = Field(min_length=1)
    exit: ExitRules = ExitRules()            # default for legs without their own exit rules
    reentry: ReentryRules = ReentryRules()
    no_reentry_after: Optional[time] = Field(None, description="No re-entry whose time label is later than this")
    period: Period

    @model_validator(mode="after")
    def _times(self):
        if not (time(9, 16) <= self.entry_time < self.exit_time <= time(15, 40)):
            raise ValueError("need 09:16 <= entry_time < exit_time <= 15:40")
        if self.no_reentry_after and not (self.entry_time <= self.no_reentry_after <= self.exit_time):
            raise ValueError("no_reentry_after must be between entry_time and exit_time")
        if self.period.start > self.period.end:
            raise ValueError("period.start is after period.end")
        return self

    def leg_exit(self, leg: Leg) -> ExitRules:
        return leg.exit or self.exit

    def leg_reentry(self, leg: Leg) -> ReentryRules:
        r = leg.reentry or self.reentry
        return ReentryRules(mode="OFF", on_sl=0, on_tgt=0) if r.mode == "OFF" else r


def load(path) -> Strategy:
    return Strategy.model_validate(yaml.safe_load(Path(path).read_text(encoding="utf-8")))


def dump(s: Strategy) -> str:
    return yaml.safe_dump(s.model_dump(mode="json", exclude_none=True), sort_keys=False)
