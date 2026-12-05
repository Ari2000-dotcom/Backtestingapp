import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { EChartsOption } from "echarts";
import { api, type SweepRow, type SweepStatus } from "../api";
import type { Nav } from "../App";
import { EChart, fmtL } from "../components/charts";
import { ErrorBox, PageHeader } from "../components/ui";
import { useTheme } from "../theme";

const PARAMS = [
  { key: "sl_pct", label: "Stop loss %", def: "50, 75, 100, 125, 150" },
  { key: "tgt_pct", label: "Target %", def: "30, 40, 50, 60, 70" },
  { key: "on_sl", label: "Max re-entries after SL", def: "" },
  { key: "on_tgt", label: "Max re-entries after target", def: "" },
  { key: "entry_time", label: "Entry time", def: "" },
] as const;

const LABEL: Record<string, string> = Object.fromEntries(PARAMS.map((p) => [p.key, p.label]));

const METRICS = [
  { key: "total_pnl", label: "Total P/L" },
  { key: "max_drawdown", label: "Max drawdown" },
  { key: "return_to_dd", label: "Return / DD" },
  { key: "win_rate", label: "Win rate %" },
] as const;

type MetricKey = (typeof METRICS)[number]["key"];

const isMoney = (m: MetricKey) => m === "total_pnl" || m === "max_drawdown";
const fmtMetric = (m: MetricKey, v: number | null) => (v == null ? "–" : isMoney(m) ? `₹${fmtL(v)}` : String(v));
// every metric is "higher is better" (drawdown is negative, so closer to zero is higher)
const score = (r: SweepRow, m: MetricKey) => (r[m] as number | null) ?? -Infinity;

export default function OptimizerPage({ nav }: { nav: Nav }) {
  const qc = useQueryClient();
  const strategies = useQuery({ queryKey: ["strategies"], queryFn: api.strategies });
  const [name, setName] = useState("");
  const [grid, setGrid] = useState<Record<string, string>>(Object.fromEntries(PARAMS.map((p) => [p.key, p.def])));
  const [sweepId, setSweepId] = useState<string | null>(null);
  const [metric, setMetric] = useState<MetricKey>("total_pnl");

  const base = strategies.data?.find((s) => s.name === name) ?? strategies.data?.find((s) => !s.error);
  const parsed = useMemo(() => {
    const g: Record<string, (string | number)[]> = {};
    for (const p of PARAMS) {
      const vals = grid[p.key].split(",").map((v) => v.trim()).filter(Boolean);
      if (vals.length) g[p.key] = p.key === "entry_time" ? vals : vals.map(Number);
    }
    return g;
  }, [grid]);
  const total = Object.values(parsed).reduce((a, v) => a * v.length, 1);
  const bad = Object.entries(parsed).find(([k, v]) => k !== "entry_time" && v.some((x) => Number.isNaN(x)));

  const start = useMutation({ mutationFn: () => api.startSweep(base!, parsed), onSuccess: (r) => setSweepId(r.sweep_id) });
  const status = useQuery({
    queryKey: ["sweep", sweepId], queryFn: () => api.sweep(sweepId!), enabled: !!sweepId,
    refetchInterval: (q) => (q.state.data?.status === "running" ? 700 : false),
  });
  const st = status.data;

  // "open" re-runs the chosen combination (milliseconds), saves it as a run, and shows it on Results
  const open = useMutation({
    mutationFn: (r: SweepRow) => api.run(r.strategy),
    onSuccess: (res) => {
      qc.setQueryData(["run", res.run_id], res);
      qc.invalidateQueries({ queryKey: ["runs"] });
      if (res.run_id) { nav.setRunId(res.run_id); nav.go("results"); }
    },
  });

  return (
    <div>
      <PageHeader title="Optimizer" sub="Run every combination of the values below and compare them. Open any combination to see its full results."
        right={
          <div className="flex items-center gap-2">
            <select className="input w-72" value={base?.name ?? ""} onChange={(e) => setName(e.target.value)}>
              {strategies.data?.filter((s) => !s.error).map((s) => <option key={s.name}>{s.name}</option>)}
            </select>
            <button className="btn-primary" disabled={!base || total < 1 || !!bad || start.isPending || st?.status === "running"} onClick={() => start.mutate()}>
              ▶ Run {total} combinations
            </button>
          </div>
        } />
      <div className="space-y-5 px-8 py-6">
        <ErrorBox error={start.error || status.error || open.error || (st?.error ? new Error(st.error) : null) || (bad ? new Error(`${LABEL[bad[0]]}: values must be numbers`) : null)} />
        <section className="card grid grid-cols-1 gap-4 md:grid-cols-5">
          {PARAMS.map((p) => (
            <label key={p.key} className="block">
              <span className="label">{p.label}</span>
              <input className="input" placeholder={p.key === "entry_time" ? "09:20, 09:30" : "keep strategy value"} value={grid[p.key]}
                onChange={(e) => setGrid({ ...grid, [p.key]: e.target.value })} />
            </label>
          ))}
          <div className="text-xs text-muted md:col-span-5">Comma-separated values. Empty = keep the strategy's own value. Period, legs and the other settings come from the selected strategy.</div>
        </section>

        {st && (
          <section className="card">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div className="h2">{st.status === "running" ? `Running ${st.done} / ${st.total}…` : `${st.total} combinations in ${st.elapsed}s`}</div>
              <div className="flex gap-1">
                {METRICS.map((m) => (
                  <button key={m.key} onClick={() => setMetric(m.key)} className={`rounded-full px-3 py-1 text-xs ${metric === m.key ? "bg-text text-panel" : "text-ink2 hover:bg-panel2"}`}>{m.label}</button>
                ))}
              </div>
            </div>
            <div className="mb-5 h-1 overflow-hidden rounded bg-panel2"><div className="h-full bg-accent transition-all" style={{ width: `${(100 * st.done) / st.total}%` }} /></div>
            <Heatmap st={st} metric={metric} onOpen={(r) => open.mutate(r)} />
            <ResultTable st={st} metric={metric} onOpen={(r) => open.mutate(r)} opening={open.isPending} />
          </section>
        )}
      </div>
    </div>
  );
}

function Heatmap({ st, metric, onOpen }: { st: SweepStatus; metric: MetricKey; onOpen: (r: SweepRow) => void }) {
  const { c } = useTheme();
  const varying = Object.keys(st.grid).filter((k) => st.grid[k].length > 1);
  const [xk, setXk] = useState<string>(varying[0] ?? "");
  const [yk, setYk] = useState<string>(varying[1] ?? "");
  // for every parameter that is not on an axis: "best" or one fixed value
  const [slice, setSlice] = useState<Record<string, string>>({});

  useEffect(() => {          // a new sweep may vary different parameters
    setXk(varying[0] ?? ""); setYk(varying[1] ?? ""); setSlice({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st.id]);

  const others = varying.filter((k) => k !== xk && k !== yk);

  const cells = useMemo(() => {
    if (!xk || !st.results.length) return null;
    const xs = st.grid[xk].map(String);
    const ys = yk ? st.grid[yk].map(String) : ["all"];
    const best = new Map<string, SweepRow>();
    for (const r of st.results) {
      if (others.some((k) => slice[k] && slice[k] !== "best" && r.params[k] !== slice[k])) continue;
      const key = `${r.params[xk]}|${yk ? r.params[yk] : "all"}`;
      const cur = best.get(key);
      if (!cur || score(r, metric) > score(cur, metric)) best.set(key, r);
    }
    const data = [...best.entries()].map(([key, r]) => {
      const [x, y] = key.split("|");
      return { value: [xs.indexOf(x), ys.indexOf(y), (r[metric] as number) ?? 0], row: r };
    });
    return { xs, ys, data };
  }, [st, metric, xk, yk, slice, others.join()]);

  const option = useMemo<EChartsOption | null>(() => {
    if (!cells || !cells.data.length) return null;
    const vals = cells.data.map((d) => d.value[2]);
    const axis = (name: string, data: string[], gap: number) => ({
      type: "category" as const, data, name, nameLocation: "middle" as const, nameGap: gap,
      axisLine: { lineStyle: { color: c.line } }, axisTick: { show: false },
      axisLabel: { color: c.muted, fontSize: 12 }, nameTextStyle: { color: c.muted, fontSize: 12 },
    });
    return {
      tooltip: {
        formatter: (p: any) => {
          const r: SweepRow = p.data.row;
          const lines = Object.entries(r.params).map(([k, v]) => `${LABEL[k] ?? k}: <b>${v}</b>`).join("<br/>");
          return `${lines}<br/><br/>Total P/L ₹${fmtL(r.total_pnl)} · Max DD ₹${fmtL(r.max_drawdown)}<br/>Return/DD ${r.return_to_dd ?? "–"} · Win ${r.win_rate}%<br/><span style="color:${c.accent}">Click to open</span>`;
        },
      },
      grid: { left: 80, right: 110, top: 10, bottom: 50 },
      xAxis: axis(LABEL[xk] ?? xk, cells.xs, 32),
      yAxis: axis(yk ? LABEL[yk] ?? yk : "", cells.ys, 56),
      visualMap: {
        dimension: 2, min: Math.min(...vals), max: Math.max(...vals), calculable: true,
        orient: "vertical", right: 0, top: "center", itemHeight: 160, itemWidth: 12,
        formatter: (v: any) => (isMoney(metric) ? fmtL(Number(v)) : Number(v).toFixed(1)),
        inRange: { color: c.heat },
        textStyle: { color: c.muted, fontSize: 11 },
      },
      series: [{
        type: "heatmap", data: cells.data,
        itemStyle: { borderColor: c.panel, borderWidth: 3, borderRadius: 6 },
        emphasis: { itemStyle: { borderColor: c.accent, borderWidth: 2 } },
        label: {
          show: true, fontSize: cells.xs.length > 12 ? 10 : 12, color: c.heatText, fontWeight: 500,
          formatter: (p: any) => (isMoney(metric) ? fmtL(p.data.value[2]) : String(p.data.value[2])),
        },
      }],
    };
  }, [cells, metric, xk, yk, c]);

  if (!varying.length) return <div className="text-sm text-muted">Only one combination — see the table below.</div>;
  const sel = "input w-auto py-1 text-xs";
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-ink2">
        <label className="flex items-center gap-2">X axis
          <select className={sel} value={xk} onChange={(e) => { const v = e.target.value; if (v === yk) setYk(xk); setXk(v); }}>
            {varying.map((k) => <option key={k} value={k}>{LABEL[k] ?? k}</option>)}
          </select>
        </label>
        {varying.length > 1 && (
          <label className="flex items-center gap-2">Y axis
            <select className={sel} value={yk} onChange={(e) => { const v = e.target.value; if (v === xk) setXk(yk); setYk(v); }}>
              {varying.map((k) => <option key={k} value={k}>{LABEL[k] ?? k}</option>)}
            </select>
          </label>
        )}
        {others.map((k) => (
          <label key={k} className="flex items-center gap-2">{LABEL[k] ?? k}
            <select className={sel} value={slice[k] ?? "best"} onChange={(e) => setSlice({ ...slice, [k]: e.target.value })}>
              <option value="best">Best</option>
              {st.grid[k].map((v) => <option key={String(v)} value={String(v)}>{String(v)}</option>)}
            </select>
          </label>
        ))}
      </div>
      {others.length > 0 && (
        <div className="mb-2 text-xs text-muted">
          Each cell shows one combination: {others.map((k) => (slice[k] && slice[k] !== "best" ? `${LABEL[k]} = ${slice[k]}` : `the best ${LABEL[k]}`)).join(", ")}. Hover a cell to see all its settings.
        </div>
      )}
      {option && <EChart option={option} height={Math.max(260, 56 * (cells?.ys.length ?? 1) + 80)} onClick={(p: any) => onOpen(p.data.row)} />}
    </div>
  );
}

function ResultTable({ st, metric, onOpen, opening }: { st: SweepStatus; metric: MetricKey; onOpen: (r: SweepRow) => void; opening: boolean }) {
  const rows = useMemo(() => [...st.results].sort((a, b) => score(b, metric) - score(a, metric)), [st, metric]);
  const keys = Object.keys(st.grid);
  return (
    <div className="mt-6">
      <div className="h2 mb-2">Top 50 by {METRICS.find((m) => m.key === metric)?.label}</div>
      <table className="num w-full text-xs">
        <thead className="text-muted"><tr>{keys.map((k) => <th key={k} className="py-1.5 text-left font-normal">{LABEL[k] ?? k}</th>)}<th className="text-right font-normal">Total P/L</th><th className="text-right font-normal">Max DD</th><th className="text-right font-normal">Return/DD</th><th className="text-right font-normal">Win %</th><th /></tr></thead>
        <tbody>
          {rows.slice(0, 50).map((r) => (
            <tr key={r.id} className="border-t border-line hover:bg-panel2">
              {keys.map((k) => <td key={k} className="py-1.5">{r.params[k]}</td>)}
              <td className={`text-right ${r.total_pnl >= 0 ? "text-up" : "text-down"}`}>₹{fmtL(r.total_pnl)}</td>
              <td className="text-right text-down">₹{fmtL(r.max_drawdown)}</td>
              <td className="text-right">{r.return_to_dd ?? "–"}</td>
              <td className="text-right">{r.win_rate}</td>
              <td className="text-right"><button className="link" disabled={opening} onClick={() => onOpen(r)}>open</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
