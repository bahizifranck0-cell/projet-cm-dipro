import { redirect } from "next/navigation";

// L'ancien « Tableau de bord du directeur » est fusionné dans le tableau de bord unique (page d'accueil).
// Cette adresse reste valable pour les favoris : elle y redirige.
export default function Page() {
  redirect("/");
}
