"use client";
// Graphiques du module Rapports : courbes (évolution), histogrammes comparatifs (période choisie / précédente) et anneaux (répartition).
// Palette catégorielle validée sur la surface sombre de l'application ; légende toujours visible, info-bulle au survol,
// et valeurs lisibles dans un tableau (clavier, lecteur d'écran).
import { useState } from "react";

export type ChartPoint = { label: string; value: number };
export type ChartData = { kind: "line" | "bar" | "pie"; title: string; unit: "money" | "count" | "percent"; series: { name: string; points: ChartPoint[] }[]; empty?: string };

export const COLORS = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23"];
const W = 560, H = 200, PL = 48, PB = 26, PT = 12;
const GRIDC = "rgba(255,255,255,0.12)", TXT = "rgba(226,234,250,0.72)";

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v)), n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}
export function formatter(unit: ChartData["unit"]) {
  return (v: number) => unit === "money" ? `${v.toLocaleString("fr-FR", { maximumFractionDigits: v < 100 ? 2 : 0 })} $` : unit === "percent" ? `${Math.round(v)} %` : v.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
}
const axisFmt = (v: number) => (v >= 1e6 ? `${(v / 1e6).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} M` : v >= 1e4 ? `${(v / 1e3).toLocaleString("fr-FR", { maximumFractionDigits: 0 })} k` : v.toLocaleString("fr-FR", { maximumFractionDigits: 1 }));
const cut = (s: string, n = 12) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function Legend({ names }: { names: string[] }) {
  if (names.length < 2) return null;
  return <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">{names.map((n, i) => <li key={n} className="flex items-center gap-1.5"><span className="inline-block size-2.5 rounded-sm" style={{ background: COLORS[i % COLORS.length] }} aria-hidden />{n}</li>)}</ul>;
}

function ValueTable({ c, fmt }: { c: ChartData; fmt: (v: number) => string }) {
  const labels = c.series[0]?.points.map((p) => p.label) ?? [];
  return (
    <details className="mt-2 text-xs"><summary className="cursor-pointer text-muted">Voir les valeurs</summary>
      <div className="scroll-area" tabIndex={0} role="region" aria-label={`Valeurs : ${c.title}`}><table className="mt-2 w-full text-left"><thead><tr><th className="py-1 font-medium text-muted">Libellé</th>{c.series.map((s) => <th key={s.name} className="py-1 text-right font-medium text-muted">{s.name}</th>)}</tr></thead>
        <tbody>{labels.map((l, i) => <tr key={`${l}${i}`} className="border-t border-white/10"><td className="py-1">{l}</td>{c.series.map((s) => <td key={s.name} className="py-1 text-right tabular-nums">{fmt(s.points[i]?.value ?? 0)}</td>)}</tr>)}</tbody></table></div>
    </details>
  );
}

function Tip({ x, label, rows }: { x: number; label: string; rows: { name: string; value: string; color: string }[] }) {
  return (
    <div className="pointer-events-none absolute top-8 z-10 rounded-lg border border-white/20 bg-brand-950/95 px-2.5 py-1.5 text-xs shadow-lg" style={{ left: `${Math.max(0, Math.min(70, x))}%` }} role="status">
      <span className="block text-muted">{label}</span>
      {rows.map((r) => <span key={r.name} className="flex items-center gap-1.5"><span className="inline-block size-2 rounded-sm" style={{ background: r.color }} aria-hidden />{rows.length > 1 && <span className="text-muted">{r.name}</span>}<strong className="tabular-nums text-ink">{r.value}</strong></span>)}
    </div>
  );
}

function Cartesian({ c, fmt }: { c: ChartData; fmt: (v: number) => string }) {
  const [hover, setHover] = useState<number | null>(null);
  const labels = c.series[0]?.points.map((p) => p.label) ?? [];
  const n = Math.max(1, labels.length);
  const max = niceMax(Math.max(0, ...c.series.flatMap((s) => s.points.map((p) => p.value))));
  const plotW = W - PL - 8, plotH = H - PT - PB, slot = plotW / n;
  const y = (v: number) => PT + plotH - (v / max) * plotH;
  const every = Math.max(1, Math.ceil(n / 10));
  const xc = (i: number) => PL + i * slot + slot / 2;
  const bw = Math.max(4, Math.min(26, (slot * 0.72) / c.series.length - 2));
  return (
    <div className="relative" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${c.title}. Valeurs détaillées dans « Voir les valeurs ».`}>
        {[0, 0.25, 0.5, 0.75, 1].map((t) => (
          <g key={t}><line x1={PL} x2={W - 4} y1={y(max * t)} y2={y(max * t)} stroke={GRIDC} strokeWidth={1} />
            <text x={PL - 6} y={y(max * t) + 4} textAnchor="end" fontSize={10} fill={TXT}>{axisFmt(max * t)}</text></g>
        ))}
        {c.kind === "bar" && c.series.map((s, si) => s.points.map((p, i) => {
          const x = xc(i) - (bw * c.series.length + 2 * (c.series.length - 1)) / 2 + si * (bw + 2), top = y(p.value), h = PT + plotH - top, r = Math.min(3, h, bw / 2);
          return h > 0 ? <path key={`${si}-${i}`} d={`M${x},${PT + plotH} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${PT + plotH} Z`} fill={COLORS[si % COLORS.length]} opacity={hover === null || hover === i ? 1 : 0.45} /> : null;
        }))}
        {c.kind === "line" && c.series.map((s, si) => (
          <g key={s.name}>
            <polyline points={s.points.map((p, i) => `${xc(i)},${y(p.value)}`).join(" ")} fill="none" stroke={COLORS[si % COLORS.length]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {hover !== null && s.points[hover] && <circle cx={xc(hover)} cy={y(s.points[hover].value)} r={4} fill={COLORS[si % COLORS.length]} stroke="#0b1f4a" strokeWidth={2} />}
          </g>
        ))}
        {c.kind === "line" && hover !== null && <line x1={xc(hover)} x2={xc(hover)} y1={PT} y2={PT + plotH} stroke={GRIDC} strokeWidth={1} />}
        {labels.map((l, i) => (
          <g key={`${l}${i}`}>
            {i % every === 0 && <text x={xc(i)} y={H - 8} textAnchor="middle" fontSize={10} fill={TXT}>{cut(l)}</text>}
            <rect x={PL + i * slot} y={PT} width={slot} height={plotH} fill="transparent" onMouseEnter={() => setHover(i)} />
          </g>
        ))}
      </svg>
      {hover !== null && <Tip x={(xc(hover) / W) * 100 - 8} label={labels[hover]} rows={c.series.map((s, si) => ({ name: s.name, value: fmt(s.points[hover]?.value ?? 0), color: COLORS[si % COLORS.length] }))} />}
      <Legend names={c.series.map((s) => s.name)} />
    </div>
  );
}

function Donut({ c, fmt }: { c: ChartData; fmt: (v: number) => string }) {
  const [hover, setHover] = useState<number | null>(null);
  const pts = c.series[0]?.points ?? [];
  const total = pts.reduce((a, p) => a + p.value, 0) || 1;
  const R = 70, r = 44, cx = 80, cy = 80;
  let a = -Math.PI / 2;
  const arcs = pts.map((p, i) => {
    const b = a + (2 * Math.PI * p.value) / total, large = b - a > Math.PI ? 1 : 0;
    const P = (ang: number, rad: number) => `${cx + rad * Math.cos(ang)},${cy + rad * Math.sin(ang)}`;
    const d = pts.length === 1 ? `M${cx},${cy - R} A${R},${R} 0 1 1 ${cx - 0.01},${cy - R} L${cx - 0.01},${cy - r} A${r},${r} 0 1 0 ${cx},${cy - r} Z`
      : `M${P(a, R)} A${R},${R} 0 ${large} 1 ${P(b, R)} L${P(b, r)} A${r},${r} 0 ${large} 0 ${P(a, r)} Z`;
    a = b;
    return <path key={p.label} d={d} fill={COLORS[i % COLORS.length]} stroke="#0b1f4a" strokeWidth={pts.length > 1 ? 2 : 0} opacity={hover === null || hover === i ? 1 : 0.45} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} />;
  });
  const h = hover !== null ? pts[hover] : null;
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
      <svg viewBox="0 0 160 160" className="size-40 shrink-0" role="img" aria-label={`${c.title} : ${pts.map((p) => `${p.label} ${fmt(p.value)}`).join(", ")}`}>
        {arcs}
        <text x={cx} y={cy - 2} textAnchor="middle" fontSize={h ? 15 : 13} fontWeight={600} fill="#fff">{h ? `${Math.round((h.value / total) * 100)} %` : fmt(pts.reduce((x, p) => x + p.value, 0))}</text>
        <text x={cx} y={cy + 14} textAnchor="middle" fontSize={9} fill={TXT}>{h ? cut(h.label, 16) : "Total"}</text>
      </svg>
      <ul className="w-full space-y-1.5 text-sm">
        {pts.map((p, i) => (
          <li key={p.label} className="flex items-center justify-between gap-3" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <span className="flex min-w-0 items-center gap-2"><span className="inline-block size-2.5 shrink-0 rounded-sm" style={{ background: COLORS[i % COLORS.length] }} aria-hidden /><span className="truncate">{p.label}</span></span>
            <span className="shrink-0 tabular-nums"><strong>{fmt(p.value)}</strong> <span className="text-muted">· {Math.round((p.value / total) * 100)} %</span></span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ReportChart({ chart }: { chart: ChartData }) {
  const fmt = formatter(chart.unit);
  const pts = chart.series.flatMap((s) => s.points);
  const empty = chart.empty || !pts.length || pts.every((p) => !p.value);
  return (
    <figure className="glass rounded-2xl p-4">
      <figcaption className="mb-3 text-sm font-semibold">{chart.title}</figcaption>
      {empty ? <p className="py-8 text-center text-sm text-muted">{chart.empty ?? "Aucune donnée sur la période."}</p> : (<>
        {chart.kind === "pie" ? <Donut c={chart} fmt={fmt} /> : <Cartesian c={chart} fmt={fmt} />}
        <ValueTable c={chart} fmt={fmt} />
      </>)}
    </figure>
  );
}
