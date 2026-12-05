import { useMemo, useRef } from "react";
import { AgGridReact } from "ag-grid-react";
import { themeQuartz, type ColDef } from "ag-grid-community";
import { hhmm, inr, type Trade } from "../api";

// colours are CSS variables, so the grid follows light / dark mode by itself
export const gridTheme = themeQuartz.withParams({
  backgroundColor: "var(--panel)", foregroundColor: "var(--text)", headerBackgroundColor: "var(--panel2)", headerTextColor: "var(--muted)",
  borderColor: "var(--line)", rowHoverColor: "var(--panel2)", accentColor: "var(--accent)", fontSize: 12.5, headerFontSize: 12,
  headerFontWeight: 500, fontFamily: '"Inter Variable", Inter, system-ui, sans-serif', oddRowBackgroundColor: "var(--panel)",
  wrapperBorderRadius: 12, spacing: 5, rowBorder: { color: "var(--line)" }, columnBorder: false,
  inputBackgroundColor: "var(--panel)", menuBackgroundColor: "var(--panel)", chromeBackgroundColor: "var(--panel2)",
});

const pnlStyle = (p: { value: number | null }) => ({ color: p.value == null ? "inherit" : p.value >= 0 ? "var(--up)" : "var(--down)" });

export default function TradeGrid({ trades, onDay, height = 480 }: { trades: Trade[]; onDay?: (d: string) => void; height?: number }) {
  const ref = useRef<AgGridReact<Trade>>(null);
  const cols = useMemo<ColDef<Trade>[]>(() => [
    { field: "date", width: 110, filter: true, cellClass: "cursor-pointer link" },
    { field: "type", width: 70, filter: true },
    { field: "strike", width: 85 },
    { field: "entry_time", headerName: "Entry", width: 80, valueFormatter: (p) => hhmm(p.value) },
    { field: "entry", headerName: "Entry ₹", width: 90 },
    { field: "exit_time", headerName: "Exit", width: 80, valueFormatter: (p) => hhmm(p.value) },
    { field: "exit", headerName: "Exit ₹", width: 90 },
    { field: "reason", width: 115, filter: true },
    { field: "qty", width: 75 },
    { field: "points", width: 85, cellStyle: pnlStyle },
    { field: "pnl", headerName: "P/L ₹", width: 110, cellStyle: pnlStyle, valueFormatter: (p) => inr(p.value) },
    { field: "expiry", width: 105 },
  ], []);
  return (
    <div style={{ height }} className="num">
      <div className="mb-2 flex justify-end">
        <button className="btn-ghost text-xs" onClick={() => ref.current?.api.exportDataAsCsv({ fileName: "trades.csv" })}>Export CSV</button>
      </div>
      <AgGridReact<Trade> ref={ref} theme={gridTheme} rowData={trades} columnDefs={cols} animateRows={false}
        defaultColDef={{ sortable: true, resizable: true }}
        onCellClicked={(e) => { if (e.colDef.field === "date" && onDay && e.value) onDay(e.value); }} />
    </div>
  );
}
