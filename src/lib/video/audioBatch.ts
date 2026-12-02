import "server-only";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { transcribeResilient, type CaptionState, type Transcript, type WordTiming } from "@/lib/ai/captions";

const execFileAsync = promisify(execFile);

// Quantas cenas entram numa única transcrição. Antes: 1 chamada ao Groq por
// cena (18 num vídeo de 60s). Agora: 1 por lote de 6 cenas (~20s de áudio) —
// curto o bastante para os tempos por palavra continuarem precisos.
export const CAPTION_BATCH_SIZE = 6;

// Duração real do áudio, decodificando-o (não depende do cabeçalho do mp3).
export async function measureAudioSeconds(audio: Buffer): Promise<number> {
  const dir = await mkdtemp(path.join(tmpdir(), "virazo-dur-"));
  try {
    const file = path.join(dir, "a.mp3");
    await writeFile(file, audio);
    const { stderr } = await execFileAsync(ffmpeg.path, ["-i", file, "-f", "null", "-"]);
    const all = [...String(stderr).matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
    const m = all[all.length - 1];
    if (!m) throw new Error("Não foi possível medir a duração do áudio da cena.");
    return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function concatAudio(audios: Buffer[]): Promise<Buffer> {
  const dir = await mkdtemp(path.join(tmpdir(), "virazo-batch-"));
  try {
    const args: string[] = ["-y"];
    for (let i = 0; i < audios.length; i++) {
      const p = path.join(dir, `in_${i}.mp3`);
      await writeFile(p, audios[i]);
      args.push("-i", p);
    }
    const inputs = audios.map((_, i) => `[${i}:a]`).join("");
    const out = path.join(dir, "batch.mp3");
    args.push(
      "-filter_complex",
      `${inputs}concat=n=${audios.length}:v=0:a=1,aresample=16000,aformat=channel_layouts=mono[a]`,
      "-map",
      "[a]",
      "-b:a",
      "64k",
      out,
    );
    await execFileAsync(ffmpeg.path, args);
    return await readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// Transcreve várias cenas numa chamada só e devolve uma transcrição POR CENA,
// com os tempos de cada palavra relativos ao início da própria cena (o mesmo
// formato de antes). As fronteiras vêm das durações medidas de cada áudio; a
// palavra pertence à cena onde cai o seu ponto médio.
//
// A duração de cada cena vem do próprio áudio (medida com ffmpeg); a Groq só
// fornece o tempo de cada palavra para a legenda. Por isso:
//  - legenda desligada: nem chama a Groq (poupa o limite de uso);
//  - Groq falhando de vez: as cenas ficam sem palavras (vídeo sem legenda) e
//    `opts.state` registra a falha — o vídeo NÃO falha.
export async function transcribeScenesBatch(
  audios: Buffer[],
  durations: number[],
  language: "pt" | "en" | "es",
  opts: { enabled?: boolean; state?: CaptionState; context?: string } = {},
): Promise<Transcript[]> {
  let batchWords: WordTiming[] = [];
  if (opts.enabled !== false) {
    const merged = audios.length === 1 ? audios[0] : await concatAudio(audios);
    const batch = await transcribeResilient({
      audio: merged,
      filename: "batch.mp3",
      language,
      measuredSeconds: durations.reduce((sum, d) => sum + d, 0),
      state: opts.state,
      context: opts.context,
    });
    batchWords = batch.words;
  }

  const offsets: number[] = [];
  let acc = 0;
  for (const d of durations) {
    offsets.push(acc);
    acc += d;
  }

  const perScene: WordTiming[][] = audios.map(() => []);
  for (const w of batchWords) {
    const mid = (w.start + w.end) / 2;
    let idx = offsets.length - 1;
    for (let i = 0; i < offsets.length; i++) {
      if (mid < offsets[i] + durations[i]) {
        idx = i;
        break;
      }
    }
    const off = offsets[idx];
    const start = Math.max(0, w.start - off);
    const end = Math.min(durations[idx], Math.max(start, w.end - off));
    perScene[idx].push({ word: w.word, start, end });
  }

  return audios.map((_, i) => ({
    text: perScene[i].map((w) => w.word).join(" "),
    durationSeconds: durations[i],
    words: perScene[i],
  }));
}

// Legenda por cena, na ordem em que as cenas ficam prontas.
//  - Normal: a ElevenLabs já devolveu o tempo de cada palavra junto com a narração (`words`):
//    nenhuma chamada ao Groq.
//  - Reserva: se a narração veio SEM os tempos (`words: null`), essa cena entra num lote e o
//    Groq transcreve (até 6 cenas por chamada, como antes).
//  - Legenda desligada: nem usa os tempos nem chama o Groq.
export class SceneCaptionCollector {
  private results: Promise<Transcript>[] = [];
  private pending: { audio: Buffer; duration: number; resolve: (t: Transcript) => void; reject: (e: unknown) => void }[] = [];

  constructor(
    private language: "pt" | "en" | "es",
    private opts: { enabled?: boolean; state?: CaptionState; context?: string } = {},
    // Para o pipeline saber da primeira falha de uma tarefa paralela.
    private track: <T>(p: Promise<T>) => Promise<T> = (p) => p,
  ) {}

  add(audio: Buffer, durationSeconds: number, words: WordTiming[] | null): void {
    if (this.opts.enabled === false) {
      this.results.push(Promise.resolve({ text: "", durationSeconds, words: [] }));
      return;
    }
    if (words) {
      const clamped = words.map((w) => {
        const start = Math.min(durationSeconds, Math.max(0, w.start));
        return { word: w.word, start, end: Math.min(durationSeconds, Math.max(start, w.end)) };
      });
      this.results.push(Promise.resolve({ text: clamped.map((w) => w.word).join(" "), durationSeconds, words: clamped }));
      return;
    }
    const result = new Promise<Transcript>((resolve, reject) => {
      this.pending.push({ audio, duration: durationSeconds, resolve, reject: (e) => reject(e) });
    });
    result.catch(() => undefined); // o erro sobe em all(); aqui só evita aviso de "rejeição sem tratamento"
    this.results.push(result);
    if (this.pending.length >= CAPTION_BATCH_SIZE) this.flushPending();
  }

  private flushPending(): void {
    const batch = this.pending;
    this.pending = [];
    if (batch.length === 0) return;
    this.track(
      transcribeScenesBatch(
        batch.map((b) => b.audio),
        batch.map((b) => b.duration),
        this.language,
        this.opts,
      ),
    ).then(
      (transcripts) => batch.forEach((b, i) => b.resolve(transcripts[i])),
      (err) => batch.forEach((b) => b.reject(err)),
    );
  }

  all(): Promise<Transcript[]> {
    this.flushPending();
    return Promise.all(this.results);
  }
}
