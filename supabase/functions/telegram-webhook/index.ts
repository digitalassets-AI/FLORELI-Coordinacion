// Supabase Edge Function: telegram-webhook (v3)
// - Bot propio por empresa (?bot=<id>&secret=<secret>)
// - Regla por rol:
//     * OWNER (Jefe de pedidos): puede pedir informe (/estado, "que falta", "como vamos", "informe")
//       o mandar órdenes de clientes (siempre clasificadas como PEDIDO_CLIENTE).
//     * Demás chats: por defecto PROVEEDOR (siempre clasificados como OFERTA_PROVEEDOR).
// - Gemini usa los 12 colores exactos y tipos de caja de Floreli Coordinación.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const GLOBAL_BOT_TOKEN = Deno.env.get('TELEGRAM_BOT_TOKEN') ?? '';
const GEMINI_KEY = Deno.env.get('GEMINI_API_KEY') ?? '';
const GEMINI_MODEL = Deno.env.get('GEMINI_MODEL') ?? 'gemini-3.5-flash';

const supabase = createClient(SUPABASE_URL, SERVICE_KEY);

async function sendTelegram(botToken: string, chatId: number, text: string) {
  if (!botToken) return;
  await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text }),
  });
}

interface ParsedMessage {
  kind: 'PEDIDO_CLIENTE' | 'OFERTA_PROVEEDOR' | 'OTRO';
  partyName: string;
  summary: string;
  items: Array<{
    variety: string;
    color: string;
    lengthCm: number;
    bunches: number;
    boxes?: number;
    priceUsd?: number;
  }>;
}

function isStatusQuery(text: string): boolean {
  const t = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  return (
    t.startsWith('/estado') ||
    t.startsWith('/informe') ||
    t.startsWith('/faltan') ||
    /\b(que falta|cuanto falta|cuantos colores faltan|como vamos|como esta la coordinacion|estado de coordinacion|informe|resumen|faltantes)\b/.test(
      t
    )
  );
}

async function parseWithGemini(
  rawText: string,
  forcedKind: 'PEDIDO_CLIENTE' | 'OFERTA_PROVEEDOR' | null,
  senderName: string
): Promise<ParsedMessage> {
  if (!GEMINI_KEY) {
    return {
      kind: forcedKind ?? 'OTRO',
      partyName: senderName,
      summary: 'GEMINI_API_KEY no configurada',
      items: [],
    };
  }

  const roleHint =
    forcedKind === 'PEDIDO_CLIENTE'
      ? 'Este mensaje viene del JEFE DE PEDIDOS: clasifícalo como "PEDIDO_CLIENTE".'
      : forcedKind === 'OFERTA_PROVEEDOR'
      ? `Este mensaje viene de un PROVEEDOR (${senderName}): clasifícalo como "OFERTA_PROVEEDOR".`
      : 'Clasifica si es "PEDIDO_CLIENTE", "OFERTA_PROVEEDOR" o "OTRO".';

  const prompt = `Eres el asistente de Floreli Coordinación (software florícola de Ecuador).
${roleHint}
Reglas del sistema:
- Colores válidos EXACTOS (mapea cualquier sinónimo o falta de ortografía a uno de estos 12):
  BLANCO, MORADO, LAVENDER, FUXIA, ROSADO, AMARILLO, APRICO, REDISH, RUBI, BEBE, MAUVE, BICOLOR
  (Ejemplos: "blando"->"BLANCO", "fucsia"->"FUXIA", "lila/lavanda"->"LAVENDER", "apricot/durazno"->"APRICO", "rojo"->"REDISH").
- Conversiones de cajas a BONCHES (siempre devuelve "bunches" en bonches totales):
  * 1 HB (half box / media caja / tabaco) = 18 bonches
  * 1 QB (quarter box / cuarto) = 12 bonches
  * 1 octavo = 8 bonches
  * Si dice "20 bonches" o "20 bch", bunches = 20.
- Medidas válidas en cm: 60, 65 o 70 (si no especifica, usa 70).

Devuelve JSON estricto:
{
  "kind": "PEDIDO_CLIENTE" | "OFERTA_PROVEEDOR" | "OTRO",
  "partyName": "nombre del cliente (si es pedido) o proveedor (si es oferta)",
  "summary": "resumen corto en español en 1 línea",
  "items": [
    { "variety": "ROSAS", "color": "BLANCO", "lengthCm": 70, "bunches": 24, "boxes": 2, "priceUsd": 0 }
  ]
}
Solo devuelve el JSON, sin texto extra.
Mensaje:
"""${rawText}"""`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_KEY}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.1,
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini HTTP ${res.status}: ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
  const parsed = JSON.parse(text) as Partial<ParsedMessage>;
  const kind =
    forcedKind ??
    (parsed.kind === 'PEDIDO_CLIENTE' || parsed.kind === 'OFERTA_PROVEEDOR'
      ? parsed.kind
      : 'OTRO');

  return {
    kind,
    partyName: String(parsed.partyName ?? senderName),
    summary: String(parsed.summary ?? 'Mensaje recibido'),
    items: Array.isArray(parsed.items)
      ? parsed.items.map((it) => ({
          variety: String(it.variety ?? 'FLOR'),
          color: String(it.color ?? 'BLANCO').toUpperCase(),
          lengthCm: Number(it.lengthCm) || 70,
          bunches: Math.max(0, Math.round(Number(it.bunches) || 0)),
          boxes: it.boxes ? Number(it.boxes) : undefined,
          priceUsd: it.priceUsd ? Number(it.priceUsd) : undefined,
        }))
      : [],
  };
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('OK', { status: 200 });

  try {
    const reqUrl = new URL(req.url);
    const botId = reqUrl.searchParams.get('bot');
    const secretParam = reqUrl.searchParams.get('secret') ?? '';

    let botToken = GLOBAL_BOT_TOKEN;
    let dedicatedLicenseId: string | null = null;

    if (botId) {
      const { data: botRow } = await supabase
        .from('telegram_bots')
        .select('license_id, bot_token, webhook_secret, is_active')
        .eq('id', botId)
        .maybeSingle();

      if (!botRow || !botRow.is_active || botRow.webhook_secret !== secretParam) {
        return new Response('Forbidden', { status: 403 });
      }
      botToken = botRow.bot_token;
      dedicatedLicenseId = botRow.license_id;
    }

    const update = await req.json();
    const message = update?.message ?? update?.edited_message;
    const chatId: number | undefined = message?.chat?.id;
    const rawText: string = String(message?.text ?? '').trim();
    if (!chatId || !rawText) return new Response('OK', { status: 200 });

    const senderName =
      [message?.from?.first_name, message?.from?.last_name].filter(Boolean).join(' ') ||
      message?.from?.username ||
      'Usuario Telegram';
    const chatTitle = String(message?.chat?.title ?? senderName);
    const username = String(message?.from?.username ?? '');

    let licenseId = dedicatedLicenseId;
    let contactRole = 'PROVEEDOR';
    let contactName = senderName;

    if (dedicatedLicenseId) {
      // Auto-registrar nuevos chats como PROVEEDOR por defecto
      await supabase.from('telegram_links').upsert(
        {
          license_id: dedicatedLicenseId,
          chat_id: chatId,
          chat_title: chatTitle,
          username,
          contact_role: 'PROVEEDOR',
          contact_name: senderName,
          is_active: true,
        },
        { onConflict: 'license_id,chat_id', ignoreDuplicates: true }
      );

      const { data: linkRow } = await supabase
        .from('telegram_links')
        .select('contact_role, contact_name')
        .eq('license_id', dedicatedLicenseId)
        .eq('chat_id', chatId)
        .maybeSingle();

      if (linkRow) {
        contactRole = String(linkRow.contact_role || 'PROVEEDOR');
        contactName = String(linkRow.contact_name || senderName);
      }

      if (rawText.startsWith('/start')) {
        await sendTelegram(
          botToken,
          chatId,
          '¡Hola! Estás conectado al bot de Floreli Coordinación.\n\n• Si eres proveedor, envía directamente tu oferta de flor (colores, bonches y medida).\n• Si eres el jefe de pedidos, escribe /estado o "¿qué falta?" para ver el informe en vivo.'
        );
        return new Response('OK', { status: 200 });
      }
    } else {
      if (rawText.startsWith('/start')) {
        await sendTelegram(
          botToken,
          chatId,
          '¡Hola! Soy el bot de Floreli Coordinación.\nEnvía /vincular XXXX-XXXX-XXXX-XXXX para conectar este chat.'
        );
        return new Response('OK', { status: 200 });
      }
      if (rawText.toLowerCase().startsWith('/vincular')) {
        const code = rawText.replace(/^\/vincular\s*/i, '').trim().toUpperCase();
        const { data: lic } = await supabase
          .from('licenses')
          .select('id, customer_name, status, expires_at')
          .eq('code', code)
          .maybeSingle();
        if (
          !lic ||
          lic.status === 'revoked' ||
          (lic.expires_at && new Date(lic.expires_at).getTime() < Date.now())
        ) {
          await sendTelegram(botToken, chatId, '❌ Código inválido, revocado o vencido.');
          return new Response('OK', { status: 200 });
        }
        await supabase.from('telegram_links').upsert(
          {
            license_id: lic.id,
            chat_id: chatId,
            chat_title: chatTitle,
            username,
            contact_role: 'PROVEEDOR',
            contact_name: senderName,
            is_active: true,
          },
          { onConflict: 'license_id,chat_id' }
        );
        await sendTelegram(botToken, chatId, `✅ Chat vinculado a "${lic.customer_name || code}".`);
        return new Response('OK', { status: 200 });
      }
      const { data: link } = await supabase
        .from('telegram_links')
        .select('license_id, contact_role, contact_name')
        .eq('chat_id', chatId)
        .eq('is_active', true)
        .order('linked_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!link) {
        await sendTelegram(botToken, chatId, 'Envía /vincular XXXX-XXXX-XXXX-XXXX primero.');
        return new Response('OK', { status: 200 });
      }
      licenseId = link.license_id;
      contactRole = String(link.contact_role || 'PROVEEDOR');
      contactName = String(link.contact_name || senderName);
    }

    // ─── Si es el JEFE (OWNER) pidiendo informe / estado de coordinación ───
    if (contactRole === 'OWNER' && isStatusQuery(rawText)) {
      const { data: snap } = await supabase
        .from('coordination_snapshots')
        .select('summary_text, updated_at')
        .eq('license_id', licenseId)
        .maybeSingle();

      const reply = snap?.summary_text
        ? snap.summary_text
        : '📊 Aún no hay datos de coordinación sincronizados hoy. Abre Floreli Coordinación para actualizar el estado.';

      await sendTelegram(botToken, chatId, reply);
      await supabase.from('telegram_messages').insert({
        license_id: licenseId,
        chat_id: chatId,
        direction: 'out',
        sender_name: 'Informe automático',
        raw_text: reply,
        kind: 'OTRO',
        status: 'sent',
      });
      return new Response('OK', { status: 200 });
    }

    // Regla automática por rol: OWNER => PEDIDO_CLIENTE, demás => OFERTA_PROVEEDOR
    const forcedKind: 'PEDIDO_CLIENTE' | 'OFERTA_PROVEEDOR' =
      contactRole === 'OWNER' ? 'PEDIDO_CLIENTE' : 'OFERTA_PROVEEDOR';

    let parsed: ParsedMessage;
    let status: 'pending' | 'error' = 'pending';
    let errorText = '';

    try {
      parsed = await parseWithGemini(rawText, forcedKind, contactName);
    } catch (err) {
      parsed = { kind: forcedKind, partyName: contactName, summary: rawText.slice(0, 120), items: [] };
      status = 'error';
      errorText = err instanceof Error ? err.message : String(err);
    }

    await supabase.from('telegram_messages').insert({
      license_id: licenseId,
      chat_id: chatId,
      direction: 'in',
      sender_name: contactName,
      raw_text: rawText,
      kind: parsed.kind,
      parsed_json: parsed,
      status,
      error_text: errorText,
    });

    const label = parsed.kind === 'PEDIDO_CLIENTE' ? 'Pedido de cliente' : 'Oferta de proveedor';
    const itemsPreview =
      parsed.items.length > 0
        ? '\n' +
          parsed.items
            .slice(0, 6)
            .map((i) => `• ${i.color} ${i.lengthCm}cm: ${i.bunches} bch`)
            .join('\n')
        : '';

    await sendTelegram(
      botToken,
      chatId,
      status === 'error'
        ? '📩 Mensaje guardado (la IA no pudo analizarlo en este momento).'
        : `✅ ${label} recibido (${parsed.partyName || contactName}): ${parsed.summary}${itemsPreview}`
    );

    return new Response('OK', { status: 200 });
  } catch (err) {
    console.error('telegram-webhook error:', err);
    return new Response('OK', { status: 200 });
  }
});
