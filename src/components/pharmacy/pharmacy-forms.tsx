"use client";
import { useState } from "react";
import { Plus } from "lucide-react";
import { useActionToast } from "@/components/ui/toast";
import { cancelPrescriptionAction, createProductAction, dispenseAction, reverseAction, stockAction, toggleProductAction, updateProductAction } from "@/app/(app)/pharmacie/actions";
import { Dialog } from "@/components/ui/dialog";
import { Button, SubmitButton } from "@/components/ui/button";
import { ConfirmSubmit } from "@/components/ui/confirm";
import { Field, FormMessage, Input, Select, Textarea } from "@/components/ui/form";

type Init = { name?: string; description?: string | null; unit?: string; price?: string; currency?: string; minStockLevel?: number; shopVisible?: boolean };
export function ProductForm({ id, initial = {} }: { id?: string; initial?: Init }) {
  const [state, action] = useActionToast(id ? updateProductAction.bind(null, id) : createProductAction);
  return (<form action={action} className="space-y-4">
    <div className="grid gap-4 sm:grid-cols-2"><Field label="Nom *" name="name" state={state}><Input name="name" required defaultValue={initial.name} state={state} /></Field>
      <Field label="Unité" name="unit" state={state} hint="Ex. : boîte, flacon, unité"><Input name="unit" defaultValue={initial.unit ?? "unité"} state={state} /></Field></div>
    <Field label="Description" name="description" state={state}><Textarea name="description" defaultValue={initial.description ?? ""} state={state} /></Field>
    <div className="grid gap-4 sm:grid-cols-3">
      <Field label="Prix *" name="price" state={state}><Input name="price" required inputMode="decimal" defaultValue={initial.price} state={state} /></Field>
      <Field label="Devise *" name="currency" state={state}><Select name="currency" defaultValue={initial.currency ?? "USD"} state={state}><option value="USD">USD</option><option value="CDF">CDF</option></Select></Field>
      <Field label="Seuil d'alerte *" name="minStockLevel" state={state}><Input name="minStockLevel" type="number" min={0} required defaultValue={initial.minStockLevel ?? 0} state={state} /></Field>
    </div>
    <Field label="Photo" name="photo" state={state} hint="JPEG, PNG ou WebP — 5 Mo maximum."><input name="photo" type="file" accept="image/jpeg,image/png,image/webp" className="field file:mr-3 file:rounded-lg file:border-0 file:bg-white/15 file:px-3 file:py-1.5 file:text-ink" /></Field>
    <label className="flex items-center gap-3 text-sm"><input type="checkbox" name="shopVisible" defaultChecked={initial.shopVisible ?? true} className="checkbox" />Visible dans la boutique</label>
    <FormMessage state={state} /><SubmitButton>{id ? "Enregistrer" : "Créer le produit"}</SubmitButton>
    {!id && <p className="text-xs text-muted">Le stock initial s&apos;ajoute ensuite par une « entrée en stock ».</p>}
  </form>);
}

export function StockForms({ id, lots = [] }: { id: string; lots?: { id: string; label: string }[] }) {
  const [mode, setMode] = useState<null | "entry" | "adjust">(null);
  const [state, action] = useActionToast(async (s, fd) => { const r = await stockAction(id, s, fd); if (r?.ok) setMode(null); return r; });
  return (<div className="flex flex-wrap gap-2">
    <Button onClick={() => setMode("entry")}><Plus className="size-4" />Entrée d&apos;un lot</Button>
    <Button variant="secondary" onClick={() => setMode("adjust")}>Correction d&apos;inventaire</Button>
    <Dialog open={!!mode} onClose={() => setMode(null)} title={mode === "adjust" ? "Correction d'inventaire" : "Entrée d'un lot"} size="sm">
      <form action={action} className="space-y-3">
        <input type="hidden" name="kind" value={mode ?? "entry"} />
        <Field label={mode === "adjust" ? "Écart (+ ou −) *" : "Quantité reçue *"} name="quantity" state={state}><Input name="quantity" type="number" required state={state} /></Field>
        {mode === "entry" ? <>
          <div className="grid grid-cols-2 gap-3">
            <Field label="N° de lot *" name="lotNumber" state={state}><Input name="lotNumber" required state={state} /></Field>
            <Field label="Péremption *" name="expiryDate" state={state}><Input name="expiryDate" type="date" required state={state} /></Field>
            <Field label="Prix d'achat (unité)" name="purchasePrice" state={state}><Input name="purchasePrice" inputMode="decimal" state={state} /></Field>
            <Field label="Prix de vente (unité)" name="salePrice" state={state} hint="Remplace le prix du produit."><Input name="salePrice" inputMode="decimal" state={state} /></Field>
          </div>
          <Field label="Fournisseur" name="supplier" state={state}><Input name="supplier" state={state} /></Field>
        </> : lots.length > 0 && <Field label="Lot concerné" name="lotId" state={state} hint="Par exemple pour retirer un lot périmé."><Select name="lotId" defaultValue="" state={state}><option value="">Automatique (le plus proche de la péremption)</option>{lots.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}</Select></Field>}
        <Field label={mode === "adjust" ? "Motif *" : "Référence / remarque"} name="reason" state={state}><Input name="reason" required={mode === "adjust"} state={state} /></Field>
        <FormMessage state={state} /><div className="flex justify-end"><SubmitButton>Enregistrer</SubmitButton></div>
      </form>
    </Dialog>
  </div>);
}

export function ReverseMovement({ productId, movementId }: { productId: string; movementId: string }) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionToast(reverseAction.bind(null, productId, movementId));
  return (<>
    <Button variant="ghost" className="!min-h-9 text-xs" onClick={() => setOpen(true)}>Annuler</Button>
    <Dialog open={open} onClose={() => setOpen(false)} title="Annuler cette consommation" size="sm">
      <form action={action} className="space-y-3"><p className="text-sm">Le produit revient en stock et la prestation est retirée du compte du patient (si elle n&apos;est pas encore facturée).</p>
        <Field label="Motif *" name="reason" state={state}><Input name="reason" required state={state} /></Field>
        <FormMessage state={state} /><div className="flex justify-end"><SubmitButton variant="danger">Annuler la consommation</SubmitButton></div></form>
    </Dialog>
  </>);
}

export function ToggleProduct({ id, active }: { id: string; active: boolean }) {
  const [state, action] = useActionToast(toggleProductAction.bind(null, id, !active));
  return (<form action={action}><FormMessage state={state} />{active
    ? <ConfirmSubmit variant="ghost" label="Retirer le produit" title="Retirer ce produit ?" confirmLabel="Retirer" message="Il n'apparaîtra plus à la vente ni pour les consommations. Son historique est conservé." />
    : <SubmitButton variant="secondary">Réactiver le produit</SubmitButton>}</form>);
}

type RxItem = { id: string; medication: string; detail: string; quantity: number | null; dispensedQty: number; productId: string | null };
type DMode = "CASH" | "CREDIT" | "ACCOUNT" | "INVOICE";
const DMODES: Record<DMode, string> = { CASH: "Payer maintenant (petite caisse pharmacie)", CREDIT: "Crédit (approbation du Directeur général)", ACCOUNT: "Au compte du patient", INVOICE: "À régler à la caisse" };
/** Délivrance d'une ordonnance (totale ou partielle) : produit et quantité par ligne, puis mode de paiement. */
export function DispenseForm({ id, items, products, allergies, canCash, canCredit, methods }: { id: string; items: RxItem[]; products: { id: string; name: string; stock: number }[]; allergies: string[]; canCash: boolean; canCredit: boolean; methods: { code: string; name: string }[] }) {
  const [key, setKey] = useState(() => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`));
  const [state, action] = useActionToast(async (s, fd) => { const r = await dispenseAction(id, s, fd); if (r?.ok) setKey(crypto.randomUUID()); return r; });
  const modes: DMode[] = [...(canCash ? ["CASH" as const] : []), ...(canCredit ? ["CREDIT" as const] : []), "ACCOUNT", "INVOICE"];
  const [mode, setMode] = useState<DMode>(modes[0]);
  const [method, setMethod] = useState("CASH");
  const guess = (m: string) => products.find((p) => p.name.toLowerCase().includes(m.toLowerCase().split(" ")[0]))?.id ?? "";
  return (<form action={action} className="space-y-3">
    {items.map((it) => {
      const left = it.quantity ? it.quantity - it.dispensedQty : null;
      return (<fieldset key={it.id} className="grid gap-2 rounded-xl border border-white/12 bg-white/5 p-3 sm:grid-cols-[1fr_1fr_110px]" disabled={left === 0}>
        <legend className="sr-only">{it.medication}</legend>
        <input type="hidden" name="itemId" value={it.id} />
        <div className="text-sm"><p className="font-semibold">{it.medication}</p><p className="text-muted">{it.detail || "Pas de posologie"}</p>
          <p className="text-muted">{it.quantity ? `Prescrit : ${it.quantity} · délivré : ${it.dispensedQty}${left ? ` · reste : ${left}` : " · complet"}` : it.dispensedQty ? `${it.dispensedQty} délivré(s)` : "Quantité non précisée"}</p></div>
        <Field label="Produit délivré" name={`product_${it.id}`} state={state}><Select name={`product_${it.id}`} defaultValue={it.productId ?? guess(it.medication)} state={state}><option value="">Choisir…</option>{products.map((p) => <option key={p.id} value={p.id} disabled={p.stock === 0}>{p.name} ({p.stock})</option>)}</Select></Field>
        <Field label="Quantité" name={`qty_${it.id}`} state={state}><Input name={`qty_${it.id}`} type="number" min={0} defaultValue={left ?? (it.dispensedQty ? 0 : 1)} state={state} /></Field>
      </fieldset>);
    })}
    {allergies.length > 0 && <label className="flex items-start gap-2 rounded-xl border border-danger/50 bg-danger/10 p-3 text-sm"><input type="checkbox" name="allergyOverride" className="mt-0.5 size-4" /><span>Allergies connues : <strong>{allergies.join(", ")}</strong>. Je confirme la délivrance malgré l&apos;alerte (si le système en signale une).</span></label>}
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Paiement" name="mode" state={state}><Select name="mode" value={mode} onChange={(e) => setMode(e.target.value as DMode)} state={state}>{modes.map((m) => <option key={m} value={m}>{DMODES[m]}</option>)}</Select></Field>
      {mode === "CASH" && <Field label="Moyen de paiement" name="methodCode" state={state}><Select name="methodCode" value={method} onChange={(e) => setMethod(e.target.value)} state={state}>{methods.map((m) => <option key={m.code} value={m.code}>{m.name}</option>)}</Select></Field>}
      {mode === "CASH" && method !== "CASH" && <Field label={`Référence${method === "MOBILE" ? " *" : ""}`} name="reference" state={state}><Input name="reference" required={method === "MOBILE"} state={state} /></Field>}
      {mode === "CREDIT" && <div className="sm:col-span-2"><Field label="Motif du crédit *" name="creditReason" state={state}><Textarea name="creditReason" required rows={2} state={state} /></Field></div>}
    </div>
    <input type="hidden" name="requestKey" value={key} />
    <FormMessage state={state} />
    <div className="flex flex-wrap justify-end gap-2"><SubmitButton pendingLabel="Délivrance…">Délivrer</SubmitButton></div>
  </form>);
}

export function CancelPrescription({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionToast(async (s, fd) => { const r = await cancelPrescriptionAction(id, s, fd); if (r?.ok) setOpen(false); return r; });
  return (<>
    <Button variant="ghost" onClick={() => setOpen(true)}>Annuler l&apos;ordonnance</Button>
    <Dialog open={open} onClose={() => setOpen(false)} title="Annuler l'ordonnance" size="sm">
      <form action={action} className="space-y-3">
        <Field label="Motif *" name="reason" state={state}><Input name="reason" required autoFocus state={state} /></Field>
        <FormMessage state={state} /><div className="flex justify-end"><SubmitButton variant="danger">Annuler l&apos;ordonnance</SubmitButton></div>
      </form>
    </Dialog>
  </>);
}
