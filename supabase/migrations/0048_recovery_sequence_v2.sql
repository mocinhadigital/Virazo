-- Sequência de recuperação v2: 8 e-mails em 3 trilhas (cadastro 1-4, Pix 5-6, checkout 7-8).
-- Rode este arquivo inteiro no SQL Editor do Supabase ANTES de ligar RECOVERY_SEQUENCE_ENABLED.
-- Seguro para rodar mais de uma vez. Não mexe nas tabelas antigas de envio (recovery_sequence_sends),
-- que ficam só como histórico da versão de 5 passos.

-- Um registro por e-mail (1 a 8) de cada pessoa: o mesmo e-mail nunca sai duas vezes.
--   sending = reservado por uma rodada · sent = enviado · skipped = passou da hora e foi pulado
create table if not exists public.recovery_mail_sends (
  id bigint generated always as identity primary key,
  email text not null,
  mail smallint not null check (mail between 1 and 8),
  status text not null default 'sending' check (status in ('sending', 'sent', 'skipped')),
  resend_id text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (email, mail)
);

create index if not exists recovery_mail_sends_created_idx
  on public.recovery_mail_sends (created_at);

alter table public.recovery_mail_sends enable row level security;
revoke all on public.recovery_mail_sends from anon, authenticated;

-- steps_sent passa a contar e-mails resolvidos (enviados ou pulados), de 0 a 8.
alter table public.recovery_sequence drop constraint if exists recovery_sequence_steps_sent_check;
alter table public.recovery_sequence
  add constraint recovery_sequence_steps_sent_check check (steps_sent between 0 and 8);
