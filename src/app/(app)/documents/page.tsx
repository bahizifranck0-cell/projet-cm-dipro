import { redirect } from "next/navigation";
// La bibliothèque documentaire est désormais dans Paramètres → Documents (les anciens liens y mènent).
export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams;
  redirect(`/parametres/documents${q ? `?q=${encodeURIComponent(q)}` : ""}`);
}
