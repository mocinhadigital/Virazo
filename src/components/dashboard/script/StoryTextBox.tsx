"use client";

import WordCounter from "./WordCounter";
import { countWords, MAX_STORY_CHARS } from "@/lib/script/limits";

// Caixa para escrever a própria história, com o contador e o tamanho ideal da duração escolhida
// (a mesma ideia da caixa de "Escrever a história do próximo vídeo"). Usada dentro do criador de
// séries, onde ainda não existe uma série para salvar: o texto sobe junto quando a série é criada.
export default function StoryTextBox({
  duration,
  value,
  onChange,
  disabled = false,
}: {
  duration: string;
  value: string;
  onChange: (text: string) => void;
  disabled?: boolean;
}) {
  const words = countWords(value);

  return (
    <div className="flex flex-col gap-3">
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value.slice(0, MAX_STORY_CHARS))}
        disabled={disabled}
        rows={10}
        placeholder="Escreva ou cole aqui a história do primeiro vídeo. O Virazo cria as imagens, a voz e a legenda a partir dela."
        className="min-h-[220px] w-full resize-none rounded-2xl border border-white/[0.08] bg-[#0a0a0b] p-4 text-[15px] leading-relaxed text-zinc-200 placeholder:text-zinc-600 focus:border-[#4C3BFF]/50 focus:outline-none disabled:opacity-60"
        aria-label="Texto da história do primeiro vídeo"
      />
      <WordCounter duration={duration} words={words} />
    </div>
  );
}
