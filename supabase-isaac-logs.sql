-- Tabela dos logs do Isaac (opcional). Cole no SQL Editor do Supabase e clique em Run.
create table if not exists public.isaac_logs (
  id text primary key,
  created_at timestamptz not null default now(),
  entry jsonb not null
);
create index if not exists isaac_logs_created_at_idx on public.isaac_logs (created_at desc);
-- Só o servidor (chave service_role) acessa; ninguém de fora lê os logs.
alter table public.isaac_logs enable row level security;
