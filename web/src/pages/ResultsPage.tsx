import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { Nav } from "../App";
import { fmtL } from "../components/charts";
import ResultsView from "../components/ResultsView";
import { Empty, ErrorBox, PageHeader } from "../components/ui";

export function RunPicker({ nav }: { nav: Nav }) {
  const runs = useQuery({ queryKey: ["runs"], queryFn: api.runs });
  useEffect(() => {
    if (!nav.runId && runs.data?.length) nav.setRunId(runs.data[0].run_id);
  }, [runs.data, nav]);
  return (
    <select className="input w-96 bg-panel/80" value={nav.runId ?? ""} onChange={(e) => nav.setRunId(e.target.value)}>
      {!runs.data?.length && <option value="">No runs yet</option>}
      {runs.data?.map((r) => (
        <option key={r.run_id} value={r.run_id}>
          {r.created_at.slice(0, 16)} · {r.name}{r.kind === "sweep" ? " (sweep)" : ""} · ₹{fmtL(r.summary.total_pnl ?? 0)}
        </option>
      ))}
    </select>
  );
}

/** Past runs: the same result layout as the Backtest page. */
export default function ResultsPage({ nav }: { nav: Nav }) {
  const qc = useQueryClient();
  const run = useQuery({ queryKey: ["run", nav.runId], queryFn: () => api.getRun(nav.runId!), enabled: !!nav.runId });
  const del = useMutation({
    mutationFn: api.deleteRun,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["runs"] }); nav.setRunId(""); },
  });
  const r = run.data;
  return (
    <div>
      <PageHeader title="Results" sub={r ? <>{r.strategy.name} · saved {r.created_at?.slice(0, 16)}</> : "Past backtests"}
        right={<div className="flex gap-2"><RunPicker nav={nav} />{nav.runId && <button className="btn-ghost" onClick={() => del.mutate(nav.runId!)}>Delete</button>}</div>} />
      <div className="px-8 py-6">
        <ErrorBox error={run.error} />
        {!nav.runId && <Empty>Run a backtest from the Backtest page.</Empty>}
        {run.isLoading && <Empty>Loading…</Empty>}
        {r && <ResultsView run={r} onReplay={(d) => { nav.setDay(d); nav.go("replay"); }} />}
      </div>
    </div>
  );
}
