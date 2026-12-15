-- Push-notification keys and the cron shared secret live in Supabase Vault
-- (created once with vault.create_secret: wf_vapid_public, wf_vapid_private,
-- wf_cron_secret). Edge Functions read them through this service-role-only helper.
create or replace function public.app_secret(_name text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select decrypted_secret from vault.decrypted_secrets
  where name = _name and _name in ('wf_vapid_public', 'wf_vapid_private', 'wf_cron_secret')
  limit 1;
$$;
revoke all on function public.app_secret(text) from public, anon, authenticated;
grant execute on function public.app_secret(text) to service_role;

-- Daily jobs; the secret header is read from Vault when each job runs.
select cron.unschedule(jobname) from cron.job
where jobname in ('send-debt-reminders-daily', 'send-budget-alerts-daily');

select cron.schedule(
  'send-debt-reminders-daily',
  '0 9 * * *',
  $job$
  select net.http_post(
    url := 'https://ontlcjvmztiprmzbtcmh.supabase.co/functions/v1/send-debt-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'wf_cron_secret')
    ),
    body := '{}'::jsonb
  );
  $job$
);

select cron.schedule(
  'send-budget-alerts-daily',
  '0 18 * * *',
  $job$
  select net.http_post(
    url := 'https://ontlcjvmztiprmzbtcmh.supabase.co/functions/v1/send-budget-alerts',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'wf_cron_secret')
    ),
    body := '{}'::jsonb
  );
  $job$
);
