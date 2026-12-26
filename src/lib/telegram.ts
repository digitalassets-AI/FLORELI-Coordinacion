import { supabase } from './supabase/client';
import { getDeviceId, getStoredCode } from './license';

export interface TelegramParsedItem {
  variety: string;
  color?: string;
  lengthCm?: number;
  bunches?: number;
  boxes?: number;
  priceUsd?: number;
}

export interface TelegramMessageRow {
  id: string;
  license_id: string;
  chat_id: number;
  direction: 'in' | 'out';
  sender_name: string;
  raw_text: string;
  kind: 'PEDIDO_CLIENTE' | 'OFERTA_PROVEEDOR' | 'OTRO';
  parsed_json: {
    kind?: string;
    partyName?: string;
    summary?: string;
    items?: TelegramParsedItem[];
  } | null;
  status: 'pending' | 'applied' | 'ignored' | 'sent' | 'error';
  error_text: string;
  created_at: string;
}

export async function fetchTelegramInbox(limit = 50): Promise<TelegramMessageRow[]> {
  const code = getStoredCode();
  if (!code) throw new Error('Activa tu licencia primero para leer mensajes de Telegram.');
  const { data, error } = await supabase.rpc('get_telegram_messages', {
    p_code: code,
    p_device_id: getDeviceId(),
    p_limit: limit,
  });
  if (error) throw new Error(error.message);
  return (data as TelegramMessageRow[]) ?? [];
}

export async function updateTelegramMessageStatus(
  messageId: string,
  status: 'applied' | 'ignored' | 'pending'
): Promise<void> {
  const code = getStoredCode();
  if (!code) throw new Error('Licencia no activada.');
  const { error } = await supabase.rpc('mark_telegram_message', {
    p_code: code,
    p_device_id: getDeviceId(),
    p_message_id: messageId,
    p_status: status,
  });
  if (error) throw new Error(error.message);
}

export async function sendTelegramMessage(text: string, chatId?: number): Promise<{ sent: number }> {
  const code = getStoredCode();
  if (!code) throw new Error('Activa tu licencia primero para enviar mensajes por Telegram.');
  const { data, error } = await supabase.functions.invoke('telegram-send', {
    body: { code, deviceId: getDeviceId(), text, chatId },
  });
  if (error) throw new Error(error.message);
  return (data as { sent: number }) ?? { sent: 0 };
}
