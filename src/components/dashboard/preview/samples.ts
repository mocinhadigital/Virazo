"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// Amostras de voz prontas, salvas em public/audio/voice-previews/<idioma>/<voz>.mp3
// (geradas uma única vez por scripts/generate-voice-samples.mjs). Tocar uma amostra
// NUNCA chama a ElevenLabs nem gasta o limite do cliente.
//
// Ana/Lucas/Sofia/Marcos (vídeo simples) usam a mesma voz real de Bianca/Vicente/Clara/Rafael
// (ver VOICE_IDS em src/lib/ai/narration.ts), então tocam o mesmo arquivo.
const SAMPLE_NAME: Record<string, string> = {
  Ana: "Bianca",
  Lucas: "Vicente",
  Sofia: "Clara",
  Marcos: "Rafael",
};

export function voiceSampleUrl(voice: string | null | undefined, lang: "pt" | "en" | "es" = "pt"): string | null {
  if (!voice) return null;
  const name = SAMPLE_NAME[voice] ?? voice;
  if (!["Rafael", "Vicente", "Bianca", "Clara", "Heitor"].includes(name)) return null;
  return `/audio/voice-previews/${lang}/${name}.mp3`;
}

// Toca uma amostra por vez; tocar outra (ou a mesma de novo) para a anterior.
// `maxSeconds` corta músicas longas numa amostra curta.
export function useSamplePlayer() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);

  const stop = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    audioRef.current?.pause();
    audioRef.current = null;
    setPlaying(null);
  }, []);

  const toggle = useCallback(
    (url: string, maxSeconds = 12) => {
      if (audioRef.current && playing === url) {
        stop();
        return;
      }
      stop();
      const audio = new Audio(url);
      audioRef.current = audio;
      setPlaying(url);
      audio.addEventListener("ended", stop);
      audio.play().catch(stop);
      timerRef.current = setTimeout(stop, maxSeconds * 1000);
    },
    [playing, stop],
  );

  useEffect(() => stop, [stop]);

  return { playing, toggle, stop };
}
