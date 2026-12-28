import { supabase } from './supabase/client';
import { getDeviceId, getStoredCode } from './license';

export interface TelegramBotStatus {
  connected: boolean;
  botUsername?: string;
  botName?: string;
  updatedAt?: string;
}

export interface TelegramLinkRow {
  id: string;
  license_id: string;
  chat_id: number;
  chat_title: string;
  username: string;
  contact_role: 'PENDIENTE' | 'CLIENTE' | 'PROVEEDOR' | 'OWNER';
  contact_name: string;
  is_active: boolean;
  linked_at: string;
}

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
  kind:
    | 'PEDIDO_CLIENTE'
    | 'OFERTA_PROVEEDOR'
    | 'RESPUESTA_SI'
    | 'RESPUESTA_NO'
    | 'AGREGAR_CLIENTE'
    | 'AGREGAR_PROVEEDOR'
    | 'AGREGAR_EXTRA_PROVEEDOR'
    | 'INSTRUCCION_JEFE'
    | 'OTRO';
  target_date?: string;
  parsed_json: {
    kind?: string;
    partyName?: string;
    targetDate?: string;
    summary?: string;
    isOwner?: boolean;
    bossAction?: 'MOVER_MANANA' | 'NO_COORDINAR' | 'AVISO';
    items?: TelegramParsedItem[];
  } | null;
  status: 'pending' | 'applied' | 'ignored' | 'sent' | 'error';
  error_text: string;
  created_at: string;
}

export async function connectMyTelegramBot(
  botToken: string
): Promise<{ ok: boolean; botUsername: string; botName: string }> {
  const code = getStoredCode();
  if (!code) throw new Error('Activa tu licencia primero antes de conectar tu bot de Telegram.');
  const { data, error } = await supabase.functions.invoke('telegram-connect', {
    body: { code, deviceId: getDeviceId(), botToken: botToken.trim() },
  });
  if (error) throw new Error(error.message);
  const parsed = data as { ok?: boolean; botUsername?: string; botName?: string; error?: string };
  if (parsed?.error) throw new Error(parsed.error);
  return {
    ok: Boolean(parsed?.ok),
    botUsername: parsed?.botUsername ?? '',
    botName: parsed?.botName ?? '',
  };
}

export async function getMyTelegramBotStatus(): Promise<TelegramBotStatus> {
  const code = getStoredCode();
  if (!code) return { connected: false };
  const { data, error } = await supabase.rpc('get_my_telegram_bot', {
    p_code: code,
    p_device_id: getDeviceId(),
  });
  if (error) return { connected: false };
  return (data as TelegramBotStatus) ?? { connected: false };
}

export async function fetchMyTelegramLinks(): Promise<TelegramLinkRow[]> {
  const code = getStoredCode();
  if (!code) return [];
  const { data, error } = await supabase.rpc('get_my_telegram_links', {
    p_code: code,
    p_device_id: getDeviceId(),
  });
  if (error) throw new Error(error.message);
  return (data as TelegramLinkRow[]) ?? [];
}

export async function updateMyTelegramLink(
  chatId: number,
  role: 'PENDIENTE' | 'CLIENTE' | 'PROVEEDOR' | 'OWNER',
  name: string
): Promise<void> {
  const code = getStoredCode();
  if (!code) throw new Error('Licencia no activada.');
  const { error } = await supabase.rpc('update_my_telegram_link', {
    p_code: code,
    p_device_id: getDeviceId(),
    p_chat_id: chatId,
    p_role: role,
    p_name: name,
  });
  if (error) throw new Error(error.message);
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

export async function syncCoordinationSnapshot(params: {
  operationDate: string;
  summaryText: string;
  missingByColor: Record<string, number>;
  totalDemand: number;
  totalSupply: number;
  totalAssigned: number;
  totalMissing: number;
  autoHourlyEnabled?: boolean;
}): Promise<void> {
  const code = getStoredCode();
  if (!code) return;
  await supabase.rpc('sync_coordination_snapshot', {
    p_code: code,
    p_device_id: getDeviceId(),
    p_operation_date: params.operationDate,
    p_summary_text: params.summaryText,
    p_missing_by_color: params.missingByColor,
    p_total_demand: params.totalDemand,
    p_total_supply: params.totalSupply,
    p_total_assigned: params.totalAssigned,
    p_total_missing: params.totalMissing,
    p_auto_hourly_enabled: params.autoHourlyEnabled ?? true,
  });
}

export async function sendOwnerReportNow(): Promise<{ sent: number }> {
  const code = getStoredCode();
  if (!code) throw new Error('Activa tu licencia primero.');
  const { data, error } = await supabase.functions.invoke('telegram-hourly-report', {
    body: { code, deviceId: getDeviceId() },
  });
  if (error) throw new Error(error.message);
  const parsed = data as { sent?: number; error?: string };
  if (parsed?.error) throw new Error(parsed.error);
  return { sent: parsed?.sent ?? 0 };
}

export async function triggerMissingFlowersFollowup(): Promise<{ sent: number; message: string }> {
  const code = getStoredCode();
  if (!code) throw new Error('Activa tu licencia primero.');
  const { data, error } = await supabase.functions.invoke('telegram-auto-followup', {
    body: { code, deviceId: getDeviceId() },
  });
  if (error) throw new Error(error.message);
  const parsed = data as { sent?: number; message?: string; error?: string };
  if (parsed?.error) throw new Error(parsed.error);
  return {
    sent: parsed?.sent ?? 0,
    message: parsed?.message ?? `Solicitud enviada a ${parsed?.sent ?? 0} proveedor(es).`,
  };
}
