import { NextResponse } from "next/server";
import { getAdminUserId } from "@/lib/admin/requireAdmin";
import { config, sendViaResend } from "@/lib/billing/pixRecovery";
import { buildSequenceEmail } from "@/lib/billing/recoveryMails";
import { buildOneoffEmail } from "@/lib/billing/recoveryOneoff";
import { SITE_URL, unsubscribeHeaders, unsubscribeUrl } from "@/lib/billing/recoveryUnsub";

// Envia os e-mails de TESTE da sequência (os 8) para o e-mail do dono, só quando o botão da página é clicado (POST). Só para quem
// está em admin_users, e só para o endereço de respostas configurado (RECOVERY_EMAIL_REPLY_TO) —
// nunca para um endereço escolhido na chamada. Não mexe em nenhuma sequência real.
export const runtime = "nodejs";
export const maxDuration = 60;

// GET só mostra uma página com o botão e NÃO envia nada (abrir, atualizar ou o navegador completar o
// endereço não dispara e-mail). O envio só acontece no POST, vindo do botão desta mesma página.
export async function GET(request: Request) {
  if (!(await getAdminUserId())) return NextResponse.json({ error: "Não encontrada." }, { status: 404 });
  const search = JSON.stringify(new URL(request.url).search);
  const html = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Teste dos e-mails de recuperação</title>
<body style="font-family:Arial,sans-serif;max-width:560px;margin:40px auto;padding:0 16px;color:#222">
<h1 style="font-size:20px">Teste dos e-mails de recuperação</h1>
<p>Ao clicar, os 8 e-mails da sequência são enviados <b>uma vez</b> para o seu e-mail de testes, com [TESTE n] no assunto.</p>
<button id="b" style="font-size:16px;padding:10px 18px;cursor:pointer">Enviar os testes</button>
<pre id="r" style="white-space:pre-wrap;margin-top:20px"></pre>
<script>
const b=document.getElementById("b"),r=document.getElementById("r");
b.onclick=async()=>{b.disabled=true;r.textContent="Enviando...";
try{const x=await fetch(location.pathname+${search.replace(/</g, "\\u003c")},{method:"POST",credentials:"same-origin"});
r.textContent=JSON.stringify(await x.json(),null,2);}catch(e){r.textContent="Falhou: "+e;}};
</script></body></html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

export async function POST(request: Request) {
  // Só aceita o clique vindo desta mesma página (nada de outro site disparando o envio).
  const origin = request.headers.get("origin");
  if (!origin || new URL(origin).host !== new URL(request.url).host) {
    return NextResponse.json({ error: "Origem não permitida." }, { status: 403 });
  }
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
