-- Per-user settings for round-up saving, exchange-rate alerts, spending alerts
-- and the weekly Telegram backup.
create table if not exists public.user_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  roundup_enabled boolean not null default false,
  roundup_step numeric not null default 10 check (roundup_step > 0),
  roundup_goal_id uuid references public.savings_goals(id) on delete set null,
  rate_alert_enabled boolean not null default false,
  rate_alert_target numeric,            -- LKR for 1 ILS
  rate_alert_last_sent date,
  spending_alerts_enabled boolean not null default true,
  backup_weekly boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.user_settings enable row level security;
drop policy if exists "own settings" on public.user_settings;
create policy "own settings" on public.user_settings
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Things you own that aren't wallets: land, a house, a vehicle, gold…
create table if not exists public.assets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  kind text not null default 'land' check (kind in ('land', 'house', 'vehicle', 'gold', 'other')),
  currency text not null default 'LKR',
  value numeric not null default 0,
  purchase_price numeric,
  purchase_date date,
  include_in_net_worth boolean not null default true,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.assets enable row level security;
drop policy if exists "own assets" on public.assets;
create policy "own assets" on public.assets
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Files (deeds, loan papers, warranties, bills) kept in the private "documents" bucket.
create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  storage_path text not null,
  mime_type text,
  size_bytes bigint,
  transaction_id uuid references public.transactions(id) on delete set null,
  project_id uuid references public.projects(id) on delete set null,
  asset_id uuid references public.assets(id) on delete set null,
  debt_id uuid references public.debts(id) on delete set null,
  notes text,
  created_at timestamptz not null default now()
);
alter table public.documents enable row level security;
drop policy if exists "own documents" on public.documents;
create policy "own documents" on public.documents
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create index if not exists documents_user_idx on public.documents (user_id, created_at desc);

insert into storage.buckets (id, name, public, file_size_limit)
values ('documents', 'documents', false, 20971520)
on conflict (id) do nothing;

drop policy if exists "documents own folder read" on storage.objects;
create policy "documents own folder read" on storage.objects for select
  using (bucket_id = 'documents' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "documents own folder write" on storage.objects;
create policy "documents own folder write" on storage.objects for insert
  with check (bucket_id = 'documents' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "documents own folder delete" on storage.objects;
create policy "documents own folder delete" on storage.objects for delete
  using (bucket_id = 'documents' and (storage.foldername(name))[1] = auth.uid()::text);

-- So a spending alert for a category goes out at most once a week.
create table if not exists public.spending_alert_log (
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null,
  week_start date not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, category, week_start)
);
alter table public.spending_alert_log enable row level security;

-- Round-up saving: after a real expense, the change up to the next step
-- (e.g. ₪47 → ₪3 to reach ₪50) moves from the same wallet into the chosen goal.
-- Works for every way an expense is added (app, Telegram, SMS, Siri, widget).
create or replace function public.apply_roundup()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.user_settings;
  g public.savings_goals;
  acc_currency text;
  cat text := trim(coalesce(new.category, ''));
  extra numeric;
begin
  if new.type <> 'expense'
     or new.investment_id is not null
     or (new.debt_id is not null and not coalesce(new.is_interest_payment, false))
     or cat in ('Balance adjustment', 'Investment', 'Lend & Borrow', 'Loan Principal', 'Loan/EMI')
     or coalesce(new.amount, 0) <= 0 then
    return new;
  end if;

  select * into s from public.user_settings where user_id = new.user_id;
  if not found or not s.roundup_enabled or s.roundup_goal_id is null then
    return new;
  end if;

  select * into g from public.savings_goals where id = s.roundup_goal_id and user_id = new.user_id and not is_archived;
  if not found then return new; end if;

  select currency into acc_currency from public.accounts where id = new.account_id and user_id = new.user_id;
  if acc_currency is distinct from g.currency then return new; end if;

  extra := round(ceil(new.amount / s.roundup_step) * s.roundup_step - new.amount, 2);
  if extra <= 0 or extra >= s.roundup_step then return new; end if;

  insert into public.savings_goal_contributions (user_id, goal_id, amount, account_id, date, note)
  values (new.user_id, g.id, extra, new.account_id, new.date,
          'Round-up · ' || coalesce(nullif(new.description, ''), cat));
  update public.savings_goals set current_amount = current_amount + extra, updated_at = now() where id = g.id;
  update public.accounts set balance = round(balance - extra, 2), updated_at = now() where id = new.account_id;
  return new;
end;
$$;
revoke execute on function public.apply_roundup() from public, anon, authenticated;

drop trigger if exists transactions_roundup on public.transactions;
create trigger transactions_roundup
  after insert on public.transactions
  for each row execute function public.apply_roundup();
