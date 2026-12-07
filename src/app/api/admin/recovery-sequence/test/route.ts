import { NextResponse } from "next/server";
import { getAdminUserId } from "@/lib/admin/requireAdmin";
import { config, sendViaResend } from "@/lib/billing/pixRecovery";
import { buildSequenceEmail } from "@/lib/billing/recoveryMails";
import { buildOneoffEmail } from "@/lib/billing/recoveryOneoff";
import { SITE_URL, unsubscribeHeaders, unsubscribeUrl } from "@/lib/billing/recoveryUnsub";

// Envia os e-mails de TESTE da sequência (os 8) para o e-mail do dono. Só para quem
// está em admin_users, e só para o endereço de respostas configurado (RECOVERY_EMAIL_REPLY_TO) —
// nunca para um endereço escolhido na chamada. Não mexe em nenhuma sequência real.
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  if (!(await getAdminUserId())) return NextResponse.json({ error: "Não encontrada." }, { status: 404 });
  // Padrão: só os 8 e-mails da sequência. ?apenas=unico manda só o do envio único; ?com=unico manda os 8 e o único.
  const params = new URL(request.url).searchParams;
  const onlyOneoff = params.get("apenas") === "unico";
  const withOneoff = onlyOneoff || params.get("com") === "unico";

  const cfg = config();
  if (!cfg) return NextResponse.json({ error: "E-mail de recuperação não está configurado (RECOVERY_EMAIL_ENABLED, RESEND_API_KEY, RECOVERY_EMAIL_FROM)." }, { status: 503 });
  const to = cfg.replyTo;
  if (!to) return NextResponse.json({ error: "RECOVERY_EMAIL_REPLY_TO não configurado: não sei para onde mandar o teste." }, { status: 503 });

  // Os 8 e-mails aprovados (1-4 cadastro, 5-6 Pix, 7-8 checkout).
  const plan = [1, 2, 3, 4, 5, 6, 7, 8].map((mail) => ({ mail, label: String(mail) }));
  const results: { label: string; ok: boolean; error?: string }[] = [];
  for (const p of onlyOneoff ? [] : plan) {
    const mail = buildSequenceEmail({
      mail: p.mail,
      firstName: "Maria",
      // Só teste: aponta para a página de planos (que existe), nunca para um endereço de exemplo.
      link: `${SITE_URL}/planos`,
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
  if (!withOneoff) return NextResponse.json({ enviadosPara: to, results });
  // Envio único (carrinhos abandonados antigos).
  const one = buildOneoffEmail({
    firstName: "Maria",
    link: `${SITE_URL}/planos`,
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
