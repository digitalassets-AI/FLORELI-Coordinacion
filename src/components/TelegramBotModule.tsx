'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  connectMyTelegramBot,
  fetchMyTelegramLinks,
  fetchTelegramInbox,
  getMyTelegramBotStatus,
  sendOwnerReportNow,
  sendTelegramMessage,
  updateMyTelegramLink,
  updateTelegramMessageStatus,
  type TelegramBotStatus,
  type TelegramLinkRow,
  type TelegramMessageRow,
} from '@/lib/telegram';

export default function TelegramBotModule({
  onNotify,
  onApplyMessageToErp,
  onSendCoordinationToSuppliers,
}: {
  onNotify?: (msg: string) => void;
  onApplyMessageToErp?: (msg: TelegramMessageRow) => Promise<boolean>;
  onSendCoordinationToSuppliers?: (links: TelegramLinkRow[]) => Promise<number>;
}) {
  const [bot, setBot] = useState<TelegramBotStatus>({ connected: false });
  const [token, setToken] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [links, setLinks] = useState<TelegramLinkRow[]>([]);
  const [messages, setMessages] = useState<TelegramMessageRow[]>([]);
  const [sendTarget, setSendTarget] = useState<string>('ALL');
  const [sendText, setSendText] = useState('');
  const [sending, setSending] = useState(false);
  const [sendingReport, setSendingReport] = useState(false);
  const [sendingSuppliers, setSendingSuppliers] = useState(false);
  const [autoLoad, setAutoLoad] = useState(true);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const flash = (msg: string) => {
    setInfo(msg);
    onNotify?.(msg);
    setTimeout(() => setInfo(''), 4000);
  };

  const refreshAll = useCallback(async () => {
    setError('');
    try {
      const status = await getMyTelegramBotStatus();
      setBot(status);
      const [l, m] = await Promise.all([
        fetchMyTelegramLinks().catch(() => []),
        fetchTelegramInbox(30).catch(() => []),
      ]);
      setLinks(l);
      setMessages(m);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar Telegram.');
    }
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  // Auto-cargar mensajes pendientes de Telegram al sistema cada 15 segundos
  useEffect(() => {
    if (!autoLoad || !bot.connected || !onApplyMessageToErp) return;
    const id = setInterval(async () => {
      try {
        const latest = await fetchTelegramInbox(30);
        setMessages(latest);
        const pending = latest.filter(
          (m) =>
            m.direction === 'in' &&
            m.status === 'pending' &&
            (m.kind === 'AGREGAR_CLIENTE' ||
              m.kind === 'AGREGAR_PROVEEDOR' ||
              m.kind === 'INSTRUCCION_JEFE' ||
              m.kind === 'RESPUESTA_SI' ||
              ((m.kind === 'PEDIDO_CLIENTE' ||
                m.kind === 'OFERTA_PROVEEDOR' ||
                m.kind === 'AGREGAR_EXTRA_PROVEEDOR') &&
                (m.parsed_json?.items?.length ?? 0) > 0))
        );
        for (const msg of pending) {
          await updateTelegramMessageStatus(msg.id, 'applied');
          await onApplyMessageToErp(msg);
        }
        if (pending.length > 0) void refreshAll();
      } catch {
        // silencioso en polling
      }
    }, 15000);
    return () => clearInterval(id);
  }, [autoLoad, bot.connected, onApplyMessageToErp, refreshAll]);

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setConnecting(true);
    setError('');
    try {
      const res = await connectMyTelegramBot(token);
      setToken('');
      setBot({ connected: res.ok, botUsername: res.botUsername, botName: res.botName });
      flash(`Bot @${res.botUsername} conectado y webhook activado automáticamente.`);
      void refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo conectar el bot.');
    } finally {
      setConnecting(false);
    }
  };

  const handleRoleChange = async (
    link: TelegramLinkRow,
    role: 'PENDIENTE' | 'CLIENTE' | 'PROVEEDOR' | 'OWNER'
  ) => {
    try {
      await updateMyTelegramLink(link.chat_id, role, link.contact_name || link.chat_title);
      flash('Contacto actualizado.');
      void refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al actualizar contacto.');
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sendText.trim()) return;
    setSending(true);
    setError('');
    try {
      const chatId = sendTarget === 'ALL' ? undefined : Number(sendTarget);
      const { sent } = await sendTelegramMessage(sendText.trim(), chatId);
      setSendText('');
      flash(`Mensaje enviado a ${sent} chat(s).`);
      void refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo enviar el mensaje.');
    } finally {
      setSending(false);
    }
  };

  const handleSendReport = async () => {
    setSendingReport(true);
    setError('');
    try {
      const { sent } = await sendOwnerReportNow();
      flash(`Informe de coordinación enviado al Jefe (${sent} chat).`);
      void refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo enviar el informe.');
    } finally {
      setSendingReport(false);
    }
  };

  const handleSendSuppliers = async () => {
    if (!onSendCoordinationToSuppliers) return;
    setSendingSuppliers(true);
    setError('');
    try {
      const sent = await onSendCoordinationToSuppliers(links);
      flash(
        sent > 0
          ? `Coordinación enviada por Telegram a ${sent} proveedor(es) (antes del mediodía + colores faltantes).`
          : 'No se encontró ningún proveedor coordinado con chat de Telegram vinculado.'
      );
      void refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo enviar a proveedores.');
    } finally {
      setSendingSuppliers(false);
    }
  };

  const handleApply = async (m: TelegramMessageRow) => {
    if (!onApplyMessageToErp) return void handleMark(m.id, 'applied');
    const ok = await onApplyMessageToErp(m);
    if (ok) {
      await updateTelegramMessageStatus(m.id, 'applied');
      void refreshAll();
    }
  };

  const handleMark = async (id: string, status: 'applied' | 'ignored') => {
    try {
      await updateTelegramMessageStatus(id, status);
      void refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar el mensaje.');
    }
  };

  return (
    <div className="bg-[#FAF9F6] border border-slate-300 rounded-xl p-6 shadow-sm space-y-5 mt-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="text-xl font-bold text-slate-900">
            Bot de Telegram Propio de tu Empresa + IA Gemini
          </h4>
          <p className="text-sm text-slate-600">
            Tus datos nunca se mezclan con otras fincas: cada empresa conecta su propio bot de
            Telegram para recibir y responder pedidos u ofertas automáticamente.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`px-3 py-1 rounded-full text-sm font-bold ${
              bot.connected
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-amber-100 text-amber-800'
            }`}
          >
            {bot.connected ? `Conectado: @${bot.botUsername}` : 'Sin bot conectado'}
          </span>
          {bot.connected && bot.botUsername && (
            <button
              type="button"
              onClick={() => {
                const url = `https://t.me/${bot.botUsername}`;
                void navigator.clipboard.writeText(url);
                flash(`Enlace para proveedores copiado: ${url}`);
              }}
              className="px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold cursor-pointer"
            >
              Copiar link para Proveedores
            </button>
          )}
          <button
            type="button"
            disabled={sendingReport || !bot.connected}
            onClick={() => void handleSendReport()}
            className="px-3 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
          >
            {sendingReport ? 'Enviando…' : 'Enviar informe al Jefe ahora'}
          </button>
          {onSendCoordinationToSuppliers && (
            <button
              type="button"
              disabled={sendingSuppliers || !bot.connected || links.length === 0}
              onClick={() => void handleSendSuppliers()}
              className="px-3 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
            >
              {sendingSuppliers ? 'Enviando…' : 'Enviar coordinación a Proveedores'}
            </button>
          )}
          <button
            type="button"
            onClick={() => void refreshAll()}
            className="px-3 py-1 rounded-lg border border-slate-300 bg-white text-sm font-semibold cursor-pointer"
          >
            Actualizar
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-300 text-sm text-red-800">
          {error}
        </div>
      )}
      {info && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-300 text-sm text-emerald-800">
          {info}
        </div>
      )}

      {/* Paso 1: Conectar bot propio */}
      <form onSubmit={handleConnect} className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="text-sm font-bold text-slate-800">
          1. Conectar tu bot (si ya tienes uno, puedes reemplazar el token aquí)
        </div>
        <ol className="list-decimal list-inside text-xs text-slate-600 space-y-1">
          <li>Abre <strong>@BotFather</strong> en Telegram y envía <code>/newbot</code>.</li>
          <li>Elige un nombre y un usuario para tu finca.</li>
          <li>Copia el <strong>token</strong> que te entrega y pégalo abajo.</li>
        </ol>
        <div className="flex flex-wrap gap-2">
          <input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Token de @BotFather (ej. 123456789:ABCdef...)"
            className="flex-1 min-w-[260px] px-3 py-2 border border-slate-300 rounded-lg bg-white text-sm"
          />
          <button
            type="submit"
            disabled={connecting || !token.trim()}
            className="px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white font-semibold text-sm cursor-pointer"
          >
            {connecting ? 'Conectando…' : bot.connected ? 'Actualizar Bot' : 'Conectar Bot'}
          </button>
        </div>
      </form>

      {/* Paso 2: Contactos (Clientes / Proveedores) */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="text-sm font-bold text-slate-800">
          2. Chats conectados ({links.length}) — identifica quién es Cliente y quién es Proveedor
        </div>
        <p className="text-xs text-slate-600">
          Comparte el enlace{' '}
          {bot.botUsername ? (
            <code className="bg-slate-100 px-1.5 py-0.5 rounded font-semibold">
              https://t.me/{bot.botUsername}
            </code>
          ) : (
            'de tu bot'
          )}{' '}
          con tus clientes y proveedores. Cuando escriban <code>/start</code>, aparecerán aquí automáticamente.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-slate-600 border-b">
                <th className="py-2">Nombre / Chat</th>
                <th>Usuario</th>
                <th>Rol</th>
              </tr>
            </thead>
            <tbody>
              {links.map((l) => (
                <tr key={l.id} className="border-b">
                  <td className="py-2 font-medium">{l.contact_name || l.chat_title}</td>
                  <td className="text-slate-600">{l.username ? `@${l.username}` : '—'}</td>
                  <td>
                    <select
                      value={l.contact_role}
                      onChange={(e) =>
                        void handleRoleChange(
                          l,
                          e.target.value as 'PENDIENTE' | 'CLIENTE' | 'PROVEEDOR' | 'OWNER'
                        )
                      }
                      className="border border-slate-300 rounded px-2 py-1 text-xs bg-white"
                    >
                      <option value="PROVEEDOR">Proveedor (envía ofertas)</option>
                      <option value="OWNER">Controlador / Jefe (ordena, añade y recibe informes)</option>
                      <option value="CLIENTE">Cliente</option>
                      <option value="PENDIENTE">Sin asignar</option>
                    </select>
                  </td>
                </tr>
              ))}
              {links.length === 0 && (
                <tr>
                  <td colSpan={3} className="py-3 text-slate-500 text-xs">
                    Aún no te ha escrito ningún cliente ni proveedor al bot.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Paso 3: Enviar mensaje a una persona específica */}
      <form onSubmit={handleSend} className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
        <div className="text-sm font-bold text-slate-800">
          3. Enviar mensaje por Telegram desde tu bot
        </div>
        <div className="flex flex-wrap gap-2">
          <select
            value={sendTarget}
            onChange={(e) => setSendTarget(e.target.value)}
            className="border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
          >
            <option value="ALL">Todos los chats vinculados</option>
            {links.map((l) => (
              <option key={l.id} value={String(l.chat_id)}>
                {l.contact_name || l.chat_title} ({l.contact_role})
              </option>
            ))}
          </select>
          <input
            value={sendText}
            onChange={(e) => setSendText(e.target.value)}
            placeholder="Ej. Pedido confirmado: 12 bonches Freedom 60cm…"
            className="flex-1 min-w-[240px] border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
          />
          <button
            type="submit"
            disabled={sending || !sendText.trim() || links.length === 0}
            className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-900 disabled:opacity-50 text-white font-semibold text-sm cursor-pointer"
          >
            {sending ? 'Enviando…' : 'Enviar'}
          </button>
        </div>
      </form>

      {/* Paso 4: Bandeja analizada por Gemini */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-bold text-slate-800">
            4. Mensajes recibidos y analizados por Gemini ({messages.length})
          </div>
          <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={autoLoad}
              onChange={(e) => setAutoLoad(e.target.checked)}
            />
            Subir automáticamente al sistema (cada 15s)
          </label>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-slate-600 border-b">
                <th className="py-2">Dir.</th>
                <th>Tipo</th>
                <th>Resumen IA</th>
                <th>Estado</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {messages.map((m) => (
                <tr key={m.id} className="border-b align-top">
                  <td className="py-2 whitespace-nowrap">{m.direction === 'in' ? '⬅ In' : '➡ Out'}</td>
                  <td className="text-xs font-semibold whitespace-nowrap">{m.kind}</td>
                  <td>
                    <div>
                      {m.parsed_json?.summary || m.raw_text.slice(0, 120)}
                      {(m.target_date || m.parsed_json?.targetDate) && (
                        <span className="ml-2 text-[11px] bg-slate-100 border border-slate-300 rounded px-1.5 py-0.5 font-mono">
                          {m.target_date || m.parsed_json?.targetDate}
                        </span>
                      )}
                    </div>
                    {m.parsed_json?.items && m.parsed_json.items.length > 0 && (
                      <div className="text-xs text-teal-800 mt-0.5">
                        {m.parsed_json.items
                          .map((i) => `${i.color ?? ''} ${i.lengthCm ?? 70}cm: ${i.bunches ?? 0} bch`)
                          .join(' · ')}
                      </div>
                    )}
                    <div className="text-xs text-slate-500">{m.sender_name}</div>
                  </td>
                  <td className="text-xs">{m.status}</td>
                  <td className="whitespace-nowrap space-x-2 text-xs">
                    {m.direction === 'in' && m.status === 'pending' && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleApply(m)}
                          className="text-teal-700 font-semibold underline cursor-pointer"
                        >
                          Cargar al sistema
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleMark(m.id, 'ignored')}
                          className="text-slate-500 underline cursor-pointer"
                        >
                          Ignorar
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
              {messages.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-3 text-slate-500 text-xs">
                    Sin mensajes todavía.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
