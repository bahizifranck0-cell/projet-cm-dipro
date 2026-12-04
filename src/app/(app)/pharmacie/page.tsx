// Pharmacie : trois espaces. L'ancienne adresse (et ses onglets) ouvre l'espace correspondant.
import { redirect } from "next/navigation";
import { requireActor } from "@/server/auth/current";
import { pharmacySpaces } from "@/components/pharmacy/pharmacy-nav";

export default async function Page({ searchParams }: { searchParams: Promise<{ onglet?: string }> }) {
  const actor = await requireActor();
  const spaces = pharmacySpaces(actor);
  if (!spaces.length) redirect("/acces-refuse");
  const wanted = (await searchParams).onglet?.toLowerCase();
  const target = spaces.find((s) => wanted && (s.key === wanted || (wanted.startsWith("consommation") && s.key === "boutique"))) ?? spaces[0];
  redirect(target.href);
}
