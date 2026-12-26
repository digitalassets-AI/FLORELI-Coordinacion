import { createClient, type SupabaseClient, type Provider } from '@supabase/supabase-js';
import type { AppRole } from '../../types/florcoord';

const envUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
const supabaseUrl =
  envUrl && (envUrl.startsWith('https://') || envUrl.startsWith('http://'))
    ? envUrl
    : 'https://yggbhjfxjrrwtvunxxei.supabase.co';
const supabaseAnonKey =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
  'sb_publishable__IskFVs8udoHl5cokg2krg_nHW5BtNv';

export const isSupabaseConfigured = Boolean(
  supabaseUrl &&
    supabaseAnonKey &&
    !supabaseUrl.includes('tu-proyecto-id') &&
    supabaseUrl.startsWith('https://')
);

/**
 * Cliente singleton de Supabase configurado para Tauri v2 + Next.js (Static Export)
 * conectado al proyecto FLORELI-Coordinacion (yggbhjfxjrrwtvunxxei).
 */
export const supabase: SupabaseClient = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: isSupabaseConfigured,
    detectSessionInUrl: isSupabaseConfigured,
    flowType: 'pkce',
    storageKey: 'florcoord_erp_auth_token',
  },
  realtime: {
    params: {
      eventsPerSecond: 20,
    },
  },
});

export type SupportedOAuthProvider = Extract<Provider, 'google' | 'facebook' | 'apple'>;

export interface OAuthSignInOptions {
  provider: SupportedOAuthProvider;
  redirectTo?: string;
}

/**
 * Dispara el flujo de autenticación OAuth con proveedor externo (Google / Facebook).
 * Compatible con deeplinks nativos en Tauri v2 o URL de callback local.
 */
export async function signInWithOAuthProvider({
  provider,
  redirectTo,
}: OAuthSignInOptions): Promise<{ url: string | null }> {
  const callbackUrl =
    redirectTo ??
    (typeof window !== 'undefined'
      ? `${window.location.origin}/auth/callback`
      : undefined);

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo: callbackUrl,
      queryParams:
        provider === 'google'
          ? {
              access_type: 'offline',
              prompt: 'consent',
            }
          : undefined,
    },
  });

  if (error) {
    throw new Error(`[FlorCoord OAuth] Error al iniciar sesión con ${provider}: ${error.message}`);
  }

  return { url: data.url ?? null };
}

/**
 * Intercambia el código PKCE devuelto por el proveedor OAuth por una sesión válida.
 */
export async function exchangeOAuthCodeForSession(authCode: string) {
  const { data, error } = await supabase.auth.exchangeCodeForSession(authCode);
  if (error) {
    throw new Error(`[FlorCoord OAuth] Error al validar el código de sesión: ${error.message}`);
  }
  return data.session;
}

/**
 * Verificación Zero-Trust del rol del operador:
 * NUNCA lee user_metadata ni app_metadata del cliente; consulta directamente
 * la tabla protegida por RLS `public.user_roles` en PostgreSQL.
 */
export async function fetchVerifiedServerRole(): Promise<{
  userId: string;
  email: string;
  fullName: string;
  role: AppRole;
  isActive: boolean;
} | null> {
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return null;
  }

  const { data: roleRecord, error: roleError } = await supabase
    .from('user_roles')
    .select('user_id, email, full_name, role, is_active')
    .eq('user_id', user.id)
    .single();

  if (roleError || !roleRecord || !roleRecord.is_active) {
    return null;
  }

  return {
    userId: roleRecord.user_id,
    email: roleRecord.email,
    fullName: roleRecord.full_name,
    role: roleRecord.role as AppRole,
    isActive: roleRecord.is_active,
  };
}

/**
 * Cierra la sesión activa de forma segura.
 */
export async function signOutOperator(): Promise<void> {
  const { error } = await supabase.auth.signOut();
  if (error) {
    throw new Error(`[FlorCoord Auth] Error al cerrar sesión: ${error.message}`);
  }
}
