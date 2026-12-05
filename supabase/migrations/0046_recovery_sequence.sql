-- Sequência automática de e-mails de recuperação de vendas (Resend).
-- Só o servidor (service_role) lê e escreve; nenhum cliente acessa estas tabelas.
-- Seguro para rodar mais de uma vez (create ... if not exists).
--
-- Rode este arquivo inteiro no SQL Editor do Supabase.

-- Uma linha por pessoa (e-mail em minúsculas): onde ela está na sequência.
create table if not exists public.recovery_sequence (
  email text primary key,
  user_id uuid references auth.users (id) on delete set null,
  -- Primeiro gatilho (cadastro, checkout ou Pix): os prazos contam daqui.
  started_at timestamptz not null,
  first_stage text not null check (first_stage in ('signup', 'checkout', 'pix')),
  -- Quantos passos já foram resolvidos (enviados ou pulados): 0 a 5.
  steps_sent smallint not null default 0 check (steps_sent between 0 and 5),
  last_sent_at timestamptz,
  status text not null default 'active'
    check (status in ('active', 'done', 'stopped', 'unsubscribed')),
  stop_reason text,
  created_at timestamptz not null default now()
);

create index if not exists recovery_sequence_active_idx
  on public.recovery_sequence (status, started_at);

-- Um registro por e-mail enviado: o mesmo passo nunca sai duas vezes para a mesma pessoa.
create table if not exists public.recovery_sequence_sends (
  id bigint generated always as identity primary key,
  email text not null,
  step smallint not null check (step between 1 and 5),
  stage text,
  resend_id text,
  sent_at timestamptz not null default now(),
  unique (email, step)
);

-- Quem pediu para não receber mais (vale para a sequência e para o e-mail do Pix).
create table if not exists public.recovery_unsubscribes (
  email text primary key,
  created_at timestamptz not null default now()
);

alter table public.recovery_sequence enable row level security;
alter table public.recovery_sequence_sends enable row level security;
alter table public.recovery_unsubscribes enable row level security;
revoke all on public.recovery_sequence from anon, authenticated;
revoke all on public.recovery_sequence_sends from anon, authenticated;
revoke all on public.recovery_unsubscribes from anon, authenticated;
