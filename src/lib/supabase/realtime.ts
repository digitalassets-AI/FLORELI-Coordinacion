import type { RealtimeChannel, RealtimePostgresChangesPayload } from '@supabase/supabase-js';
import { supabase, isSupabaseConfigured } from './client';

export type FlorCoordRealtimeTable =
  | 'configuracion_estado'
  | 'proveedores'
  | 'clientes'
  | 'recepciones_lotes'
  | 'verificaciones_fisicas'
  | 'coordinaciones'
  | 'pedidos_despachados'
  | 'periodos_precios'
  | 'bitacora_auditoria';

export type RealtimeEventType = 'INSERT' | 'UPDATE' | 'DELETE';

export interface FlorCoordRealtimeChange<T extends Record<string, unknown> = Record<string, unknown>> {
  table: FlorCoordRealtimeTable;
  eventType: RealtimeEventType;
  newRecord: T | null;
  oldRecord: Partial<T> | null;
  commitTimestamp: string;
}

export interface FlorCoordRealtimeCallbacks {
  onTableChange: (change: FlorCoordRealtimeChange) => void;
  onStatusChange?: (status: 'SUBSCRIBED' | 'TIMED_OUT' | 'CLOSED' | 'CHANNEL_ERROR') => void;
}

const OPERATIONAL_TABLES: readonly FlorCoordRealtimeTable[] = [
  'configuracion_estado',
  'proveedores',
  'clientes',
  'recepciones_lotes',
  'verificaciones_fisicas',
  'coordinaciones',
  'pedidos_despachados',
  'periodos_precios',
  'bitacora_auditoria',
] as const;

/**
 * Suscribe el cliente de escritorio a cambios en tiempo real (INSERT, UPDATE, DELETE)
 * sobre todas las tablas operativas de FlorCoord ERP mediante canales WebSockets de Supabase.
 * Si Supabase aún no está configurado en `.env.local`, opera en modo Offline-First sin errores.
 */
export function subscribeToFlorCoordRealtime(
  callbacks: FlorCoordRealtimeCallbacks
): () => Promise<void> {
  if (!isSupabaseConfigured) {
    callbacks.onStatusChange?.('CLOSED');
    return async () => {};
  }

  const channel: RealtimeChannel = supabase.channel('florcoord-erp-realtime-sync');

  for (const table of OPERATIONAL_TABLES) {
    channel.on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table,
      },
      (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => {
        callbacks.onTableChange({
          table,
          eventType: payload.eventType as RealtimeEventType,
          newRecord:
            payload.eventType === 'INSERT' || payload.eventType === 'UPDATE'
              ? payload.new
              : null,
          oldRecord:
            payload.eventType === 'UPDATE' || payload.eventType === 'DELETE'
              ? payload.old
              : null,
          commitTimestamp: payload.commit_timestamp,
        });
      }
    );
  }

  channel.subscribe((status) => {
    if (callbacks.onStatusChange) {
      callbacks.onStatusChange(status);
    }
  });

  return async () => {
    await supabase.removeChannel(channel);
  };
}

/**
 * Utilidad inmutable para reconciliar en memoria una lista de registros
 * cuando llega un evento WebSocket (INSERT, UPDATE o DELETE).
 */
export function applyRealtimeMutationToList<T extends { id: string }>(
  currentList: readonly T[],
  eventType: RealtimeEventType,
  newRecord: T | null,
  oldRecord: Partial<T> | null
): T[] {
  if (eventType === 'INSERT' && newRecord) {
    const exists = currentList.some((item) => item.id === newRecord.id);
    if (exists) {
      return currentList.map((item) => (item.id === newRecord.id ? newRecord : item));
    }
    return [newRecord, ...currentList];
  }

  if (eventType === 'UPDATE' && newRecord) {
    return currentList.map((item) => (item.id === newRecord.id ? newRecord : item));
  }

  if (eventType === 'DELETE' && oldRecord?.id) {
    return currentList.filter((item) => item.id !== oldRecord.id);
  }

  return [...currentList];
}
