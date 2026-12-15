import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { createClient } from "@/utils/supabase/server";
import { createServiceRoleClient } from "@/utils/supabase/service-role";
import { stripe } from "@/lib/billing/stripe";
import { PLANS, SELLABLE_PLAN_KEYS, type PlanKey } from "@/lib/billing/plans";

type Body = {
  item: PlanKey;
};

// Stripe (ou a leitura do corpo da requisição) pode lançar por vários
// motivos — chave inválida, price_id de outro modo, rede, JSON malformado
// no corpo. Sem isso, uma exceção não tratada aqui sobe crua pro Next.js/
// Vercel, que responde sem corpo JSON válido — e é isso que produz
// "Unexpected end of JSON input" no frontend ao tentar `response.json()`.
// Por isso a rota inteira roda dentro de try/catch: TODO caminho sempre
// devolve um JSON válido, sucesso ou erro.
// Status da Stripe que contam como "já tem assinatura Virazo" pra fins de
// bloquear uma segunda — inclui past_due (inadimplente ainda tem a
// subscription viva na Stripe, só não paga; deixar ele "assinar de novo"
// criaria uma segunda cobrança em vez de resolver a pendência).
const ACTIVE_STRIPE_STATUSES = new Set<Stripe.Subscription.Status>(["active", "trialing", "past_due"]);

// ---------------------------------------------------------------------
// Contexto do navegador pro Purchase da Meta (Conversions API).
//
// Precisa ser capturado AQUI, não no webhook: o webhook é uma requisição
// servidor-a-servidor vinda da Stripe, então o IP e o user agent de lá são
// os da INFRA DA STRIPE, não os do comprador — mandar aqueles pra Meta
// degrada o match em vez de melhorar. Os cookies _fbp/_fbc, por definição,
// só existem no navegador.
//
// Os valores viajam em `metadata` da Checkout Session e voltam intactos no
// evento checkout.session.completed. Nada aqui altera preço, plano ou o
// comportamento do checkout — é carga puramente informativa.
// ---------------------------------------------------------------------

// Limite de `metadata` da Stripe: 500 caracteres por valor. Só o user agent
// chega perto disso.
const STRIPE_METADATA_VALUE_MAX = 500;

function readCookie(cookieHeader: string, name: string): string | undefined {
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() !== name) continue;
    const value = part.slice(separator + 1).trim();
    return value || undefined;
  }
  return undefined;
}

function metaTrackingMetadata(request: Request, origin: string): Record<string, string> {
  const metadata: Record<string, string> = {};

  const put = (key: string, value: string | null | undefined) => {
    if (!value) return;
    metadata[key] = value.slice(0, STRIPE_METADATA_VALUE_MAX);
  };

  const cookieHeader = request.headers.get("cookie") ?? "";
  put("meta_fbp", readCookie(cookieHeader, "_fbp"));
  put("meta_fbc", readCookie(cookieHeader, "_fbc"));
  put("meta_user_agent", request.headers.get("user-agent"));
  // Na Vercel o IP real do visitante é o PRIMEIRO da cadeia de
  // x-forwarded-for; o resto são proxies.
  put(
    "meta_client_ip",
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
      request.headers.get("x-real-ip"),
  );
  // A página de onde o clique partiu (normalmente /dashboard) — é isso que
  // a Meta espera em event_source_url, não a URL da API.
  put("meta_event_source_url", request.headers.get("referer") ?? origin);

  return metadata;
}

// A Stripe responde `resource_missing` quando o id não existe na conta (ou
// no modo) da chave em uso. Só esse código significa "cliente órfão".
//
// Qualquer OUTRO erro — rede, rate limit, chave inválida — é relançado de
// propósito: tratar falha de infraestrutura como cliente inexistente faria
// o código criar um cliente novo na Stripe a cada clique durante uma
// instabilidade, enchendo a conta de duplicatas.
async function stripeCustomerExists(customerId: string): Promise<boolean> {
  try {
    const customer = await stripe.customers.retrieve(customerId);
    // Cliente apagado no painel volta como objeto com `deleted: true`, sem
    // lançar nada — pro checkout é tão inútil quanto um que não existe.
    return !(customer as Stripe.DeletedCustomer).deleted;
  } catch (err) {
    if (typeof err === "object" && err !== null && (err as { code?: string }).code === "resource_missing") {
      return false;
    }
    throw err;
  }
}

// `subscriptions` não tem policy de insert/update/delete pra authenticated
// (migration 0017: "toda escrita acontece via service_role"), então corrigir
// o id órfão exige o cliente de service role — o cliente da sessão do
// usuário seria silenciosamente barrado pela RLS.
//
// O escopo é o menor possível: UMA coluna, filtrada pelo user_id que veio
// do supabase.auth.getUser() desta requisição, nunca de algo enviado pelo
// navegador. Não lê nem escreve linha de mais ninguém.
//
// Falhar aqui não é fatal e não interrompe o checkout: o cliente novo já
// está criado e o webhook grava o id certo quando o pagamento fecha. O
// único efeito de uma falha é um checkout abandonado poder gerar outro
// cliente na tentativa seguinte.
async function persistStripeCustomerId(userId: string, customerId: string): Promise<void> {
  try {
    const admin = createServiceRoleClient();
    const { error } = await admin
      .from("subscriptions")
      .update({ stripe_customer_id: customerId })
      .eq("user_id", userId);

    if (error) {
      console.error(
        "[/api/checkout/create-subscription] falha ao salvar o stripe_customer_id novo:",
        error,
      );
    }
  } catch (err) {
    console.error("[/api/checkout/create-subscription] falha ao salvar o stripe_customer_id novo:", err);
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as Body;
    const plan = PLANS[body.item];

    if (!plan) {
      return NextResponse.json({ error: "Plano inválido." }, { status: 400 });
    }
    if (!(SELLABLE_PLAN_KEYS as readonly string[]).includes(body.item)) {
      return NextResponse.json({ error: "Este plano não está mais à venda. Escolha o Pro ou o Ultra." }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
    }

    // Trava no banco contra 2 requisições da MESMA conta rodando ao mesmo
    // tempo (duplo clique, 2 abas, retry de rede) — sem isso, ambas podem
    // passar pela checagem abaixo antes de qualquer uma delas ter
    // terminado de criar/trocar a assinatura na Stripe. Expira sozinha em
    // 30s se a função cair no meio (migration 0020).
    const { data: lockAcquired, error: lockError } = await supabase.rpc(
      "claim_subscription_change_lock",
      { p_user_id: user.id },
    );
    if (lockError) {
      console.error("[/api/checkout/create-subscription] falha ao adquirir trava:", lockError);
      return NextResponse.json({ error: "Não foi possível iniciar o checkout." }, { status: 500 });
    }
    if (!lockAcquired) {
      return NextResponse.json(
        { error: "Já existe uma troca de plano em andamento para esta conta. Aguarde alguns segundos e tente novamente." },
        { status: 409 },
      );
    }

    try {
      // Reaproveita o customer da Stripe se o usuário já assinou antes.
      const { data: existing } = await supabase
        .from("subscriptions")
        .select("stripe_customer_id")
        .eq("user_id", user.id)
        .not("stripe_customer_id", "is", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      let customerId = existing?.stripe_customer_id ?? undefined;

      // O id salvo pode não existir mais na conta Stripe em uso: cliente
      // criado no modo TESTE (uma chave live não enxerga objeto de teste,
      // e vice-versa), cliente apagado no painel, ou banco restaurado de
      // outro ambiente. Sem esta checagem o subscriptions.list logo abaixo
      // estoura e o erro cru da Stripe vazava pra tela do usuário como
      // "No such customer: cus_...", deixando a conta sem conseguir assinar.
      if (customerId && !(await stripeCustomerExists(customerId))) {
        console.warn(
          `[/api/checkout/create-subscription] stripe_customer_id órfão (${customerId}) para o usuário ${user.id} — criando um cliente novo.`,
        );
        customerId = undefined;
      }

      if (!customerId) {
        const customer = await stripe.customers.create({
          email: user.email ?? undefined,
          metadata: { supabase_user_id: user.id },
        });
        customerId = customer.id;

        // Grava o id novo por cima do órfão. Sem isto, abandonar o checkout
        // faria a próxima tentativa reencontrar o mesmo id quebrado e criar
        // mais um cliente a cada clique. Quando o pagamento é concluído o
        // webhook grava o id de novo — aqui é só pra não depender disso.
        // No-op para quem ainda não tem nenhuma linha em subscriptions.
        if (existing?.stripe_customer_id) {
          await persistStripeCustomerId(user.id, customerId);
        }
      }

      // Fonte de verdade pra "o usuário já tem assinatura ativa?" é a
      // própria Stripe agora, não o cache do Supabase — evita repetir o bug
      // real já visto em produção (2 linhas 'active' simultâneas no banco
      // por causa de 2 subscriptions criadas na Stripe).
      const subscriptions = await stripe.subscriptions.list({
        customer: customerId,
        status: "all",
        limit: 10,
      });
      const currentSubscription = subscriptions.data.find((s) => ACTIVE_STRIPE_STATUSES.has(s.status));

      const dedupeWindow = Math.floor(Date.now() / 5000);
      const origin = request.headers.get("origin") ?? new URL(request.url).origin;

      if (!currentSubscription) {
        // Sem assinatura Virazo ativa — fluxo normal, sem mudança: cria 1
        // assinatura nova. Cada assinatura é sempre 1 unidade — sem
        // multiplicador de quantidade.
        const session = await stripe.checkout.sessions.create(
          {
            mode: "subscription",
            customer: customerId,
            client_reference_id: user.id,
            line_items: [{ price: plan.stripePriceId, quantity: 1 }],
            // {CHECKOUT_SESSION_ID} é um marcador que a PRÓPRIA Stripe
            // troca pelo id da sessão no redirecionamento — não é template
            // do JavaScript, por isso fica em chaves literais. Sem ele a
            // página de retorno não teria como saber qual compra foi feita
            // e o Purchase do Pixel não teria valor nem chave de dedup.
            // Só muda a URL de volta: não afeta preço, plano nem cobrança.
            success_url: `${origin}/dashboard?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: `${origin}/dashboard?checkout=canceled`,
            // Só analytics — lido de volta pelo webhook pra montar o
            // Purchase da Meta Conversions API. Não afeta cobrança.
            metadata: metaTrackingMetadata(request, origin),
          },
          { idempotencyKey: `checkout-new-${user.id}-${plan.key}-${dedupeWindow}` },
        );

        return NextResponse.json({ url: session.url });
      }

      const currentItem = currentSubscription.items.data[0];
      const currentPriceId = currentItem?.price.id;

      if (currentPriceId === plan.stripePriceId) {
        // Já está exatamente nesse plano — não cobra, não mexe em nada.
        return NextResponse.json({
          alreadyActive: true,
          message: `Você já está no plano ${plan.name}.`,
        });
      }

      // Já tem assinatura Virazo ativa com OUTRO plano: troca o price da
      // MESMA subscription em vez de criar uma segunda. O webhook
      // (customer.subscription.updated, já existente) é quem atualiza o
      // Supabase a partir do estado confirmado pela Stripe.
      await stripe.subscriptions.update(
        currentSubscription.id,
        {
          items: [{ id: currentItem.id, price: plan.stripePriceId }],
          proration_behavior: "create_prorations",
        },
        {
          idempotencyKey: `checkout-switch-${user.id}-${currentSubscription.id}-${plan.key}-${dedupeWindow}`,
        },
      );

      return NextResponse.json({ switched: true });
    } finally {
      const { error: releaseError } = await supabase.rpc("release_subscription_change_lock", {
        p_user_id: user.id,
      });
      if (releaseError) {
        console.error("[/api/checkout/create-subscription] falha ao liberar trava:", releaseError);
      }
    }
  } catch (err) {
    console.error("[/api/checkout/create-subscription] falhou:", err);
    const message = err instanceof Error ? err.message : "Não foi possível iniciar o checkout.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
