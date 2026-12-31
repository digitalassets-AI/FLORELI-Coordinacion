-- =====================================================================
-- Floreli Coordinación — Endurecimiento de seguridad Supabase (Zero-Break)
-- =====================================================================

-- 1. Fijar search_path en _client_ip para evitar hijacking de esquema
alter function public._client_ip() set search_path = public;

-- 2. Revocar ejecución pública innecesaria en helpers internos y funciones solo-admin
revoke execute on function public._check_throttle() from anon, authenticated;
revoke execute on function public._fail_attempt() from anon, authenticated;
revoke execute on function public.handle_new_auth_user() from anon, authenticated;
revoke execute on function public.admin_create_licenses(integer, text, text, text, integer, timestamptz) from anon;

-- 3. Políticas RLS explícitas solo-administrador en code_attempts y telegram_bots
drop policy if exists "admin read code_attempts" on public.code_attempts;
create policy "admin read code_attempts" on public.code_attempts
  for select to authenticated using (public.is_admin());

drop policy if exists "admin all telegram_bots" on public.telegram_bots;
create policy "admin all telegram_bots" on public.telegram_bots
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
