"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BarChart3, Sparkles, ChevronRight } from "lucide-react";
import { useIsCriarVideoActive } from "./useCriarVideoHash";
import ComoUsarButton from "./guide/ComoUsarButton";
import SignOutButton from "./SignOutButton";

const ROUTE_TITLES: Record<string, string> = {
  "/dashboard/configuracoes": "Configurações",
  "/dashboard/series": "Séries",
  "/dashboard/videos": "Vídeos",
  "/dashboard/planos": "Planos",
  "/dashboard/guias": "Guias",
  "/dashboard/contato": "Fale Conosco",
};

export default function TopBar({ isAdmin = false }: { isAdmin?: boolean }) {
  const pathname = usePathname();
  const isCriarVideo = useIsCriarVideoActive();
  const matchedRoute = Object.entries(ROUTE_TITLES).find(([prefix]) => pathname?.startsWith(prefix));
  const isCreateSeries = pathname === "/dashboard/series/nova";
  // A página de Configurações mostra seu próprio título centralizado sobre
  // o conteúdo (igual à referência), então omite o título aqui em cima
  // só nesta rota — nenhuma outra página muda.
  const hideTitle = pathname === "/dashboard/configuracoes";
  const pageTitle = isCriarVideo ? "Criar vídeo" : pathname === "/dashboard" ? "Início" : (matchedRoute?.[1] ?? "Painel");

  return (
    <header
      className={`${
        isCreateSeries ? "static" : "sticky top-0 z-30"
      } border-b border-white/[0.06] bg-[#05050a]/80 backdrop-blur-md`}
    >
      <div className="flex h-16 items-center justify-between px-4 sm:px-6 lg:px-8">
        <Link href="/dashboard" className="flex items-center gap-2 lg:hidden">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-[#4C3BFF] to-[#A855F7]">
            <Sparkles className="h-4 w-4 text-white" strokeWidth={2.5} />
          </span>
          <span className="text-base font-semibold tracking-tight text-white">
            Virazo
          </span>
        </Link>

        {isCreateSeries ? (
          <nav className="hidden items-center gap-2 text-[14px] lg:flex">
            <Link href="/dashboard/series" className="text-zinc-600 hover:text-white">
              Séries
            </Link>
            <ChevronRight className="h-3.5 w-3.5 text-zinc-600" />
            <span className="text-white">Criar nova série</span>
          </nav>
        ) : hideTitle ? (
          <span />
        ) : (
          <h1 className="hidden text-base font-semibold text-white lg:block">
            {pageTitle}
          </h1>
        )}

        <div className="flex items-center gap-3">
          <ComoUsarButton />
          {/* Atalho do painel para administradores no celular (no desktop
              o link fica no menu lateral). */}
          {isAdmin && (
            <Link
              href="/dashboard/admin/funil"
              className="flex items-center gap-1.5 rounded-full border border-white/10 px-3 py-1.5 text-xs font-medium text-zinc-300 hover:text-white lg:hidden"
            >
              <BarChart3 className="h-3.5 w-3.5" strokeWidth={2} />
              Funil
            </Link>
          )}
          {/* Sair da conta no celular (no computador fica no menu lateral). */}
          <SignOutButton variant="topbar" label="Sair" className="lg:hidden" />
          <span className="hidden h-8 w-8 rounded-full bg-gradient-to-br from-[#4C3BFF] to-[#A855F7] ring-2 ring-white/10 lg:block" />
        </div>
      </div>
    </header>
  );
}
