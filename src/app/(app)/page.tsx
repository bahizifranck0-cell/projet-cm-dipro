import Link from "next/link";
import type { ReactNode } from "react";
import {
  ArrowDown, ArrowRight, ArrowUp, Banknote, BedDouble, Bell, CalendarDays, ChartColumn, ChartLine, ChevronDown, CircleAlert, CircleCheck, Coins,
  ConciergeBell, CreditCard, Database, Download, FlaskConical, Hand, Info, Package, Pill, Search, ShieldCheck, ShieldPlus, Siren, Stethoscope, Syringe, TriangleAlert, Users, Wallet,
} from "lucide-react";
import { requireActor } from "@/server/auth/current";
import { can } from "@/server/auth/actor";
import { db } from "@/server/db";
import { todayBounds } from "@/lib/normalize";
import { unreadCounts } from "@/server/services/notifications";
import { categoriesFor } from "@/server/services/report-hub";
import { FINANCE_RANGES, hospitalDashboard, SERVICE_PERIODS, type ActivityKind, type FinanceRange, type ServicePeriod, type StockLevel } from "@/server/services/hospital-dashboard";
import { notificationTotal } from "@/components/nav";
import { Avatar } from "@/components/avatar";
import { FinanceChart, ServiceBars, ServiceDonut, Sparkline } from "@/components/dashboard/charts";
import { usd } from "@/components/dashboard/format";
import { ThemeToggle } from "@/components/dashboard/theme-toggle";

export const metadata = { title: "Tableau de bord" };

// Teintes de la maquette (variables définies dans globals.css, section .hdash)
type Tint = "blue" | "green" | "red" | "orange" | "purple";
const soft = (t: Tint) => `var(--hd-${t}-soft)`;
const ink = (t: Tint) => `var(--hd-${t}-text)`;
const solid: Record<Tint, string> = { blue: "#2f6bf6", green: "#1fb36b", red: "#ef4444", orange: "#f59e0b", purple: "#9b6bf2" };

function Delta({ now, before, unit = "pct", invert = false, suffix = "vs hier", fmt = (v: number) => v.toLocaleString("fr-FR") }: { now: number; before: number; unit?: "pct" | "abs"; invert?: boolean; suffix?: string; fmt?: (v: number) => string }) {
  const diff = Math.round((now - before) * 100) / 100;
  if (!diff) return <p className="mt-1 text-sm font-medium whitespace-nowrap hd-muted">= {suffix.replace(/^vs /, "")}</p>;
  const up = diff > 0, good = invert ? !up : up;
  const txt = unit === "abs" || !before ? `${up ? "+" : "−"}${fmt(Math.abs(diff))}` : `${up ? "+" : "−"}${Math.abs(Math.round((diff / Math.abs(before)) * 100))}%`;
  const Arrow = up ? ArrowUp : ArrowDown;
  return <p className="mt-1 flex items-center gap-1 text-sm font-semibold whitespace-nowrap" style={{ color: good ? "var(--hd-green-text)" : "var(--hd-red-text)" }}><Arrow className="size-4" aria-hidden />{txt} <span className="font-medium hd-muted">{suffix}</span></p>;
}

function IconTile({ tint, children, size = "lg" }: { tint: Tint; children: ReactNode; size?: "lg" | "md" }) {
  return <span aria-hidden className={`grid shrink-0 place-items-center ${size === "lg" ? "size-16 rounded-2xl" : "size-11 rounded-full"}`} style={{ background: soft(tint), color: ink(tint) }}>{children}</span>;
}

function Kpi({ href, tint, icon, label, value, children, spark }: { href?: string; tint: Tint; icon: ReactNode; label: string; value: ReactNode; children?: ReactNode; spark?: number[] }) {
  const long = typeof value === "string" && value.length > 14;
  const wrapLabel = long || label.length > 18;
  const body = (
    <div className="hd-card relative flex h-full items-center gap-4 overflow-hidden p-4 sm:p-5">
      <IconTile tint={tint}>{icon}</IconTile>
      <div className="relative z-10 min-w-0 flex-1">
        <p className={`text-[17px] leading-tight font-semibold ${wrapLabel ? "" : "whitespace-nowrap"}`}>{label}</p>
        <p className={`mt-1 font-bold tabular-nums ${long ? "text-lg leading-snug" : "text-[32px] leading-none whitespace-nowrap"}`}>{value}</p>
        {children}
      </div>
      {spark && spark.length > 1 && <span className="pointer-events-none absolute right-3 bottom-3 opacity-60"><Sparkline points={spark} color={solid[tint]} /></span>}
    </div>
  );
  return href ? <Link href={href} className="block rounded-[1.25rem] transition hover:-translate-y-0.5">{body}</Link> : body;
}

function Panel({ title, icon, action, children, className = "" }: { title: string; icon: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={`hd-card min-w-0 p-4 sm:p-6 ${className}`}>
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-3">
        <span aria-hidden className="flex">{icon}</span>
        <h2 className="mr-auto text-[22px] font-bold whitespace-nowrap">{title}</h2>
        <div className="ml-auto max-w-full">{action}</div>
      </div>
      {children}
    </section>
  );
}

function Pills<K extends string>({ options, active, href, label }: { options: Record<K, string>; active: K; href: (k: K) => string; label: string }) {
  return (
    <nav aria-label={label} className="flex max-w-full overflow-x-auto rounded-full border p-1 text-sm sm:text-[15px]" style={{ borderColor: "var(--hd-line)", background: "var(--hd-card)" }}>
      {(Object.keys(options) as K[]).map((k) => (
        <Link key={k} href={href(k)} scroll={false} aria-current={k === active ? "true" : undefined}
          className="flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1.5 font-medium whitespace-nowrap transition sm:px-3.5"
          style={k === active ? { background: "var(--hd-blue)", color: "#fff" } : { color: "var(--hd-text)" }}>
          {options[k]}{k === active && k === Object.keys(options)[0] && <ChevronDown className="size-4" aria-hidden />}
        </Link>
      ))}
    </nav>
  );
}

const STOCK_STATUS: Record<StockLevel, { label: string; tint: Tint; Icon: typeof CircleAlert }> = {
  critique: { label: "Critique", tint: "red", Icon: CircleAlert },
  faible: { label: "Faible", tint: "orange", Icon: TriangleAlert },
  surveiller: { label: "À surveiller", tint: "blue", Icon: Info },
  ok: { label: "OK", tint: "green", Icon: CircleCheck },
};
function productIcon(name: string) {
  const n = name.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  if (/serum|perf|seringue|inject|catheter/.test(n)) return { Icon: Syringe, tint: "blue" as Tint };
  if (/gant/.test(n)) return { Icon: Hand, tint: "blue" as Tint };
  if (/masque|bavette/.test(n)) return { Icon: ShieldPlus, tint: "blue" as Tint };
  if (/sirop|flacon|solution|amox/.test(n)) return { Icon: Pill, tint: "orange" as Tint };
  return { Icon: Pill, tint: "blue" as Tint };
}
const ACTIVITY: Record<ActivityKind, { chip: string; tint: Tint; Icon: typeof Users }> = {
  patient: { chip: "Patient", tint: "blue", Icon: Users },
  rdv: { chip: "RDV", tint: "blue", Icon: CalendarDays },
  stock: { chip: "Stock", tint: "orange", Icon: Package },
  caisse: { chip: "Caisse", tint: "green", Icon: CreditCard },
  admission: { chip: "Admission", tint: "purple", Icon: BedDouble },
};
const CHIP_TINT: Record<ActivityKind, Tint> = { patient: "green", rdv: "blue", stock: "orange", caisse: "green", admission: "blue" };
const EXTRA_ICON: Record<string, { Icon: typeof Users; tint: Tint }> = {
  reception: { Icon: ConciergeBell, tint: "blue" }, medecin: { Icon: Stethoscope, tint: "green" }, labo: { Icon: FlaskConical, tint: "purple" },
  pharmacie: { Icon: Pill, tint: "orange" }, "grande-caisse": { Icon: Banknote, tint: "green" }, admin: { Icon: ShieldCheck, tint: "blue" },
};
const TONE_TINT = { blue: "blue", green: "green", amber: "orange", red: "red" } as const;

const time = (d: Date) => d >= todayBounds().start
  ? d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lubumbashi" })
  : d.toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "Africa/Lubumbashi" });
const localDay = (d: Date) => new Date(d.getTime() + 2 * 3600e3).toISOString().slice(0, 10);

/** Tableau de bord unique : même présentation pour tous ; le contenu suit les droits du rôle. */
export default async function Dashboard({ searchParams }: { searchParams: Promise<{ rep?: string; fin?: string }> }) {
  const actor = await requireActor();
  const sp = await searchParams;
  const [d, counts, photo] = await Promise.all([
    hospitalDashboard(actor, { services: sp.rep as ServicePeriod, finance: sp.fin as FinanceRange }),
    unreadCounts(actor),
    actor.employeeId ? db.employee.findUnique({ where: { id: actor.employeeId }, select: { photoPath: true } }) : null,
  ]);
  const bell = notificationTotal(counts);
  const q = (rep: string, fin: string) => `/?${new URLSearchParams({ ...(rep !== "jour" ? { rep } : {}), ...(fin !== "30j" ? { fin } : {}) })}`.replace(/\?$/, "");
  const canSearch = can(actor, "patients", "view");
  const k = d.kpis;
  const finDays = { "7j": 7, "30j": 30, "90j": 91, "1a": 365 }[d.financeRange];
  const finPdf = d.finance?.scope === "all" && categoriesFor(actor).some((c) => c.key === "finances")
    ? `/rapports/pdf?cat=finances&du=${localDay(new Date(Date.now() - (finDays - 1) * 86400e3))}&au=${localDay(new Date())}` : null;
  const nothing = !k.patients && !k.beds && !k.revenue && d.extras.length === 0 && !d.services && !d.stock && !d.finance && d.activity.length === 0;

  return (
    <div id="hdash" data-theme="light" className="hdash -mx-1 p-4 sm:-mx-2 sm:p-6 lg:p-7">
      {/* ── En-tête ── */}
      <header className="mb-6 flex flex-wrap items-center gap-4">
        <div className="mr-auto min-w-0">
          <h1 className="text-[30px] leading-tight font-extrabold tracking-tight sm:text-[38px]">Tableau de bord</h1>
          <p className="text-lg" style={{ color: "var(--hd-sub)" }}>Vue d&apos;ensemble de l&apos;hôpital</p>
        </div>
        {canSearch && (
          <form action="/patients" role="search" className="order-last flex w-full items-center gap-3 rounded-full border px-5 py-3 sm:order-none sm:w-80" style={{ background: "var(--hd-card)", borderColor: "var(--hd-line)" }}>
            <Search className="size-5 shrink-0" aria-hidden style={{ color: "var(--hd-sub)" }} />
            <input name="q" type="search" aria-label="Rechercher un patient" placeholder="Rechercher une information…" className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-[var(--hd-muted)]" style={{ color: "var(--hd-text)" }} />
          </form>
        )}
        <div className="flex items-center gap-3">
          <Link href="/parametres" className="flex items-center gap-3 rounded-full pr-2" title="Mon compte et paramètres">
            <span className="rounded-full p-0.5" style={{ background: "var(--hd-blue-soft)" }}><Avatar employeeId={actor.employeeId} hasPhoto={!!photo?.photoPath} name={actor.displayName} size={52} /></span>
            <span className="hidden min-w-0 sm:block">
              <span className="block max-w-48 truncate text-[17px] font-bold">{actor.displayName}</span>
              <span className="flex items-center gap-1 text-[15px]" style={{ color: "var(--hd-sub)" }}>{actor.roleName}<ChevronDown className="size-4" aria-hidden /></span>
            </span>
          </Link>
          <ThemeToggle target="hdash" />
          <Link href="/notifications" aria-label={bell ? `Notifications : ${bell} non lue${bell > 1 ? "s" : ""}` : "Notifications : aucune non lue"}
            className="relative inline-flex size-12 items-center justify-center rounded-full" style={{ background: "var(--hd-blue-soft)", color: "var(--hd-text)" }}>
            <Bell className="size-6" aria-hidden fill="currentColor" />
            {bell > 0 && <span aria-hidden className="absolute -top-1 -right-1 grid min-w-6 place-items-center rounded-full border-2 px-1 text-xs font-bold text-white" style={{ background: "#d92d3a", borderColor: "var(--hd-bg)" }}>{bell > 99 ? "99+" : bell}</span>}
          </Link>
        </div>
      </header>

      {nothing && <p className="hd-card p-6 text-center hd-muted">Aucun module n&apos;est encore attribué à votre rôle. Contactez le Super Administrateur.</p>}

      {/* ── Indicateurs du jour ── */}
      {(k.patients || k.beds || k.revenue) && (
        <section aria-label="Indicateurs du jour" className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {k.patients && <Kpi href={can(actor, "reception", "view") ? "/reception" : "/patients"} tint="blue" icon={<Users className="size-8" fill="currentColor" />} label="Patients du jour" value={k.patients.value} spark={k.patients.spark}><Delta now={k.patients.value} before={k.patients.previous} /></Kpi>}
          {k.beds && (
            <Link href="/hospitalisation" className="block rounded-[1.25rem] transition hover:-translate-y-0.5">
              <div className="hd-card h-full p-4 sm:p-5">
                <div className="flex items-center gap-4">
                  <IconTile tint="green"><BedDouble className="size-8" /></IconTile>
                  <div><p className="text-[17px] leading-tight font-semibold">Lits occupés</p><p className="mt-1 text-[32px] leading-none font-bold tabular-nums">{k.beds.occupied} / {k.beds.total}</p></div>
                </div>
                {(() => { const pct = k.beds.total ? Math.round((k.beds.occupied / k.beds.total) * 100) : 0; return (
                  <div className="mt-4 flex items-center gap-3">
                    <div className="h-3 flex-1 overflow-hidden rounded-full" style={{ background: "var(--hd-soft)" }} role="progressbar" aria-label="Taux d'occupation des lits" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><div className="h-full rounded-full" style={{ width: `${pct}%`, background: solid.green }} /></div>
                    <span className="text-[17px] font-bold tabular-nums">{pct}%</span>
                  </div>); })()}
              </div>
            </Link>
          )}
          {k.emergencies && <Kpi href="/hospitalisation" tint="red" icon={<Siren className="size-8" />} label="Urgences" value={k.emergencies.value} spark={k.emergencies.spark}><Delta now={k.emergencies.value} before={k.emergencies.previous} unit="abs" invert /></Kpi>}
          {k.revenue && <Kpi href={k.revenue.scope === "all" && can(actor, "finance", "view") ? "/finance" : "/caisse"} tint="purple" icon={<Coins className="size-8" />} label={k.revenue.scope === "all" ? "Recettes du jour" : "Encaissé aujourd'hui"} value={usd(k.revenue.value)} spark={k.revenue.spark}><Delta now={k.revenue.value} before={k.revenue.previous} fmt={usd} /></Kpi>}
        </section>
      )}

      {/* ── Indicateurs propres au service (rôles sans vue complète) ── */}
      {d.extras.map((s) => { const ic = EXTRA_ICON[s.key] ?? { Icon: ChartColumn, tint: "blue" as Tint }; return (
        <section key={s.key} aria-label={s.title} className="mb-6">
          <h2 className="mb-3 px-1 text-[15px] font-bold tracking-wide uppercase" style={{ color: "var(--hd-sub)" }}>{s.title}</h2>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {s.cards.map((c) => { const t: Tint = c.tone ? TONE_TINT[c.tone] : ic.tint; return (
              <Kpi key={c.label} href={c.href} tint={t} icon={<ic.Icon className="size-8" />} label={c.label} value={c.value}>{c.hint && <p className="mt-1 text-sm hd-muted">{c.hint}</p>}</Kpi>); })}
          </div>
        </section>); })}

      {/* ── Répartition par service + alertes de stock ── */}
      {(d.services || d.stock) && (
        <div className={`mb-6 grid gap-6 ${d.services && d.stock ? "xl:grid-cols-[1.5fr_1fr]" : ""}`}>
          {d.services && (
            <Panel title="Répartition par service" icon={<ChartColumn className="size-7" style={{ color: "var(--hd-blue)" }} strokeWidth={3} />}
              action={<Pills label="Période de la répartition" options={SERVICE_PERIODS} active={d.servicesPeriod} href={(p) => q(p, d.financeRange)} />}>
              <div className="@container"><div className="grid items-center gap-6 @[600px]:grid-cols-[1.55fr_1fr]">
                <div className="flex min-w-0 flex-col items-center gap-4 sm:flex-row">
                  <ServiceDonut rows={d.services.rows} total={d.services.total} />
                  <ul className="w-full min-w-0 flex-1 space-y-3 text-[15px]">
                    {d.services.rows.length === 0 && <li className="hd-muted">Aucune arrivée sur la période.</li>}
                    {d.services.rows.map((r) => (
                      <li key={r.name} className="grid grid-cols-[auto_minmax(4.5rem,1fr)_auto_auto] items-center gap-x-2.5" title={r.name}>
                        <span className="size-3 rounded-full" style={{ background: r.color }} aria-hidden />
                        <span className="truncate font-medium">{r.name}</span>
                        <span className="text-right font-bold tabular-nums">{r.count}</span>
                        <span className="w-12 text-right tabular-nums" style={{ color: "var(--hd-sub)" }}>{r.pct.toLocaleString("en-US", { minimumFractionDigits: 1 })}%</span>
                      </li>))}
                  </ul>
                </div>
                <div className="mx-auto w-full max-w-md @[600px]:border-l @[600px]:pl-5" style={{ borderColor: "var(--hd-line)" }}><ServiceBars rows={d.services.rows} /></div>
              </div></div>
            </Panel>
          )}
          {d.stock && (
            <Panel title="Stock Alerte" icon={<TriangleAlert className="size-8" fill={solid.red} color="#fff" strokeWidth={2.2} />}
              action={<Link href="/pharmacie/stock" className="flex items-center gap-1 text-[16px] font-semibold" style={{ color: "var(--hd-blue-text)" }}>Voir tout<ArrowRight className="size-5" aria-hidden /></Link>}>
              <div className="scroll-area -mx-1 px-1"><table className="w-full text-sm sm:text-[15px]">
                <thead><tr style={{ background: "var(--hd-soft)" }}>
                  <th scope="col" className="rounded-l-xl px-3 py-3 text-left font-semibold">Produit</th>
                  <th scope="col" className="px-2 py-3 text-left font-semibold whitespace-nowrap">Stock restant</th>
                  <th scope="col" className="rounded-r-xl px-3 py-3 text-left font-semibold">Statut</th>
                </tr></thead>
                <tbody>
                  {d.stock.rows.length === 0 && <tr><td colSpan={3} className="px-3 py-6 text-center hd-muted">Aucun produit enregistré à la pharmacie.</td></tr>}
                  {d.stock.rows.map((r) => { const st = STOCK_STATUS[r.level], pi = productIcon(r.name); return (
                    <tr key={r.id} className="border-b last:border-0" style={{ borderColor: "var(--hd-line)" }}>
                      <td className="px-3 py-2.5"><Link href={`/pharmacie/produits/${r.id}`} className="flex items-center gap-3 font-medium"><span aria-hidden className="hidden size-9 shrink-0 place-items-center rounded-lg sm:grid" style={{ background: soft(pi.tint), color: ink(pi.tint) }}><pi.Icon className="size-5" /></span><span className="min-w-0">{r.name}</span></Link></td>
                      <td className="px-2 py-2.5 whitespace-nowrap"><strong className="tabular-nums">{r.quantity}</strong> {r.unit}</td>
                      <td className="px-3 py-2.5"><span className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-semibold whitespace-nowrap" style={{ background: soft(st.tint), color: ink(st.tint) }}><st.Icon className="size-[18px]" aria-hidden />{st.label}</span></td>
                    </tr>); })}
                </tbody>
              </table></div>
            </Panel>
          )}
        </div>
      )}

      {/* ── Analyse financière + activité récente ── */}
      {(d.finance || d.activity.length > 0) && (
        <div className={`grid gap-6 ${d.finance ? "xl:grid-cols-[1.85fr_1.15fr]" : ""}`}>
          {d.finance && (
            <Panel title={d.finance.scope === "all" ? "Analyse financière" : "Analyse de ma caisse"} icon={<Database className="size-7" style={{ color: "var(--hd-blue)" }} strokeWidth={2.6} />}
              action={<div className="flex items-center gap-3">
                <Pills label="Période de l'analyse financière" options={FINANCE_RANGES} active={d.financeRange} href={(r) => q(d.servicesPeriod, r)} />
                {finPdf && <a href={finPdf} aria-label="Télécharger le rapport financier (PDF)" title="Télécharger le rapport financier (PDF)" className="grid size-11 place-items-center rounded-xl border" style={{ borderColor: "var(--hd-line)", color: "var(--hd-text)" }}><Download className="size-5" aria-hidden /></a>}
              </div>}>
              <div className="grid gap-5 lg:grid-cols-[1fr_210px]">
                <div className="min-w-0">
                  <ul className="mb-2 flex flex-wrap justify-center gap-x-6 gap-y-1 text-[15px] font-medium" aria-label="Légende">
                    <li className="flex items-center gap-2"><span className="size-3.5 rounded-full" style={{ background: solid.blue }} aria-hidden />Recettes</li>
                    <li className="flex items-center gap-2"><span className="size-3.5 rounded-full" style={{ background: "#a77bf3" }} aria-hidden />Dépenses</li>
                    <li className="flex items-center gap-2"><span className="size-3.5 rounded-full" style={{ background: "#22b573" }} aria-hidden />Solde</li>
                  </ul>
                  <FinanceChart points={d.finance.points} />
                  {d.finance.rateMissing && <p className="mt-1 text-xs hd-muted">Aucun taux de change saisi : les montants en francs congolais ne sont pas convertis.</p>}
                </div>
                <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-1">
                  {([
                    { label: "Recettes", v: d.finance.totals.rev, prev: d.finance.totals.revPrev, tint: "blue" as Tint, Icon: Wallet },
                    { label: "Dépenses", v: d.finance.totals.exp, prev: d.finance.totals.expPrev, tint: "purple" as Tint, Icon: Wallet },
                    { label: "Solde", v: d.finance.totals.bal, prev: null, tint: "green" as Tint, Icon: ChartLine },
                  ]).map((t) => (
                    <div key={t.label} className="flex items-center gap-4 rounded-2xl p-4" style={{ background: soft(t.tint) }}>
                      <t.Icon className="size-11 shrink-0" style={{ color: solid[t.tint] }} fill={t.Icon === Wallet ? "currentColor" : "none"} stroke={t.Icon === Wallet ? "var(--hd-card)" : "currentColor"} aria-hidden />
                      <div className="min-w-0"><p className="text-[16px] font-medium">{t.label}</p><p className="text-[26px] leading-tight font-bold tabular-nums">{usd(t.v)}</p>
                        {t.prev !== null && <Delta now={t.v} before={t.prev} suffix="vs préc." fmt={usd} />}</div>
                    </div>))}
                </div>
              </div>
            </Panel>
          )}
          {d.activity.length > 0 && (
            <Panel title="Activité récente" icon={<Bell className="size-7" style={{ color: "var(--hd-blue)" }} fill="currentColor" />}
              action={<Link href="/notifications" className="flex items-center gap-1 text-[16px] font-semibold" style={{ color: "var(--hd-blue-text)" }}>Voir tout<ArrowRight className="size-5" aria-hidden /></Link>}>
              <ul className="divide-y" style={{ borderColor: "var(--hd-line)" }}>
                {d.activity.map((a) => { const m = ACTIVITY[a.kind], chip = CHIP_TINT[a.kind]; return (
                  <li key={a.id} style={{ borderColor: "var(--hd-line)" }}>
                    <Link href={a.href} className="flex items-center gap-3 py-3">
                      <IconTile tint={m.tint} size="md"><m.Icon className="size-5" fill={a.kind === "patient" ? "currentColor" : "none"} /></IconTile>
                      <span className="min-w-0 flex-1"><span className="line-clamp-2 text-[15px] leading-snug font-bold">{a.title}</span><span className="block truncate text-sm" style={{ color: "var(--hd-sub)" }}>{a.subtitle}</span></span>
                      <span className="text-sm whitespace-nowrap tabular-nums" style={{ color: "var(--hd-sub)" }}>{time(a.at)}</span>
                      <span className="min-w-[4.5rem] rounded-lg px-2 py-1 text-center text-xs font-semibold" style={{ background: soft(chip), color: ink(chip) }}>{m.chip}</span>
                    </Link>
                  </li>); })}
              </ul>
            </Panel>
          )}
        </div>
      )}
    </div>
  );
}
