"use client";
// Boutique & Consommation : recherche de produits (prix, disponibilité), panier (ajout, retrait, quantités, sous-totaux, total),
// client (patient enregistré ou « Nouveau client ») et mode de paiement — une seule validation, une seule transaction.
import { useEffect, useId, useMemo, useState, useTransition } from "react";
import { Minus, Plus, Search, ShoppingCart, Trash2, UserRound, UserPlus, X } from "lucide-react";
import { useActionToast } from "@/components/ui/toast";
import { checkoutAction, salePatientsAction } from "@/app/(app)/pharmacie/actions";
import { Button, SubmitButton } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/form";

export type BoutiqueProduct = { id: string; name: string; price: string; currency: string; stock: number; min: number; unit: string; hasPhoto: boolean; shop: boolean };
export type BoutiquePatient = { id: string; name: string; number: string; allergies: string[]; admission: { id: string; type: string } | null };
type Mode = "CASH" | "CREDIT" | "ACCOUNT" | "INVOICE";

const fmt = (n: number, c: string) => `${n.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${c}`;
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const MODES: Record<Mode, { label: string; hint: string }> = {
  CASH: { label: "Payer maintenant", hint: "Encaissé dans la petite caisse pharmacie, reçu imprimable." },
  CREDIT: { label: "Crédit", hint: "Envoyé au Directeur général pour approbation ; la caisse ne bouge qu'au remboursement." },
  ACCOUNT: { label: "Au compte du patient", hint: "Facturé avec ses autres soins (urgences, hospitalisation)." },
  INVOICE: { label: "À régler à la caisse", hint: "Facture transmise à la caisse ; le paiement y sera enregistré." },
};

export function Boutique({ products, present, initialPatient, channel, admissionId, canCash, canCredit, cashOpen, methods }: {
  products: BoutiqueProduct[]; present: BoutiquePatient[]; initialPatient: BoutiquePatient | null; channel: string; admissionId: string | null;
  canCash: boolean; canCredit: boolean; cashOpen: string[]; methods: { code: string; name: string }[];
}) {
  const ids = useId();
  const [q, setQ] = useState("");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [client, setClient] = useState<"PATIENT" | "NEW">(initialPatient || channel !== "PHARMACIE" || !canCash ? "PATIENT" : "NEW");
  const [patient, setPatient] = useState<BoutiquePatient | null>(initialPatient);
  const [mode, setMode] = useState<Mode>(initialPatient && channel !== "PHARMACIE" ? "ACCOUNT" : canCash ? "CASH" : initialPatient ? "ACCOUNT" : "INVOICE");
  const [method, setMethod] = useState("CASH");
  const [requestKey] = useState(() => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`));
  const [state, action] = useActionToast(checkoutAction);

  const isNew = client === "NEW";
  const shown = useMemo(() => { const t = norm(q.trim()); return products.filter((p) => !t || norm(p.name).includes(t)); }, [q, products]);
  const lines = Object.entries(cart).map(([id, n]) => ({ p: products.find((x) => x.id === id)!, n })).filter((l) => l.p);
  const totals = lines.reduce<Record<string, number>>((t, l) => ((t[l.p.currency] = (t[l.p.currency] ?? 0) + Number(l.p.price) * l.n), t), {});
  const currencies = Object.keys(totals);
  const set = (id: string, n: number) => setCart((c) => { const x = { ...c }; const p = products.find((y) => y.id === id); if (!p || n <= 0) delete x[id]; else x[id] = Math.min(n, p.stock); return x; });

  const available: Mode[] = [...(canCash ? ["CASH" as const] : []), ...(!isNew && canCredit ? ["CREDIT" as const] : []), ...(!isNew ? ["ACCOUNT" as const] : []), "INVOICE"];
  useEffect(() => { if (!available.includes(mode)) setMode(available[0]); }); // le choix suit le type de client
  const hiddenForNew = isNew ? lines.filter((l) => !l.p.shop) : [];
  const cashClosed = mode === "CASH" && currencies.length === 1 && !cashOpen.includes(currencies[0]);
  const blocked = !lines.length || currencies.length > 1 || hiddenForNew.length > 0 || (client === "PATIENT" && !patient) || cashClosed;

  return (
    <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
      <section aria-labelledby={`${ids}-p`} className="min-w-0">
        <h2 id={`${ids}-p`} className="sr-only">Produits</h2>
        <label htmlFor={`${ids}-q`} className="mb-1.5 block text-sm font-medium text-ink/90">Rechercher un produit</label>
        <div className="relative mb-4">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <input id={`${ids}-q`} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom du médicament ou du produit…" className="field w-full pl-9" autoComplete="off" />
        </div>
        <p className="sr-only" aria-live="polite">{shown.length} produit{shown.length > 1 ? "s" : ""} trouvé{shown.length > 1 ? "s" : ""}</p>
        {shown.length === 0 ? <p className="rounded-2xl border border-dashed border-white/20 p-6 text-center text-sm text-muted">Aucun produit ne correspond à « {q} ».</p> : (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-3" aria-label="Produits">
            {shown.map((p) => {
              const inCart = cart[p.id] ?? 0, low = p.stock <= p.min, off = isNew && !p.shop;
              return (<li key={p.id} className="glass flex min-w-0 gap-3 rounded-2xl p-3">
                <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white/5">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {p.hasPhoto ? <img src={`/fichiers/produits/${p.id}/photo`} alt="" className="h-full w-full object-cover" /> : <ShoppingCart className="size-5 text-muted" aria-hidden />}
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <p className="font-semibold leading-tight">{p.name}</p>
                  <p className="text-sm"><span className="font-semibold">{fmt(Number(p.price), p.currency)}</span> <span className="text-muted">/ {p.unit}</span></p>
                  <p className={`text-xs ${p.stock === 0 ? "text-danger" : low ? "text-[#ffe7b3]" : "text-muted"}`}>{p.stock === 0 ? "Rupture de stock" : `Disponible : ${p.stock}${low ? " (stock bas)" : ""}`}{!p.shop && " · soins (patients)"}</p>
                  <div className="mt-auto pt-1">
                    {p.stock > 0 && !off && (inCart
                      ? <span className="text-xs text-brand-100">{inCart} dans le panier</span>
                      : <Button type="button" variant="secondary" className="!min-h-9" onClick={() => set(p.id, 1)} aria-label={`Ajouter ${p.name} au panier`}><Plus className="size-4" />Ajouter</Button>)}
                  </div>
                </div>
              </li>);
            })}
          </ul>
        )}
      </section>

      <aside className="glass h-fit min-w-0 rounded-2xl p-4 xl:sticky xl:top-6" aria-label="Panier">
        <form action={action} className="space-y-4">
          <h2 className="flex items-center gap-2 font-semibold"><ShoppingCart className="size-5" aria-hidden />Panier</h2>
          {lines.length === 0 ? <p className="text-sm text-muted">Panier vide : ajoutez des produits.</p> : (
            <ul className="space-y-3">{lines.map((l) => (
              <li key={l.p.id} className="rounded-xl border border-white/12 bg-white/5 p-2.5 text-sm">
                <div className="flex items-start justify-between gap-2"><span className="min-w-0 font-medium">{l.p.name}</span>
                  <button type="button" onClick={() => set(l.p.id, 0)} aria-label={`Retirer ${l.p.name} du panier`} className="rounded p-1 text-muted hover:text-ink"><Trash2 className="size-4" /></button></div>
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1">
                    <Button type="button" variant="secondary" className="!min-h-9 !px-2" onClick={() => set(l.p.id, l.n - 1)} aria-label={`Diminuer la quantité de ${l.p.name}`}><Minus className="size-4" /></Button>
                    <input type="number" min={1} max={l.p.stock} value={l.n} onChange={(e) => set(l.p.id, Math.max(1, Math.floor(Number(e.target.value)) || 1))} onFocus={(e) => e.target.select()} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} aria-label={`Quantité de ${l.p.name}`} className="field !min-h-9 w-16 text-center tabular-nums" />
                    <Button type="button" variant="secondary" className="!min-h-9 !px-2" disabled={l.n >= l.p.stock} onClick={() => set(l.p.id, l.n + 1)} aria-label={`Augmenter la quantité de ${l.p.name}`}><Plus className="size-4" /></Button>
                  </span>
                  <span className="text-right tabular-nums"><span className="block text-xs text-muted">{l.n} × {fmt(Number(l.p.price), l.p.currency)}</span><span className="font-semibold" aria-label={`Sous-total ${l.p.name}`}>{fmt(Number(l.p.price) * l.n, l.p.currency)}</span></span>
                </div>
                <input type="hidden" name="productId" value={l.p.id} /><input type="hidden" name="quantity" value={l.n} />
              </li>))}</ul>
          )}
          <p className="flex items-baseline justify-between border-t border-white/15 pt-2 font-semibold"><span>Total</span><span className="text-lg tabular-nums" aria-live="polite" data-testid="total">{currencies.length ? currencies.map((c) => fmt(totals[c], c)).join(" + ") : "—"}</span></p>
          {currencies.length > 1 && <p className="text-xs text-[#ffe7b3]" role="alert">Le panier mélange USD et CDF : faites une vente par devise.</p>}

          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-medium">Client</legend>
            <div className="grid grid-cols-2 gap-2">
              <Choice name="client" value="PATIENT" checked={client === "PATIENT"} onChange={() => setClient("PATIENT")} icon={<UserRound className="size-4" />}>Patient enregistré</Choice>
              <Choice name="client" value="NEW" checked={client === "NEW"} onChange={() => setClient("NEW")} icon={<UserPlus className="size-4" />}>Nouveau client</Choice>
            </div>
            {client === "PATIENT" ? <PatientPicker patient={patient} onPick={setPatient} present={present} /> : (
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-1">
                <label className="text-sm">Nom (facultatif)<input name="customerName" maxLength={120} className="field mt-1 w-full" placeholder="Nouveau client" /></label>
                <label className="text-sm">Téléphone (facultatif)<input name="customerPhone" maxLength={30} inputMode="tel" className="field mt-1 w-full" /></label>
                {hiddenForNew.length > 0 && <p className="text-xs text-danger sm:col-span-2 xl:col-span-1" role="alert">{hiddenForNew.map((l) => l.p.name).join(", ")} : réservé aux patients, retirez-le du panier.</p>}
              </div>
            )}
            {client === "PATIENT" && <input type="hidden" name="patientId" value={patient?.id ?? ""} />}
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-medium">Paiement</legend>
            <div className="grid gap-2">{available.map((m) => (
              <label key={m} className={`flex cursor-pointer items-start gap-2 rounded-xl border p-2.5 text-sm ${mode === m ? "border-brand-300 bg-brand-500/15" : "border-white/15 hover:bg-white/5"}`}>
                <input type="radio" name="mode" value={m} checked={mode === m} onChange={() => setMode(m)} className="mt-0.5 size-4" />
                <span><span className="font-medium">{MODES[m].label}</span><span className="block text-xs text-muted">{MODES[m].hint}</span></span>
              </label>))}</div>
            {mode === "CASH" && <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-1">
              <label className="text-sm">Moyen de paiement<select name="methodCode" value={method} onChange={(e) => setMethod(e.target.value)} className="field mt-1 w-full">{methods.map((x) => <option key={x.code} value={x.code}>{x.name}</option>)}</select></label>
              {method !== "CASH" && <label className="text-sm">Référence de la transaction{method === "MOBILE" && " *"}<input name="reference" required={method === "MOBILE"} maxLength={80} className="field mt-1 w-full" /></label>}
              {cashClosed && <p className="text-xs text-danger sm:col-span-2 xl:col-span-1" role="alert">La petite caisse pharmacie n&apos;est pas ouverte en {currencies[0]} : ouvrez-la dans Caisse avant d&apos;encaisser.</p>}
            </div>}
            {mode === "CREDIT" && <label className="block text-sm">Motif du crédit *<textarea name="creditReason" required maxLength={500} rows={2} className="field mt-1 w-full" placeholder="Pourquoi le patient ne peut pas payer maintenant" /></label>}
          </fieldset>

          {client === "PATIENT" && patient && patient.allergies.length > 0 && (
            <label className="flex items-start gap-2 rounded-xl border border-danger/50 bg-danger/10 p-3 text-sm"><input type="checkbox" name="allergyOverride" className="mt-0.5 size-4" />
              <span>Allergies connues : <strong>{patient.allergies.join(", ")}</strong>. Je confirme la vente malgré l&apos;alerte (si le système en signale une).</span></label>
          )}
          <input type="hidden" name="channel" value={channel} /><input type="hidden" name="requestKey" value={requestKey} />
          {admissionId && patient?.id === initialPatient?.id && <input type="hidden" name="admissionId" value={admissionId} />}
          <FormMessage state={state} />
          <SubmitButton className="w-full" disabled={blocked} pendingLabel="Enregistrement…">Valider la vente</SubmitButton>
          <p className="text-xs text-muted">Une seule transaction : stock, historique du patient et caisse sont mis à jour ensemble.</p>
        </form>
      </aside>
    </div>
  );
}

function Choice({ children, icon, ...p }: { children: React.ReactNode; icon: React.ReactNode; name: string; value: string; checked: boolean; onChange: () => void }) {
  return (
    <label className={`flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border px-2 text-center text-sm font-medium ${p.checked ? "border-brand-300 bg-brand-500/20" : "border-white/15 hover:bg-white/5"}`}>
      <input type="radio" {...p} className="sr-only" />{icon}{children}
    </label>
  );
}

function PatientPicker({ patient, onPick, present }: { patient: BoutiquePatient | null; onPick: (p: BoutiquePatient | null) => void; present: BoutiquePatient[] }) {
  const id = useId();
  const [q, setQ] = useState("");
  const [found, setFound] = useState<BoutiquePatient[] | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    const t = q.trim();
    if (t.length < 2) { setFound(null); return; }
    const h = setTimeout(() => start(async () => setFound(await salePatientsAction(t))), 250);
    return () => clearTimeout(h);
  }, [q]);
  if (patient) return (
    <div className="flex items-center justify-between gap-2 rounded-xl border border-brand-300/60 bg-brand-500/10 p-2.5 text-sm" aria-live="polite">
      <span className="min-w-0"><span className="block font-semibold">{patient.name}</span><span className="text-muted">{patient.number}{patient.admission && " · séjour en cours"}</span></span>
      <Button type="button" variant="ghost" className="!min-h-9" onClick={() => onPick(null)} aria-label="Changer de patient"><X className="size-4" />Changer</Button>
    </div>
  );
  const list = found ?? present;
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-sm">Rechercher le patient (nom, numéro ou téléphone)</label>
      <input id={id} type="search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} className="field w-full" autoComplete="off" placeholder="Ex. : KASONGO ou P-2026-…" />
      <p className="text-xs text-muted" aria-live="polite">{pending ? "Recherche…" : found ? `${found.length} résultat${found.length > 1 ? "s" : ""}` : present.length ? "Patients présents :" : "Tapez au moins deux lettres."}</p>
      {list.length > 0 && <ul className="max-h-56 space-y-1 overflow-y-auto" aria-label="Patients">{list.map((p) => (
        <li key={p.id}><button type="button" onClick={() => onPick(p)} className="w-full rounded-lg border border-white/12 px-2.5 py-2 text-left text-sm hover:bg-white/8">
          <span className="font-medium">{p.name}</span> <span className="text-muted">— {p.number}</span>{p.allergies.length > 0 && <span className="ml-1 text-xs text-danger">(allergie)</span>}
        </button></li>))}</ul>}
    </div>
  );
}
