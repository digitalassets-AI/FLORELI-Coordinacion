-- =====================================================================
-- Floreli Coordinación — Respaldos comprimidos (Fase 2)
-- Ejecutar UNA vez en Supabase > SQL Editor después de 002_licenses_admin.sql.
-- =====================================================================

create table if not exists public.company_backups (
  id uuid primary key default gen_random_uuid(),
  license_id uuid not null references public.licenses(id) on delete cascade,
  device_id text not null default '',
  company_name text not null default '',
  note text not null default '',
  original_bytes int not null default 0 check (original_bytes >= 0),
  compressed_bytes int not null default 0 check (compressed_bytes >= 0),
  payload_gzip_b64 text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_company_backups_license_created
  on public.company_backups(license_id, created_at desc);

alter table public.company_backups enable row level security;

drop policy if exists "admin all backups" on public.company_backups;
create policy "admin all backups" on public.company_backups
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- RPC: subir respaldo comprimido (.json.gz en base64).
-- Requiere una licencia válida/activa y un equipo registrado.
-- Conserva automáticamente los 10 respaldos más recientes por licencia.
create or replace function public.upload_company_backup(
  p_code text,
  p_device_id text,
  p_company_name text default '',
  p_note text default '',
  p_original_bytes int default 0,
  p_compressed_bytes int default 0,
  p_payload_b64 text default ''
)
returns json
language plpgsql security definer
set search_path = public
as $$
declare
  v_lic public.licenses;
  v_id uuid;
begin
  select * into v_lic from public.licenses where code = upper(trim(p_code));
  if not found or v_lic.status = 'revoked'
     or (v_lic.expires_at is not null and v_lic.expires_at < now()) then
    raise exception 'Licencia inválida, revocada o vencida.' using errcode = 'P0001';
  end if;

  if not exists (
    select 1 from public.license_devices
    where license_id = v_lic.id and device_id = p_device_id
  ) then
    raise exception 'Equipo no registrado para esta licencia.' using errcode = 'P0001';
  end if;

  if coalesce(length(p_payload_b64), 0) = 0 then
    raise exception 'Respaldo vacío.' using errcode = 'P0001';
  end if;

  -- Límite: ~7 MB en base64 (~5 MB comprimidos ≈ 25-40 MB JSON sin comprimir)
  if length(p_payload_b64) > 7000000 then
    raise exception 'El respaldo comprimido excede el límite máximo permitido (5 MB).' using errcode = 'P0001';
  end if;

  insert into public.company_backups(
    license_id, device_id, company_name, note,
    original_bytes, compressed_bytes, payload_gzip_b64
  ) values (
    v_lic.id,
    left(coalesce(p_device_id, ''), 120),
    left(coalesce(nullif(trim(p_company_name), ''), v_lic.customer_name, 'Sin nombre'), 140),
    left(coalesce(p_note, ''), 300),
    greatest(coalesce(p_original_bytes, 0), 0),
    greatest(coalesce(p_compressed_bytes, 0), 0),
    p_payload_b64
  )
  returning id into v_id;

  -- Mantener solo los 10 respaldos más recientes por licencia
  delete from public.company_backups
  where license_id = v_lic.id
    and id not in (
      select id from public.company_backups
      where license_id = v_lic.id
      order by created_at desc
      limit 10
    );

  return json_build_object('ok', true, 'id', v_id);
end;
$$;
grant execute on function public.upload_company_backup(text, text, text, text, int, int, text)
  to anon, authenticated;
