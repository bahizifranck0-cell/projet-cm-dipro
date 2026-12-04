"use client";
// Lune de l'en-tête : bascule le tableau de bord entre la version claire et la version sombre (mémorisé sur ce poste).
import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

const KEY = "cmdpro.dashboard.theme";
export function ThemeToggle({ target }: { target: string }) {
  const [dark, setDark] = useState(false);
  useEffect(() => { try { setDark(localStorage.getItem(KEY) === "dark"); } catch {} }, []);
  useEffect(() => { document.getElementById(target)?.setAttribute("data-theme", dark ? "dark" : "light"); }, [dark, target]);
  const toggle = () => setDark((d) => { try { localStorage.setItem(KEY, d ? "light" : "dark"); } catch {} return !d; });
  const label = dark ? "Passer en affichage clair" : "Passer en affichage sombre";
  return (
    <button type="button" onClick={toggle} aria-label={label} title={label} aria-pressed={dark}
      className="inline-flex size-12 items-center justify-center rounded-full transition hover:brightness-95" style={{ background: "var(--hd-blue-soft)", color: "var(--hd-text)" }}>
      {dark ? <Sun className="size-6" aria-hidden /> : <Moon className="size-6" aria-hidden fill="currentColor" />}
    </button>
  );
}
