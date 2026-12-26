'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase/client';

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

type Tab = 'resumen' | 'licencias' | 'descargas' | 'dispositivos' | 'config';

const fmt = (d: string | null) => (d ? new Date(d).toLocaleString('es') : '—');
const card = 'bg-white border border-slate-300 rounded-xl p-4';
const input = 'border border-slate-300 rounded-lg px-3 py-2 bg-white w-full';
const btn = 'bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white font-semibold rounded-lg px-4 py-2';

export default function AdminPage() {
  const [phase, setPhase] = useState<'loading' | 'login' | 'denied' | 'ok'>('loading');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [tab, setTab] = useState<Tab>('resumen');

  const [licenses, setLicenses] = useState<License[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [downloads, setDownloads] = useState<Download[]>([]);
  const [downloadUrl, setDownloadUrl] = useState('');
  const [msg, setMsg] = useState('');

  // Formulario de nueva licencia
  const [fCustomer, setFCustomer] = useState('');
  const [fContact, setFContact] = useState('');
  const [fNote, setFNote] = useState('');
  const [fCount, setFCount] = useState(1);
  const [fDevices, setFDevices] = useState(1);
  const [fDays, setFDays] = useState('');

  const loadAll = useCallback(async () => {
    const [l, d, dl, s] = await Promise.all([
      supabase.from('licenses').select('*').order('created_at', { ascending: false }),
      supabase.from('license_devices').select('*').order('last_seen', { ascending: false }),
      supabase.from('download_log').select('*').order('downloaded_at', { ascending: false }).limit(500),
      supabase.from('app_settings').select('value').eq('key', 'download_url').maybeSingle(),
    ]);
    setLicenses((l.data as License[]) ?? []);
    setDevices((d.data as Device[]) ?? []);
    setDownloads((dl.data as Download[]) ?? []);
    setDownloadUrl((s.data as { value: string } | null)?.value ?? '');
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
    const { error } = await supabase.auth.signInWithPassword({ email, password });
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
    if (!confirm('¿Liberar este equipo? Podrá activarse otro en su lugar.')) return;
    await supabase.from('license_devices').delete().eq('id', id);
    void loadAll();
  };

  const saveUrl = async () => {
    const { error } = await supabase
      .from('app_settings')
      .upsert({ key: 'download_url', value: downloadUrl.trim(), updated_at: new Date().toISOString() });
    flash(error ? `Error: ${error.message}` : 'Enlace de descarga guardado.');
  };

  const byId = Object.fromEntries(licenses.map((l) => [l.id, l]));
  const weekAgo = Date.now() - 7 * 86400000;
  const activeDevices = devices.filter((d) => new Date(d.last_seen).getTime() > weekAgo);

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
          <input className={input} type="password" placeholder="Contraseña" value={password} onChange={(e) => setPassword(e.target.value)} required />
          {loginError && <p className="text-sm text-red-700">{loginError}</p>}
          <button className={`${btn} w-full`} type="submit">Entrar</button>
        </form>
      </div>
    );

  const tabs: [Tab, string][] = [
    ['resumen', 'Resumen'],
    ['licencias', 'Licencias'],
    ['descargas', 'Descargas'],
    ['dispositivos', 'Quién lo usa'],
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
              ['Licencias creadas', licenses.length],
              ['Activadas', licenses.filter((l) => l.status === 'active').length],
              ['Descargas', downloads.length],
              ['Equipos activos (7 días)', activeDevices.length],
            ].map(([t, n]) => (
              <div key={String(t)} className={card}>
                <div className="text-3xl font-bold text-teal-700">{n}</div>
                <div className="text-sm text-slate-600">{t}</div>
              </div>
            ))}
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
                  {licenses.map((l) => (
                    <tr key={l.id} className="border-b align-top">
                      <td className="py-2 font-mono">
                        <button title="Copiar" onClick={() => { void navigator.clipboard?.writeText(l.code); flash('Código copiado.'); }}>
                          {l.code}
                        </button>
                      </td>
                      <td>{l.customer_name || '—'}<div className="text-xs text-slate-500">{l.contact}</div></td>
                      <td>{l.status === 'available' ? 'Sin usar' : l.status === 'active' ? 'Activa' : 'Revocada'}</td>
                      <td>{devices.filter((d) => d.license_id === l.id).length}/{l.max_devices}</td>
                      <td>{l.expires_at ? fmt(l.expires_at) : 'Nunca'}</td>
                      <td className="space-x-2 whitespace-nowrap">
                        {l.status !== 'revoked' ? (
                          <button className="text-red-700 underline" onClick={() => setStatus(l.id, 'revoked')}>Revocar</button>
                        ) : (
                          <button className="text-teal-700 underline" onClick={() => setStatus(l.id, 'available')}>Reactivar</button>
                        )}
                        <button className="text-slate-500 underline" onClick={() => removeLicense(l)}>Eliminar</button>
                      </td>
                    </tr>
                  ))}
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
                      <td><button className="text-red-700 underline" onClick={() => removeDevice(d.id)}>Liberar</button></td>
                    </tr>
                  );
                })}
                {devices.length === 0 && <tr><td colSpan={7} className="py-4 text-slate-500">Nadie ha activado el programa todavía.</td></tr>}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'config' && (
          <div className={`${card} space-y-3 max-w-2xl`}>
            <label className="text-sm font-semibold">Enlace de descarga del instalador
              <input className={`${input} mt-1 font-normal`} placeholder="https://…/Floreli-Coordinacion-Setup.dmg" value={downloadUrl} onChange={(e) => setDownloadUrl(e.target.value)} />
            </label>
            <p className="text-xs text-slate-500">
              Súbelo a GitHub Releases, Google Drive o Supabase Storage y pega aquí el enlace directo. Solo se entrega a quien valide un código.
            </p>
            <button className={btn} onClick={saveUrl}>Guardar</button>
          </div>
        )}
      </div>
    </div>
  );
}
