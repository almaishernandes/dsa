-- Rode no SQL Editor do projeto Supabase geuxryaynpczkfqyfxkb
-- (o mesmo usado pelo hub e pelo ZelusDomus).
-- Cria as tabelas do DSA — Desafio dos Servidores do Altar, migrando o
-- banco de arquivos (NeDB) que rodava no Render para o Supabase.
--
-- Mantém o mesmo "id" (_id) que já existia no NeDB, pra preservar as
-- referências entre tabelas (dsa_progress -> dsa_users/dsa_trilhas/dsa_temas).
--
-- Só a service_role key (usada pelo backend na Vercel) acessa essas
-- tabelas — não há policy de leitura/escrita pública (RLS fica ligado
-- e sem nenhuma policy, o que já bloqueia o acesso via anon key).

create table if not exists public.dsa_users (
  id text primary key,
  name text not null,
  email text not null unique,
  password_hash text not null,
  role text not null,
  role_custom text,
  city text,
  parish text,
  movement text,
  reset_token text,
  reset_expires bigint,
  created_at bigint not null
);
create index if not exists dsa_users_reset_token_idx on public.dsa_users (reset_token);

create table if not exists public.dsa_temas (
  id text primary key,
  code integer,
  name text not null,
  icon text,
  "desc" text,
  created_at bigint not null
);

create table if not exists public.dsa_trilhas (
  id text primary key,
  code integer,
  name text not null,
  icon text,
  "desc" text,
  tema_ids text[] not null default '{}',
  created_at bigint not null
);

create table if not exists public.dsa_questions (
  id text primary key,
  trail_id text not null,
  level integer,
  stage integer,
  theme text,
  question text not null,
  options text[] not null,
  answer integer not null,
  explanation text,
  image text,
  created_at bigint not null,
  updated_at bigint
);
create index if not exists dsa_questions_trail_id_idx on public.dsa_questions (trail_id);

create table if not exists public.dsa_progress (
  id text primary key,
  user_id text not null,
  trilha_id text,
  tema_id text,
  tema_index integer,
  score integer not null default 0,
  first_attempt_rate integer not null default 0,
  time_seconds integer not null default 0,
  completed boolean not null default false,
  completed_at bigint
);
create index if not exists dsa_progress_user_id_idx on public.dsa_progress (user_id);
create unique index if not exists dsa_progress_user_trilha_tema_idx
  on public.dsa_progress (user_id, trilha_id, tema_index);

alter table public.dsa_users enable row level security;
alter table public.dsa_temas enable row level security;
alter table public.dsa_trilhas enable row level security;
alter table public.dsa_questions enable row level security;
alter table public.dsa_progress enable row level security;
