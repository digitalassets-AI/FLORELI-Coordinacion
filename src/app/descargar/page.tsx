'use client';

import React, { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import { activateWithCode, normalizeCode } from '@/lib/license';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
}

const OWNER_PHONE_DISPLAY = '0969029183';
const OWNER_WHATSAPP_URL =
  'https://wa.me/593969029183?text=' +
  encodeURIComponent('Hola, quiero solicitar un código de activación para Floreli Coordinación.');

export default function DescargarPage() {
  // Sección 1: Ya tengo código -> activar y entrar directo
  const [code, setCode] = useState('');
  const [activatedCustomer, setActivatedCustomer] = useState<string | null>(null);
  const [downloads, setDownloads] = useState<{ win: string; mac: string } | null>(null);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [codeError, setCodeError] = useState('');
  const [codeBusy, setCodeBusy] = useState(false);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  // Sección 2: Solicitar código de activación
  const [companyName, setCompanyName] = useState('');
  const [contactName, setContactName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  const [reqBusy, setReqBusy] = useState(false);
  const [reqError, setReqError] = useState('');
  const [reqSent, setReqSent] = useState(false);

  const validateCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setCodeBusy(true);
    setCodeError('');
    setActivatedCustomer(null);
    setDownloads(null);
    try {
      const clean = normalizeCode(code);
      const { customer } = await activateWithCode(clean);
      setActivatedCustomer(customer || 'Tu Finca');
      const { data } = await supabase.rpc('request_downloads', {
        p_code: clean,
        p_user_agent: navigator.userAgent,
      });
      if (data) {
        const d = data as { win?: string; mac?: string };
        setDownloads({ win: d.win ?? '', mac: d.mac ?? '' });
      }
    } catch (err) {
      setCodeError(err instanceof Error ? err.message : 'Código inválido, revocado o vencido.');
    } finally {
      setCodeBusy(false);
    }
  };

  const sendRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setReqBusy(true);
    setReqError('');
    const { error } = await supabase.rpc('submit_license_request', {
      p_company_name: companyName,
      p_contact_name: contactName,
      p_phone: phone,
      p_email: email,
      p_note: note,
    });
    setReqBusy(false);
    if (error) {
      setReqError(error.message);
    } else {
      setReqSent(true);
      setCompanyName('');
      setContactName('');
      setPhone('');
      setEmail('');
      setNote('');
    }
  };

  return (
    <div className="min-h-screen bg-[#EEF2F6] text-slate-900">
      {/* Encabezado */}
      <header className="bg-slate-900 text-white">
        <div className="max-w-5xl mx-auto px-6 py-10">
          <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-full bg-teal-600 text-white flex items-center justify-center font-bold text-lg">
                FC
              </div>
              <div>
                <div className="text-xl font-bold tracking-tight">Floreli Coordinación</div>
                <div className="text-xs text-slate-300">
                  Software especializado en coordinación, recepción y despacho florícola
                </div>
              </div>
            </div>
            <a
              href={OWNER_WHATSAPP_URL}
              target="_blank"
              rel="noreferrer"
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm"
            >
              WhatsApp Activación: {OWNER_PHONE_DISPLAY}
            </a>
          </div>

          <h1 className="text-3xl md:text-4xl font-bold leading-tight max-w-3xl">
            Control total de tu poscosecha, pedidos, proveedores y despacho en un solo sistema
          </h1>
          <p className="text-slate-300 mt-3 max-w-2xl text-base">
            Diseñado junto a coordinadores y fincas florícolas con años de experiencia real en
            exportación. Creado para eliminar errores de conteo, agilizar liquidaciones por medida
            (60/65/70 cm) y automatizar tus pedidos con Telegram e Inteligencia Artificial.
          </p>

          <div className="grid sm:grid-cols-3 gap-3 mt-7 text-sm">
            <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-4">
              <div className="font-bold text-teal-300 mb-1">Experiencia comprobada en fincas</div>
              <p className="text-slate-300 text-xs">
                Probado en operaciones reales con equipos experimentados en coordinación floral,
                recepción de muelle y guías de despacho.
              </p>
            </div>
            <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-4">
              <div className="font-bold text-teal-300 mb-1">Respaldos seguros en la nube</div>
              <p className="text-slate-300 text-xs">
                Tus datos trabajan incluso sin internet y se respaldan comprimidos con recuperación
                asistida si llegas a perder tu equipo.
              </p>
            </div>
            <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-4">
              <div className="font-bold text-teal-300 mb-1">Bot de Telegram propio + IA</div>
              <p className="text-slate-300 text-xs">
                Cada empresa conecta su propio bot privado para leer pedidos y ofertas
                automáticamente sin mezclar información.
              </p>
            </div>
          </div>
        </div>
      </header>

      {/* Cuerpo principal: 2 columnas */}
      <main className="max-w-5xl mx-auto px-6 py-10 grid md:grid-cols-2 gap-6">
        {/* Columna 1: Descargar con código */}
        <section className="bg-[#FAF9F6] border border-slate-300 rounded-xl shadow-sm p-6 flex flex-col justify-between">
          <div>
            <span className="inline-block text-xs font-bold uppercase tracking-wider text-teal-800 bg-teal-100 px-2.5 py-1 rounded-full mb-3">
              ¿Ya tienes tu código?
            </span>
            <h2 className="text-2xl font-bold mb-1">Acceder a Floreli Coordinación</h2>
            <p className="text-sm text-slate-600 mb-5">
              Ingresa tu código de activación para entrar al sistema en Windows, Mac o celular
              (funciona con y sin internet).
            </p>

            <form onSubmit={validateCode} className="space-y-3">
              <input
                value={code}
                onChange={(e) => setCode(normalizeCode(e.target.value))}
                placeholder="XXXX-XXXX-XXXX-XXXX"
                className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-center font-mono tracking-wider text-lg bg-white"
              />
              {codeError && <p className="text-sm text-red-700 text-center">{codeError}</p>}
              {!activatedCustomer && (
                <button
                  type="submit"
                  disabled={codeBusy || code.length < 19}
                  className="w-full bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white font-semibold rounded-lg py-2.5 cursor-pointer"
                >
                  {codeBusy ? 'Activando código…' : 'Activar y entrar al programa'}
                </button>
              )}
              {activatedCustomer && (
                <div className="space-y-2 pt-1">
                  <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg p-2.5 text-center font-medium">
                    ✅ Licencia activada — <strong>{activatedCustomer}</strong>. Ya puedes ingresar directo sin volver a escribir el código.
                  </div>
                  <a
                    href="/"
                    className="block text-center w-full bg-emerald-700 hover:bg-emerald-800 text-white font-semibold rounded-lg py-2.5"
                  >
                    Entrar a Floreli Coordinación ahora
                  </a>
                  {installPrompt && (
                    <button
                      type="button"
                      onClick={async () => {
                        await installPrompt.prompt();
                        setInstallPrompt(null);
                      }}
                      className="w-full bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-lg py-2.5 text-sm cursor-pointer"
                    >
                      Instalar ícono en mi PC (Windows / Mac)
                    </button>
                  )}
                  {downloads?.win && (
                    <a
                      href={downloads.win}
                      className="block text-center w-full border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold rounded-lg py-2 text-sm"
                    >
                      Descargar instalador Windows (.exe)
                    </a>
                  )}
                  {downloads?.mac && (
                    <a
                      href={downloads.mac}
                      className="block text-center w-full border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold rounded-lg py-2 text-sm"
                    >
                      Descargar instalador Mac (.dmg)
                    </a>
                  )}
                </div>
              )}
            </form>
          </div>

          <div className="mt-6 pt-4 border-t border-slate-200 text-xs text-slate-600 space-y-1">
            <div className="font-semibold text-slate-800">Soporte directo y activación inmediata:</div>
            <div>
              Escríbenos por WhatsApp o llámanos al{' '}
              <a
                href={OWNER_WHATSAPP_URL}
                target="_blank"
                rel="noreferrer"
                className="font-bold text-teal-700 underline"
              >
                {OWNER_PHONE_DISPLAY}
              </a>{' '}
              para activar tu programa o recibir asistencia en la instalación.
            </div>
          </div>
        </section>

        {/* Columna 2: Solicitar código */}
        <section className="bg-white border border-slate-300 rounded-xl shadow-sm p-6">
          <span className="inline-block text-xs font-bold uppercase tracking-wider text-amber-800 bg-amber-100 px-2.5 py-1 rounded-full mb-3">
            ¿Nuevo cliente?
          </span>
          <h2 className="text-2xl font-bold mb-1">Solicitar código de activación</h2>
          <p className="text-sm text-slate-600 mb-4">
            Déjanos tus datos y nos pondremos en contacto contigo, o escríbenos directo al{' '}
            <strong className="text-slate-900">{OWNER_PHONE_DISPLAY}</strong> para activar tu
            licencia al instante.
          </p>

          {reqSent ? (
            <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-900 space-y-2 text-sm">
              <div className="font-bold text-base">¡Solicitud recibida!</div>
              <p>
                Ya enviamos tu petición al administrador. Si deseas acelerar la activación,
                escríbenos ahora por WhatsApp al <strong>{OWNER_PHONE_DISPLAY}</strong>.
              </p>
              <div className="flex flex-wrap gap-2 pt-2">
                <a
                  href={OWNER_WHATSAPP_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold text-sm"
                >
                  Escribir al {OWNER_PHONE_DISPLAY}
                </a>
                <button
                  type="button"
                  onClick={() => setReqSent(false)}
                  className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm cursor-pointer"
                >
                  Enviar otra solicitud
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={sendRequest} className="space-y-3">
              <input
                required
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="Nombre de tu finca o empresa *"
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
              />
              <input
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                placeholder="Tu nombre"
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
              />
              <input
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Tu WhatsApp o teléfono *"
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
              />
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Correo electrónico (opcional)"
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
              />
              <textarea
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Cuántos equipos necesitas o comentario (opcional)"
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
              />
              {reqError && <p className="text-sm text-red-700">{reqError}</p>}
              <button
                type="submit"
                disabled={reqBusy}
                className="w-full bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold rounded-lg py-2.5 cursor-pointer"
              >
                {reqBusy ? 'Enviando solicitud…' : 'Solicitar código de activación'}
              </button>
            </form>
          )}
        </section>
      </main>

      <footer className="max-w-5xl mx-auto px-6 pb-10 text-center text-xs text-slate-500">
        Floreli Coordinación · Activación y soporte directo: WhatsApp {OWNER_PHONE_DISPLAY}
      </footer>
    </div>
  );
}
