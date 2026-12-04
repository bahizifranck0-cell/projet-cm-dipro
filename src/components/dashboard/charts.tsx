"use client";
// Graphiques du tableau de bord : mini-courbes des cartes, anneau et histogramme par service, analyse financière.
// Info-bulle au survol (et au doigt) ; chaque graphique a aussi son tableau de valeurs pour les lecteurs d'écran.
import { useId, useState } from "react";
import { nf, usd } from "./format";

const kFmt = (v: number) => (Math.abs(v) >= 1000 ? `${nf(v / 1000, Math.abs(v) < 10000 && v % 1000 ? 1 : 0)}K` : nf(v));
function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v)), n = v / p;
  return (n <= 1 ? 1 : n <= 1.5 ? 1.5 : n <= 2 ? 2 : n <= 3 ? 3 : n <= 4 ? 4 : n <= 5 ? 5 : n <= 7.5 ? 7.5 : 10) * p;
}

/** Courbe décorative des cartes d'indicateurs (tendance des 7 derniers jours). */
export function Sparkline({ points, color }: { points: number[]; color: string }) {
  const id = useId().replace(/:/g, "");
  if (points.length < 2) return null;
  const W = 120, H = 56, max = Math.max(...points, 1);
  const xy = points.map((v, i) => [(i / (points.length - 1)) * W, H - 6 - (v / max) * (H - 14)] as const);
  const line = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-12 w-[88px] shrink-0" aria-hidden preserveAspectRatio="none">
      <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={color} stopOpacity="0.35" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient></defs>
      <path d={`${line} L${W},${H} L0,${H} Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

type ServiceRow = { name: string; count: number; pct: number; color: string };
const shortName = (n: string) => { const w = n.split(/\s+/)[0]; return n.length <= 10 ? n : w.length <= 10 ? w : w.slice(0, 6); };

export function ServiceDonut({ rows, total }: { rows: ServiceRow[]; total: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const R = 80, r = 52, C = 100;
  let a0 = -Math.PI / 2;
  const arcs = rows.filter((x) => x.count > 0).map((x) => {
    const a1 = a0 + (x.count / total) * Math.PI * 2, large = a1 - a0 > Math.PI ? 1 : 0;
    const p = (rad: number, ang: number) => `${(C + rad * Math.cos(ang)).toFixed(2)},${(C + rad * Math.sin(ang)).toFixed(2)}`;
    const full = a1 - a0 >= Math.PI * 2 - 1e-6;
    const d = full
      ? `M${C},${C - R} A${R},${R} 0 1 1 ${C - 0.01},${C - R} L${C - 0.01},${C - r} A${r},${r} 0 1 0 ${C},${C - r} Z`
      : `M${p(R, a0)} A${R},${R} 0 ${large} 1 ${p(R, a1)} L${p(r, a1)} A${r},${r} 0 ${large} 0 ${p(r, a0)} Z`;
    const out = { d, row: x, mid: (a0 + a1) / 2 };
    a0 = a1;
    return out;
  });
  const h = hover !== null ? arcs[hover] : null;
  return (
    <div className="relative mx-auto aspect-square w-full max-w-[150px] shrink-0 @[680px]:max-w-[190px]">
      <svg viewBox="0 0 200 200" className="size-full" role="img" aria-label={`Répartition de ${total} patients par service`}>
        {total === 0 ? <circle cx={C} cy={C} r={(R + r) / 2} fill="none" stroke="var(--hd-line)" strokeWidth={R - r} /> :
          arcs.map((a, i) => (
            <path key={a.row.name} d={a.d} fill={a.row.color} stroke="var(--hd-card)" strokeWidth="1.5"
              style={{ transform: hover === i ? `translate(${Math.cos(a.mid) * 4}px, ${Math.sin(a.mid) * 4}px)` : undefined, transition: "transform .15s" }}
              onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onClick={() => setHover(hover === i ? null : i)}>
              <title>{`${a.row.name} : ${a.row.count} (${a.row.pct.toLocaleString("fr-FR")} %)`}</title>
            </path>))}
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="text-[34px] leading-none font-bold tabular-nums">{h ? h.row.count : total}</span>
        <span className="mt-1 text-base font-semibold">{h ? shortName(h.row.name) : "Patients"}</span>
      </div>
    </div>
  );
}

export function ServiceBars({ rows }: { rows: ServiceRow[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 250, H = 230, PL = 30, PB = 28, PT = 22;
  const raw = Math.max(...rows.map((x) => x.count), 4);
  const stepV = niceMax(raw / 4) % 1 ? Math.ceil(raw / 4) : niceMax(raw / 4);
  const max = stepV * 4;
  const ticks = [0, 1, 2, 3, 4].map((i) => stepV * i);
  const bw = Math.min(40, ((W - PL - 8) / Math.max(rows.length, 1)) * 0.78), step = (W - PL - 8) / Math.max(rows.length, 1);
  const y = (v: number) => H - PB - (v / max) * (H - PB - PT);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Patients par service (histogramme)">
      {ticks.map((t) => <g key={t}><line x1={PL} x2={W} y1={y(t)} y2={y(t)} stroke="var(--hd-line)" /><text x={PL - 8} y={y(t) + 4} textAnchor="end" fontSize="13" fill="var(--hd-sub)">{nf(t, 1)}</text></g>)}
      {rows.map((x, i) => {
        const cx = PL + 4 + step * i + step / 2;
        return (
          <g key={x.name} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} opacity={hover === null || hover === i ? 1 : 0.55}>
            <rect x={cx - bw / 2} y={y(x.count)} width={bw} height={Math.max(H - PB - y(x.count), 0)} rx="4" fill={x.color}><title>{`${x.name} : ${x.count}`}</title></rect>
            <text x={cx} y={y(x.count) - 6} textAnchor="middle" fontSize="15" fontWeight="700" fill="var(--hd-text)">{x.count}</text>
            <text x={cx} y={H - 10} textAnchor="middle" fontSize="12" fontWeight="600" fill="var(--hd-sub)">{shortName(x.name)}</text>
          </g>
        );
      })}
    </svg>
  );
}

type FinPoint = { label: string; rev: number; exp: number; bal: number };
export function FinanceChart({ points }: { points: FinPoint[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const id = useId().replace(/:/g, "");
  const W = 440, H = 250, PL = 40, PB = 28, PT = 10;
  const hi = niceMax(Math.max(...points.flatMap((p) => [p.rev, p.exp, p.bal]), 1));
  const lo = Math.min(0, ...points.map((p) => p.bal)) < 0 ? -niceMax(-Math.min(...points.map((p) => p.bal))) : 0;
  const n = points.length, step = (W - PL - 6) / n;
  const y = (v: number) => PT + ((hi - v) / (hi - lo)) * (H - PB - PT);
  const ticks = [0, 1, 2, 3].map((i) => lo + ((hi - lo) / 3) * i);
  const bw = Math.max(Math.min(step * 0.32, 11), 1.5);
  const cx = (i: number) => PL + step * i + step / 2;
  const line = points.map((p, i) => `${i ? "L" : "M"}${cx(i).toFixed(1)},${y(p.bal).toFixed(1)}`).join(" ");
  const every = Math.max(1, Math.ceil(n / 5));
  const dots = points.map((_, i) => i).filter((i) => n <= 13 || i % every === 1);
  const h = hover !== null ? points[hover] : null;
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Recettes, dépenses et solde sur la période">
        <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#3b82f6" /><stop offset="1" stopColor="#1d5be6" /></linearGradient></defs>
        {ticks.map((t) => <g key={t}><line x1={PL} x2={W} y1={y(t)} y2={y(t)} stroke="var(--hd-line)" /><text x={PL - 10} y={y(t) + 4} textAnchor="end" fontSize="13" fontWeight="600" fill="var(--hd-text)">{kFmt(t)}</text></g>)}
        {points.map((p, i) => (
          <g key={i}>
            {hover === i && <rect x={PL + step * i} y={PT} width={step} height={H - PB - PT} fill="var(--hd-soft)" />}
            <rect x={cx(i) - bw - 1} y={y(Math.max(p.rev, 0))} width={bw} height={Math.abs(y(0) - y(p.rev))} rx="2" fill={`url(#${id})`} />
            <rect x={cx(i) + 1} y={y(Math.max(p.exp, 0))} width={bw} height={Math.abs(y(0) - y(p.exp))} rx="2" fill="#a77bf3" />
          </g>
        ))}
        <path d={line} fill="none" stroke="#22b573" strokeWidth="2.6" strokeLinejoin="round" strokeLinecap="round" />
        {dots.map((i) => <circle key={i} cx={cx(i)} cy={y(points[i].bal)} r="4.5" fill="#22b573" stroke="var(--hd-card)" strokeWidth="1.5" />)}
        {points.map((p, i) => i % every === 0 ? <text key={i} x={cx(i)} y={H - 8} textAnchor="middle" fontSize="13" fill="var(--hd-sub)">{p.label}</text> : null)}
        {points.map((p, i) => <rect key={i} x={PL + step * i} y={PT} width={step} height={H - PB - PT} fill="transparent" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onClick={() => setHover(hover === i ? null : i)} />)}
      </svg>
      {h && hover !== null && (
        <div className="pointer-events-none absolute top-2 z-10 min-w-40 rounded-xl border px-3 py-2 text-xs shadow-lg" role="status"
          style={{ left: `clamp(0px, calc(${(cx(hover) / W) * 100}% - 80px), calc(100% - 170px))`, background: "var(--hd-card)", borderColor: "var(--hd-line)" }}>
          <p className="mb-1 font-semibold">{h.label}</p>
          <p className="flex justify-between gap-3"><span>Recettes</span><strong className="tabular-nums">{usd(h.rev)}</strong></p>
          <p className="flex justify-between gap-3"><span>Dépenses</span><strong className="tabular-nums">{usd(h.exp)}</strong></p>
          <p className="flex justify-between gap-3"><span>Solde cumulé</span><strong className="tabular-nums">{usd(h.bal)}</strong></p>
        </div>
      )}
      <table className="sr-only"><caption>Analyse financière</caption><thead><tr><th>Période</th><th>Recettes</th><th>Dépenses</th><th>Solde cumulé</th></tr></thead>
        <tbody>{points.map((p, i) => <tr key={i}><td>{p.label}</td><td>{usd(p.rev)}</td><td>{usd(p.exp)}</td><td>{usd(p.bal)}</td></tr>)}</tbody></table>
    </div>
  );
}
