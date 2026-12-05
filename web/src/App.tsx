import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import StrategyPage from "./pages/StrategyPage";
import ResultsPage from "./pages/ResultsPage";
import ReplayPage from "./pages/ReplayPage";
import OptimizerPage from "./pages/OptimizerPage";
import ComparePage from "./pages/ComparePage";
import DataPage from "./pages/DataPage";
import { ThemeSwitch } from "./theme";

export type Page = "strategy" | "results" | "replay" | "optimizer" | "compare" | "data";

const NAV: { id: Page; label: string; icon: string }[] = [
  { id: "strategy", label: "Backtest", icon: "▶" },
  { id: "results", label: "Results", icon: "▤" },
  { id: "replay", label: "Day replay", icon: "◷" },
  { id: "optimizer", label: "Optimizer", icon: "▦" },
  { id: "compare", label: "AlgoTest compare", icon: "⇄" },
  { id: "data", label: "Data", icon: "⛁" },
];

export type Nav = { go: (p: Page) => void; runId: string | null; setRunId: (id: string) => void; day: string | null; setDay: (d: string) => void };

export default function App() {
  const [page, setPage] = useState<Page>("strategy");
  const [runId, setRunId] = useState<string | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const data = useQuery({ queryKey: ["data"], queryFn: api.data, refetchInterval: (q) => (q.state.data?.engine?.ready ? false : 2000) });
  const nav: Nav = { go: setPage, runId, setRunId, day, setDay };
  const eng = data.data?.engine;

  return (
    <div className="flex h-full">
      <aside className="flex w-60 shrink-0 flex-col border-r border-line bg-panel">
        <div className="px-6 pb-6 pt-7">
          <div className="flex items-center gap-2">
            <span className="h-5 w-5 rounded-[6px]" style={{ background: "linear-gradient(135deg, #f5e9d4, #b9b9f9 45%, #533afd 75%, #ea2261)" }} />
            <span className="text-[17px] text-text" style={{ fontWeight: 650, letterSpacing: "-0.02em" }}>Backtest</span>
          </div>
          <div className="mt-1 pl-7 text-xs text-muted">NIFTY options · 1-min</div>
        </div>
        <nav className="flex flex-col gap-0.5 px-3">
          {NAV.map((n) => (
            <button key={n.id} onClick={() => setPage(n.id)}
              className={`flex items-center gap-3 rounded-[6px] px-3 py-2 text-left text-sm transition ${page === n.id ? "bg-panel2 text-accent" : "text-ink2 hover:bg-panel2 hover:text-text"}`}
              style={{ fontWeight: page === n.id ? 600 : 450 }}>
              <span className="w-4 text-center opacity-70">{n.icon}</span>{n.label}
            </button>
          ))}
        </nav>
        <div className="mt-auto space-y-1 border-t border-line px-6 py-4 text-xs text-muted">
          <div className="mb-3"><ThemeSwitch /></div>
          <div>Data to <span className="num text-text">{data.data?.last_day ?? "…"}</span></div>
          <div className="flex items-center gap-2">
            <span className={`h-2 w-2 rounded-full ${eng?.ready ? "bg-up" : eng?.error ? "bg-down" : "animate-pulse bg-amber-500"}`} />
            {eng?.ready ? `Engine ready (${eng.secs}s warm-up)` : eng?.error ? "Engine error" : "Loading data…"}
          </div>
        </div>
      </aside>
      <main key={page} className="min-w-0 flex-1 overflow-y-auto">
        {page === "strategy" && <StrategyPage nav={nav} />}
        {page === "results" && <ResultsPage nav={nav} />}
        {page === "replay" && <ReplayPage nav={nav} />}
        {page === "optimizer" && <OptimizerPage nav={nav} />}
        {page === "compare" && <ComparePage nav={nav} />}
        {page === "data" && <DataPage />}
      </main>
    </div>
  );
}
