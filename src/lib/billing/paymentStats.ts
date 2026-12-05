import "server-only";
import { createServiceRoleClient } from "@/utils/supabase/service-role";
import { isTestEmail } from "@/lib/billing/recoverySequence";

// Bloco "Pagamentos" do painel de Funil: totais lidos do registro de avisos da Cakto
// (cakto_events), SÓ LEITURA. Só deve ser chamada depois de confirmar que quem pede é
// administrador.
//
// Regras (aprovadas):
//  - Pix gerados: pedidos distintos com aviso "pix_gerado".
//  - Pix pagos: pedidos distintos pagos por Pix (inclui o Pix automático).
//  - Cartões pagos / recusados: pedidos distintos pagos / recusados no cartão.
//  - Cartões gerados = pagos + recusados (a Cakto não avisa "cartão gerado": conta a tentativa).
//  - Carrinhos abandonados: pessoas distintas (e-mail) com aviso "checkout_abandonment" no
//    período que NUNCA tiveram pagamento aprovado (em qualquer época).
//  - Renovações automáticas ficam fora (não são decisão do cliente).
//  - Contas de teste e de administrador ficam fora, como no resto do painel.
// Pedido pago = purchase_approved / subscription_created / api_order_paid, contado uma vez por
// id do pedido (os dois primeiros chegam juntos na compra inicial).

export type PaymentStats = {
  pixGenerated: number;
  pixPaid: number;
  cardGenerated: number;
  cardPaid: number;
  cardRefused: number;
  abandoned: number;
};

type Row = {
  event: string;
  email: string | null;
  order_id: string | null;
  received_at: string;
  pm: string | null;
  oid: string | null;
  ce: string | null;
  ce2: string | null;
};

const PAID_EVENTS = ["purchase_approved", "subscription_created", "api_order_paid"];
const EVENTS = [...PAID_EVENTS, "pix_gerado", "purchase_refused", "checkout_abandonment"];
const PAGE = 1000;

const clean = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();
const emailOf = (r: Row) => clean(r.ce) || clean(r.ce2) || clean(r.email);
const orderOf = (r: Row) => r.oid || r.order_id || null;

export async function getPaymentStats(since: Date): Promise<PaymentStats> {
  const supabase = createServiceRoleClient();

  // Todos os avisos relevantes (de qualquer época: "nunca pagou" precisa do histórico inteiro).
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("cakto_events")
      .select(
        "event,email,order_id,received_at,pm:payload->data->>paymentMethod,oid:payload->data->>id,ce:payload->data->customer->>email,ce2:payload->data->>customerEmail",
      )
      .in("event", EVENTS)
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1)
      .returns<Row[]>();
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }

  // Contas de administrador e de teste (fora das estatísticas) saem de todos os números.
  const excludedEmails = new Set<string>();
  const [{ data: admins }, { data: excluded }] = await Promise.all([
    supabase.from("admin_users").select("user_id").returns<{ user_id: string }[]>(),
    supabase.from("analytics_excluded_users").select("user_id").returns<{ user_id: string }[]>(),
  ]);
  const ids = [...new Set([...(admins ?? []), ...(excluded ?? [])].map((x) => x.user_id))];
  if (ids.length > 0) {
    const { data: profiles } = await supabase.from("profiles").select("email").in("id", ids).returns<{ email: string | null }[]>();
    for (const p of profiles ?? []) if (p.email) excludedEmails.add(clean(p.email));
  }
  const skip = (email: string) => !email || isTestEmail(email) || excludedEmails.has(email);

  const valid = rows.filter((r) => !skip(emailOf(r)));
  const inPeriod = valid.filter((r) => new Date(r.received_at) >= since);

  // Quem já pagou alguma vez (para "carrinho abandonado").
  const everPaid = new Set(valid.filter((r) => PAID_EVENTS.includes(r.event)).map(emailOf));

  const orders = (pick: (r: Row) => boolean) =>
    new Set(inPeriod.filter(pick).map((r) => orderOf(r)).filter((x): x is string => !!x)).size;
  const isPaid = (r: Row) => PAID_EVENTS.includes(r.event);
  const method = (r: Row) => clean(r.pm);

  const cardPaid = orders((r) => isPaid(r) && method(r) === "credit_card");
  const cardRefused = orders((r) => r.event === "purchase_refused" && method(r) === "credit_card");

  return {
    pixGenerated: orders((r) => r.event === "pix_gerado"),
    pixPaid: orders((r) => isPaid(r) && method(r).startsWith("pix")),
    cardGenerated: cardPaid + cardRefused,
    cardPaid,
    cardRefused,
    abandoned: new Set(
      inPeriod.filter((r) => r.event === "checkout_abandonment").map(emailOf).filter((e) => e && !everPaid.has(e)),
    ).size,
  };
}
