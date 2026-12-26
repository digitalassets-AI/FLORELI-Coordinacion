-- =====================================================================
-- Floreli Coordinación — Comandos de control del bot (agregar cliente,
-- proveedor y extras) sin duplicados
-- =====================================================================

alter table public.telegram_messages
  drop constraint if exists telegram_messages_kind_check;

alter table public.telegram_messages
  add constraint telegram_messages_kind_check
  check (
    kind in (
      'PEDIDO_CLIENTE',
      'OFERTA_PROVEEDOR',
      'RESPUESTA_SI',
      'RESPUESTA_NO',
      'AGREGAR_CLIENTE',
      'AGREGAR_PROVEEDOR',
      'AGREGAR_EXTRA_PROVEEDOR',
      'OTRO'
    )
  );
