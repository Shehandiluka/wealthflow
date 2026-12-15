-- ============================================================================
-- Bill reminders: a recurring item can be "remind only" — it is never posted
-- automatically; the owner marks it paid (app or Telegram) when it's paid.
-- ============================================================================
alter table public.recurring_transactions
  add column if not exists remind_only boolean not null default false;

-- ============================================================================
-- Payday plan: a saved list of steps (send home, save to a goal, pay a debt…)
-- that the owner runs in one tap when salary arrives.
-- ============================================================================
create table if not exists public.salary_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  name text not null default 'Payday plan',
  source_account_id uuid references public.accounts(id) on delete set null,
  steps jsonb not null default '[]'::jsonb,
  last_run_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.salary_plans enable row level security;
drop policy if exists "own salary plans" on public.salary_plans;
create policy "own salary plans" on public.salary_plans
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ============================================================================
-- Family: the owner invites a member by email. The member can only create
-- expense requests to the owner and see their own requests — nothing else of
-- the owner's data. The owner approves (money goes out of the owner's wallet
-- as a normal expense) or rejects.
-- ============================================================================
create table if not exists public.family_members (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid(),
  owner_name text not null default '',
  member_email text not null,
  member_user_id uuid,
  display_name text not null,
  default_category text not null default '',
  created_at timestamptz not null default now(),
  unique (owner_id, member_email)
);
alter table public.family_members enable row level security;
drop policy if exists "owner manages family" on public.family_members;
create policy "owner manages family" on public.family_members
  for all to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
drop policy if exists "member sees own membership" on public.family_members;
create policy "member sees own membership" on public.family_members
  for select to authenticated
  using (member_user_id = auth.uid());

create table if not exists public.expense_requests (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  member_id uuid not null references public.family_members(id) on delete cascade,
  requester_id uuid not null default auth.uid(),
  amount numeric not null check (amount > 0),
  currency text not null default 'LKR',
  description text not null,
  needed_by date,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  owner_note text not null default '',
  approved_amount numeric,
  account_id uuid references public.accounts(id) on delete set null,
  transaction_id uuid references public.transactions(id) on delete set null,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists expense_requests_owner_status on public.expense_requests (owner_id, status);
alter table public.expense_requests enable row level security;

drop policy if exists "member creates requests" on public.expense_requests;
create policy "member creates requests" on public.expense_requests
  for insert to authenticated
  with check (
    requester_id = auth.uid()
    and status = 'pending'
    and exists (
      select 1 from public.family_members fm
      where fm.id = member_id and fm.member_user_id = auth.uid() and fm.owner_id = expense_requests.owner_id
    )
  );
drop policy if exists "both sides read requests" on public.expense_requests;
create policy "both sides read requests" on public.expense_requests
  for select to authenticated
  using (requester_id = auth.uid() or owner_id = auth.uid());
drop policy if exists "owner decides requests" on public.expense_requests;
create policy "owner decides requests" on public.expense_requests
  for update to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
drop policy if exists "member cancels pending request" on public.expense_requests;
create policy "member cancels pending request" on public.expense_requests
  for update to authenticated
  using (requester_id = auth.uid() and status = 'pending')
  with check (requester_id = auth.uid() and status in ('pending', 'cancelled'));

-- A member links their account to the invite(s) sent to their sign-in email.
create or replace function public.claim_family_invites()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  if auth.uid() is null then
    return 0;
  end if;
  update public.family_members
  set member_user_id = auth.uid()
  where member_user_id is null
    and lower(member_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
    and owner_id <> auth.uid();
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.claim_family_invites() from public, anon;
grant execute on function public.claim_family_invites() to authenticated;

-- Tell the owner on Telegram when a new request arrives.
create or replace function public.notify_expense_request()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform net.http_post(
    url := 'https://ontlcjvmztiprmzbtcmh.supabase.co/functions/v1/telegram-bot',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'wf_cron_secret')
    ),
    body := jsonb_build_object('job', 'request', 'id', new.id),
    timeout_milliseconds := 30000
  );
  return new;
exception when others then
  -- Never block the request itself if the notification can't be sent.
  return new;
end;
$$;
revoke all on function public.notify_expense_request() from public, anon, authenticated;
drop trigger if exists expense_request_notify on public.expense_requests;
create trigger expense_request_notify
  after insert on public.expense_requests
  for each row execute function public.notify_expense_request();

-- The Telegram bot's voice entry reads its Gemini key from Vault (wf_gemini_key) when
-- no GEMINI_API_KEY Edge Function secret is set.
create or replace function public.app_secret(_name text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select decrypted_secret from vault.decrypted_secrets
  where name = _name and _name in ('wf_vapid_public', 'wf_vapid_private', 'wf_cron_secret', 'wf_gemini_key')
  limit 1;
$$;
revoke all on function public.app_secret(text) from public, anon, authenticated;
grant execute on function public.app_secret(text) to service_role;
