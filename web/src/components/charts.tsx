import { useEffect, useRef } from "react";
import {
  AreaSeries, CandlestickSeries, ColorType, createChart, createSeriesMarkers, HistogramSeries, LineSeries, LineStyle,
  type IChartApi, type SeriesMarker, type Time, type UTCTimestamp,
} from "lightweight-charts";
import * as echarts from "echarts";
import { useTheme, type Palette } from "../theme";

const FONT = '"Inter Variable", Inter, system-ui, sans-serif';

const base = (c: Palette) => ({
  layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: c.muted, fontSize: 11, fontFamily: FONT, attributionLogo: false },
  grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
  rightPriceScale: { borderColor: c.line },
  timeScale: { borderColor: c.line },
  crosshair: { mode: 0 },
});

function useChart(height: number, build: (chart: IChartApi, c: Palette) => void, deps: unknown[]) {
  const ref = useRef<HTMLDivElement>(null);
  const { c } = useTheme();
  useEffect(() => {
    if (!ref.current) return;
    const chart = createChart(ref.current, { ...base(c), height, autoSize: true });
    build(chart, c);
    chart.timeScale().fitContent();
    return () => chart.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, c]);
  return ref;
}

export function EquityChart({ daily }: { daily: { date: string; equity: number; drawdown: number }[] }) {
  const ref = useChart(340, (chart, c) => {
    const eq = chart.addSeries(AreaSeries, {
      lineColor: c.equity, topColor: c.equityTop, bottomColor: c.equityBottom, lineWidth: 2,
      priceFormat: { type: "custom", formatter: (v: number) => fmtL(v) },
    });
    eq.setData(daily.map((d) => ({ time: d.date as Time, value: d.equity })));
    const dd = chart.addSeries(HistogramSeries, {
      color: c.ddBar, priceScaleId: "dd", priceFormat: { type: "custom", formatter: (v: number) => fmtL(v) },
    });
    chart.priceScale("dd").applyOptions({ scaleMargins: { top: 0.75, bottom: 0 } });
    eq.priceScale().applyOptions({ scaleMargins: { top: 0.05, bottom: 0.3 } });
    dd.setData(daily.map((d) => ({ time: d.date as Time, value: d.drawdown })));
  }, [daily]);
  return <div ref={ref} className="w-full" />;
}

export type ReplayTrade = {
  entry_time: string; exit_time: string | null; entry: number | null; exit: number | null; reason: string;
  sl?: number | null; tgt?: number | null;
};

const toTs = (s: string) => (Date.parse(s.replace(" ", "T") + "Z") / 1000) as UTCTimestamp;

export function CandleChart({ candles, trades, height = 300 }: {
  candles: { time: number; open: number; high: number; low: number; close: number }[]; trades: ReplayTrade[]; height?: number;
}) {
  const ref = useChart(height, (chart, c) => {
    chart.applyOptions({ timeScale: { timeVisible: true, secondsVisible: false, borderColor: c.line } });
    const s = chart.addSeries(CandlestickSeries, {
      upColor: c.up, downColor: c.down, borderVisible: false, wickUpColor: c.up, wickDownColor: c.down,
    });
    s.setData(candles.map((k) => ({ ...k, time: k.time as UTCTimestamp })));
    const markers: SeriesMarker<Time>[] = [];
    for (const t of trades) {
      if (t.entry == null) continue;
      // label = candle stamp + 1 min, so the marker sits on the candle whose close was used
      markers.push({ time: (toTs(t.entry_time) - 60) as UTCTimestamp, position: "aboveBar", color: c.accent, shape: "arrowDown", text: `S ${t.entry}` });
      if (t.exit_time && t.exit != null) {
        const col = t.reason === "SL" ? c.down : t.reason === "TGT" ? c.up : c.muted;
        markers.push({ time: (toTs(t.exit_time) - 60) as UTCTimestamp, position: "belowBar", color: col, shape: "arrowUp", text: `${t.reason} ${t.exit}` });
        const a = (toTs(t.entry_time) - 60) as UTCTimestamp, b = (toTs(t.exit_time) - 60) as UTCTimestamp;
        if (b > a) {
          const opts = { lineWidth: 1 as const, lineStyle: LineStyle.Dashed, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false };
          if (t.sl) chart.addSeries(LineSeries, { ...opts, color: c.down }).setData([{ time: a, value: t.sl }, { time: b, value: t.sl }]);
          if (t.tgt) chart.addSeries(LineSeries, { ...opts, color: c.up }).setData([{ time: a, value: t.tgt }, { time: b, value: t.tgt }]);
        }
      }
    }
    markers.sort((x, y) => (x.time as number) - (y.time as number));
    createSeriesMarkers(s, markers);
  }, [candles, trades, height]);
  return <div ref={ref} className="w-full" />;
}

/** ECharts wrapper. Pass a function to build the option from the current palette, so it follows the theme. */
export function EChart({ option, height = 360, onClick }: {
  option: echarts.EChartsOption | ((c: Palette) => echarts.EChartsOption); height?: number; onClick?: (p: unknown) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { c } = useTheme();
  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current, undefined, { renderer: "canvas" });
    const opt = typeof option === "function" ? option(c) : option;
    chart.setOption({
      backgroundColor: "transparent",
      textStyle: { fontFamily: FONT, color: c.ink2 },
      tooltip: { backgroundColor: c.panel, borderColor: c.line, textStyle: { color: c.text, fontFamily: FONT } },
      ...opt,
      ...(opt.tooltip ? { tooltip: { backgroundColor: c.panel, borderColor: c.line, textStyle: { color: c.text, fontFamily: FONT }, ...(opt.tooltip as object) } } : {}),
    });
    if (onClick) chart.on("click", onClick);
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(ref.current);
    return () => { ro.disconnect(); chart.dispose(); };
  }, [option, onClick, c]);
  return <div ref={ref} style={{ height }} className="w-full" />;
}

/** Axis styling shared by the ECharts charts. */
export const axis = (c: Palette) => ({
  axisLine: { lineStyle: { color: c.line } },
  axisTick: { show: false },
  axisLabel: { color: c.muted, fontSize: 11 },
  splitLine: { lineStyle: { color: c.grid } },
  nameTextStyle: { color: c.muted },
});

export function fmtL(v: number) {
  const a = Math.abs(v);
  if (a >= 1e7) return (v / 1e7).toFixed(2) + " Cr";
  if (a >= 1e5) return (v / 1e5).toFixed(2) + " L";
  return v.toLocaleString("en-IN", { maximumFractionDigits: 0 });
}
