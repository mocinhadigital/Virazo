"use client";

import { useState } from "react";
import { Play, Lock } from "lucide-react";
import { useDashboard } from "../DashboardContext";
import { READY_GUIDES, type Guide } from "./guides";

// Só mostra os guias prontos (com vídeo). O primeiro da lista é o destaque; os demais ficam na grade.
export default function GuiasContent() {
  const [playing, setPlaying] = useState<string | null>(null);
  const { openPlanModal, plan, isAdmin } = useDashboard();
  // Quem já tem plano ativo nunca vê cadeado nem o pop-up de planos.
  const hasPlan = !!plan || isAdmin;

  const [featured, ...others] = READY_GUIDES;
  if (!featured) return null;
  const featuredLocked = featured.subscribersOnly && !hasPlan;

  function open(guide: Guide) {
    if (guide.subscribersOnly && !hasPlan) {
      openPlanModal();
      return;
    }
    setPlaying(guide.slug);
    document.getElementById("guia-destaque")?.scrollIntoView({ behavior: "smooth" });
  }

  const current = READY_GUIDES.find((g) => g.slug === playing) ?? null;
  const shown = current ?? featured;

  return (
    <>
      <section id="guia-destaque" className="mt-8 scroll-mt-6">
        <div className="overflow-hidden rounded-[28px] bg-black shadow-[0_24px_64px_-24px_rgba(0,0,0,0.8)]">
          <div className="relative aspect-video w-full">
            {current && current.videoUrl ? (
              <video src={current.videoUrl} controls autoPlay playsInline className="h-full w-full bg-black" />
            ) : (
              <button
                type="button"
                onClick={() => open(shown)}
                className="group absolute inset-0 h-full w-full cursor-pointer text-left"
              >
                <div className="absolute inset-0 bg-gradient-to-br from-[#4C3BFF]/25 via-black to-[#A855F7]/15" />
                <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-transparent" />
                <div className="absolute inset-x-7 bottom-6">
                  <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[#8B7CFF]">
                    Comece por aqui
                  </p>
                  <h2 className="mt-1.5 text-[22px] font-semibold tracking-[-0.015em] text-white md:text-[24px]">
                    {shown.title}
                  </h2>
                  <p className="mt-1 max-w-[58ch] text-[14px] leading-relaxed text-white/75">{shown.description}</p>
                  <div className="mt-3.5 flex items-center gap-2.5">
                    <span className="inline-flex items-center gap-2 rounded-full bg-white/90 px-4 py-2 text-[14px] font-semibold text-black transition-transform duration-200 group-hover:scale-[1.03]">
                      {featuredLocked ? (
                        <Lock className="h-3.5 w-3.5" strokeWidth={2} />
                      ) : (
                        <Play className="h-3.5 w-3.5 fill-black" strokeWidth={0} />
                      )}
                      Assistir
                    </span>
                    {shown.duration && (
                      <span className="rounded-full border border-white/15 bg-black/50 px-3 py-1.5 text-[12px] font-medium text-white/85 backdrop-blur-md">
                        {shown.duration}
                      </span>
                    )}
                  </div>
                </div>
              </button>
            )}
          </div>
        </div>
      </section>

      {others.length > 0 && (
        <>
          <div className="mt-12 flex items-baseline justify-between">
            <h2 className="text-[18px] font-semibold tracking-[-0.01em] text-white">Todos os guias</h2>
          </div>

          <div className="mt-4 grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[featured, ...others].map((guide) => (
              <GuideCard key={guide.slug} guide={guide} locked={guide.subscribersOnly && !hasPlan} onOpen={() => open(guide)} />
            ))}
          </div>
        </>
      )}
    </>
  );
}

function GuideCard({ guide, locked, onOpen }: { guide: Guide; locked: boolean; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group cursor-pointer text-left transition-transform duration-300 hover:-translate-y-0.5"
    >
      <div
        className={`relative aspect-video overflow-hidden rounded-[20px] bg-zinc-900 shadow-[0_12px_32px_-16px_rgba(0,0,0,0.7)] ${
          !locked ? "ring-2 ring-[#4C3BFF]/70" : ""
        }`}
      >
        <div
          className={`absolute inset-0 bg-gradient-to-br from-[#4C3BFF]/20 via-zinc-900 to-[#A855F7]/10 ${
            locked ? "saturate-50" : ""
          }`}
        />

        {!locked && guide.duration && (
          <span className="absolute right-3 top-3 rounded-full border border-white/15 bg-black/50 px-2.5 py-1 text-[12px] font-medium text-white/85 backdrop-blur-md">
            {guide.duration}
          </span>
        )}

        {!locked && (
          <span className="absolute inset-0 flex items-center justify-center bg-black/25 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
            <Play className="h-8 w-8 text-white" strokeWidth={1.5} />
          </span>
        )}

        {locked && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-black/45 px-4 text-center backdrop-blur-md transition-colors duration-200 group-hover:bg-black/55">
            <span className="flex size-12 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white/90 shadow-[0_0_32px_rgba(76,59,255,0.45)] transition-transform duration-200 group-hover:scale-105">
              <Lock className="h-5 w-5" strokeWidth={2} />
            </span>
            <span className="rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 text-[12px] font-semibold uppercase tracking-[0.06em] text-white/85">
              Exclusivo para assinantes
            </span>
          </div>
        )}
      </div>

      <h3 className="mt-3 line-clamp-2 min-h-[2.6em] px-0.5 text-[15px] font-medium leading-snug tracking-[-0.01em] text-white">
        {guide.title}
      </h3>
      <p className="mt-1 line-clamp-2 min-h-[2.6em] px-0.5 text-[13px] leading-relaxed text-zinc-600">
        {guide.description}
      </p>
    </button>
  );
}
