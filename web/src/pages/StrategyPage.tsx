import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Strategy } from "../api";
import type { Nav } from "../App";
import ResultsView from "../components/ResultsView";
import { ErrorBox } from "../components/ui";

// ---- UI model -------------------------------------------------------------------------------
type UILeg = {
  type: "CE" | "PE"; strike: string; lots: number;   // strike: ATM, OTM3, ITM2 …
  tgtOn: boolean; tgt: number; slOn: boolean; sl: number;
  tgtSlip: number; slSlip: number;   // Rs added when the candle goes past the level
  reTgtOn: boolean; reTgt: number; reSlOn: boolean; reSl: number;
};
type UI = {
  name: string; lotSize: number; entry: string; exit: string;
  noReOn: boolean; noRe: string; start: string; end: string; legs: UILeg[];
};

const STRIKES = [...Array.from({ length: 20 }, (_, i) => `ITM${20 - i}`), "ATM", ...Array.from({ length: 30 }, (_, i) => `OTM${i + 1}`)];
const newLeg = (type: "CE" | "PE", strike: string, lots: number): UILeg =>
  ({ type, strike, lots, tgtOn: false, tgt: 50, slOn: false, sl: 100, tgtSlip: 1, slSlip: 1, reTgtOn: false, reTgt: 1, reSlOn: false, reSl: 1 });

// OTM for a call is above ATM, for a put below.
function toOffset(type: "CE" | "PE", s: string) {
  if (s === "ATM") return 0;
  const n = Number(s.slice(3));
  const up = s.startsWith("OTM") ? n : -n;
  return type === "CE" ? up : -up;
}
function fromOffset(type: "CE" | "PE", off: number) {
  if (off === 0) return "ATM";
  const up = type === "CE" ? off : -off;
  return `${up > 0 ? "OTM" : "ITM"}${Math.abs(up)}`;
}
const hm = (t: string) => t.slice(0, 5);

function toStrategy(u: UI): Strategy {
  return {
    name: u.name, underlying: "NIFTY", expiry: "nearest", entry_time: u.entry, exit_time: u.exit,
    no_reentry_after: u.noReOn ? u.noRe : null,
    legs: u.legs.map((l) => {
      const off = toOffset(l.type, l.strike);
      return {
        type: l.type, side: "sell", qty: l.lots * u.lotSize,
        strike: off === 0 ? "ATM" : `ATM${off > 0 ? "+" : ""}${off}`,
        exit: { sl_pct: l.slOn ? l.sl : null, tgt_pct: l.tgtOn ? l.tgt : null, sl_slippage: l.slSlip, tgt_slippage: l.tgtSlip },
        reentry: { mode: l.reSlOn || l.reTgtOn ? "ASAP" : "OFF", on_sl: l.reSlOn ? l.reSl : 0, on_tgt: l.reTgtOn ? l.reTgt : 0 },
      };
    }),
    exit: { sl_pct: null, tgt_pct: null, sl_slippage: 0, tgt_slippage: 0 },
    reentry: { mode: "OFF", on_sl: 0, on_tgt: 0 },
    period: { start: u.start, end: u.end },
  };
}

function fromStrategy(s: Strategy): UI {
  const qty0 = s.legs[0]?.qty ?? 65;
  const lotSize = [65, 75, 50, 25].find((l) => s.legs.every((g) => g.qty % l === 0)) ?? 1;
  void qty0;
  return {
    name: s.name, lotSize, entry: hm(s.entry_time), exit: hm(s.exit_time),
    noReOn: !!s.no_reentry_after, noRe: s.no_reentry_after ? hm(s.no_reentry_after) : hm(s.exit_time),
    start: s.period.start, end: s.period.end,
    legs: s.legs.map((g) => {
      const ex = g.exit ?? s.exit, re = g.reentry ?? s.reentry;
      const off = g.strike === "ATM" ? 0 : Number(g.strike.slice(3));
      const reOn = re.mode !== "OFF";
      return {
        type: g.type, strike: fromOffset(g.type, off), lots: Math.round(g.qty / lotSize),
        tgtOn: ex.tgt_pct != null, tgt: ex.tgt_pct ?? 50, slOn: ex.sl_pct != null, sl: ex.sl_pct ?? 100,
        tgtSlip: ex.tgt_slippage ?? 0, slSlip: ex.sl_slippage ?? 0,
        reTgtOn: reOn && re.on_tgt > 0, reTgt: re.on_tgt || 1, reSlOn: reOn && re.on_sl > 0, reSl: re.on_sl || 1,
      };
    }),
  };
}

const blank: UI = {
  name: "NEW_STRATEGY", lotSize: 65, entry: "09:30", exit: "15:30", noReOn: false, noRe: "15:00",
  start: "2023-01-02", end: "2026-12-01", legs: [],
};

// ---- small controls -------------------------------------------------------------------------
function Seg<T extends string>({ value, options, onChange }: { value: T; options: { v: T; l: string; off?: boolean }[]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex overflow-hidden rounded-[6px] border border-line-input">
      {options.map((o) => (
        <button key={o.v} type="button" disabled={o.off} title={o.off ? "Not supported yet" : undefined} onClick={() => onChange(o.v)}
          className={`px-3 py-1.5 text-sm transition ${value === o.v ? "bg-text text-panel" : "bg-panel text-ink2 hover:bg-panel2"} disabled:cursor-not-allowed disabled:text-muted/60 disabled:hover:bg-panel`}
          style={{ fontWeight: 500 }}>{o.l}</button>
      ))}
    </div>
  );
}

function Toggle({ on, onChange, disabled }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button type="button" disabled={disabled} onClick={() => onChange(!on)} title={disabled ? "Not supported yet" : undefined}
      className={`relative h-5 w-9 shrink-0 rounded-full transition ${on ? "bg-accent" : "bg-toggle"} disabled:opacity-40`}>
      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition ${on ? "left-[18px]" : "left-0.5"}`} />
    </button>
  );
}

function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[150px_1fr] items-center gap-3 py-2">
      <div className="text-right text-sm text-ink2">{label}</div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

function Block({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[17px] text-text" style={{ fontWeight: 600, letterSpacing: "-0.01em" }}>{title}</h3>{right}
      </div>
      <div className="card">{children}</div>
    </section>
  );
}

const Disabled = ({ children }: { children: ReactNode }) => <span title="Not supported yet" className="cursor-not-allowed opacity-50">{children}</span>;

// ---- page -----------------------------------------------------------------------------------
export default function StrategyPage({ nav }: { nav: Nav }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["strategies"], queryFn: api.strategies });
  const data = useQuery({ queryKey: ["data"], queryFn: api.data });
  const [u, setU] = useState<UI>(blank);
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = useState<UILeg>(newLeg("CE", "ATM", 1));
  const [collapsed, setCollapsed] = useState(false);
  const resultsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!loaded && list.data?.length) {
      const first = list.data.find((x) => !x.error);
      if (first) setU(fromStrategy(first));
      setLoaded(true);
    }
  }, [list.data, loaded]);

  const save = useMutation({ mutationFn: () => api.saveStrategy(toStrategy(u)), onSuccess: () => qc.invalidateQueries({ queryKey: ["strategies"] }) });
  const run = useMutation({
    mutationFn: () => api.run(toStrategy(u)),
    onSuccess: (r) => {
      qc.setQueryData(["run", r.run_id], r);
      qc.invalidateQueries({ queryKey: ["runs"] });
      if (r.run_id) nav.setRunId(r.run_id);
      setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: "smooth" }), 50);
    },
  });

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "Enter" && e.shiftKey && u.legs.length && !run.isPending) { e.preventDefault(); run.mutate(); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [u, run]);

  const set = (p: Partial<UI>) => setU((x) => ({ ...x, ...p }));
  const setLeg = (i: number, p: Partial<UILeg>) => setU((x) => ({ ...x, legs: x.legs.map((l, j) => (j === i ? { ...l, ...p } : l)) }));
  const num = (v: string) => (v === "" ? 0 : Number(v));

  return (
    <div className="flex min-h-full flex-col">
      {/* header */}
      <div className="mesh border-b border-line">
        <div className="flex flex-wrap items-center justify-between gap-4 px-8 py-5">
          <input value={u.name} onChange={(e) => set({ name: e.target.value })}
            className="min-w-0 flex-1 bg-transparent text-[28px] text-text outline-none" style={{ fontWeight: 600, letterSpacing: "-0.025em" }} />
          <div className="flex items-center gap-2">
            <select className="input w-60 bg-panel/80" value="" onChange={(e) => {
              const x = list.data?.find((y) => y.name === e.target.value);
              if (x && !x.error) { setU(fromStrategy(x)); run.reset(); }
            }}>
              <option value="">Open saved strategy…</option>
              {list.data?.map((x) => <option key={x.name} value={x.name} disabled={!!x.error}>{x.name}</option>)}
            </select>
            <button className="btn-ghost" onClick={() => { setU({ ...blank, legs: [] }); run.reset(); }}>+ New</button>
          </div>
        </div>
        <div className="flex gap-1 px-8">
          <div className="rounded-t-[10px] border border-b-0 border-line bg-bg px-5 py-3">
            <div className="text-sm text-accent" style={{ fontWeight: 600 }}>Index F&O</div>
            <div className="text-[11px] text-ink2">NIFTY</div>
          </div>
          {["BANKNIFTY", "SENSEX", "Stocks"].map((x) => (
            <div key={x} title="No data for this yet" className="cursor-not-allowed px-5 py-3 opacity-50">
              <div className="text-sm text-ink2">{x}</div><div className="text-[11px] text-muted">not available</div>
            </div>
          ))}
        </div>
      </div>

      <div className="flex-1 space-y-7 px-8 py-7">
        <ErrorBox error={run.error || save.error} />

        <div className="grid grid-cols-1 gap-7 xl:grid-cols-[1fr_1.25fr]">
          <div className="space-y-7">
            <Block title="Instrument settings">
              <Row label="Index"><select className="input w-44" value="NIFTY" onChange={() => { }}><option>NIFTY</option></select></Row>
              <Row label="Underlying from"><Seg value="cash" onChange={() => { }} options={[{ v: "cash", l: "Cash" }, { v: "fut", l: "Futures", off: true }]} /></Row>
              <Row label="Lot size"><input type="number" className="input w-28" value={u.lotSize} onChange={(e) => set({ lotSize: Math.max(1, num(e.target.value)) })} /><span className="text-xs text-muted">units per lot</span></Row>
            </Block>
            <Block title="Legwise settings">
              <Row label="Square off"><Seg value="partial" onChange={() => { }} options={[{ v: "partial", l: "Partial" }, { v: "complete", l: "Complete", off: true }]} /></Row>
              <div className="pl-[162px] text-xs text-muted">Partial: each leg exits on its own SL or target; the other legs carry on.</div>
            </Block>
          </div>
          <Block title="Entry settings">
            <Row label="Strategy type"><Seg value="intraday" onChange={() => { }} options={[{ v: "intraday", l: "Intraday" }, { v: "btst", l: "BTST", off: true }, { v: "pos", l: "Positional", off: true }]} /></Row>
            <div className="grid grid-cols-1 md:grid-cols-2">
              <Row label="Entry time"><input type="time" className="input w-32" value={u.entry} onChange={(e) => set({ entry: e.target.value })} /></Row>
              <Row label="Exit time"><input type="time" className="input w-32" value={u.exit} onChange={(e) => set({ exit: e.target.value })} /></Row>
            </div>
            <div className="pl-[162px] text-xs text-muted">Price used = close of the candle one minute earlier ({prevMin(u.entry)}:59 and {prevMin(u.exit)}:59).</div>
            <div className="mt-2 grid grid-cols-1 border-t border-line pt-2 md:grid-cols-2">
              <Row label={<span className="inline-flex items-center gap-2">No re-entry after <Toggle on={u.noReOn} onChange={(v) => set({ noReOn: v })} /></span>}>
                <input type="time" className="input w-32" disabled={!u.noReOn} value={u.noRe} onChange={(e) => set({ noRe: e.target.value })} />
              </Row>
              <Row label={<span className="inline-flex items-center gap-2">Stop monitoring after <Toggle on={false} onChange={() => { }} disabled /></span>}>
                <input type="time" className="input w-32" disabled value={u.exit} onChange={() => { }} />
              </Row>
            </div>
          </Block>
        </div>

        <Block title="Leg Builder" right={<button className="text-sm link" onClick={() => setCollapsed(!collapsed)}>{collapsed ? "Expand" : "Collapse"}</button>}>
          {!collapsed && (
            <div className="flex flex-col items-center gap-5 py-2">
              <div className="flex flex-wrap items-end justify-center gap-6">
                <Field label="Select segments"><Seg value="opt" onChange={() => { }} options={[{ v: "fut", l: "Futures", off: true }, { v: "opt", l: "Options" }]} /></Field>
                <Field label="Total Lot"><input type="number" min={1} className="input w-20" value={draft.lots} onChange={(e) => setDraft({ ...draft, lots: Math.max(1, num(e.target.value)) })} /></Field>
                <Field label="Position"><Seg value="sell" onChange={() => { }} options={[{ v: "buy", l: "Buy", off: true }, { v: "sell", l: "Sell" }]} /></Field>
                <Field label="Option Type"><Seg value={draft.type} onChange={(v) => setDraft({ ...draft, type: v })} options={[{ v: "CE", l: "Call" }, { v: "PE", l: "Put" }]} /></Field>
                <Field label="Expiry"><select className="input w-36" value="weekly" onChange={() => { }}><option value="weekly">Weekly</option><option disabled>Next Weekly</option><option disabled>Monthly</option></select></Field>
              </div>
              <div className="flex flex-wrap items-end justify-center gap-6">
                <Field label="Strike Criteria"><select className="input w-48" value="type" onChange={() => { }}><option value="type">Strike Type</option><option disabled>Premium Range</option><option disabled>Closest Premium</option><option disabled>Closest Delta</option></select></Field>
                <Field label="Strike Type"><select className="input w-32" value={draft.strike} onChange={(e) => setDraft({ ...draft, strike: e.target.value })}>{STRIKES.map((s) => <option key={s}>{s}</option>)}</select></Field>
              </div>
              <button className="btn-primary" onClick={() => set({ legs: [...u.legs, { ...draft }] })}>Add Leg</button>
            </div>
          )}
        </Block>

        {u.legs.length > 0 && (
          <section>
            <h3 className="mb-2 text-[17px] text-text" style={{ fontWeight: 600 }}>Legs</h3>
            <div className="space-y-3">
              {u.legs.map((l, i) => (
                <div key={i} className="card relative">
                  <div className="absolute right-3 top-3 flex gap-1.5">
                    <button title="Copy leg" className="h-7 w-7 rounded-full border border-line text-xs text-ink2 hover:border-line-input" onClick={() => set({ legs: [...u.legs.slice(0, i + 1), { ...l }, ...u.legs.slice(i + 1)] })}>⧉</button>
                    <button title="Delete leg" className="h-7 w-7 rounded-full border border-line text-xs text-down hover:border-down" onClick={() => set({ legs: u.legs.filter((_, j) => j !== i) })}>✕</button>
                  </div>
                  <span className="num inline-block rounded-[6px] bg-panel2 px-2 py-0.5 text-xs text-ink2"># {i + 1}</span>
                  <div className="mt-3 flex flex-wrap items-end gap-5">
                    <Field label="Lots"><input type="number" min={1} className="input w-20" value={l.lots} onChange={(e) => setLeg(i, { lots: Math.max(1, num(e.target.value)) })} /></Field>
                    <Field label="Position"><select className="input w-24" value="sell" onChange={() => { }}><option value="sell">Sell</option><option disabled>Buy</option></select></Field>
                    <Field label="Option Type"><select className="input w-24" value={l.type} onChange={(e) => setLeg(i, { type: e.target.value as "CE" | "PE" })}><option value="CE">Call</option><option value="PE">Put</option></select></Field>
                    <Field label="Expiry"><select className="input w-28" value="weekly" onChange={() => { }}><option value="weekly">Weekly</option></select></Field>
                    <Field label="Select Strike Criteria">
                      <div className="flex gap-2">
                        <select className="input w-36" value="type" onChange={() => { }}><option value="type">Strike Type</option></select>
                        <select className="input w-24" value={l.strike} onChange={(e) => setLeg(i, { strike: e.target.value })}>{STRIKES.map((s) => <option key={s}>{s}</option>)}</select>
                      </div>
                    </Field>
                    <div className="pb-2 text-xs text-muted">{l.lots * u.lotSize} qty</div>
                  </div>
                  <div className="mt-4 grid grid-cols-1 gap-4 border-t border-line pt-4 md:grid-cols-2 xl:grid-cols-4">
                    <OnOff label="Target Profit" on={l.tgtOn} onToggle={(v) => setLeg(i, { tgtOn: v })}>
                      <span className="input w-24 bg-panel2 text-muted">Percent (%)</span>
                      <input type="number" className="input w-16" disabled={!l.tgtOn} value={l.tgt} onChange={(e) => setLeg(i, { tgt: num(e.target.value) })} />
                      <label className="flex items-center gap-1 text-xs text-muted" title="Rs added to the exit when the candle low goes past the target">+₹
                        <input type="number" step="0.05" min="0" className="input w-14" disabled={!l.tgtOn} value={l.tgtSlip} onChange={(e) => setLeg(i, { tgtSlip: num(e.target.value) })} /></label>
                    </OnOff>
                    <OnOff label="Stop Loss" on={l.slOn} onToggle={(v) => setLeg(i, { slOn: v })}>
                      <span className="input w-24 bg-panel2 text-muted">Percent (%)</span>
                      <input type="number" className="input w-16" disabled={!l.slOn} value={l.sl} onChange={(e) => setLeg(i, { sl: num(e.target.value) })} />
                      <label className="flex items-center gap-1 text-xs text-muted" title="Rs added to the exit when the candle high goes past the stop loss">+₹
                        <input type="number" step="0.05" min="0" className="input w-14" disabled={!l.slOn} value={l.slSlip} onChange={(e) => setLeg(i, { slSlip: num(e.target.value) })} /></label>
                    </OnOff>
                    <OnOff label="Re-entry on Tgt" on={l.reTgtOn} onToggle={(v) => setLeg(i, { reTgtOn: v })} disabled={!l.tgtOn}>
                      <span className="input w-32 bg-panel2 text-muted">RE ASAP</span>
                      <select className="input w-20" disabled={!l.reTgtOn || !l.tgtOn} value={l.reTgt} onChange={(e) => setLeg(i, { reTgt: num(e.target.value) })}>{Array.from({ length: 20 }, (_, k) => <option key={k + 1}>{k + 1}</option>)}</select>
                    </OnOff>
                    <OnOff label="Re-entry on SL" on={l.reSlOn} onToggle={(v) => setLeg(i, { reSlOn: v })} disabled={!l.slOn}>
                      <span className="input w-32 bg-panel2 text-muted">RE ASAP</span>
                      <select className="input w-20" disabled={!l.reSlOn || !l.slOn} value={l.reSl} onChange={(e) => setLeg(i, { reSl: num(e.target.value) })}>{Array.from({ length: 20 }, (_, k) => <option key={k + 1}>{k + 1}</option>)}</select>
                    </OnOff>
                  </div>
                  <div className="mt-3 flex gap-6 text-xs">
                    <Disabled>Trail SL</Disabled><Disabled>Range Breakout</Disabled><Disabled>Simple Momentum</Disabled>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        <div className="card flex flex-wrap items-center justify-between gap-4">
          <div className="text-[15px] text-ink2">Enter the duration of your backtest</div>
          <div className="flex items-center gap-4 text-sm text-ink2">
            <label className="flex items-center gap-2">Start Date <input type="date" className="input w-40" value={u.start} onChange={(e) => set({ start: e.target.value })} /></label>
            <label className="flex items-center gap-2">End Date <input type="date" className="input w-40" value={u.end} onChange={(e) => set({ end: e.target.value })} /></label>
          </div>
        </div>
        <div className="rounded-[10px] bg-warn px-4 py-2.5 text-right text-xs text-warn-ink">ⓘ Latest backtest data is available for {data.data?.last_day ?? "…"}</div>

        <div ref={resultsRef} className="scroll-mt-4">
          {run.isPending && <div className="card text-center text-sm text-muted">Running backtest…</div>}
          {run.data && !run.isPending && <ResultsView run={run.data} onReplay={(d) => { nav.setDay(d); nav.go("replay"); }} />}
        </div>
      </div>

      {/* sticky action bar */}
      <div className="sticky bottom-0 z-20 border-t border-line bg-panel/95 px-8 py-3 backdrop-blur">
        <div className="flex items-center justify-end gap-3">
          {save.isSuccess && <span className="mr-auto text-sm text-up">Saved to {save.data.saved}</span>}
          {!u.legs.length && <span className="mr-auto text-sm text-muted">Add at least one leg to run a backtest.</span>}
          <button className="btn-ghost" onClick={() => save.mutate()} disabled={save.isPending || !u.legs.length}>⎙ Save Strategy</button>
          <button className="btn-primary" onClick={() => run.mutate()} disabled={run.isPending || !u.legs.length}>
            ▶ {run.isPending ? "Running…" : "Backtest"} <span className="text-[10px] opacity-70">(Shift+Enter)</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block"><span className="label">{label}</span>{children}</label>;
}

function OnOff({ label, on, onToggle, children, disabled }: { label: string; on: boolean; onToggle: (v: boolean) => void; children: ReactNode; disabled?: boolean }) {
  return (
    <div className={disabled ? "opacity-50" : ""}>
      <div className="mb-1.5 flex items-center gap-2 text-sm text-ink2"><span>{label}</span><Toggle on={on && !disabled} onChange={onToggle} disabled={disabled} /></div>
      <div className={`flex gap-2 ${on && !disabled ? "" : "opacity-60"}`}>{children}</div>
    </div>
  );
}

function prevMin(t: string) {
  const [h, m] = t.split(":").map(Number);
  const x = h * 60 + m - 1;
  return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`;
}
