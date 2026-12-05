import { useMemo, useState, type ReactNode } from "react";
import type { EChartsOption } from "echarts";
import { hhmm, inr, type RunResult } from "../api";
import {
  applyFilters, defaultFilters, histogram, monteCarlo, MONTHS, stats, WEEKDAYS, yearly, type Day, type Filters,
} from "../analytics";
import { axis, EChart, fmtL } from "./charts";
import { useTheme } from "../theme";

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "yearly", label: "Year-wise Returns" },
  { id: "daily", label: "Daily Returns" },
  { id: "dist", label: "Trade-wise P&L distribution" },
  { id: "dd", label: "Drawdown Analysis" },
  { id: "log", label: "Trade Log" },
];

const RANGES = [{ l: "1M", d: 31 }, { l: "6M", d: 183 }, { l: "1Y", d: 366 }, { l: "Max", d: 0 }];

const fmtDate = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const fmtDT = (s: string | null) => (s ? `${fmtDate(s.slice(0, 10))}, ${hhmm(s)}` : "–");
const instr = (t: { expiry: string; strike: number; type: string }) =>
  `NIFTY ${new Date(t.expiry + "T00:00:00Z").toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" })} ${t.strike} ${t.type}`;

function Money({ v, capital, big, plain }: { v: number | null | undefined; capital?: number; big?: boolean; plain?: boolean }) {
  if (v == null || Number.isNaN(v)) return <span>–</span>;
  const tone = plain ? "text-text" : v > 0 ? "text-up" : v < 0 ? "text-down" : "text-text";
  return (
    <span className={`num ${tone}`}>
      <span className={big ? "text-[22px]" : ""} style={{ fontWeight: 500 }}>{v > 0 && !plain ? "+" : ""}₹{inr(Math.round(v))}</span>
      {capital ? <span className="ml-1 text-xs text-muted">({((100 * v) / capital).toFixed(2)}%)</span> : null}
    </span>
  );
}

function Metric({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div title={hint}>
      <div className="text-xs text-muted">{label}</div>
      <div className="mt-0.5 text-[15px]">{children}</div>
    </div>
  );
}

function Section({ id, title, right, children }: { id: string; title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <section id={`r-${id}`} className="card scroll-mt-28">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[19px] text-text" style={{ fontWeight: 600, letterSpacing: "-0.02em" }}>{title}</h2>
        {right}
      </div>
      {children}
    </section>
  );
}

function RangePick({ value, onChange }: { value: number; onChange: (d: number) => void }) {
  return (
    <div className="flex rounded-full border border-line bg-panel2 p-0.5 text-xs">
      {RANGES.map((r) => (
        <button key={r.l} onClick={() => onChange(r.d)}
          className={`rounded-full px-3 py-1 ${value === r.d ? "bg-panel text-text shadow-sm" : "text-muted hover:text-text"}`}>{r.l}</button>
      ))}
    </div>
  );
}

const lastN = <T extends { date: string }>(rows: T[], days: number) => {
  if (!days || !rows.length) return rows;
  const cut = new Date(Date.parse(rows.at(-1)!.date) - days * 86400000).toISOString().slice(0, 10);
  return rows.filter((r) => r.date >= cut);
};


// ---------------------------------------------------------------------------------------------
export default function ResultsView({ run, onReplay }: { run: RunResult; onReplay?: (date: string) => void }) {
  const [f, setF] = useState<Filters>(defaultFilters);
  const allDte = useMemo(() => [...new Set(run.trades.map((t) => t.dte))].sort((a, b) => a - b), [run]);
  const days = useMemo(() => applyFilters(run.trades, f), [run, f]);
  const s = useMemo(() => stats(days), [days]);
  const cap = f.capital || undefined;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[21px] text-text" style={{ fontWeight: 600, letterSpacing: "-0.02em" }}>
          Backtest Result <span className="text-muted">({fmtDate(run.strategy.period.start)} – {fmtDate(run.strategy.period.end)})</span>
        </h2>
        <button className="btn-ghost" onClick={() => downloadCsv(days)}>⤓ Download Trades</button>
      </div>

      <FilterBar f={f} setF={setF} allDte={allDte} />

      <div className="sticky top-0 z-10 -mx-1 border-b border-line bg-bg/95 px-1 backdrop-blur">
        <div className="flex gap-6 overflow-x-auto text-sm">
          {TABS.map((t) => (
            <a key={t.id} href={`#r-${t.id}`} className="whitespace-nowrap border-b-2 border-transparent py-3 text-ink2 hover:border-accent hover:text-accent"
              onClick={(e) => { e.preventDefault(); document.getElementById(`r-${t.id}`)?.scrollIntoView({ behavior: "smooth" }); }}>{t.label}</a>
          ))}
        </div>
      </div>

      {days.length === 0 ? <div className="card text-sm text-muted">No trades match these filters.</div> : (
        <>
          <Overview days={days} s={s} cap={cap} />
          <YearWise days={days} cap={cap} />
          <Daily days={days} s={s} cap={cap} />
          <Distribution days={days} />
          <Drawdown days={days} s={s} cap={cap} />
          <TradeLog days={days} onReplay={onReplay} />
        </>
      )}
      <p className="pb-4 text-center text-xs text-muted">Results are backtested on historical 1-minute data. They are simulations, not live trades.</p>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
function FilterBar({ f, setF, allDte }: { f: Filters; setF: (f: Filters) => void; allDte: number[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const chip = "inline-flex items-center gap-1.5 rounded-full border border-line bg-panel px-3 py-1.5 text-xs text-ink2 hover:border-line-input";
  const toggle = (k: string) => setOpen(open === k ? null : k);
  return (
    <div className="card flex flex-wrap items-center gap-2 py-3">
      <div className="relative">
        <button className={chip} onClick={() => toggle("wd")}>Weekdays{f.weekdays.length < 5 ? ` (${f.weekdays.length})` : ""} ▾</button>
        {open === "wd" && (
          <div className="absolute z-20 mt-1 w-40 rounded-[12px] border border-line bg-panel p-2 shadow-lg">
            {WEEKDAYS.map((w) => (
              <label key={w.n} className="flex items-center gap-2 px-2 py-1 text-sm">
                <input type="checkbox" checked={f.weekdays.includes(w.n)}
                  onChange={(e) => setF({ ...f, weekdays: e.target.checked ? [...f.weekdays, w.n] : f.weekdays.filter((x) => x !== w.n) })} />{w.l}
              </label>
            ))}
          </div>
        )}
      </div>
      <div className="relative">
        <button className={chip} onClick={() => toggle("dte")}>DTE{f.dte ? ` (${f.dte.join(", ")})` : ""} ▾</button>
        {open === "dte" && (
          <div className="absolute z-20 mt-1 w-48 rounded-[12px] border border-line bg-panel p-2 shadow-lg">
            <div className="px-2 pb-1 text-[11px] text-muted">Days to expiry (calendar)</div>
            {allDte.map((d) => (
              <label key={d} className="flex items-center gap-2 px-2 py-1 text-sm">
                <input type="checkbox" checked={!f.dte || f.dte.includes(d)}
                  onChange={(e) => {
                    const cur = f.dte ?? allDte;
                    const next = e.target.checked ? [...cur, d] : cur.filter((x) => x !== d);
                    setF({ ...f, dte: next.length === allDte.length ? null : next.sort((a, b) => a - b) });
                  }} />{d} {d === 0 ? "(expiry day)" : d === 1 ? "day" : "days"}
              </label>
            ))}
          </div>
        )}
      </div>
      <div className="relative">
        <button className={chip} onClick={() => toggle("vix")}>VIX Range ({f.vixMin} to {f.vixMax}) ▾</button>
        {open === "vix" && (
          <div className="absolute z-20 mt-1 flex w-56 items-center gap-2 rounded-[12px] border border-line bg-panel p-3 shadow-lg">
            <input type="number" className="input" value={f.vixMin} onChange={(e) => setF({ ...f, vixMin: Number(e.target.value) })} />
            <span className="text-muted">to</span>
            <input type="number" className="input" value={f.vixMax} onChange={(e) => setF({ ...f, vixMax: Number(e.target.value) })} />
          </div>
        )}
      </div>
      <span className="mx-1 h-5 w-px bg-line" />
      <label className={chip}>
        <input type="checkbox" checked={f.charges} onChange={(e) => setF({ ...f, charges: e.target.checked })} />
        <span title="Approximate STT, exchange, SEBI, stamp duty and GST at the rates in force on each date">Taxes & Charges</span>
      </label>
      <label className={chip}>
        <input type="checkbox" checked={f.brokerage} onChange={(e) => setF({ ...f, brokerage: e.target.checked })} />Brokerage ₹
        <input type="number" className="w-12 rounded border border-line px-1 text-xs" value={f.brokeragePerOrder}
          onChange={(e) => setF({ ...f, brokeragePerOrder: Number(e.target.value) })} />/order
      </label>
      <label className={chip}>
        <input type="checkbox" checked={f.slippage} onChange={(e) => setF({ ...f, slippage: e.target.checked })} />Slippage
        <input type="number" step="0.1" className="w-12 rounded border border-line px-1 text-xs" value={f.slippagePct}
          onChange={(e) => setF({ ...f, slippagePct: Number(e.target.value) })} />%
      </label>
      <span className="mx-1 h-5 w-px bg-line" />
      <label className={chip} title="Used only to show returns as a percentage">
        Capital ₹<input type="number" className="w-24 rounded border border-line px-1 text-xs" placeholder="optional" value={f.capital || ""}
          onChange={(e) => setF({ ...f, capital: Number(e.target.value) || 0 })} />
      </label>
      {JSON.stringify(f) !== JSON.stringify(defaultFilters) && (
        <button className="ml-auto text-xs link" onClick={() => setF(defaultFilters)}>Reset filters</button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
function Overview({ days, s, cap }: { days: Day[]; s: ReturnType<typeof stats>; cap?: number }) {
  const { c } = useTheme();
  const [range, setRange] = useState(0);
  const curve = useMemo(() => lastN(s.curve, range), [s, range]);
  const option = useMemo<EChartsOption>(() => ({
    grid: [{ left: 70, right: 16, top: 10, height: "58%" }, { left: 70, right: 16, top: "72%", bottom: 28 }],
    tooltip: { trigger: "axis", valueFormatter: (v: any) => `₹${inr(Math.round(v))}` },
    axisPointer: { link: [{ xAxisIndex: "all" }] },
    xAxis: [
      { type: "category", data: curve.map((p) => p.date), gridIndex: 0, ...axis(c), axisLabel: { show: false } },
      { type: "category", data: curve.map((p) => p.date), gridIndex: 1, ...axis(c), axisLabel: { color: c.muted, fontSize: 11, formatter: (v: string) => fmtDate(v).slice(3) } },
    ],
    yAxis: [
      { type: "value", gridIndex: 0, name: "Cumulative P&L", nameLocation: "middle", nameGap: 56, ...axis(c), axisLabel: { color: c.muted, fontSize: 11, formatter: (v: number) => fmtL(v) } },
      { type: "value", gridIndex: 1, name: "Drawdown", nameLocation: "middle", nameGap: 56, ...axis(c), axisLabel: { color: c.muted, fontSize: 11, formatter: (v: number) => fmtL(v) } },
    ],
    series: [
      { name: "Cumulative P&L", type: "line", data: curve.map((p) => p.equity), showSymbol: false, lineStyle: { width: 2, color: c.up }, itemStyle: { color: c.up }, areaStyle: { color: c.upArea } },
      { name: "Drawdown", type: "line", xAxisIndex: 1, yAxisIndex: 1, data: curve.map((p) => p.dd), showSymbol: false, lineStyle: { width: 1.5, color: c.down }, itemStyle: { color: c.down }, areaStyle: { color: c.downArea } },
    ],
  }), [curve, c]);

  return (
    <Section id="overview" title="Overview" right={<RangePick value={range} onChange={setRange} />}>
      <EChart option={option} height={430} />
      <div className="mt-5 grid grid-cols-2 gap-x-6 gap-y-5 border-t border-line pt-5 md:grid-cols-3 xl:grid-cols-6">
        <Metric label="Overall Profit"><Money v={s.total} capital={cap} big /></Metric>
        <Metric label="Sharpe ratio" hint="Mean daily P&L ÷ its standard deviation × √252, risk-free rate 0"><span className="num text-[22px]" style={{ fontWeight: 500 }}>{s.sharpe.toFixed(2)}</span></Metric>
        <Metric label="Sortino ratio" hint="Like Sharpe, but only losing days count as risk"><span className="num text-[22px]" style={{ fontWeight: 500 }}>{s.sortino.toFixed(2)}</span></Metric>
        <Metric label="R/MDD" hint="Average yearly profit ÷ max drawdown"><span className="num text-[22px]" style={{ fontWeight: 500 }}>{s.rmdd.toFixed(2)}</span></Metric>
        <Metric label="Annualised volatility" hint="Standard deviation of daily P&L × √252">
          {cap ? <span className="num text-[22px]" style={{ fontWeight: 500 }}>{((100 * s.volatility) / cap).toFixed(2)}%</span> : <Money v={s.volatility} plain big />}
        </Metric>
        <Metric label="Max drawdown"><Money v={s.mdd} capital={cap} big /></Metric>
      </div>
      <div className="mt-5">
        <div className="flex justify-between text-xs text-muted"><span>Win Rate</span><span>Loss Rate</span></div>
        <div className="num flex justify-between text-[22px]" style={{ fontWeight: 500 }}>
          <span className="text-up">{(100 * s.winRate).toFixed(2)}%</span><span className="text-down">{(100 * s.lossRate).toFixed(2)}%</span>
        </div>
        <div className="mt-1.5 flex h-2.5 gap-1 overflow-hidden rounded-full">
          <div className="rounded-full bg-up" style={{ width: `${100 * s.winRate}%` }} />
          <div className="flex-1 rounded-full bg-down" />
        </div>
      </div>
      <div className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-3 xl:grid-cols-6">
        <Metric label="Avg Profit on Winning Trades"><Money v={s.avgWin} capital={cap} /></Metric>
        <Metric label="Avg Loss on Losing Trades"><Money v={s.avgLoss} capital={cap} /></Metric>
        <Metric label="Max Profit in Single Trade"><Money v={s.maxWin} capital={cap} /></Metric>
        <Metric label="Max Loss in Single Trade"><Money v={s.maxLoss} capital={cap} /></Metric>
        <Metric label="Avg Profit per trade"><Money v={s.avg} capital={cap} /></Metric>
        <Metric label="Reward to risk ratio" hint="Avg win ÷ avg loss"><span className="num">{s.rewardRisk.toFixed(2)}</span></Metric>
        <Metric label="Profit factor" hint="Total of winning trades ÷ total of losing trades"><span className="num">{s.profitFactor.toFixed(2)}</span></Metric>
        <Metric label="Expectancy ratio" hint="(Win rate × avg win − loss rate × avg loss) ÷ avg loss"><span className="num">{s.expectancy.toFixed(2)}</span></Metric>
        <Metric label="No. of Entries" hint="Trading days with at least one trade"><span className="num">{s.n}</span></Metric>
        <Metric label="Max Win Streak (trades)"><span className="num">{s.maxWinStreak}</span></Metric>
        <Metric label="Max Losing Streak (trades)"><span className="num">{s.maxLossStreak}</span></Metric>
        <Metric label="Legs traded"><span className="num">{s.legs}</span>{s.costs ? <span className="ml-2 text-xs text-muted">costs ₹{inr(Math.round(s.costs))}</span> : null}</Metric>
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------------------------------------
function YearWise({ days, cap }: { days: Day[]; cap?: number }) {
  const y = useMemo(() => yearly(days), [days]);
  const max = Math.max(1, ...y.rows.flatMap((r) => r.months.map((v) => Math.abs(v ?? 0))));
  return (
    <Section id="yearly" title="Year-wise Returns">
      <div className="mb-5 grid grid-cols-1 gap-6 md:grid-cols-3">
        <Metric label="Best Month"><Money v={y.best?.pnl} capital={cap} big /> <span className="text-xs text-muted">({y.best?.key})</span></Metric>
        <Metric label="Worst Month"><Money v={y.worst?.pnl} capital={cap} big /> <span className="text-xs text-muted">({y.worst?.key})</span></Metric>
        <Metric label="Avg monthly result"><Money v={y.avgMonth} capital={cap} big /></Metric>
      </div>
      <div className="overflow-x-auto">
        <table className="num w-full min-w-[1100px] border-separate border-spacing-[3px] text-xs">
          <thead>
            <tr className="text-muted">
              <th className="px-2 py-2 text-left font-normal">Year</th>
              {MONTHS.map((m) => <th key={m} className="px-2 py-2 text-right font-normal">{m}</th>)}
              <th className="px-2 py-2 text-right font-normal">Total</th><th className="px-2 py-2 text-right font-normal">Max Drawdown</th>
              <th className="px-2 py-2 text-right font-normal">Days for MDD</th><th className="px-2 py-2 text-right font-normal">R/MDD (Yearly)</th>
            </tr>
          </thead>
          <tbody>
            {y.rows.map((r) => (
              <tr key={r.year}>
                <td className="px-2 py-2 text-text">{r.year}</td>
                {r.months.map((v, i) => (
                  <td key={i} className="rounded-[6px] px-2 py-2 text-right" style={{
                    background: v == null ? "var(--panel2)" : `color-mix(in srgb, var(${v >= 0 ? "--up" : "--down"}) ${Math.round(8 + 34 * Math.abs(v) / max)}%, var(--panel))`,
                  }}>
                    {v == null ? <span className="text-muted">0</span> : <>{inr(Math.round(v))}{cap ? <div className="text-[10px] text-muted">({((100 * v) / cap).toFixed(2)}%)</div> : null}</>}
                  </td>
                ))}
                <td className={`px-2 py-2 text-right ${r.total >= 0 ? "text-up" : "text-down"}`}>{inr(Math.round(r.total))}</td>
                <td className="px-2 py-2 text-right text-down">{inr(Math.round(r.mdd))}</td>
                <td className="px-2 py-2 text-right">{r.mddDays}{r.mddFrom ? <div className="text-[10px] text-muted">[{r.mddFrom} to {r.mddTo}]</div> : null}</td>
                <td className="px-2 py-2 text-right">{r.rmdd == null ? "–" : r.rmdd.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------------------------------------
function Daily({ days, s, cap }: { days: Day[]; s: ReturnType<typeof stats>; cap?: number }) {
  const { c } = useTheme();
  const [range, setRange] = useState(0);
  const rows = useMemo(() => lastN(days, range), [days, range]);
  const option = useMemo<EChartsOption>(() => ({
    grid: { left: 70, right: 16, top: 16, bottom: 28 },
    tooltip: { trigger: "axis", valueFormatter: (v: any) => `₹${inr(Math.round(v))}` },
    xAxis: { type: "category", data: rows.map((d) => d.date), ...axis(c), axisLabel: { color: c.muted, fontSize: 11, formatter: (v: string) => fmtDate(v).slice(3) } },
    yAxis: { type: "value", ...axis(c), axisLabel: { color: c.muted, fontSize: 11, formatter: (v: number) => fmtL(v) } },
    series: [{
      type: "bar", data: rows.map((d) => ({ value: d.pnl, itemStyle: { color: d.pnl >= 0 ? c.up : c.downBar } })), barMaxWidth: 6,
      markLine: {
        symbol: "none", silent: true, lineStyle: { type: "dashed" },
        data: [
          { yAxis: s.avgWin, label: { formatter: `Avg. Profit ₹${inr(Math.round(s.avgWin))}`, position: "insideStartTop", color: c.up, fontSize: 10 }, lineStyle: { color: c.up } },
          { yAxis: s.avgLoss, label: { formatter: `Avg. Loss ₹${inr(Math.round(s.avgLoss))}`, position: "insideStartBottom", color: c.down, fontSize: 10 }, lineStyle: { color: c.down } },
        ],
      },
    }],
  }), [rows, s, c]);
  return (
    <Section id="daily" title="Daily Returns" right={<RangePick value={range} onChange={setRange} />}>
      <div className="mb-4 grid grid-cols-2 gap-6 md:grid-cols-4">
        <Metric label="Max profit in a single day"><Money v={s.bestDay?.pnl} capital={cap} big /> <span className="text-xs text-muted">({s.bestDay && fmtDate(s.bestDay.date)})</span></Metric>
        <Metric label="Max loss in a single day"><Money v={s.worstDay?.pnl} capital={cap} big /> <span className="text-xs text-muted">({s.worstDay && fmtDate(s.worstDay.date)})</span></Metric>
        <Metric label="Profitable days"><span className="num text-[22px] text-up" style={{ fontWeight: 500 }}>{s.profitableDays}</span></Metric>
        <Metric label="Losing days"><span className="num text-[22px] text-text" style={{ fontWeight: 500 }}>{s.losingDays}</span></Metric>
      </div>
      <EChart option={option} height={300} />
    </Section>
  );
}

// ---------------------------------------------------------------------------------------------
function Distribution({ days }: { days: Day[] }) {
  const { c } = useTheme();
  const h = useMemo(() => histogram(days.map((d) => d.pnl), 14), [days]);
  const option = useMemo<EChartsOption>(() => ({
    grid: { left: 50, right: 16, top: 16, bottom: 40 },
    tooltip: { formatter: (p: any) => `₹${inr(Math.round(h[p.dataIndex].from))} to ₹${inr(Math.round(h[p.dataIndex].to))}<br/><b>${p.value} trades</b>` },
    xAxis: { type: "category", data: h.map((b) => fmtL((b.from + b.to) / 2)), ...axis(c) },
    yAxis: { type: "value", name: "Trades", ...axis(c) },
    series: [{ type: "bar", barCategoryGap: "6%", data: h.map((b) => ({ value: b.n, itemStyle: { color: (b.from + b.to) / 2 >= 0 ? c.up : c.downBar, borderRadius: [4, 4, 0, 0] } })) }],
  }), [h, c]);
  return <Section id="dist" title="Trade-wise P&L distribution"><EChart option={option} height={300} /></Section>;
}

// ---------------------------------------------------------------------------------------------
function Drawdown({ days, s, cap }: { days: Day[]; s: ReturnType<typeof stats>; cap?: number }) {
  const [mc, setMc] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [showWorst, setShowWorst] = useState(false);
  const w = s.worst;
  const worst = [...s.events].sort((a, b) => a.depth - b.depth).slice(0, 10);
  return (
    <Section id="dd" title="Drawdown Analysis">
      <div className="grid grid-cols-2 gap-x-6 gap-y-5 md:grid-cols-4">
        <Metric label="Max Drawdown"><Money v={s.mdd} capital={cap} big /></Metric>
        <Metric label="Average drawdown" hint="Average depth of all drawdown events"><Money v={s.ddAvg} capital={cap} big /></Metric>
        <Metric label="Average depth" hint="For each drawdown event, the average distance below the previous high; then averaged over events"><Money v={s.ddDepth} capital={cap} big /></Metric>
        <Metric label="Duration of Max Drawdown" hint="Calendar days from the high to the lowest point">
          <span className="num text-[22px]" style={{ fontWeight: 500 }}>{w ? Math.round((Date.parse(w.trough) - Date.parse(w.from)) / 86400000) : 0}</span>
          {w && <span className="ml-1 text-xs text-muted">[{fmtDate(w.from)} – {fmtDate(w.trough)}]</span>}
        </Metric>
        <Metric label="Max trades in any Drawdown"><span className="num">{s.ddMaxTrades}</span></Metric>
        <Metric label="No. of Drawdown events"><span className="num">{s.events.length}</span></Metric>
        <Metric label="Average duration"><span className="num">{Math.round(s.ddAvgDuration)} days</span></Metric>
        <Metric label="Average time to trough"><span className="num">{Math.round(s.ddAvgToTrough)} days</span></Metric>
        <Metric label="Recovery time" hint="Days from the lowest point of the max drawdown back to the previous high">
          <span className="num">{w ? (w.recovery == null ? "not yet recovered" : `${w.recovery} days`) : "–"}</span>
        </Metric>
        <Metric label="R/MDD"><span className="num">{s.rmdd.toFixed(2)}</span></Metric>
      </div>
      <div className="mt-6 rounded-[12px] bg-panel2 p-4">
        <div className="text-sm text-text" style={{ fontWeight: 600 }}>Curve fitting check: Monte Carlo drawdown</div>
        <div className="mt-1 text-xs text-muted">Shuffles the order of the daily results 10,000 times and reports the drawdown that 95% of the shuffled paths stay above.</div>
        <div className="mt-3 flex flex-wrap items-center gap-6">
          <button className="btn-primary" disabled={busy} onClick={() => {
            setBusy(true);
            setTimeout(() => { setMc(monteCarlo(days.map((d) => d.pnl), 10000, 95)); setBusy(false); }, 30);
          }}>{busy ? "Running…" : "Run 10000 Simulations"}</button>
          <Metric label="Monte Carlo 95th percentile Drawdown">{mc == null ? "–" : <Money v={mc} capital={cap} />}</Metric>
          <Metric label="Historical Max Drawdown"><Money v={s.mdd} capital={cap} /></Metric>
        </div>
      </div>
      <button className="mt-4 text-sm link" onClick={() => setShowWorst(!showWorst)}>Worst drawdown events {showWorst ? "▴" : "▾"}</button>
      {showWorst && (
        <table className="num mt-2 w-full text-xs">
          <thead className="text-muted"><tr><th className="py-1.5 text-left font-normal">From (high)</th><th className="text-left font-normal">Lowest point</th><th className="text-left font-normal">Recovered</th><th className="text-right font-normal">Depth</th><th className="text-right font-normal">Days to trough</th><th className="text-right font-normal">Recovery days</th><th className="text-right font-normal">Trades</th></tr></thead>
          <tbody>
            {worst.map((e) => (
              <tr key={e.from} className="border-t border-line">
                <td className="py-1.5">{fmtDate(e.from)}</td><td>{fmtDate(e.trough)}</td><td>{e.to ? fmtDate(e.to) : "not yet"}</td>
                <td className="text-right text-down">₹{inr(Math.round(e.depth))}</td><td className="text-right">{e.toTrough}</td>
                <td className="text-right">{e.recovery ?? "–"}</td><td className="text-right">{e.trades}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------------------------------------
function TradeLog({ days, onReplay }: { days: Day[]; onReplay?: (d: string) => void }) {
  const [sortBy, setSortBy] = useState<"date" | "pnl">("date");
  const [asc, setAsc] = useState(true);
  const [rows, setRows] = useState(10);
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<Set<string>>(new Set([days[0]?.date]));
  const sorted = useMemo(() => {
    const a = [...days].map((d, i) => ({ d, n: i + 1 }));
    a.sort((x, y) => (sortBy === "date" ? x.d.date.localeCompare(y.d.date) : x.d.pnl - y.d.pnl) * (asc ? 1 : -1));
    return a;
  }, [days, sortBy, asc]);
  const pages = Math.max(1, Math.ceil(sorted.length / rows));
  const pg = Math.min(page, pages - 1);
  const view = sorted.slice(pg * rows, pg * rows + rows);
  const toggle = (d: string) => { const n = new Set(open); n.has(d) ? n.delete(d) : n.add(d); setOpen(n); };

  return (
    <Section id="log" title="Trade log" right={<button className="btn-ghost" onClick={() => downloadCsv(days)}>⤓ Export CSV</button>}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2">
          <select className="input w-auto py-1 text-xs" value={sortBy} onChange={(e) => setSortBy(e.target.value as "date" | "pnl")}>
            <option value="date">Entry date</option><option value="pnl">P/L</option>
          </select>
          <div className="flex rounded-full border border-line bg-panel2 p-0.5">
            {[true, false].map((v) => (
              <button key={String(v)} onClick={() => setAsc(v)} className={`rounded-full px-3 py-1 ${asc === v ? "bg-panel text-text shadow-sm" : "text-muted"}`}>{v ? "Asc" : "Desc"}</button>
            ))}
          </div>
        </div>
        <label className="flex items-center gap-2 text-muted">Rows
          <select className="input w-auto py-1 text-xs" value={rows} onChange={(e) => { setRows(Number(e.target.value)); setPage(0); }}>
            {[5, 10, 25, 50, 100].map((n) => <option key={n}>{n}</option>)}
          </select>
        </label>
      </div>
      <div className="overflow-x-auto rounded-[12px] border border-line">
        <table className="num w-full text-xs">
          <thead className="bg-panel2 text-muted">
            <tr><th className="w-16 px-3 py-2.5 text-left font-normal">Trade</th><th className="px-3 text-left font-normal">Entry</th><th className="px-3 text-left font-normal">Exit</th><th className="px-3 text-right font-normal">VIX</th><th className="px-3 text-right font-normal">DTE</th><th className="px-3 text-right font-normal">Total P/L</th><th className="w-20" /></tr>
          </thead>
          <tbody>
            {view.map(({ d, n }) => (
              <FragmentRow key={d.date} d={d} n={n} open={open.has(d.date)} onToggle={() => toggle(d.date)} onReplay={onReplay} />
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex items-center justify-between text-xs text-muted">
        <span>Showing {pg * rows + 1}–{Math.min(sorted.length, pg * rows + rows)} of {sorted.length} trades</span>
        <div className="flex items-center gap-1">
          <button className="btn-ghost px-3 py-1 text-xs" disabled={pg === 0} onClick={() => setPage(pg - 1)}>Previous</button>
          <span className="px-2">Page {pg + 1} of {pages}</span>
          <button className="btn-ghost px-3 py-1 text-xs" disabled={pg >= pages - 1} onClick={() => setPage(pg + 1)}>Next</button>
        </div>
      </div>
    </Section>
  );
}

function FragmentRow({ d, n, open, onToggle, onReplay }: { d: Day; n: number; open: boolean; onToggle: () => void; onReplay?: (d: string) => void }) {
  return (
    <>
      <tr className="cursor-pointer border-t border-line hover:bg-panel2" onClick={onToggle}>
        <td className="px-3 py-2.5 text-ink2">{open ? "▾" : "▸"} {n}</td>
        <td className="px-3">{fmtDT(d.first)}</td>
        <td className="px-3">{fmtDT(d.last)}</td>
        <td className="px-3 text-right">{d.vix?.toFixed(2) ?? "–"}</td>
        <td className="px-3 text-right">{d.dte}</td>
        <td className={`px-3 text-right ${d.pnl >= 0 ? "text-up" : "text-down"}`}>{d.pnl >= 0 ? "+" : ""}₹{inr(d.pnl, 2)}</td>
        <td className="px-3 text-right">{onReplay && <button className="link" onClick={(e) => { e.stopPropagation(); onReplay(d.date); }}>replay</button>}</td>
      </tr>
      {open && (
        <tr className="bg-panel2/60">
          <td colSpan={7} className="px-3 pb-3 pt-1">
            <table className="w-full text-xs">
              <thead className="text-muted">
                <tr><th className="py-1.5 text-left font-normal">Legs ({d.legs.length})</th><th className="text-left font-normal">Entry</th><th className="text-left font-normal">Exit</th><th className="text-left font-normal">Instrument</th><th className="text-right font-normal">Quantity</th><th className="text-right font-normal">Entry Price</th><th className="text-right font-normal">Exit Price</th><th className="text-left font-normal pl-4">Exit reason</th><th className="text-right font-normal">P/L</th></tr>
              </thead>
              <tbody>
                {d.legs.map((l, i) => (
                  <tr key={i} className="border-t border-line/70">
                    <td className="py-1.5">{n}.{i + 1}</td>
                    <td>{fmtDT(l.entry_time)}</td><td>{fmtDT(l.exit_time)}</td>
                    <td className="text-text" style={{ fontWeight: 500 }}>{instr(l)}</td>
                    <td className="text-right">{l.qty}</td>
                    <td className="text-right"><span className="mr-1.5 rounded bg-down/10 px-1 text-[10px] text-down">S</span>{l.entry?.toFixed(2)}</td>
                    <td className="text-right"><span className="mr-1.5 rounded bg-up/10 px-1 text-[10px] text-up">B</span>{l.exit?.toFixed(2)}</td>
                    <td className="pl-4 text-ink2">{l.reason === "SQUARE_OFF" ? "Square-off" : l.reason === "TGT" ? "Target" : l.reason}</td>
                    <td className={`text-right ${l.net >= 0 ? "text-up" : "text-down"}`}>{l.net >= 0 ? "+" : ""}₹{inr(l.net, 2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </td>
        </tr>
      )}
    </>
  );
}

function downloadCsv(days: Day[]) {
  const head = ["Trade", "Leg", "Entry Date", "Entry Time", "Exit Date", "Exit Time", "Instrument", "Type", "Strike", "B/S", "Qty", "Entry Price", "Exit Price", "Exit Reason", "VIX", "DTE", "Gross P/L", "Costs", "Net P/L"];
  const lines = [head.join(",")];
  days.forEach((d, i) => d.legs.forEach((l, j) => lines.push([
    i + 1, `${i + 1}.${j + 1}`, l.entry_time.slice(0, 10), hhmm(l.entry_time), l.exit_time?.slice(0, 10) ?? "", hhmm(l.exit_time),
    instr(l), l.type, l.strike, "Sell", l.qty, l.entry, l.exit, l.reason, l.vix ?? "", l.dte, l.pnl, l.cost.toFixed(2), l.net.toFixed(2),
  ].join(","))));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
  a.download = "trades.csv";
  a.click();
  URL.revokeObjectURL(a.href);
}
