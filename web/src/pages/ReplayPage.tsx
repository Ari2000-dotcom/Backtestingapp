import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, hhmm, inr } from "../api";
import type { Nav } from "../App";
import { CandleChart } from "../components/charts";
import { RunPicker } from "./ResultsPage";
import { Empty, ErrorBox, PageHeader } from "../components/ui";

export default function ReplayPage({ nav }: { nav: Nav }) {
  const run = useQuery({ queryKey: ["run", nav.runId], queryFn: () => api.getRun(nav.runId!), enabled: !!nav.runId });
  const days = useMemo(() => [...new Set(run.data?.trades.map((t) => t.date) ?? [])], [run.data]);
  const day = nav.day && days.includes(nav.day) ? nav.day : days[0];
  const rep = useQuery({ queryKey: ["day", nav.runId, day], queryFn: () => api.day(nav.runId!, day!), enabled: !!nav.runId && !!day });
  const idx = days.indexOf(day ?? "");
  const dayPnl = rep.data?.series.flatMap((x) => x.trades).reduce((a, t) => a + (t.pnl ?? 0), 0);

  return (
    <div>
      <PageHeader title="Day replay" sub={rep.data ? <>Expiry {rep.data.expiry} · day P/L <span className={(dayPnl ?? 0) >= 0 ? "text-up" : "text-down"}>₹{inr(dayPnl)}</span></> : "Every contract traded that day, with entries, exits and SL/target lines"}
        right={
          <div className="flex items-center gap-2">
            <RunPicker nav={nav} />
            <button className="btn-ghost" disabled={idx <= 0} onClick={() => nav.setDay(days[idx - 1])}>◀</button>
            <select className="input w-36" value={day ?? ""} onChange={(e) => nav.setDay(e.target.value)}>
              {days.map((d) => <option key={d}>{d}</option>)}
            </select>
            <button className="btn-ghost" disabled={idx < 0 || idx >= days.length - 1} onClick={() => nav.setDay(days[idx + 1])}>▶</button>
          </div>
        } />
      <div className="space-y-5 px-8 py-6">
        <ErrorBox error={run.error || rep.error} />
        {!nav.runId && <Empty>Run a strategy first.</Empty>}
        {rep.isLoading && <Empty>Loading day…</Empty>}
        <div className="grid grid-cols-1 gap-5 2xl:grid-cols-2">
          {rep.data?.series.map((x) => {
            const pnl = x.trades.reduce((a, t) => a + (t.pnl ?? 0), 0);
            return (
              <section key={`${x.type}${x.strike}`} className="card">
                <div className="mb-2 flex items-center justify-between">
                  <div className="h2">{x.strike} {x.type}</div>
                  <div className={`num text-sm ${pnl >= 0 ? "text-up" : "text-down"}`}>₹{inr(pnl)}</div>
                </div>
                <CandleChart candles={x.candles} trades={x.trades as never} />
                <table className="num mt-2 w-full text-xs">
                  <thead className="text-muted"><tr><th className="text-left">Entry</th><th className="text-right">Price</th><th className="text-right">SL</th><th className="text-right">Target</th><th className="text-left pl-3">Exit</th><th className="text-right">Price</th><th className="text-left pl-3">Reason</th><th className="text-right">P/L</th></tr></thead>
                  <tbody>
                    {x.trades.map((t, i) => {
                      const tt = t as typeof t & { sl?: number; tgt?: number };
                      return (
                        <tr key={i} className="border-t border-line">
                          <td>{hhmm(t.entry_time)}</td><td className="text-right">{t.entry}</td>
                          <td className="text-right text-down">{tt.sl}</td><td className="text-right text-up">{tt.tgt}</td>
                          <td className="pl-3">{hhmm(t.exit_time)}</td><td className="text-right">{t.exit}</td>
                          <td className="pl-3">{t.reason}</td>
                          <td className={`text-right ${(t.pnl ?? 0) >= 0 ? "text-up" : "text-down"}`}>{inr(t.pnl)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
