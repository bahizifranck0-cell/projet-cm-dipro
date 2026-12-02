import { requirePage } from "@/server/auth/current";
import { can } from "@/server/auth/actor";
import { activeForm } from "@/server/services/specialties";
import { MATERNITY_CONTEXTS } from "@/server/services/hospitalization";
import { Alert, Card, PageHeader } from "@/components/ui/card";
import { FormBuilder } from "../specialites/forms";

export const metadata = { title: "Formulaires de maternité" };
export default async function Page() {
  const actor = await requirePage("settings", "view");
  const edit = can(actor, "settings", "update");
  const forms = await Promise.all(MATERNITY_CONTEXTS.map(async (m) => ({ ...m, form: await activeForm(null, m.context as never) })));
  return (
    <div className="space-y-5">
      <PageHeader title="Formulaires de maternité" subtitle="Les questions des fiches que les sages-femmes remplissent pendant un séjour en maternité" />
      <Card>
        <h2 className="mb-2 text-lg font-semibold">À quoi sert cette page ?</h2>
        <p className="text-sm">Pendant un séjour en <strong>maternité</strong>, la sage-femme ou le médecin remplit des fiches dans le dossier du séjour (onglet « Maternité »). Chaque hôpital pose ses propres questions : c&apos;est ici qu&apos;on décide <strong>quelles questions</strong> contient chacune des 4 fiches.</p>
        <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm">
          <li><strong>Ici</strong>, pour chaque fiche, ajoutez les questions : par exemple « Âge de la grossesse (semaines) » en nombre, « Mode d&apos;accouchement » en liste de choix (voie basse, césarienne), « Poids de naissance (g) »…</li>
          <li>Faites <strong>valider</strong> la fiche par les responsables médicaux (case « Formulaire validé par les professionnels de santé »), puis enregistrez : une nouvelle version est créée, les anciennes fiches déjà remplies ne changent pas.</li>
          <li>Ensuite, à l&apos;hospitalisation d&apos;une patiente en <strong>maternité</strong>, l&apos;équipe ouvre le séjour → onglet <strong>Maternité</strong> → choisit la fiche (suivi prénatal, accouchement, nouveau-né ou suivi postnatal) et répond aux questions. La fiche est datée, signée au nom de son auteur et inscrite dans le cahier de la patiente ; un nouveau-né peut recevoir son propre dossier.</li>
        </ol>
      </Card>
      <Alert tone="warning" title="À valider par les responsables médicaux">Le contenu exact de ces fiches doit être défini avec les sages-femmes et médecins. Aucun champ médical n'est imposé par le logiciel.</Alert>
      {forms.map((f) => (
        <Card key={f.context}>
          <h2 className="mb-3 text-lg font-semibold">{f.label}</h2>
          {edit ? <FormBuilder specialtyId={null} context={f.context as never} initial={(f.form?.fields ?? []) as never} validated={f.form?.validated ?? false} version={f.form?.version ?? null} />
            : <p className="text-sm text-muted">{f.form ? `Version ${f.form.version}` : "Aucun champ défini."}</p>}
        </Card>
      ))}
    </div>
  );
}
