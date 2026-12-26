'use client';

import React, { useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import { normalizeCode } from '@/lib/license';

export default function DescargarPage() {
  const [code, setCode] = useState('');
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setUrl('');
    const { data, error: err } = await supabase.rpc('request_download', {
      p_code: normalizeCode(code),
      p_user_agent: navigator.userAgent,
    });
    setBusy(false);
    if (err) setError(err.message);
    else setUrl(data as string);
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#EEF2F6] p-6">
      <form
        onSubmit={submit}
        className="max-w-md w-full bg-[#FAF9F6] border border-slate-300 rounded-xl shadow-sm p-8"
      >
        <div className="w-12 h-12 rounded-full bg-teal-700 text-white flex items-center justify-center mx-auto mb-4 text-lg font-bold">
          FC
        </div>
        <h1 className="text-2xl font-bold text-center mb-1">Descargar Floreli Coordinación</h1>
        <p className="text-sm text-slate-600 text-center mb-5">
          Ingresa tu código de activación para obtener el instalador.
        </p>
        <input
          value={code}
          onChange={(e) => setCode(normalizeCode(e.target.value))}
          placeholder="XXXX-XXXX-XXXX-XXXX"
          className="w-full border border-slate-300 rounded-lg px-3 py-2 text-center font-mono tracking-wider text-lg bg-white"
        />
        {error && <p className="text-sm text-red-700 mt-3 text-center">{error}</p>}
        {!url && (
          <button
            type="submit"
            disabled={busy || code.length < 19}
            className="w-full mt-4 bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white font-semibold rounded-lg py-2"
          >
            {busy ? 'Verificando…' : 'Validar código'}
          </button>
        )}
        {url && (
          <a
            href={url}
            className="block text-center w-full mt-4 bg-teal-700 hover:bg-teal-800 text-white font-semibold rounded-lg py-2"
          >
            Descargar instalador
          </a>
        )}
        <p className="text-xs text-slate-500 text-center mt-4">
          ¿No tienes código? Solicítalo a tu proveedor.
        </p>
      </form>
    </div>
  );
}
