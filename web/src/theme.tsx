/** Light / dark theme: a class on <html> drives the CSS variables; charts read the matching palette here. */
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

export type Mode = "light" | "dark" | "system";

export const PALETTES = {
  light: {
    text: "#0d253d", ink2: "#273951", muted: "#64748d", line: "#e3e8ee", grid: "#f0f3f7",
    panel: "#ffffff", panel2: "#f6f9fc", accent: "#533afd", up: "#15965a", down: "#df2f4a",
    downBar: "#e8919f", upArea: "rgba(21,150,90,0.08)", downArea: "rgba(223,47,74,0.09)",
    equity: "#533afd", equityTop: "rgba(83,58,253,0.22)", equityBottom: "rgba(185,185,249,0.02)", ddBar: "rgba(234,34,97,0.45)",
    heat: ["#df2f4a", "#f7c9d1", "#f6f9fc", "#bfe6d1", "#15965a"], heatText: "#0d253d",
  },
  dark: {
    text: "#e8eef8", ink2: "#b9c5d8", muted: "#8796b0", line: "#1f2b43", grid: "#18233a",
    panel: "#111a2e", panel2: "#0d1527", accent: "#7c6bff", up: "#34c47c", down: "#ff5f76",
    downBar: "#b5495c", upArea: "rgba(52,196,124,0.10)", downArea: "rgba(255,95,118,0.10)",
    equity: "#8f80ff", equityTop: "rgba(124,107,255,0.30)", equityBottom: "rgba(124,107,255,0.02)", ddBar: "rgba(255,95,118,0.45)",
    heat: ["#ff5f76", "#5b2b3b", "#1a2540", "#1f5a40", "#34c47c"], heatText: "#e8eef8",
  },
};
export type Palette = (typeof PALETTES)["light"];

const KEY = "bt-theme";
const systemDark = () => window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
export const resolve = (m: Mode): "light" | "dark" => (m === "system" ? (systemDark() ? "dark" : "light") : m);

type Ctx = { mode: Mode; theme: "light" | "dark"; setMode: (m: Mode) => void; c: Palette };
const ThemeCtx = createContext<Ctx | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<Mode>(() => (localStorage.getItem(KEY) as Mode) || "system");
  const [theme, setTheme] = useState<"light" | "dark">(() => resolve(mode));

  useEffect(() => {
    const apply = () => {
      const t = resolve(mode);
      setTheme(t);
      document.documentElement.classList.toggle("dark", t === "dark");
    };
    apply();
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (mode === "system" && mq) { mq.addEventListener("change", apply); return () => mq.removeEventListener("change", apply); }
  }, [mode]);

  const setMode = (m: Mode) => { localStorage.setItem(KEY, m); setModeState(m); };
  return <ThemeCtx.Provider value={{ mode, theme, setMode, c: PALETTES[theme] }}>{children}</ThemeCtx.Provider>;
}

export function useTheme() {
  const v = useContext(ThemeCtx);
  if (!v) throw new Error("useTheme outside ThemeProvider");
  return v;
}

/** Light / Dark / Auto switch. */
export function ThemeSwitch() {
  const { mode, setMode } = useTheme();
  const opts: { m: Mode; l: string; t: string }[] = [
    { m: "light", l: "☀", t: "Light" }, { m: "dark", l: "☾", t: "Dark" }, { m: "system", l: "◐", t: "Same as Windows" },
  ];
  return (
    <div className="flex rounded-full border border-line bg-panel2 p-0.5" role="radiogroup" aria-label="Theme">
      {opts.map((o) => (
        <button key={o.m} title={o.t} role="radio" aria-checked={mode === o.m} onClick={() => setMode(o.m)}
          className={`flex flex-1 items-center justify-center gap-1.5 rounded-full px-2.5 py-1 text-xs transition ${mode === o.m ? "bg-panel text-text shadow-sm" : "text-muted hover:text-text"}`}
          style={{ fontWeight: 500 }}>
          <span>{o.l}</span>{o.t === "Same as Windows" ? "Auto" : o.t}
        </button>
      ))}
    </div>
  );
}
