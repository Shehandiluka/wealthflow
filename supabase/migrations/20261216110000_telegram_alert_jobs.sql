-- Telegram: morning exchange-rate check and evening unusual-spending check.
-- The weekly job also sends the backup files now, so it gets more time.
select cron.unschedule(jobname) from cron.job where jobname in ('telegram-rate-check', 'telegram-spending-alerts', 'telegram-weekly-summary');

select cron.schedule('telegram-rate-check', '17 6 * * *', $$
  select net.http_post(url := 'https://ontlcjvmztiprmzbtcmh.supabase.co/functions/v1/telegram-bot',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-secret',(select decrypted_secret from vault.decrypted_secrets where name='wf_cron_secret')),
    body := '{"job":"rates"}'::jsonb,
    timeout_milliseconds := 30000);
$$);

select cron.schedule('telegram-spending-alerts', '42 16 * * *', $$
  select net.http_post(url := 'https://ontlcjvmztiprmzbtcmh.supabase.co/functions/v1/telegram-bot',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-secret',(select decrypted_secret from vault.decrypted_secrets where name='wf_cron_secret')),
    body := '{"job":"alerts"}'::jsonb,
    timeout_milliseconds := 30000);
$$);

select cron.schedule('telegram-weekly-summary', '0 18 * * 0', $$
  select net.http_post(url := 'https://ontlcjvmztiprmzbtcmh.supabase.co/functions/v1/telegram-bot',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-secret',(select decrypted_secret from vault.decrypted_secrets where name='wf_cron_secret')),
    body := '{"job":"weekly"}'::jsonb,
    timeout_milliseconds := 90000);
$$);
