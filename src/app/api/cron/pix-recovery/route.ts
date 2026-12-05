import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/utils/supabase/service-role";
import { sendDueRecoveryEmails } from "@/lib/billing/pixRecovery";
import { runRecoverySequence } from "@/lib/billing/recoverySequence";
import { runRecoveryOneoff } from "@/lib/billing/recoveryOneoff";

// Envia os e-mails de recuperação de Pix que já passaram do horário (15 min),
// conferindo de novo, na hora, se o pedido/e-mail já pagou. Chamada a cada
// minuto pelo agendador do Supabase (pg_cron + pg_net) — o cron da Vercel no
// plano Hobby só roda 1x por dia. Protegida por `Authorization: Bearer
// <CRON_SECRET>`; sem a variável a rota fica desligada.
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    return NextResponse.json({ error: "CRON_SECRET não configurado — rotina desativada." }, { status: 503 });
  }

  const auth = request.headers.get("authorization") ?? "";
  const received = auth.startsWith("Bearer ") ? auth.slice("Bearer ".length) : "";
  if (!secretsMatch(received, expected)) {
    return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  }

  try {
    const supabase = createServiceRoleClient();
    const summary = await sendDueRecoveryEmails(supabase);
    if (summary.due > 0) console.log("[cron/pix-recovery] resumo:", JSON.stringify(summary));
    // Sequência de recuperação (só com RECOVERY_SEQUENCE_ENABLED=true). Nunca derruba o e-mail do Pix.
    const sequence = await runRecoverySequence(supabase).catch((err) => {
      console.error("[cron/pix-recovery] sequência falhou:", err);
      return null;
    });
    if (sequence && (sequence.sent > 0 || sequence.enrolled > 0 || sequence.stopped > 0)) {
      console.log("[cron/pix-recovery] sequência:", JSON.stringify(sequence));
    }
    // Envio único para carrinhos abandonados antigos (só com RECOVERY_ONEOFF_ENABLED=true).
    const oneoff = await runRecoveryOneoff(supabase).catch((err) => {
      console.error("[cron/pix-recovery] envio único falhou:", err);
      return null;
    });
    if (oneoff && (oneoff.sent > 0 || oneoff.listed > 0 || oneoff.skipped > 0)) {
      console.log("[cron/pix-recovery] envio único:", JSON.stringify(oneoff));
    }
    return NextResponse.json({ ...summary, sequence, oneoff });
  } catch (err) {
    console.error("[cron/pix-recovery] falhou:", err);
    return NextResponse.json({ error: "Falha no envio dos e-mails de recuperação." }, { status: 500 });
  }
}

function secretsMatch(received: string, expected: string): boolean {
  if (!received) return false;
  const a = createHash("sha256").update(received).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}
