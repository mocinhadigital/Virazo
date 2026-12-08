"use client";

import { useState } from "react";
import { LogOut } from "lucide-react";
import { createClient } from "@/utils/supabase/client";

type Variant = "sidebar" | "topbar" | "block" | "link";

const STYLES: Record<Variant, string> = {
  // Menu lateral (computador): botão cheio, bem visível.
  sidebar:
    "flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-white/20 text-sm font-medium text-white transition-colors hover:bg-white/10",
  // Barra de cima (celular): compacto, mas com texto.
  topbar:
    "flex items-center gap-1.5 rounded-full border border-white/20 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/10",
  // Blocos grandes (Configurações, painel).
  block:
    "inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-white/20 px-5 text-sm font-medium text-white transition-colors hover:bg-white/10",
  // Texto sublinhado, para frases como "Não é você? Sair da conta".
  link: "text-sm font-medium text-zinc-300 underline underline-offset-2 hover:text-white",
};

export default function SignOutButton({
  variant = "sidebar",
  label = "Sair da conta",
  className = "",
}: {
  variant?: Variant;
  label?: string;
  className?: string;
}) {
  const [loading, setLoading] = useState(false);

  async function handleSignOut() {
    if (loading) return;
    setLoading(true);
    try {
      const supabase = createClient();
      await supabase.auth.signOut();
    } finally {
      // Navegação completa (não router.push): zera qualquer dado da conta
      // antiga que ainda esteja na memória da página.
      window.location.assign("/login");
    }
  }

  return (
    <button
      type="button"
      onClick={handleSignOut}
      disabled={loading}
      className={`${STYLES[variant]} disabled:cursor-not-allowed disabled:opacity-60 ${className}`}
    >
      {variant !== "link" && <LogOut className="h-4 w-4" strokeWidth={2} />}
      {loading ? "Saindo..." : label}
    </button>
  );
}
