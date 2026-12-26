-- =====================================================================
-- Floreli Coordinación — Flujo completo Telegram (HOY/MAÑANA, SÍ/NO)
-- =====================================================================

alter table public.telegram_messages
  drop constraint if exists telegram_messages_kind_check;

alter table public.telegram_messages
  add constraint telegram_messages_kind_check
  check (kind in ('PEDIDO_CLIENTE', 'OFERTA_PROVEEDOR', 'RESPUESTA_SI', 'RESPUESTA_NO', 'OTRO'));

alter table public.telegram_messages
  add column if not exists target_date text not null default '';
