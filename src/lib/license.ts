import { supabase } from './supabase/client';

const KEY_CODE = 'florcoord_license_code';
const KEY_DEVICE = 'florcoord_device_id';
const KEY_LAST_OK = 'florcoord_license_last_ok';
const KEY_NAME = 'florcoord_license_customer';
const OFFLINE_GRACE_MS = 7 * 24 * 60 * 60 * 1000; // 7 días sin internet

export const APP_VERSION = '1.0.0';

/** El candado de licencia solo se exige si se compila con NEXT_PUBLIC_REQUIRE_LICENSE=true. */
export const LICENSE_REQUIRED = process.env.NEXT_PUBLIC_REQUIRE_LICENSE === 'true';

export function getDeviceId(): string {
  let id = localStorage.getItem(KEY_DEVICE);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(KEY_DEVICE, id);
  }
  return id;
}

export function getStoredCode(): string | null {
  return localStorage.getItem(KEY_CODE);
}

export function getStoredCustomer(): string {
  return localStorage.getItem(KEY_NAME) ?? '';
}

/** Cierra la sesión de la licencia en este equipo (conserva device_id para volver a entrar con el mismo código). */
export function clearStoredLicense(): void {
  localStorage.removeItem(KEY_CODE);
  localStorage.removeItem(KEY_NAME);
  localStorage.removeItem(KEY_LAST_OK);
}

function deviceLabel(): string {
  const ua = navigator.userAgent;
  const os = /Mac/i.test(ua) ? 'macOS' : /Win/i.test(ua) ? 'Windows' : /Linux/i.test(ua) ? 'Linux' : 'Otro';
  return `${os} · ${location.hostname || 'app'}`;
}

function platform(): string {
  return /Mac/i.test(navigator.userAgent) ? 'macos' : /Win/i.test(navigator.userAgent) ? 'windows' : 'otro';
}

export function normalizeCode(raw: string): string {
  const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
  return clean.match(/.{1,4}/g)?.join('-') ?? '';
}

export async function activateWithCode(rawCode: string): Promise<{ customer: string }> {
  const code = normalizeCode(rawCode);
  const { data, error } = await supabase.rpc('activate_license', {
    p_code: code,
    p_device_id: getDeviceId(),
    p_label: deviceLabel(),
    p_platform: platform(),
    p_version: APP_VERSION,
  });
  if (error) throw new Error(error.message);
  const customer = (data as { customer_name?: string })?.customer_name ?? '';
  localStorage.setItem(KEY_CODE, code);
  localStorage.setItem(KEY_NAME, customer);
  localStorage.setItem(KEY_LAST_OK, String(Date.now()));
  return { customer };
}

export type LicenseState = 'valid' | 'invalid' | 'none';

/** Verifica la licencia guardada. Sin internet, tolera hasta 7 días desde la última verificación. */
export async function checkStoredLicense(): Promise<LicenseState> {
  const code = getStoredCode();
  if (!code) return 'none';
  try {
    const { data, error } = await supabase.rpc('license_ping', {
      p_code: code,
      p_device_id: getDeviceId(),
      p_version: APP_VERSION,
    });
    if (error) throw error;
    if ((data as { valid?: boolean })?.valid) {
      localStorage.setItem(KEY_LAST_OK, String(Date.now()));
      const cname = (data as { customer_name?: string })?.customer_name;
      if (cname) localStorage.setItem(KEY_NAME, cname);
      return 'valid';
    }
    localStorage.removeItem(KEY_CODE);
    return 'invalid';
  } catch {
    const last = Number(localStorage.getItem(KEY_LAST_OK) ?? 0);
    return Date.now() - last < OFFLINE_GRACE_MS ? 'valid' : 'invalid';
  }
}
