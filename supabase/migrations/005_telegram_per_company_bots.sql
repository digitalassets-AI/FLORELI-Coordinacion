-- =====================================================================
-- Floreli Coordinación — Bot de Telegram propio por empresa (Fase 3B)
-- Ejecutar UNA vez en Supabase > SQL Editor después de 004_telegram_ai.sql.
-- =====================================================================

-- 1. Un bot de Telegram propio por cada licencia/empresa ----------------
create table if not exists public.telegram_bots (
  id uuid primary key default gen_random_uuid(),
  license_id uuid not null unique references public.licenses(id) on delete cascade,
  bot_token text not null,
  bot_username text not null default '',
  bot_name text not null default '',
  webhook_secret text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.telegram_bots enable row level security;
-- Solo el servidor (Edge Functions) lee/escribe bot_token.
-- Ningún usuario anónimo ni autenticado lee el token directamente desde el cliente.

-- 2. Ampliar telegram_links con rol y nombre de contacto ----------------
alter table public.telegram_links
  add column if not exists contact_role text not null default 'PENDIENTE'
    check (contact_role in ('PENDIENTE', 'CLIENTE', 'PROVEEDOR', 'OWNER'));
alter table public.telegram_links
  add column if not exists contact_name text not null default '';

-- 3. RPC para la app cliente: ver estado de SU bot (SIN devolver el token) --
create or replace function public.get_my_telegram_bot(
  p_code text,
  p_device_id text
)
returns json
language plpgsql security definer
set search_path = public
as $$
declare
  v_lic public.licenses;
  v_bot record;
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

  select id, bot_username, bot_name, is_active, updated_at
    into v_bot
    from public.telegram_bots
   where license_id = v_lic.id;

  if not found then
    return json_build_object('connected', false);
  end if;

  return json_build_object(
    'connected', v_bot.is_active,
    'botUsername', v_bot.bot_username,
    'botName', v_bot.bot_name,
    'updatedAt', v_bot.updated_at
  );
end;
$$;
grant execute on function public.get_my_telegram_bot(text, text) to anon, authenticated;

-- 4. RPC para la app cliente: listar SUS chats vinculados ---------------
create or replace function public.get_my_telegram_links(
  p_code text,
  p_device_id text
)
returns setof public.telegram_links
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
    select * from public.telegram_links
    where license_id = v_lic.id
    order by linked_at desc;
end;
$$;
grant execute on function public.get_my_telegram_links(text, text) to anon, authenticated;

-- 5. RPC para la app cliente: etiquetar un chat (CLIENTE / PROVEEDOR) ---
create or replace function public.update_my_telegram_link(
  p_code text,
  p_device_id text,
  p_chat_id bigint,
  p_role text,
  p_name text default ''
)
returns json
language plpgsql security definer
set search_path = public
as $$
declare v_lic public.licenses;
begin
  if p_role not in ('PENDIENTE', 'CLIENTE', 'PROVEEDOR', 'OWNER') then
    raise exception 'Rol inválido.' using errcode = 'P0001';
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

  update public.telegram_links
     set contact_role = p_role,
         contact_name = left(coalesce(trim(p_name), ''), 120)
   where license_id = v_lic.id and chat_id = p_chat_id;

  return json_build_object('ok', true);
end;
$$;
grant execute on function public.update_my_telegram_link(text, text, bigint, text, text) to anon, authenticated;
