// Configuração única: gera uma amostra curta de cada voz em cada idioma e salva em
// public/audio/voice-previews/<idioma>/<voz>.mp3. A prévia da tela só toca esses
// arquivos — nunca chama a ElevenLabs. Mostra quantos caracteres foram gastos.
// Uso: node scripts/generate-voice-samples.mjs
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";

for (const line of readFileSync(new URL("../.env.local", import.meta.url), "utf-8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
const client = new ElevenLabsClient({ apiKey: process.env.ELEVENLABS_API_KEY });

// Mesmos voice_id de src/lib/ai/narration.ts (Ana=Bianca, Lucas=Vicente, Sofia=Clara, Marcos=Rafael).
const VOICES = {
  Rafael: "JBFqnCBsd6RMkjVDRZzb",
  Vicente: "TX3LPaxmHKxFdv7VOQHJ",
  Bianca: "Xb7hH8MSUJpSbSDYk0k2",
  Clara: "cgSgspJ2msm6clMCkdW9",
  Heitor: "N2lVS1w4EtoT3dr4eOWO",
};
const TEXTS = {
  pt: "Toda noite, ela orava em silêncio, esperando uma resposta.",
  en: "Every night, she prayed in silence, waiting for an answer.",
  es: "Cada noche, ella rezaba en silencio, esperando una respuesta.",
};

async function used() {
  const r = await fetch("https://api.elevenlabs.io/v1/user/subscription", { headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY } });
  const j = await r.json();
  return { used: j.character_count, limit: j.character_limit };
}

const before = await used();
console.log("Antes:", before);
let chars = 0;
for (const [lang, text] of Object.entries(TEXTS)) {
  mkdirSync(new URL(`../public/audio/voice-previews/${lang}/`, import.meta.url), { recursive: true });
  for (const [name, id] of Object.entries(VOICES)) {
    const stream = await client.textToSpeech.convert(id, { text, modelId: "eleven_multilingual_v2" });
    const chunks = [];
    const reader = stream.getReader();
    for (;;) { const { done, value } = await reader.read(); if (done) break; if (value) chunks.push(value); }
    writeFileSync(new URL(`../public/audio/voice-previews/${lang}/${name}.mp3`, import.meta.url), Buffer.concat(chunks));
    chars += text.length;
    console.log("ok", lang, name);
  }
}
const after = await used();
console.log("Depois:", after, "| gasto:", after.used - before.used, "| enviados:", chars);
