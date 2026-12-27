'use client';

import React, { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import {
  LICENSE_REQUIRED,
  activateWithCode,
  checkStoredLicense,
  normalizeCode,
} from '@/lib/license';

/** Bloquea la app hasta activar un código. Las rutas /admin y /descargar quedan libres. */
export default function LicenseGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? '/';
  const exempt = pathname.startsWith('/admin') || pathname.startsWith('/descargar');
  const [state, setState] = useState<'loading' | 'ok' | 'locked'>(
    LICENSE_REQUIRED && !exempt ? 'loading' : 'ok'
  );
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    if (!LICENSE_REQUIRED || exempt) {
      setState('ok');
      return;
    }
    let cancelled = false;
    const verify = () => {
      checkStoredLicense().then((s) => {
        if (!cancelled) setState(s === 'valid' ? 'ok' : 'locked');
      });
    };
    verify();
    // Re-verificar cada 60s y al volver a la pestaña para aplicar cierres de sesión desde /admin
    const interval = setInterval(() => {
      if (navigator.onLine) verify();
    }, 60_000);
    const onFocus = () => {
      if (navigator.onLine) verify();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [exempt]);

  if (state === 'ok') return <>{children}</>;
  if (state === 'loading') {
    return (
      <div className="min-h-screen flex items-center justify-center text-slate-600">
        Verificando licencia…
      </div>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await activateWithCode(code);
      setState('ok');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo activar.');
    } finally {
      setBusy(false);
    }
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
        <h1 className="text-xl font-bold text-center mb-1">Activar Floreli Coordinación</h1>
        <p className="text-sm text-slate-600 text-center mb-5">
          Ingresa el código de activación que te entregó tu proveedor.
        </p>
        <input
          value={code}
          onChange={(e) => setCode(normalizeCode(e.target.value))}
          placeholder="XXXX-XXXX-XXXX-XXXX"
          autoFocus
          className="w-full border border-slate-300 rounded-lg px-3 py-2 text-center font-mono tracking-wider text-lg bg-white"
        />
        {error && <p className="text-sm text-red-700 mt-3 text-center">{error}</p>}
        <button
          type="submit"
          disabled={busy || code.length < 19}
          className="w-full mt-4 bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white font-semibold rounded-lg py-2"
        >
          {busy ? 'Activando…' : 'Activar'}
        </button>
      </form>
    </div>
  );
}
