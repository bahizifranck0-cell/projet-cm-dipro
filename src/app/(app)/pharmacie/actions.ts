"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { actionActor } from "@/server/auth/current";
import * as ph from "@/server/services/pharmacy";
import { runAction, str, type ActionState } from "@/server/actions/result";

const photoOf = async (fd: FormData) => { const f = fd.get("photo"); return f instanceof File && f.size > 0 ? Buffer.from(await f.arrayBuffer()) : undefined; };
const input = (fd: FormData) => ({ name: str(fd, "name"), description: str(fd, "description"), unit: str(fd, "unit"), price: str(fd, "price"), currency: str(fd, "currency"), minStockLevel: str(fd, "minStockLevel"), shopVisible: fd.get("shopVisible") === "on" });
const r = () => { for (const x of ["/pharmacie/ordonnances", "/pharmacie/boutique", "/pharmacie/stock"]) revalidatePath(x); };

export async function createProductAction(_: ActionState, fd: FormData): Promise<ActionState> {
  let id = "";
  const res = await runAction(async () => { id = (await ph.createProduct(await actionActor(), input(fd), await photoOf(fd))).id; });
  if (res?.ok) redirect(`/pharmacie/produits/${id}?cree=1`);
  return res;
}
export async function updateProductAction(id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => { await ph.updateProduct(await actionActor(), id, input(fd), await photoOf(fd)); revalidatePath(`/pharmacie/produits/${id}`); r(); return "Produit enregistré."; });
}
export async function stockAction(id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => {
    const a = await actionActor();
    if (fd.get("kind") === "adjust") await ph.adjustStock(a, id, str(fd, "quantity"), str(fd, "reason") ?? "", str(fd, "lotId"));
    else await ph.stockEntry(a, id, str(fd, "quantity"), str(fd, "reason"), { lotNumber: str(fd, "lotNumber"), expiryDate: str(fd, "expiryDate"), purchasePrice: str(fd, "purchasePrice"), salePrice: str(fd, "salePrice"), supplier: str(fd, "supplier") });
    revalidatePath(`/pharmacie/produits/${id}`); r(); return fd.get("kind") === "adjust" ? "Correction enregistrée." : "Lot entré en stock.";
  });
}
/** Boutique & Consommation : une vente (panier, client, paiement). Ouvre ensuite la fiche de la vente (référence, reçu). */
export async function checkoutAction(_: ActionState, fd: FormData): Promise<ActionState> {
  let id = "";
  const res = await runAction(async () => {
    const ids = fd.getAll("productId").map(String), qtys = fd.getAll("quantity").map(String);
    const out = await ph.checkout(await actionActor(), {
      lines: ids.map((productId, i) => ({ productId, quantity: qtys[i] })), client: str(fd, "client"), patientId: str(fd, "patientId"),
      customerName: str(fd, "customerName"), customerPhone: str(fd, "customerPhone"), mode: str(fd, "mode"), methodCode: str(fd, "methodCode"), reference: str(fd, "reference"),
      creditReason: str(fd, "creditReason"), channel: str(fd, "channel") ?? "PHARMACIE", admissionId: str(fd, "admissionId"), requestKey: str(fd, "requestKey"), allergyOverride: fd.get("allergyOverride") === "on",
    });
    id = out.sale.id;
    r(); revalidatePath("/caisse"); revalidatePath("/credits");
  });
  if (res?.ok) redirect(`/pharmacie/ventes/${id}?ok=1`);
  return res;
}

/** Recherche d'un patient enregistré pour la Boutique (nom, numéro, téléphone). */
export async function salePatientsAction(q: string): Promise<ph.SalePatient[]> {
  try { return await ph.salePatients(await actionActor(), q); } catch { return []; }
}
export async function reverseAction(productId: string, movementId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => { await ph.reverseConsumption(await actionActor(), movementId, str(fd, "reason") ?? ""); revalidatePath(`/pharmacie/produits/${productId}`); return "Consommation annulée."; });
}
export async function toggleProductAction(id: string, active: boolean, _: ActionState): Promise<ActionState> {
  return runAction(async () => { await ph.setProductActive(await actionActor(), id, active); revalidatePath(`/pharmacie/produits/${id}`); r(); return active ? "Produit réactivé." : "Produit retiré."; });
}

export async function dispenseAction(prescriptionId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => {
    const lines = fd.getAll("itemId").map(String).map((itemId) => ({ itemId, productId: str(fd, `product_${itemId}`) ?? "", quantity: str(fd, `qty_${itemId}`) ?? "" }))
      .filter((l) => l.quantity && l.quantity !== "0");
    const res = await ph.dispensePrescription(await actionActor(), prescriptionId, {
      lines, allergyOverride: fd.get("allergyOverride") === "on", mode: str(fd, "mode") ?? "INVOICE", methodCode: str(fd, "methodCode"), reference: str(fd, "reference"),
      creditReason: str(fd, "creditReason"), requestKey: str(fd, "requestKey"),
    });
    r(); revalidatePath("/caisse"); revalidatePath("/credits");
    const head = `${res.complete ? "Ordonnance délivrée" : "Délivrance enregistrée"} — ${res.sale.number}`;
    if (res.coveredBy) return `${head} : prise en charge par ${res.coveredBy}, rien à payer.`;
    if (res.payment) return `${head} : payé, reçu ${res.payment.number} (petite caisse pharmacie).`;
    if (res.credit) return `${head} : crédit envoyé au Directeur général pour approbation.`;
    if (!res.invoice) return `${head} : ajouté au compte du patient.`;
    return `${head} : facture ${res.invoice.number} à régler à la caisse.`;
  });
}
export async function cancelPrescriptionAction(prescriptionId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => { await ph.cancelPrescription(await actionActor(), prescriptionId, str(fd, "reason") ?? ""); r(); return "Ordonnance annulée."; });
}
