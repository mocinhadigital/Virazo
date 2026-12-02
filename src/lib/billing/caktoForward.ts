import "server-only";
import type { Supabase } from "@/lib/billing/caktoEvents";

// Cliente que comprou com um e-mail (conta A) mas usa o app com outra conta (B).
// A configuração fica em app_metadata.cakto_forward da conta A (a da compra):
//   { user_id: <conta B>, subscription_key: <linha de assinatura da conta B>, extra_days?: n,
//     extra_used_at?: <data> }
// Nenhuma conta é trocada: a conta A segue sendo atualizada como sempre, e as renovações /
// cancelamentos / reembolsos dela também são aplicados na linha de assinatura da conta B.
// Nunca lança: o fluxo normal da Cakto não pode falhar por causa do espelho.

type Forward = { user_id: string; subscription_key: string; extra_days?: number; extra_used_at?: string | null };

const DAY_MS = 24 * 60 * 60 * 1000;

async function readForward(supabase: Supabase, purchaseUserId: string): Promise<Forward | null> {
  const { data, error } = await supabase.auth.admin.getUserById(purchaseUserId);
  if (error || !data?.user) return null;
  const fwd = (data.user.app_metadata as Record<string, unknown> | undefined)?.cakto_forward as Forward | undefined;
  if (!fwd || typeof fwd.user_id !== "string" || typeof fwd.subscription_key !== "string") return null;
  if (fwd.user_id === purchaseUserId) return null;
  return fwd;
}

async function readTargetRow(supabase: Supabase, fwd: Forward) {
  const { data } = await supabase
    .from("subscriptions")
    .select("current_period_end, status")
    .eq("user_id", fwd.user_id)
    .eq("stripe_subscription_id", fwd.subscription_key)
    .maybeSingle<{ current_period_end: string | null; status: string }>();
  return data ?? null;
}

// Novo vencimento da conta B: o da Cakto, mais os dias extras (uma única vez, na primeira
// renovação que de fato passa do vencimento atual). Nunca diminui o vencimento da conta B.
export function forwardedPeriodEnd(
  periodEndMs: number,
  currentEndMs: number | undefined,
  extraDays: number,
  extraUsed: boolean,
): { endMs: number; usedExtra: boolean } | null {
  if (currentEndMs !== undefined && periodEndMs <= currentEndMs) return null;
  if (!extraUsed && extraDays > 0) return { endMs: periodEndMs + extraDays * DAY_MS, usedExtra: true };
  return { endMs: periodEndMs, usedExtra: false };
}

export async function mirrorActivation(
  supabase: Supabase,
  purchaseUserId: string,
  plan: string,
  periodEndIso: string,
): Promise<void> {
  try {
    const fwd = await readForward(supabase, purchaseUserId);
    if (!fwd) return;
    const row = await readTargetRow(supabase, fwd);
    if (!row) return; // sem linha de destino: nada a renovar
    const periodEndMs = Date.parse(periodEndIso);
    if (!Number.isFinite(periodEndMs)) return;
    const currentEndMs = row.current_period_end ? Date.parse(row.current_period_end) : undefined;
    const next = forwardedPeriodEnd(periodEndMs, currentEndMs, fwd.extra_days ?? 0, !!fwd.extra_used_at);
    if (!next) return;

    const { error } = await supabase.rpc("apply_subscription_plan", {
      p_user_id: fwd.user_id,
      p_plan: plan,
      p_stripe_customer_id: null,
      p_stripe_subscription_id: fwd.subscription_key,
      p_status: "active",
      p_current_period_end: new Date(next.endMs).toISOString(),
    });
    if (error) throw new Error(error.message);

    if (next.usedExtra) {
      await supabase.auth.admin.updateUserById(purchaseUserId, {
        app_metadata: { cakto_forward: { ...fwd, extra_used_at: new Date().toISOString() } },
      });
    }
  } catch (err) {
    console.error("[billing/caktoForward] falha ao renovar a conta de destino:", err instanceof Error ? err.message : err);
  }
}

export async function mirrorDeactivation(supabase: Supabase, purchaseUserId: string): Promise<void> {
  try {
    const fwd = await readForward(supabase, purchaseUserId);
    if (!fwd) return;
    const row = await readTargetRow(supabase, fwd);
    if (!row) return;
    const { error } = await supabase.rpc("deactivate_cakto_subscription", {
      p_user_id: fwd.user_id,
      p_subscription_key: fwd.subscription_key,
    });
    if (error) throw new Error(error.message);
  } catch (err) {
    console.error("[billing/caktoForward] falha ao cancelar na conta de destino:", err instanceof Error ? err.message : err);
  }
}
