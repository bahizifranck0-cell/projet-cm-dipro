import { redirect } from "next/navigation";
import { requireActor } from "@/server/auth/current";
import { isDemo } from "@/lib/demo";
import { demoSnapshotInfo } from "@/server/services/demo-data";
import { Alert, Card, PageHeader } from "@/components/ui/card";
import { DemoResetButton } from "@/components/demo-reset";
import { fmtDateTime } from "@/lib/labels";

// §13 : un bouton réservé à l'administrateur remet les données de démonstration à zéro.
export const metadata = { title: "Démonstration" };
export default async function Page() {
  const actor = await requireActor();
  if (!actor.isSuperAdmin || !isDemo()) redirect("/acces-refuse");
  const info = await demoSnapshotInfo();
  return (<div className="space-y-5">
    <PageHeader title="Données de démonstration" subtitle="Toutes fictives — instance de démonstration uniquement" />
    <Card className="space-y-3">
      <p className="text-sm">Avant ou après une présentation, rechargez l&apos;état d&apos;origine : 26 patients avec 3 mois d&apos;historique, 10 lits en 4 chambres, 30 médicaments, 15 analyses, 2 entreprises sous convention, caisses et dépenses.</p>
      {info.tables ? <p className="text-sm text-muted">État d&apos;origine enregistré le {fmtDateTime(info.takenAt)}.</p> : <Alert tone="warning">Aucun état d&apos;origine : relancez le déploiement pour le créer.</Alert>}
      {info.tables > 0 && <DemoResetButton />}
    </Card>
  </div>);
}
