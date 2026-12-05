import "server-only";
import { findPlanKeyByCaktoProductId } from "@/lib/billing/cakto";
import type { PlanKey } from "@/lib/billing/plans";
import { getCaktoOrder, isCaktoApiConfigured, listCustomerOrders } from "@/lib/billing/caktoApi";
import { checkoutLink, config, recoveryBlockReason, sendViaResend } from "@/lib/billing/pixRecovery";
import { loadRecentlyContacted, hashEmail } from "@/lib/billing/recoveryContacts";
import { SITE_URL, isUnsubscribed, unsubscribeHeaders, unsubscribeUrl } from "@/lib/billing/recoveryUnsub";
import { renderHtml, renderText, type Link, type Paragraph } from "@/lib/billing/emailHtml";
import { isOwnerEmail } from "@/lib/analytics/visitRules";
import type { createServiceRoleClient } from "@/utils/supabase/service-role";

// Sequência automática de e-mails de recuperação de vendas (até 5 por pessoa):
//   1) 15 min · dúvida   2) 2 h · exemplo   3) 1 dia · garantia   4) 2 dias · facilidade   5) 3 dias · última chamada
// Três grupos entram nela (uma sequência por pessoa, os prazos contam do PRIMEIRO gatilho):
//   - cadastrou e não escolheu plano;  - foi ao checkout e não pagou;  - gerou Pix e não pagou.
// O e-mail do Pix de 15 min (pixRecovery.ts) continua como está e conta como o passo 1 de quem gerou Pix.
//
// Rodada: chamada a cada minuto por /api/cron/pix-recovery (mesmo agendador do e-mail do Pix), só com
// RECOVERY_SEQUENCE_ENABLED=true. Antes de CADA envio confere de novo se a pessoa já comprou, saiu da
// lista, é conta de administrador/teste etc. Nunca lança: nada aqui pode atrapalhar o resto do agendador.

type Supabase = ReturnType<typeof createServiceRoleClient>;

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

// Quando cada passo vence, contado do primeiro gatilho.
export const STEP_OFFSETS_MS = [15 * MIN, 2 * HOUR, 1 * DAY, 2 * DAY, 3 * DAY];
export const MAX_STEPS = 5;
// Só entra na sequência quem teve o gatilho há pouco: nada de mandar para gente antiga.
const ENROLL_WINDOW_MS = 2 * HOUR;
// Passo muito atrasado (agendador parado) não é enviado fora de hora: é pulado.
const MAX_LATE_MS = [12 * HOUR, 12 * HOUR, 24 * HOUR, 24 * HOUR, 24 * HOUR];
// Intervalo mínimo entre dois e-mails da mesma pessoa.
const MIN_GAP_MS = 60 * MIN;
// Janela de envio: das 8h às 21h59, horário de Brasília.
const SEND_FROM_HOUR = 8;
const SEND_UNTIL_HOUR = 22;
const MAX_SENDS_PER_RUN = 25;
const MAX_ROWS_PER_RUN = 100;

export type Stage = "signup" | "checkout" | "pix";

// ---------------------------------------------------------------------------
// Horário de Brasília
// ---------------------------------------------------------------------------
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

export function inSendWindow(date: Date): boolean {
  const { hour } = brtParts(date);
  return hour >= SEND_FROM_HOUR && hour < SEND_UNTIL_HOUR;
}

export function brtDay(date: Date): string {
  return brtParts(date).day;
}

// ---------------------------------------------------------------------------
// Qual passo vale agora (função pura, testada à parte)
// ---------------------------------------------------------------------------
export type StepDecision =
  | { kind: "none" }
  | { kind: "send"; step: number }
  | { kind: "skip"; step: number }
  | { kind: "done" };

export function decideStep(args: {
  startedAt: Date;
  stepsSent: number;
  lastSentAt: Date | null;
  now: Date;
}): StepDecision {
  const step = args.stepsSent + 1;
  if (step > MAX_STEPS) return { kind: "done" };
  const due = args.startedAt.getTime() + STEP_OFFSETS_MS[step - 1];
  const now = args.now.getTime();
  if (now < due) return { kind: "none" };
  if (now - due > MAX_LATE_MS[step - 1]) return { kind: "skip", step };
  if (!inSendWindow(args.now)) return { kind: "none" };
  if (args.lastSentAt) {
    if (now - args.lastSentAt.getTime() < MIN_GAP_MS) return { kind: "none" };
    // Do passo 3 em diante: no máximo 1 e-mail por dia (dia de Brasília).
    if (step >= 3 && brtDay(args.lastSentAt) === brtDay(args.now)) return { kind: "none" };
  }
  return { kind: "send", step };
}

// ---------------------------------------------------------------------------
// Textos
// ---------------------------------------------------------------------------
export type SequenceMail = { subject: string; text: string; html: string };

const TIKTOK_URL = "https://www.tiktok.com/@virazo.app";

export function buildSequenceEmail(args: {
  step: number;
  stage: Stage;
  firstName: string | null;
  // Endereço do checkout (ou de /planos). O texto clicável é "Continuar minha assinatura"
  // (ou "Escolher meu plano" para quem só se cadastrou); na versão só-texto vai o endereço.
  link: string;
  // Endereço de "sair da lista" (vira o texto clicável "Sair da lista").
  unsubscribeHref: string;
}): SequenceMail {
  const { step, stage } = args;
  const hello = args.firstName ? `Oi, ${args.firstName}!` : "Oi!";
  const sign = "Andreia / Equipe Virazo";
  const cta: Link = { href: args.link, label: stage === "signup" ? "Escolher meu plano" : "Continuar minha assinatura" };
  const footer: Paragraph = [
    "Não quer mais receber? ",
    { href: args.unsubscribeHref, label: "Sair da lista", plain: `Sair da lista: ${args.unsubscribeHref}` },
  ];
  const make = (subject: string, paragraphs: Paragraph[]): SequenceMail => {
    const all = [...paragraphs, footer];
    return { subject, text: renderText(all), html: renderHtml(all) };
  };

  switch (step) {
    case 1: {
      const opening =
        stage === "signup"
          ? "Vi que você criou sua conta no Virazo, mas ainda não escolheu um plano."
          : "Vi que você começou a assinar o Virazo, mas não terminou.";
      return make("Ficou alguma dúvida?", [
        [`${hello} Tudo bem?`],
        [`${opening} Ficou alguma dúvida? Pode me responder este e-mail que eu leio.`],
        [
          "O Virazo cria vídeos curtos para você: roteiro, imagens feitas por inteligência artificial, com movimento, narração e legenda. Se quiser continuar de onde parou: ",
          cta,
        ],
        [sign],
      ]);
    }
    case 2:
      return make("Veja como fica um vídeo pronto", [
        [hello],
        [
          "Se você ainda está pensando, vale ver o resultado antes de decidir. Veja vídeos feitos com o Virazo no nosso TikTok: ",
          { href: TIKTOK_URL, label: TIKTOK_URL },
        ],
        ["São vídeos com imagens criadas por IA (não são filmagens reais), com movimento, narração e legenda, no formato de vídeo curto vertical."],
        ["Se gostar do que viu, é só terminar por aqui: ", cta],
        [sign],
      ]);
    case 3:
      return make("Você pode testar sem risco", [
        [hello],
        ["Uma coisa que ajuda a decidir: o Virazo tem garantia de 7 dias. Se você assinar, testar e achar que não é para você, pede o reembolso integral dentro de 7 dias da compra, sem enrolação."],
        ["Os planos começam em R$ 27 por mês. ", cta],
        [sign],
      ]);
    case 4:
      return make("Sem gravar e sem aparecer", [
        [hello],
        ["Muita gente me diz que o que trava é achar que dá trabalho. Com o Virazo você escolhe o assunto e o app faz o resto: escreve o roteiro, cria as imagens, coloca movimento, narração e legenda. Você não grava nada e não precisa aparecer."],
        ["Dá para começar agora: ", cta],
        [sign],
      ]);
    default:
      return make("Meu último lembrete", [
        [hello],
        ["Esse é meu último e-mail sobre isso, não quero encher sua caixa de entrada. Se ainda fizer sentido para você, o link continua valendo: ", cta],
        ["Lembrando que são 7 dias de garantia. Se não for o momento, tudo bem, e obrigada por ter conhecido o Virazo."],
        [sign],
      ]);
  }
}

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
      const env = { diario: "CAKTO_CHECKOUT_DIARIO", pro: "CAKTO_CHECKOUT_PRO", ultra: "CAKTO_CHECKOUT_ULTRA" }[plan];
      return checkoutLink(process.env[env]?.trim(), email, name, campaign);
    },
  };
}

// ---------------------------------------------------------------------------
// Entrada na sequência
// ---------------------------------------------------------------------------
type Candidate = { email: string; userId: string | null; startedAt: Date; stage: Stage };

const CONVERSION_TO_PLAN: Record<string, PlanKey> = { daily: "diario", pro: "pro", ultra: "ultra" };

async function collectCandidates(supabase: Supabase, now: Date): Promise<Candidate[]> {
  const since = new Date(now.getTime() - ENROLL_WINDOW_MS).toISOString();
  const found = new Map<string, Candidate>();
  const add = (email: string | null | undefined, userId: string | null, at: string, stage: Stage) => {
    const e = email?.trim().toLowerCase();
    if (!e) return;
    const startedAt = new Date(at);
    const current = found.get(e);
    // Vale o gatilho mais antigo (os prazos contam dele).
    if (!current || startedAt < current.startedAt) found.set(e, { email: e, userId: userId ?? current?.userId ?? null, startedAt, stage });
    else if (userId && !current.userId) current.userId = userId;
  };

  // Gerou Pix (só plano; pacote do Vídeo Realista tem outro assunto).
  const { data: pix } = await supabase
    .from("pix_recovery_emails")
    .select("email, product_id, created_at")
    .gte("created_at", since)
    .in("status", ["scheduled", "sending", "sent"]);
  for (const row of (pix ?? []) as { email: string; product_id: string | null; created_at: string }[]) {
    if (row.product_id && findPlanKeyByCaktoProductId(row.product_id)) add(row.email, null, row.created_at, "pix");
  }

  // Foi ao checkout.
  const { data: events } = await supabase
    .from("conversion_events")
    .select("user_id, created_at")
    .in("event_name", ["plan_selected", "checkout_started"])
    .not("user_id", "is", null)
    .gte("created_at", since);
  const eventUsers = [...new Set(((events ?? []) as { user_id: string }[]).map((e) => e.user_id))];
  if (eventUsers.length > 0) {
    const { data: profiles } = await supabase.from("profiles").select("id, email").in("id", eventUsers);
    const emailOf = new Map(((profiles ?? []) as { id: string; email: string }[]).map((p) => [p.id, p.email]));
    for (const ev of (events ?? []) as { user_id: string; created_at: string }[]) {
      add(emailOf.get(ev.user_id), ev.user_id, ev.created_at, "checkout");
    }
  }

  // Só se cadastrou.
  const { data: signups } = await supabase.from("profiles").select("id, email, created_at").gte("created_at", since);
  for (const p of (signups ?? []) as { id: string; email: string; created_at: string }[]) {
    add(p.email, p.id, p.created_at, "signup");
  }

  return [...found.values()];
}

async function enrollNew(supabase: Supabase, now: Date): Promise<number> {
  const candidates = await collectCandidates(supabase, now);
  if (candidates.length === 0) return 0;
  const emails = candidates.map((c) => c.email);

  const { data: existing } = await supabase.from("recovery_sequence").select("email").in("email", emails);
  const known = new Set(((existing ?? []) as { email: string }[]).map((r) => r.email));
  const { data: unsubs } = await supabase.from("recovery_unsubscribes").select("email").in("email", emails);
  const out = new Set(((unsubs ?? []) as { email: string }[]).map((r) => r.email));

  const rows = candidates
    .filter((c) => !known.has(c.email) && !out.has(c.email) && !isTestEmail(c.email))
    .map((c) => ({
      email: c.email,
      user_id: c.userId,
      started_at: c.startedAt.toISOString(),
      first_stage: c.stage,
    }));
  if (rows.length === 0) return 0;
  const { error } = await supabase.from("recovery_sequence").upsert(rows, { onConflict: "email", ignoreDuplicates: true });
  if (error) {
    console.error("[recoverySequence] não gravou a entrada na sequência:", error.message);
    return 0;
  }
  return rows.length;
}

// ---------------------------------------------------------------------------
// Conferências antes de enviar
// ---------------------------------------------------------------------------
type SeqRow = {
  email: string;
  user_id: string | null;
  started_at: string;
  first_stage: Stage;
  steps_sent: number;
  last_sent_at: string | null;
};

type Context = {
  stage: Stage;
  plan: PlanKey | null;
  name: string | null;
  pixOrderId: string | null;
};

// Onde a pessoa está AGORA (a etapa mais avançada) e o que ela quer comprar.
async function resolveContext(supabase: Supabase, seq: SeqRow): Promise<Context> {
  const since = new Date(new Date(seq.started_at).getTime() - 5 * MIN).toISOString();
  let name: string | null = null;
  let plan: PlanKey | null = null;
  let pixOrderId: string | null = null;
  let stage: Stage = "signup";

  const { data: pix } = await supabase
    .from("pix_recovery_emails")
    .select("order_id, product_id, customer_name")
    .eq("email", seq.email)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(1);
  const pixRow = (pix ?? [])[0] as { order_id: string; product_id: string | null; customer_name: string | null } | undefined;
  const pixPlan = pixRow?.product_id ? findPlanKeyByCaktoProductId(pixRow.product_id) : undefined;
  if (pixRow && pixPlan) {
    stage = "pix";
    plan = pixPlan;
    pixOrderId = pixRow.order_id;
    name = pixRow.customer_name;
  }

  let userId = seq.user_id;
  if (!userId) {
    const { data: profile } = await supabase.from("profiles").select("id").ilike("email", seq.email).maybeSingle<{ id: string }>();
    userId = profile?.id ?? null;
  }
  if (userId) {
    const { data: profile } = await supabase.from("profiles").select("full_name").eq("id", userId).maybeSingle<{ full_name: string | null }>();
    name = name ?? profile?.full_name ?? null;
    const { data: ev } = await supabase
      .from("conversion_events")
      .select("plan")
      .eq("user_id", userId)
      .in("event_name", ["plan_selected", "checkout_started"])
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(1);
    const evPlan = (ev ?? [])[0] as { plan: string | null } | undefined;
    if (evPlan) {
      if (stage === "signup") stage = "checkout";
      plan = plan ?? (evPlan.plan ? CONVERSION_TO_PLAN[evPlan.plan] ?? null : null);
    }
  }
  return { stage, plan, name, pixOrderId };
}

// Motivo para NÃO enviar (a sequência dessa pessoa para), ou null se pode enviar.
// Lança só se uma consulta falhar (rede/Cakto): aí o envio fica para a próxima rodada.
export async function sequenceBlockReason(
  supabase: Supabase,
  seq: Pick<SeqRow, "email" | "user_id">,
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
// Rodada
// ---------------------------------------------------------------------------
export type SequenceSummary = { enrolled: number; sent: number; skipped: number; stopped: number; failed: number; retry: number };

export async function runRecoverySequence(supabase: Supabase, depsOverride?: SequenceDeps): Promise<SequenceSummary> {
  const summary: SequenceSummary = { enrolled: 0, sent: 0, skipped: 0, stopped: 0, failed: 0, retry: 0 };
  let deps = depsOverride;
  if (!deps) {
    if (process.env.RECOVERY_SEQUENCE_ENABLED?.trim().toLowerCase() !== "true") return summary;
    const cfg = config();
    if (!cfg) return summary;
    deps = realDeps(cfg);
  }
  const d = deps;
  const now = d.now();

  try {
    summary.enrolled = await enrollNew(supabase, now);
  } catch (err) {
    console.error("[recoverySequence] falha ao procurar quem entra:", err instanceof Error ? err.message : err);
  }

  const { data: rows } = await supabase
    .from("recovery_sequence")
    .select("email, user_id, started_at, first_stage, steps_sent, last_sent_at")
    .eq("status", "active")
    .order("started_at", { ascending: true })
    .limit(MAX_ROWS_PER_RUN)
    .returns<SeqRow[]>();
  if (!rows || rows.length === 0) return summary;

  const contacted = await loadRecentlyContacted(supabase);
  let sendsThisRun = 0;

  for (const seq of rows) {
    if (sendsThisRun >= MAX_SENDS_PER_RUN) break;
    try {
      let stepsSent = seq.steps_sent;
      let lastSentAt = seq.last_sent_at ? new Date(seq.last_sent_at) : null;
      const startedAt = new Date(seq.started_at);

      // O e-mail do Pix de 15 min já enviado vale como o passo 1 (não duplica).
      if (stepsSent === 0) {
        const { data: pixRows } = await supabase
          .from("pix_recovery_emails")
          .select("scheduled_for, status")
          .eq("email", seq.email)
          .in("status", ["scheduled", "sending", "sent"])
          .gte("scheduled_for", new Date(startedAt.getTime() - 5 * MIN).toISOString())
          .order("scheduled_for", { ascending: true });
        const pixList = (pixRows ?? []) as { scheduled_for: string; status: string }[];
        const sentPix = pixList.find((r) => r.status === "sent");
        if (sentPix) {
          stepsSent = 1;
          lastSentAt = new Date(sentPix.scheduled_for);
          await supabase.from("recovery_sequence").update({ steps_sent: 1, last_sent_at: lastSentAt.toISOString() }).eq("email", seq.email).eq("steps_sent", 0);
        } else if (pixList.length > 0) {
          continue; // o e-mail do Pix de 15 min ainda vai sair (ou está saindo): não duplica
        }
      }

      const decision = decideStep({ startedAt, stepsSent, lastSentAt, now });
      if (decision.kind === "done") {
        await supabase.from("recovery_sequence").update({ status: "done" }).eq("email", seq.email);
        continue;
      }
      if (decision.kind === "none") continue;
      if (decision.kind === "skip") {
        await supabase
          .from("recovery_sequence")
          .update({ steps_sent: decision.step, ...(decision.step >= MAX_STEPS ? { status: "done" } : {}) })
          .eq("email", seq.email)
          .eq("steps_sent", stepsSent);
        summary.skipped++;
        continue;
      }

      // Reserva o passo: o mesmo passo nunca sai duas vezes (índice único email+passo).
      const step = decision.step;
      const ctx = await resolveContext(supabase, seq);
      const { error: claimError } = await supabase.from("recovery_sequence_sends").insert({ email: seq.email, step, stage: ctx.stage });
      if (claimError) {
        // 23505 = esse passo já foi reservado/enviado: só alinha o contador.
        if (claimError.code === "23505") {
          await supabase.from("recovery_sequence").update({ steps_sent: step }).eq("email", seq.email).lt("steps_sent", step);
        } else {
          console.error("[recoverySequence] não reservou o passo:", claimError.message);
        }
        continue;
      }
      const release = () => supabase.from("recovery_sequence_sends").delete().eq("email", seq.email).eq("step", step);

      let reason: string | null;
      try {
        reason = await sequenceBlockReason(supabase, seq, ctx, d, contacted);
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
          .eq("email", seq.email);
        summary.stopped++;
        continue;
      }

      const campaign = `recuperacao_seq_${step}`;
      const link =
        (ctx.plan && d.checkoutUrl(ctx.plan, seq.email, ctx.name ?? undefined, campaign)) ||
        `${SITE_URL}/planos?utm_source=email&utm_campaign=${campaign}`;
      const firstName = ctx.name ? ctx.name.trim().split(/\s+/)[0] : null;
      const mail = buildSequenceEmail({ step, stage: ctx.stage, firstName, link, unsubscribeHref: unsubscribeUrl(seq.email) });
      const result = await d.sendEmail({
        to: seq.email,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        idempotencyKey: `recovery-seq-${seq.email}-${step}`,
        headers: unsubscribeHeaders(seq.email),
      });
      if (!result.id) {
        await release();
        console.error("[recoverySequence] envio falhou:", result.error);
        summary.failed++;
        continue;
      }
      sendsThisRun++;
      await supabase.from("recovery_sequence_sends").update({ resend_id: result.id }).eq("email", seq.email).eq("step", step);
      await supabase
        .from("recovery_sequence")
        .update({ steps_sent: step, last_sent_at: now.toISOString(), ...(step >= MAX_STEPS ? { status: "done" } : {}) })
        .eq("email", seq.email);
      summary.sent++;
    } catch (err) {
      console.error("[recoverySequence] erro numa pessoa (ignorado):", err instanceof Error ? err.message : err);
      summary.failed++;
    }
  }
  return summary;
}
