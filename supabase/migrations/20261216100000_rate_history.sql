-- One ILS→LKR rate per day, saved by the Telegram bot's daily rate check.
create table if not exists public.exchange_rate_history (
  day date primary key,
  ils_lkr numeric not null
);
alter table public.exchange_rate_history enable row level security;
drop policy if exists "rates readable" on public.exchange_rate_history;
create policy "rates readable" on public.exchange_rate_history for select to authenticated using (true);
