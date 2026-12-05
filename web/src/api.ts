export type ExitRules = { sl_pct: number | null; tgt_pct: number | null; sl_slippage: number; tgt_slippage: number };
export type ReentryRules = { mode: "ASAP" | "OFF"; on_sl: number; on_tgt: number };
export type Leg = { type: "CE" | "PE"; strike: string; side: "sell"; qty: number; exit?: ExitRules | null; reentry?: ReentryRules | null };
export type Strategy = {
  name: string;
  underlying: "NIFTY";
  expiry: "nearest";
  entry_time: string;
  exit_time: string;
  legs: Leg[];
  exit: ExitRules;
  reentry: ReentryRules;
  no_reentry_after?: string | null;
  period: { start: string; end: string };
  error?: string;
};

export type Summary = {
  days: number; start: string; end: string; legs: number; exits: Record<string, number>;
  total_pnl: number; total_points: number; win_days: number; loss_days: number; win_rate: number;
  avg_win: number; avg_loss: number; expectancy: number; best_day: number; worst_day: number;
  max_drawdown: number; max_dd_from: string; max_dd_to: string; max_losing_streak: number;
  return_to_dd: number | null;
};

export type Trade = {
  date: string; leg: number; type: string; strike: number; entry_time: string; entry: number | null;
  exit_time: string | null; exit: number | null; reason: string; qty: number; expiry: string;
  points: number | null; pnl: number | null; vix: number | null; dte: number;
};

export type RunResult = {
  run_id: string | null; strategy: Strategy; summary: Summary;
  timing: { load_secs?: number; run_secs?: number; kernel_secs?: number };
  daily: { date: string; pnl: number; legs: number; equity: number; drawdown: number }[];
  monthly: { date: string; pnl: number; days: number; win_days: number }[];
  yearly: { date: string; pnl: number; days: number; win_days: number }[];
  trades: Trade[];
  created_at?: string;
};

export type RunInfo = { run_id: string; created_at: string; name: string; kind: string; summary: Summary; sweep_id: string | null };

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (!r.ok) {
    let msg = `${r.status} ${r.statusText}`;
    try {
      const j = await r.json();
      msg = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail ?? j);
    } catch { /* keep status text */ }
    throw new Error(msg);
  }
  return r.json();
}

const json = (body: unknown): RequestInit => ({
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});

export const api = {
  strategies: () => req<Strategy[]>("/api/strategies"),
  saveStrategy: (s: Strategy) => req<{ saved: string }>("/api/strategies", json(s)),
  run: (s: Strategy) => req<RunResult>("/api/run", json(s)),
  runs: () => req<RunInfo[]>("/api/runs"),
  getRun: (id: string) => req<RunResult>(`/api/runs/${id}`),
  deleteRun: (id: string) => req(`/api/runs/${id}`, { method: "DELETE" }),
  day: (id: string, day: string) => req<DayReplay>(`/api/runs/${id}/day/${day}`),
  compare: (id: string, file: File) => {
    const f = new FormData();
    f.append("file", file);
    return req<CompareResult>(`/api/runs/${id}/compare`, { method: "POST", body: f });
  },
  startSweep: (strategy: Strategy, grid: Record<string, (number | string)[]>) =>
    req<{ sweep_id: string; total: number }>("/api/sweep", json({ strategy, grid })),
  sweep: (id: string) => req<SweepStatus>(`/api/sweep/${id}`),
  data: () => req<DataStatus>("/api/data"),
  sync: () => req("/api/sync", { method: "POST" }),
};

export type DayReplay = {
  date: string; expiry: string;
  spot: { time: number; value: number }[];
  series: { type: string; strike: number; candles: { time: number; open: number; high: number; low: number; close: number }[]; trades: Trade[] }[];
};

export type CompareResult = {
  common_days: number; algotest_only_days: number; ours_only_days: number; same_leg_count_days: number;
  identical_days: number; identical_pct: number; legs_matched: number; legs_algotest: number; legs_ours: number;
  pnl_ours: number; pnl_algotest: number;
  largest_differences: { date: string; ours: number; algotest: number; diff: number }[];
};

export type SweepStatus = {
  id: string; name: string; grid: Record<string, (number | string)[]>; total: number; done: number; elapsed: number;
  status: "running" | "done" | "error"; error: string | null;
  results: SweepRow[];
};

export type SweepRow = {
  id: number; params: Record<string, string>; strategy: Strategy;
  total_pnl: number; max_drawdown: number; win_rate: number; return_to_dd: number | null; days: number; legs: number;
};

export type DataStatus = {
  data_dir: string; source: string; last_day: string | null; synced_at: string | null; months: number; size_mb: number;
  quality: { month: string; days: number; rows: number; zero_volume_pct: number; short_spot_days: number }[];
  sync: { running: boolean; log: string; finished?: string };
  engine: { ready: boolean; secs: number | null; error: string | null };
};

export const inr = (v: number | null | undefined, digits = 0) =>
  v == null || Number.isNaN(v) ? "–" : v.toLocaleString("en-IN", { maximumFractionDigits: digits, minimumFractionDigits: digits });

export const hhmm = (s: string | null) => (s ? s.replace("T", " ").slice(11, 16) : "–");
