-- Dados por usuário (anotações, lembretes, lista de compras, correções).
-- Rode no SQL Editor do Supabase. O servidor usa a chave service_role, que ignora o RLS;
-- o RLS ligado impede que a chave pública (anon) leia essa tabela.
create table if not exists public.isaac_primoris_state (
 id text primary key,
 data jsonb not null default '{}'::jsonb,
 updated_at timestamptz not null default now()
);
alter table public.isaac_primoris_state enable row level security;
