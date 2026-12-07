// Regras puras (sem banco, sem rede) da sequência de recuperação: janela de envio, prazos dos 8 e-mails
// e qual deles vale agora. Arquivo sem dependências do projeto de propósito: dá para testar sozinho.

import type { createServiceRoleClient } from "@/utils/supabase/service-role";

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export function sequenceEnabled(): boolean {
  return process.env.RECOVERY_SEQUENCE_ENABLED?.trim().toLowerCase() === "true";
}

// ---------------------------------------------------------------------------
// Horário de Brasília
// ---------------------------------------------------------------------------
const SEND_FROM_HOUR = 8;
const SEND_UNTIL_HOUR = 22;

const BRT = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23",
});

function brtParts(date: Date): { day: string; hour: number } {
  const p = Object.fromEntries(BRT.formatToParts(date).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}

// Das 8h às 21h59, horário de Brasília.
export function inSendWindow(date: Date): boolean {
  const { hour } = brtParts(date);
  return hour >= SEND_FROM_HOUR && hour < SEND_UNTIL_HOUR;
}

export function brtDay(date: Date): string {
  return brtParts(date).day;
}

// ---------------------------------------------------------------------------
// Os 8 e-mails
// ---------------------------------------------------------------------------
export type Track = "pix" | "checkout" | "signup";

// Número do e-mail = ordem da lista aprovada. offset = quanto depois do gatilho da trilha;
// late = se passar disso do horário (agendador parado, janela fechada, 1 por dia...), o e-mail é
// pulado em vez de sair fora de hora.
export const MAILS: readonly { n: number; track: Track; offset: number; late: number }[] = [
  { n: 1, track: "signup", offset: 15 * MIN, late: 12 * HOUR },
  { n: 2, track: "signup", offset: 1 * DAY, late: 36 * HOUR },
  { n: 3, track: "signup", offset: 3 * DAY, late: 36 * HOUR },
  { n: 4, track: "signup", offset: 7 * DAY, late: 36 * HOUR },
  { n: 5, track: "pix", offset: 15 * MIN, late: 12 * HOUR },
  { n: 6, track: "pix", offset: 1 * DAY, late: 36 * HOUR },
  { n: 7, track: "checkout", offset: 1 * HOUR, late: 12 * HOUR },
  { n: 8, track: "checkout", offset: 1 * DAY, late: 36 * HOUR },
];

// A trilha mais avançada assume; a do cadastro espera e retoma depois.
export const TRACK_PRIORITY: readonly Track[] = ["pix", "checkout", "signup"];

export type Triggers = Partial<Record<Track, Date>>;

export type Decision = { kind: "none" } | { kind: "send"; mail: number } | { kind: "skip"; mail: number };

// resolved = e-mails já enviados ou pulados desta pessoa. lastSentAt = o último e-mail de recuperação
// que ela recebeu (de qualquer trilha), para a regra de "no máximo 1 por dia".
export function decideNext(args: {
  triggers: Triggers;
  resolved: ReadonlySet<number>;
  lastSentAt: Date | null;
  now: Date;
}): Decision {
  const now = args.now.getTime();
  for (const track of TRACK_PRIORITY) {
    const at = args.triggers[track];
    if (!at) continue;
    const next = MAILS.find((m) => m.track === track && !args.resolved.has(m.n));
    if (!next) continue; // trilha terminada: vale a próxima
    const due = at.getTime() + next.offset;
    if (now < due) return { kind: "none" }; // a trilha mais avançada ainda não chegou na hora: as de baixo esperam
    if (now - due > next.late) return { kind: "skip", mail: next.n };
    if (!inSendWindow(args.now)) return { kind: "none" };
    if (args.lastSentAt && brtDay(args.lastSentAt) === brtDay(args.now)) return { kind: "none" };
    return { kind: "send", mail: next.n };
  }
  return { kind: "none" };
}

// ---------------------------------------------------------------------------
// Pequenos auxiliares
// ---------------------------------------------------------------------------
// "YURI DOS SANTOS" -> "Yuri"; "maria" -> "Maria".
export function firstNameOf(full: string | null | undefined): string | null {
  const first = (full ?? "").trim().split(/\s+/)[0];
  if (!first || !/\p{L}/u.test(first)) return null;
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
}

// Plano do checkout abandonado, pelo caminho do link (ex.: /dtxfjt9_1147648).
export function planFromCheckoutUrl(
  checkoutUrl: string | null | undefined,
  envFor: (plan: "diario" | "pro" | "ultra") => string | undefined = (p) =>
    process.env[{ diario: "CAKTO_CHECKOUT_DIARIO", pro: "CAKTO_CHECKOUT_PRO", ultra: "CAKTO_CHECKOUT_ULTRA" }[p]]?.trim(),
): "diario" | "pro" | "ultra" | null {
  if (!checkoutUrl) return null;
  let path: string;
  try {
    path = new URL(checkoutUrl).pathname;
  } catch {
    return null;
  }
  for (const plan of ["diario", "pro", "ultra"] as const) {
    const raw = envFor(plan);
    if (!raw) continue;
    try {
      if (new URL(raw).pathname === path) return plan;
    } catch {
      // variável mal preenchida: ignora
    }
  }
  return null;
}

// A pessoa já recebeu algum e-mail da sequência hoje (dia de Brasília)? Usado pelo e-mail do Pix (5),
// que sai por outro caminho, para também respeitar o "no máximo 1 por dia".
export async function mailedTodayBySequence(
  supabase: ReturnType<typeof createServiceRoleClient>,
  email: string,
  now: Date,
): Promise<boolean> {
  const { data } = await supabase
    .from("recovery_mail_sends")
    .select("created_at, sent_at, status")
    .eq("email", email.trim().toLowerCase())
    .in("status", ["sending", "sent"])
    .gte("created_at", new Date(now.getTime() - 36 * HOUR).toISOString());
  const today = brtDay(now);
  if (((data ?? []) as { created_at: string; sent_at: string | null }[]).some((r) => brtDay(new Date(r.sent_at ?? r.created_at)) === today)) return true;
  // Versão antiga da sequência (5 passos): também conta.
  const { data: legacy } = await supabase
    .from("recovery_sequence_sends")
    .select("sent_at")
    .eq("email", email.trim().toLowerCase())
    .gte("sent_at", new Date(now.getTime() - 36 * HOUR).toISOString());
  return ((legacy ?? []) as { sent_at: string }[]).some((r) => brtDay(new Date(r.sent_at)) === today);
}
