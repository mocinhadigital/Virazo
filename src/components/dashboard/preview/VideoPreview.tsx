"use client";

import { useEffect, useState } from "react";
import { Music, Play, Square, Mic } from "lucide-react";
import CaptionText, { SAMPLE_CUE } from "./CaptionText";
import { useSamplePlayer } from "./samples";
import { DEFAULT_CAPTION_MARGIN_V } from "@/lib/video/captionPresets";

// Prévia do vídeo: um celular vertical que muda na hora conforme as escolhas.
// Usa só imagens e áudios já salvos — não chama nenhuma API e não gasta o limite do cliente.
const MOTIONS = ["zoomIn", "panRight", "zoomOut", "panLeft"] as const; // mesma ordem de render.ts
const SCENE_MS = 3500;

type Props = {
  image: string | null;
  imageName?: string | null;
  captionsOn: boolean;
  captionStyle: string | null;
  voiceLabel?: string | null;
  voiceUrl?: string | null;
  musicLabel?: string | null;
  musicUrl?: string | null;
  // Largura/altura do celular — quem usa decide (ex.: "w-[240px]" ou "h-full").
  phoneClassName?: string;
  showNote?: boolean;
};

export default function VideoPreview({
  image,
  imageName,
  captionsOn,
  captionStyle,
  voiceLabel,
  voiceUrl,
  musicLabel,
  musicUrl,
  phoneClassName = "w-[220px]",
  showNote = true,
}: Props) {
  const [scene, setScene] = useState(0);
  const { playing, toggle } = useSamplePlayer();

  useEffect(() => {
    const id = setInterval(() => setScene((s) => s + 1), SCENE_MS);
    return () => clearInterval(id);
  }, []);

  const motion = MOTIONS[scene % MOTIONS.length];
  const marginBottom = `${(DEFAULT_CAPTION_MARGIN_V / 1920) * 100}%`;

  return (
    <div className="flex h-full min-h-0 flex-col items-center gap-3">
      <div
        className={`relative min-h-0 aspect-[9/18] rounded-[2rem] border-[3px] border-[#0d0d14] bg-[#0d0d14] p-[2.5%] shadow-2xl shadow-black/60 ring-1 ring-white/10 ${phoneClassName}`}
      >
        <div className="relative h-full w-full overflow-hidden rounded-[1.6rem] bg-black [container-type:inline-size]">
          {image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={`${image}-${scene}`}
              src={image}
              alt={imageName ? `Exemplo do estilo ${imageName}` : ""}
              className={`pv-motion pv-${motion} absolute inset-0 h-full w-full object-cover will-change-transform`}
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-b from-[#1b1b2e] to-[#0b0b14] px-6 text-center text-[13px] text-white/40">
              Escolha o estilo visual para ver a imagem
            </div>
          )}

          <div className="absolute left-1/2 top-[2%] z-10 h-[2.6%] w-[30%] -translate-x-1/2 rounded-full bg-black" />

          {captionsOn && (
            <div
              className="absolute inset-x-[5.56%] z-10 flex justify-center"
              style={{ bottom: marginBottom }}
            >
              <CaptionText styleName={captionStyle} text={SAMPLE_CUE} />
            </div>
          )}
        </div>
      </div>

      {(voiceUrl || musicUrl) && (
        <div className="flex shrink-0 flex-wrap items-center justify-center gap-2">
          {voiceUrl && (
            <SampleButton
              icon={<Mic className="h-3.5 w-3.5" />}
              label={`Voz${voiceLabel ? `: ${voiceLabel}` : ""}`}
              active={playing === voiceUrl}
              onClick={() => toggle(voiceUrl, 10)}
            />
          )}
          {musicUrl && (
            <SampleButton
              icon={<Music className="h-3.5 w-3.5" />}
              label={`Música${musicLabel ? `: ${musicLabel}` : ""}`}
              active={playing === musicUrl}
              onClick={() => toggle(musicUrl, 12)}
            />
          )}
        </div>
      )}

      {showNote && (
        <p className="shrink-0 text-center text-[12px] leading-snug text-zinc-500">
          Seu vídeo terá imagens, voz e legenda
        </p>
      )}
    </div>
  );
}

function SampleButton({
  icon,
  label,
  active,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex max-w-[150px] items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-3 py-1.5 text-[12px] font-medium text-zinc-200 transition-colors hover:bg-white/10"
    >
      {active ? <Square className="h-3 w-3 shrink-0 fill-current" /> : <Play className="h-3 w-3 shrink-0 fill-current" />}
      <span className="shrink-0">{icon}</span>
      <span className="truncate">{label}</span>
    </button>
  );
}

