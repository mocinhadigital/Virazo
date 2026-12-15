import "server-only";
import { findPlanKeyByCaktoProductId } from "@/lib/billing/cakto";
import type { PlanKey } from "@/lib/billing/plans";
import { getCaktoOrder, isCaktoApiConfigured, listCustomerOrders } from "@/lib/billing/caktoApi";
import { checkoutLink, config, recoveryBlockReason, sendViaResend } from "@/lib/billing/pixRecovery";
import { loadRecentlyContacted, hashEmail } from "@/lib/billing/recoveryContacts";
import { SITE_URL, isUnsubscribed, unsubscribeHeaders, unsubscribeUrl } from "@/lib/billing/recoveryUnsub";
import { buildSequenceEmail } from "@/lib/billing/recoveryMails";
import {
  MAILS,
  brtDay,
  decideNext,
  firstNameOf,
  inSendWindow,
  planFromCheckoutUrl,
  sequenceEnabled,
  type Track,
  type Triggers,
} from "@/lib/billing/recoveryRules";
import { isOwnerEmail } from "@/lib/analytics/visitRules";
import type { createServiceRoleClient } from "@/utils/supabase/service-role";

// Sequência automática de e-mails de recuperação de vendas (8 e-mails em 3 trilhas):
//   cadastrou e não assinou ........ 1) 15 min  2) 1 dia  3) 3 dias  4) 7 dias   (do cadastro)
//   gerou Pix e não pagou .......... 5) 15 min  6) 1 dia                          (de gerar o Pix)
//   abriu o checkout e desistiu .... 7) 1 hora  8) 1 dia                          (do aviso de abandono da Cakto)
// Regras: a trilha mais avançada assume (Pix > checkout > cadastro) e a do cadastro retoma depois;
// nunca 2 e-mails no mesmo dia (dia de Brasília) para a mesma pessoa; só das 8h às 22h; para na hora
// quando a pessoa compra ou sai da lista. O e-mail 5 (Pix, 15 min) é enviado por pixRecovery.ts, que
// segue as mesmas regras quando a sequência está ligada; aqui ele só conta como feito.
//
// Rodada: chamada a cada minuto por /api/cron/pix-recovery (agendador do Supabase), só com
// RECOVERY_SEQUENCE_ENABLED=true. Antes de CADA envio confere de novo se a pessoa já comprou, saiu da
// lista, é conta de administrador/teste etc. Nunca lança: nada aqui pode atrapalhar o resto do agendador.

type Supabase = ReturnType<typeof createServiceRoleClient>;

export type Stage = Track;
export { buildSequenceEmail, inSendWindow, brtDay };
export type { SequenceMail } from "@/lib/billing/recoveryMails";

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

// Só entra na sequência quem teve o gatilho há pouco: nada de mandar para gente antiga quando ligar.
const ENROLL_WINDOW_MS = 2 * HOUR;
// Até onde olhar para trás em cada tipo de gatilho (o último e-mail de cada trilha + tolerância de atraso).
const SIGNUP_LOOKBACK_MS = 9 * DAY;
const SHORT_LOOKBACK_MS = 3 * DAY;
const RECORDS_LOOKBACK_MS = 12 * DAY;
// Reserva de envio parada há mais que isto (processo morreu no meio) pode ser retomada.
const STALE_CLAIM_MS = 10 * MIN;
const MAX_SENDS_PER_RUN = 25;
const PAGE = 1000;

// ---------------------------------------------------------------------------
// Quem nunca recebe
// ---------------------------------------------------------------------------
export function isTestEmail(email: string): boolean {
  const e = email.trim().toLowerCase();
  return (
    isOwnerEmail(e) ||
    /@example\.(com|org|net)$/.test(e) ||
    /@(teste|test)\./.test(e) ||
    /\.(test|invalid|localhost)$/.test(e) ||
    /^(tmp|teste|test)[-_.+]/.test(e)
  );
}

// ---------------------------------------------------------------------------
// Dependências trocáveis nos testes
// ---------------------------------------------------------------------------
export type SequenceDeps = {
  now: () => Date;
  sendEmail: (args: {
    to: string;
    subject: string;
    text: string;
    html?: string;
    idempotencyKey: string;
    headers?: Record<string, string>;
  }) => Promise<{ id?: string; error?: string }>;
  // Pedido na Cakto pelo id (para o pedido do Pix). null = API não configurada.
  fetchOrder: (orderId: string) => Promise<{ status?: string; paidAt?: string | null }> | null;
  // Algum pedido PAGO deste e-mail na Cakto? null = API não configurada. Pode lançar (rede).
  hasPaidOrder: (email: string) => Promise<boolean> | null;
  checkoutUrl: (plan: PlanKey, email: string, name: string | undefined, campaign: string) => string | null;
};

function realDeps(cfg: NonNullable<ReturnType<typeof config>>): SequenceDeps {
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
      // Diário saiu de venda: quem abandonou o Diário recebe o link do Pro.
      const env = { diario: "CAKTO_CHECKOUT_PRO", pro: "CAKTO_CHECKOUT_PRO", ultra: "CAKTO_CHECKOUT_ULTRA" }[plan];
      return checkoutLink(process.env[env]?.trim(), email, name, campaign);
    },
  };
}

// ---------------------------------------------------------------------------
// Conferências antes de enviar
// ---------------------------------------------------------------------------
type Context = {
  stage: Stage;
  plan: PlanKey | null;
  name: string | null;
  pixOrderId: string | null;
};

// Motivo para NÃO enviar (a sequência dessa pessoa para), ou null se pode enviar.
// Lança só se uma consulta falhar (rede/Cakto): aí o envio fica para a próxima rodada.
export async function sequenceBlockReason(
  supabase: Supabase,
  seq: { email: string; user_id: string | null },
  ctx: Context,
  deps: Pick<SequenceDeps, "fetchOrder" | "hasPaidOrder">,
  recentlyContacted: Set<string> | null,
): Promise<string | null> {
  const email = seq.email.toLowerCase();
  if (await isUnsubscribed(supabase, email)) return "pediu para sair da lista";
  if (isTestEmail(email)) return "conta de administrador ou e-mail de teste";
  if (recentlyContacted?.has(hashEmail(email))) return "já contatada manualmente há pouco";

  const { data: profile } = await supabase.from("profiles").select("id").ilike("email", email).maybeSingle<{ id: string }>();
  const userId = profile?.id ?? seq.user_id;
  if (userId) {
    const { data: admin } = await supabase.from("admin_users").select("user_id").eq("user_id", userId).maybeSingle();
    if (admin) return "conta de administrador";
    const { data: excluded } = await supabase.from("analytics_excluded_users").select("user_id").eq("user_id", userId).maybeSingle();
    if (excluded) return "conta de teste (fora das estatísticas)";
    // Qualquer assinatura, ativa ou antiga: quem já comprou não recebe "conclua sua compra".
    const { data: subs } = await supabase.from("subscriptions").select("id").eq("user_id", userId).limit(1);
    if (subs && subs.length > 0) return "já comprou um plano (assinatura encontrada)";
    // E-mail ainda não confirmado: não manda.
    const { data: auth } = await supabase.auth.admin.getUserById(userId);
    if (auth?.user && !auth.user.email_confirmed_at) return "e-mail ainda não confirmado";
  }

  // Pagamento aprovado (aviso da Cakto), plano ativo e pedido pago na API — mesmas conferências do e-mail do Pix.
  const paid = await recoveryBlockReason(supabase, { order_id: ctx.pixOrderId ?? "-", email }, { fetchOrder: ctx.pixOrderId ? deps.fetchOrder : () => null });
  if (paid) return paid;
  const pending = deps.hasPaidOrder(email);
  if (pending && (await pending)) return "pedido pago na Cakto";
  return null;
}

// ---------------------------------------------------------------------------
// Quem está em cada trilha (lido do banco a cada rodada)
// ---------------------------------------------------------------------------
type Person = {
  email: string;
  userId: string | null;
  name: string | null;
  triggers: Triggers;
  pixOrderId: string | null;
  pixPlan: PlanKey | null;
  checkoutPlan: PlanKey | null;
  // E-mail 5 (enviado por pixRecovery.ts): já resolvido? E quando saiu.
  pixMailResolved: boolean;
  pixMailSentAt: Date | null;
};

async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

async function collectPeople(supabase: Supabase, now: Date): Promise<Map<string, Person>> {
  const people = new Map<string, Person>();
  const get = (raw: string | null | undefined): Person | null => {
    const email = raw?.trim().toLowerCase();
    if (!email) return null;
    let p = people.get(email);
    if (!p) {
      p = { email, userId: null, name: null, triggers: {}, pixOrderId: null, pixPlan: null, checkoutPlan: null, pixMailResolved: false, pixMailSentAt: null };
      people.set(email, p);
    }
    return p;
  };
  const earliest = (current: Date | undefined, at: string): Date => {
    const d = new Date(at);
    return !current || d < current ? d : current;
  };
  const sinceShort = new Date(now.getTime() - SHORT_LOOKBACK_MS).toISOString();

  // Cadastro.
  const profiles = await fetchAll<{ id: string; email: string | null; full_name: string | null; created_at: string }>((from, to) =>
    supabase
      .from("profiles")
      .select("id, email, full_name, created_at")
      .gte("created_at", new Date(now.getTime() - SIGNUP_LOOKBACK_MS).toISOString())
      .order("created_at", { ascending: true })
      .range(from, to),
  );
  for (const row of profiles) {
    const p = get(row.email);
    if (!p) continue;
    p.userId = row.id;
    p.name = p.name ?? row.full_name;
    p.triggers.signup = earliest(p.triggers.signup, row.created_at);
  }

  // Gerou Pix (só plano; pacote do Vídeo Realista tem outro assunto).
  const pixRows = await fetchAll<{
    order_id: string;
    email: string;
    product_id: string | null;
    customer_name: string | null;
    created_at: string;
    scheduled_for: string;
    status: string;
  }>((from, to) =>
    supabase
      .from("pix_recovery_emails")
      .select("order_id, email, product_id, customer_name, created_at, scheduled_for, status")
      .gte("created_at", sinceShort)
      .in("status", ["scheduled", "sending", "sent", "skipped"])
      .order("created_at", { ascending: true })
      .range(from, to),
  );
  for (const row of pixRows) {
    const plan = row.product_id ? findPlanKeyByCaktoProductId(row.product_id) : undefined;
    if (!plan) continue;
    const p = get(row.email);
    if (!p) continue;
    const first = !p.triggers.pix;
    p.triggers.pix = earliest(p.triggers.pix, row.created_at);
    if (first) {
      // O primeiro Pix da pessoa é o que vale (um e-mail 5 por pessoa).
      p.pixOrderId = row.order_id;
      p.pixPlan = plan;
      p.name = row.customer_name ?? p.name;
      p.pixMailResolved = row.status === "sent" || row.status === "skipped";
      p.pixMailSentAt = row.status === "sent" ? new Date(row.scheduled_for) : null;
    }
  }

  // Abandonou o checkout (aviso da Cakto). Quem gerou Pix fica só na trilha do Pix.
  type EventRow = { email: string | null; received_at: string; ce: string | null; ce2: string | null; name: string | null; url: string | null };
  const fields =
    "email,received_at,ce:payload->data->customer->>email,ce2:payload->data->>customerEmail,name:payload->data->>customerName,url:payload->data->>checkoutUrl";
  const abandons = await fetchAll<EventRow>((from, to) =>
    supabase
      .from("cakto_events")
      .select(fields)
      .eq("event", "checkout_abandonment")
      .gte("received_at", sinceShort)
      .order("id", { ascending: true })
      .range(from, to),
  );
  const pixEvents = await fetchAll<EventRow>((from, to) =>
    supabase
      .from("cakto_events")
      .select(fields)
      .eq("event", "pix_gerado")
      .gte("received_at", sinceShort)
      .order("id", { ascending: true })
      .range(from, to),
  );
  const emailOf = (r: EventRow) => r.ce || r.ce2 || r.email;
  const hadPix = new Set(pixEvents.map((r) => emailOf(r)?.trim().toLowerCase()).filter(Boolean) as string[]);
  for (const row of abandons) {
    const e = emailOf(row)?.trim().toLowerCase();
    if (!e || hadPix.has(e)) continue;
    const p = get(e);
    if (!p) continue;
    const first = !p.triggers.checkout;
    p.triggers.checkout = earliest(p.triggers.checkout, row.received_at);
    if (first) p.checkoutPlan = planFromCheckoutUrl(row.url);
    p.name = p.name ?? row.name;
  }
  // Quem gerou Pix (mesmo sem o registro do e-mail 5) não está na trilha de checkout.
  for (const p of people.values()) if (p.triggers.pix) delete p.triggers.checkout;

  return people;
}

// ---------------------------------------------------------------------------
// Rodada
// ---------------------------------------------------------------------------
export type SequenceSummary = { enrolled: number; sent: number; skipped: number; stopped: number; failed: number; retry: number };

type SendRow = { email: string; mail: number; status: string; created_at: string; sent_at: string | null };
type SeqRow = { email: string; status: string };

export async function runRecoverySequence(supabase: Supabase, depsOverride?: SequenceDeps): Promise<SequenceSummary> {
  const summary: SequenceSummary = { enrolled: 0, sent: 0, skipped: 0, stopped: 0, failed: 0, retry: 0 };
  let deps = depsOverride;
  if (!deps) {
    if (!sequenceEnabled()) return summary;
    const cfg = config();
    if (!cfg) return summary;
    deps = realDeps(cfg);
  }
  const d = deps;
  const now = d.now();

  let people: Map<string, Person>;
  let sends: SendRow[];
  let enrolled: SeqRow[];
  let legacy: { email: string; sent_at: string }[];
  try {
    people = await collectPeople(supabase, now);
    const since = new Date(now.getTime() - RECORDS_LOOKBACK_MS).toISOString();
    sends = await fetchAll<SendRow>((from, to) =>
      supabase.from("recovery_mail_sends").select("email, mail, status, created_at, sent_at").gte("created_at", since).order("id", { ascending: true }).range(from, to),
    );
    // E-mails da versão antiga (5 passos, tabela recovery_sequence_sends): também contam no "1 por dia".
    legacy = await fetchAll<{ email: string; sent_at: string }>((from, to) =>
      supabase.from("recovery_sequence_sends").select("email, sent_at").gte("sent_at", since).order("id", { ascending: true }).range(from, to),
    );
    enrolled = await fetchAll<SeqRow>((from, to) =>
      supabase.from("recovery_sequence").select("email, status").gte("created_at", since).order("created_at", { ascending: true }).range(from, to),
    );
  } catch (err) {
    console.error("[recoverySequence] falha ao ler quem está nas trilhas:", err instanceof Error ? err.message : err);
    return summary;
  }

  // Entrada: só quem teve algum gatilho nas últimas 2 horas (e ainda não entrou, nem saiu da lista).
  const statusOf = new Map(enrolled.map((r) => [r.email.toLowerCase(), r.status]));
  const recent = now.getTime() - ENROLL_WINDOW_MS;
  const newcomers = [...people.values()].filter(
    (p) => !statusOf.has(p.email) && !isTestEmail(p.email) && Object.values(p.triggers).some((t) => t.getTime() >= recent),
  );
  if (newcomers.length > 0) {
    const emails = newcomers.map((p) => p.email);
    const out = new Set<string>();
    for (let i = 0; i < emails.length; i += 100) {
      const { data } = await supabase.from("recovery_unsubscribes").select("email").in("email", emails.slice(i, i + 100));
      for (const r of (data ?? []) as { email: string }[]) out.add(r.email);
    }
    const rows = newcomers
      .filter((p) => !out.has(p.email))
      .map((p) => {
        const entries = (Object.entries(p.triggers) as [Track, Date][]).sort((a, b) => a[1].getTime() - b[1].getTime());
        return { email: p.email, user_id: p.userId, started_at: entries[0][1].toISOString(), first_stage: entries[0][0] };
      });
    if (rows.length > 0) {
      const { error } = await supabase.from("recovery_sequence").upsert(rows, { onConflict: "email", ignoreDuplicates: true });
      if (error) console.error("[recoverySequence] não gravou a entrada na sequência:", error.message);
      else {
        summary.enrolled = rows.length;
        for (const r of rows) statusOf.set(r.email, "active");
      }
    }
  }

  // O que cada pessoa já recebeu (ou teve pulado).
  const resolvedBy = new Map<string, Set<number>>();
  const lastSentBy = new Map<string, Date>();
  for (const s of sends) {
    const email = s.email.toLowerCase();
    const stale = s.status === "sending" && now.getTime() - new Date(s.created_at).getTime() > STALE_CLAIM_MS;
    if (!stale) {
      if (!resolvedBy.has(email)) resolvedBy.set(email, new Set());
      resolvedBy.get(email)!.add(s.mail);
    }
    if (s.status !== "skipped" && !stale) {
      const at = new Date(s.sent_at ?? s.created_at);
      const cur = lastSentBy.get(email);
      if (!cur || at > cur) lastSentBy.set(email, at);
    }
  }

  for (const l of legacy) {
    const email = l.email.toLowerCase();
    const at = new Date(l.sent_at);
    const cur = lastSentBy.get(email);
    if (!cur || at > cur) lastSentBy.set(email, at);
  }

  const contacted = await loadRecentlyContacted(supabase);
  let sendsThisRun = 0;

  for (const person of people.values()) {
    if (sendsThisRun >= MAX_SENDS_PER_RUN) break;
    if (statusOf.get(person.email) !== "active") continue;
    try {
      const resolved = new Set(resolvedBy.get(person.email) ?? []);
      if (person.pixMailResolved) resolved.add(5);
      let lastSentAt = lastSentBy.get(person.email) ?? null;
      if (person.pixMailSentAt && (!lastSentAt || person.pixMailSentAt > lastSentAt)) lastSentAt = person.pixMailSentAt;

      const decision = decideNext({ triggers: person.triggers, resolved, lastSentAt, now });
      if (decision.kind === "none") continue;
      const mailNo = decision.mail;
      // O e-mail 5 (Pix de 15 min) sai por pixRecovery.ts; ele mesmo pula se passar do prazo.
      if (mailNo === 5) continue;

      if (decision.kind === "skip") {
        const { error } = await supabase
          .from("recovery_mail_sends")
          .upsert({ email: person.email, mail: mailNo, status: "skipped" }, { onConflict: "email,mail", ignoreDuplicates: true });
        if (!error) summary.skipped++;
        continue;
      }

      // Reserva: o mesmo e-mail nunca sai duas vezes (índice único email + número).
      let claimed = true;
      const { error: claimError } = await supabase.from("recovery_mail_sends").insert({ email: person.email, mail: mailNo, status: "sending" });
      if (claimError) {
        claimed = false;
        if (claimError.code === "23505") {
          // Reserva antiga parada (o processo morreu no meio): retoma. O Resend não duplica (mesma chave).
          const cutoff = new Date(now.getTime() - STALE_CLAIM_MS).toISOString();
          const { data: retaken } = await supabase
            .from("recovery_mail_sends")
            .update({ created_at: now.toISOString() })
            .eq("email", person.email)
            .eq("mail", mailNo)
            .eq("status", "sending")
            .lt("created_at", cutoff)
            .select("email");
          claimed = !!retaken && retaken.length > 0;
        } else {
          console.error("[recoverySequence] não reservou o e-mail:", claimError.message);
        }
      }
      if (!claimed) continue;
      const release = () => supabase.from("recovery_mail_sends").delete().eq("email", person.email).eq("mail", mailNo).eq("status", "sending");

      const track = MAILS.find((m) => m.n === mailNo)!.track;
      const plan = track === "pix" ? person.pixPlan : track === "checkout" ? person.checkoutPlan : null;
      const ctx: Context = { stage: track, plan, name: person.name, pixOrderId: person.pixOrderId };
      let reason: string | null;
      try {
        reason = await sequenceBlockReason(supabase, { email: person.email, user_id: person.userId }, ctx, d, contacted);
      } catch (err) {
        await release();
        console.error("[recoverySequence] conferência falhou, tenta na próxima rodada:", err instanceof Error ? err.message : err);
        summary.retry++;
        continue;
      }
      if (reason) {
        await release();
        await supabase
          .from("recovery_sequence")
          .update({ status: reason.startsWith("pediu para sair") ? "unsubscribed" : "stopped", stop_reason: reason })
          .eq("email", person.email);
        statusOf.set(person.email, "stopped");
        summary.stopped++;
        continue;
      }

      const campaign = `recuperacao_${mailNo}`;
      const planLink = plan ? d.checkoutUrl(plan, person.email, person.name ?? undefined, campaign) : null;
      const link = track === "signup" || !planLink ? `${SITE_URL}/planos?utm_source=email&utm_campaign=${campaign}` : planLink;
      const mail = buildSequenceEmail({ mail: mailNo, firstName: firstNameOf(person.name), link, unsubscribeHref: unsubscribeUrl(person.email) });
      const result = await d.sendEmail({
        to: person.email,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        idempotencyKey: `recovery-seq-${person.email}-${mailNo}`,
        headers: unsubscribeHeaders(person.email),
      });
      if (!result.id) {
        await release();
        console.error("[recoverySequence] envio falhou:", result.error);
        summary.failed++;
        continue;
      }
      sendsThisRun++;
      await supabase
        .from("recovery_mail_sends")
        .update({ status: "sent", resend_id: result.id, sent_at: now.toISOString() })
        .eq("email", person.email)
        .eq("mail", mailNo);
      const done = resolved.size + 1;
      await supabase
        .from("recovery_sequence")
        .update({ steps_sent: Math.min(done, 8), last_sent_at: now.toISOString(), ...(done >= 8 ? { status: "done" } : {}) })
        .eq("email", person.email);
      summary.sent++;
    } catch (err) {
      console.error("[recoverySequence] erro numa pessoa (ignorado):", err instanceof Error ? err.message : err);
      summary.failed++;
    }
  }
  return summary;
}
