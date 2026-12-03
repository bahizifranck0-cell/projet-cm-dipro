import { redirect } from "next/navigation";
// Ancienne page « Rapports PDF » : tout l'export se fait désormais dans la zone unique du module Rapports.
export default function Page() { redirect("/rapports?vue=exporter"); }
