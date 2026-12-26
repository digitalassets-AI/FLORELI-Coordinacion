-- =====================================================================
-- Floreli Coordinación — Sincronización automática de datos por licencia
-- Al ingresar el código en cualquier equipo/navegador, recupera todos
-- los clientes, proveedores, ofertas y configuración de esa cuenta.
-- =====================================================================

create table if not exists public.license_workspaces (
  license_id uuid primary key references public.licenses(id) on delete cascade,
  workspace_json jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.license_workspaces enable row level security;

drop policy if exists "admin all license_workspaces" on public.license_workspaces;
create policy "admin all license_workspaces" on public.license_workspaces
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- RPC: guardar estado de la empresa en la nube por código de licencia
create or replace function public.save_license_workspace(
  p_code text,
  p_device_id text,
  p_workspace jsonb
)
returns json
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

  insert into public.license_workspaces(license_id, workspace_json, updated_at)
  values (v_lic.id, coalesce(p_workspace, '{}'::jsonb), now())
  on conflict (license_id) do update set
    workspace_json = excluded.workspace_json,
    updated_at = now();

  return json_build_object('ok', true, 'updated_at', now());
end;
$$;
grant execute on function public.save_license_workspace(text, text, jsonb) to anon, authenticated;

-- RPC: cargar estado de la empresa desde la nube al entrar con el código
create or replace function public.load_license_workspace(
  p_code text,
  p_device_id text
)
returns json
language plpgsql security definer
set search_path = public
as $$
declare
  v_lic public.licenses;
  v_ws public.license_workspaces;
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

  select * into v_ws from public.license_workspaces where license_id = v_lic.id;
  if not found then
    return json_build_object('found', false);
  end if;

  return json_build_object(
    'found', true,
    'workspace', v_ws.workspace_json,
    'updated_at', v_ws.updated_at
  );
end;
$$;
grant execute on function public.load_license_workspace(text, text) to anon, authenticated;
