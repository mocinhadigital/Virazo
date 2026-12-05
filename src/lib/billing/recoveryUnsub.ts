import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { createServiceRoleClient } from "@/utils/supabase/service-role";

// Link "não quero mais receber" dos e-mails de recuperação. O link leva o e-mail e uma assinatura
// (HMAC) feita com um segredo derivado da chave de serviço — só o servidor a conhece, então
// ninguém consegue tirar outra pessoa da lista inventando um link. Não precisa de login.

type Supabase = ReturnType<typeof createServiceRoleClient>;

export const SITE_URL = "https://virazo.app";

function secret(): string {
  return createHash("sha256")
    .update(`recovery-unsubscribe:${process.env.SUPABASE_SERVICE_ROLE_KEY ?? ""}`)
    .digest("hex");
}

export function unsubscribeToken(email: string): string {
  return createHmac("sha256", secret()).update(email.trim().toLowerCase()).digest("hex").slice(0, 32);
}

export function verifyUnsubscribeToken(email: string, token: string): boolean {
  if (!email || !token) return false;
  const expected = Buffer.from(unsubscribeToken(email));
  const received = Buffer.from(token);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

export function unsubscribeUrl(email: string): string {
  const e = Buffer.from(email.trim().toLowerCase()).toString("base64url");
  return `${SITE_URL}/api/email/sair?e=${e}&t=${unsubscribeToken(email)}`;
}

export function decodeUnsubscribeEmail(encoded: string | null): string | null {
  if (!encoded) return null;
  try {
    const email = Buffer.from(encoded, "base64url").toString("utf8").trim().toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
  } catch {
    return null;
  }
}

export async function isUnsubscribed(supabase: Supabase, email: string): Promise<boolean> {
  const { data } = await supabase
    .from("recovery_unsubscribes")
    .select("email")
    .eq("email", email.trim().toLowerCase())
    .maybeSingle();
  return !!data;
}

// Tira a pessoa da lista agora (e encerra a sequência dela, se houver).
export async function unsubscribeEmail(supabase: Supabase, email: string): Promise<void> {
  const e = email.trim().toLowerCase();
  const { error } = await supabase
    .from("recovery_unsubscribes")
    .upsert({ email: e }, { onConflict: "email", ignoreDuplicates: true });
  if (error) throw new Error(`falha ao registrar a saída da lista: ${error.message}`);
  await supabase
    .from("recovery_sequence")
    .update({ status: "unsubscribed", stop_reason: "pediu para sair da lista" })
    .eq("email", e)
    .eq("status", "active");
}

// Rodapé e cabeçalhos de todo e-mail de recuperação.
export function unsubscribeFooter(email: string): string {
  return `Não quer mais receber? Sair da lista: ${unsubscribeUrl(email)}`;
}

export function unsubscribeHeaders(email: string): Record<string, string> {
  return {
    "List-Unsubscribe": `<${unsubscribeUrl(email)}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}
