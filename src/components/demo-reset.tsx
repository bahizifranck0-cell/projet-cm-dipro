"use client";
import { useActionToast } from "@/components/ui/toast";
import { ConfirmSubmit } from "@/components/ui/confirm";
import { FormMessage } from "@/components/ui/form";
import { resetDemoAction } from "@/app/(app)/parametres/demo/actions";

export function DemoResetButton() {
  const [state, action] = useActionToast(resetDemoAction);
  return (<form action={action} className="space-y-2"><FormMessage state={state} />
    <ConfirmSubmit variant="danger" label="Remettre la démonstration à zéro" title="Remettre la démonstration à zéro ?" confirmLabel="Remettre à zéro"
      message="Toutes les opérations faites pendant la démonstration sont effacées et les données fictives d'origine sont rechargées. Les comptes administrateur réels sont gardés. Tout le monde est déconnecté." /></form>);
}
