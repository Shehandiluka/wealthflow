-- Monthly allowance for a family member, counted from approved requests.
alter table public.family_members
  add column if not exists monthly_allowance numeric,
  add column if not exists allowance_currency text not null default 'LKR';
-- Currency of approved_amount (the wallet the owner paid from).
alter table public.expense_requests
  add column if not exists approved_currency text;

-- Projects (e.g. building the house): a budget split into phases; expenses link to them.
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  name text not null,
  currency text not null default 'LKR',
  budget numeric not null default 0,
  start_date date,
  target_date date,
  status text not null default 'active' check (status in ('active', 'done', 'paused')),
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.projects enable row level security;
drop policy if exists "own projects" on public.projects;
create policy "own projects" on public.projects for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create table if not exists public.project_phases (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null default auth.uid(),
  name text not null,
  budget numeric not null default 0,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
alter table public.project_phases enable row level security;
drop policy if exists "own project phases" on public.project_phases;
create policy "own project phases" on public.project_phases for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

alter table public.transactions
  add column if not exists project_id uuid references public.projects(id) on delete set null,
  add column if not exists project_phase_id uuid references public.project_phases(id) on delete set null;
create index if not exists transactions_project on public.transactions (project_id) where project_id is not null;
