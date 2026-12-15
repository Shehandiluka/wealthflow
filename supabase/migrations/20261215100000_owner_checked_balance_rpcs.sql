-- The balance / debt / goal helper functions run as SECURITY DEFINER, so they
-- bypass row-level security. Until now they updated any row whose id was passed
-- in, for any caller (even the anonymous key). Now the anonymous role can't call
-- them at all, and a signed-in user only touches their own rows. Calls without a
-- user (the service role used by Edge Functions, or the database itself) keep
-- full access. Balances are also rounded to cents so exchange-rate maths can't
-- leave values like 45337.659944 behind.

create or replace function public.update_account_balance(_account_id uuid, _amount numeric)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  update public.accounts
  set balance = round(balance + _amount, 2)
  where id = _account_id
    and (auth.uid() is null or user_id = auth.uid());
end;
$$;

create or replace function public.update_debt_remaining(_debt_id uuid, _amount numeric)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  update public.debts
  set remaining_amount = greatest(0, remaining_amount + _amount)
  where id = _debt_id
    and (auth.uid() is null or user_id = auth.uid());
end;
$$;

create or replace function public.update_debt_interest_paid(_debt_id uuid, _amount numeric)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  update public.debts
  set interest_paid = greatest(0, interest_paid + _amount)
  where id = _debt_id
    and (auth.uid() is null or user_id = auth.uid());
end;
$$;

create or replace function public.update_goal_progress(_goal_id uuid, _amount numeric)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  update public.savings_goals
  set current_amount = greatest(0, current_amount + _amount)
  where id = _goal_id
    and (auth.uid() is null or user_id = auth.uid());
end;
$$;

revoke execute on function public.update_account_balance(uuid, numeric) from public, anon;
revoke execute on function public.update_debt_remaining(uuid, numeric) from public, anon;
revoke execute on function public.update_debt_interest_paid(uuid, numeric) from public, anon;
revoke execute on function public.update_goal_progress(uuid, numeric) from public, anon;
grant execute on function public.update_account_balance(uuid, numeric) to authenticated, service_role;
grant execute on function public.update_debt_remaining(uuid, numeric) to authenticated, service_role;
grant execute on function public.update_debt_interest_paid(uuid, numeric) to authenticated, service_role;
grant execute on function public.update_goal_progress(uuid, numeric) to authenticated, service_role;
