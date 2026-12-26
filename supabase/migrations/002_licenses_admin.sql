-- =====================================================================
-- FlorCoord ERP — Licencias, descargas y panel de administración (Fase 1)
-- Ejecutar UNA vez en Supabase > SQL Editor.
-- =====================================================================

-- 1. Administradores (solo tú) ----------------------------------------
create table if not exists public.app_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.app_admins enable row level security;

create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.app_admins where user_id = auth.uid());
$$;
grant execute on function public.is_admin() to anon, authenticated;

drop policy if exists "admins read self" on public.app_admins;
create policy "admins read self" on public.app_admins
  for select to authenticated using (user_id = auth.uid());

-- 2. Configuración (URL de descarga) -----------------------------------
create table if not exists public.app_settings (
  key text primary key,
  value text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.app_settings enable row level security;
drop policy if exists "admin all settings" on public.app_settings;
create policy "admin all settings" on public.app_settings
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
insert into public.app_settings(key, value) values ('download_url', '')
  on conflict (key) do nothing;

-- 3. Licencias ---------------------------------------------------------
create table if not exists public.licenses (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  customer_name text not null default '',
  contact text not null default '',
  note text not null default '',
  status text not null default 'available'
    check (status in ('available', 'active', 'revoked')),
  max_devices int not null default 1 check (max_devices between 1 and 50),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  activated_at timestamptz
);
alter table public.licenses enable row level security;
drop policy if exists "admin all licenses" on public.licenses;
create policy "admin all licenses" on public.licenses
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- 4. Dispositivos / uso ------------------------------------------------
create table if not exists public.license_devices (
  id uuid primary key default gen_random_uuid(),
  license_id uuid not null references public.licenses(id) on delete cascade,
  device_id text not null,
  device_label text not null default '',
  platform text not null default '',
  app_version text not null default '',
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  unique (license_id, device_id)
);
alter table public.license_devices enable row level security;
drop policy if exists "admin all devices" on public.license_devices;
create policy "admin all devices" on public.license_devices
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- 5. Registro de descargas ----------------------------------------------
create table if not exists public.download_log (
  id uuid primary key default gen_random_uuid(),
  license_id uuid not null references public.licenses(id) on delete cascade,
  downloaded_at timestamptz not null default now(),
  user_agent text not null default ''
);
alter table public.download_log enable row level security;
drop policy if exists "admin all downloads" on public.download_log;
create policy "admin all downloads" on public.download_log
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- 6. Intentos fallidos (anti fuerza bruta) -------------------------------
create table if not exists public.code_attempts (
  id bigint generated always as identity primary key,
  ip text not null,
  attempted_at timestamptz not null default now()
);
alter table public.code_attempts enable row level security;  -- sin políticas: solo funciones internas

create or replace function public._client_ip()
returns text
language sql stable
as $$
  select coalesce(
    nullif(split_part(coalesce(current_setting('request.headers', true)::json->>'x-forwarded-for', ''), ',', 1), ''),
    'unknown');
$$;

create or replace function public._check_throttle()
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_ip text := public._client_ip();
begin
  delete from public.code_attempts where attempted_at < now() - interval '1 day';
  if (select count(*) from public.code_attempts
       where ip = v_ip and attempted_at > now() - interval '10 minutes') >= 10 then
    raise exception 'Demasiados intentos. Espera 10 minutos.' using errcode = 'P0001';
  end if;
end;
$$;

create or replace function public._fail_attempt()
returns void
language sql security definer
set search_path = public
as $$
  insert into public.code_attempts(ip) values (public._client_ip());
$$;

-- 7. RPC pública: pedir enlace de descarga con código -----------------------
create or replace function public.request_download(p_code text, p_user_agent text default '')
returns text
language plpgsql security definer
set search_path = public
as $$
declare
  v_lic public.licenses;
  v_url text;
begin
  perform public._check_throttle();
  select * into v_lic from public.licenses where code = upper(trim(p_code));
  if not found or v_lic.status = 'revoked'
     or (v_lic.expires_at is not null and v_lic.expires_at < now()) then
    perform public._fail_attempt();
    raise exception 'Código inválido, revocado o vencido.' using errcode = 'P0001';
  end if;
  select value into v_url from public.app_settings where key = 'download_url';
  if coalesce(v_url, '') = '' then
    raise exception 'La descarga aún no está disponible. Contacta al proveedor.' using errcode = 'P0001';
  end if;
  insert into public.download_log(license_id, user_agent)
    values (v_lic.id, left(coalesce(p_user_agent, ''), 300));
  return v_url;
end;
$$;
grant execute on function public.request_download(text, text) to anon, authenticated;

-- 8. RPC pública: activar licencia en un equipo --------------------------------
create or replace function public.activate_license(
  p_code text, p_device_id text, p_label text default '',
  p_platform text default '', p_version text default ''
)
returns json
language plpgsql security definer
set search_path = public
as $$
declare
  v_lic public.licenses;
  v_count int;
begin
  perform public._check_throttle();
  if coalesce(trim(p_device_id), '') = '' then
    raise exception 'Equipo no identificado.' using errcode = 'P0001';
  end if;
  select * into v_lic from public.licenses where code = upper(trim(p_code)) for update;
  if not found or v_lic.status = 'revoked'
     or (v_lic.expires_at is not null and v_lic.expires_at < now()) then
    perform public._fail_attempt();
    raise exception 'Código inválido, revocado o vencido.' using errcode = 'P0001';
  end if;

  if exists (select 1 from public.license_devices
              where license_id = v_lic.id and device_id = p_device_id) then
    update public.license_devices
       set last_seen = now(), app_version = left(p_version, 40)
     where license_id = v_lic.id and device_id = p_device_id;
  else
    select count(*) into v_count from public.license_devices where license_id = v_lic.id;
    if v_count >= v_lic.max_devices then
      raise exception 'Esta licencia ya alcanzó su máximo de equipos (%).', v_lic.max_devices
        using errcode = 'P0001';
    end if;
    insert into public.license_devices(license_id, device_id, device_label, platform, app_version)
      values (v_lic.id, p_device_id, left(p_label, 80), left(p_platform, 40), left(p_version, 40));
  end if;

  update public.licenses
     set status = 'active', activated_at = coalesce(activated_at, now())
   where id = v_lic.id;

  return json_build_object('ok', true, 'customer_name', v_lic.customer_name,
                           'expires_at', v_lic.expires_at);
end;
$$;
grant execute on function public.activate_license(text, text, text, text, text) to anon, authenticated;

-- 9. RPC pública: latido (¿sigue válida?) ------------------------------------
create or replace function public.license_ping(p_code text, p_device_id text, p_version text default '')
returns json
language plpgsql security definer
set search_path = public
as $$
declare v_lic public.licenses;
begin
  select * into v_lic from public.licenses where code = upper(trim(p_code));
  if not found or v_lic.status = 'revoked'
     or (v_lic.expires_at is not null and v_lic.expires_at < now())
     or not exists (select 1 from public.license_devices
                     where license_id = v_lic.id and device_id = p_device_id) then
    return json_build_object('valid', false);
  end if;
  update public.license_devices
     set last_seen = now(), app_version = left(p_version, 40)
   where license_id = v_lic.id and device_id = p_device_id;
  return json_build_object('valid', true, 'customer_name', v_lic.customer_name);
end;
$$;
grant execute on function public.license_ping(text, text, text) to anon, authenticated;

-- 10. RPC admin: crear licencias con códigos aleatorios ---------------------------
create or replace function public.admin_create_licenses(
  p_count int, p_customer text default '', p_contact text default '',
  p_note text default '', p_max_devices int default 1, p_expires timestamptz default null
)
returns setof public.licenses
language plpgsql security definer
set search_path = public
as $$
declare
  v_code text;
  v_hex text;
  v_row public.licenses;
  i int;
begin
  if not public.is_admin() then
    raise exception 'No autorizado.' using errcode = '42501';
  end if;
  if p_count < 1 or p_count > 100 then
    raise exception 'Cantidad inválida (1-100).' using errcode = 'P0001';
  end if;
  for i in 1..p_count loop
    loop
      v_hex := upper(replace(gen_random_uuid()::text, '-', ''));
      v_code := substr(v_hex,1,4)||'-'||substr(v_hex,5,4)||'-'||substr(v_hex,9,4)||'-'||substr(v_hex,13,4);
      exit when not exists (select 1 from public.licenses where code = v_code);
    end loop;
    insert into public.licenses(code, customer_name, contact, note, max_devices, expires_at)
      values (v_code, left(p_customer,120), left(p_contact,120), left(p_note,500),
              p_max_devices, p_expires)
      returning * into v_row;
    return next v_row;
  end loop;
end;
$$;
grant execute on function public.admin_create_licenses(int, text, text, text, int, timestamptz) to authenticated;

-- =====================================================================
-- DESPUÉS de tener tu cuenta (créala en la app o en Supabase > Authentication),
-- ejecuta esto UNA vez con TU correo para volverte administrador:
--
--   insert into public.app_admins(user_id)
--   select id from auth.users where email = 'TU_CORREO@ejemplo.com';
-- =====================================================================
