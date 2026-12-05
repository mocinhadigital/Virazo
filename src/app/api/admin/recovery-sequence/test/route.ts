import { NextResponse } from "next/server";
import { getAdminUserId } from "@/lib/admin/requireAdmin";
import { config, sendViaResend } from "@/lib/billing/pixRecovery";
import { buildSequenceEmail, type Stage } from "@/lib/billing/recoverySequence";
import { buildOneoffEmail } from "@/lib/billing/recoveryOneoff";
import { SITE_URL, unsubscribeHeaders, unsubscribeUrl } from "@/lib/billing/recoveryUnsub";

// Envia os e-mails de TESTE da sequência (um de cada passo) para o e-mail do dono. Só para quem
// está em admin_users, e só para o endereço de respostas configurado (RECOVERY_EMAIL_REPLY_TO) —
// nunca para um endereço escolhido na chamada. Não mexe em nenhuma sequência real.
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  if (!(await getAdminUserId())) return NextResponse.json({ error: "Não encontrada." }, { status: 404 });
  // ?apenas=unico manda só o e-mail do envio único (os outros 6 não).
  const onlyOneoff = new URL(request.url).searchParams.get("apenas") === "unico";

  const cfg = config();
  if (!cfg) return NextResponse.json({ error: "E-mail de recuperação não está configurado (RECOVERY_EMAIL_ENABLED, RESEND_API_KEY, RECOVERY_EMAIL_FROM)." }, { status: 503 });
  const to = cfg.replyTo;
  if (!to) return NextResponse.json({ error: "RECOVERY_EMAIL_REPLY_TO não configurado: não sei para onde mandar o teste." }, { status: 503 });

  // Passo 1 nas duas versões (quem só se cadastrou / quem foi ao checkout); os outros usam o checkout.
  const plan: { step: number; stage: Stage; label: string }[] = [
    { step: 1, stage: "signup", label: "1a (só cadastrou)" },
    { step: 1, stage: "checkout", label: "1b (checkout)" },
    { step: 2, stage: "checkout", label: "2" },
    { step: 3, stage: "checkout", label: "3" },
    { step: 4, stage: "checkout", label: "4" },
    { step: 5, stage: "checkout", label: "5" },
  ];
  const results: { label: string; ok: boolean; error?: string }[] = [];
  for (const p of onlyOneoff ? [] : plan) {
    const mail = buildSequenceEmail({
      step: p.step,
      stage: p.stage,
      firstName: "Maria",
      link: p.stage === "signup" ? `${SITE_URL}/planos` : "https://pay.cakto.com.br/exemplo-de-link-do-checkout",
      unsubscribeHref: unsubscribeUrl(to),
    });
    const r = await sendViaResend(cfg, {
      to,
      subject: `[TESTE ${p.label}] ${mail.subject}`,
      text: mail.text,
      html: mail.html,
      idempotencyKey: `recovery-seq-test-${Date.now()}-${p.label}`,
      headers: unsubscribeHeaders(to),
    });
    results.push({ label: p.label, ok: !!r.id, error: r.error });
  }
  // Envio único (carrinhos abandonados antigos).
  const one = buildOneoffEmail({
    firstName: "Maria",
    link: "https://pay.cakto.com.br/exemplo-de-link-do-checkout",
    linkLabel: "Continuar minha assinatura",
    unsubscribeHref: unsubscribeUrl(to),
  });
  const r1 = await sendViaResend(cfg, {
    to,
    subject: `[TESTE envio único] ${one.subject}`,
    text: one.text,
    html: one.html,
    idempotencyKey: `recovery-oneoff-test-${Date.now()}`,
    headers: unsubscribeHeaders(to),
  });
  results.push({ label: "envio único", ok: !!r1.id, error: r1.error });
  return NextResponse.json({ enviadosPara: to, results });
}
