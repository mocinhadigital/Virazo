-- Envio único de recuperação para carrinhos abandonados antigos (Resend).
-- Uma linha por pessoa: garante 1 e-mail só por pessoa e guarda o resultado.
-- Só o servidor (service_role) lê e escreve; nenhum cliente acessa esta tabela.
-- Só cria coisas novas; seguro para rodar mais de uma vez.
--
-- Rode este arquivo inteiro no SQL Editor do Supabase.

create table if not exists public.recovery_oneoff_sends (
  email text primary key,
  status text not null default 'pending'
    check (status in ('pending', 'sending', 'sent', 'skipped')),
  reason text,
  first_name text,
  plan text check (plan in ('diario', 'pro', 'ultra')),
  last_abandoned_at timestamptz,
  resend_id text,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists recovery_oneoff_sends_status_idx
  on public.recovery_oneoff_sends (status, created_at);

alter table public.recovery_oneoff_sends enable row level security;
revoke all on public.recovery_oneoff_sends from anon, authenticated;
