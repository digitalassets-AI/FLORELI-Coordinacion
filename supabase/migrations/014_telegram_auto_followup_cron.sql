-- =====================================================================
-- Floreli Coordinación — Seguimiento automático cada 15 min a los demás
-- proveedores cuando siguen faltando colores en horario laboral Ecuador
-- (06:00 a 15:00 UTC-5 = 11:00 a 20:00 UTC)
-- =====================================================================

select cron.unschedule('floreli-telegram-auto-followup')
where exists (select 1 from cron.job where jobname = 'floreli-telegram-auto-followup');

select cron.schedule(
  'floreli-telegram-auto-followup',
  '*/15 11-20 * * *',
  $$
  select net.http_post(
    url := 'https://yggbhjfxjrrwtvunxxei.supabase.co/functions/v1/telegram-auto-followup',
    headers := '{"Content-Type":"application/json"}'::jsonb,
    body := '{}'::jsonb
  );
  $$
);
