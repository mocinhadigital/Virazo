import { checkScriptWords } from "@/lib/script/limits";

// Contador de palavras ao vivo, com barra e aviso ANTES de gerar (em vez do erro depois).
// A barra vai de 0 até um pouco acima do máximo; a faixa verde é o que a duração aceita.
export default function WordCounter({ duration, words }: { duration: string; words: number }) {
  const check = checkScriptWords(duration, words);
  if (!check) return null;

  const ok = check.state === "ok";
  const scaleMax = Math.round(check.max * 1.15);
  const pct = (n: number) => `${Math.min(100, (n / scaleMax) * 100)}%`;

  let message: string;
  let tone: string;
  if (words === 0) {
    message = `Escreva entre ${check.min} e ${check.max} palavras.`;
    tone = "text-zinc-500";
  } else if (check.state === "short") {
    const missing = check.min - words;
    message = `Faltam ${missing} ${missing === 1 ? "palavra" : "palavras"} para o mínimo.`;
    tone = "text-amber-300";
  } else if (check.state === "long") {
    const over = words - check.max;
    message = `Passou do limite em ${over} ${over === 1 ? "palavra" : "palavras"}. Corte ${over === 1 ? "essa palavra" : "essas palavras"} antes de gerar.`;
    tone = "text-red-400";
  } else {
    message = "Tamanho ótimo para o vídeo!";
    tone = "text-emerald-400";
  }

  const barColor = ok ? "bg-emerald-400" : check.state === "long" ? "bg-red-400" : "bg-amber-300";

  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5" aria-live="polite">
      <div className="flex items-baseline justify-between gap-3">
        <p className={`text-[14px] font-semibold ${tone}`}>
          {words} {words === 1 ? "palavra" : "palavras"}
        </p>
        <p className="text-[12px] text-zinc-400">
          Para {duration}: {check.min} a {check.max} (ideal {check.idealMin} a {check.idealMax})
        </p>
      </div>
      <div className="relative mt-2 h-2 overflow-hidden rounded-full bg-white/[0.08]">
        <div className="absolute inset-y-0 bg-emerald-400/20" style={{ left: pct(check.min), width: `calc(${pct(check.max)} - ${pct(check.min)})` }} />
        <div className={`absolute inset-y-0 left-0 rounded-full transition-all ${barColor}`} style={{ width: pct(words) }} />
      </div>
      <p className={`mt-1.5 text-[13px] ${tone}`}>{message}</p>
    </div>
  );
}
