// Supabase Edge Function: telegram-auto-followup
// Objetivo: lograr que salga el 100% de la flor coordinada.
// - Si todavía faltan colores (total_missing > 0) hoy y los proveedores iniciales no han
//   respondido al pedido extra en >= 15 min, pide automáticamente los faltantes a TODOS
//   los demás proveedores activos (que no hayan respondido RESPUESTA_NO ni hayan sido
//   consultados en los últimos 90 min).
// - Modo manual desde la app: POST { code, deviceId } -> pide al instante a los demás proveedores.
// - Modo automático (pg_cron cada 15 min, 06:00-15:00 hora Ecuador): POST {}.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const GLOBAL_BOT_TOKEN = Deno.env.get('TELEGRAM_BOT_TOKEN') ?? '';

const supabase = createClient(SUPABASE_URL, SERVICE_KEY);

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function getEcuadorNow(): { today: string; hour: number; startOfDayIso: string } {
  const ec = new Date(Date.now() - 5 * 3600 * 1000);
  const today = ec.toISOString().slice(0, 10);
  const hour = ec.getUTCHours();
  // 00:00 Ecuador = 05:00 UTC
  const startOfDayIso = `${today}T05:00:00.000Z`;
  return { today, hour, startOfDayIso };
}

async function sendTelegram(botToken: string, chatId: number, text: string): Promise<boolean> {
  if (!botToken) return false;
  const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text }),
  }).catch(() => null);
  return Boolean(res?.ok);
}

async function processLicenseFollowup(params: {
  licenseId: string;
  missingByColor: Record<string, number>;
  totalMissing: number;
  manual: boolean;
  startOfDayIso: string;
  ecHour: number;
}): Promise<{ sent: number; skippedReason?: string }> {
  const { licenseId, missingByColor, totalMissing, manual, startOfDayIso, ecHour } = params;

  const missingEntries = Object.entries(missingByColor || {})
    .map(([color, qty]) => [color, Number(qty) || 0] as [string, number])
    .filter(([, qty]) => qty > 0);

  if (totalMissing <= 0 || missingEntries.length === 0) {
    return { sent: 0, skippedReason: 'No hay colores faltantes.' };
  }

  const { data: botRow } = await supabase
    .from('telegram_bots')
    .select('bot_token, is_active')
    .eq('license_id', licenseId)
    .maybeSingle();

  const botToken = botRow?.is_active ? botRow.bot_token : GLOBAL_BOT_TOKEN;
  if (!botToken) return { sent: 0, skippedReason: 'Bot no conectado.' };

  const { data: links } = await supabase
    .from('telegram_links')
    .select('chat_id, contact_role, contact_name')
    .eq('license_id', licenseId)
    .eq('is_active', true);

  const supplierLinks = (links ?? []).filter((l) => l.contact_role === 'PROVEEDOR');
  const ownerLinks = (links ?? []).filter((l) => l.contact_role === 'OWNER');
  if (supplierLinks.length === 0) {
    return { sent: 0, skippedReason: 'No hay proveedores vinculados en Telegram.' };
  }

  // Revisar mensajes de hoy para saber quién ya fue consultado y quién ya respondió
  const { data: todayMsgs } = await supabase
    .from('telegram_messages')
    .select('chat_id, direction, sender_name, kind, created_at')
    .eq('license_id', licenseId)
    .gte('created_at', startOfDayIso)
    .order('created_at', { ascending: true });

  const msgs = todayMsgs ?? [];
  const nowMs = Date.now();
  const fifteenMinMs = 15 * 60 * 1000;
  const ninetyMinMs = 90 * 60 * 1000;

  const declinedChatIds = new Set<number>();
  const lastAskedAtByChat = new Map<number, number>();
  const lastReplyAtByChat = new Map<number, number>();

  for (const m of msgs) {
    const cid = Number(m.chat_id);
    const ts = new Date(m.created_at as string).getTime();
    if (m.direction === 'out') {
      lastAskedAtByChat.set(cid, Math.max(lastAskedAtByChat.get(cid) ?? 0, ts));
    } else if (m.direction === 'in') {
      if (m.kind === 'RESPUESTA_NO') {
        declinedChatIds.add(cid);
      }
      if (m.kind === 'RESPUESTA_SI' || m.kind === 'OFERTA_PROVEEDOR') {
        lastReplyAtByChat.set(cid, Math.max(lastReplyAtByChat.get(cid) ?? 0, ts));
      }
    }
  }

  // En modo automático, verificar si ya hubo una solicitud reciente (< 15 min) pendiente de respuesta
  if (!manual) {
    let anyRecentPendingRequest = false;
    for (const [cid, askedAt] of lastAskedAtByChat.entries()) {
      const repliedAt = lastReplyAtByChat.get(cid) ?? 0;
      if (repliedAt < askedAt && nowMs - askedAt < fifteenMinMs) {
        anyRecentPendingRequest = true;
        break;
      }
    }
    if (anyRecentPendingRequest) {
      return { sent: 0, skippedReason: 'Esperando respuesta de proveedores consultados hace menos de 15 min.' };
    }
  }

  // Elegir a TODOS los demás proveedores que:
  // 1) NO dijeron "No tengo" (RESPUESTA_NO) hoy
  // 2) En automático: no fueron consultados en los últimos 90 min (en manual: no en los últimos 10 min)
  const cooldownMs = manual ? 10 * 60 * 1000 : ninetyMinMs;
  const targetSuppliers = supplierLinks.filter((s) => {
    const cid = Number(s.chat_id);
    if (declinedChatIds.has(cid)) return false;
    const lastAsked = lastAskedAtByChat.get(cid) ?? 0;
    if (nowMs - lastAsked < cooldownMs) return false;
    return true;
  });

  if (targetSuppliers.length === 0) {
    return {
      sent: 0,
      skippedReason: 'Todos los proveedores disponibles ya fueron consultados recientemente.',
    };
  }

  const greeting = ecHour < 12 ? 'Buenos días' : 'Buenas tardes';
  const missingLines = missingEntries
    .map(([color, qty]) => `• ${color}: ${qty} bonches`)
    .join('\n');

  const text =
    `🌷 ${greeting}, necesitamos completar nuestra coordinación de hoy y todavía nos faltan estos colores:\n` +
    `${missingLines}\n\n` +
    `¿Nos puede ayudar con alguno de estos colores para traer hoy? Por favor respóndanos aquí con lo que tenga disponible (o si no dispone, indíquenos "No tengo"). ¡Muchas gracias!`;

  let sent = 0;
  for (const sup of targetSuppliers) {
    const cid = Number(sup.chat_id);
    const ok = await sendTelegram(botToken, cid, text);
    if (ok) {
      sent += 1;
      await supabase.from('telegram_messages').insert({
        license_id: licenseId,
        chat_id: cid,
        direction: 'out',
        sender_name: 'Seguimiento automático',
        raw_text: text,
        kind: 'OTRO',
        status: 'sent',
      });
    }
  }

  // Avisar al chat principal (OWNER) que ya se escaló el pedido a los demás proveedores
  if (sent > 0 && ownerLinks.length > 0) {
    const ownerNotice =
      `📢 Seguimiento de faltantes (${totalMissing} bch pendientes): ` +
      `ya enviamos solicitud automática a ${sent} proveedor(es) adicional(es) para completar:\n${missingLines}`;
    for (const ow of ownerLinks) {
      await sendTelegram(botToken, Number(ow.chat_id), ownerNotice);
    }
  }

  return { sent };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const body = (await req.json().catch(() => ({}))) as { code?: string; deviceId?: string };
    const { today, hour, startOfDayIso } = getEcuadorNow();

    // Modo manual desde la app para UNA empresa específica
    if (body.code && body.deviceId) {
      const { data: lic } = await supabase
        .from('licenses')
        .select('id, status')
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
        .select('missing_by_color, total_missing')
        .eq('license_id', lic.id)
        .maybeSingle();

      if (!snap || Number(snap.total_missing ?? 0) <= 0) {
        return new Response(
          JSON.stringify({ ok: true, sent: 0, message: 'No hay colores faltantes por pedir.' }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      const res = await processLicenseFollowup({
        licenseId: lic.id,
        missingByColor: (snap.missing_by_color ?? {}) as Record<string, number>,
        totalMissing: Number(snap.total_missing ?? 0),
        manual: true,
        startOfDayIso,
        ecHour: hour,
      });

      return new Response(
        JSON.stringify({
          ok: true,
          sent: res.sent,
          message:
            res.sent > 0
              ? `Solicitud enviada a ${res.sent} proveedor(es) por Telegram.`
              : res.skippedReason || 'No hubo proveedores pendientes por contactar.',
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Modo automático (cron): solo en horario laboral Ecuador (06:00 a 15:00)
    if (hour < 6 || hour > 15) {
      return new Response(
        JSON.stringify({ ok: true, sent: 0, skipped: 'Fuera de horario laboral Ecuador (06:00-15:00).' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const { data: snaps } = await supabase
      .from('coordination_snapshots')
      .select('license_id, operation_date, missing_by_color, total_missing, auto_hourly_enabled')
      .eq('auto_hourly_enabled', true)
      .eq('operation_date', today)
      .gt('total_missing', 0);

    let totalSent = 0;
    for (const s of snaps ?? []) {
      const r = await processLicenseFollowup({
        licenseId: s.license_id as string,
        missingByColor: (s.missing_by_color ?? {}) as Record<string, number>,
        totalMissing: Number(s.total_missing ?? 0),
        manual: false,
        startOfDayIso,
        ecHour: hour,
      });
      totalSent += r.sent;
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
