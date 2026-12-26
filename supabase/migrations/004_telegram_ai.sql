-- =====================================================================
-- Floreli Coordinación — Bot de Telegram + IA Gemini (Fase 3)
-- Ejecutar UNA vez en Supabase > SQL Editor después de 003_compressed_backups.sql.
-- =====================================================================

-- 1. Chats de Telegram vinculados a una licencia -------------------------
create table if not exists public.telegram_links (
  id uuid primary key default gen_random_uuid(),
  license_id uuid not null references public.licenses(id) on delete cascade,
  chat_id bigint not null,
  chat_title text not null default '',
  username text not null default '',
  is_active boolean not null default true,
  linked_at timestamptz not null default now(),
  unique (license_id, chat_id)
);

alter table public.telegram_links enable row level security;
drop policy if exists "admin all telegram_links" on public.telegram_links;
create policy "admin all telegram_links" on public.telegram_links
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- 2. Bandeja de mensajes (entrantes y salientes) + extracción Gemini ----
create table if not exists public.telegram_messages (
  id uuid primary key default gen_random_uuid(),
  license_id uuid not null references public.licenses(id) on delete cascade,
  chat_id bigint not null,
  direction text not null check (direction in ('in', 'out')),
  sender_name text not null default '',
  raw_text text not null default '',
  kind text not null default 'OTRO'
    check (kind in ('PEDIDO_CLIENTE', 'OFERTA_PROVEEDOR', 'OTRO')),
  parsed_json jsonb,
  status text not null default 'pending'
    check (status in ('pending', 'applied', 'ignored', 'sent', 'error')),
  error_text text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_telegram_messages_license_created
  on public.telegram_messages(license_id, created_at desc);

alter table public.telegram_messages enable row level security;
drop policy if exists "admin all telegram_messages" on public.telegram_messages;
create policy "admin all telegram_messages" on public.telegram_messages
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- 3. RPC para la app cliente: leer bandeja de su licencia ---------------
create or replace function public.get_telegram_messages(
  p_code text,
  p_device_id text,
  p_limit int default 50
)
returns setof public.telegram_messages
language plpgsql security definer
set search_path = public
as $$
declare v_lic public.licenses;
begin
  select * into v_lic from public.licenses where code = upper(trim(p_code));
  if not found or v_lic.status = 'revoked'
     or (v_lic.expires_at is not null and v_lic.expires_at < now())
     or not exists (
       select 1 from public.license_devices
       where license_id = v_lic.id and device_id = p_device_id
     ) then
    raise exception 'Licencia o equipo no válido.' using errcode = 'P0001';
  end if;

  return query
    select * from public.telegram_messages
    where license_id = v_lic.id
    order by created_at desc
    limit least(greatest(coalesce(p_limit, 50), 1), 200);
end;
$$;
grant execute on function public.get_telegram_messages(text, text, int) to anon, authenticated;

-- 4. RPC para la app cliente: marcar mensaje como aplicado/ignorado -----
create or replace function public.mark_telegram_message(
  p_code text,
  p_device_id text,
  p_message_id uuid,
  p_status text
)
returns json
language plpgsql security definer
set search_path = public
as $$
declare v_lic public.licenses;
begin
  if p_status not in ('applied', 'ignored', 'pending') then
    raise exception 'Estado inválido.' using errcode = 'P0001';
  end if;

  select * into v_lic from public.licenses where code = upper(trim(p_code));
  if not found or v_lic.status = 'revoked'
     or (v_lic.expires_at is not null and v_lic.expires_at < now())
     or not exists (
       select 1 from public.license_devices
       where license_id = v_lic.id and device_id = p_device_id
     ) then
    raise exception 'Licencia o equipo no válido.' using errcode = 'P0001';
  end if;

  update public.telegram_messages
     set status = p_status
   where id = p_message_id and license_id = v_lic.id;

  return json_build_object('ok', true);
end;
$$;
grant execute on function public.mark_telegram_message(text, text, uuid, text) to anon, authenticated;
