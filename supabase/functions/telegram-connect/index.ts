// Supabase Edge Function: telegram-connect
// Permite que cada empresa (licencia activa) conecte SU PROPIO bot de Telegram.
// Valida el token con getMe, lo guarda en public.telegram_bots (solo servidor)
// y registra automáticamente el webhook aislado con un secreto único.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const supabase = createClient(SUPABASE_URL, SERVICE_KEY);

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function randomSecret(): string {
  const arr = new Uint8Array(24);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    const { code, deviceId, botToken } = (await req.json()) as {
      code?: string;
      deviceId?: string;
      botToken?: string;
    };

    const cleanCode = String(code ?? '').trim().toUpperCase();
    const cleanToken = String(botToken ?? '').trim();
    if (!cleanCode || !deviceId || !cleanToken) {
      return new Response(JSON.stringify({ error: 'Faltan parámetros.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 1. Verificar licencia y dispositivo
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
      return new Response(JSON.stringify({ error: 'Licencia inválida o vencida.' }), {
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
      return new Response(JSON.stringify({ error: 'Equipo no registrado para esta licencia.' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 2. Validar token con Telegram getMe
    const meRes = await fetch(`https://api.telegram.org/bot${cleanToken}/getMe`);
    const meData = await meRes.json();
    if (!meRes.ok || !meData?.ok || !meData?.result?.username) {
      return new Response(
        JSON.stringify({ error: 'Token inválido. Copia el token exacto que te dio @BotFather.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const botUsername = String(meData.result.username);
    const botName = String(meData.result.first_name ?? botUsername);
    const secret = randomSecret();

    // 3. Guardar/actualizar bot de esta empresa
    const { data: saved, error: saveErr } = await supabase
      .from('telegram_bots')
      .upsert(
        {
          license_id: lic.id,
          bot_token: cleanToken,
          bot_username: botUsername,
          bot_name: botName,
          webhook_secret: secret,
          is_active: true,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'license_id' }
      )
      .select('id')
      .single();

    if (saveErr || !saved) {
      return new Response(JSON.stringify({ error: saveErr?.message ?? 'Error al guardar el bot.' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 4. Registrar webhook automático y aislado para este bot
    const webhookUrl = `${SUPABASE_URL}/functions/v1/telegram-webhook?bot=${saved.id}&secret=${secret}`;
    const whRes = await fetch(
      `https://api.telegram.org/bot${cleanToken}/setWebhook?url=${encodeURIComponent(webhookUrl)}`
    );
    const whData = await whRes.json();
    if (!whRes.ok || !whData?.ok) {
      return new Response(
        JSON.stringify({ error: `No se pudo configurar el webhook: ${whData?.description ?? 'Error'}` }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    return new Response(
      JSON.stringify({ ok: true, botUsername, botName }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Error interno' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
