import "server-only";
import type { Script } from "@/lib/ai/script";
import { synthesizeNarrationWithWords } from "@/lib/ai/narration";
import { generateSceneImage } from "@/lib/ai/image";
import type { CaptionState } from "@/lib/ai/captions";
import { measureAudioSeconds, SceneCaptionCollector } from "@/lib/video/audioBatch";
import type { RenderScene } from "@/lib/video/render";
import type { ReportProgress } from "@/lib/video/generateAssets";

// Monta as cenas de um vídeo a partir do roteiro. A narração (ElevenLabs) roda
// UMA cena de cada vez — nunca mais de 1 chamada TTS simultânea por vídeo —
// porque um vídeo de 30s+ sozinho já tem 5-12 cenas, e disparar todas de uma
// vez (como antes) estourava o limite de concorrência da conta inteira. A
// imagem (fal.ai, provedor sem esse limite) continua em paralelo entre todas
// as cenas, pra não perder velocidade à toa nessa etapa.
//
// A legenda vem da própria ElevenLabs: a narração de cada cena já chega com o tempo de cada
// palavra (endpoint "with-timestamps"), sem chamar o Groq. O Groq só entra como reserva, se a
// ElevenLabs não devolver os tempos (ver SceneCaptionCollector).
//
// Usada pelos 3 fluxos que geram vídeo (série, manual, retry) — extraído pra
// não repetir esta mesma lógica 3 vezes e arriscar ela divergir entre eles.
export async function buildRenderScenes(
  script: Script,
  voice: string,
  visualStyle: string,
  language: "pt" | "en" | "es" = "pt",
  report?: ReportProgress,
  // Legenda: desligada = não usa os tempos nem chama a Groq; `captionState` recebe a falha se a
  // reserva (Groq) não responder (o vídeo segue sem legenda — ver transcribeResilient).
  captions: { enabled?: boolean; state?: CaptionState; context?: string } = {},
): Promise<RenderScene[]> {
  const total = script.scenes.length;

  // A primeira falha de qualquer tarefa paralela interrompe o loop de
  // narração na próxima cena — sem isso, uma imagem que falhou logo no
  // começo só seria percebida depois de pagar a narração de todas as cenas.
  let firstError: unknown;
  let imagesDone = 0;
  const track = <T>(promise: Promise<T>): Promise<T> => {
    promise.catch((err) => {
      firstError ??= err;
    });
    return promise;
  };

  const imagePromises = script.scenes.map((scene) =>
    track(
      generateSceneImage(scene.imagePrompt, visualStyle).then((image) => {
        imagesDone++;
        return image;
      }),
    ),
  );

  const audios: Buffer[] = [];
  const collector = new SceneCaptionCollector(language, captions, track);
  for (let i = 0; i < total; i++) {
    if (firstError) throw firstError;
    await report?.("voz", i + 1, total);
    const { audio, words } = await synthesizeNarrationWithWords(script.scenes[i].narration, voice);
    audios.push(audio);
    collector.add(audio, await measureAudioSeconds(audio), words);
  }

  if (imagesDone < total) await report?.("imagens", imagesDone, total);
  const [images, transcripts] = await Promise.all([
    Promise.all(imagePromises),
    collector.all(),
  ]);

  // Meta: cada imagem fica 3-4s na tela. Só avisa (não falha) se o modelo
  // escreveu uma narração longa demais para a cena.
  transcripts.forEach((t, i) => {
    if (t.durationSeconds > 4.5) {
      console.warn(`[video/scenes] cena ${i + 1} dura ${t.durationSeconds.toFixed(1)}s (meta: até 4s)`);
    }
  });

  console.log(`[video/scenes] palavras/seg: ${transcripts.map((t, i) => `${script.scenes[i].narration.split(/\s+/).length}p=${t.durationSeconds.toFixed(1)}s`).join(" ")}`);

  return images.map((image, i) => ({
    image,
    audio: audios[i],
    durationSeconds: transcripts[i].durationSeconds,
    words: transcripts[i].words,
  }));
}
