/** Backtest statistics computed in the browser from the trade log, so filters apply instantly.
 *  A "trade" is one trading day (all legs of that day), as in the results layout we follow. */
import type { Trade } from "./api";

export type Filters = {
  weekdays: number[];          // 1 = Mon … 5 = Fri
  dte: number[] | null;        // null = all
  vixMin: number; vixMax: number;
  brokerage: boolean; brokeragePerOrder: number;
  charges: boolean;            // approximate taxes & exchange charges
  slippage: boolean; slippagePct: number;  // % of premium, applied on entry and exit
  capital: number;             // for % figures; 0 = rupees only
};

export const defaultFilters: Filters = {
  weekdays: [1, 2, 3, 4, 5], dte: null, vixMin: 0, vixMax: 150,
  brokerage: false, brokeragePerOrder: 20, charges: false, slippage: false, slippagePct: 0.5, capital: 0,
};

export type Leg = Trade & { cost: number; net: number };
export type Day = { date: string; legs: Leg[]; pnl: number; vix: number | null; dte: number; first: string; last: string | null };

/** Approximate NSE index-option charges for a short leg (sell first, buy back). */
function charges(t: Trade): number {
  if (t.entry == null || t.exit == null) return 0;
  const sell = t.entry * t.qty, buy = t.exit * t.qty, turn = sell + buy;
  const new2024 = t.date >= "2024-10-01";
  const stt = sell * (new2024 ? 0.001 : 0.000625);
  const txn = turn * (new2024 ? 0.0003503 : 0.00053);
  const sebi = turn * 10 / 1e7;
  const stamp = buy * 0.00003;
  const gst = 0.18 * (txn + sebi);
  return stt + txn + sebi + stamp + gst;
}

export function applyFilters(trades: Trade[], f: Filters): Day[] {
  const byDay = new Map<string, Leg[]>();
  for (const t of trades) {
    if (t.reason === "NO_PRICE" || t.pnl == null) continue;
    const wd = new Date(t.date + "T00:00:00Z").getUTCDay();
    if (!f.weekdays.includes(wd)) continue;
    if (f.dte && !f.dte.includes(t.dte)) continue;
    let cost = 0;
    if (f.brokerage) cost += 2 * f.brokeragePerOrder;
    if (f.charges) cost += charges(t);
    if (f.slippage && t.entry != null && t.exit != null) cost += (f.slippagePct / 100) * (t.entry + t.exit) * t.qty;
    const leg: Leg = { ...t, cost, net: (t.pnl ?? 0) - cost };
    if (!byDay.has(t.date)) byDay.set(t.date, []);
    byDay.get(t.date)!.push(leg);
  }
  const days: Day[] = [];
  for (const [date, legs] of byDay) {
    const vix = legs[0].vix ?? null;
    if (vix != null && (vix < f.vixMin || vix > f.vixMax)) continue;
    legs.sort((a, b) => a.entry_time.localeCompare(b.entry_time) || a.leg - b.leg);
    const exits = legs.map((l) => l.exit_time).filter(Boolean) as string[];
    days.push({
      date, legs, vix, dte: legs[0].dte, pnl: legs.reduce((a, l) => a + l.net, 0),
      first: legs[0].entry_time, last: exits.length ? exits.sort().at(-1)! : null,
    });
  }
  return days.sort((a, b) => a.date.localeCompare(b.date));
}

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const mean = (a: number[]) => (a.length ? sum(a) / a.length : 0);
const std = (a: number[]) => { const m = mean(a); return a.length > 1 ? Math.sqrt(sum(a.map((x) => (x - m) ** 2)) / (a.length - 1)) : 0; };
const dayDiff = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

export type DD = { from: string; trough: string; to: string | null; depth: number; days: number; trades: number; toTrough: number; recovery: number | null; ddSum: number };

/** Drawdown events: from a new equity high until equity gets back to that high. */
export function drawdowns(days: Day[]) {
  let eq = 0, peak = 0, peakDate = days[0]?.date ?? "";
  const curve: { date: string; equity: number; dd: number }[] = [];
  const events: DD[] = [];
  let cur: DD | null = null;
  for (const d of days) {
    eq += d.pnl;
    if (eq >= peak) {
      if (cur) { cur.to = d.date; cur.recovery = dayDiff(cur.trough, d.date); cur.days = dayDiff(cur.from, d.date); events.push(cur); cur = null; }
      peak = eq; peakDate = d.date;
    } else {
      if (!cur) cur = { from: peakDate, trough: d.date, to: null, depth: 0, days: 0, trades: 0, toTrough: 0, recovery: null, ddSum: 0 };
      cur.trades += 1;
      cur.ddSum += eq - peak;
      if (eq - peak < cur.depth) { cur.depth = eq - peak; cur.trough = d.date; cur.toTrough = dayDiff(cur.from, d.date); }
    }
    curve.push({ date: d.date, equity: eq, dd: eq - peak });
  }
  if (cur) { cur.days = dayDiff(cur.from, days.at(-1)!.date); events.push(cur); }
  return { curve, events };
}

function maxDD(pnls: number[]) {
  let eq = 0, peak = 0, m = 0;
  for (const p of pnls) { eq += p; if (eq > peak) peak = eq; if (eq - peak < m) m = eq - peak; }
  return m;
}

export function stats(days: Day[]) {
  const p = days.map((d) => d.pnl);
  const wins = p.filter((x) => x > 0), losses = p.filter((x) => x < 0);
  const total = sum(p);
  const { curve, events } = drawdowns(days);
  const mdd = Math.min(0, ...curve.map((c) => c.dd));
  const worst = events.reduce<DD | null>((a, e) => (!a || e.depth < a.depth ? e : a), null);
  const years = days.length ? Math.max(dayDiff(days[0].date, days.at(-1)!.date) / 365.25, 1 / 12) : 1;
  const downside = p.filter((x) => x < 0);
  const dstd = downside.length ? Math.sqrt(sum(downside.map((x) => x * x)) / p.length) : 0;
  let ws = 0, ls = 0, maxWs = 0, maxLs = 0;
  for (const x of p) {
    ws = x > 0 ? ws + 1 : 0; ls = x < 0 ? ls + 1 : 0;
    maxWs = Math.max(maxWs, ws); maxLs = Math.max(maxLs, ls);
  }
  const avgWin = mean(wins), avgLoss = mean(losses);
  const winRate = days.length ? wins.length / days.length : 0, lossRate = days.length ? losses.length / days.length : 0;
  const bestIdx = p.indexOf(Math.max(...p)), worstIdx = p.indexOf(Math.min(...p));
  return {
    n: days.length, total, legs: sum(days.map((d) => d.legs.length)),
    sharpe: std(p) ? (mean(p) / std(p)) * Math.sqrt(252) : 0,
    sortino: dstd ? (mean(p) / dstd) * Math.sqrt(252) : 0,
    rmdd: mdd ? total / years / -mdd : 0,
    volatility: std(p) * Math.sqrt(252),
    mdd, worst,
    winRate, lossRate, avgWin, avgLoss,
    maxWin: Math.max(0, ...p), maxLoss: Math.min(0, ...p),
    bestDay: days[bestIdx], worstDay: days[worstIdx],
    avg: mean(p),
    rewardRisk: avgLoss ? avgWin / -avgLoss : 0,
    profitFactor: losses.length ? sum(wins) / -sum(losses) : 0,
    expectancy: avgLoss ? (winRate * avgWin - lossRate * -avgLoss) / -avgLoss : 0,
    maxWinStreak: maxWs, maxLossStreak: maxLs,
    profitableDays: wins.length, losingDays: losses.length,
    curve, events,
    ddAvg: mean(events.map((e) => e.depth)),
    ddDepth: mean(events.map((e) => e.ddSum / Math.max(1, e.trades))),   // average of each event's average depth
    ddMaxTrades: Math.max(0, ...events.map((e) => e.trades)),
    ddAvgDuration: mean(events.map((e) => e.days)),
    ddAvgToTrough: mean(events.map((e) => e.toTrough)),
    costs: sum(days.flatMap((d) => d.legs.map((l) => l.cost))),
  };
}

export type Stats = ReturnType<typeof stats>;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export { MONTHS };

export function yearly(days: Day[]) {
  const years = new Map<number, Day[]>();
  for (const d of days) {
    const y = Number(d.date.slice(0, 4));
    if (!years.has(y)) years.set(y, []);
    years.get(y)!.push(d);
  }
  const months: { key: string; pnl: number }[] = [];
  const rows = [...years.entries()].sort((a, b) => a[0] - b[0]).map(([y, ds]) => {
    const m = Array<number | null>(12).fill(null);
    for (const d of ds) { const i = Number(d.date.slice(5, 7)) - 1; m[i] = (m[i] ?? 0) + d.pnl; }
    m.forEach((v, i) => { if (v != null) months.push({ key: `${MONTHS[i]}, ${y}`, pnl: v }); });
    const { events } = drawdowns(ds);
    const w = events.reduce<DD | null>((a, e) => (!a || e.depth < a.depth ? e : a), null);
    const total = sum(ds.map((d) => d.pnl));
    return { year: y, months: m, total, mdd: w?.depth ?? 0, mddFrom: w?.from, mddTo: w?.trough, mddDays: w ? dayDiff(w.from, w.trough) : 0, rmdd: w && w.depth ? total / -w.depth : null };
  });
  const best = months.reduce<{ key: string; pnl: number } | null>((a, m) => (!a || m.pnl > a.pnl ? m : a), null);
  const worst = months.reduce<{ key: string; pnl: number } | null>((a, m) => (!a || m.pnl < a.pnl ? m : a), null);
  return { rows, best, worst, avgMonth: mean(months.map((m) => m.pnl)) };
}

export function histogram(values: number[], bins = 12) {
  if (!values.length) return [];
  const lo = Math.min(...values), hi = Math.max(...values);
  const w = (hi - lo) / bins || 1;
  const out = Array.from({ length: bins }, (_, i) => ({ from: lo + i * w, to: lo + (i + 1) * w, n: 0 }));
  for (const v of values) out[Math.min(bins - 1, Math.floor((v - lo) / w))].n += 1;
  return out;
}

/** Shuffle the daily P/L order many times; return the given percentile of max drawdown. */
export function monteCarlo(pnls: number[], runs = 10000, pct = 95) {
  const a = pnls.slice(), dds: number[] = [];
  for (let r = 0; r < runs; r++) {
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    dds.push(maxDD(a));
  }
  dds.sort((x, y) => y - x);            // least negative first
  return dds[Math.min(dds.length - 1, Math.floor((pct / 100) * dds.length))];
}

export const WEEKDAYS = [{ n: 1, l: "Mon" }, { n: 2, l: "Tue" }, { n: 3, l: "Wed" }, { n: 4, l: "Thu" }, { n: 5, l: "Fri" }];
