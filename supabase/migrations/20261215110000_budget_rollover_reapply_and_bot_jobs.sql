-- 20260913110000_budget_rollover.sql had never reached the live database, so
-- saving a budget failed. Re-applied here (idempotent).
ALTER TABLE public.budgets ADD COLUMN IF NOT EXISTS rollover boolean NOT NULL DEFAULT false;

-- Telegram bot scheduled messages. The secret header is read from Vault when each job runs.
select cron.unschedule(jobname) from cron.job
where jobname in ('telegram-daily-reminders', 'telegram-weekly-summary', 'telegram-monthly-report');

select cron.schedule('telegram-daily-reminders', '0 6 * * *', $job$
  select net.http_post(
    url := 'https://ontlcjvmztiprmzbtcmh.supabase.co/functions/v1/telegram-bot',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'wf_cron_secret')),
    body := '{"job":"daily"}'::jsonb,
    timeout_milliseconds := 30000);
$job$);

select cron.schedule('telegram-weekly-summary', '0 18 * * 0', $job$
  select net.http_post(
    url := 'https://ontlcjvmztiprmzbtcmh.supabase.co/functions/v1/telegram-bot',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'wf_cron_secret')),
    body := '{"job":"weekly"}'::jsonb,
    timeout_milliseconds := 30000);
$job$);

select cron.schedule('telegram-monthly-report', '0 7 1 * *', $job$
  select net.http_post(
    url := 'https://ontlcjvmztiprmzbtcmh.supabase.co/functions/v1/telegram-bot',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'wf_cron_secret')),
    body := '{"job":"monthly"}'::jsonb,
    timeout_milliseconds := 30000);
$job$);
