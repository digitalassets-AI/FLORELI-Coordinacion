// Supabase Edge Function: telegram-webhook
// Soporta un bot propio por cada empresa (?bot=<id>&secret=<secret>)
// y mantiene compatibilidad con el bot global (TELEGRAM_BOT_TOKEN).
// Analiza mensajes con Gemini y guarda el resultado aislado por license_id.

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
    color?: string;
    lengthCm?: number;
    bunches?: number;
    boxes?: number;
    priceUsd?: number;
  }>;
}

async function parseWithGemini(rawText: string): Promise<ParsedMessage> {
  if (!GEMINI_KEY) {
    return { kind: 'OTRO', partyName: '', summary: 'GEMINI_API_KEY no configurada', items: [] };
  }

  const prompt = `Eres un asistente para una finca florícola (Floreli Coordinación).
Analiza el siguiente mensaje de Telegram y extrae la información en JSON estricto con esta estructura:
{
  "kind": "PEDIDO_CLIENTE" | "OFERTA_PROVEEDOR" | "OTRO",
  "partyName": "nombre del cliente o proveedor si aparece, o cadena vacía",
  "summary": "resumen muy corto en español (1 línea)",
  "items": [
    { "variety": "variedad de flor", "color": "", "lengthCm": 60, "bunches": 0, "boxes": 0, "priceUsd": 0 }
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
    parsed.kind === 'PEDIDO_CLIENTE' || parsed.kind === 'OFERTA_PROVEEDOR'
      ? parsed.kind
      : 'OTRO';

  return {
    kind,
    partyName: String(parsed.partyName ?? ''),
    summary: String(parsed.summary ?? 'Mensaje recibido'),
    items: Array.isArray(parsed.items) ? parsed.items : [],
  };
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('OK', { status: 200 });

  try {
    const reqUrl = new URL(req.url);
    const botId = reqUrl.searchParams.get('bot');
    const secretParam = reqUrl.searchParams.get('secret') ?? '';

    // Determinar qué bot (empresa) recibió este mensaje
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

    // ─── MODO BOT PROPIO POR EMPRESA (sin mezclar datos entre empresas) ───
    let licenseId = dedicatedLicenseId;

    if (dedicatedLicenseId) {
      // Auto-vincular automáticamente el chat a ESTA empresa al escribir
      await supabase.from('telegram_links').upsert(
        {
          license_id: dedicatedLicenseId,
          chat_id: chatId,
          chat_title: chatTitle,
          username,
          is_active: true,
        },
        { onConflict: 'license_id,chat_id', ignoreDuplicates: true }
      );

      if (rawText.startsWith('/start')) {
        await sendTelegram(
          botToken,
          chatId,
          '¡Hola! Estás conectado a Floreli Coordinación.\n\nPuedes enviarme tus pedidos u ofertas directamente en texto normal, o identificarte con:\n/soy cliente TuNombre\n/soy proveedor TuNombre'
        );
        return new Response('OK', { status: 200 });
      }

      if (rawText.toLowerCase().startsWith('/soy')) {
        const rest = rawText.replace(/^\/soy\s*/i, '').trim();
        const isProv = /^prov/i.test(rest);
        const isCli = /^cli/i.test(rest);
        const role = isProv ? 'PROVEEDOR' : isCli ? 'CLIENTE' : 'PENDIENTE';
        const name = rest.replace(/^(proveedor|cliente)\s*/i, '').trim() || senderName;

        await supabase
          .from('telegram_links')
          .update({ contact_role: role, contact_name: name })
          .eq('license_id', dedicatedLicenseId)
          .eq('chat_id', chatId);

        await sendTelegram(
          botToken,
          chatId,
          `✅ Registrado como ${role === 'PROVEEDOR' ? 'Proveedor' : role === 'CLIENTE' ? 'Cliente' : 'Contacto'}: ${name}.`
        );
        return new Response('OK', { status: 200 });
      }
    } else {
      // ─── MODO BOT GLOBAL (compatibilidad) ───
      if (rawText.startsWith('/start')) {
        await sendTelegram(
          botToken,
          chatId,
          '¡Hola! Soy el bot de Floreli Coordinación.\n\nPara vincular este chat a tu empresa, envía:\n/vincular XXXX-XXXX-XXXX-XXXX'
        );
        return new Response('OK', { status: 200 });
      }

      if (rawText.toLowerCase().startsWith('/vincular')) {
        const code = rawText.replace(/^\/vincular\s*/i, '').trim().toUpperCase();
        const { data: lic, error } = await supabase
          .from('licenses')
          .select('id, customer_name, status, expires_at')
          .eq('code', code)
          .maybeSingle();

        if (
          error ||
          !lic ||
          lic.status === 'revoked' ||
          (lic.expires_at && new Date(lic.expires_at).getTime() < Date.now())
        ) {
          await sendTelegram(botToken, chatId, '❌ Código de licencia inválido, revocado o vencido.');
          return new Response('OK', { status: 200 });
        }

        await supabase.from('telegram_links').upsert(
          {
            license_id: lic.id,
            chat_id: chatId,
            chat_title: chatTitle,
            username,
            is_active: true,
          },
          { onConflict: 'license_id,chat_id' }
        );

        await sendTelegram(
          botToken,
          chatId,
          `✅ Chat vinculado a "${lic.customer_name || code}".`
        );
        return new Response('OK', { status: 200 });
      }

      const { data: link } = await supabase
        .from('telegram_links')
        .select('license_id')
        .eq('chat_id', chatId)
        .eq('is_active', true)
        .order('linked_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!link) {
        await sendTelegram(
          botToken,
          chatId,
          'Este chat aún no está vinculado. Envía:\n/vincular XXXX-XXXX-XXXX-XXXX'
        );
        return new Response('OK', { status: 200 });
      }
      licenseId = link.license_id;
    }

    // Analizar mensaje con Gemini y guardar en la bandeja de ESTA empresa
    let parsed: ParsedMessage;
    let status: 'pending' | 'error' = 'pending';
    let errorText = '';

    try {
      parsed = await parseWithGemini(rawText);
    } catch (err) {
      parsed = { kind: 'OTRO', partyName: '', summary: rawText.slice(0, 120), items: [] };
      status = 'error';
      errorText = err instanceof Error ? err.message : String(err);
    }

    await supabase.from('telegram_messages').insert({
      license_id: licenseId,
      chat_id: chatId,
      direction: 'in',
      sender_name: senderName,
      raw_text: rawText,
      kind: parsed.kind,
      parsed_json: parsed,
      status,
      error_text: errorText,
    });

    const label =
      parsed.kind === 'PEDIDO_CLIENTE'
        ? 'Pedido de cliente'
        : parsed.kind === 'OFERTA_PROVEEDOR'
        ? 'Oferta de proveedor'
        : 'Mensaje';

    await sendTelegram(
      botToken,
      chatId,
      status === 'error'
        ? '📩 Mensaje guardado (la IA no pudo analizarlo en este momento).'
        : `✅ ${label} recibido: ${parsed.summary}\n(${parsed.items.length} línea(s) detectada(s))`
    );

    return new Response('OK', { status: 200 });
  } catch (err) {
    console.error('telegram-webhook error:', err);
    return new Response('OK', { status: 200 });
  }
});
