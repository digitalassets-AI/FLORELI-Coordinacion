-- =====================================================================
-- Floreli Coordinación — Seguimiento de consumo y costo de API Gemini
-- =====================================================================

create table if not exists public.ai_usage_log (
  id uuid primary key default gen_random_uuid(),
  license_id uuid not null references public.licenses(id) on delete cascade,
  model text not null default '',
  had_audio boolean not null default false,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  total_tokens int not null default 0,
  estimated_cost_usd numeric(10, 6) not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_ai_usage_log_license_created
  on public.ai_usage_log(license_id, created_at desc);

alter table public.ai_usage_log enable row level security;

drop policy if exists "admin all ai_usage_log" on public.ai_usage_log;
create policy "admin all ai_usage_log" on public.ai_usage_log
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
