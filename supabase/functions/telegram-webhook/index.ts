// Supabase Edge Function: telegram-webhook (v4)
// - Bot propio por empresa (?bot=<id>&secret=<secret>)
// - Detecta fecha exacta (HOY vs MAÑANA en hora Ecuador UTC-5)
// - Detecta respuestas SÍ / NO de proveedores ante preguntas de colores faltantes
// - Regla por rol:
//     * OWNER (Jefe de pedidos): informes en vivo (/estado, "que falta") u órdenes de clientes
//     * Demás chats: PROVEEDOR (ofertas o respuestas SÍ/NO)
// - Gemini usa los 12 colores exactos y cajas de Floreli Coordinación.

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

function getEcuadorDates(): { today: string; tomorrow: string } {
  const nowEc = new Date(Date.now() - 5 * 3600 * 1000);
  const today = nowEc.toISOString().slice(0, 10);
  const tom = new Date(nowEc.getTime() + 24 * 3600 * 1000).toISOString().slice(0, 10);
  return { today, tomorrow: tom };
}

type MsgKind = 'PEDIDO_CLIENTE' | 'OFERTA_PROVEEDOR' | 'RESPUESTA_SI' | 'RESPUESTA_NO' | 'OTRO';

interface ParsedMessage {
  kind: MsgKind;
  partyName: string;
  targetDate: string; // YYYY-MM-DD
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
  isOwner: boolean,
  senderName: string,
  today: string,
  tomorrow: string
): Promise<ParsedMessage> {
  if (!GEMINI_KEY) {
    return {
      kind: isOwner ? 'PEDIDO_CLIENTE' : 'OFERTA_PROVEEDOR',
      partyName: senderName,
      targetDate: today,
      summary: 'GEMINI_API_KEY no configurada',
      items: [],
    };
  }

  const roleHint = isOwner
    ? 'Este mensaje viene del JEFE DE PEDIDOS: clasifícalo como "PEDIDO_CLIENTE".'
    : `Este mensaje viene del PROVEEDOR "${senderName}":
- Si ofrece flor normalmente -> "OFERTA_PROVEEDOR".
- Si responde afirmativamente a un pedido extra (ej. "sí tengo 10 blanco más", "claro te mando 5 morado") -> "RESPUESTA_SI" (incluye las cantidades extra en items).
- Si responde negativamente (ej. "no tengo más", "ya no me queda", "solo eso", "no") -> "RESPUESTA_NO" (items vacío).`;

  const prompt = `Eres el asistente de Floreli Coordinación (software florícola de Ecuador).
Fecha de HOY: ${today}. Fecha de MAÑANA: ${tomorrow}.
${roleHint}

Reglas:
- Si el mensaje dice "para mañana", "mañana tengo", "mañana necesito" -> targetDate = "${tomorrow}". Si no menciona otro día -> targetDate = "${today}".
- Colores válidos EXACTOS (mapea cualquier sinónimo o error de escritura a uno de estos 12):
  BLANCO, MORADO, LAVENDER, FUXIA, ROSADO, AMARILLO, APRICO, REDISH, RUBI, BEBE, MAUVE, BICOLOR
  ("blando"->"BLANCO", "fucsia"->"FUXIA", "lila/lavanda"->"LAVENDER", "apricot/durazno"->"APRICO", "rojo"->"REDISH").
- Conversiones a BONCHES (devuelve siempre "bunches" en bonches totales):
  * 1 HB / media caja / tabaco = 18 bonches
  * 1 QB / cuarto = 12 bonches
  * 1 octavo = 8 bonches
- Medidas válidas en cm: 60, 65 o 70 (si no dice, usa 70).

Devuelve JSON estricto:
{
  "kind": "PEDIDO_CLIENTE" | "OFERTA_PROVEEDOR" | "RESPUESTA_SI" | "RESPUESTA_NO" | "OTRO",
  "partyName": "nombre del cliente (si es pedido) o proveedor (si es oferta/respuesta)",
  "targetDate": "${today}",
  "summary": "resumen corto en español (1 línea)",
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

  const validKinds: MsgKind[] = [
    'PEDIDO_CLIENTE',
    'OFERTA_PROVEEDOR',
    'RESPUESTA_SI',
    'RESPUESTA_NO',
    'OTRO',
  ];
  let kind: MsgKind = validKinds.includes(parsed.kind as MsgKind)
    ? (parsed.kind as MsgKind)
    : isOwner
    ? 'PEDIDO_CLIENTE'
    : 'OFERTA_PROVEEDOR';
  if (isOwner) kind = 'PEDIDO_CLIENTE';

  const targetDate =
    typeof parsed.targetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.targetDate)
      ? parsed.targetDate
      : today;

  return {
    kind,
    partyName: String(parsed.partyName || senderName),
    targetDate,
    summary: String(parsed.summary || 'Mensaje recibido'),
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
          '¡Hola! Estás conectado al bot de Floreli Coordinación.\n\n• Si eres proveedor, envía directamente tu oferta de flor (indica si es para hoy o para mañana).\n• Si eres el jefe de pedidos, escribe /estado o "¿qué falta?" para ver el informe en vivo.'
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

    // Jefe pidiendo estado
    if (contactRole === 'OWNER' && isStatusQuery(rawText)) {
      const { data: snap } = await supabase
        .from('coordination_snapshots')
        .select('summary_text')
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

    const { today, tomorrow } = getEcuadorDates();
    const isOwner = contactRole === 'OWNER';

    let parsed: ParsedMessage;
    let status: 'pending' | 'applied' | 'error' = 'pending';
    let errorText = '';

    try {
      parsed = await parseWithGemini(rawText, isOwner, contactName, today, tomorrow);
      if (parsed.kind === 'RESPUESTA_NO') status = 'applied';
    } catch (err) {
      parsed = {
        kind: isOwner ? 'PEDIDO_CLIENTE' : 'OFERTA_PROVEEDOR',
        partyName: contactName,
        targetDate: today,
        summary: rawText.slice(0, 120),
        items: [],
      };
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
      target_date: parsed.targetDate,
      parsed_json: parsed,
      status,
      error_text: errorText,
    });

    const isTomorrow = parsed.targetDate === tomorrow;
    const dateNote = isTomorrow ? ` (programado para MAÑANA ${parsed.targetDate})` : '';
    const itemsPreview =
      parsed.items.length > 0
        ? '\n' +
          parsed.items
            .slice(0, 6)
            .map((i) => `• ${i.color} ${i.lengthCm}cm: ${i.bunches} bch`)
            .join('\n')
        : '';

    let replyText = '';
    if (status === 'error') {
      replyText = '📩 Mensaje guardado (la IA no pudo analizarlo en este momento).';
    } else if (parsed.kind === 'RESPUESTA_NO') {
      replyText = `👍 Entendido ${contactName}, gracias por avisar. Mantenemos solo lo ya coordinado.`;
    } else if (parsed.kind === 'RESPUESTA_SI') {
      replyText = `✅ ¡Excelente ${contactName}! Sumamos tu disponibilidad adicional${dateNote}:${itemsPreview}`;
    } else if (parsed.kind === 'PEDIDO_CLIENTE') {
      replyText = `✅ Pedido recibido${dateNote} (${parsed.partyName}): ${parsed.summary}${itemsPreview}`;
    } else {
      replyText = `✅ Oferta recibida${dateNote} (${parsed.partyName}): ${parsed.summary}${itemsPreview}\nTe confirmaremos en cuanto se coordine para traer antes del mediodía.`;
    }

    await sendTelegram(botToken, chatId, replyText);
    return new Response('OK', { status: 200 });
  } catch (err) {
    console.error('telegram-webhook error:', err);
    return new Response('OK', { status: 200 });
  }
});
