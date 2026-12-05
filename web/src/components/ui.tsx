import type { ReactNode } from "react";

export function PageHeader({ title, sub, right }: { title: string; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className="mesh border-b border-line">
      <div className="flex flex-wrap items-end justify-between gap-4 px-8 pb-6 pt-8">
        <div>
          <h1 className="text-[28px] leading-tight text-text" style={{ fontWeight: 600, letterSpacing: "-0.025em" }}>{title}</h1>
          {sub && <div className="mt-1.5 text-sm text-ink2">{sub}</div>}
        </div>
        {right}
      </div>
    </div>
  );
}

export function Stat({ label, value, tone, sub, featured }: {
  label: string; value: ReactNode; tone?: "up" | "down"; sub?: ReactNode; featured?: boolean;
}) {
  if (featured) {
    return (
      <div className="rounded-[12px] bg-navy px-5 py-4 text-white" style={{ boxShadow: "var(--shadow-float)" }}>
        <div className="text-xs text-white/70">{label}</div>
        <div className="num mt-1 whitespace-nowrap text-[22px]" style={{ fontWeight: 500, letterSpacing: "-0.02em" }}>{value}</div>
        {sub && <div className="num text-xs text-white/70">{sub}</div>}
      </div>
    );
  }
  return (
    <div className="card px-5 py-4">
      <div className="text-xs text-muted">{label}</div>
      <div className={`num mt-1 whitespace-nowrap text-[22px] ${tone === "up" ? "text-up" : tone === "down" ? "text-down" : "text-text"}`}
        style={{ fontWeight: 500, letterSpacing: "-0.02em" }}>{value}</div>
      {sub && <div className="num text-xs text-muted">{sub}</div>}
    </div>
  );
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  return <div className="rounded-[6px] border border-down/30 bg-down/5 px-3 py-2 text-sm text-down">{String((error as Error).message ?? error)}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="px-8 py-16 text-center text-sm text-muted">{children}</div>;
}
