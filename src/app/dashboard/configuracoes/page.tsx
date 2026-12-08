import { redirect } from "next/navigation";
import { createClient } from "@/utils/supabase/server";
import SettingsManager from "@/components/dashboard/settings/SettingsManager";
import SignOutButton from "@/components/dashboard/SignOutButton";
import { PLANS, type PlanKey } from "@/lib/billing/plans";

type ProfileSettingsRow = {
  full_name: string | null;
};

type SubscriptionRow = {
  plan: PlanKey;
  current_period_end: string | null;
};

export default async function ConfiguracoesPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const [{ data: profile }, { data: subscription }] = await Promise.all([
    supabase.from("profiles").select("full_name").eq("id", user.id).maybeSingle(),
    supabase
      .from("subscriptions")
      .select("plan, current_period_end")
      .eq("user_id", user.id)
      .eq("status", "active")
      .order("current_period_end", { ascending: false })
      .limit(1)
      .maybeSingle()
      .returns<SubscriptionRow>(),
  ]);
  const settings = profile as ProfileSettingsRow | null;
  const activePlan = subscription ? (PLANS[subscription.plan] ?? null) : null;

  return (
    <div className="mx-auto flex max-w-[560px] flex-col">
      <h1 className="text-[26px] font-semibold text-white/92">Configurações</h1>

      <SettingsManager
        email={user.email ?? ""}
        initialFullName={settings?.full_name ?? ""}
        activePlanName={activePlan?.name ?? null}
        currentPeriodEnd={subscription?.current_period_end ?? null}
      />

      <section className="mt-8 rounded-2xl border border-white/10 bg-white/[0.03] p-5">
        <p className="text-sm text-zinc-400">
          Você está logado como <span className="break-all font-medium text-zinc-200">{user.email}</span>
        </p>
        <p className="mt-1 text-xs text-zinc-500">Entrou com o e-mail errado? Saia e entre de novo com outro.</p>
        <SignOutButton variant="block" className="mt-4 w-full sm:w-auto" />
      </section>
    </div>
  );
}
