import type { WordTiming } from "./captions";

// Resposta "with-timestamps" da ElevenLabs: o tempo de início/fim de cada LETRA do texto.
export type CharacterAlignment = {
  characters: string[];
  characterStartTimesSeconds: number[];
  characterEndTimesSeconds: number[];
};

const HAS_LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

// Junta as letras em palavras (separadas por espaço/quebra de linha), com o texto EXATAMENTE como
// está no roteiro. Pontuação solta (um travessão sozinho, por exemplo) é descartada, como o Whisper
// já fazia. Devolve null quando o alinhamento não serve (vazio, tamanhos diferentes, tempos
// inválidos ou fora de ordem): quem chamou então usa a transcrição do Groq como reserva.
export function wordsFromAlignment(
  alignment: CharacterAlignment | null | undefined,
  scriptText: string,
): WordTiming[] | null {
  if (!alignment) return null;
  const { characters, characterStartTimesSeconds: starts, characterEndTimesSeconds: ends } = alignment;
  if (!Array.isArray(characters) || characters.length === 0) return null;
  if (!Array.isArray(starts) || !Array.isArray(ends)) return null;
  if (starts.length !== characters.length || ends.length !== characters.length) return null;

  const words: WordTiming[] = [];
  let word = "";
  let start = 0;
  let end = 0;
  const push = () => {
    if (word && HAS_LETTER_OR_DIGIT.test(word)) words.push({ word, start, end });
    word = "";
  };
  for (let i = 0; i < characters.length; i++) {
    const ch = characters[i];
    if (/^\s*$/.test(ch)) {
      push();
      continue;
    }
    if (!Number.isFinite(starts[i]) || !Number.isFinite(ends[i])) return null;
    if (!word) start = starts[i];
    end = ends[i];
    word += ch;
  }
  push();

  if (words.length === 0) return null;
  // Tempos em ordem e sem palavra "negativa".
  let last = 0;
  for (const w of words) {
    if (w.end < w.start || w.start < last - 0.05) return null;
    last = w.start;
  }
  // Confere que o alinhamento corresponde ao texto: bem menos palavras que o roteiro = algo errado.
  const expected = scriptText.split(/\s+/).filter((t) => HAS_LETTER_OR_DIGIT.test(t)).length;
  if (expected > 0 && words.length < expected * 0.6) return null;
  return words;
}
