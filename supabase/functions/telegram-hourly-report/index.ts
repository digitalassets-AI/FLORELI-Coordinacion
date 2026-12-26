// Supabase Edge Function: telegram-hourly-report
// Envía el informe de coordinación al chat OWNER (Jefe de pedidos):
//   - Modo manual desde la app: POST { code, deviceId } -> envía al instante a los OWNER de esa licencia.
//   - Modo automático cada hora (cron): POST {} -> envía a todos los OWNER con auto_hourly_enabled=true
//     cuyo último envío haya sido hace >= 55 minutos.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const GLOBAL_BOT_TOKEN = Deno.env.get('TELEGRAM_BOT_TOKEN') ?? '';

const supabase = createClient(SUPABASE_URL, SERVICE_KEY);

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

async function sendToOwners(licenseId: string, summaryText: string): Promise<number> {
  const { data: botRow } = await supabase
    .from('telegram_bots')
    .select('bot_token, is_active')
    .eq('license_id', licenseId)
    .maybeSingle();

  const botToken = botRow?.is_active ? botRow.bot_token : GLOBAL_BOT_TOKEN;
  if (!botToken) return 0;

  const { data: owners } = await supabase
    .from('telegram_links')
    .select('chat_id')
    .eq('license_id', licenseId)
    .eq('contact_role', 'OWNER')
    .eq('is_active', true);

  let sent = 0;
  for (const row of owners ?? []) {
    const chatId = row.chat_id as number;
    await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: summaryText }),
    });
    await supabase.from('telegram_messages').insert({
      license_id: licenseId,
      chat_id: chatId,
      direction: 'out',
      sender_name: 'Informe automático',
      raw_text: summaryText,
      kind: 'OTRO',
      status: 'sent',
    });
    sent += 1;
  }

  if (sent > 0) {
    await supabase
      .from('coordination_snapshots')
      .update({ last_hourly_sent_at: new Date().toISOString() })
      .eq('license_id', licenseId);
  }
  return sent;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const body = (await req.json().catch(() => ({}))) as { code?: string; deviceId?: string };

    // Modo manual desde la app para UNA empresa específica
    if (body.code && body.deviceId) {
      const { data: lic } = await supabase
        .from('licenses')
        .select('id, status, expires_at')
        .eq('code', body.code.trim().toUpperCase())
        .maybeSingle();

      if (!lic || lic.status === 'revoked') {
        return new Response(JSON.stringify({ error: 'Licencia inválida.' }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const { data: snap } = await supabase
        .from('coordination_snapshots')
        .select('summary_text')
        .eq('license_id', lic.id)
        .maybeSingle();

      if (!snap?.summary_text) {
        return new Response(
          JSON.stringify({ error: 'No hay informe sincronizado todavía. Guarda o coordina primero.' }),
          { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      const sent = await sendToOwners(lic.id, snap.summary_text);
      if (sent === 0) {
        return new Response(
          JSON.stringify({ error: 'No hay ningún chat marcado como Administrador (Jefe de pedidos).' }),
          { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ ok: true, sent }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Modo automático horario: revisar todas las empresas activas
    const cutoff = Date.now() - 55 * 60 * 1000;
    const { data: snaps } = await supabase
      .from('coordination_snapshots')
      .select('license_id, summary_text, last_hourly_sent_at, updated_at')
      .eq('auto_hourly_enabled', true);

    let totalSent = 0;
    for (const s of snaps ?? []) {
      if (!s.summary_text) continue;
      const last = s.last_hourly_sent_at ? new Date(s.last_hourly_sent_at).getTime() : 0;
      const updated = s.updated_at ? new Date(s.updated_at).getTime() : 0;
      // Enviar solo si fue actualizado en las últimas 18 horas y no se envió en la última hora
      if (Date.now() - updated > 18 * 3600 * 1000) continue;
      if (last > cutoff) continue;
      totalSent += await sendToOwners(s.license_id as string, s.summary_text as string);
    }

    return new Response(JSON.stringify({ ok: true, sent: totalSent }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Error interno' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
