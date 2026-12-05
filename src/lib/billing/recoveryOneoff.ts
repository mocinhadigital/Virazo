import "server-only";
import type { PlanKey } from "@/lib/billing/plans";
import { renderHtml, renderText, type Link, type Paragraph } from "@/lib/billing/emailHtml";
import { config, sendViaResend } from "@/lib/billing/pixRecovery";
import { hashEmail, loadRecentlyContacted } from "@/lib/billing/recoveryContacts";
import { SITE_URL, unsubscribeHeaders, unsubscribeUrl } from "@/lib/billing/recoveryUnsub";
import { inSendWindow, isTestEmail, sequenceBlockReason, type SequenceDeps } from "@/lib/billing/recoverySequence";
import { checkoutLink } from "@/lib/billing/pixRecovery";
import { getCaktoOrder, isCaktoApiConfigured, listCustomerOrders } from "@/lib/billing/caktoApi";
import type { createServiceRoleClient } from "@/utils/supabase/service-role";

// Envio ÚNICO de recuperação para carrinhos abandonados antigos: 1 e-mail por pessoa, nunca mais.
//
// Público (congelado numa lista na primeira rodada em que o envio está ligado): pessoas que
// abandonaram o checkout na Cakto há 2 a 30 dias e nunca pagaram, que não estão na sequência de
// recuperação, não saíram da lista, não receberam o e-mail do Pix, não são conta de teste/admin e não
// foram contatadas à mão. Antes de CADA envio tudo é conferido de novo (comprou? saiu da lista?).
//
// Liga com RECOVERY_ONEOFF_ENABLED=true (mais RECOVERY_EMAIL_ENABLED, RESEND_API_KEY, RECOVERY_EMAIL_FROM).
// Roda a cada minuto no mesmo agendador do e-mail do Pix, em lotes pequenos e só das 8h às 22h
// (Brasília). Nunca lança.

type Supabase = ReturnType<typeof createServiceRoleClient>;

const DAY = 24 * 60 * 60 * 1000;
export const ONEOFF_MIN_AGE_MS = 2 * DAY;
export const ONEOFF_MAX_AGE_MS = 30 * DAY;
const BATCH = 10;
const PAGE = 1000;

export const ONEOFF_SUBJECT = "Sua assinatura do Virazo ficou pela metade";

export function buildOneoffEmail(args: {
  firstName: string | null;
  link: string;
  linkLabel: string;
  unsubscribeHref: string;
}): { subject: string; text: string; html: string } {
  const hello = args.firstName ? `Oi, ${args.firstName}! Tudo bem?` : "Oi! Tudo bem?";
  const cta: Link = { href: args.link, label: args.linkLabel };
  const paragraphs: Paragraph[] = [
    [hello],
    [
      "Faz um tempo que você começou a assinar o Virazo e não chegou a terminar. Estou passando só para avisar que o seu link continua valendo e para perguntar se ficou alguma dúvida. Pode responder este e-mail que eu leio.",
    ],
    [
      "O Virazo cria vídeos curtos para você: roteiro, imagens feitas por inteligência artificial, com movimento, narração e legenda. Os planos começam em R$ 27 por mês e você tem 7 dias de garantia: se não for para você, pede o reembolso integral dentro de 7 dias da compra.",
    ],
    [cta],
    ["Esse é o único e-mail que vou mandar sobre isso. Se não fizer mais sentido, é só ignorar."],
    ["Andreia / Equipe Virazo"],
    [
      "Não quer mais receber? ",
      { href: args.unsubscribeHref, label: "Sair da lista", plain: `Sair da lista: ${args.unsubscribeHref}` },
    ],
  ];
  return { subject: ONEOFF_SUBJECT, text: renderText(paragraphs), html: renderHtml(paragraphs) };
}

// "YURI DOS SANTOS" -> "Yuri"; "maria" -> "Maria".
export function firstNameOf(full: string | null | undefined): string | null {
  const first = (full ?? "").trim().split(/\s+/)[0];
  if (!first || !/\p{L}/u.test(first)) return null;
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
}

// Plano do checkout abandonado, pelo caminho do link (ex.: /dtxfjt9_1147648).
export function planFromCheckoutUrl(
  checkoutUrl: string | null | undefined,
  envFor: (plan: PlanKey) => string | undefined = (p) =>
    process.env[{ diario: "CAKTO_CHECKOUT_DIARIO", pro: "CAKTO_CHECKOUT_PRO", ultra: "CAKTO_CHECKOUT_ULTRA" }[p]]?.trim(),
): PlanKey | null {
  if (!checkoutUrl) return null;
  let path: string;
  try {
    path = new URL(checkoutUrl).pathname;
  } catch {
    return null;
  }
  for (const plan of ["diario", "pro", "ultra"] as PlanKey[]) {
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

// ---------------------------------------------------------------------------
// Público
// ---------------------------------------------------------------------------
type EventRow = {
  event: string;
  email: string | null;
  received_at: string;
  ce: string | null;
  ce2: string | null;
  name: string | null;
  url: string | null;
};
const PAID_EVENTS = ["purchase_approved", "subscription_created", "api_order_paid"];

export type OneoffPerson = { email: string; first_name: string | null; plan: PlanKey | null; last_abandoned_at: string };

export async function buildOneoffAudience(
  supabase: Supabase,
  now: Date,
  planOf: (url: string | null) => PlanKey | null = (u) => planFromCheckoutUrl(u),
): Promise<OneoffPerson[]> {
  const rows: EventRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("cakto_events")
      .select(
        "event,email,received_at,ce:payload->data->customer->>email,ce2:payload->data->>customerEmail,name:payload->data->>customerName,url:payload->data->>checkoutUrl",
      )
      .in("event", ["checkout_abandonment", ...PAID_EVENTS])
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1)
      .returns<EventRow[]>();
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }
  const emailOf = (r: EventRow) => (r.ce || r.ce2 || r.email || "").trim().toLowerCase();

  const paid = new Set(rows.filter((r) => PAID_EVENTS.includes(r.event)).map(emailOf));
  const last = new Map<string, EventRow>();
  for (const r of rows) {
    if (r.event !== "checkout_abandonment") continue;
    const e = emailOf(r);
    if (!e) continue;
    const cur = last.get(e);
    if (!cur || r.received_at > cur.received_at) last.set(e, r);
  }

  const [{ data: seq }, { data: unsubs }, { data: pixSent }, { data: profiles }, { data: subs }, { data: admins }, { data: excluded }] =
    await Promise.all([
      supabase.from("recovery_sequence").select("email").returns<{ email: string }[]>(),
      supabase.from("recovery_unsubscribes").select("email").returns<{ email: string }[]>(),
      supabase.from("pix_recovery_emails").select("email").eq("status", "sent").returns<{ email: string }[]>(),
      supabase.from("profiles").select("id,email").returns<{ id: string; email: string | null }[]>(),
      supabase.from("subscriptions").select("user_id").returns<{ user_id: string }[]>(),
      supabase.from("admin_users").select("user_id").returns<{ user_id: string }[]>(),
      supabase.from("analytics_excluded_users").select("user_id").returns<{ user_id: string }[]>(),
    ]);
  const lower = (s: string) => s.trim().toLowerCase();
  const inSeq = new Set((seq ?? []).map((x) => lower(x.email)));
  const out = new Set((unsubs ?? []).map((x) => lower(x.email)));
  const pix = new Set((pixSent ?? []).map((x) => lower(x.email)));
  const idByEmail = new Map((profiles ?? []).filter((p) => p.email).map((p) => [lower(p.email as string), p.id]));
  const hasSub = new Set((subs ?? []).map((s) => s.user_id));
  const blocked = new Set([...(admins ?? []), ...(excluded ?? [])].map((x) => x.user_id));
  const contacted = await loadRecentlyContacted(supabase);

  const result: OneoffPerson[] = [];
  for (const [email, ev] of last) {
    if (paid.has(email) || inSeq.has(email) || out.has(email) || pix.has(email) || isTestEmail(email)) continue;
    if (contacted?.has(hashEmail(email))) continue;
    const uid = idByEmail.get(email);
    if (uid && (hasSub.has(uid) || blocked.has(uid))) continue;
    const age = now.getTime() - new Date(ev.received_at).getTime();
    if (age < ONEOFF_MIN_AGE_MS || age > ONEOFF_MAX_AGE_MS) continue;
    result.push({ email, first_name: firstNameOf(ev.name), plan: planOf(ev.url), last_abandoned_at: ev.received_at });
  }
  return result;
}

// ---------------------------------------------------------------------------
// Rodada
// ---------------------------------------------------------------------------
export type OneoffSummary = { listed: number; sent: number; skipped: number; retry: number; failed: number };

export type OneoffDeps = Pick<SequenceDeps, "now" | "sendEmail" | "fetchOrder" | "hasPaidOrder" | "checkoutUrl"> & {
  planOf?: (url: string | null) => PlanKey | null;
  // Só para testes: substitui a leitura dos avisos da Cakto na hora de criar a lista.
  audience?: () => Promise<OneoffPerson[]>;
};

function realDeps(cfg: NonNullable<ReturnType<typeof config>>): OneoffDeps {
  return {
    now: () => new Date(),
    sendEmail: (args) => sendViaResend(cfg, args),
    fetchOrder: (orderId) => (isCaktoApiConfigured() ? getCaktoOrder(orderId) : null),
    hasPaidOrder: (email) =>
      isCaktoApiConfigured()
        ? listCustomerOrders(email, ["paid", "refunded", "chargedback"]).then((orders) =>
            orders.some((o) => o.customer?.email?.trim().toLowerCase() === email.trim().toLowerCase()),
          )
        : null,
    checkoutUrl: (plan, email, name, campaign) => {
      const env = { diario: "CAKTO_CHECKOUT_DIARIO", pro: "CAKTO_CHECKOUT_PRO", ultra: "CAKTO_CHECKOUT_ULTRA" }[plan];
      return checkoutLink(process.env[env]?.trim(), email, name, campaign);
    },
  };
}

export async function runRecoveryOneoff(supabase: Supabase, depsOverride?: OneoffDeps): Promise<OneoffSummary> {
  const summary: OneoffSummary = { listed: 0, sent: 0, skipped: 0, retry: 0, failed: 0 };
  let deps = depsOverride;
  if (!deps) {
    if (process.env.RECOVERY_ONEOFF_ENABLED?.trim().toLowerCase() !== "true") return summary;
    const cfg = config();
    if (!cfg) return summary;
    deps = realDeps(cfg);
  }
  const d = deps;
  const now = d.now();

  try {
    // 1) Congela a lista na primeira rodada (tabela vazia). Depois nunca mais entra ninguém.
    const { count, error: countError } = await supabase
      .from("recovery_oneoff_sends")
      .select("email", { count: "exact", head: true });
    if (countError) {
      console.error("[recoveryOneoff] tabela indisponível (migration 0047?):", countError.message);
      return summary;
    }
    if ((count ?? 0) === 0) {
      const audience = d.audience ? await d.audience() : await buildOneoffAudience(supabase, now, d.planOf);
      if (audience.length > 0) {
        const { error } = await supabase.from("recovery_oneoff_sends").upsert(
          audience.map((a) => ({ ...a, status: "pending" })),
          { onConflict: "email", ignoreDuplicates: true },
        );
        if (error) throw new Error(error.message);
      }
      summary.listed = audience.length;
      console.log(`[recoveryOneoff] lista criada com ${audience.length} pessoa(s).`);
    }

    // 2) Só envia dentro da janela das 8h às 22h (Brasília).
    if (!inSendWindow(now)) return summary;

    const { data: pending } = await supabase
      .from("recovery_oneoff_sends")
      .select("email,first_name,plan,reason")
      .eq("status", "pending")
      .order("created_at", { ascending: true })
      .limit(BATCH)
      .returns<{ email: string; first_name: string | null; plan: PlanKey | null; reason: string | null }[]>();
    if (!pending || pending.length === 0) return summary;
    const contacted = await loadRecentlyContacted(supabase);

    for (const row of pending) {
      // Reserva (duas rodadas simultâneas não mandam duas vezes).
      const { data: claimed } = await supabase
        .from("recovery_oneoff_sends")
        .update({ status: "sending" })
        .eq("email", row.email)
        .eq("status", "pending")
        .select("email");
      if (!claimed || claimed.length === 0) continue;
      const finish = (status: "pending" | "sent" | "skipped", extra: Record<string, unknown> = {}) =>
        supabase.from("recovery_oneoff_sends").update({ status, ...extra }).eq("email", row.email);
      // Falha de envio: tenta de novo na rodada seguinte, no máximo 3 vezes (depois pula a pessoa).
      const failed = (message: string) => {
        const n = Number(/^falhas:([0-9]+)/.exec(row.reason ?? "")?.[1] ?? 0) + 1;
        return n >= 3
          ? finish("skipped", { reason: `falha no envio (3 tentativas): ${message}`.slice(0, 300) })
          : finish("pending", { reason: `falhas:${n}` });
      };

      try {
        // Entrou na sequência de recuperação nesse meio-tempo: ela cuida da pessoa.
        const { data: inSeq } = await supabase.from("recovery_sequence").select("email").eq("email", row.email).maybeSingle();
        if (inSeq) {
          await finish("skipped", { reason: "entrou na sequência de recuperação" });
          summary.skipped++;
          continue;
        }
        let reason: string | null;
        try {
          reason = await sequenceBlockReason(
            supabase,
            { email: row.email, user_id: null },
            { stage: "checkout", plan: row.plan, name: row.first_name, pixOrderId: null },
            d,
            contacted,
          );
        } catch (err) {
          await finish("pending");
          console.error("[recoveryOneoff] conferência falhou, tenta de novo:", err instanceof Error ? err.message : err);
          summary.retry++;
          continue;
        }
        if (reason) {
          await finish("skipped", { reason });
          summary.skipped++;
          continue;
        }

        const campaign = "recuperacao_unico";
        const link = row.plan ? d.checkoutUrl(row.plan, row.email, row.first_name ?? undefined, campaign) : null;
        const mail = buildOneoffEmail({
          firstName: row.first_name,
          link: link ?? `${SITE_URL}/planos?utm_source=email&utm_campaign=${campaign}`,
          linkLabel: link ? "Continuar minha assinatura" : "Escolher meu plano",
          unsubscribeHref: unsubscribeUrl(row.email),
        });
        const result = await d.sendEmail({
          to: row.email,
          subject: mail.subject,
          text: mail.text,
          html: mail.html,
          idempotencyKey: `recovery-oneoff-${row.email}`,
          headers: unsubscribeHeaders(row.email),
        });
        if (!result.id) {
          await failed(result.error ?? "sem resposta");
          console.error("[recoveryOneoff] envio falhou:", result.error);
          summary.failed++;
          continue;
        }
        await finish("sent", { resend_id: result.id, sent_at: now.toISOString() });
        summary.sent++;
      } catch (err) {
        await failed(err instanceof Error ? err.message : String(err));
        console.error("[recoveryOneoff] erro numa pessoa (ignorado):", err instanceof Error ? err.message : err);
        summary.failed++;
      }
    }
  } catch (err) {
    console.error("[recoveryOneoff] falha inesperada (ignorada):", err instanceof Error ? err.message : err);
  }
  return summary;
}
