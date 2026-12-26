-- =====================================================================
-- Floreli Coordinación — Solicitudes de activación desde /descargar
-- =====================================================================

create table if not exists public.license_requests (
  id uuid primary key default gen_random_uuid(),
  company_name text not null,
  contact_name text not null default '',
  phone text not null,
  email text not null default '',
  note text not null default '',
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  license_id uuid references public.licenses(id) on delete set null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index if not exists idx_license_requests_status_created
  on public.license_requests(status, created_at desc);

alter table public.license_requests enable row level security;

drop policy if exists "admin all license_requests" on public.license_requests;
create policy "admin all license_requests" on public.license_requests
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- RPC pública: enviar solicitud de código desde /descargar (con control anti-spam)
create or replace function public.submit_license_request(
  p_company_name text,
  p_contact_name text default '',
  p_phone text default '',
  p_email text default '',
  p_note text default ''
)
returns json
language plpgsql security definer
set search_path = public
as $$
declare v_id uuid;
begin
  perform public._check_throttle();

  if length(trim(coalesce(p_company_name, ''))) < 2 then
    raise exception 'Ingresa el nombre de tu finca o empresa.' using errcode = 'P0001';
  end if;
  if length(trim(coalesce(p_phone, ''))) < 7 then
    raise exception 'Ingresa un número de WhatsApp o teléfono válido.' using errcode = 'P0001';
  end if;

  insert into public.license_requests(company_name, contact_name, phone, email, note)
  values (
    left(trim(p_company_name), 120),
    left(trim(coalesce(p_contact_name, '')), 120),
    left(trim(p_phone), 40),
    left(trim(coalesce(p_email, '')), 120),
    left(trim(coalesce(p_note, '')), 400)
  )
  returning id into v_id;

  return json_build_object('ok', true, 'id', v_id);
end;
$$;
grant execute on function public.submit_license_request(text, text, text, text, text) to anon, authenticated;
