import { supabase } from './supabase/client';
import { getDeviceId, getStoredCode } from './license';

export interface CompressedBackupResult {
  b64: string;
  originalBytes: number;
  compressedBytes: number;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** Comprime un objeto JSON usando gzip nativo del navegador (sin dependencias extra). */
export async function compressJsonToGzipBase64(payload: unknown): Promise<CompressedBackupResult> {
  const json = JSON.stringify(payload);
  const rawBytes = new TextEncoder().encode(json);

  if (typeof CompressionStream === 'undefined') {
    throw new Error('Tu navegador no soporta compresión gzip (CompressionStream).');
  }

  const cs = new CompressionStream('gzip');
  const writer = cs.writable.getWriter();
  await writer.write(rawBytes);
  await writer.close();

  const buf = await new Response(cs.readable).arrayBuffer();
  const compressed = new Uint8Array(buf);

  return {
    b64: bytesToBase64(compressed),
    originalBytes: rawBytes.byteLength,
    compressedBytes: compressed.byteLength,
  };
}

/** Descomprime una cadena base64 gzip a texto JSON. */
export async function decompressGzipBase64ToText(b64: string): Promise<string> {
  const compressed = base64ToBytes(b64);
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Tu navegador no soporta descompresión gzip (DecompressionStream).');
  }

  const ds = new DecompressionStream('gzip');
  const writer = ds.writable.getWriter();
  await writer.write(compressed.buffer as ArrayBuffer);
  await writer.close();

  const buf = await new Response(ds.readable).arrayBuffer();
  return new TextDecoder().decode(buf);
}

/** Convierte base64 gzip a Blob descargable (.json.gz). */
export function gzipBase64ToBlob(b64: string): Blob {
  const bytes = base64ToBytes(b64);
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'application/gzip' });
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Sube un respaldo comprimido al panel de administración usando la licencia activa. */
export async function uploadCompanyBackup(
  payload: unknown,
  companyName: string,
  note = 'Respaldo manual'
): Promise<{ originalBytes: number; compressedBytes: number }> {
  const code = getStoredCode();
  if (!code) {
    throw new Error(
      'Esta app no tiene un código de licencia activado todavía. Actívala primero o usa la descarga local .JSON.'
    );
  }
  const { b64, originalBytes, compressedBytes } = await compressJsonToGzipBase64(payload);
  const { error } = await supabase.rpc('upload_company_backup', {
    p_code: code,
    p_device_id: getDeviceId(),
    p_company_name: companyName,
    p_note: note,
    p_original_bytes: originalBytes,
    p_compressed_bytes: compressedBytes,
    p_payload_b64: b64,
  });
  if (error) throw new Error(error.message);
  return { originalBytes, compressedBytes };
}
