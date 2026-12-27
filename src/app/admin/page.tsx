'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import {
  decompressGzipBase64ToText,
  formatBytes,
  gzipBase64ToBlob,
  triggerFileDownload,
} from '@/lib/backup';

interface License {
  id: string;
  code: string;
  customer_name: string;
  contact: string;
  note: string;
  status: 'available' | 'active' | 'revoked';
  max_devices: number;
  expires_at: string | null;
  created_at: string;
  activated_at: string | null;
}
interface Device {
  id: string;
  license_id: string;
  device_label: string;
  platform: string;
  app_version: string;
  first_seen: string;
  last_seen: string;
}
interface Download {
  id: string;
  license_id: string;
  downloaded_at: string;
  user_agent: string;
}
interface BackupRow {
  id: string;
  license_id: string;
  device_id: string;
  company_name: string;
  note: string;
  original_bytes: number;
  compressed_bytes: number;
  created_at: string;
}
interface TelegramLinkRow {
  id: string;
  license_id: string;
  chat_id: number;
  chat_title: string;
  username: string;
  is_active: boolean;
  linked_at: string;
}
interface TelegramMsgRow {
  id: string;
  license_id: string;
  chat_id: number;
  direction: 'in' | 'out';
  sender_name: string;
  raw_text: string;
  kind: string;
  parsed_json: { summary?: string; items?: unknown[] } | null;
  status: string;
  created_at: string;
}
interface LicenseRequestRow {
  id: string;
  company_name: string;
  contact_name: string;
  phone: string;
  email: string;
  note: string;
  status: 'pending' | 'approved' | 'rejected';
  license_id: string | null;
  created_at: string;
}
interface AiUsageRow {
  id: string;
  license_id: string;
  model: string;
  had_audio: boolean;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number;
  created_at: string;
}

type Tab =
  | 'resumen'
  | 'solicitudes'
  | 'licencias'
  | 'descargas'
  | 'dispositivos'
  | 'respaldos'
  | 'telegram'
  | 'consumo'
  | 'config';

const fmt = (d: string | null) => (d ? new Date(d).toLocaleString('es') : '—');
const card = 'bg-white border border-slate-300 rounded-xl p-4';
const input = 'border border-slate-300 rounded-lg px-3 py-2 bg-white w-full';
const btn = 'bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white font-semibold rounded-lg px-4 py-2';

export default function AdminPage() {
  const [phase, setPhase] = useState<'loading' | 'login' | 'denied' | 'ok'>('loading');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [tab, setTab] = useState<Tab>('resumen');

  const [licenses, setLicenses] = useState<License[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [downloads, setDownloads] = useState<Download[]>([]);
  const [backups, setBackups] = useState<BackupRow[]>([]);
  const [tgLinks, setTgLinks] = useState<TelegramLinkRow[]>([]);
  const [tgMsgs, setTgMsgs] = useState<TelegramMsgRow[]>([]);
  const [requests, setRequests] = useState<LicenseRequestRow[]>([]);
  const [aiUsage, setAiUsage] = useState<AiUsageRow[]>([]);
  const [supportWhatsapp, setSupportWhatsapp] = useState('0969029183');
  const [msg, setMsg] = useState('');
  const [busyBackupId, setBusyBackupId] = useState<string | null>(null);

  // Formulario de nueva licencia
  const [fCustomer, setFCustomer] = useState('');
  const [fContact, setFContact] = useState('');
  const [fNote, setFNote] = useState('');
  const [fCount, setFCount] = useState(1);
  const [fDevices, setFDevices] = useState(1);
  const [fDays, setFDays] = useState('');

  // Edición de licencia existente
  const [editId, setEditId] = useState<string | null>(null);
  const [editCustomer, setEditCustomer] = useState('');
  const [editContact, setEditContact] = useState('');
  const [editMaxDevices, setEditMaxDevices] = useState(1);
  const [editExpires, setEditExpires] = useState('');

  const loadAll = useCallback(async () => {
    const [l, d, dl, bk, tgl, tgm, rq, ai, s] = await Promise.all([
      supabase.from('licenses').select('*').order('created_at', { ascending: false }),
      supabase.from('license_devices').select('*').order('last_seen', { ascending: false }),
      supabase.from('download_log').select('*').order('downloaded_at', { ascending: false }).limit(500),
      supabase
        .from('company_backups')
        .select('id, license_id, device_id, company_name, note, original_bytes, compressed_bytes, created_at')
        .order('created_at', { ascending: false })
        .limit(500),
      supabase.from('telegram_links').select('*').order('linked_at', { ascending: false }),
      supabase.from('telegram_messages').select('*').order('created_at', { ascending: false }).limit(100),
      supabase.from('license_requests').select('*').order('created_at', { ascending: false }).limit(200),
      supabase.from('ai_usage_log').select('*').order('created_at', { ascending: false }).limit(2000),
      supabase
        .from('app_settings')
        .select('key, value')
        .in('key', ['support_whatsapp']),
    ]);
    setLicenses((l.data as License[]) ?? []);
    setDevices((d.data as Device[]) ?? []);
    setDownloads((dl.data as Download[]) ?? []);
    setBackups((bk.data as BackupRow[]) ?? []);
    setTgLinks((tgl.data as TelegramLinkRow[]) ?? []);
    setTgMsgs((tgm.data as TelegramMsgRow[]) ?? []);
    setRequests((rq.data as LicenseRequestRow[]) ?? []);
    setAiUsage((ai.data as AiUsageRow[]) ?? []);
    const settingsMap = Object.fromEntries(
      ((s.data as Array<{ key: string; value: string }> | null) ?? []).map((x) => [x.key, x.value])
    );
    setSupportWhatsapp(settingsMap.support_whatsapp || '0969029183');
  }, []);

  const checkAdmin = useCallback(async () => {
    const { data: sess } = await supabase.auth.getSession();
    if (!sess.session) return setPhase('login');
    const { data } = await supabase.rpc('is_admin');
    if (data === true) {
      setPhase('ok');
      void loadAll();
    } else setPhase('denied');
  }, [loadAll]);

  useEffect(() => {
    void checkAdmin();
  }, [checkAdmin]);

  const login = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) setLoginError(error.message);
    else void checkAdmin();
  };

  const logout = async () => {
    await supabase.auth.signOut();
    setPhase('login');
  };

  const flash = (t: string) => {
    setMsg(t);
    setTimeout(() => setMsg(''), 3500);
  };

  const createLicenses = async (e: React.FormEvent) => {
    e.preventDefault();
    const expires = fDays ? new Date(Date.now() + Number(fDays) * 86400000).toISOString() : null;
    const { data, error } = await supabase.rpc('admin_create_licenses', {
      p_count: fCount,
      p_customer: fCustomer,
      p_contact: fContact,
      p_note: fNote,
      p_max_devices: fDevices,
      p_expires: expires,
    });
    if (error) return flash(`Error: ${error.message}`);
    const codes = ((data as License[]) ?? []).map((x) => x.code).join('\n');
    if (codes) await navigator.clipboard?.writeText(codes).catch(() => undefined);
    flash(`Creadas ${fCount} licencia(s). Código(s) copiado(s) al portapapeles.`);
    setFCustomer('');
    setFContact('');
    setFNote('');
    void loadAll();
  };

  const setStatus = async (id: string, status: 'available' | 'active' | 'revoked') => {
    const { error } = await supabase.from('licenses').update({ status }).eq('id', id);
    if (error) flash(`Error: ${error.message}`);
    void loadAll();
  };

  const removeLicense = async (l: License) => {
    if (!confirm(`¿Eliminar la licencia ${l.code} y su historial?`)) return;
    const { error } = await supabase.from('licenses').delete().eq('id', l.id);
    if (error) flash(`Error: ${error.message}`);
    void loadAll();
  };

  const removeDevice = async (id: string) => {
    if (!confirm('¿Cerrar sesión en este equipo? Tendrá que volver a ingresar el código.')) return;
    await supabase.from('license_devices').delete().eq('id', id);
    flash('Sesión cerrada en ese equipo.');
    void loadAll();
  };

  const kickAllDevicesForLicense = async (l: License) => {
    if (!confirm(`¿Cerrar TODAS las sesiones abiertas de ${l.customer_name || l.code}?`)) return;
    const { error } = await supabase.from('license_devices').delete().eq('license_id', l.id);
    if (error) flash(`Error: ${error.message}`);
    else flash(`Sesiones cerradas para ${l.customer_name || l.code}.`);
    void loadAll();
  };

  const kickAllDevicesGlobal = async () => {
    if (!confirm('¿Cerrar TODAS las sesiones abiertas de TODAS las empresas ahora?')) return;
    const ids = devices.map((d) => d.id);
    if (ids.length === 0) return;
    const { error } = await supabase.from('license_devices').delete().in('id', ids);
    if (error) flash(`Error: ${error.message}`);
    else flash(`Se cerraron ${ids.length} sesión(es) abiertas.`);
    void loadAll();
  };

  const startEditLicense = (l: License) => {
    setEditId(l.id);
    setEditCustomer(l.customer_name || '');
    setEditContact(l.contact || '');
    setEditMaxDevices(l.max_devices || 1);
    setEditExpires(l.expires_at ? l.expires_at.slice(0, 10) : '');
  };

  const saveEditLicense = async (id: string) => {
    const maxDev = Math.max(1, Math.min(50, Number(editMaxDevices) || 1));
    const expiresIso = editExpires ? new Date(`${editExpires}T23:59:59Z`).toISOString() : null;
    const { error } = await supabase
      .from('licenses')
      .update({
        customer_name: editCustomer.trim(),
        contact: editContact.trim(),
        max_devices: maxDev,
        expires_at: expiresIso,
      })
      .eq('id', id);
    if (error) return flash(`Error: ${error.message}`);
    setEditId(null);
    flash('Permisos de licencia actualizados.');
    void loadAll();
  };

  const downloadBackup = async (bk: BackupRow, mode: 'json' | 'gz') => {
    setBusyBackupId(bk.id);
    try {
      const { data, error } = await supabase
        .from('company_backups')
        .select('payload_gzip_b64')
        .eq('id', bk.id)
        .single();
      if (error || !data) throw new Error(error?.message ?? 'No se pudo descargar.');
      const b64 = (data as { payload_gzip_b64: string }).payload_gzip_b64;
      const safeName = (bk.company_name || 'empresa').replace(/[^a-zA-Z0-9_-]+/g, '_');
      const stamp = bk.created_at.slice(0, 10);
      if (mode === 'gz') {
        triggerFileDownload(gzipBase64ToBlob(b64), `respaldo_${safeName}_${stamp}.json.gz`);
      } else {
        const jsonText = await decompressGzipBase64ToText(b64);
        triggerFileDownload(
          new Blob([jsonText], { type: 'application/json' }),
          `respaldo_${safeName}_${stamp}.json`
        );
      }
      flash(`Respaldo de ${bk.company_name} descargado (${mode.toUpperCase()}).`);
    } catch (err) {
      flash(`Error: ${err instanceof Error ? err.message : 'No se pudo descargar.'}`);
    } finally {
      setBusyBackupId(null);
    }
  };

  const removeBackup = async (bk: BackupRow) => {
    if (!confirm(`¿Eliminar el respaldo de ${bk.company_name} (${fmt(bk.created_at)})?`)) return;
    const { error } = await supabase.from('company_backups').delete().eq('id', bk.id);
    if (error) flash(`Error: ${error.message}`);
    void loadAll();
  };

  const approveRequest = async (r: LicenseRequestRow) => {
    const { data, error } = await supabase.rpc('admin_create_licenses', {
      p_count: 1,
      p_customer: r.company_name,
      p_contact: [r.contact_name, r.phone, r.email].filter(Boolean).join(' · '),
      p_note: r.note || 'Solicitud web',
      p_max_devices: 1,
      p_expires: null,
    });
    if (error) return flash(`Error: ${error.message}`);
    const created = ((data as License[]) ?? [])[0];
    if (created) {
      await supabase
        .from('license_requests')
        .update({ status: 'approved', license_id: created.id, resolved_at: new Date().toISOString() })
        .eq('id', r.id);
      await navigator.clipboard?.writeText(created.code).catch(() => undefined);
      flash(`Código ${created.code} creado para ${r.company_name} y copiado al portapapeles.`);
    }
    void loadAll();
  };

  const rejectRequest = async (r: LicenseRequestRow) => {
    await supabase
      .from('license_requests')
      .update({ status: 'rejected', resolved_at: new Date().toISOString() })
      .eq('id', r.id);
    flash(`Solicitud de ${r.company_name} rechazada.`);
    void loadAll();
  };

  const saveConfig = async () => {
    const now = new Date().toISOString();
    const { error } = await supabase.from('app_settings').upsert([
      { key: 'support_whatsapp', value: supportWhatsapp.trim() || '0969029183', updated_at: now },
    ]);
    flash(error ? `Error: ${error.message}` : 'Configuración guardada.');
  };

  const byId = Object.fromEntries(licenses.map((l) => [l.id, l]));
  const weekAgo = Date.now() - 7 * 86400000;
  const activeDevices = devices.filter((d) => new Date(d.last_seen).getTime() > weekAgo);
  const totalCompressedBytes = backups.reduce((acc, b) => acc + (b.compressed_bytes || 0), 0);
  const totalOriginalBytes = backups.reduce((acc, b) => acc + (b.original_bytes || 0), 0);
  const currentMonthPrefix = new Date().toISOString().slice(0, 7);
  const monthUsage = aiUsage.filter((u) => u.created_at.startsWith(currentMonthPrefix));
  const monthCostUsd = monthUsage.reduce((acc, u) => acc + Number(u.estimated_cost_usd || 0), 0);
  const totalCostUsd = aiUsage.reduce((acc, u) => acc + Number(u.estimated_cost_usd || 0), 0);

  const usageByLicense = Object.values(
    aiUsage.reduce<
      Record<
        string,
        {
          licenseId: string;
          callsMonth: number;
          callsTotal: number;
          audioCalls: number;
          tokensTotal: number;
          costMonthUsd: number;
          costTotalUsd: number;
        }
      >
    >((acc, u) => {
      const cur = acc[u.license_id] ?? {
        licenseId: u.license_id,
        callsMonth: 0,
        callsTotal: 0,
        audioCalls: 0,
        tokensTotal: 0,
        costMonthUsd: 0,
        costTotalUsd: 0,
      };
      const cost = Number(u.estimated_cost_usd || 0);
      cur.callsTotal += 1;
      if (u.had_audio) cur.audioCalls += 1;
      cur.tokensTotal += Number(u.total_tokens || 0);
      cur.costTotalUsd += cost;
      if (u.created_at.startsWith(currentMonthPrefix)) {
        cur.callsMonth += 1;
        cur.costMonthUsd += cost;
      }
      acc[u.license_id] = cur;
      return acc;
    }, {})
  ).sort((a, b) => b.costTotalUsd - a.costTotalUsd);

  if (phase === 'loading')
    return <div className="min-h-screen flex items-center justify-center text-slate-600">Cargando…</div>;

  if (phase === 'login' || phase === 'denied')
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#EEF2F6] p-6">
        <form onSubmit={login} className="max-w-sm w-full bg-[#FAF9F6] border border-slate-300 rounded-xl p-8 space-y-3">
          <h1 className="text-xl font-bold text-center">Administración</h1>
          {phase === 'denied' && (
            <p className="text-sm text-red-700 text-center">
              Esta cuenta no es administradora.{' '}
              <button type="button" className="underline" onClick={logout}>Salir</button>
            </p>
          )}
          <input className={input} type="email" placeholder="Correo" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <div className="relative">
            <input
              className={`${input} pr-16`}
              type={showPassword ? 'text' : 'password'}
              placeholder="Contraseña"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-600 underline"
            >
              {showPassword ? 'Ocultar' : 'Ver'}
            </button>
          </div>
          {loginError && <p className="text-sm text-red-700">{loginError}</p>}
          <button className={`${btn} w-full`} type="submit">Entrar</button>
        </form>
      </div>
    );

  const pendingRequests = requests.filter((r) => r.status === 'pending').length;

  const tabs: [Tab, string][] = [
    ['resumen', 'Resumen'],
    ['solicitudes', pendingRequests > 0 ? `Solicitudes (${pendingRequests})` : 'Solicitudes'],
    ['licencias', 'Licencias'],
    ['descargas', 'Descargas'],
    ['dispositivos', 'Quién lo usa'],
    ['respaldos', 'Respaldos'],
    ['telegram', 'Telegram e IA'],
    ['consumo', 'Consumo IA'],
    ['config', 'Configuración'],
  ];

  return (
    <div className="min-h-screen bg-[#EEF2F6] p-4 md:p-8">
      <div className="max-w-6xl mx-auto">
        <div className="flex items-center justify-between mb-4">
          <h1 className="text-2xl font-bold">Panel de administración — Floreli Coordinación</h1>
          <button onClick={logout} className="text-sm underline text-slate-700">Cerrar sesión</button>
        </div>
        <div className="flex gap-2 flex-wrap mb-4">
          {tabs.map(([k, label]) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={`px-3 py-1.5 rounded-lg border text-sm font-semibold ${
                tab === k ? 'bg-teal-700 text-white border-teal-700' : 'bg-white border-slate-300'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {msg && <div className="mb-3 p-2 rounded bg-teal-50 border border-teal-300 text-sm">{msg}</div>}

        {tab === 'resumen' && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[
              ['Solicitudes pendientes', pendingRequests],
              ['Licencias creadas', licenses.length],
              ['Activadas', licenses.filter((l) => l.status === 'active').length],
              ['Descargas', downloads.length],
              ['Equipos activos (7 días)', activeDevices.length],
              ['Respaldos guardados', `${backups.length} (${formatBytes(totalCompressedBytes)})`],
              ['Costo IA (este mes)', `$${monthCostUsd.toFixed(4)} USD (${monthUsage.length} calls)`],
            ].map(([t, n]) => (
              <div key={String(t)} className={card}>
                <div className="text-3xl font-bold text-teal-700">{n}</div>
                <div className="text-sm text-slate-600">{t}</div>
              </div>
            ))}
          </div>
        )}

        {tab === 'solicitudes' && (
          <div className={`${card} overflow-x-auto`}>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-slate-600 border-b">
                  <th className="py-2">Fecha</th>
                  <th>Finca / Empresa</th>
                  <th>Contacto</th>
                  <th>Nota</th>
                  <th>Estado</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {requests.map((r) => {
                  const assignedCode = r.license_id ? byId[r.license_id]?.code : '';
                  const digits = r.phone.replace(/\D/g, '');
                  const waPhone = digits.startsWith('0') ? `593${digits.slice(1)}` : digits;
                  const waHref = assignedCode
                    ? `https://wa.me/${waPhone}?text=${encodeURIComponent(
                        `Hola ${r.contact_name || r.company_name}, tu código de activación de Floreli Coordinación es: ${assignedCode}`
                      )}`
                    : `https://wa.me/${waPhone}`;
                  return (
                    <tr key={r.id} className="border-b align-top">
                      <td className="py-2 whitespace-nowrap">{fmt(r.created_at)}</td>
                      <td className="font-medium">{r.company_name}</td>
                      <td>
                        <div>{r.contact_name || '—'}</div>
                        <div className="text-xs text-slate-600">{r.phone} {r.email && `· ${r.email}`}</div>
                      </td>
                      <td className="text-xs text-slate-600">{r.note || '—'}</td>
                      <td className="text-xs">
                        {r.status === 'pending' && <span className="text-amber-700 font-semibold">Pendiente</span>}
                        {r.status === 'approved' && (
                          <div>
                            <span className="text-emerald-700 font-semibold">Aprobada</span>
                            {assignedCode && <div className="font-mono">{assignedCode}</div>}
                          </div>
                        )}
                        {r.status === 'rejected' && <span className="text-slate-500">Rechazada</span>}
                      </td>
                      <td className="space-x-2 whitespace-nowrap text-xs">
                        {r.status === 'pending' && (
                          <>
                            <button
                              className="text-teal-700 font-semibold underline"
                              onClick={() => void approveRequest(r)}
                            >
                              Aprobar y crear código
                            </button>
                            <button
                              className="text-red-700 underline"
                              onClick={() => void rejectRequest(r)}
                            >
                              Rechazar
                            </button>
                          </>
                        )}
                        {waPhone.length >= 9 && (
                          <a
                            href={waHref}
                            target="_blank"
                            rel="noreferrer"
                            className="text-emerald-700 underline"
                          >
                            WhatsApp
                          </a>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {requests.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-4 text-slate-500">
                      Aún no hay solicitudes de activación.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'licencias' && (
          <div className="space-y-4">
            <form onSubmit={createLicenses} className={`${card} grid md:grid-cols-3 gap-3`}>
              <input className={input} placeholder="Cliente / empresa" value={fCustomer} onChange={(e) => setFCustomer(e.target.value)} />
              <input className={input} placeholder="Contacto (WhatsApp, correo)" value={fContact} onChange={(e) => setFContact(e.target.value)} />
              <input className={input} placeholder="Nota (pago, plan…)" value={fNote} onChange={(e) => setFNote(e.target.value)} />
              <label className="text-sm">Cantidad
                <input className={input} type="number" min={1} max={100} value={fCount} onChange={(e) => setFCount(Number(e.target.value))} />
              </label>
              <label className="text-sm">Equipos permitidos
                <input className={input} type="number" min={1} max={50} value={fDevices} onChange={(e) => setFDevices(Number(e.target.value))} />
              </label>
              <label className="text-sm">Vence en (días, vacío = nunca)
                <input className={input} type="number" min={1} value={fDays} onChange={(e) => setFDays(e.target.value)} />
              </label>
              <button className={`${btn} md:col-span-3`} type="submit">Generar código(s)</button>
            </form>
            <div className={`${card} overflow-x-auto`}>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-slate-600 border-b">
                    <th className="py-2">Código</th><th>Cliente</th><th>Estado</th><th>Equipos</th><th>Vence</th><th></th>
                  </tr>
                </thead>
                <tbody>
                  {licenses.map((l) => {
                    const editing = editId === l.id;
                    const devCount = devices.filter((d) => d.license_id === l.id).length;
                    return (
                      <tr key={l.id} className="border-b align-top">
                        <td className="py-2 font-mono">
                          <button title="Copiar" onClick={() => { void navigator.clipboard?.writeText(l.code); flash('Código copiado.'); }}>
                            {l.code}
                          </button>
                        </td>
                        <td>
                          {editing ? (
                            <div className="space-y-1">
                              <input
                                className="border border-slate-300 rounded px-2 py-1 text-xs w-44 bg-white"
                                value={editCustomer}
                                onChange={(e) => setEditCustomer(e.target.value)}
                                placeholder="Empresa"
                              />
                              <input
                                className="border border-slate-300 rounded px-2 py-1 text-xs w-44 bg-white block"
                                value={editContact}
                                onChange={(e) => setEditContact(e.target.value)}
                                placeholder="Contacto"
                              />
                            </div>
                          ) : (
                            <>
                              {l.customer_name || '—'}
                              <div className="text-xs text-slate-500">{l.contact}</div>
                            </>
                          )}
                        </td>
                        <td>{l.status === 'available' ? 'Sin usar' : l.status === 'active' ? 'Activa' : 'Revocada'}</td>
                        <td>
                          {editing ? (
                            <input
                              type="number"
                              min={1}
                              max={50}
                              value={editMaxDevices}
                              onChange={(e) => setEditMaxDevices(Number(e.target.value))}
                              className="border border-slate-300 rounded px-2 py-1 text-xs w-16 bg-white"
                            />
                          ) : (
                            `${devCount}/${l.max_devices}`
                          )}
                        </td>
                        <td>
                          {editing ? (
                            <input
                              type="date"
                              value={editExpires}
                              onChange={(e) => setEditExpires(e.target.value)}
                              className="border border-slate-300 rounded px-2 py-1 text-xs bg-white"
                            />
                          ) : l.expires_at ? (
                            fmt(l.expires_at)
                          ) : (
                            'Nunca'
                          )}
                        </td>
                        <td className="space-x-2 whitespace-nowrap text-xs">
                          {editing ? (
                            <>
                              <button className="text-teal-700 font-semibold underline" onClick={() => void saveEditLicense(l.id)}>Guardar</button>
                              <button className="text-slate-500 underline" onClick={() => setEditId(null)}>Cancelar</button>
                            </>
                          ) : (
                            <>
                              <button className="text-teal-700 font-semibold underline" onClick={() => startEditLicense(l)}>Editar</button>
                              {devCount > 0 && (
                                <button className="text-amber-700 underline" onClick={() => void kickAllDevicesForLicense(l)}>
                                  Cerrar sesiones ({devCount})
                                </button>
                              )}
                              {l.status !== 'revoked' ? (
                                <button className="text-red-700 underline" onClick={() => setStatus(l.id, 'revoked')}>Revocar</button>
                              ) : (
                                <button className="text-teal-700 underline" onClick={() => setStatus(l.id, 'available')}>Reactivar</button>
                              )}
                              <button className="text-slate-500 underline" onClick={() => removeLicense(l)}>Eliminar</button>
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {licenses.length === 0 && (
                    <tr><td colSpan={6} className="py-4 text-slate-500">Aún no hay licencias.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'descargas' && (
          <div className={`${card} overflow-x-auto`}>
            <table className="w-full text-sm">
              <thead><tr className="text-left text-slate-600 border-b"><th className="py-2">Fecha</th><th>Código</th><th>Cliente</th><th>Navegador</th></tr></thead>
              <tbody>
                {downloads.map((d) => (
                  <tr key={d.id} className="border-b">
                    <td className="py-2">{fmt(d.downloaded_at)}</td>
                    <td className="font-mono">{byId[d.license_id]?.code ?? '—'}</td>
                    <td>{byId[d.license_id]?.customer_name || '—'}</td>
                    <td className="text-xs text-slate-500 max-w-xs truncate">{d.user_agent}</td>
                  </tr>
                ))}
                {downloads.length === 0 && <tr><td colSpan={4} className="py-4 text-slate-500">Sin descargas todavía.</td></tr>}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'dispositivos' && (
          <div className="space-y-3">
            <div className={`${card} flex flex-wrap items-center justify-between gap-2 text-sm`}>
              <span className="text-slate-700">
                Sesiones abiertas actualmente: <strong>{devices.length}</strong>. Al cerrar una sesión,
                ese equipo se bloquea automáticamente en menos de 1 minuto.
              </span>
              {devices.length > 0 && (
                <button
                  onClick={() => void kickAllDevicesGlobal()}
                  className="px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-semibold"
                >
                  Cerrar todas las sesiones abiertas
                </button>
              )}
            </div>
            <div className={`${card} overflow-x-auto`}>
              <table className="w-full text-sm">
                <thead><tr className="text-left text-slate-600 border-b"><th className="py-2">Cliente</th><th>Código</th><th>Equipo</th><th>Versión</th><th>Primera vez</th><th>Última vez</th><th></th></tr></thead>
                <tbody>
                  {devices.map((d) => {
                    const recent = new Date(d.last_seen).getTime() > weekAgo;
                    return (
                      <tr key={d.id} className="border-b">
                        <td className="py-2">{byId[d.license_id]?.customer_name || '—'}</td>
                        <td className="font-mono">{byId[d.license_id]?.code ?? '—'}</td>
                        <td>{d.device_label}</td>
                        <td>{d.app_version}</td>
                        <td>{fmt(d.first_seen)}</td>
                        <td className={recent ? 'text-teal-700 font-semibold' : 'text-slate-500'}>{fmt(d.last_seen)}</td>
                        <td>
                          <button className="text-red-700 font-semibold underline text-xs" onClick={() => removeDevice(d.id)}>
                            Cerrar sesión
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {devices.length === 0 && <tr><td colSpan={7} className="py-4 text-slate-500">Nadie tiene sesión abierta todavía.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'respaldos' && (
          <div className="space-y-3">
            <div className={`${card} text-sm text-slate-700`}>
              Se guardan comprimidos en formato <strong>.json.gz</strong> (máximo 10 copias más recientes por licencia).
              {totalOriginalBytes > 0 && (
                <>
                  {' '}Espacio usado: <strong>{formatBytes(totalCompressedBytes)}</strong> de{' '}
                  <strong>{formatBytes(totalOriginalBytes)}</strong> sin comprimir (ahorro:{' '}
                  <strong>{Math.round((1 - totalCompressedBytes / totalOriginalBytes) * 100)}%</strong>).
                </>
              )}
              {' '}Al descargar en <strong>.JSON</strong>, el cliente puede cargarlo directo en{' '}
              <em>Histórico y Backup → Restaurar desde .JSON</em>.
            </div>
            <div className={`${card} overflow-x-auto`}>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-slate-600 border-b">
                    <th className="py-2">Fecha</th>
                    <th>Empresa</th>
                    <th>Código</th>
                    <th>Tamaño</th>
                    <th>Nota</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {backups.map((b) => {
                    const savedPct =
                      b.original_bytes > 0
                        ? Math.round((1 - b.compressed_bytes / b.original_bytes) * 100)
                        : 0;
                    const busy = busyBackupId === b.id;
                    return (
                      <tr key={b.id} className="border-b align-top">
                        <td className="py-2 whitespace-nowrap">{fmt(b.created_at)}</td>
                        <td className="font-medium">{b.company_name || '—'}</td>
                        <td className="font-mono">{byId[b.license_id]?.code ?? '—'}</td>
                        <td className="whitespace-nowrap">
                          {formatBytes(b.compressed_bytes)}{' '}
                          <span className="text-xs text-slate-500">
                            (de {formatBytes(b.original_bytes)}, -{savedPct}%)
                          </span>
                        </td>
                        <td className="text-xs text-slate-600">{b.note || '—'}</td>
                        <td className="space-x-2 whitespace-nowrap">
                          <button
                            className="text-teal-700 underline disabled:opacity-50"
                            disabled={busy}
                            onClick={() => downloadBackup(b, 'json')}
                          >
                            {busy ? '…' : 'Descargar .JSON'}
                          </button>
                          <button
                            className="text-slate-700 underline disabled:opacity-50"
                            disabled={busy}
                            onClick={() => downloadBackup(b, 'gz')}
                          >
                            .GZ
                          </button>
                          <button
                            className="text-red-700 underline"
                            onClick={() => removeBackup(b)}
                          >
                            Eliminar
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {backups.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-4 text-slate-500">
                        Aún no hay respaldos comprimidos. (Ejecuta 003_compressed_backups.sql en Supabase si todavía no lo hiciste.)
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'telegram' && (
          <div className="space-y-4">
            <div className={`${card} text-sm text-slate-700 space-y-2`}>
              <h2 className="font-bold text-slate-900">Configuración del Bot de Telegram + Gemini</h2>
              <p>
                Los clientes vinculan su chat enviando <code>/vincular XXXX-XXXX-XXXX-XXXX</code> al bot.
                Las claves privadas nunca se guardan en la web: van en <strong>Supabase Edge Functions</strong>.
              </p>
              <ol className="list-decimal list-inside space-y-1 text-xs">
                <li>Ejecuta <code>004_telegram_ai.sql</code> y <code>005_telegram_per_company_bots.sql</code> en el Editor SQL.</li>
                <li>Cada empresa crea su propio bot en <strong>@BotFather</strong> y lo conecta desde la app (<em>9. Mi Finca y Nube</em>), sin mezclar datos entre empresas.</li>
                <li>Guarda tu secreto <code>GEMINI_API_KEY</code> en <strong>Edge Functions → Secrets</strong>.</li>
                <li>Despliega: <code>npx supabase functions deploy telegram-connect --no-verify-jwt</code>, <code>telegram-webhook --no-verify-jwt</code> y <code>telegram-send --no-verify-jwt</code>.</li>
              </ol>
            </div>

            <div className={`${card} overflow-x-auto`}>
              <h3 className="font-bold text-sm mb-2">Chats vinculados ({tgLinks.length})</h3>
              <table className="w-full text-sm">
                <thead><tr className="text-left text-slate-600 border-b"><th className="py-2">Empresa</th><th>Código</th><th>Chat</th><th>Usuario</th><th>Vinculado</th></tr></thead>
                <tbody>
                  {tgLinks.map((t) => (
                    <tr key={t.id} className="border-b">
                      <td className="py-2">{byId[t.license_id]?.customer_name || '—'}</td>
                      <td className="font-mono">{byId[t.license_id]?.code ?? '—'}</td>
                      <td>{t.chat_title} <span className="text-xs text-slate-500">({t.chat_id})</span></td>
                      <td className="text-slate-600">{t.username ? `@${t.username}` : '—'}</td>
                      <td>{fmt(t.linked_at)}</td>
                    </tr>
                  ))}
                  {tgLinks.length === 0 && <tr><td colSpan={5} className="py-3 text-slate-500">Ningún chat vinculado todavía.</td></tr>}
                </tbody>
              </table>
            </div>

            <div className={`${card} overflow-x-auto`}>
              <h3 className="font-bold text-sm mb-2">Últimos mensajes procesados por Gemini ({tgMsgs.length})</h3>
              <table className="w-full text-sm">
                <thead><tr className="text-left text-slate-600 border-b"><th className="py-2">Fecha</th><th>Dir.</th><th>Tipo</th><th>Resumen IA</th><th>Estado</th></tr></thead>
                <tbody>
                  {tgMsgs.map((m) => (
                    <tr key={m.id} className="border-b align-top">
                      <td className="py-2 whitespace-nowrap">{fmt(m.created_at)}</td>
                      <td>{m.direction === 'in' ? '⬅ Entrada' : '➡ Salida'}</td>
                      <td className="text-xs font-semibold">{m.kind}</td>
                      <td>
                        <div>{m.parsed_json?.summary || m.raw_text.slice(0, 120)}</div>
                        <div className="text-xs text-slate-500">{m.sender_name}</div>
                      </td>
                      <td className="text-xs">{m.status}</td>
                    </tr>
                  ))}
                  {tgMsgs.length === 0 && <tr><td colSpan={5} className="py-3 text-slate-500">Sin mensajes todavía.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'consumo' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[
                ['Llamadas este mes', monthUsage.length],
                ['Costo estimado este mes', `$${monthCostUsd.toFixed(4)}`],
                ['Llamadas totales', aiUsage.length],
                ['Costo total acumulado', `$${totalCostUsd.toFixed(4)}`],
              ].map(([t, n]) => (
                <div key={String(t)} className={card}>
                  <div className="text-2xl font-bold text-teal-700">{n}</div>
                  <div className="text-xs text-slate-600">{t}</div>
                </div>
              ))}
            </div>

            <div className={`${card} overflow-x-auto`}>
              <h3 className="font-bold text-sm mb-2">Consumo y costo estimado por empresa</h3>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-slate-600 border-b">
                    <th className="py-2">Empresa</th>
                    <th>Código</th>
                    <th>Mes (llamadas)</th>
                    <th>Total</th>
                    <th>Audios</th>
                    <th>Tokens</th>
                    <th>Costo mes</th>
                    <th>Costo total</th>
                  </tr>
                </thead>
                <tbody>
                  {usageByLicense.map((u) => (
                    <tr key={u.licenseId} className="border-b">
                      <td className="py-2 font-medium">{byId[u.licenseId]?.customer_name || '—'}</td>
                      <td className="font-mono text-xs">{byId[u.licenseId]?.code ?? '—'}</td>
                      <td>{u.callsMonth}</td>
                      <td>{u.callsTotal}</td>
                      <td>{u.audioCalls}</td>
                      <td>{u.tokensTotal.toLocaleString('es')}</td>
                      <td className="font-semibold text-teal-700">${u.costMonthUsd.toFixed(4)}</td>
                      <td>${u.costTotalUsd.toFixed(4)}</td>
                    </tr>
                  ))}
                  {usageByLicense.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-4 text-slate-500">
                        Aún no hay consumo registrado. Aparecerá automáticamente con cada mensaje o audio procesado por Gemini.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className={`${card} overflow-x-auto`}>
              <h3 className="font-bold text-sm mb-2">Últimas llamadas a Gemini</h3>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-slate-600 border-b">
                    <th className="py-2">Fecha</th>
                    <th>Empresa</th>
                    <th>Modelo</th>
                    <th>Tipo</th>
                    <th>Tokens (in/out)</th>
                    <th>Costo USD</th>
                  </tr>
                </thead>
                <tbody>
                  {aiUsage.slice(0, 50).map((u) => (
                    <tr key={u.id} className="border-b">
                      <td className="py-2 whitespace-nowrap text-xs">{fmt(u.created_at)}</td>
                      <td>{byId[u.license_id]?.customer_name || '—'}</td>
                      <td className="font-mono text-xs">{u.model}</td>
                      <td className="text-xs">{u.had_audio ? '🎙️ Audio' : '💬 Texto'}</td>
                      <td className="text-xs">{u.input_tokens} / {u.output_tokens}</td>
                      <td className="text-xs font-mono">${Number(u.estimated_cost_usd).toFixed(6)}</td>
                    </tr>
                  ))}
                  {aiUsage.length === 0 && (
                    <tr><td colSpan={6} className="py-3 text-slate-500">Sin llamadas todavía.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'config' && (
          <div className={`${card} space-y-4 max-w-2xl`}>
            <div>
              <h2 className="text-base font-bold text-slate-900">Enlace público para clientes</h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Comparte este enlace a tus clientes para que soliciten su código o entren directo al programa (funciona en Windows, Mac y celular, con y sin internet).
              </p>
              <div className="flex gap-2 mt-2">
                <input
                  readOnly
                  className={`${input} font-mono text-sm bg-slate-50`}
                  value={
                    typeof window !== 'undefined'
                      ? `${window.location.origin}/descargar`
                      : 'https://floreli-coordinacion-digital-assets1.vercel.app/descargar'
                  }
                />
                <button
                  type="button"
                  className={btn}
                  onClick={() => {
                    const shareUrl =
                      typeof window !== 'undefined'
                        ? `${window.location.origin}/descargar`
                        : 'https://floreli-coordinacion-digital-assets1.vercel.app/descargar';
                    void navigator.clipboard?.writeText(shareUrl);
                    flash('Enlace copiado al portapapeles.');
                  }}
                >
                  Copiar
                </button>
              </div>
            </div>

            <div className="border-t border-slate-200 pt-4">
              <label className="text-sm font-semibold block">
                Número de WhatsApp de activación y soporte
                <input
                  className={`${input} mt-1 font-normal`}
                  placeholder="0969029183"
                  value={supportWhatsapp}
                  onChange={(e) => setSupportWhatsapp(e.target.value)}
                />
              </label>
            </div>

            <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1">
              <div><strong>Modo de distribución:</strong> Aplicación Web instalable (PWA) — no requiere instaladores .exe ni .dmg.</div>
              <div><strong>Offline:</strong> cada equipo trabaja hasta 7 días sin internet y sincroniza al reconectarse.</div>
              <div><strong>Actualizaciones:</strong> automáticas en cada despliegue de Vercel/GitHub.</div>
            </div>

            <button className={btn} onClick={saveConfig}>Guardar configuración</button>
          </div>
        )}
      </div>
    </div>
  );
}
