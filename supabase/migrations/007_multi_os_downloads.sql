-- =====================================================================
-- Floreli Coordinación — Descargas separadas para Windows y Mac
-- =====================================================================

insert into public.app_settings(key, value)
values ('download_url_win', ''), ('download_url_mac', '')
on conflict (key) do nothing;

create or replace function public.request_downloads(p_code text, p_user_agent text default '')
returns json
language plpgsql security definer
set search_path = public
as $$
declare
  v_lic public.licenses;
  v_win text;
  v_mac text;
  v_legacy text;
begin
  perform public._check_throttle();
  select * into v_lic from public.licenses where code = upper(trim(p_code));
  if not found or v_lic.status = 'revoked'
     or (v_lic.expires_at is not null and v_lic.expires_at < now()) then
    perform public._fail_attempt();
    raise exception 'Código inválido, revocado o vencido.' using errcode = 'P0001';
  end if;

  select value into v_win from public.app_settings where key = 'download_url_win';
  select value into v_mac from public.app_settings where key = 'download_url_mac';
  select value into v_legacy from public.app_settings where key = 'download_url';

  insert into public.download_log(license_id, user_agent)
    values (v_lic.id, left(coalesce(p_user_agent, ''), 300));

  return json_build_object(
    'customer_name', v_lic.customer_name,
    'win', coalesce(nullif(trim(v_win), ''), ''),
    'mac', coalesce(nullif(trim(v_mac), ''), nullif(trim(v_legacy), ''), '')
  );
end;
$$;
grant execute on function public.request_downloads(text, text) to anon, authenticated;
