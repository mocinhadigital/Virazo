import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/utils/supabase/service-role";
import { decodeUnsubscribeEmail, unsubscribeEmail, verifyUnsubscribeToken } from "@/lib/billing/recoveryUnsub";

// "Não quero mais receber" dos e-mails de recuperação.
//  - Abrir o link (GET) só MOSTRA uma página com o botão de confirmar: scanners de link do Gmail e de
//    antivírus abrem links de e-mail sozinhos e não podem tirar ninguém da lista sem querer.
//  - Quem sai da lista é o POST: o botão da página e o "cancelar inscrição" do Gmail (um clique, RFC 8058).
// Pública: a assinatura do link garante que ele é de quem recebeu o e-mail.
export const runtime = "nodejs";

function page(title: string, message: string, status = 200, form?: string) {
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b0b12;color:#fff;font-family:system-ui,sans-serif;padding:16px}main{max-width:420px;text-align:center}h1{font-size:22px;margin:0 0 12px}p{color:#c9c9d6;line-height:1.5;margin:0 0 20px}button{background:#7c3aed;color:#fff;border:0;border-radius:10px;padding:14px 22px;font-size:16px;font-weight:600;cursor:pointer;width:100%}</style></head><body><main><h1>${title}</h1><p>${message}</p>${form ?? ""}</main></body></html>`;
  return new NextResponse(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

function readLink(request: Request): { email: string } | null {
  const url = new URL(request.url);
  const email = decodeUnsubscribeEmail(url.searchParams.get("e"));
  const token = url.searchParams.get("t") ?? "";
  return email && verifyUnsubscribeToken(email, token) ? { email } : null;
}

const INVALID = () =>
  page("Link inválido", "Este link não é válido ou expirou. Se quiser sair da lista, responda o e-mail que você recebeu.", 400);

// Só mostra a confirmação. Não muda nada.
export async function GET(request: Request) {
  if (!readLink(request)) return INVALID();
  const form = `<form method="post" action="${new URL(request.url).search.replace(/&/g, "&amp;")}"><button type="submit">Sim, quero sair da lista</button></form>`;
  return page("Sair da lista?", "Confirme abaixo para não receber mais e-mails de lembrete do Virazo.", 200, form);
}

// Tira a pessoa da lista (botão da página e cancelar inscrição do Gmail).
export async function POST(request: Request) {
  const link = readLink(request);
  if (!link) return INVALID();
  try {
    await unsubscribeEmail(createServiceRoleClient(), link.email);
  } catch (err) {
    console.error("[email/sair] falhou:", err instanceof Error ? err.message : err);
    return page("Não deu certo", "Tivemos um problema. Tente de novo em alguns minutos ou responda o e-mail que você recebeu.", 500);
  }
  return page("Pronto, você saiu da lista", "Você não vai mais receber esses e-mails do Virazo.");
}
