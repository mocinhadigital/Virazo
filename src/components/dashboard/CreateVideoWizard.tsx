"use client";

import { useState } from "react";
import {
  X,
  Play,
  Pause,
  ArrowRight,
  ArrowLeft,
  Wand2,
  AlertTriangle,
  RotateCcw,
  Sparkles,
  Smartphone,
} from "lucide-react";
import { useDashboard, VideoGenerationError } from "./DashboardContext";
import VideoProgress from "./VideoProgress";
import { styleOptions } from "./styleOptions";
import { VISUAL_STYLES } from "./visualStyles";
import StoryChoiceDialog from "./script/StoryChoiceDialog";
import VideoScriptDialog, { EMPTY_VIDEO_SCRIPT_CACHE, type VideoScriptCache } from "./script/VideoScriptDialog";
import type { ScriptPayload } from "@/lib/script/limits";
import VideoPreview from "./preview/VideoPreview";
import CaptionSample from "./preview/CaptionSample";
import { useSamplePlayer, voiceSampleUrl } from "./preview/samples";

type StepKey =
  | "tema"
  | "estiloVisual"
  | "estilo"
  | "duracao"
  | "voz"
  | "legendas"
  | "revisao"
  | "geracao";

const STEP_ORDER: StepKey[] = [
  "tema",
  "estiloVisual",
  "estilo",
  "duracao",
  "voz",
  "legendas",
  "revisao",
];

const STEP_TITLES: Record<StepKey, string> = {
  tema: "Sobre o que é o vídeo?",
  estiloVisual: "Como as imagens vão parecer?",
  estilo: "Qual o jeito de contar?",
  duracao: "Quanto tempo vai durar?",
  voz: "Quem vai narrar?",
  legendas: "Como será a legenda?",
  revisao: "Confira e continue",
  geracao: "Fazendo seu vídeo",
};

const DURATIONS = [
  { value: "15s", label: "Rápido e direto" },
  { value: "30s", label: "Ideal para Reels/TikTok" },
];

const VOICES = [
  { name: "Ana", tag: "Feminina · Natural" },
  { name: "Lucas", tag: "Masculina · Confiante" },
  { name: "Sofia", tag: "Feminina · Jovem" },
  { name: "Marcos", tag: "Masculina · Grave" },
];

const CAPTION_STYLES = [
  { name: "Clássica", sample: "legenda simples embaixo" },
  { name: "Destaque", sample: "PALAVRA em destaque" },
  { name: "Minimalista", sample: "texto discreto" },
];

export default function CreateVideoWizard() {
  const { isWizardOpen } = useDashboard();
  if (!isWizardOpen) return null;
  return <WizardPanel />;
}

function WizardPanel() {
  const {
    wizardInitial,
    closeWizard,
    addVideo,
    retryVideo,
    videos,
    videosRemainingToday,
    isAdmin,
    dailyVideoLimit,
    bonusVideos,
    longVideosEnabled,
    longVideoBlock,
    openPlanModal,
    openRealisticWizard,
    openRealisticBuy,
  } = useDashboard();

  const [step, setStep] = useState<StepKey>("tema");
  const [topic, setTopic] = useState(wizardInitial.topic ?? "");
  const [visualStyle, setVisualStyle] = useState<string | null>(null);
  const [style, setStyle] = useState<string | null>(wizardInitial.style ?? null);
  const [duration, setDuration] = useState<string | null>(null);
  const [voice, setVoice] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false); // só no celular: o botão "Ver prévia"
  const { playing: playingSample, toggle: toggleSample } = useSamplePlayer();
  const [captionsOn, setCaptionsOn] = useState(true);
  const [captionStyle, setCaptionStyle] = useState<string | null>("Destaque");
  // Quadro "Roteiro do vídeo" (abre depois da revisão final). Ler, editar e refazer o
  // roteiro não gasta nada do limite: a vaga só é reservada quando o vídeo é gerado.
  const [scriptDialog, setScriptDialog] = useState<null | "choose" | "ai" | "own">(null);
  const [scriptCache, setScriptCache] = useState<VideoScriptCache>(EMPTY_VIDEO_SCRIPT_CACHE);

  const [isDone, setIsDone] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  // Quando a geração começou — usado para achar, na lista do contexto, o
  // registro real deste vídeo (e o progresso dele) entre os "Gerando".
  const [generationStartedAt, setGenerationStartedAt] = useState(0);
  // Vídeo que falhou e pode ser reprocessado com "Tentar de novo".
  const [failedVideoId, setFailedVideoId] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const stepIndex = STEP_ORDER.indexOf(step);
  const isFormStep = step !== "geracao";

  // Disparada no clique (e não por um efeito): assim limpar o erro para
  // "Tentar de novo" nunca cria um vídeo novo por acidente.
  async function startGeneration(script?: ScriptPayload) {
    const selectedStyle = styleOptions.find((s) => s.title === style);
    try {
      await addVideo({
        title: topic.trim() || "Vídeo sem título",
        topic: topic.trim(),
        style: style ?? "Personalizado",
        visualStyle,
        duration: duration ?? "30s",
        voice: voice ?? "",
        captionsEnabled: captionsOn,
        captionStyle: captionsOn ? captionStyle : null,
        gradient: selectedStyle?.gradient ?? "from-[#4C3BFF] to-[#A855F7]",
        script,
      });
      setIsDone(true);
    } catch (err) {
      setFailedVideoId(err instanceof VideoGenerationError ? (err.videoId ?? null) : null);
      setGenError(err instanceof Error ? err.message : "Não foi possível gerar o vídeo.");
    }
  }

  // Reprocessa o MESMO registro que falhou — sem gastar vaga nova do dia.
  async function retryFailedVideo() {
    if (!failedVideoId) return;
    const videoId = failedVideoId;
    setGenError(null);
    setFailedVideoId(null);
    setRetryingId(videoId);
    try {
      await retryVideo(videoId);
      setIsDone(true);
    } catch (err) {
      setFailedVideoId(videoId);
      setGenError(err instanceof Error ? err.message : "Não foi possível gerar o vídeo.");
    } finally {
      setRetryingId(null);
    }
  }

  // O vídeo em geração deste wizard, com o progresso atualizado pela
  // consulta periódica do contexto. Antes do primeiro retorno do banco é o
  // placeholder local (sem etapa ainda).
  const generatingVideo = retryingId
    ? videos.find((v) => v.id === retryingId)
    : videos.find(
        (v) =>
          v.status === "Processando" &&
          !v.seriesId &&
          new Date(v.createdAtIso).getTime() >= generationStartedAt - 15_000,
      );

  const canGoNext = (() => {
    switch (step) {
      case "tema":
        return topic.trim().length > 0;
      case "estiloVisual":
        return visualStyle !== null;
      case "estilo":
        return style !== null;
      case "duracao":
        return duration !== null;
      case "voz":
        return voice !== null;
      case "revisao":
        // 60s gasta 2 vídeos: confere a regra própria dele (plano + 2 vagas).
        if (duration === "60s") return !longVideoBlock;
        return videosRemainingToday > 0 || bonusVideos > 0;
      default:
        return true;
    }
  })();

  function goNext() {
    if (step === "revisao") {
      // Antes de gerar, o cliente escolhe a história: escrever a dele ou deixar a IA criar. Só
      // depois ele lê/edita e manda gerar (nada é gerado sem essa escolha).
      setScriptDialog("choose");
      return;
    }
    const next = STEP_ORDER[stepIndex + 1];
    if (next) setStep(next);
  }

  // Clique em "Gerar com este roteiro" / "Salvar e gerar": só agora começa a geração
  // (e só agora a vaga do dia é reservada).
  function handleScriptGenerate(payload: ScriptPayload) {
    setScriptDialog(null);
    setIsDone(false);
    setGenError(null);
    setFailedVideoId(null);
    setGenerationStartedAt(Date.now());
    setStep("geracao");
    void startGeneration(payload);
  }

  function goBack() {
    const prev = STEP_ORDER[stepIndex - 1];
    if (prev) setStep(prev);
  }

  function resetForAnother() {
    setStep("tema");
    setTopic("");
    setVisualStyle(null);
    setStyle(null);
    setDuration(null);
    setVoice(null);
    setCaptionsOn(true);
    setCaptionStyle("Destaque");
    setScriptCache(EMPTY_VIDEO_SCRIPT_CACHE);
    setScriptDialog(null);
    setIsDone(false);
    setGenError(null);
    setFailedVideoId(null);
  }

  // Amostra real e salva da voz (a prévia nunca chama a ElevenLabs).
  function toggleVoicePreview(name: string) {
    const url = voiceSampleUrl(name);
    if (url) toggleSample(url, 10);
  }

  const previewImage = VISUAL_STYLES.find((v) => v.name === visualStyle)?.thumbnail ?? null;
  const previewVoiceUrl = voiceSampleUrl(voice);
  const previewNode = (phoneClassName: string) => (
    <VideoPreview
      image={previewImage}
      imageName={visualStyle}
      captionsOn={captionsOn}
      captionStyle={captionStyle}
      voiceLabel={voice}
      voiceUrl={previewVoiceUrl}
      phoneClassName={phoneClassName}
    />
  );

  const selectedStyleOption = styleOptions.find((s) => s.title === style);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-6"
      onClick={closeWizard}
    >
      <div
        className={`relative flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-3xl border border-white/10 bg-[#0a0a12] sm:rounded-3xl ${isFormStep ? "md:max-w-3xl" : "sm:max-w-lg"}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="shrink-0 border-b border-white/[0.06] px-5 pb-4 pt-5 sm:px-6">
          <div className="flex items-center justify-between">
            <div>
              {isFormStep && (
                <span className="text-[13px] font-semibold text-zinc-400">
                  Passo {stepIndex + 1} de {STEP_ORDER.length}
                </span>
              )}
              <h2 className="text-base font-semibold text-white sm:text-lg">
                {STEP_TITLES[step]}
              </h2>
            </div>
            <button
              type="button"
              onClick={closeWizard}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-zinc-500 transition-colors hover:bg-white/5 hover:text-white"
              aria-label="Fechar"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {isFormStep && (
            <div className="mt-3 h-1 w-full overflow-hidden rounded-full bg-white/[0.06]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#4C3BFF] to-[#A855F7] transition-all duration-300"
                style={{ width: `${((stepIndex + 1) / STEP_ORDER.length) * 100}%` }}
              />
            </div>
          )}

          {isFormStep && (
            <button
              type="button"
              onClick={() => setPreviewOpen((v) => !v)}
              aria-expanded={previewOpen}
              className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] py-2 text-[13px] font-semibold text-zinc-200 md:hidden"
            >
              <Smartphone className="h-4 w-4" />
              {previewOpen ? "Esconder prévia" : "Ver prévia"}
            </button>
          )}
        </div>

        {/* Prévia no celular: abre entre o cabeçalho e as opções, empurrando-as (nada fica coberto). */}
        {isFormStep && previewOpen && (
          <div className="h-[40vh] shrink-0 border-b border-white/[0.06] bg-black/20 px-5 py-3 md:hidden">
            {previewNode("min-h-0 flex-1")}
          </div>
        )}

        <div className="flex min-h-0 flex-1">
        {/* Body */}
        <div className="min-w-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">
          {step === "tema" && (
            <div className="flex flex-col gap-2.5">
              {/* Vídeo Realista ✨ é um produto à parte: troca para o assistente dele. */}
              <div className="mb-1 grid grid-cols-2 gap-1 rounded-full border border-white/10 bg-white/[0.03] p-1 text-sm font-medium">
                <span className="rounded-full bg-gradient-to-r from-[#4C3BFF] to-[#A855F7] px-3 py-2 text-center text-white">
                  Vídeo normal
                </span>
                <button
                  type="button"
                  onClick={openRealisticWizard}
                  className="rounded-full px-3 py-2 text-zinc-400 transition-colors hover:text-white"
                >
                  Vídeo Realista ✨
                </button>
              </div>
              <textarea
                autoFocus
                rows={4}
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="Ex.: 5 dicas para produtividade no trabalho remoto..."
                className="w-full resize-none rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3.5 text-sm text-white placeholder:text-zinc-600 focus:border-[#4C3BFF]/50 focus:outline-none"
              />
              <p className="text-xs text-zinc-500">
                Escreva em poucas palavras sobre o que é o vídeo. No fim, você escolhe se escreve a história ou se a IA cria.
              </p>
            </div>
          )}

          {step === "estiloVisual" && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {VISUAL_STYLES.map(({ name, thumbnail }) => {
                const isSelected = visualStyle === name;
                return (
                  <button
                    key={name}
                    type="button"
                    onClick={() => setVisualStyle(name)}
                    className={`overflow-hidden rounded-2xl border text-left transition-colors ${
                      isSelected
                        ? "border-[#4C3BFF]/60 bg-white/[0.08]"
                        : "border-white/10 bg-white/[0.02] hover:bg-white/[0.05]"
                    }`}
                  >
                    <div className="aspect-[3/4] w-full bg-[#1c1c1f]">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={thumbnail}
                        alt={`Exemplo do estilo ${name}`}
                        className="h-full w-full object-cover"
                        loading="lazy"
                      />
                    </div>
                    <span className="block px-2.5 py-2 text-xs font-medium text-white">
                      {name}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {step === "estilo" && (
            <div className="grid grid-cols-2 gap-3">
              {styleOptions.map(({ icon: Icon, title, gradient }) => {
                const isSelected = style === title;
                return (
                  <button
                    key={title}
                    type="button"
                    onClick={() => setStyle(title)}
                    className={`flex flex-col items-start gap-2.5 rounded-2xl border p-4 text-left transition-colors ${
                      isSelected
                        ? "border-[#4C3BFF]/60 bg-white/[0.08]"
                        : "border-white/10 bg-white/[0.02] hover:bg-white/[0.05]"
                    }`}
                  >
                    <span
                      className={`flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br ${gradient}`}
                    >
                      <Icon className="h-4 w-4 text-white" strokeWidth={2} />
                    </span>
                    <span className="text-sm font-medium text-white">{title}</span>
                  </button>
                );
              })}
            </div>
          )}

          {step === "duracao" && (
            <div className="grid grid-cols-2 gap-3">
              {DURATIONS.map(({ value, label }) => {
                const isSelected = duration === value;
                return (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setDuration(value)}
                    className={`flex flex-col items-start gap-1 rounded-2xl border p-4 text-left transition-colors ${
                      isSelected
                        ? "border-[#4C3BFF]/60 bg-white/[0.08]"
                        : "border-white/10 bg-white/[0.02] hover:bg-white/[0.05]"
                    }`}
                  >
                    <span className="text-lg font-bold text-white">{value}</span>
                    <span className="text-xs text-zinc-400">{label}</span>
                  </button>
                );
              })}
              {longVideosEnabled && (
                <div className="col-span-2">
                  <button
                    type="button"
                    disabled={!!longVideoBlock}
                    onClick={() => setDuration("60s")}
                    className={`flex w-full flex-col items-start gap-1 rounded-2xl border p-4 text-left transition-colors ${
                      longVideoBlock
                        ? "cursor-not-allowed border-white/10 bg-white/[0.02] opacity-60"
                        : duration === "60s"
                          ? "border-[#4C3BFF]/60 bg-white/[0.08]"
                          : "border-white/10 bg-white/[0.02] hover:bg-white/[0.05]"
                    }`}
                  >
                    <span className="text-lg font-bold text-white">
                      60s{" "}
                      <span className="text-sm font-medium text-zinc-300">(usa 2 vídeos do seu dia)</span>
                    </span>
                    <span className="text-xs text-zinc-400">Vídeo mais longo, de pelo menos 61 segundos</span>
                  </button>
                  {longVideoBlock && (
                    <div className="mt-2 flex items-center justify-between gap-3 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] px-3 py-2">
                      <p className="text-xs text-amber-200">{longVideoBlock.message}</p>
                      {longVideoBlock.reason === "plan" && (
                        <button
                          type="button"
                          onClick={() => openPlanModal()}
                          className="shrink-0 rounded-lg bg-gradient-to-r from-[#4C3BFF] to-[#A855F7] px-3 py-1.5 text-xs font-semibold text-white"
                        >
                          Fazer upgrade
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {step === "voz" && (
            <div className="flex flex-col gap-2.5">
              {VOICES.map(({ name, tag }) => {
                const isSelected = voice === name;
                const isPlaying = playingSample !== null && playingSample === voiceSampleUrl(name);
                return (
                  <div
                    key={name}
                    onClick={() => setVoice(name)}
                    className={`flex cursor-pointer items-center justify-between rounded-2xl border p-3.5 transition-colors ${
                      isSelected
                        ? "border-[#4C3BFF]/60 bg-white/[0.08]"
                        : "border-white/10 bg-white/[0.02] hover:bg-white/[0.05]"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${
                          isSelected ? "border-[#4C3BFF] bg-[#4C3BFF]" : "border-white/20"
                        }`}
                      />
                      <div>
                        <p className="text-sm font-medium text-white">{name}</p>
                        <p className="text-xs text-zinc-500">{tag}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleVoicePreview(name);
                      }}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/10 text-zinc-300 transition-colors hover:bg-white/10"
                      aria-label={`Ouvir prévia de ${name}`}
                    >
                      {isPlaying ? (
                        <Pause className="h-3.5 w-3.5" />
                      ) : (
                        <Play className="h-3.5 w-3.5 translate-x-0.5" />
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {step === "legendas" && (
            <div className="flex flex-col gap-5">
              <div className="flex items-center justify-between rounded-2xl border border-white/10 bg-white/[0.02] p-4">
                <div>
                  <p className="text-sm font-medium text-white">Ativar legendas</p>
                  <p className="text-xs text-zinc-500">Sincronizadas automaticamente com a narração</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={captionsOn}
                  onClick={() => setCaptionsOn((v) => !v)}
                  className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                    captionsOn ? "bg-gradient-to-r from-[#4C3BFF] to-[#A855F7]" : "bg-white/10"
                  }`}
                >
                  <span
                    className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-transform ${
                      captionsOn ? "translate-x-5" : "translate-x-0.5"
                    }`}
                  />
                </button>
              </div>

              {captionsOn ? (
                <div className="grid grid-cols-1 gap-2.5">
                  {CAPTION_STYLES.map(({ name, sample }) => {
                    const isSelected = captionStyle === name;
                    return (
                      <button
                        key={name}
                        type="button"
                        onClick={() => setCaptionStyle(name)}
                        className={`flex flex-col gap-2.5 rounded-2xl border p-3.5 text-left transition-colors ${
                          isSelected
                            ? "border-[#4C3BFF]/60 bg-white/[0.08]"
                            : "border-white/10 bg-white/[0.02] hover:bg-white/[0.05]"
                        }`}
                      >
                        <span className="flex items-center justify-between gap-3">
                          <span className="text-sm font-medium text-white">{name}</span>
                          <span className="text-xs text-zinc-500">{sample}</span>
                        </span>
                        <CaptionSample styleName={name} />
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-zinc-500">
                  Seu vídeo será gerado sem legendas.
                </p>
              )}
            </div>
          )}

          {step === "revisao" && (
            <div className="flex flex-col gap-2.5">
              <ReviewRow label="Tema" value={topic || "—"} onEdit={() => setStep("tema")} />
              <ReviewRow
                label="Estilo visual"
                value={visualStyle ?? "—"}
                onEdit={() => setStep("estiloVisual")}
              />
              <ReviewRow
                label="Estilo"
                value={style ?? "—"}
                onEdit={() => setStep("estilo")}
              />
              <ReviewRow
                label="Duração"
                value={duration ?? "—"}
                onEdit={() => setStep("duracao")}
              />
              <ReviewRow label="Voz" value={voice ?? "—"} onEdit={() => setStep("voz")} />
              <ReviewRow
                label="Legendas"
                value={captionsOn ? (captionStyle ?? "Ativadas") : "Desativadas"}
                onEdit={() => setStep("legendas")}
              />
              {isAdmin ? (
                <p className="mt-2 text-xs text-zinc-500">
                  Conta de administrador: sem limite diário de vídeos.
                </p>
              ) : duration === "60s" && longVideoBlock ? (
                <p className="mt-2 rounded-xl border border-amber-500/20 bg-amber-500/10 px-3.5 py-2.5 text-xs font-medium text-amber-400">
                  {longVideoBlock.message}. Volte e escolha 30s, ou gere outro dia.
                </p>
              ) : duration === "60s" && videosRemainingToday > 0 ? (
                <p className="mt-2 text-xs text-zinc-500">
                  Este vídeo de 60s vai contar como 2 dos seus vídeos de hoje. Você tem {videosRemainingToday} de{" "}
                  {dailyVideoLimit} restantes hoje.
                </p>
              ) : duration === "60s" ? (
                <p className="mt-2 text-xs text-zinc-500">
                  Você já usou os vídeos de hoje. Este vídeo de 60s vai usar 2 dos seus {bonusVideos} vídeos de bônus.
                </p>
              ) : videosRemainingToday > 0 ? (
                <p className="mt-2 text-xs text-zinc-500">
                  Este vídeo vai contar como 1 dos seus vídeos de hoje. Você tem{" "}
                  {videosRemainingToday} de {dailyVideoLimit}{" "}
                  {dailyVideoLimit === 1 ? "vídeo" : "vídeos"} restante(s) hoje.
                  {bonusVideos > 0 && ` Você também tem ${bonusVideos} ${bonusVideos === 1 ? "vídeo" : "vídeos"} de bônus.`}
                </p>
              ) : bonusVideos > 0 ? (
                <p className="mt-2 text-xs text-zinc-500">
                  Você já usou os vídeos de hoje. Este vídeo vai usar 1 dos seus {bonusVideos}{" "}
                  {bonusVideos === 1 ? "vídeo" : "vídeos"} de bônus.
                </p>
              ) : (
                <p className="mt-2 rounded-xl border border-amber-500/20 bg-amber-500/10 px-3.5 py-2.5 text-xs font-medium text-amber-400">
                  Você já usou todos os seus vídeos de hoje ({dailyVideoLimit}/dia no seu plano).
                  Volte amanhã ou faça upgrade de plano.
                </p>
              )}
            </div>
          )}

          {step === "geracao" && !isDone && !genError && (
            <div className="flex flex-col gap-4 py-2">
              {/* Progresso REAL, gravado pelo servidor a cada etapa. Pode
                  fechar esta janela: a geração continua e o card em "Meus
                  vídeos" mostra o mesmo progresso. */}
              <VideoProgress
                stage={generatingVideo?.progressStage ?? null}
                current={generatingVideo?.progressCurrent ?? null}
                total={generatingVideo?.progressTotal ?? null}
                startedAtIso={generatingVideo?.startedAtIso ?? new Date(generationStartedAt).toISOString()}
                duration={generatingVideo?.duration ?? duration ?? "30s"}
              />
              <p className="text-xs text-zinc-500">
                Você pode fechar esta janela — o vídeo continua sendo gerado e aparece em &quot;Meus vídeos&quot;.
              </p>
            </div>
          )}

          {step === "geracao" && genError && (
            <div className="flex flex-col items-center py-2 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-full border border-red-500/20 bg-red-500/10">
                <AlertTriangle className="h-5 w-5 text-red-400" strokeWidth={2} />
              </span>
              <h3 className="mt-5 text-lg font-bold text-white">
                Não foi possível gerar o vídeo
              </h3>
              <p className="mt-1 max-w-xs text-sm text-zinc-400">{genError}</p>
              {failedVideoId && (
                <p className="mt-2 max-w-xs text-xs text-zinc-500">
                  Este vídeo não foi descontado do seu limite diário.
                </p>
              )}

              <div className="mt-6 flex w-full flex-col gap-2.5">
                {failedVideoId ? (
                  <button
                    type="button"
                    onClick={() => void retryFailedVideo()}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#4C3BFF] to-[#A855F7] px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-[#4C3BFF]/25"
                  >
                    <RotateCcw className="h-4 w-4" />
                    Tentar de novo
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setGenError(null);
                      setStep("revisao");
                    }}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#4C3BFF] to-[#A855F7] px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-[#4C3BFF]/25"
                  >
                    Voltar para revisão
                  </button>
                )}
                <button
                  type="button"
                  onClick={closeWizard}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-white/15 px-6 py-3 text-sm font-semibold text-zinc-200 transition-colors hover:bg-white/5"
                >
                  Fechar
                </button>
              </div>
            </div>
          )}

          {step === "geracao" && isDone && (
            <div className="flex flex-col items-center py-2 text-center">
              <div
                className={`relative aspect-[9/16] w-32 overflow-hidden rounded-2xl bg-gradient-to-br ${
                  selectedStyleOption?.gradient ?? "from-[#4C3BFF] to-[#A855F7]"
                }`}
              >
                <div className="absolute inset-0 bg-black/20" />
                <div className="absolute inset-0 flex items-center justify-center">
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15 ring-1 ring-white/30">
                    <Play className="h-3.5 w-3.5 translate-x-0.5 fill-white text-white" />
                  </span>
                </div>
                <span className="absolute bottom-1.5 right-1.5 rounded-md bg-black/40 px-1.5 py-0.5 text-[10px] font-medium text-white">
                  {duration ?? "30s"}
                </span>
              </div>

              <h3 className="mt-5 text-lg font-bold text-white">Vídeo pronto!</h3>
              <p className="mt-1 max-w-xs text-sm text-zinc-400">
                {topic || "Seu vídeo"} já está disponível no seu painel.
              </p>

              {/* Aviso discreto: apresenta o produto avulso logo que o vídeo normal fica pronto. */}
              <button
                type="button"
                onClick={openRealisticBuy}
                className="mt-5 flex w-full items-center gap-3 rounded-2xl border border-amber-300/20 bg-amber-300/[0.06] px-4 py-3 text-left transition-colors hover:bg-amber-300/10"
              >
                <Sparkles className="h-4 w-4 shrink-0 text-amber-300" />
                <span className="text-xs leading-snug text-zinc-300">
                  Quer esse vídeo com pessoas e cenas de verdade se movendo?{" "}
                  <strong className="font-semibold text-amber-200">Ver exemplos e comprar o Vídeo Realista ✨</strong>
                </span>
              </button>

              <div className="mt-4 flex w-full flex-col gap-2.5">
                <button
                  type="button"
                  onClick={closeWizard}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#4C3BFF] to-[#A855F7] px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-[#4C3BFF]/25"
                >
                  Ver no painel
                </button>
                <button
                  type="button"
                  onClick={resetForAnother}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-white/15 px-6 py-3 text-sm font-semibold text-zinc-200 transition-colors hover:bg-white/5"
                >
                  <Wand2 className="h-4 w-4" />
                  Criar outro vídeo
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Prévia no computador: fica ao lado das opções. */}
        {isFormStep && (
          <aside className="hidden w-[270px] shrink-0 overflow-y-auto border-l border-white/[0.06] bg-black/20 px-4 py-5 md:block">
            <div className="sticky top-0 flex justify-center">{previewNode("w-[220px]")}</div>
          </aside>
        )}
        </div>

        {/* Footer */}
        {isFormStep && (
          <div className="flex shrink-0 items-center justify-between gap-3 border-t border-white/[0.06] px-5 py-4 sm:px-6">
            {step !== "tema" ? (
              <button
                type="button"
                onClick={goBack}
                className="inline-flex items-center gap-1.5 rounded-full px-4 py-2.5 text-sm font-medium text-zinc-400 transition-colors hover:text-white"
              >
                <ArrowLeft className="h-4 w-4" />
                Voltar
              </button>
            ) : (
              <span />
            )}

            <button
              type="button"
              disabled={!canGoNext}
              onClick={goNext}
              className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#4C3BFF] to-[#A855F7] px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-[#4C3BFF]/20 transition-opacity disabled:cursor-not-allowed disabled:opacity-30"
            >
              {step === "revisao" ? (
                <>
                  <Wand2 className="h-4 w-4" />
                  Escolher a história
                </>
              ) : (
                <>
                  Próximo
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {scriptDialog === "choose" && (
        <StoryChoiceDialog
          onClose={() => setScriptDialog(null)}
          options={[
            {
              id: "own",
              emoji: "✍️",
              title: "Quero escrever minha história",
              description: "Você escreve ou cola o texto, e a gente faz o vídeo com ele.",
              onPick: () => setScriptDialog("own"),
            },
            {
              id: "ai",
              emoji: "✨",
              title: "A IA cria a história para mim",
              description: "A IA escreve, você lê, muda o que quiser e só depois gera.",
              onPick: () => setScriptDialog("ai"),
            },
          ]}
        />
      )}

      {(scriptDialog === "ai" || scriptDialog === "own") && (
        <VideoScriptDialog
          mode={scriptDialog}
          topic={topic.trim()}
          style={style ?? "Personalizado"}
          visualStyle={visualStyle ?? "Realista"}
          duration={duration ?? "30s"}
          cache={scriptCache}
          setCache={setScriptCache}
          onGenerate={handleScriptGenerate}
          onClose={() => setScriptDialog(null)}
        />
      )}
    </div>
  );
}

function ReviewRow({
  label,
  value,
  onEdit,
}: {
  label: string;
  value: string;
  onEdit: () => void;
}) {
  return (
    <div className="flex items-center justify-between rounded-2xl border border-white/10 bg-white/[0.02] px-4 py-3">
      <div className="min-w-0">
        <p className="text-xs text-zinc-500">{label}</p>
        <p className="truncate text-sm font-medium text-white">{value}</p>
      </div>
      <button
        type="button"
        onClick={onEdit}
        className="shrink-0 text-xs font-semibold text-[#4C3BFF] hover:text-[#A855F7]"
      >
        Editar
      </button>
    </div>
  );
}
