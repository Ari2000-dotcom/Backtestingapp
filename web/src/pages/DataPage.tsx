import { useMutation, useQuery } from "@tanstack/react-query";
import { api, inr } from "../api";
import { ErrorBox, PageHeader, Stat } from "../components/ui";

export default function DataPage() {
  const d = useQuery({ queryKey: ["data-page"], queryFn: api.data, refetchInterval: (q) => (q.state.data?.sync.running ? 2000 : false) });
  const sync = useMutation({ mutationFn: api.sync, onSuccess: () => d.refetch() });
  const x = d.data;
  return (
    <div>
      <PageHeader title="Data" sub="Local Parquet cache copied from the source DuckDB. Backtests read only this cache."
        right={<button className="btn-primary" disabled={x?.sync.running || sync.isPending} onClick={() => sync.mutate()}>{x?.sync.running ? "Syncing…" : "⟳ Sync now"}</button>} />
      <div className="space-y-5 px-8 py-6">
        <ErrorBox error={d.error || sync.error} />
        {x && (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat label="Data up to" value={x.last_day ?? "–"} />
              <Stat label="Months cached" value={x.months} />
              <Stat label="Cache size" value={`${x.size_mb} MB`} />
              <Stat label="Last sync" value={x.synced_at?.slice(0, 16) ?? "–"} />
            </div>
            <section className="card space-y-1 text-xs text-muted">
              <div>Source: <span className="text-text">{x.source}</span></div>
              <div>Cache: <span className="text-text">{x.data_dir}</span></div>
              {x.sync.log && <pre className="mt-2 max-h-48 overflow-auto rounded bg-panel2 p-2 text-[11px] text-text">{x.sync.log}</pre>}
            </section>
            <section className="card">
              <div className="h2 mb-3">Data quality by month</div>
              <table className="num w-full text-xs">
                <thead className="text-muted"><tr><th className="text-left">Month</th><th className="text-right">Days</th><th className="text-right">Candles</th><th className="text-right">Zero-volume %</th><th className="text-right">Short index days</th></tr></thead>
                <tbody>
                  {x.quality.map((q) => (
                    <tr key={q.month} className="border-t border-line">
                      <td className="py-1">{q.month}</td><td className="text-right">{q.days}</td><td className="text-right">{inr(q.rows)}</td>
                      <td className="text-right">{q.zero_volume_pct}</td>
                      <td className={`text-right ${q.short_spot_days ? "text-amber-700" : ""}`}>{q.short_spot_days}</td>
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
