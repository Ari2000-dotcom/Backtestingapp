import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { api, inr } from "../api";
import type { Nav } from "../App";
import { RunPicker } from "./ResultsPage";
import { ErrorBox, PageHeader, Stat } from "../components/ui";
import { fmtL } from "../components/charts";

export default function ComparePage({ nav }: { nav: Nav }) {
  const [file, setFile] = useState<File | null>(null);
  const cmp = useMutation({ mutationFn: () => api.compare(nav.runId!, file!) });
  const c = cmp.data;
  return (
    <div>
      <PageHeader title="AlgoTest compare" sub="Upload an AlgoTest trade export (Trades.csv) to check a run trade by trade."
        right={<RunPicker nav={nav} />} />
      <div className="space-y-5 px-8 py-6">
        <section className="card flex flex-wrap items-center gap-3">
          <input type="file" accept=".csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="text-sm text-ink2 file:mr-3 file:rounded-full file:border file:border-line file:bg-panel file:px-4 file:py-2 file:text-text" />
          <button className="btn-primary" disabled={!file || !nav.runId || cmp.isPending} onClick={() => cmp.mutate()}>
            {cmp.isPending ? "Comparing…" : "Compare"}
          </button>
        </section>
        <ErrorBox error={cmp.error} />
        {c && (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              <Stat label="Common days" value={c.common_days} sub={`AlgoTest only ${c.algotest_only_days} · ours only ${c.ours_only_days}`} />
              <Stat label="Identical days" value={`${c.identical_pct}%`} tone={c.identical_pct >= 80 ? "up" : "down"} sub={`${c.identical_days} days`} />
              <Stat label="Same leg count" value={c.same_leg_count_days} sub="days" />
              <Stat label="Legs matched" value={`${c.legs_matched}`} sub={`of AlgoTest ${c.legs_algotest} · ours ${c.legs_ours}`} />
              <Stat label="P/L ours" value={`₹${fmtL(c.pnl_ours)}`} />
              <Stat label="P/L AlgoTest" value={`₹${fmtL(c.pnl_algotest)}`} sub={`diff ₹${inr(c.pnl_ours - c.pnl_algotest)}`} />
            </div>
            <section className="card">
              <div className="h2 mb-1">Largest daily differences</div>
              <div className="mb-3 text-xs text-muted">Usually price-feed differences: AlgoTest's candle touched a level the database candle did not. Click a date to replay it.</div>
              <table className="num w-full text-sm">
                <thead className="text-xs text-muted"><tr><th className="text-left">Date</th><th className="text-right">Ours</th><th className="text-right">AlgoTest</th><th className="text-right">Difference</th></tr></thead>
                <tbody>
                  {c.largest_differences.map((r) => (
                    <tr key={r.date} className="border-t border-line">
                      <td className="py-1.5"><button className="link num" onClick={() => { nav.setDay(r.date); nav.go("replay"); }}>{r.date}</button></td>
                      <td className="text-right">{inr(r.ours)}</td><td className="text-right">{inr(r.algotest)}</td>
                      <td className={`text-right ${r.diff >= 0 ? "text-up" : "text-down"}`}>{inr(r.diff)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
