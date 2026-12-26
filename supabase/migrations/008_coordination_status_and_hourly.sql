-- =====================================================================
-- Floreli Coordinación — Estado de coordinación en vivo e informes por hora
-- =====================================================================

-- Por defecto, los nuevos chats que escriben al bot son PROVEEDOR (el dueño marca 1 como OWNER)
alter table public.telegram_links alter column contact_role set default 'PROVEEDOR';

create table if not exists public.coordination_snapshots (
  license_id uuid primary key references public.licenses(id) on delete cascade,
  operation_date text not null default '',
  summary_text text not null default '',
  missing_by_color jsonb not null default '{}'::jsonb,
  total_demand int not null default 0,
  total_supply int not null default 0,
  total_assigned int not null default 0,
  total_missing int not null default 0,
  auto_hourly_enabled boolean not null default true,
  last_hourly_sent_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.coordination_snapshots enable row level security;
drop policy if exists "admin all coordination_snapshots" on public.coordination_snapshots;
create policy "admin all coordination_snapshots" on public.coordination_snapshots
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- RPC: la app sincroniza el estado actual de coordinación para que el bot responda al Jefe
create or replace function public.sync_coordination_snapshot(
  p_code text,
  p_device_id text,
  p_operation_date text,
  p_summary_text text,
  p_missing_by_color jsonb default '{}'::jsonb,
  p_total_demand int default 0,
  p_total_supply int default 0,
  p_total_assigned int default 0,
  p_total_missing int default 0,
  p_auto_hourly_enabled boolean default true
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

  insert into public.coordination_snapshots(
    license_id, operation_date, summary_text, missing_by_color,
    total_demand, total_supply, total_assigned, total_missing,
    auto_hourly_enabled, updated_at
  ) values (
    v_lic.id,
    left(coalesce(p_operation_date, ''), 20),
    left(coalesce(p_summary_text, ''), 3500),
    coalesce(p_missing_by_color, '{}'::jsonb),
    greatest(coalesce(p_total_demand, 0), 0),
    greatest(coalesce(p_total_supply, 0), 0),
    greatest(coalesce(p_total_assigned, 0), 0),
    greatest(coalesce(p_total_missing, 0), 0),
    coalesce(p_auto_hourly_enabled, true),
    now()
  )
  on conflict (license_id) do update set
    operation_date = excluded.operation_date,
    summary_text = excluded.summary_text,
    missing_by_color = excluded.missing_by_color,
    total_demand = excluded.total_demand,
    total_supply = excluded.total_supply,
    total_assigned = excluded.total_assigned,
    total_missing = excluded.total_missing,
    auto_hourly_enabled = excluded.auto_hourly_enabled,
    updated_at = now();

  return json_build_object('ok', true);
end;
$$;
grant execute on function public.sync_coordination_snapshot(
  text, text, text, text, jsonb, int, int, int, int, boolean
) to anon, authenticated;
