'use client';

import React, { useEffect, useState } from 'react';
import { exchangeOAuthCodeForSession } from '@/lib/supabase/client';

export default function OAuthCallbackPage() {
  const [statusMessage, setStatusMessage] = useState<string>(
    'Verificando credenciales OAuth con Supabase Zero-Trust...'
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');

    if (!code) {
      window.location.replace('/');
      return;
    }

    exchangeOAuthCodeForSession(code)
      .then(() => {
        setStatusMessage('Sesión autenticada correctamente. Redirigiendo a Floreli Coordinación...');
        window.location.replace('/');
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : 'Error de autenticación';
        setStatusMessage(`No se pudo completar el inicio de sesión: ${message}`);
      });
  }, []);

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#EEF2F6] p-6">
      <div className="max-w-md w-full bg-[#FAF9F6] border border-slate-300 rounded-xl shadow-sm p-8 text-center">
        <div className="w-12 h-12 rounded-full bg-teal-700 text-white flex items-center justify-center mx-auto mb-4 text-lg font-bold">
          FC
        </div>
        <h1 className="text-xl font-bold text-slate-900 mb-2">Autenticación Floreli Coordinación</h1>
        <p className="text-base text-slate-700">{statusMessage}</p>
      </div>
    </div>
  );
}
