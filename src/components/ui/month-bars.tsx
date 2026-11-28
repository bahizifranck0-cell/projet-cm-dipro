"use client";
// Histogramme mensuel à une série (évolution sur 12 mois) : barres fines arrondies à l'extrémité, posées sur la ligne de base,
// espacement de 2 px, grille discrète, info-bulle au survol et au clavier, tableau des valeurs pour la lecture sans le graphique.
// Couleur de série validée sur la surface sombre de l'application (#338ced, contraste ≥ 3:1).
import { useState } from "react";

type Point = { key: string; label: string; value: number };
const W = 560, H = 180, PAD_L = 44, PAD_B = 22, PAD_T = 10;

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v)), n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

export function MonthBars({ title, points, format }: { title: string; points: Point[]; format: "money" | "count" }) {
  const [hover, setHover] = useState<number | null>(null);
  const fmt = (v: number) => (format === "money" ? `${v.toLocaleString("fr-FR", { maximumFractionDigits: 0 })} $` : v.toLocaleString("fr-FR"));
  const max = niceMax(Math.max(...points.map((p) => p.value)));
  const plotW = W - PAD_L - 6, plotH = H - PAD_T - PAD_B;
  const slot = plotW / points.length, bw = Math.max(6, Math.min(26, slot - 2 - slot * 0.35));
  const y = (v: number) => PAD_T + plotH - (v / max) * plotH;
  const bar = (x: number, v: number) => {
    const top = y(v), h = PAD_T + plotH - top, r = Math.min(4, h, bw / 2);
    if (h <= 0) return "";
    return `M${x},${PAD_T + plotH} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${PAD_T + plotH} Z`;
  };
  const h = hover !== null ? points[hover] : null;
  return (
    <figure className="relative">
      <figcaption className="mb-2 text-sm font-semibold">{title}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${title} : ${points.map((p) => `${p.label} ${fmt(p.value)}`).join(", ")}`} onMouseLeave={() => setHover(null)}>
        {[0, 0.5, 1].map((t) => (
          <g key={t}>
            <line x1={PAD_L} x2={W - 4} y1={y(max * t)} y2={y(max * t)} stroke="rgba(255,255,255,0.12)" strokeWidth={1} />
            <text x={PAD_L - 6} y={y(max * t) + 4} textAnchor="end" fontSize={10} fill="rgba(226,234,250,0.72)">{fmt(max * t)}</text>
          </g>
        ))}
        {points.map((p, i) => {
          const x = PAD_L + i * slot + (slot - bw) / 2;
          return (
            <g key={p.key}>
              <path d={bar(x, p.value)} fill="#338ced" opacity={hover === null || hover === i ? 1 : 0.45} />
              <rect x={PAD_L + i * slot} y={PAD_T} width={slot} height={plotH} fill="transparent" tabIndex={0} aria-label={`${p.label} : ${fmt(p.value)}`}
                onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} />
              {(i % 2 === 0 || points.length <= 6) && <text x={PAD_L + i * slot + slot / 2} y={H - 6} textAnchor="middle" fontSize={10} fill="rgba(226,234,250,0.72)">{p.label}</text>}
            </g>
          );
        })}
      </svg>
      {h && hover !== null && (
        <div className="pointer-events-none absolute top-6 rounded-lg border border-white/20 bg-brand-950/95 px-2.5 py-1.5 text-xs shadow-lg" style={{ left: `${Math.min(80, ((PAD_L + hover * slot) / W) * 100)}%` }} role="status">
          <span className="block text-muted">{h.label}</span><strong className="text-ink tabular-nums">{fmt(h.value)}</strong>
        </div>
      )}
      <details className="mt-1 text-xs"><summary className="cursor-pointer text-muted">Voir les valeurs</summary>
        <table className="mt-2 w-full text-left"><thead><tr><th className="py-1 font-medium text-muted">Mois</th><th className="py-1 text-right font-medium text-muted">Valeur</th></tr></thead>
          <tbody>{points.map((p) => <tr key={p.key} className="border-t border-white/10"><td className="py-1">{p.label}</td><td className="py-1 text-right tabular-nums">{fmt(p.value)}</td></tr>)}</tbody></table>
      </details>
    </figure>
  );
}
