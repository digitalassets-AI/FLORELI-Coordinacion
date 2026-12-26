// Supabase Edge Function: telegram-send
// Envía mensajes usando el BOT PROPIO de la empresa (public.telegram_bots)
// o, si no tiene uno conectado, usa TELEGRAM_BOT_TOKEN global.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const GLOBAL_BOT_TOKEN = Deno.env.get('TELEGRAM_BOT_TOKEN') ?? '';

const supabase = createClient(SUPABASE_URL, SERVICE_KEY);

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    const { code, deviceId, text, chatId } = (await req.json()) as {
      code?: string;
      deviceId?: string;
      text?: string;
      chatId?: number;
    };

    const cleanCode = String(code ?? '').trim().toUpperCase();
    const cleanText = String(text ?? '').trim();
    if (!cleanCode || !deviceId || !cleanText) {
      return new Response(JSON.stringify({ error: 'Faltan parámetros.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: lic } = await supabase
      .from('licenses')
      .select('id, status, expires_at')
      .eq('code', cleanCode)
      .maybeSingle();

    if (
      !lic ||
      lic.status === 'revoked' ||
      (lic.expires_at && new Date(lic.expires_at).getTime() < Date.now())
    ) {
      return new Response(JSON.stringify({ error: 'Licencia inválida.' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: dev } = await supabase
      .from('license_devices')
      .select('id')
      .eq('license_id', lic.id)
      .eq('device_id', deviceId)
      .maybeSingle();

    if (!dev) {
      return new Response(JSON.stringify({ error: 'Equipo no registrado.' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Buscar el bot propio de esta empresa
    const { data: botRow } = await supabase
      .from('telegram_bots')
      .select('bot_token, is_active')
      .eq('license_id', lic.id)
      .maybeSingle();

    const botToken = botRow?.is_active ? botRow.bot_token : GLOBAL_BOT_TOKEN;
    if (!botToken) {
      return new Response(
        JSON.stringify({ error: 'Esta empresa aún no ha conectado su bot de Telegram.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    let query = supabase
      .from('telegram_links')
      .select('chat_id')
      .eq('license_id', lic.id)
      .eq('is_active', true);
    if (chatId) query = query.eq('chat_id', chatId);

    const { data: links } = await query;
    const targets = (links ?? []).map((l) => l.chat_id as number);
    if (targets.length === 0) {
      return new Response(JSON.stringify({ error: 'No hay chats de Telegram vinculados.' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    for (const target of targets) {
      await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: target, text: cleanText }),
      });
      await supabase.from('telegram_messages').insert({
        license_id: lic.id,
        chat_id: target,
        direction: 'out',
        sender_name: 'Floreli Coordinación',
        raw_text: cleanText,
        kind: 'OTRO',
        status: 'sent',
      });
    }

    return new Response(JSON.stringify({ ok: true, sent: targets.length }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Error interno' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
