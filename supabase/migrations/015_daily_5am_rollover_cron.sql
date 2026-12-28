-- =====================================================================
-- Floreli Coordinación — Cierre y nueva coordinación automática
-- Todos los días a las 05:00 AM hora Ecuador (10:00 UTC)
-- =====================================================================

select cron.unschedule('floreli-daily-5am-rollover')
where exists (select 1 from cron.job where jobname = 'floreli-daily-5am-rollover');

select cron.schedule(
  'floreli-daily-5am-rollover',
  '0 10 * * *',
  $$
  select net.http_post(
    url := 'https://yggbhjfxjrrwtvunxxei.supabase.co/functions/v1/telegram-daily-rollover',
    headers := '{"Content-Type":"application/json"}'::jsonb,
    body := '{}'::jsonb
  );
  $$
);
