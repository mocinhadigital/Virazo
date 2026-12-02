import "server-only";
import { elevenlabs } from "./elevenlabs";
import { withElevenLabsSlot } from "./elevenlabsGate";
import { wordsFromAlignment } from "./alignment";
import type { WordTiming } from "./captions";

// As vozes "clássicas" da ElevenLabs (Rachel, Josh, Bella, Daniel...) são da
// Voice Library e exigem plano pago pra uso via API ("Free users cannot use
// library voices via the API"). Estas abaixo são vozes padrão atuais da
// conta, testadas com uma chamada real de text-to-speech nesta chave e
// confirmadas funcionando no plano atual.
//
// Ana/Lucas/Sofia/Marcos são os nomes ORIGINAIS (mantidos só por
// compatibilidade — séries já criadas guardam esse nome no banco e
// precisam continuar resolvendo pra o mesmo áudio). Rafael/Vicente/
// Bianca/Clara são os nomes novos, visíveis no wizard, alinhados ao
// catálogo do AutoShortz — cada um reaproveita a MESMA voice_id real de
// um dos quatro acima (não existe voz nova, só o rótulo mudou):
//   Rafael  = Marcos (George — grave e contido)
//   Vicente = Lucas  (Liam — narrador neutro/preciso)
//   Bianca  = Ana    (Alice — feminina)
//   Clara   = Sofia  (Jessica — feminina, jovem/expressiva)
// "Heitor" (a 5ª voz masculina do AutoShortz, sussurrada/terror) não tem
// voz própria no AutoShortz (lá é só preview estático, sem voice_id real —
// confirmado inspecionando o Network deles). O nome exibido continua
// "Heitor", mas por trás usa "Callum" (voice_id real confirmado via
// GET /v1/voices nesta conta ElevenLabs) — a voz "premade" mais próxima do
// tom grave/sombrio pedido, entre as disponíveis na conta.
const VOICE_IDS: Record<string, string> = {
  Ana: "Xb7hH8MSUJpSbSDYk0k2", // Alice — feminina
  Lucas: "TX3LPaxmHKxFdv7VOQHJ", // Liam — masculina
  Sofia: "cgSgspJ2msm6clMCkdW9", // Jessica — feminina, jovem
  Marcos: "JBFqnCBsd6RMkjVDRZzb", // George — masculina, grave
  Rafael: "JBFqnCBsd6RMkjVDRZzb", // George (mesma voz de "Marcos")
  Vicente: "TX3LPaxmHKxFdv7VOQHJ", // Liam (mesma voz de "Lucas")
  Bianca: "Xb7hH8MSUJpSbSDYk0k2", // Alice (mesma voz de "Ana")
  Clara: "cgSgspJ2msm6clMCkdW9", // Jessica (mesma voz de "Sofia")
  Heitor: "N2lVS1w4EtoT3dr4eOWO", // Callum — grave, rouca, tom sombrio
};

export async function synthesizeNarration(text: string, voiceName: string): Promise<Buffer> {
  const voiceId = VOICE_IDS[voiceName] ?? VOICE_IDS.Ana;

  // Segura uma vaga do semáforo global (Postgres) durante toda a chamada —
  // nunca mais de 3 chamadas TTS simultâneas em toda a aplicação, entre
  // geração por série, manual, retry e preview de voz (ver elevenlabsGate.ts).
  return withElevenLabsSlot(`narration:${voiceName}`, async () => {
    const stream = await elevenlabs.textToSpeech.convert(voiceId, {
      text,
      modelId: "eleven_multilingual_v2",
    });

    const chunks: Uint8Array[] = [];
    const reader = stream.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) chunks.push(value);
    }
    return Buffer.concat(chunks);
  });
}


// Narração + o tempo de cada palavra (para a legenda), numa chamada só à ElevenLabs
// ("with-timestamps"): dispensa a transcrição do Groq. Devolve `words: null` quando não foi
// possível obter os tempos (a chamada com tempos falhou, ou o alinhamento veio inválido): nesse
// caso o áudio vem de uma narração normal e quem chamou usa o Groq como reserva.
export type NarrationWithWords = { audio: Buffer; words: WordTiming[] | null };

export async function synthesizeNarrationWithWords(text: string, voiceName: string): Promise<NarrationWithWords> {
  const voiceId = VOICE_IDS[voiceName] ?? VOICE_IDS.Ana;
  try {
    const result = await withElevenLabsSlot(`narration:${voiceName}`, async () =>
      elevenlabs.textToSpeech.convertWithTimestamps(voiceId, {
        text,
        modelId: "eleven_multilingual_v2",
      }),
    );
    const audio = Buffer.from(result.audioBase64, "base64");
    if (audio.length === 0) throw new Error("A ElevenLabs devolveu áudio vazio.");
    const words = wordsFromAlignment(result.alignment, text);
    if (!words) console.warn("[narration] alinhamento da ElevenLabs inválido — a legenda usará o Groq como reserva.");
    return { audio, words };
  } catch (err) {
    console.warn(
      "[narration] ElevenLabs with-timestamps falhou — narração normal + Groq como reserva:",
      err instanceof Error ? err.message : err,
    );
    return { audio: await synthesizeNarration(text, voiceName), words: null };
  }
}
