create extension if not exists pgcrypto;
create table if not exists public.isaac_conversations (
 id uuid primary key default gen_random_uuid(),
 session_id text not null,
 role text not null,
 source text not null default 'isaac',
 content text not null,
 metadata jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default now()
);
create index if not exists isaac_conversations_session_idx on public.isaac_conversations(session_id,created_at desc);
create table if not exists public.isaac_learning (
 id uuid primary key default gen_random_uuid(),
 session_id text not null,
 learning_type text not null,
 content text not null,
 source text not null default 'grok',
 confidence numeric not null default 0,
 metadata jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default now()
);
create index if not exists isaac_learning_created_idx on public.isaac_learning(created_at desc);
alter table public.isaac_conversations enable row level security;
alter table public.isaac_learning enable row level security;
