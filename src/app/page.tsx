'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  FLOWER_COLORS,
  DEFAULT_BOX_PRESETS,
  getSupplierBunchPrice,
  type CustomerRecord,
  type SupplierRecord,
  type FlowerLotRecord,
  type PhysicalVerificationRecord,
  type SpecialPricePeriodRecord,
  type AuditLogRecord,
  type BoxTypePreset,
  type FlowerColorCode,
  type StemMeasure,
  type CustomerPreferredMeasure,
  type AppRole,
  type QuantitiesByMeasureMap,
} from '../types/florcoord';
import {
  INITIAL_CUSTOMERS,
  INITIAL_SUPPLIERS,
  INITIAL_LOTS,
  INITIAL_PRICE_PERIODS,
  INITIAL_VERIFICATIONS,
  DEMO_USER_ID,
  generateValidUuid,
  isValidUuid,
  buildDemoCatalogForFinca,
} from '../data/initialCatalogs';
import {
  runCoordinationEngine,
  parseSmartFlowerText,
  parseCustomerOrderSmartText,
  getIsoWeekInfo,
  getWeekdayNameForDate,
  isCustomerShippingToday,
} from '../lib/coordinationEngine';
import {
  isSupabaseConfigured,
  supabase,
  signInWithOAuthProvider,
} from '../lib/supabase/client';
import { subscribeToFlorCoordRealtime } from '../lib/supabase/realtime';
import { formatBytes, uploadCompanyBackup } from '../lib/backup';
import {
  clearStoredLicense,
  getStoredCode,
  getStoredCustomer,
  loadLicenseWorkspaceFromCloud,
  saveLicenseWorkspaceToCloud,
} from '../lib/license';
import {
  fetchTelegramInbox,
  sendTelegramMessage,
  syncCoordinationSnapshot,
  triggerMissingFlowersFollowup,
  updateTelegramMessageStatus,
  type TelegramLinkRow,
  type TelegramMessageRow,
} from '../lib/telegram';
import {
  ensureAuthenticatedFincaProfile,
  fetchFincaWorkspaceFromSupabase,
  upsertCustomerInSupabase,
  deleteCustomerFromSupabase,
  upsertSupplierInSupabase,
  deleteSupplierFromSupabase,
  upsertFlowerLotInSupabase,
  deleteFlowerLotFromSupabase,
  upsertVerificationInSupabase,
  saveCoordinationSnapshotInSupabase,
  syncFullFincaWorkspaceToSupabase,
  mapDbRowToCustomer,
  mapDbRowToSupplier,
  mapDbRowToLot,
  mapDbRowToVerification,
} from '../lib/supabase/dbService';
import { DocumentsA4Module, type CompanyConfig } from '../components/DocumentsA4Module';
import {
  saveOfflineWorkspaceState,
  loadOfflineWorkspaceState,
  saveDailyReportOffline,
  formatYearMonthLabel,
  getPendingUnsyncedReports,
  markDailyReportSynced,
} from '../lib/offlineDb';
import {
  SuppliersModule,
  PhysicalReceptionModule,
  PricePeriodsModule,
  BackupsAndAuditModule,
  AdminPanelModule,
} from '../components/OperationsSecondaryModules';
import {
  Users,
  Truck,
  Layers,
  FileText,
  ClipboardCheck,
  Database,
  DollarSign,
  Archive,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  Wifi,
  WifiOff,
  Sparkles,
  Search,
  Send,
  Calendar,
  Boxes,
  ArrowRightLeft,
  SlidersHorizontal,
  Eraser,
  Plus,
  Save,
  LogIn,
  LogOut,
  Trash2,
  Building2,
  Bell,
  X,
  RefreshCw,
} from 'lucide-react';

type ActiveModuleId =
  | 'MOD_1_CLIENTES'
  | 'MOD_2_RECEPCION'
  | 'MOD_3_COORDINACION'
  | 'MOD_4_DOCUMENTOS'
  | 'MOD_5_VERIFICACION'
  | 'MOD_6_CATALOGOS'
  | 'MOD_7_TEMPORADAS'
  | 'MOD_8_HISTORICO'
  | 'MOD_ADMIN';

type CoordinationSubTab = 'BALANCE' | 'CLIENTES' | 'TRAZABILIDAD';

const getStorageKeyForUser = (userId: string) =>
  `florcoord_erp_finca_v3_${userId || DEMO_USER_ID}`;

type WaQueueSource = '3A' | '3B';
type WaQueueItem = { id: string; name: string; url: string };

const PLACEHOLDER_WHATSAPP = '593990000000';

/**
 * Devuelve el número de WhatsApp limpio (solo dígitos, con código de país) si es válido,
 * o null si está vacío, incompleto o es el número de relleno.
 * Ecuador: 593 + 9 dígitos móviles que empiezan en 9 (ej. 593991234567).
 * También acepta el formato local 09XXXXXXXX y lo convierte a 593.
 */
const normalizeWhatsappPhone = (raw?: string | null): string | null => {
  let digits = (raw ?? '').replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (/^09\d{8}$/.test(digits)) digits = `593${digits.slice(1)}`;
  if (digits === PLACEHOLDER_WHATSAPP) return null;
  if (digits.startsWith('593')) return /^5939\d{8}$/.test(digits) ? digits : null;
  // Otros países: número internacional de 10 a 15 dígitos
  return /^[1-9]\d{9,14}$/.test(digits) ? digits : null;
};

const buildWhatsappUrl = (phone: string, text: string) =>
  `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;

const getOperationalDateEcuador = () => {
  // El día operativo en Floreli Coordinación inicia todos los días a las 05:00 AM hora Ecuador (10:00 UTC)
  const opNow = new Date(Date.now() - 10 * 3600 * 1000);
  return opNow.toISOString().slice(0, 10);
};

export default function FlorCoordDesktopApp() {
  const todayIsoDate = useMemo(() => getOperationalDateEcuador(), []);

  // Navegación principal y sub-vistas
  const [activeModule, setActiveModule] = useState<ActiveModuleId>('MOD_1_CLIENTES');
  const [coordSubTab, setCoordSubTab] = useState<CoordinationSubTab>('BALANCE');
  const [operationDate, setOperationDate] = useState<string>(todayIsoDate);
  const [appRole, setAppRole] = useState<AppRole>('admin');

  const getActiveLicenseUid = useCallback(() => {
    const code = typeof window !== 'undefined' ? getStoredCode() : null;
    return code ? `license_${code}` : DEMO_USER_ID;
  }, []);

  // Autenticación por Finca (aislada por código de licencia si está activada)
  const [authUserId, setAuthUserId] = useState<string>(() => {
    const code = typeof window !== 'undefined' ? getStoredCode() : null;
    return code ? `license_${code}` : DEMO_USER_ID;
  });
  const [workspaceHydrated, setWorkspaceHydrated] = useState<boolean>(false);
  const [operatorEmail, setOperatorEmail] = useState<string>('modo-prueba@floreli.ec');
  const [isAuthenticatedFinca, setIsAuthenticatedFinca] = useState<boolean>(false);
  const [showAuthModal, setShowAuthModal] = useState<boolean>(false);
  const [authMode, setAuthMode] = useState<'LOGIN' | 'REGISTER'>('LOGIN');
  const [authEmailInput, setAuthEmailInput] = useState<string>('');
  const [authPasswordInput, setAuthPasswordInput] = useState<string>('');
  const [authCompanyNameInput, setAuthCompanyNameInput] = useState<string>('');
  const [authOwnerNameInput, setAuthOwnerNameInput] = useState<string>('');
  const [authStartEmptyCatalog, setAuthStartEmptyCatalog] = useState<boolean>(true);
  const [authLoading, setAuthLoading] = useState<boolean>(false);

  const [cloudConnected, setCloudConnected] = useState<boolean>(isSupabaseConfigured);
  const [isBrowserOnline, setIsBrowserOnline] = useState<boolean>(true);
  const [pendingOfflineSync, setPendingOfflineSync] = useState<boolean>(false);
  const [lastSyncTime, setLastSyncTime] = useState<string>('Sincronizado local + Realtime listo');
  const [isSavingDb, setIsSavingDb] = useState<boolean>(false);

  // Datos institucionales de la Finca activa (usa el nombre de la licencia activada si existe)
  const [company, setCompany] = useState<CompanyConfig>(() => {
    const licensed =
      typeof window !== 'undefined' ? getStoredCustomer().trim().toUpperCase() : '';
    return {
      companyName: licensed || 'FLORELI COORDINACIÓN',
      ownerName: 'ING. COORDINACIÓN GENERAL',
      ruc: '1792847102001',
      phone: '+593 99 123 4567',
      location: 'Cayambe - Tabacundo, Pichincha, Ecuador',
    };
  });

  // Estado reactivo global (inicia limpio sin datos demo; cada finca agrega sus propios clientes y proveedores)
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [lots, setLots] = useState<FlowerLotRecord[]>([]);
  const [verifications, setVerifications] = useState<PhysicalVerificationRecord[]>([]);
  const [specialPeriods, setSpecialPeriods] =
    useState<SpecialPricePeriodRecord[]>(INITIAL_PRICE_PERIODS);
  const [boxPresets, setBoxPresets] = useState<BoxTypePreset[]>(DEFAULT_BOX_PRESETS);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([
    {
      id: generateValidUuid(),
      user_id: DEMO_USER_ID,
      operator_email: 'coordinacion@floreli.ec',
      operator_name: 'Coordinador Principal',
      module: 'SISTEMA',
      action: 'INICIO_SESION_OPERATIVA',
      details_json: { version: 'FlorCoord ERP v3.0 Multi-Finca - 100% Bonches', date: todayIsoDate },
      created_at: new Date().toISOString(),
    },
  ]);

  // Notificación ergonómica no bloqueante
  const [toastMessage, setToastMessage] = useState<{
    text: string;
    type: 'success' | 'warning' | 'info';
  } | null>(null);

  // Avisos e instrucciones del Chat Principal (OWNER) + confirmaciones de proveedores (RESPUESTA_SI / RESPUESTA_NO)
  const [bossMessages, setBossMessages] = useState<TelegramMessageRow[]>([]);
  const [supplierReplies, setSupplierReplies] = useState<TelegramMessageRow[]>([]);
  const [bossModalOpen, setBossModalOpen] = useState<boolean>(false);
  const [bossModalTab, setBossModalTab] = useState<'AVISOS' | 'CONFIRMACIONES' | 'TODOS'>('AVISOS');
  const [seenBossMsgIds, setSeenBossMsgIds] = useState<string[]>([]);
  const [loadingBossMsgs, setLoadingBossMsgs] = useState<boolean>(false);
  const [sendingFollowupTg, setSendingFollowupTg] = useState<boolean>(false);
  const [lastAutoCoordAt, setLastAutoCoordAt] = useState<string>('');

  const seenBossStorageKey = `florcoord_seen_boss_tg_${authUserId}`;

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(seenBossStorageKey) || '[]');
      if (Array.isArray(saved)) setSeenBossMsgIds(saved);
    } catch {
      setSeenBossMsgIds([]);
    }
  }, [seenBossStorageKey]);

  const markBossMessagesSeen = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      setSeenBossMsgIds((prev) => {
        const merged = Array.from(new Set([...prev, ...ids])).slice(-300);
        try {
          localStorage.setItem(seenBossStorageKey, JSON.stringify(merged));
        } catch {
          // ignore
        }
        return merged;
      });
    },
    [seenBossStorageKey]
  );

  const bossNotices = useMemo(
    () => bossMessages.filter((m) => m.kind === 'INSTRUCCION_JEFE' || m.kind === 'OTRO'),
    [bossMessages]
  );

  const unreadBossNoticesCount = useMemo(
    () =>
      bossNotices.filter((m) => !seenBossMsgIds.includes(m.id)).length +
      supplierReplies.filter((m) => m.kind === 'RESPUESTA_SI' && !seenBossMsgIds.includes(m.id))
        .length,
    [bossNotices, supplierReplies, seenBossMsgIds]
  );

  const notify = useCallback(
    (text: string, type: 'success' | 'warning' | 'info' = 'success') => {
      setToastMessage({ text, type });
    },
    []
  );

  useEffect(() => {
    if (!toastMessage) return;
    const t = setTimeout(() => setToastMessage(null), 4200);
    return () => clearTimeout(t);
  }, [toastMessage]);

  // Envío masivo de WhatsApp ("Enviar a todos"): solo proveedores con número válido.
  // Los navegadores bloquean abrir varias pestañas en un solo clic, por eso se usa una
  // cola: se abre el primer chat y el botón "Siguiente" abre los demás uno por uno.
  const [waQueue, setWaQueue] = useState<{
    source: WaQueueSource;
    items: WaQueueItem[];
    nextIndex: number;
  } | null>(null);
  const [waSentIds, setWaSentIds] = useState<Partial<Record<WaQueueSource, string[]>>>({});

  const markWaSent = useCallback((source: WaQueueSource, id: string) => {
    setWaSentIds((prev) => {
      const current = prev[source] ?? [];
      return current.includes(id) ? prev : { ...prev, [source]: [...current, id] };
    });
  }, []);

  const openWaQueueItem = useCallback(
    (source: WaQueueSource, item: WaQueueItem) => {
      window.open(item.url, '_blank', 'noopener,noreferrer');
      markWaSent(source, item.id);
    },
    [markWaSent]
  );

  const startWaQueue = useCallback(
    (source: WaQueueSource, items: WaQueueItem[]) => {
      if (items.length === 0) {
        notify('No hay proveedores con número de WhatsApp válido.', 'warning');
        return;
      }
      openWaQueueItem(source, items[0]);
      if (items.length === 1) {
        setWaQueue(null);
        notify(`Chat de ${items[0].name} abierto. Presiona Enviar en WhatsApp.`, 'success');
        return;
      }
      setWaQueue({ source, items, nextIndex: 1 });
    },
    [notify, openWaQueueItem]
  );

  const advanceWaQueue = useCallback(() => {
    if (!waQueue) return;
    const item = waQueue.items[waQueue.nextIndex];
    if (!item) {
      setWaQueue(null);
      return;
    }
    openWaQueueItem(waQueue.source, item);
    const nextIndex = waQueue.nextIndex + 1;
    if (nextIndex >= waQueue.items.length) {
      setWaQueue(null);
      notify(`Listo: se abrieron los ${waQueue.items.length} chats de WhatsApp.`, 'success');
    } else {
      setWaQueue({ ...waQueue, nextIndex });
    }
  }, [waQueue, openWaQueueItem, notify]);

  const renderWaQueueBar = (source: WaQueueSource) => {
    if (!waQueue || waQueue.source !== source) return null;
    const nextItem = waQueue.items[waQueue.nextIndex];
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border-2 border-[#15803D] bg-[#F0FDF4] px-3 py-2">
        <span className="text-xs font-semibold text-[#166534]">
          Enviados {waQueue.nextIndex} de {waQueue.items.length}. Envía el mensaje en WhatsApp y
          luego abre el siguiente.
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={advanceWaQueue}
            className="px-3 py-1.5 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            Siguiente: {nextItem?.name} ({waQueue.nextIndex + 1}/{waQueue.items.length})
          </button>
          <button
            type="button"
            onClick={() => setWaQueue(null)}
            className="px-3 py-1.5 rounded-lg bg-[#EEF2F6] hover:bg-[#E2E8F0] text-[#1E293B] text-xs font-bold cursor-pointer"
          >
            Detener
          </button>
        </div>
      </div>
    );
  };

  // Función para cargar el espacio de trabajo de una finca (desde BD Local Sin Internet o Supabase Cloud)
  const loadWorkspaceForUser = useCallback(
    async (userId: string, email: string, isRealAuth: boolean) => {
      const storageKey = getStorageKeyForUser(userId);

      // 1. Intentar hidratar primero desde IndexedDB / localStorage para funcionar 100% sin internet
      let loadedLocal = false;
      let hasPendingOfflineChanges = false;

      const idbRecord = await loadOfflineWorkspaceState(userId);
      if (idbRecord) {
        if (idbRecord.company) {
          const rawCompName = String(idbRecord.company.companyName ?? '').trim();
          const licensedName = getStoredCustomer().trim().toUpperCase();
          setCompany({
            ...idbRecord.company,
            companyName:
              !rawCompName ||
              rawCompName === 'FLORELI COORDINACIÓN (MODO DEMO)' ||
              rawCompName === 'MI FINCA EXPORT S.A.' ||
              rawCompName === 'FINCA EMILIA FLOWER'
                ? licensedName || 'FLORELI COORDINACIÓN'
                : rawCompName,
          });
        }
        if (Array.isArray(idbRecord.customers)) setCustomers(idbRecord.customers);
        if (Array.isArray(idbRecord.suppliers)) setSuppliers(idbRecord.suppliers);
        if (Array.isArray(idbRecord.lots)) setLots(idbRecord.lots);
        if (Array.isArray(idbRecord.verifications)) setVerifications(idbRecord.verifications);
        if (Array.isArray(idbRecord.specialPeriods)) setSpecialPeriods(idbRecord.specialPeriods);
        if (Array.isArray(idbRecord.boxPresets)) setBoxPresets(idbRecord.boxPresets);
        hasPendingOfflineChanges = Boolean(idbRecord.pendingSync);
        setPendingOfflineSync(hasPendingOfflineChanges);
        loadedLocal = true;
      } else {
        try {
          const saved = localStorage.getItem(storageKey);
          if (saved) {
            const parsed = JSON.parse(saved);
            if (parsed.company) {
              const rawCompName = String(parsed.company.companyName ?? '').trim();
              const licensedName = getStoredCustomer().trim().toUpperCase();
              setCompany({
                ...parsed.company,
                companyName:
                  !rawCompName ||
                  rawCompName === 'FLORELI COORDINACIÓN (MODO DEMO)' ||
                  rawCompName === 'MI FINCA EXPORT S.A.' ||
                  rawCompName === 'FINCA EMILIA FLOWER'
                    ? licensedName || 'FLORELI COORDINACIÓN'
                    : rawCompName,
              });
            }
            if (Array.isArray(parsed.customers)) setCustomers(parsed.customers);
            if (Array.isArray(parsed.suppliers)) setSuppliers(parsed.suppliers);
            if (Array.isArray(parsed.lots)) setLots(parsed.lots);
            if (Array.isArray(parsed.verifications)) setVerifications(parsed.verifications);
            if (Array.isArray(parsed.specialPeriods)) setSpecialPeriods(parsed.specialPeriods);
            if (Array.isArray(parsed.boxPresets)) setBoxPresets(parsed.boxPresets);
            loadedLocal = true;
          }
        } catch {
          // Ignorar error de lectura local
        }
      }

      // 1B. Si tiene código de licencia y hay internet, recuperar datos de esa licencia desde la nube
      const onlineNow = typeof navigator !== 'undefined' ? navigator.onLine : true;
      const activeCode = getStoredCode();
      if (onlineNow && activeCode && isSupabaseConfigured) {
        try {
          const cloudLic = await loadLicenseWorkspaceFromCloud();
          if (cloudLic.found && cloudLic.workspace) {
            const ws = cloudLic.workspace as Record<string, unknown>;
            const cloudHasData =
              (Array.isArray(ws.customers) && ws.customers.length > 0) ||
              (Array.isArray(ws.suppliers) && ws.suppliers.length > 0) ||
              (Array.isArray(ws.lots) && ws.lots.length > 0);
            const localHasData =
              (idbRecord?.customers?.length ?? 0) > 0 ||
              (idbRecord?.suppliers?.length ?? 0) > 0 ||
              (idbRecord?.lots?.length ?? 0) > 0;
            const localTime = idbRecord?.updatedAt ? new Date(idbRecord.updatedAt).getTime() : 0;
            const cloudTime = cloudLic.updatedAt ? new Date(cloudLic.updatedAt).getTime() : 0;
            // Nunca sobrescribir datos locales reales con un estado vacío de la nube
            if (cloudHasData && (!localHasData || cloudTime > localTime)) {
              if (ws.company) setCompany(ws.company as CompanyConfig);
              if (Array.isArray(ws.customers)) setCustomers(ws.customers as CustomerRecord[]);
              if (Array.isArray(ws.suppliers)) setSuppliers(ws.suppliers as SupplierRecord[]);
              if (Array.isArray(ws.lots)) setLots(ws.lots as FlowerLotRecord[]);
              if (Array.isArray(ws.verifications))
                setVerifications(ws.verifications as PhysicalVerificationRecord[]);
              if (Array.isArray(ws.specialPeriods))
                setSpecialPeriods(ws.specialPeriods as SpecialPricePeriodRecord[]);
              if (Array.isArray(ws.boxPresets)) setBoxPresets(ws.boxPresets as BoxTypePreset[]);
              loadedLocal = true;
            }
          }
        } catch {
          // Si falla la nube, seguimos trabajando con los datos locales sin interrumpir
        }
      }

      // 2. Solo usar sincronización legacy de Supabase Auth si NO hay licencia activa
      if (!activeCode && onlineNow && isRealAuth && isSupabaseConfigured && !hasPendingOfflineChanges) {
        await ensureAuthenticatedFincaProfile({ userId, email });
        const cloudData = await fetchFincaWorkspaceFromSupabase(userId);
        if (cloudData) {
          const hasCloudRecords =
            cloudData.suppliers.length > 0 ||
            cloudData.customers.length > 0 ||
            cloudData.lots.length > 0;

          if (hasCloudRecords || !loadedLocal) {
            setCompany(cloudData.company);
            setBoxPresets(cloudData.boxPresets);
            setSuppliers(cloudData.suppliers);
            setCustomers(cloudData.customers);
            setLots(cloudData.lots);
            setVerifications(cloudData.verifications);
            if (cloudData.specialPeriods.length > 0) {
              setSpecialPeriods(cloudData.specialPeriods);
            }
          }
          setLastSyncTime(
            `Nube Finca sincronizada (${cloudData.suppliers.length} prov, ${cloudData.customers.length} cli)`
          );
        }
      }

      setWorkspaceHydrated(true);
    },
    []
  );

  // Detectar sesión de Supabase Auth al iniciar y suscribir a cambios Realtime
  useEffect(() => {
    let mounted = true;

    async function initAuthAndData() {
      // Si hay código de licencia activo, SIEMPRE usar la sesión aislada de esa licencia
      // (evita mezclarse con la sesión de /admin en el mismo navegador)
      if (getStoredCode()) {
        if (mounted) {
          const licUid = getActiveLicenseUid();
          setAuthUserId(licUid);
          setOperatorEmail('licencia@floreli.ec');
          setIsAuthenticatedFinca(false);
          await loadWorkspaceForUser(licUid, 'licencia@floreli.ec', false);
        }
        return;
      }

      if (isSupabaseConfigured) {
        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (mounted && session?.user) {
          const uid = session.user.id;
          const mail = session.user.email ?? 'finca@florcoord.ec';
          setAuthUserId(uid);
          setOperatorEmail(mail);
          setIsAuthenticatedFinca(true);
          setCloudConnected(true);
          await loadWorkspaceForUser(uid, mail, true);
          return;
        }
      }

      if (mounted) {
        const licUid = getActiveLicenseUid();
        setAuthUserId(licUid);
        await loadWorkspaceForUser(licUid, 'licencia@floreli.ec', false);
      }
    }

    void initAuthAndData();

    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!mounted) return;
      if (getStoredCode()) return; // La licencia activa tiene prioridad sobre la sesión de /admin
      if (session?.user) {
        const uid = session.user.id;
        const mail = session.user.email ?? 'finca@florcoord.ec';
        setAuthUserId(uid);
        setOperatorEmail(mail);
        setIsAuthenticatedFinca(true);
        setCloudConnected(true);
        void loadWorkspaceForUser(uid, mail, true);
      } else {
        const licUid = getActiveLicenseUid();
        setAuthUserId(licUid);
        setOperatorEmail('licencia@floreli.ec');
        setIsAuthenticatedFinca(false);
        void loadWorkspaceForUser(licUid, 'licencia@floreli.ec', false);
      }
    });

    const unsubscribeRealtime = subscribeToFlorCoordRealtime({
      onTableChange: (change) => {
        setLastSyncTime(
          `Realtime (${change.table}: ${change.eventType}) ${new Date().toLocaleTimeString()}`
        );

        const recUserId = String(
          change.newRecord?.user_id ?? change.oldRecord?.user_id ?? ''
        );
        if (recUserId && recUserId !== authUserId) return;

        if (change.table === 'clientes') {
          if (change.eventType === 'DELETE' && change.oldRecord?.id) {
            setCustomers((prev) => prev.filter((c) => c.id !== String(change.oldRecord?.id)));
          } else if (change.newRecord) {
            const mapped = mapDbRowToCustomer(change.newRecord);
            setCustomers((prev) => {
              const exists = prev.some((c) => c.id === mapped.id);
              return exists
                ? prev.map((c) => (c.id === mapped.id ? mapped : c))
                : [...prev, mapped];
            });
          }
        } else if (change.table === 'proveedores') {
          if (change.eventType === 'DELETE' && change.oldRecord?.id) {
            setSuppliers((prev) => prev.filter((s) => s.id !== String(change.oldRecord?.id)));
          } else if (change.newRecord) {
            const mapped = mapDbRowToSupplier(change.newRecord);
            setSuppliers((prev) => {
              const exists = prev.some((s) => s.id === mapped.id);
              return exists
                ? prev.map((s) => (s.id === mapped.id ? mapped : s))
                : [...prev, mapped];
            });
          }
        } else if (change.table === 'recepciones_lotes') {
          if (change.eventType === 'DELETE' && change.oldRecord?.id) {
            setLots((prev) => prev.filter((l) => l.id !== String(change.oldRecord?.id)));
          } else if (change.newRecord) {
            const mapped = mapDbRowToLot(change.newRecord);
            setLots((prev) => {
              const exists = prev.some((l) => l.id === mapped.id);
              return exists
                ? prev.map((l) => (l.id === mapped.id ? mapped : l))
                : [mapped, ...prev];
            });
          }
        } else if (change.table === 'verificaciones_fisicas' && change.newRecord) {
          const mapped = mapDbRowToVerification(change.newRecord);
          setVerifications((prev) => {
            const exists = prev.some((v) => v.id === mapped.id);
            return exists
              ? prev.map((v) => (v.id === mapped.id ? mapped : v))
              : [mapped, ...prev];
          });
        }
      },
      onStatusChange: (status) => {
        if (status === 'SUBSCRIBED') setCloudConnected(true);
      },
    });

    return () => {
      mounted = false;
      authListener.subscription.unsubscribe();
      void unsubscribeRealtime();
    };
  }, [authUserId, loadWorkspaceForUser]);

  // Temporada especial activa
  const activeSpecialPeriod = useMemo(
    () => specialPeriods.find((sp) => sp.is_active) ?? null,
    [specialPeriods]
  );

  // Motor de Coordinación y Liquidación por Bonche en Tiempo Real
  const engineResult = useMemo(
    () =>
      runCoordinationEngine({
        customers,
        suppliers,
        lots,
        verifications,
        activeSpecialPeriod,
        operationDate,
      }),
    [customers, suppliers, lots, verifications, activeSpecialPeriod, operationDate]
  );

  // Auto-coordinación y sincronización instantánea cada vez que entra un pedido u oferta
  useEffect(() => {
    if (!workspaceHydrated) return;
    setLastAutoCoordAt(
      new Date().toLocaleTimeString('es-EC', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    );
    const timer = setTimeout(() => {
      const missingItems = engineResult.colorBalances.filter((c) => c.balanceBunches < 0);
      const missingByColor: Record<string, number> = {};
      for (const c of missingItems) {
        missingByColor[c.color] = Math.abs(c.balanceBunches);
      }
      const totalMissing = missingItems.reduce((acc, c) => acc + Math.abs(c.balanceBunches), 0);
      const opDayLabel = getWeekdayNameForDate(operationDate);
      const lines = [
        `📊 INFORME DE COORDINACIÓN — ${company.companyName || 'FLORELI'} (${opDayLabel} ${operationDate})`,
        `• Pedido total: ${engineResult.totalDemandBunches} bch`,
        `• Oferta recibida: ${engineResult.totalSupplyBunches} bch`,
        `• Cubierto: ${engineResult.totalAssignedBunches} bch | Faltan: ${totalMissing} bch`,
      ];

      // Detalle de qué colores y bonches ha dado cada proveedor hoy
      const todayLotsForReport = lots.filter((l) => l.operation_date === operationDate);
      if (todayLotsForReport.length > 0) {
        const supTotals = new Map<
          string,
          { name: string; total: number; byColor: Map<string, number> }
        >();
        for (const lot of todayLotsForReport) {
          const sup =
            suppliers.find((s) => s.id === lot.supplier_id) ??
            suppliers.find((s) => s.code === lot.supplier_id);
          const supKey = sup?.id ?? lot.supplier_id;
          const supName = sup?.name ?? 'PROVEEDOR';
          let entry = supTotals.get(supKey);
          if (!entry) {
            entry = { name: supName, total: 0, byColor: new Map() };
            supTotals.set(supKey, entry);
          }
          for (const cDef of FLOWER_COLORS) {
            const mMap = lot.quantities_by_measure_json?.[cDef.code];
            if (!mMap) continue;
            const qty = (mMap['70'] ?? 0) + (mMap['65'] ?? 0) + (mMap['60'] ?? 0);
            if (qty > 0) {
              entry.byColor.set(cDef.label, Number(((entry.byColor.get(cDef.label) ?? 0) + qty).toFixed(1)));
              entry.total = Number((entry.total + qty).toFixed(1));
            }
          }
        }
        const supLines = Array.from(supTotals.values())
          .filter((e) => e.total > 0)
          .map((e) => {
            const colorsStr = Array.from(e.byColor.entries())
              .map(([lbl, q]) => `${lbl} ${q}`)
              .join(', ');
            return `• ${e.name} (${e.total} bch): ${colorsStr}`;
          });
        if (supLines.length > 0) {
          lines.push('', '🚚 Flor dada por cada proveedor hoy:', ...supLines);
        }
      }

      if (missingItems.length > 0) {
        lines.push('', '🔴 Colores faltantes:');
        for (const c of missingItems) {
          lines.push(
            `• ${c.label}: faltan ${Math.abs(c.balanceBunches)} bch (pedido ${c.totalDemandBunches} / oferta ${c.totalSupplyBunches})`
          );
        }
      } else if (engineResult.totalDemandBunches > 0) {
        lines.push('', '✅ Todos los colores del pedido están cubiertos.');
      }
      if (engineResult.tomorrowFixedReserves.length > 0) {
        lines.push(
          '',
          `📦 Sobrante de HOY para GUARDAR para mañana (${engineResult.tomorrowDayName} - pedidos fijos):`
        );
        for (const r of engineResult.tomorrowFixedReserves) {
          lines.push(
            `• ${r.label}: guardar ${r.reserveBunches} bch (sobran ${r.surplusTodayBunches} bch hoy · mañana piden ${r.tomorrowDemandBunches} bch)`
          );
        }
      }
      void syncCoordinationSnapshot({
        operationDate,
        summaryText: lines.join('\n'),
        missingByColor,
        totalDemand: engineResult.totalDemandBunches,
        totalSupply: engineResult.totalSupplyBunches,
        totalAssigned: engineResult.totalAssignedBunches,
        totalMissing,
      }).catch(() => undefined);
    }, 500);
    return () => clearTimeout(timer);
  }, [workspaceHydrated, engineResult, company.companyName, operationDate, lots, suppliers]);

  // Cierre automático del día anterior y apertura de nueva coordinación a las 05:00 AM (Ecuador)
  const dailyRolloverStateRef = React.useRef({
    customers,
    suppliers,
    lots,
    verifications,
    specialPeriods,
    boxPresets,
    company,
    activeSpecialPeriod,
    authUserId,
  });
  dailyRolloverStateRef.current = {
    customers,
    suppliers,
    lots,
    verifications,
    specialPeriods,
    boxPresets,
    company,
    activeSpecialPeriod,
    authUserId,
  };

  useEffect(() => {
    if (!workspaceHydrated) return;
    const key = `florcoord_last_op_date_${authUserId}`;

    const checkAndRollover = async () => {
      const currentOpDate = getOperationalDateEcuador();
      const storedOpDate = localStorage.getItem(key);
      const snap = dailyRolloverStateRef.current;

      // Detectar también pedidos eventuales arrastrados de días anteriores aunque sea el primer arranque del día
      const stalePrevDates = snap.customers
        .filter((c) => !c.is_fixed_order && c.is_today_order && c.updated_at)
        .map((c) => new Date(Date.parse(c.updated_at) - 10 * 3600 * 1000).toISOString().slice(0, 10))
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d < currentOpDate);

      const staleLotDates = snap.lots
        .map((l) => l.operation_date)
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d < currentOpDate);

      const effectivePrevDate =
        storedOpDate && storedOpDate < currentOpDate
          ? storedOpDate
          : stalePrevDates[0] || staleLotDates[0] || null;

      if (!effectivePrevDate) {
        if (storedOpDate !== currentOpDate) localStorage.setItem(key, currentOpDate);
        if (operationDate !== currentOpDate) setOperationDate(currentOpDate);
        return;
      }

      // Marcamos primero para evitar doble ejecución
      localStorage.setItem(key, currentOpDate);
      const prevDateToArchive = effectivePrevDate;

      // 1. Calcular y guardar automáticamente el informe del día anterior en Histórico + Respaldo comprimido
      const prevLots = snap.lots.filter((l) => l.operation_date === prevDateToArchive);
      const prevVers = snap.verifications.filter((v) => v.operation_date === prevDateToArchive);
      const prevCoord = runCoordinationEngine({
        customers: snap.customers,
        suppliers: snap.suppliers,
        lots: snap.lots,
        verifications: snap.verifications,
        activeSpecialPeriod: snap.activeSpecialPeriod,
        operationDate: prevDateToArchive,
      });

      const hadActivity =
        prevLots.length > 0 ||
        prevCoord.totalDemandBunches > 0 ||
        prevCoord.totalSupplyBunches > 0;

      if (hadActivity) {
        const ym = prevDateToArchive.slice(0, 7);
        const totalNetPayableUsd = Number(
          prevCoord.supplierSettlements
            .reduce((acc, s) => acc + s.netPayableUsd, 0)
            .toFixed(2)
        );
        await saveDailyReportOffline({
          reportKey: `${snap.authUserId}__${prevDateToArchive}`,
          userId: snap.authUserId,
          operationDate: prevDateToArchive,
          yearMonth: ym,
          monthLabel: formatYearMonthLabel(ym),
          company: snap.company,
          coordination: prevCoord,
          customers: snap.customers,
          verifications: prevVers,
          lotsCount: prevLots.length,
          totalSupplyBunches: prevCoord.totalSupplyBunches,
          totalDemandBunches: prevCoord.totalDemandBunches,
          totalAssignedBunches: prevCoord.totalAssignedBunches,
          totalNetPayableUsd,
          syncedToCloud: false,
          savedAt: new Date().toISOString(),
        });

        // Subir respaldo comprimido (.json.gz) a Supabase (solo conserva los últimos 10 por empresa)
        if (getStoredCode()) {
          void uploadCompanyBackup(
            {
              archivedDate: prevDateToArchive,
              company: snap.company,
              customers: snap.customers,
              suppliers: snap.suppliers,
              lots: prevLots,
              verifications: prevVers,
              coordination: prevCoord,
            },
            `Cierre automático ${prevDateToArchive}`
          ).catch(() => undefined);
        }
      }

      // 2. Iniciar la nueva coordinación del día (05:00 AM):
      //    - Clientes eventuales de días anteriores: se limpian (se conservan solo los pedidos nuevos de HOY)
      //    - Clientes FIJOS: se conservan sus cantidades y días fijos (se activan solos si hoy es su día)
      //    - Ofertas: se conservan únicamente las ofertas ya registradas para hoy o días futuros
      setOperationDate(currentOpDate);
      setCustomers((prev) =>
        prev.map((c) => {
          const cleanNotes = (c.packing_notes || '')
            .replace(/\[NO_HOY:\d{4}-\d{2}-\d{2}\]/g, '')
            .replace(/\s*\|\s*$/, '')
            .trim();
          if (c.is_fixed_order) {
            return {
              ...c,
              is_today_order: false,
              order_status: 'PROGRAMADO',
              packing_notes: cleanNotes,
              updated_at: new Date().toISOString(),
            };
          }
          const updatedOpDate = c.updated_at
            ? new Date(Date.parse(c.updated_at) - 10 * 3600 * 1000).toISOString().slice(0, 10)
            : '';
          if (updatedOpDate >= currentOpDate) {
            // Pedido nuevo ya registrado HOY (ej. enviado hoy por Telegram) — conservarlo intacto
            return c;
          }
          return {
            ...c,
            is_today_order: false,
            order_status: 'PROGRAMADO',
            packing_notes: cleanNotes,
            updated_at: new Date().toISOString(),
          };
        })
      );
      setLots((prev) => prev.filter((l) => l.operation_date >= currentOpDate));
      setVerifications((prev) => prev.filter((v) => v.operation_date >= currentOpDate));

      notify(
        `🌅 Nueva coordinación iniciada (${currentOpDate} · 05:00 AM). El día anterior (${prevDateToArchive}) quedó guardado automáticamente en Histórico y Respaldos.`,
        'success'
      );
    };

    void checkAndRollover();
    const id = setInterval(() => void checkAndRollover(), 60000);
    return () => clearInterval(id);
  }, [workspaceHydrated, authUserId, operationDate, notify]);

  // Guardado automático en BD Sin Internet (IndexedDB + localStorage) aislado por Finca (user_id)
  // IMPORTANTE: solo guarda DESPUÉS de hidratar para nunca sobrescribir los datos guardados con [].
  useEffect(() => {
    if (!workspaceHydrated) return;
    const onlineNow = typeof navigator !== 'undefined' ? navigator.onLine : true;
    const isPending = !onlineNow || pendingOfflineSync;

    try {
      const storageKey = getStorageKeyForUser(authUserId);
      localStorage.setItem(
        storageKey,
        JSON.stringify({
          company,
          customers,
          suppliers,
          lots,
          verifications,
          specialPeriods,
          boxPresets,
        })
      );
    } catch {
      // Ignorar si quota excedida
    }

    void saveOfflineWorkspaceState({
      userId: authUserId,
      company,
      customers,
      suppliers,
      lots,
      verifications,
      specialPeriods,
      boxPresets,
      pendingSync: isPending,
      updatedAt: new Date().toISOString(),
    });
  }, [
    workspaceHydrated,
    authUserId,
    company,
    customers,
    suppliers,
    lots,
    verifications,
    specialPeriods,
    boxPresets,
    pendingOfflineSync,
  ]);

  // Sincronización automática a la nube por código de licencia (al editar o al recuperar internet)
  useEffect(() => {
    if (!workspaceHydrated || !getStoredCode()) return;
    const payload = {
      company,
      customers,
      suppliers,
      lots,
      verifications,
      specialPeriods,
      boxPresets,
    };
    const pushNow = () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      void saveLicenseWorkspaceToCloud(payload).catch(() => undefined);
    };
    const timer = setTimeout(pushNow, 2500);
    window.addEventListener('online', pushNow);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', pushNow);
    };
  }, [
    workspaceHydrated,
    company,
    customers,
    suppliers,
    lots,
    verifications,
    specialPeriods,
    boxPresets,
  ]);

  const suppliersRef = React.useRef<SupplierRecord[]>(suppliers);
  suppliersRef.current = suppliers;

  const applyTelegramMessage = useCallback(
    async (msg: TelegramMessageRow): Promise<boolean> => {
      const appliedKey = `florcoord_applied_tg_ids_${authUserId}`;
      const appliedIds: string[] = (() => {
        try {
          return JSON.parse(localStorage.getItem(appliedKey) || '[]');
        } catch {
          return [];
        }
      })();
      if (appliedIds.includes(msg.id)) return true;
      localStorage.setItem(appliedKey, JSON.stringify([...appliedIds.slice(-300), msg.id]));

      const norm = (s: string) =>
        s
          .toUpperCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/\b(SENORA|SRA\.?|DON|DOÑA|FINCA)\b/g, '')
          .replace(/[^A-Z0-9 ]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();

      // Similitud difusa (Levenshtein + coincidencia parcial) para emparejar nombres mal escritos o pronunciados
      const similarity = (a: string, b: string): number => {
        if (!a || !b) return 0;
        if (a === b) return 1;
        if (a.length > 2 && b.length > 2 && (a.includes(b) || b.includes(a))) return 0.9;
        const m = a.length;
        const n = b.length;
        const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
        for (let i = 1; i <= m; i++) {
          let prev = dp[0];
          dp[0] = i;
          for (let j = 1; j <= n; j++) {
            const tmp = dp[j];
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
            prev = tmp;
          }
        }
        return 1 - dp[n] / Math.max(m, n);
      };

      const findClosestIndex = <T extends { name: string }>(list: T[], targetNorm: string): number => {
        const targetWords = targetNorm.split(' ').filter(Boolean);
        let bestIdx = -1;
        let bestScore = 0;
        list.forEach((item, i) => {
          const itemNorm = norm(item.name);
          const itemWords = itemNorm.split(' ').filter(Boolean);
          // Nunca fusionar dos personas distintas que solo comparten apellido (ej. "MARCO UNAUCHO" vs "MIRIAN UNAUCHO")
          if (targetWords.length >= 2 && itemWords.length >= 2) {
            const firstWordSim = similarity(itemWords[0], targetWords[0]);
            if (firstWordSim < 0.65) return;
          }
          const score = similarity(itemNorm, targetNorm);
          if (score > bestScore) {
            bestScore = score;
            bestIdx = i;
          }
        });
        const minThreshold = targetWords.length >= 2 ? 0.78 : 0.72;
        return bestScore >= minThreshold ? bestIdx : -1;
      };

      const items = msg.parsed_json?.items ?? [];
      const targetDate = msg.target_date || msg.parsed_json?.targetDate || operationDate;
      const partyRaw = (msg.parsed_json?.partyName || msg.sender_name || 'TELEGRAM')
        .trim()
        .toUpperCase();
      const partyNorm = norm(partyRaw);
      const validColors = new Set<FlowerColorCode>([
        'BLANCO', 'MORADO', 'LAVENDER', 'FUXIA', 'ROSADO', 'AMARILLO',
        'APRICO', 'REDISH', 'RUBI', 'BEBE', 'MAUVE', 'BICOLOR', 'ASSORTED', 'MOLUCELLAS',
      ]);

      // Comando: INSTRUCCION_JEFE (avisos del chat principal, ej. "hoy no sale tal cliente -> pasar a mañana" o "hoy no coordinen esto")
      if (msg.kind === 'INSTRUCCION_JEFE') {
        const action = msg.parsed_json?.bossAction;
        if (action === 'MOVER_MANANA' && partyNorm) {
          let movedName = '';
          setCustomers((prev) => {
            const idx = findClosestIndex(prev, partyNorm);
            if (idx < 0) return prev;
            const next = [...prev];
            const existing = { ...next[idx] };
            movedName = existing.name;
            existing.is_today_order = false;
            existing.order_status = 'PROGRAMADO';
            const pauseTag = `[NO_HOY:${operationDate}]`;
            const baseNotes = existing.packing_notes || '';
            existing.packing_notes = `${baseNotes ? `${baseNotes} | ` : ''}${pauseTag} Pasa para mañana (${targetDate}) por aviso del Chat Principal`;
            existing.updated_at = new Date().toISOString();
            next[idx] = existing;
            return next;
          });
          notify(
            movedName
              ? `🔔 Aviso del Chat Principal: ${movedName} movido a PARA MAÑANA (no sale hoy).`
              : `🔔 Nuevo aviso del Chat Principal: ${msg.parsed_json?.summary || msg.raw_text.slice(0, 90)}`,
            'warning'
          );
        } else {
          notify(
            `🔔 Nuevo aviso del Chat Principal: ${msg.parsed_json?.summary || msg.raw_text.slice(0, 90)}`,
            'warning'
          );
        }
        return true;
      }

      // Comando: PEDIDO_CLIENTE o AGREGAR_CLIENTE (con o sin flores)
      if (msg.kind === 'PEDIDO_CLIENTE' || msg.kind === 'AGREGAR_CLIENTE') {
        const isToday = targetDate === operationDate;
        const demandDelta: Partial<Record<FlowerColorCode, number>> = {};
        for (const it of items) {
          const col = String(it.color || 'BLANCO').toUpperCase() as FlowerColorCode;
          if (!validColors.has(col)) continue;
          demandDelta[col] = (demandDelta[col] ?? 0) + Math.max(0, Number(it.bunches) || 0);
        }

        setCustomers((prev) => {
          const idx = findClosestIndex(prev, partyNorm);
          if (idx >= 0) {
            if (msg.kind === 'AGREGAR_CLIENTE' && items.length === 0) return prev;
            const next = [...prev];
            const existing = { ...next[idx] };
            const alreadyActiveToday = isCustomerShippingToday(existing, operationDate);
            const demand: Partial<Record<FlowerColorCode, number>> = alreadyActiveToday
              ? { ...existing.demand_by_color_bunches }
              : {};
            for (const [col, qty] of Object.entries(demandDelta) as [FlowerColorCode, number][]) {
              demand[col] = (demand[col] ?? 0) + qty;
            }
            existing.demand_by_color_bunches = demand;
            if (isToday) {
              existing.is_today_order = true;
              existing.order_status = 'HOY';
            }
            existing.updated_at = new Date().toISOString();
            next[idx] = existing;
            return next;
          }
          const newCust: CustomerRecord = {
            id: `cust-tg-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            user_id: authUserId,
            code: `CLI-${String(prev.length + 1).padStart(3, '0')}`,
            name: partyRaw,
            order_status: isToday && items.length > 0 ? 'HOY' : 'PROGRAMADO',
            is_today_order: isToday && items.length > 0,
            is_fixed_order: false,
            fixed_days: [],
            box_type_id: boxPresets[0]?.id ?? 'HB',
            bunches_per_box: 18,
            preferred_measure: '70',
            presentation: 'EMPAPELADO_PAPEL_CAPUCHON',
            demand_by_color_bunches: demandDelta,
            packing_notes: `Cargado desde Telegram (${targetDate})`,
            priority_level: prev.length + 1,
            updated_at: new Date().toISOString(),
          };
          return [...prev, newCust];
        });
        if (items.length > 0) {
          notify(`🔄 Pedido de ${partyRaw} cargado y coordinado automáticamente.`, 'success');
        }
        return true;
      }

      // Comando: AGREGAR_PROVEEDOR / OFERTA_PROVEEDOR / RESPUESTA_SI / AGREGAR_EXTRA_PROVEEDOR
      if (
        msg.kind === 'AGREGAR_PROVEEDOR' ||
        msg.kind === 'OFERTA_PROVEEDOR' ||
        msg.kind === 'RESPUESTA_SI' ||
        msg.kind === 'AGREGAR_EXTRA_PROVEEDOR'
      ) {
        let supId = '';
        const currentSups = suppliersRef.current;
        const supIdx = findClosestIndex(currentSups, partyNorm);
        const existingSup = supIdx >= 0 ? currentSups[supIdx] : undefined;
        if (existingSup) {
          supId = existingSup.id;
        } else {
          supId = `sup-tg-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
          const newSup: SupplierRecord = {
            id: supId,
            user_id: authUserId,
            code: `PROV-${String(currentSups.length + 1).padStart(3, '0')}`,
            name: partyRaw,
            supplier_type: 'NO_FIJO',
            fixed_days: [],
            price_per_measure_json: { '60': 0.38, '65': 0.42, '70': 0.46 },
            price_per_color_json: {},
            default_price: 0.42,
            enabled_colors: items
              .map((i) => String(i.color || 'BLANCO').toUpperCase() as FlowerColorCode)
              .filter((c) => validColors.has(c)),
            phone_whatsapp: '',
            manager_name: msg.sender_name || partyRaw,
            notes: 'Creado automáticamente desde Telegram',
            is_active: true,
            updated_at: new Date().toISOString(),
          };
          suppliersRef.current = [...currentSups, newSup];
          setSuppliers((prev) =>
            prev.some((s) => s.id === supId) ? prev : [...prev, newSup]
          );
        }

        if (items.length === 0) {
          if (msg.kind === 'RESPUESTA_SI') {
            notify(
              `✅ ${existingSup?.name || partyRaw} contestó que SÍ nos ayuda con la flor: "${msg.raw_text.slice(0, 70)}"`,
              'success'
            );
            return true;
          }
          return msg.kind === 'AGREGAR_PROVEEDOR';
        }

        const qMap: Partial<Record<FlowerColorCode, Partial<Record<StemMeasure, number>>>> = {};
        let totalBch = 0;
        for (const it of items) {
          const col = String(it.color || 'BLANCO').toUpperCase() as FlowerColorCode;
          if (!validColors.has(col)) continue;
          const m: StemMeasure = it.lengthCm === 60 ? '60' : it.lengthCm === 65 ? '65' : '70';
          const bch = Math.max(0, Math.round(Number(it.bunches) || 0));
          if (!bch) continue;
          qMap[col] = { ...(qMap[col] ?? {}), [m]: ((qMap[col] ?? {})[m] ?? 0) + bch };
          totalBch += bch;
        }
        if (totalBch === 0) return msg.kind === 'AGREGAR_PROVEEDOR';

        const isExtra = msg.kind === 'RESPUESTA_SI' || msg.kind === 'AGREGAR_EXTRA_PROVEEDOR';
        const newLot: FlowerLotRecord = {
          id: `lot-tg-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          user_id: authUserId,
          operation_date: targetDate,
          supplier_id: supId,
          is_additional: isExtra,
          quality_status: 'BUENO',
          quantities_by_measure_json: qMap,
          total_bunches: totalBch,
          estimated_amount_usd: Number((totalBch * 0.42).toFixed(2)),
          notes: `${isExtra ? 'EXTRA ' : ''}Telegram (${targetDate}): ${msg.parsed_json?.summary ?? msg.raw_text.slice(0, 80)}`,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        setLots((prev) => [...prev, newLot]);
        if (msg.kind === 'RESPUESTA_SI') {
          notify(
            `✅ ${existingSup?.name || partyRaw} confirmó que SÍ ayuda (+${totalBch} bch adicionales coordinados).`,
            'success'
          );
        } else {
          notify(
            `🔄 Oferta de ${existingSup?.name || partyRaw} (+${totalBch} bch) cargada y coordinada automáticamente.`,
            'success'
          );
        }
        return true;
      }
      return false;
    },
    [authUserId, boxPresets, notify, operationDate]
  );

  const applyTelegramRef = React.useRef<((msg: TelegramMessageRow) => Promise<boolean>) | null>(null);
  applyTelegramRef.current = applyTelegramMessage;

  const extractBossMessages = useCallback((rows: TelegramMessageRow[]) => {
    return rows.filter(
      (m) =>
        m.direction === 'in' &&
        (m.parsed_json?.isOwner === true ||
          m.kind === 'INSTRUCCION_JEFE' ||
          m.kind === 'AGREGAR_CLIENTE' ||
          m.kind === 'AGREGAR_PROVEEDOR' ||
          m.kind === 'AGREGAR_EXTRA_PROVEEDOR' ||
          m.kind === 'PEDIDO_CLIENTE')
    );
  }, []);

  const extractSupplierReplies = useCallback((rows: TelegramMessageRow[]) => {
    return rows.filter(
      (m) => m.direction === 'in' && (m.kind === 'RESPUESTA_SI' || m.kind === 'RESPUESTA_NO')
    );
  }, []);

  const refreshBossMessages = useCallback(async () => {
    if (!getStoredCode()) return;
    setLoadingBossMsgs(true);
    try {
      const latest = await fetchTelegramInbox(100);
      setBossMessages(extractBossMessages(latest));
      setSupplierReplies(extractSupplierReplies(latest));
    } catch {
      // silencioso
    } finally {
      setLoadingBossMsgs(false);
    }
  }, [extractBossMessages, extractSupplierReplies]);

  // Sincronización automática de mensajes de Telegram en segundo plano (funciona en cualquier módulo 1..9)
  useEffect(() => {
    if (!workspaceHydrated || !getStoredCode()) return;
    let active = true;
    const poll = async () => {
      if (!active || !applyTelegramRef.current) return;
      try {
        const latest = await fetchTelegramInbox(100);
        if (!active) return;
        setBossMessages(extractBossMessages(latest));
        setSupplierReplies(extractSupplierReplies(latest));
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
          await applyTelegramRef.current(msg);
        }
      } catch {
        // silencioso
      }
    };
    void poll();
    const id = setInterval(() => void poll(), 5000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [workspaceHydrated, extractBossMessages, extractSupplierReplies]);

  // Función para sincronizar cambios guardados sin internet e informes mensuales pendientes hacia Supabase Cloud
  const syncOfflineDataWhenOnline = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (!isAuthenticatedFinca || !isSupabaseConfigured) {
      setPendingOfflineSync(false);
      return;
    }

    setIsSavingDb(true);
    try {
      const wsRes = await syncFullFincaWorkspaceToSupabase({
        userId: authUserId,
        company,
        boxPresets,
        suppliers,
        customers,
        lots,
        verifications,
        coordination: engineResult,
        operationDate,
      });

      const unsyncedReports = await getPendingUnsyncedReports(authUserId);
      for (const rep of unsyncedReports) {
        const repRes = await saveCoordinationSnapshotInSupabase(
          rep.coordination,
          rep.operationDate,
          authUserId
        );
        if (repRes.ok) {
          await markDailyReportSynced(authUserId, rep.operationDate);
        }
      }

      if (wsRes.ok) {
        setPendingOfflineSync(false);
        await saveOfflineWorkspaceState({
          userId: authUserId,
          company,
          customers,
          suppliers,
          lots,
          verifications,
          specialPeriods,
          boxPresets,
          pendingSync: false,
          updatedAt: new Date().toISOString(),
        });
        setLastSyncTime(`Sincronizado tras reconexión (${new Date().toLocaleTimeString()})`);
        notify(
          'Conexión restablecida: datos locales e informes del mes sincronizados con la nube.',
          'success'
        );
      }
    } finally {
      setIsSavingDb(false);
    }
  }, [
    isAuthenticatedFinca,
    authUserId,
    company,
    boxPresets,
    suppliers,
    customers,
    lots,
    verifications,
    engineResult,
    operationDate,
    specialPeriods,
    notify,
  ]);

  // Detectar en tiempo real cuando se va el internet o cuando vuelve la conexión
  useEffect(() => {
    if (typeof window === 'undefined') return;
    setIsBrowserOnline(navigator.onLine);

    const handleOnline = () => {
      setIsBrowserOnline(true);
      setCloudConnected(isSupabaseConfigured);
      void syncOfflineDataWhenOnline();
    };

    const handleOffline = () => {
      setIsBrowserOnline(false);
      setPendingOfflineSync(true);
      setLastSyncTime('Modo Sin Internet — Guardando todo en BD Local');
      notify(
        'Sin conexión a internet: la página sigue funcionando y guarda todo en la BD Local. Se sincronizará sola al volver internet.',
        'info'
      );
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [syncOfflineDataWhenOnline, notify]);

  // Registro de auditoría
  const appendAudit = useCallback(
    (
      module: AuditLogRecord['module'],
      action: string,
      details_json: Record<string, unknown>
    ) => {
      const entry: AuditLogRecord = {
        id: generateValidUuid(),
        user_id: authUserId,
        operator_email: operatorEmail,
        operator_name: appRole === 'admin' ? 'Administrador' : 'Operador',
        module,
        action,
        details_json,
        created_at: new Date().toISOString(),
      };
      setAuditLogs((prev) => [entry, ...prev.slice(0, 299)]);
    },
    [authUserId, operatorEmail, appRole]
  );

  // ============================================================================
  // AUTENTICACIÓN MULTI-FINCA (LOGIN / REGISTRO DE FINCA / LOGOUT)
  // ============================================================================
  const handleFincaAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = authEmailInput.trim().toLowerCase();
    if (!cleanEmail || !authPasswordInput.trim()) {
      notify('Ingresa el correo y la contraseña de tu finca.', 'warning');
      return;
    }

    setAuthLoading(true);
    try {
      if (authMode === 'LOGIN') {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password: authPasswordInput,
        });
        if (error) throw error;
        if (data.user) {
          const uid = data.user.id;
          setAuthUserId(uid);
          setOperatorEmail(data.user.email ?? cleanEmail);
          setIsAuthenticatedFinca(true);
          setCloudConnected(true);
          await loadWorkspaceForUser(uid, data.user.email ?? cleanEmail, true);
          setShowAuthModal(false);
          notify(`Sesión iniciada en tu finca (${data.user.email}).`, 'success');
        }
      } else {
        const fincaName =
          authCompanyNameInput.trim().toUpperCase() || 'FINCA EMILIA FLOWER';
        const ownerName = authOwnerNameInput.trim().toUpperCase() || 'ADMINISTRACIÓN FINCA';

        const { data, error } = await supabase.auth.signUp({
          email: cleanEmail,
          password: authPasswordInput,
          options: {
            data: {
              company_name: fincaName,
              owner_name: ownerName,
            },
          },
        });
        if (error) throw error;

        if (data.user) {
          const newUid = data.user.id;
          setAuthUserId(newUid);
          setOperatorEmail(data.user.email ?? cleanEmail);

          // Si Supabase tiene Confirm Email desactivado o devuelve sesión directa, sincronizar de inmediato
          let hasActiveSession = Boolean(data.session);
          if (!hasActiveSession) {
            const signInTry = await supabase.auth.signInWithPassword({
              email: cleanEmail,
              password: authPasswordInput,
            });
            if (signInTry.data?.session) {
              hasActiveSession = true;
            }
          }

          setIsAuthenticatedFinca(hasActiveSession);
          setCloudConnected(hasActiveSession);

          const newCompany: CompanyConfig = {
            companyName: fincaName,
            ownerName,
            ruc: '1790000000001',
            phone: '+593 99 000 0000',
            location: 'Tabacundo - Cayambe, Ecuador',
          };
          setCompany(newCompany);

          let initialSuppliers: SupplierRecord[] = [];
          let initialCustomers: CustomerRecord[] = [];
          let initialLots: FlowerLotRecord[] = [];
          let initialVerifications: PhysicalVerificationRecord[] = [];

          if (!authStartEmptyCatalog) {
            const demo = buildDemoCatalogForFinca(newUid, operationDate);
            initialSuppliers = demo.suppliers;
            initialCustomers = demo.customers;
            initialLots = demo.lots;
            initialVerifications = demo.verifications;
          }

          setSuppliers(initialSuppliers);
          setCustomers(initialCustomers);
          setLots(initialLots);
          setVerifications(initialVerifications);

          if (hasActiveSession && isSupabaseConfigured) {
            await ensureAuthenticatedFincaProfile({
              userId: newUid,
              email: cleanEmail,
              companyName: fincaName,
              ownerName,
            });
            const initCoord = runCoordinationEngine({
              customers: initialCustomers,
              suppliers: initialSuppliers,
              lots: initialLots,
              verifications: initialVerifications,
              activeSpecialPeriod,
              operationDate,
            });
            await syncFullFincaWorkspaceToSupabase({
              userId: newUid,
              company: newCompany,
              boxPresets,
              suppliers: initialSuppliers,
              customers: initialCustomers,
              lots: initialLots,
              verifications: initialVerifications,
              coordination: initCoord,
              operationDate,
            });
          }

          setShowAuthModal(false);
          notify(
            authStartEmptyCatalog
              ? `Finca "${fincaName}" registrada y conectada con catálogos limpios.`
              : `Finca "${fincaName}" registrada y sincronizada en Supabase.`,
            'success'
          );
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error al autenticar en Supabase';
      notify(`Atención al autenticar: ${msg}`, 'warning');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogoutFinca = async () => {
    await supabase.auth.signOut();
    setAuthUserId(DEMO_USER_ID);
    setOperatorEmail('modo-prueba@floreli.ec');
    setIsAuthenticatedFinca(false);
    notify('Sesión cerrada. Has vuelto al modo de prueba.', 'info');
  };

  // ============================================================================
  // ACCIONES PARA LIMPIAR DATOS DE PRUEBA O CARGAR PLANTILLA
  // ============================================================================
  const handleClearTestCatalogs = async () => {
    if (isAuthenticatedFinca && isSupabaseConfigured && isValidUuid(authUserId)) {
      await Promise.all([
        supabase.from('verificaciones_fisicas').delete().eq('user_id', authUserId),
        supabase.from('recepciones_lotes').delete().eq('user_id', authUserId),
        supabase.from('clientes').delete().eq('user_id', authUserId),
        supabase.from('proveedores').delete().eq('user_id', authUserId),
      ]);
    }
    setCustomers([]);
    setSuppliers([]);
    setLots([]);
    setVerifications([]);
    appendAudit('SISTEMA', 'VACIAR_CATALOGOS_PRUEBA_INICIAR_FINCA', { userId: authUserId });
    notify(
      'Catálogos de prueba eliminados. Ahora puedes agregar únicamente los proveedores y clientes propios de tu finca.',
      'success'
    );
  };

  const handleLoadDemoTemplateForFinca = async () => {
    const demo = buildDemoCatalogForFinca(authUserId, operationDate);
    setSuppliers(demo.suppliers);
    setCustomers(demo.customers);
    setLots(demo.lots);
    setVerifications(demo.verifications);
    notify('Plantilla de prueba cargada correctamente.', 'success');
  };

  // ============================================================================
  // ESTADOS DEL MÓDULO 1: PEDIDOS DE CLIENTES + CREACIÓN RÁPIDA DE CLIENTES
  // ============================================================================
  const [customerSearch, setCustomerSearch] = useState<string>('');
  const [onlyTodayCustomers, setOnlyTodayCustomers] = useState<boolean>(false);
  const [selectedCustomerForSmartOrderId, setSelectedCustomerForSmartOrderId] = useState<string>(
    INITIAL_CUSTOMERS[0]?.id ?? ''
  );
  const [customerSmartText, setCustomerSmartText] = useState<string>(
    '2qb de blando, 1qb de morado, 2hb de fuxia, 1 octavo de bebe'
  );
  const [customerSmartAddMode, setCustomerSmartAddMode] = useState<'SUMAR' | 'REEMPLAZAR'>('SUMAR');

  // Formulario rápido para agregar cliente propio desde Módulo 1
  const [quickNewCustomerName, setQuickNewCustomerName] = useState<string>('');
  const [quickNewCustomerBox, setQuickNewCustomerBox] = useState<string>('HB');
  const [quickNewCustomerMeasure, setQuickNewCustomerMeasure] =
    useState<CustomerPreferredMeasure>('70');

  const selectedCustomerForSmartOrder = useMemo(
    () =>
      customers.find((c) => c.id === selectedCustomerForSmartOrderId) ?? customers[0] ?? null,
    [customers, selectedCustomerForSmartOrderId]
  );

  // Mantener sincronizado el cliente seleccionado cuando cambian los clientes de la finca
  useEffect(() => {
    if (
      customers.length > 0 &&
      !customers.some((c) => c.id === selectedCustomerForSmartOrderId)
    ) {
      setSelectedCustomerForSmartOrderId(customers[0].id);
    }
  }, [customers, selectedCustomerForSmartOrderId]);

  const liveCustomerSmartItems = useMemo(
    () =>
      parseCustomerOrderSmartText(
        customerSmartText,
        boxPresets,
        selectedCustomerForSmartOrder?.box_type_id ?? 'QB'
      ),
    [customerSmartText, boxPresets, selectedCustomerForSmartOrder]
  );

  // Crear un cliente propio directamente en Módulo 1 y guardarlo en BD
  const handleQuickAddCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickNewCustomerName.trim()) {
      notify('Escribe el nombre del nuevo cliente de tu finca.', 'warning');
      return;
    }
    const nextIdx = customers.length + 1;
    const preset = boxPresets.find((b) => b.id === quickNewCustomerBox) ?? boxPresets[0];
    const newCust: CustomerRecord = {
      id: generateValidUuid(),
      user_id: authUserId,
      code: `CLI-${String(nextIdx).padStart(3, '0')}`,
      name: quickNewCustomerName.trim().toUpperCase(),
      order_status: 'HOY',
      is_today_order: true,
      is_fixed_order: true,
      fixed_days: ['LUNES', 'MIERCOLES', 'VIERNES'],
      box_type_id: preset.id,
      bunches_per_box: preset.bunchesPerBox,
      preferred_measure: quickNewCustomerMeasure,
      presentation: 'EMPAPELADO_PAPEL_CAPUCHON',
      demand_by_color_bunches: {},
      packing_notes: 'Cliente propio de la finca',
      priority_level: 1,
      updated_at: new Date().toISOString(),
    };

    setCustomers((prev) => [newCust, ...prev]);
    setSelectedCustomerForSmartOrderId(newCust.id);
    setQuickNewCustomerName('');

    if (isAuthenticatedFinca) {
      const res = await upsertCustomerInSupabase(newCust, authUserId);
      if (res.ok) {
        setLastSyncTime(`Cliente ${newCust.name} guardado en Supabase`);
      }
    }

    appendAudit('CLIENTES', 'CREAR_CLIENTE_FINCA', {
      customer: newCust.name,
      code: newCust.code,
    });
    notify(`Cliente "${newCust.name}" agregado a tu finca y activado para HOY.`, 'success');
  };

  // Aplicar pedido inteligente de cliente y guardarlo en BD + Coordinación
  const handleApplyCustomerSmartOrder = async () => {
    if (!selectedCustomerForSmartOrder) {
      notify('Primero agrega o selecciona un cliente destino.', 'warning');
      return;
    }
    if (liveCustomerSmartItems.length === 0) {
      notify(
        'No se detectaron cajas ni colores válidos. Ejemplo: "2qb de blando, 1hb de morado"',
        'warning'
      );
      return;
    }

    const dominantPreset = liveCustomerSmartItems[0];
    let updatedCustomerRecord: CustomerRecord | null = null;

    const nextCustomers = customers.map((c) => {
      if (c.id !== selectedCustomerForSmartOrder.id) return c;

      const baseDemand: Partial<Record<FlowerColorCode, number>> =
        customerSmartAddMode === 'REEMPLAZAR' ? {} : { ...c.demand_by_color_bunches };

      for (const item of liveCustomerSmartItems) {
        const prevBunches = baseDemand[item.color] ?? 0;
        baseDemand[item.color] =
          customerSmartAddMode === 'REEMPLAZAR'
            ? item.totalBunches
            : Number((prevBunches + item.totalBunches).toFixed(1));
      }

      updatedCustomerRecord = {
        ...c,
        id: isValidUuid(c.id) ? c.id : generateValidUuid(),
        user_id: authUserId,
        order_status: 'HOY',
        is_today_order: true,
        box_type_id: dominantPreset ? dominantPreset.boxTypeId : c.box_type_id,
        bunches_per_box: dominantPreset ? dominantPreset.bunchesPerBox : c.bunches_per_box,
        demand_by_color_bunches: baseDemand,
        updated_at: new Date().toISOString(),
      };
      return updatedCustomerRecord;
    });

    setCustomers(nextCustomers);

    const nextCoord = runCoordinationEngine({
      customers: nextCustomers,
      suppliers,
      lots,
      verifications,
      activeSpecialPeriod,
      operationDate,
    });

    if (isAuthenticatedFinca && updatedCustomerRecord) {
      setIsSavingDb(true);
      const [custRes] = await Promise.all([
        upsertCustomerInSupabase(updatedCustomerRecord, authUserId),
        saveCoordinationSnapshotInSupabase(nextCoord, operationDate, authUserId),
      ]);
      setIsSavingDb(false);
      if (custRes.ok) {
        setLastSyncTime(`Pedido de ${selectedCustomerForSmartOrder.name} guardado en Supabase`);
      }
    }

    const totalAddedBunches = liveCustomerSmartItems.reduce((acc, i) => acc + i.totalBunches, 0);

    appendAudit('PEDIDOS_CLIENTES', 'CARGA_INTELIGENTE_CAJAS', {
      customer: selectedCustomerForSmartOrder.name,
      mode: customerSmartAddMode,
      itemsCount: liveCustomerSmartItems.length,
      totalBunches: totalAddedBunches,
    });

    notify(
      `Pedido guardado y coordinado en ${selectedCustomerForSmartOrder.name}: ${totalAddedBunches} bonches activos HOY (Asignados: ${nextCoord.totalAssignedBunches.toFixed(1)} bch).`,
      'success'
    );
  };

  // ============================================================================
  // ESTADOS DEL MÓDULO 2: OFERTA DE PROVEEDORES + CUADRO INTELIGENTE DE COLORES
  // ============================================================================
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>(
    INITIAL_SUPPLIERS[0]?.id ?? ''
  );
  const [activeMeasure] = useState<StemMeasure>('70');
  const [isAdditionalLot, setIsAdditionalLot] = useState<boolean>(false);
  const [lotQuality] = useState<FlowerLotRecord['quality_status']>('EXCELENTE');
  const [lotNotes, setLotNotes] = useState<string>('');
  const [smartParserText, setSmartParserText] = useState<string>(
    '25 BLANCO, 15 MORADO, 10 FUXIA'
  );
  const [draftQuantities, setDraftQuantities] = useState<QuantitiesByMeasureMap>({
    BLANCO: { '70': 25 },
    MORADO: { '70': 15 },
    FUXIA: { '70': 10 },
  });

  // Creación rápida de proveedor propio desde Módulo 2
  const [quickSupplierName, setQuickSupplierName] = useState<string>('');
  const [quickSupplierType] = useState<'FIJO' | 'NO_FIJO'>('FIJO');
  const [quickSupplierPhone, setQuickSupplierPhone] = useState<string>('59399');

  // Helper para obtener la cantidad exacta de un color en Oferta de Proveedores (sin dividir por medidas)
  const getOfferColorBunches = useCallback(
    (color: FlowerColorCode): number => {
      const mMap = draftQuantities[color];
      if (!mMap) return 0;
      const sum = (mMap['70'] ?? 0) + (mMap['65'] ?? 0) + (mMap['60'] ?? 0);
      return Number(sum.toFixed(1));
    },
    [draftQuantities]
  );

  // Sub-pantalla flotante de números en Oferta de Proveedores: SOLO CANTIDAD EXACTA (1 bonche = 10 tallos)
  const [offerCalcColor, setOfferCalcColor] = useState<FlowerColorCode | null>(null);
  const [offerCalcMode, setOfferCalcMode] = useState<'BONCHES' | 'TALLOS'>('BONCHES');
  const [offerCalcDraft, setOfferCalcDraft] = useState<string>('');

  const handleOpenOfferCalculator = (color: FlowerColorCode) => {
    const totalBch = getOfferColorBunches(color);
    const formatted =
      totalBch <= 0
        ? ''
        : offerCalcMode === 'TALLOS'
        ? String(Math.round(totalBch * 10))
        : String(totalBch);
    setOfferCalcColor(color);
    setOfferCalcDraft(formatted);
  };

  const syncOfferExactQuantity = (
    color: FlowerColorCode,
    rawStr: string,
    mode: 'BONCHES' | 'TALLOS'
  ) => {
    const numVal = Number(rawStr) || 0;
    const bunchesVal =
      mode === 'TALLOS' ? Number((numVal / 10).toFixed(1)) : Number(numVal.toFixed(1));
    setDraftQuantities((prev) => ({
      ...prev,
      [color]: {
        '70': Math.max(0, bunchesVal),
      },
    }));
  };

  const handleToggleOfferCalcMode = (newMode: 'BONCHES' | 'TALLOS') => {
    if (newMode === offerCalcMode || !offerCalcColor) {
      setOfferCalcMode(newMode);
      return;
    }
    const totalBch = getOfferColorBunches(offerCalcColor);
    const formatted =
      totalBch <= 0
        ? ''
        : newMode === 'TALLOS'
        ? String(Math.round(totalBch * 10))
        : String(totalBch);
    setOfferCalcMode(newMode);
    setOfferCalcDraft(formatted);
  };

  const handleOfferCalcDigit = (digit: string) => {
    if (!offerCalcColor) return;
    if (digit === '.' && offerCalcDraft.includes('.')) return;
    if (offerCalcDraft.length >= 6) return;
    const nextStr = offerCalcDraft === '0' && digit !== '.' ? digit : offerCalcDraft + digit;
    setOfferCalcDraft(nextStr);
    syncOfferExactQuantity(offerCalcColor, nextStr, offerCalcMode);
  };

  const handleOfferCalcBackspace = () => {
    if (!offerCalcColor) return;
    const nextStr = offerCalcDraft.slice(0, -1);
    setOfferCalcDraft(nextStr);
    syncOfferExactQuantity(offerCalcColor, nextStr, offerCalcMode);
  };

  const handleOfferCalcClear = () => {
    if (!offerCalcColor) return;
    setOfferCalcDraft('');
    syncOfferExactQuantity(offerCalcColor, '', offerCalcMode);
  };

  const handleOfferCalcNextColor = () => {
    if (!offerCalcColor) return;
    const idx = FLOWER_COLORS.findIndex((c) => c.code === offerCalcColor);
    const nextColor = FLOWER_COLORS[(idx + 1) % FLOWER_COLORS.length].code;
    handleOpenOfferCalculator(nextColor);
  };

  const selectedSupplier = useMemo(
    () => suppliers.find((s) => s.id === selectedSupplierId) ?? suppliers[0] ?? null,
    [suppliers, selectedSupplierId]
  );

  // Mantener sincronizado el proveedor seleccionado cuando cambia la lista de proveedores
  useEffect(() => {
    if (suppliers.length > 0 && !suppliers.some((s) => s.id === selectedSupplierId)) {
      setSelectedSupplierId(suppliers[0].id);
    }
  }, [suppliers, selectedSupplierId]);

  const liveDetectedItems = useMemo(() => {
    const rawParsed = parseSmartFlowerText(smartParserText, '70');
    // Consolidar por color (cantidad exacta sin separar por medida)
    const byColor = new Map<FlowerColorCode, number>();
    for (const item of rawParsed) {
      byColor.set(item.color, Number(((byColor.get(item.color) ?? 0) + item.bunches).toFixed(1)));
    }
    return Array.from(byColor.entries()).map(([color, bunches]) => ({
      color,
      bunches,
    }));
  }, [smartParserText]);

  const draftValuation = useMemo(() => {
    if (!selectedSupplier) {
      return {
        totalBunches: 0,
        totalUsd: 0,
      };
    }

    let totalBunches = 0;
    let totalUsd = 0;

    for (const colorDef of FLOWER_COLORS) {
      const bch = getOfferColorBunches(colorDef.code);
      if (bch > 0) {
        const bunchPrice = getSupplierBunchPrice(
          selectedSupplier,
          '70',
          colorDef.code,
          activeSpecialPeriod
        );
        const subUsd = bch * bunchPrice;
        totalBunches += bch;
        totalUsd += subUsd;
      }
    }

    return {
      totalBunches: Number(totalBunches.toFixed(1)),
      totalUsd: Number(totalUsd.toFixed(2)),
    };
  }, [getOfferColorBunches, selectedSupplier, activeSpecialPeriod]);

  const [lastCoordExecutedAt, setLastCoordExecutedAt] = useState<string>(
    'Coordinación activa en vivo'
  );
  const [coordPulseTick, setCoordPulseTick] = useState<number>(0);

  // ============================================================================
  // BOTÓN PRINCIPAL "COORDINAR AHORA" Y GENERADOR AUTOMÁTICO DE SMS WHATSAPP
  // ============================================================================
  const handleExecuteCoordinationNow = async () => {
    setIsSavingDb(true);
    try {
      // Solo se coordinan los clientes marcados explícitamente como HOY
      // (antes se forzaba a HOY a todo cliente con bonches pedidos, aunque no saliera hoy).
      const nextCoord = runCoordinationEngine({
        customers,
        suppliers,
        lots,
        verifications,
        activeSpecialPeriod,
        operationDate,
      });

      if (isAuthenticatedFinca && isSupabaseConfigured) {
        await saveCoordinationSnapshotInSupabase(nextCoord, operationDate, authUserId);
      }

      const timeStr = new Date().toLocaleTimeString();
      setLastCoordExecutedAt(`Coordinado el ${operationDate} a las ${timeStr}`);
      setCoordPulseTick((t) => t + 1);
      setLastSyncTime(`Coordinación ejecutada y guardada (${timeStr})`);

      appendAudit('COORDINACIÓN', 'EJECUTAR_COORDINACION_GENERAL', {
        totalSupplyBunches: nextCoord.totalSupplyBunches,
        totalDemandBunches: nextCoord.totalDemandBunches,
        totalAssignedBunches: nextCoord.totalAssignedBunches,
      });

      notify(
        `¡Coordinación realizada! Oferta: ${nextCoord.totalSupplyBunches.toFixed(1)} bch · Pedidos Clientes: ${nextCoord.totalDemandBunches.toFixed(1)} bch · Asignado: ${nextCoord.totalAssignedBunches.toFixed(1)} bch. SMS de WhatsApp actualizados.`,
        'success'
      );
    } finally {
      setIsSavingDb(false);
    }
  };

  // Generación automática de reportes Proveedor -> Cliente y textos de WhatsApp según la hora (SIN CM)
  const coordinationWhatsAppData = useMemo(() => {
    const nowHour = new Date().getHours();
    const greetingByHour = nowHour < 12 ? 'Buenos días' : 'Buenas tardes';

    const rawName = (company.companyName || 'FINCA EMILIA FLOWER').trim();
    const fincaSaludo =
      rawName.toUpperCase().includes('EMILIA FLOWER') ||
      rawName.toUpperCase().includes('FLORELI')
        ? 'finca Emilia Flower'
        : rawName.toLowerCase().startsWith('finca')
        ? rawName
        : `finca ${rawName}`;

    // Colores donde todavía falta flor en la coordinación general
    const missingColors = engineResult.colorBalances
      .filter((cb) => cb.balanceBunches < 0)
      .map((cb) => ({
        color: cb.color,
        label: cb.label,
        softBg: cb.softBg,
        textColor: cb.textColor,
        borderColor: cb.borderColor,
        missingBunches: Number(Math.abs(cb.balanceBunches).toFixed(1)),
      }));

    // 1. SMS General para mandar SOLO los colores que faltan a TODOS los proveedores (sin cm)
    const missingLinesText =
      missingColors.length > 0
        ? missingColors.map((m) => `- ${m.label}: ${m.missingBunches} bonches`).join('\n')
        : '- (Todos los colores pedidos hasta el momento están cubiertos)';

    const generalMissingSms =
      missingColors.length > 0
        ? `${greetingByHour}, ${fincaSaludo} les saluda, para el día de hoy nos confirma si tiene más extra en estos colores que nos faltan por favor lo más pronto posible:\n${missingLinesText}`
        : `${greetingByHour}, ${fincaSaludo} les saluda, por favor nos confirma si dispone de más flor extra para el día de hoy lo más pronto posible.`;

    // 2. Desglose y SMS para cada PROVEEDOR QUE PASÓ FLOR HOY (por cantidad exacta de cada color, sin cm)
    // Solo las ofertas registradas en la fecha de operación (no las de días anteriores)
    const todayLots = lots.filter((l) => l.operation_date === operationDate);
    const supplierIdsWithLots = Array.from(new Set(todayLots.map((l) => l.supplier_id)));
    const suppliersWithOffers = supplierIdsWithLots.map((supId, idx) => {
      const foundSup =
        suppliers.find((s) => s.id === supId) ??
        suppliers.find((s) => s.code === supId) ??
        null;

      const supName = foundSup?.name ?? `PROVEEDOR #${idx + 1}`;
      const supPhone = foundSup?.phone_whatsapp ?? '593990000000';
      const supType = foundSup?.supplier_type ?? 'FIJO';
      const resolvedSupId = foundSup?.id ?? supId;

      // Oferta total registrada hoy por este proveedor consolidada por color (sin cm)
      const supLots = todayLots.filter(
        (l) => l.supplier_id === supId || (foundSup && l.supplier_id === foundSup.id)
      );
      const offeredByColor: Array<{
        color: FlowerColorCode;
        colorLabel: string;
        offeredBunches: number;
      }> = [];

      for (const colorDef of FLOWER_COLORS) {
        const sumBch = supLots.reduce((acc, l) => {
          const mMap = l.quantities_by_measure_json[colorDef.code];
          if (!mMap) return acc;
          return acc + (mMap['70'] ?? 0) + (mMap['65'] ?? 0) + (mMap['60'] ?? 0);
        }, 0);
        if (sumBch > 0) {
          offeredByColor.push({
            color: colorDef.code,
            colorLabel: colorDef.label,
            offeredBunches: Number(sumBch.toFixed(1)),
          });
        }
      }

      const totalOfferedBunches = Number(
        offeredByColor.reduce((acc, x) => acc + x.offeredBunches, 0).toFixed(1)
      );

      // Asignaciones coordinadas desde este proveedor hacia clientes específicos (agrupadas por color sin cm)
      const supAllocations = engineResult.allocations.filter(
        (a) => a.supplierId === resolvedSupId || a.supplierName === supName
      );

      const totalCoordinatedBunches = Number(
        supAllocations.reduce((acc, a) => acc + a.assignedBunches, 0).toFixed(1)
      );

      // Agrupar lo coordinado únicamente por Color y listar para qué clientes va
      const coordinatedGroupsMap = new Map<
        FlowerColorCode,
        {
          color: FlowerColorCode;
          colorLabel: string;
          coordinatedBunches: number;
          customersList: Array<{ customerName: string; bunches: number }>;
        }
      >();

      for (const alloc of supAllocations) {
        const cDef = FLOWER_COLORS.find((c) => c.code === alloc.color);
        const existing = coordinatedGroupsMap.get(alloc.color);
        if (existing) {
          existing.coordinatedBunches = Number(
            (existing.coordinatedBunches + alloc.assignedBunches).toFixed(1)
          );
          const existingCust = existing.customersList.find(
            (cl) => cl.customerName === alloc.customerName
          );
          if (existingCust) {
            existingCust.bunches = Number(
              (existingCust.bunches + alloc.assignedBunches).toFixed(1)
            );
          } else {
            existing.customersList.push({
              customerName: alloc.customerName,
              bunches: alloc.assignedBunches,
            });
          }
        } else {
          coordinatedGroupsMap.set(alloc.color, {
            color: alloc.color,
            colorLabel: cDef?.label ?? alloc.color,
            coordinatedBunches: alloc.assignedBunches,
            customersList: [
              { customerName: alloc.customerName, bunches: alloc.assignedBunches },
            ],
          });
        }
      }

      const coordinatedItems = Array.from(coordinatedGroupsMap.values());

      // Líneas exactas por color (sin cm) para el SMS de WhatsApp
      const byColorOnlyMap = new Map<string, number>();
      if (coordinatedItems.length > 0) {
        for (const item of coordinatedItems) {
          const prev = byColorOnlyMap.get(item.colorLabel) ?? 0;
          byColorOnlyMap.set(
            item.colorLabel,
            Number((prev + item.coordinatedBunches).toFixed(1))
          );
        }
      } else {
        for (const item of offeredByColor) {
          const prev = byColorOnlyMap.get(item.colorLabel) ?? 0;
          byColorOnlyMap.set(
            item.colorLabel,
            Number((prev + item.offeredBunches).toFixed(1))
          );
        }
      }

      const linesToBring = Array.from(byColorOnlyMap.entries()).map(
        ([colorLabel, bch]) => `- ${colorLabel}: ${bch} bonches`
      );

      const opDateFormatted = operationDate.split('-').reverse().join('/');
      const opDayLabel = getWeekdayNameForDate(operationDate);
      let smsForSupplier = `${greetingByHour}, ${fincaSaludo} les saluda, para el día de hoy (${opDayLabel} ${opDateFormatted}) nos ayuda con:\n${linesToBring.join('\n')}`;

      // Si a este proveedor le sobran bonches de algún color que un cliente FIJO necesita mañana, pedirle que los guarde
      const reserveLinesForSupplier: string[] = [];
      if (engineResult.tomorrowFixedReserves.length > 0) {
        for (const offered of offeredByColor) {
          const coordMatch = coordinatedItems.find((ci) => ci.color === offered.color);
          const coordBch = coordMatch?.coordinatedBunches ?? 0;
          const supLeftover = Number(Math.max(0, offered.offeredBunches - coordBch).toFixed(1));
          if (supLeftover <= 0) continue;
          const reserveNeed = engineResult.tomorrowFixedReserves.find(
            (r) => r.color === offered.color
          );
          if (reserveNeed && reserveNeed.reserveBunches > 0) {
            const qtyToSave = Number(
              Math.min(supLeftover, reserveNeed.reserveBunches).toFixed(1)
            );
            if (qtyToSave > 0) {
              reserveLinesForSupplier.push(
                `- ${offered.colorLabel}: guardar ${qtyToSave} bonches para mañana (${engineResult.tomorrowDayName})`
              );
            }
          }
        }
      }

      if (reserveLinesForSupplier.length > 0) {
        smsForSupplier += `\n\n📦 Además, como hoy sobra flor y mañana (${engineResult.tomorrowDayName}) tenemos pedido fijo, por favor ayúdenos GUARDANDO para mañana:\n${reserveLinesForSupplier.join('\n')}`;
      }

      if (missingColors.length > 0) {
        const extraMissingText = missingColors
          .map((m) => `- ${m.label}: faltan ${m.missingBunches} bonches`)
          .join('\n');
        smsForSupplier += `\n\nAdemás nos confirma si tiene más extra en estos colores por favor lo más pronto posible:\n${extraMissingText}`;
      }

      return {
        supplierId: resolvedSupId,
        supplierName: supName,
        supplierPhone: supPhone,
        supplierType: supType,
        totalOfferedBunches,
        totalCoordinatedBunches,
        unassignedBunches: Number(
          Math.max(0, totalOfferedBunches - totalCoordinatedBunches).toFixed(1)
        ),
        offeredByColor,
        coordinatedItems,
        smsText: smsForSupplier,
      };
    });

    return {
      greetingByHour,
      fincaSaludo,
      missingColors,
      generalMissingSms,
      suppliersWithOffers,
      coordPulseTick,
    };
  }, [company.companyName, engineResult, lots, suppliers, coordPulseTick, operationDate]);

  // ============================================================================
  // ACCIONES OPERATIVAS (MÓDULO 1: PEDIDOS CLIENTES + PERSISTENCIA BD)
  // ============================================================================
  const handleToggleTodayCustomer = async (customerId: string) => {
    let targetCustomer: CustomerRecord | null = null;
    const pauseTag = `[NO_HOY:${operationDate}]`;
    const nextCustomers = customers.map((c) => {
      if (c.id !== customerId) return c;
      const currentlyActiveToday = isCustomerShippingToday(c, operationDate);
      const nextToday = !currentlyActiveToday;
      const cleanedNotes = (c.packing_notes || '').replace(pauseTag, '').replace(/\s*\|\s*$/, '').trim();
      targetCustomer = {
        ...c,
        is_today_order: nextToday,
        order_status: nextToday ? 'HOY' : 'PROGRAMADO',
        packing_notes: nextToday
          ? cleanedNotes
          : c.is_fixed_order
          ? `${cleanedNotes ? `${cleanedNotes} | ` : ''}${pauseTag}`
          : cleanedNotes,
        updated_at: new Date().toISOString(),
      };
      return targetCustomer;
    });
    setCustomers(nextCustomers);

    if (isAuthenticatedFinca && targetCustomer) {
      const nextCoord = runCoordinationEngine({
        customers: nextCustomers,
        suppliers,
        lots,
        verifications,
        activeSpecialPeriod,
        operationDate,
      });
      await Promise.all([
        upsertCustomerInSupabase(targetCustomer, authUserId),
        saveCoordinationSnapshotInSupabase(nextCoord, operationDate, authUserId),
      ]);
    }
  };

  const handleToggleCustomerFixed = async (customerId: string) => {
    const todayDay = getWeekdayNameForDate(operationDate);
    let targetCustomer: CustomerRecord | null = null;
    const nextCustomers = customers.map((c) => {
      if (c.id !== customerId) return c;
      const nextFixed = !c.is_fixed_order;
      const nextDays = nextFixed
        ? c.fixed_days && c.fixed_days.length > 0
          ? c.fixed_days
          : [todayDay]
        : c.fixed_days;
      targetCustomer = {
        ...c,
        is_fixed_order: nextFixed,
        fixed_days: nextDays,
        updated_at: new Date().toISOString(),
      };
      return targetCustomer;
    });
    setCustomers(nextCustomers);
    if (isAuthenticatedFinca && targetCustomer) {
      await upsertCustomerInSupabase(targetCustomer, authUserId);
    }
  };

  const handleToggleCustomerFixedDay = async (customerId: string, day: string) => {
    let targetCustomer: CustomerRecord | null = null;
    const nextCustomers = customers.map((c) => {
      if (c.id !== customerId) return c;
      const currentDays = Array.isArray(c.fixed_days) ? c.fixed_days : [];
      const exists = currentDays.includes(day);
      const nextDays = exists ? currentDays.filter((d) => d !== day) : [...currentDays, day];
      targetCustomer = {
        ...c,
        is_fixed_order: nextDays.length > 0,
        fixed_days: nextDays,
        updated_at: new Date().toISOString(),
      };
      return targetCustomer;
    });
    setCustomers(nextCustomers);
    if (isAuthenticatedFinca && targetCustomer) {
      await upsertCustomerInSupabase(targetCustomer, authUserId);
    }
  };

  const handleCustomerBoxChange = async (customerId: string, boxTypeId: string) => {
    const preset = boxPresets.find((b) => b.id === boxTypeId);
    if (!preset) return;
    let targetCustomer: CustomerRecord | null = null;
    const nextCustomers = customers.map((c) => {
      if (c.id !== customerId) return c;
      targetCustomer = {
        ...c,
        box_type_id: preset.id,
        bunches_per_box: preset.bunchesPerBox,
        updated_at: new Date().toISOString(),
      };
      return targetCustomer;
    });
    setCustomers(nextCustomers);
    if (isAuthenticatedFinca && targetCustomer) {
      await upsertCustomerInSupabase(targetCustomer, authUserId);
    }
  };

  const handleCustomerColorDemandChange = (
    customerId: string,
    color: FlowerColorCode,
    rawBunchesValue: string
  ) => {
    const num = Math.max(0, Number(rawBunchesValue) || 0);
    const bunches = Number(num.toFixed(1));

    setCustomers((prev) =>
      prev.map((c) => {
        if (c.id !== customerId) return c;
        const nextDemand = {
          ...c.demand_by_color_bunches,
          [color]: bunches,
        };
        // No se cambia el estado HOY/PROG.: solo coordina si el usuario lo marcó como HOY
        return {
          ...c,
          demand_by_color_bunches: nextDemand,
          updated_at: new Date().toISOString(),
        };
      })
    );
  };

  // Botón para guardar todos los pedidos de clientes en la BD y ejecutar coordinación
  const handleSaveAllCustomerOrdersAndCoordinate = async () => {
    setIsSavingDb(true);
    try {
      const nextCoord = runCoordinationEngine({
        customers,
        suppliers,
        lots,
        verifications,
        activeSpecialPeriod,
        operationDate,
      });

      if (isAuthenticatedFinca && isSupabaseConfigured) {
        for (const cust of customers) {
          await upsertCustomerInSupabase(cust, authUserId);
        }
        await saveCoordinationSnapshotInSupabase(nextCoord, operationDate, authUserId);
        setLastSyncTime(`Pedidos y Coordinación guardados (${new Date().toLocaleTimeString()})`);
      }

      notify(
        `Pedidos guardados y coordinados: Demanda HOY ${nextCoord.totalDemandBunches.toFixed(1)} bch · Asignado ${nextCoord.totalAssignedBunches.toFixed(1)} bch.`,
        'success'
      );
    } finally {
      setIsSavingDb(false);
    }
  };

  // ============================================================================
  // ACCIONES OPERATIVAS (MÓDULO 2: OFERTA DE PROVEEDORES + PERSISTENCIA BD)
  // ============================================================================
  const handleQuickAddSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickSupplierName.trim()) {
      notify('Escribe el nombre del proveedor / finca productora.', 'warning');
      return;
    }
    const nextIdx = suppliers.length + 1;
    const newSup: SupplierRecord = {
      id: generateValidUuid(),
      user_id: authUserId,
      code: `PRV-${String(nextIdx).padStart(3, '0')}`,
      name: quickSupplierName.trim().toUpperCase(),
      supplier_type: quickSupplierType,
      fixed_days: quickSupplierType === 'FIJO' ? ['LUNES', 'MIERCOLES', 'VIERNES'] : [],
      price_per_measure_json: { '60': 0.38, '65': 0.42, '70': 0.46 },
      price_per_color_json: {},
      default_price: 0.46,
      enabled_colors: FLOWER_COLORS.map((c) => c.code),
      phone_whatsapp: quickSupplierPhone.trim(),
      manager_name: quickSupplierName.trim().toUpperCase(),
      notes: 'Productor propio de la finca',
      is_active: true,
      updated_at: new Date().toISOString(),
    };

    setSuppliers((prev) => [...prev, newSup]);
    setSelectedSupplierId(newSup.id);
    setQuickSupplierName('');

    if (isAuthenticatedFinca) {
      await upsertSupplierInSupabase(newSup, authUserId);
    }

    appendAudit('PROVEEDORES', 'CREAR_PROVEEDOR_FINCA', {
      supplier: newSup.name,
      code: newSup.code,
    });
    notify(`Proveedor "${newSup.name}" agregado a tu finca y seleccionado.`, 'success');
  };

  const handleDraftQtyChange = (color: FlowerColorCode, rawBunchesVal: string) => {
    const num = Math.max(0, Number(rawBunchesVal) || 0);
    const bunches = Number(num.toFixed(1));
    setDraftQuantities((prev) => ({
      ...prev,
      [color]: {
        '70': bunches,
      },
    }));
  };

  const handleApplySmartParser = (mode: 'SUMAR' | 'REEMPLAZAR') => {
    if (liveDetectedItems.length === 0) {
      notify(
        'Escribe o pega al menos un color y cantidad en bonches (ej: 25 BLANCO, 15 MORADO, 10 FUXIA)',
        'warning'
      );
      return;
    }
    setDraftQuantities((prev) => {
      const next: QuantitiesByMeasureMap = mode === 'REEMPLAZAR' ? {} : { ...prev };
      for (const item of liveDetectedItems) {
        const current =
          (next[item.color]?.['70'] ?? 0) +
          (next[item.color]?.['65'] ?? 0) +
          (next[item.color]?.['60'] ?? 0);
        next[item.color] = {
          '70':
            mode === 'REEMPLAZAR'
              ? item.bunches
              : Number((current + item.bunches).toFixed(1)),
        };
      }
      return next;
    });
    notify(
      mode === 'REEMPLAZAR'
        ? `Oferta reemplazada con ${liveDetectedItems.length} colores detectados`
        : `Se sumaron ${liveDetectedItems.length} colores detectados a la oferta del proveedor`,
      'success'
    );
  };

  const handleSaveFlowerLot = async () => {
    if (!selectedSupplier) {
      notify('Primero agrega o selecciona un proveedor de tu finca.', 'warning');
      return;
    }

    // Si la matriz está en 0 pero el usuario escribió en el Cuadro Inteligente, tomar automáticamente los bonches detectados
    let effectiveQuantities: QuantitiesByMeasureMap = draftQuantities;
    if (draftValuation.totalBunches <= 0 && liveDetectedItems.length > 0) {
      const autoMap: QuantitiesByMeasureMap = {};
      for (const item of liveDetectedItems) {
        const curr = autoMap[item.color]?.['70'] ?? 0;
        autoMap[item.color] = {
          '70': Number((curr + item.bunches).toFixed(1)),
        };
      }
      effectiveQuantities = autoMap;
    }

    // Calcular totalBunches y totalUsd de effectiveQuantities
    let calcBunches = 0;
    let calcUsd = 0;
    for (const colorDef of FLOWER_COLORS) {
      const mMap = effectiveQuantities[colorDef.code];
      if (!mMap) continue;
      (['60', '65', '70'] as StemMeasure[]).forEach((m) => {
        const bch = mMap[m] ?? 0;
        if (bch > 0) {
          const p = getSupplierBunchPrice(selectedSupplier, m, colorDef.code, activeSpecialPeriod);
          calcBunches += bch;
          calcUsd += bch * p;
        }
      });
    }

    const finalBunches = Number(calcBunches.toFixed(1));
    const finalUsd = Number(calcUsd.toFixed(2));

    if (finalBunches <= 0) {
      notify(
        'Ingresa al menos una cantidad mayor a 0 bonches en la matriz o en el Cuadro Inteligente antes de guardar.',
        'warning'
      );
      return;
    }

    const newLot: FlowerLotRecord = {
      id: generateValidUuid(),
      user_id: authUserId,
      operation_date: operationDate,
      supplier_id: selectedSupplier.id,
      is_additional: isAdditionalLot,
      quality_status: lotQuality,
      quantities_by_measure_json: effectiveQuantities,
      total_bunches: finalBunches,
      estimated_amount_usd: finalUsd,
      notes:
        lotNotes.trim() ||
        (isAdditionalLot ? 'Aumento / Adicional del día' : 'Oferta principal del día'),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const nextLots = [newLot, ...lots];
    setLots(nextLots);

    // Recalcular coordinación inmediatamente con el nuevo lote
    const nextCoord = runCoordinationEngine({
      customers,
      suppliers,
      lots: nextLots,
      verifications,
      activeSpecialPeriod,
      operationDate,
    });

    if (isAuthenticatedFinca && isSupabaseConfigured) {
      setIsSavingDb(true);
      await upsertSupplierInSupabase(selectedSupplier, authUserId);
      const lotRes = await upsertFlowerLotInSupabase(newLot, authUserId);
      await saveCoordinationSnapshotInSupabase(nextCoord, operationDate, authUserId);
      setIsSavingDb(false);
      if (lotRes.ok) {
        setLastSyncTime(`Oferta de ${selectedSupplier.name} guardada en Supabase`);
      }
    }

    appendAudit('RECEPCIÓN', 'REGISTRAR_OFERTA_PROVEEDOR', {
      supplier: selectedSupplier.name,
      totalBunches: finalBunches,
      estimatedUsd: finalUsd,
      isAdditional: isAdditionalLot,
    });

    setDraftQuantities({});
    setSmartParserText('');
    setLotNotes('');
    notify(
      `Oferta guardada y coordinada: ${selectedSupplier.name} (+${finalBunches} bonches · $${finalUsd.toFixed(2)} USD). Total Oferta: ${nextCoord.totalSupplyBunches.toFixed(1)} bch.`,
      'success'
    );
  };

  const handleDeleteLot = async (lotId: string) => {
    const nextLots = lots.filter((l) => l.id !== lotId);
    setLots(nextLots);
    if (isAuthenticatedFinca) {
      await deleteFlowerLotFromSupabase(lotId, authUserId);
      const nextCoord = runCoordinationEngine({
        customers,
        suppliers,
        lots: nextLots,
        verifications,
        activeSpecialPeriod,
        operationDate,
      });
      await saveCoordinationSnapshotInSupabase(nextCoord, operationDate, authUserId);
    }
    notify('Oferta eliminada y coordinación recalculada al instante.', 'info');
  };

  // Filtrado de clientes para Módulo 1
  const filteredCustomers = useMemo(() => {
    return customers.filter((c) => {
      if (onlyTodayCustomers && !c.is_today_order && c.order_status !== 'HOY') return false;
      if (!customerSearch.trim()) return true;
      const q = customerSearch.toLowerCase();
      return c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q);
    });
  }, [customers, onlyTodayCustomers, customerSearch]);

  const isoInfo = useMemo(() => getIsoWeekInfo(new Date(operationDate)), [operationDate]);

  return (
    <div className="min-h-screen flex flex-col bg-[#F3F5F8] text-[#1E293B]">
      {/* MODAL DE AUTENTICACIÓN POR FINCA (CADA FINCA SUS PROPIOS PROVEEDORES Y CLIENTES) */}
      {showAuthModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-[#FAF9F6] border-2 border-[#2563EB] rounded-2xl max-w-lg w-full p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#CBD5E1] pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#2563EB] text-white flex items-center justify-center font-bold">
                  <Building2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-[#1E293B]">
                    Acceso Multi-Finca (Supabase Cloud)
                  </h3>
                  <p className="text-xs text-[#475569]">
                    Cada finca autenticada administra sus propios proveedores, clientes y pedidos
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAuthModal(false)}
                className="text-xs font-bold text-[#475569] hover:text-[#1E293B] px-2 py-1 rounded bg-[#E2E8F0] cursor-pointer"
              >
                Cerrar
              </button>
            </div>

            <div className="flex rounded-xl bg-[#E2E8F0] p-1">
              <button
                type="button"
                onClick={() => setAuthMode('LOGIN')}
                className={`flex-1 py-2 rounded-lg text-xs font-bold cursor-pointer ${
                  authMode === 'LOGIN' ? 'bg-[#2563EB] text-white' : 'text-[#334155]'
                }`}
              >
                Iniciar Sesión en mi Finca
              </button>
              <button
                type="button"
                onClick={() => setAuthMode('REGISTER')}
                className={`flex-1 py-2 rounded-lg text-xs font-bold cursor-pointer ${
                  authMode === 'REGISTER' ? 'bg-[#15803D] text-white' : 'text-[#334155]'
                }`}
              >
                Registrar Nueva Finca
              </button>
            </div>

            <form onSubmit={handleFincaAuthSubmit} className="space-y-3">
              {authMode === 'REGISTER' && (
                <>
                  <div>
                    <label className="block text-xs font-bold text-[#334155] mb-1">
                      Nombre de tu Finca / Exportadora:
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Ej. FINCA ROSAS DEL SOL S.A."
                      value={authCompanyNameInput}
                      onChange={(e) => setAuthCompanyNameInput(e.target.value)}
                      className="w-full text-sm font-semibold bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-[#334155] mb-1">
                      Responsable / Coordinador:
                    </label>
                    <input
                      type="text"
                      placeholder="Ej. Ing. Carlos Morales"
                      value={authOwnerNameInput}
                      onChange={(e) => setAuthOwnerNameInput(e.target.value)}
                      className="w-full text-sm bg-white"
                    />
                  </div>
                </>
              )}

              <div>
                <label className="block text-xs font-bold text-[#334155] mb-1">
                  Correo Electrónico de la Finca:
                </label>
                <input
                  type="email"
                  required
                  placeholder="coordinacion@mifinca.ec"
                  value={authEmailInput}
                  onChange={(e) => setAuthEmailInput(e.target.value)}
                  className="w-full text-sm bg-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#334155] mb-1">
                  Contraseña (mínimo 6 caracteres):
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  placeholder="••••••••"
                  value={authPasswordInput}
                  onChange={(e) => setAuthPasswordInput(e.target.value)}
                  className="w-full text-sm bg-white"
                />
              </div>

              {authMode === 'REGISTER' && (
                <label className="flex items-center gap-2 bg-[#EEF2F6] p-3 rounded-xl border border-[#CBD5E1] cursor-pointer text-xs font-semibold text-[#1E293B]">
                  <input
                    type="checkbox"
                    checked={authStartEmptyCatalog}
                    onChange={(e) => setAuthStartEmptyCatalog(e.target.checked)}
                    className="w-4 h-4 accent-[#15803D]"
                  />
                  <span>
                    Iniciar mi finca con catálogos en blanco (0 proveedores y 0 clientes de prueba)
                    para agregar los míos propios
                  </span>
                </label>
              )}

              <button
                type="submit"
                disabled={authLoading}
                className="w-full py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold text-sm shadow-xs cursor-pointer"
              >
                {authLoading
                  ? 'Conectando con Supabase...'
                  : authMode === 'LOGIN'
                  ? 'Entrar a mi Finca'
                  : 'Crear Cuenta de Finca y Empezar'}
              </button>
            </form>

            <div className="pt-2 border-t border-[#E2E8F0] flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => void signInWithOAuthProvider({ provider: 'google' })}
                className="flex-1 py-2 px-3 rounded-lg bg-white border border-[#CBD5E1] hover:bg-[#F1F5F9] text-xs font-bold text-[#1E293B] cursor-pointer"
              >
                Continuar con Google OAuth
              </button>
              <button
                type="button"
                onClick={handleClearTestCatalogs}
                className="py-2 px-3 rounded-lg bg-red-50 border border-red-300 hover:bg-red-100 text-xs font-bold text-red-800 cursor-pointer"
              >
                Vaciar Datos de Prueba Ahora
              </button>
            </div>
          </div>
        </div>
      )}

      {/* BARRA SUPERIOR ULTRA-COMPACTA (OCULTA AL IMPRIMIR INFORMES A4) */}
      <header className="no-print sticky top-0 z-30 bg-[#FAF9F6] border-b border-[#D5DCE6] px-4 py-2 shadow-xs">
        <div className="max-w-[1800px] mx-auto flex flex-wrap items-center justify-between gap-2">
          {/* Nombre de la Finca + Fecha operativa visible */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#2563EB] flex items-center justify-center text-white font-bold text-sm shadow-xs">
              FC
            </div>
            <h1 className="text-base font-extrabold tracking-tight text-[#1E293B]">
              {company.companyName}
            </h1>
            <div
              title="Día y fecha de la coordinación actual (cambia automáticamente cada día a las 05:00 AM)"
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-[#CBD5E1] text-xs font-bold text-[#1E293B]"
            >
              <Calendar className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
              <span className="text-[#2563EB]">{getWeekdayNameForDate(operationDate)}</span>
              <input
                type="date"
                value={operationDate}
                onChange={(e) => {
                  if (e.target.value) setOperationDate(e.target.value);
                }}
                className="bg-transparent border-0 p-0 text-xs font-bold text-[#1E293B] focus:outline-none cursor-pointer"
              />
            </div>
          </div>

          {/* Controles esenciales: Avisos Chat Principal + Salir */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setBossModalOpen(true);
                void refreshBossMessages();
              }}
              title="Ver avisos, instrucciones especiales y mensajes del Chat Principal de Telegram"
              className={`relative px-2.5 py-1 rounded-lg border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all ${
                unreadBossNoticesCount > 0
                  ? 'bg-amber-50 border-amber-400 text-amber-900 hover:bg-amber-100 shadow-xs'
                  : 'bg-white border-[#CBD5E1] text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Bell
                className={`w-3.5 h-3.5 ${
                  unreadBossNoticesCount > 0 ? 'text-amber-600 animate-bounce' : 'text-slate-500'
                }`}
              />
              <span>Avisos Chat Principal</span>
              {unreadBossNoticesCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-extrabold leading-none">
                  {unreadBossNoticesCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                if (isAuthenticatedFinca) void handleLogoutFinca();
                clearStoredLicense();
                window.location.reload();
              }}
              title="Salir y volver a ingresar con tu código de activación"
              className="px-2.5 py-1 rounded-lg bg-white border border-[#CBD5E1] hover:bg-red-50 text-xs font-bold text-slate-700 hover:text-red-700 flex items-center gap-1 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Salir
            </button>
          </div>
        </div>

        {/* BARRA DE NAVEGACIÓN DE LOS 9 MÓDULOS COMPACTA */}
        <nav className="max-w-[1800px] mx-auto mt-1.5 pt-1.5 border-t border-[#E2E8F0] flex items-center gap-1 overflow-x-auto">
          {[
            { id: 'MOD_1_CLIENTES', label: '1. Pedidos Clientes', icon: Users },
            { id: 'MOD_2_RECEPCION', label: '2. Oferta de Proveedores', icon: Truck },
            { id: 'MOD_3_COORDINACION', label: '3. Coordinación Floral', icon: Layers },
            { id: 'MOD_5_VERIFICACION', label: '4. Verificación Muelle', icon: ClipboardCheck },
            { id: 'MOD_6_CATALOGOS', label: '5. Proveedores y Clientes', icon: Database },
            { id: 'MOD_7_TEMPORADAS', label: '6. Precios y Temporadas', icon: DollarSign },
            { id: 'MOD_4_DOCUMENTOS', label: '7. Informes', icon: FileText },
            { id: 'MOD_8_HISTORICO', label: '8. Histórico y Backup', icon: Archive },
            { id: 'MOD_ADMIN', label: '9. Mi Finca y Nube', icon: ShieldCheck },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeModule === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveModule(tab.id as ActiveModuleId)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold text-xs whitespace-nowrap transition-all cursor-pointer ${
                  isActive
                    ? 'bg-[#2563EB] text-white shadow-xs'
                    : 'bg-[#EEF2F6] text-[#334155] hover:bg-[#E2E8F0]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>
      </header>

      {/* MODAL DE AVISOS E INSTRUCCIONES DEL CHAT PRINCIPAL (TELEGRAM) */}
      {bossModalOpen && (
        <div className="no-print fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[82vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Bell className="w-5 h-5 text-amber-400" />
                <div>
                  <h2 className="text-sm font-extrabold">Avisos y Mensajes del Chat Principal</h2>
                  <p className="text-[11px] text-slate-300">
                    Instrucciones especiales (&ldquo;hoy no coordinen&rdquo;, &ldquo;pasa para mañana&rdquo;) y mensajes del controlador
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void refreshBossMessages()}
                  disabled={loadingBossMsgs}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingBossMsgs ? 'animate-spin' : ''}`} />
                  Actualizar
                </button>
                <button
                  type="button"
                  onClick={() => setBossModalOpen(false)}
                  className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setBossModalTab('AVISOS')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                    bossModalTab === 'AVISOS'
                      ? 'bg-amber-600 text-white'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  Avisos Jefe ({bossNotices.length})
                </button>
                <button
                  type="button"
                  onClick={() => setBossModalTab('CONFIRMACIONES')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                    bossModalTab === 'CONFIRMACIONES'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  Sí / No Proveedores ({supplierReplies.length})
                </button>
                <button
                  type="button"
                  onClick={() => setBossModalTab('TODOS')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                    bossModalTab === 'TODOS'
                      ? 'bg-blue-600 text-white'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  Todos Chat Principal ({bossMessages.length})
                </button>
              </div>
              {unreadBossNoticesCount > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    markBossMessagesSeen([
                      ...bossNotices.map((m) => m.id),
                      ...supplierReplies.map((m) => m.id),
                    ])
                  }
                  className="text-xs font-bold text-emerald-700 hover:text-emerald-900 cursor-pointer"
                >
                  ✓ Marcar todos como leídos
                </button>
              )}
            </div>

            <div className="p-4 overflow-y-auto space-y-2.5 flex-1 bg-slate-50/50">
              {(bossModalTab === 'AVISOS'
                ? bossNotices
                : bossModalTab === 'CONFIRMACIONES'
                ? supplierReplies
                : bossMessages
              ).length === 0 ? (
                <div className="text-center py-10 text-sm text-slate-500">
                  {bossModalTab === 'AVISOS'
                    ? 'No hay avisos ni instrucciones especiales del Chat Principal todavía.'
                    : bossModalTab === 'CONFIRMACIONES'
                    ? 'Aún no hay respuestas de confirmación (Sí / No) de proveedores.'
                    : 'Aún no han llegado mensajes del Chat Principal.'}
                </div>
              ) : (
                (bossModalTab === 'AVISOS'
                  ? bossNotices
                  : bossModalTab === 'CONFIRMACIONES'
                  ? supplierReplies
                  : bossMessages
                ).map((m) => {
                  const isUnread = !seenBossMsgIds.includes(m.id);
                  const isNotice =
                    m.kind === 'INSTRUCCION_JEFE' ||
                    m.kind === 'OTRO' ||
                    m.kind === 'RESPUESTA_SI';
                  const actionBadge =
                    m.kind === 'RESPUESTA_SI'
                      ? '✅ SÍ NOS AYUDA'
                      : m.kind === 'RESPUESTA_NO'
                      ? 'NO PUEDE / NO TIENE'
                      : m.parsed_json?.bossAction === 'MOVER_MANANA'
                      ? 'PASA PARA MAÑANA'
                      : m.parsed_json?.bossAction === 'NO_COORDINAR'
                      ? 'NO COORDINAR HOY'
                      : m.kind === 'INSTRUCCION_JEFE'
                      ? 'INSTRUCCIÓN / AVISO'
                      : m.kind === 'AGREGAR_EXTRA_PROVEEDOR'
                      ? 'ADICIONAL PROVEEDOR'
                      : m.kind;
                  return (
                    <div
                      key={m.id}
                      className={`rounded-xl border p-3.5 transition-all ${
                        isNotice && isUnread
                          ? 'bg-amber-50 border-amber-300 shadow-xs'
                          : 'bg-white border-slate-200'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold ${
                              m.parsed_json?.bossAction === 'MOVER_MANANA'
                                ? 'bg-indigo-100 text-indigo-800'
                                : m.parsed_json?.bossAction === 'NO_COORDINAR'
                                ? 'bg-red-100 text-red-800'
                                : isNotice
                                ? 'bg-amber-200 text-amber-900'
                                : 'bg-blue-100 text-blue-800'
                            }`}
                          >
                            {actionBadge}
                          </span>
                          <span className="text-xs font-bold text-slate-800">{m.sender_name}</span>
                          {m.parsed_json?.partyName && m.parsed_json.partyName !== m.sender_name && (
                            <span className="text-xs font-semibold text-slate-500">
                              → {m.parsed_json.partyName}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] text-slate-400">
                            {new Date(m.created_at).toLocaleString('es-EC', {
                              day: '2-digit',
                              month: '2-digit',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                          {isNotice && isUnread && (
                            <button
                              type="button"
                              onClick={() => markBossMessagesSeen([m.id])}
                              className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold cursor-pointer"
                            >
                              Leído
                            </button>
                          )}
                        </div>
                      </div>
                      <p className="text-sm text-slate-800 whitespace-pre-wrap">{m.raw_text}</p>
                      {m.parsed_json?.summary && m.parsed_json.summary !== m.raw_text && (
                        <p className="mt-1 text-xs text-slate-500">
                          <strong>Resumen IA:</strong> {m.parsed_json.summary}
                        </p>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* NOTIFICACIÓN FLOTANTE SUAVE */}
      {toastMessage && (
        <div className="fixed bottom-5 right-5 z-50 max-w-md bg-[#1E293B] text-white px-4 py-3 rounded-xl shadow-lg border border-[#475569] flex items-center gap-3">
          {toastMessage.type === 'success' ? (
            <CheckCircle2 className="w-5 h-5 text-[#4ADE80] shrink-0" />
          ) : (
            <AlertTriangle className="w-5 h-5 text-[#FACC15] shrink-0" />
          )}
          <span className="text-sm font-medium">{toastMessage.text}</span>
        </div>
      )}

      {/* CONTENIDO PRINCIPAL DIRECTO AL GRANO (SIN TARJETAS DE RESUMEN QUE ROBEN ESPACIO) */}
      <main className="flex-1 max-w-[1800px] w-full mx-auto px-4 py-2.5 space-y-3">
        {/* ===================================================================== */}
        {/* MÓDULO 1: GESTIÓN DE CLIENTES Y CUADRO INTELIGENTE DE PEDIDOS         */}
        {/* ===================================================================== */}
        {activeModule === 'MOD_1_CLIENTES' && (
          <section className="space-y-2.5">
            {/* BARRA COMPACTA: BUSCAR, AGREGAR CLIENTE Y GUARDAR PEDIDOS */}
            <div className="office-card p-3 bg-[#FAF9F6] border border-[#CBD5E1] flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-extrabold text-[#1E293B]">
                  1. Pedidos Clientes ({customers.length})
                </span>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Buscar cliente..."
                    value={customerSearch}
                    onChange={(e) => setCustomerSearch(e.target.value)}
                    className="pl-8 pr-2.5 py-1 text-xs w-44 bg-white"
                  />
                </div>
                <label className="flex items-center gap-1.5 bg-[#EEF2F6] px-2.5 py-1 rounded-lg border border-[#CBD5E1] cursor-pointer text-xs font-bold text-[#1E293B]">
                  <input
                    type="checkbox"
                    checked={onlyTodayCustomers}
                    onChange={(e) => setOnlyTodayCustomers(e.target.checked)}
                    className="w-3.5 h-3.5 accent-[#2563EB]"
                  />
                  <span>Solo HOY</span>
                </label>
                <button
                  type="button"
                  onClick={() => void handleSaveAllCustomerOrdersAndCoordinate()}
                  disabled={isSavingDb}
                  className="px-3.5 py-1.5 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  {isSavingDb ? 'Guardando...' : 'Guardar Pedidos y Coordinar'}
                </button>
              </div>

              <form onSubmit={handleQuickAddCustomer} className="flex flex-wrap items-center gap-1.5">
                <input
                  type="text"
                  placeholder="Nuevo cliente..."
                  value={quickNewCustomerName}
                  onChange={(e) => setQuickNewCustomerName(e.target.value)}
                  className="text-xs font-semibold py-1 px-2.5 w-44 bg-white"
                />
                <select
                  value={quickNewCustomerBox}
                  onChange={(e) => setQuickNewCustomerBox(e.target.value)}
                  className="text-xs font-semibold py-1 px-2 bg-white"
                >
                  {boxPresets.map((bp) => (
                    <option key={bp.id} value={bp.id}>
                      {bp.id} ({bp.bunchesPerBox} bch)
                    </option>
                  ))}
                </select>
                <select
                  value={quickNewCustomerMeasure}
                  onChange={(e) =>
                    setQuickNewCustomerMeasure(e.target.value as CustomerPreferredMeasure)
                  }
                  className="text-xs font-semibold py-1 px-2 bg-white"
                >
                  <option value="70">70 cm</option>
                  <option value="65">65 cm</option>
                  <option value="60">60 cm</option>
                  <option value="80">80 cm</option>
                </select>
                <button
                  type="submit"
                  className="px-3 py-1 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Agregar Cliente
                </button>
              </form>
            </div>

            {/* CUADRO INTELIGENTE DETECTOR DE PEDIDOS POR CAJAS COMPACTO */}
            <div className="office-card p-3 border-2 border-[#3B82F6] bg-[#FAF9F6]">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-extrabold text-[#1E293B]">
                    Detector Rápido de Pedidos por Cajas:
                  </span>
                  <div className="flex items-center gap-1.5 bg-white border border-[#CBD5E1] rounded-lg px-2.5 py-1">
                    <span className="text-xs font-bold text-[#475569]">Cliente:</span>
                    <select
                      value={selectedCustomerForSmartOrder?.id ?? ''}
                      onChange={(e) => setSelectedCustomerForSmartOrderId(e.target.value)}
                      className="text-xs font-bold text-[#1E293B] bg-transparent border-none p-0 focus:outline-none cursor-pointer"
                    >
                      {customers.length === 0 ? (
                        <option value="">(Agrega un cliente)</option>
                      ) : (
                        customers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.code} - {c.name} ({c.box_type_id}={c.bunches_per_box}bch)
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  <div className="flex items-center bg-[#E2E8F0] p-0.5 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setCustomerSmartAddMode('SUMAR')}
                      className={`px-2 py-0.5 rounded text-xs font-bold cursor-pointer ${
                        customerSmartAddMode === 'SUMAR'
                          ? 'bg-[#2563EB] text-white'
                          : 'text-[#334155]'
                      }`}
                    >
                      Sumar
                    </button>
                    <button
                      type="button"
                      onClick={() => setCustomerSmartAddMode('REEMPLAZAR')}
                      className={`px-2 py-0.5 rounded text-xs font-bold cursor-pointer ${
                        customerSmartAddMode === 'REEMPLAZAR'
                          ? 'bg-[#1E293B] text-white'
                          : 'text-[#334155]'
                      }`}
                    >
                      Reemplazar
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCustomerSmartText('')}
                    className="px-2.5 py-1 rounded-lg bg-[#E2E8F0] hover:bg-[#CBD5E1] text-[#334155] text-xs font-bold cursor-pointer"
                  >
                    Limpiar
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleApplyCustomerSmartOrder()}
                    className="px-3.5 py-1.5 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white text-xs font-bold flex items-center gap-1 shadow-xs cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Guardar y Coordinar en {selectedCustomerForSmartOrder?.name ?? 'Cliente'}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-center">
                <div className="lg:col-span-6">
                  <input
                    type="text"
                    value={customerSmartText}
                    onChange={(e) => setCustomerSmartText(e.target.value)}
                    placeholder="Ej: 2qb de blando, 1qb de morado, 2hb de fuxia, 1 octavo de bebe..."
                    className="w-full text-sm font-medium bg-white py-1.5 px-3"
                  />
                </div>
                <div className="lg:col-span-6 flex flex-wrap items-center gap-1.5">
                  {liveCustomerSmartItems.map((item, idx) => {
                    const cDef = FLOWER_COLORS.find((c) => c.code === item.color);
                    return (
                      <span
                        key={`${item.color}-${idx}`}
                        style={{
                          backgroundColor: cDef?.softBg,
                          color: cDef?.textColor,
                          borderColor: cDef?.borderColor,
                        }}
                        className="px-2 py-0.5 rounded border text-xs font-bold"
                      >
                        {cDef?.label}: <strong>{item.totalBunches} bch</strong>
                      </span>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* TABLA MATRIZ DE PEDIDOS DE LOS CLIENTES DE LA FINCA */}
            <div className="office-card overflow-hidden">
              <div className="overflow-x-auto max-h-[650px]">
                <table className="w-full border-collapse text-sm">
                  <thead className="sticky top-0 z-20 bg-[#EEF2F6] border-b-2 border-[#CBD5E1] text-[#1E293B]">
                    <tr>
                      <th className="p-3 text-left font-bold sticky left-0 bg-[#EEF2F6] z-30 min-w-[230px] border-r border-[#CBD5E1]">
                        Cliente / Prioridad
                      </th>
                      <th className="p-3 text-center font-bold min-w-[95px]">Sale HOY</th>
                      <th className="p-3 text-left font-bold min-w-[140px]">Caja / Empaque</th>
                      <th className="p-3 text-center font-bold min-w-[85px]">Medida</th>
                      {FLOWER_COLORS.map((c) => (
                        <th
                          key={c.code}
                          style={{
                            backgroundColor: c.softBg,
                            color: c.textColor,
                            borderBottomColor: c.borderColor,
                          }}
                          className="p-2.5 text-center font-bold min-w-[92px] border-x border-[#E2E8F0]"
                        >
                          <div className="text-xs uppercase tracking-wider">{c.label}</div>
                          <div className="text-[11px] font-normal opacity-80">bonches</div>
                        </th>
                      ))}
                      <th className="p-3 text-right font-bold min-w-[125px] bg-[#E2E8F0]">
                        Total Pedido
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {filteredCustomers.length === 0 ? (
                      <tr>
                        <td colSpan={19} className="p-8 text-center text-[#64748B]">
                          No hay clientes en esta vista. Usa el formulario superior{' '}
                          <strong>&ldquo;Agregar Cliente a mi Finca&rdquo;</strong> para registrar tus
                          clientes propios.
                        </td>
                      </tr>
                    ) : (
                      filteredCustomers.map((cust) => {
                        const totalCustomerBunches = Object.values(
                          cust.demand_by_color_bunches
                        ).reduce((acc, v) => acc + (v ?? 0), 0);
                        const eqBoxes =
                          cust.bunches_per_box > 0
                            ? (totalCustomerBunches / cust.bunches_per_box).toFixed(1)
                            : '0.0';

                        const shipsToday = isCustomerShippingToday(cust, operationDate);
                        const todayDay = getWeekdayNameForDate(operationDate);
                        const isAutoFixedToday =
                          shipsToday &&
                          !cust.is_today_order &&
                          cust.is_fixed_order &&
                          cust.fixed_days.includes(todayDay);

                        return (
                          <tr
                            key={cust.id}
                            className={
                              shipsToday
                                ? 'bg-[#FAF9F6] hover:bg-[#F1F5F9]'
                                : 'bg-[#F8FAFC] opacity-75 hover:opacity-100'
                            }
                          >
                            <td className="p-3 font-bold text-[#1E293B] sticky left-0 bg-inherit z-10 border-r border-[#E2E8F0]">
                              <div className="flex items-center justify-between gap-2">
                                <div>
                                  <span className="text-xs text-[#64748B] font-mono mr-1.5">
                                    {cust.code}
                                  </span>
                                  <span>{cust.name}</span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setSelectedCustomerForSmartOrderId(cust.id)}
                                  title="Seleccionar en el Cuadro Inteligente de arriba"
                                  className={`text-[11px] px-2 py-0.5 rounded font-semibold cursor-pointer ${
                                    selectedCustomerForSmartOrder?.id === cust.id
                                      ? 'bg-[#2563EB] text-white'
                                      : 'bg-[#E2E8F0] text-[#334155] hover:bg-[#CBD5E1]'
                                  }`}
                                >
                                  {selectedCustomerForSmartOrder?.id === cust.id
                                    ? 'Activo arriba'
                                    : 'Usar IA'}
                                </button>
                              </div>
                              {/* Configuración de Pedido Fijo semanal (ej. todos los Lunes) */}
                              <div className="mt-1.5 flex flex-wrap items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => void handleToggleCustomerFixed(cust.id)}
                                  title="Activar/desactivar pedido fijo semanal para este cliente"
                                  className={`text-[10px] px-1.5 py-0.5 rounded font-extrabold cursor-pointer border ${
                                    cust.is_fixed_order
                                      ? 'bg-indigo-600 text-white border-indigo-700'
                                      : 'bg-white text-slate-500 border-slate-300 hover:bg-slate-100'
                                  }`}
                                >
                                  {cust.is_fixed_order ? 'FIJO' : '+ Fijo'}
                                </button>
                                {cust.is_fixed_order &&
                                  (
                                    [
                                      ['LUNES', 'L'],
                                      ['MARTES', 'M'],
                                      ['MIERCOLES', 'X'],
                                      ['JUEVES', 'J'],
                                      ['VIERNES', 'V'],
                                      ['SABADO', 'S'],
                                      ['DOMINGO', 'D'],
                                    ] as const
                                  ).map(([dayKey, shortLabel]) => {
                                    const activeDay = cust.fixed_days?.includes(dayKey);
                                    return (
                                      <button
                                        key={dayKey}
                                        type="button"
                                        onClick={() =>
                                          void handleToggleCustomerFixedDay(cust.id, dayKey)
                                        }
                                        title={`Pedido fijo todos los ${dayKey}`}
                                        className={`w-5 h-5 rounded text-[10px] font-bold cursor-pointer transition-colors ${
                                          activeDay
                                            ? 'bg-indigo-100 text-indigo-800 border border-indigo-400'
                                            : 'bg-slate-100 text-slate-400 hover:bg-slate-200'
                                        }`}
                                      >
                                        {shortLabel}
                                      </button>
                                    );
                                  })}
                              </div>
                            </td>

                            <td className="p-2.5 text-center">
                              <button
                                type="button"
                                onClick={() => void handleToggleTodayCustomer(cust.id)}
                                title={
                                  isAutoFixedToday
                                    ? `Activo automáticamente por pedido fijo de ${todayDay} (clic para pausar hoy)`
                                    : 'Activar o pausar despacho para hoy'
                                }
                                className={`px-3 py-1 rounded-full text-xs font-bold cursor-pointer transition-colors ${
                                  isAutoFixedToday
                                    ? 'bg-indigo-600 text-white'
                                    : shipsToday
                                    ? 'bg-[#15803D] text-white'
                                    : 'bg-[#E2E8F0] text-[#475569]'
                                }`}
                              >
                                {isAutoFixedToday ? 'FIJO HOY' : shipsToday ? 'HOY' : 'PROG.'}
                              </button>
                            </td>

                            <td className="p-2.5">
                              <select
                                value={cust.box_type_id}
                                onChange={(e) =>
                                  void handleCustomerBoxChange(cust.id, e.target.value)
                                }
                                className="text-xs font-semibold py-1 px-2 w-full"
                              >
                                {boxPresets.map((bp) => (
                                  <option key={bp.id} value={bp.id}>
                                    {bp.id} ({bp.bunchesPerBox} bch)
                                  </option>
                                ))}
                              </select>
                            </td>

                            <td className="p-2.5 text-center font-semibold text-xs text-[#334155]">
                              {cust.preferred_measure} cm
                            </td>

                            {FLOWER_COLORS.map((c) => {
                              const bunchesVal = cust.demand_by_color_bunches[c.code] ?? 0;

                              return (
                                <td
                                  key={c.code}
                                  className="p-1.5 text-center border-x border-[#F1F5F9]"
                                >
                                  <input
                                    type="number"
                                    min={0}
                                    step={1}
                                    value={bunchesVal === 0 ? '' : bunchesVal}
                                    placeholder="0"
                                    onChange={(e) =>
                                      handleCustomerColorDemandChange(
                                        cust.id,
                                        c.code,
                                        e.target.value
                                      )
                                    }
                                    onBlur={() => {
                                      if (isAuthenticatedFinca) {
                                        void upsertCustomerInSupabase(cust, authUserId);
                                      }
                                    }}
                                    className={`w-18 text-center font-bold tabular-nums py-1 px-1.5 rounded-md text-sm ${
                                      bunchesVal > 0
                                        ? 'bg-[#DBEAFE] text-[#1E3A8A] border-[#93C5FD]'
                                        : 'bg-white text-[#64748B]'
                                    }`}
                                  />
                                </td>
                              );
                            })}

                            <td className="p-3 text-right font-bold tabular-nums bg-[#F1F5F9]">
                              <div className="text-sm text-[#1E293B]">
                                {totalCustomerBunches.toFixed(1)} bch
                              </div>
                              <div className="text-xs text-[#2563EB]">{eqBoxes} cajas</div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}

        {/* ===================================================================== */}
        {/* MÓDULO 2: OFERTA DE PROVEEDORES + CUADRO INTELIGENTE DE COLORES        */}
        {/* ===================================================================== */}
        {activeModule === 'MOD_2_RECEPCION' && (
          <section className="space-y-2.5">
            {/* BARRA SUPERIOR COMPACTA: PROVEEDOR ACTIVO + REGISTRAR OFERTA ARRIBA + NUEVO PROVEEDOR */}
            <div className="office-card p-3 bg-[#FAF9F6] border border-[#CBD5E1] flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-extrabold text-[#1E293B]">Proveedor:</span>
                <select
                  value={selectedSupplier?.id ?? ''}
                  onChange={(e) => setSelectedSupplierId(e.target.value)}
                  className="font-bold text-xs py-1.5 px-2.5 bg-white"
                >
                  {suppliers.length === 0 ? (
                    <option value="">(Agrega un proveedor)</option>
                  ) : (
                    suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.code} - {s.name} ({s.supplier_type})
                      </option>
                    ))
                  )}
                </select>

                <div className="flex items-center bg-[#E2E8F0] p-0.5 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setIsAdditionalLot(false)}
                    className={`px-2 py-1 rounded text-xs font-bold cursor-pointer ${
                      !isAdditionalLot ? 'bg-[#1E293B] text-white' : 'text-[#475569]'
                    }`}
                  >
                    Principal
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsAdditionalLot(true)}
                    className={`px-2 py-1 rounded text-xs font-bold cursor-pointer ${
                      isAdditionalLot ? 'bg-[#D97706] text-white' : 'text-[#475569]'
                    }`}
                  >
                    + Adicional
                  </button>
                </div>

                {/* BOTONES DE ACCIÓN ARRIBA A LA MANO (SIN BAJAR) */}
                <button
                  type="button"
                  onClick={() => void handleSaveFlowerLot()}
                  disabled={isSavingDb}
                  className="px-4 py-1.5 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white font-extrabold text-xs shadow-xs cursor-pointer"
                >
                  {isSavingDb
                    ? 'Guardando...'
                    : `✅ Registrar Oferta (${draftValuation.totalBunches} bch / $${draftValuation.totalUsd.toFixed(2)})`}
                </button>
                <button
                  type="button"
                  onClick={() => setDraftQuantities({})}
                  className="px-2.5 py-1.5 rounded-lg bg-white border border-[#CBD5E1] text-[#475569] font-bold text-xs hover:bg-[#F1F5F9] cursor-pointer"
                >
                  Limpiar
                </button>
              </div>

              {/* Agregar nuevo proveedor en 1 línea */}
              <form onSubmit={handleQuickAddSupplier} className="flex flex-wrap items-center gap-1.5">
                <input
                  type="text"
                  placeholder="Nuevo proveedor..."
                  value={quickSupplierName}
                  onChange={(e) => setQuickSupplierName(e.target.value)}
                  className="text-xs font-semibold py-1 px-2.5 w-40 bg-white"
                />
                <input
                  type="text"
                  placeholder="WhatsApp..."
                  value={quickSupplierPhone}
                  onChange={(e) => setQuickSupplierPhone(e.target.value)}
                  className="text-xs font-semibold py-1 px-2.5 w-28 bg-white"
                />
                <button
                  type="submit"
                  className="px-2.5 py-1 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Nuevo Prov.
                </button>
              </form>
            </div>

            {/* DETECTOR DE TEXTO DE WHATSAPP EN 1 LÍNEA COMPACTA (SIN CM) */}
            <div className="office-card p-3 border-2 border-[#2563EB] bg-[#FAF9F6] flex flex-wrap items-center justify-between gap-2">
              <div className="flex-1 min-w-[260px] flex items-center gap-2">
                <span className="text-xs font-extrabold text-[#1E293B] whitespace-nowrap">
                  Detector WhatsApp:
                </span>
                <input
                  type="text"
                  value={smartParserText}
                  onChange={(e) => setSmartParserText(e.target.value)}
                  placeholder="Pega o escribe: 25 BLANCO, 15 MORADO, 10 FUXIA..."
                  className="w-full text-xs font-medium bg-white py-1.5 px-3"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {liveDetectedItems.map((item, idx) => {
                  const cDef = FLOWER_COLORS.find((c) => c.code === item.color);
                  return (
                    <span
                      key={`${item.color}-${idx}`}
                      style={{
                        backgroundColor: cDef?.softBg,
                        color: cDef?.textColor,
                        borderColor: cDef?.borderColor,
                      }}
                      className="px-2 py-0.5 rounded border text-[11px] font-bold"
                    >
                      {cDef?.label}: +{item.bunches} bch
                    </span>
                  );
                })}
                <button
                  type="button"
                  onClick={() => handleApplySmartParser('SUMAR')}
                  className="px-3 py-1 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold cursor-pointer"
                >
                  + Sumar Texto
                </button>
                <button
                  type="button"
                  onClick={() => handleApplySmartParser('REEMPLAZAR')}
                  className="px-2.5 py-1 rounded-lg bg-[#1E293B] hover:bg-[#334155] text-white text-xs font-bold cursor-pointer"
                >
                  Reemplazar
                </button>
              </div>
            </div>

            {/* GRILLA DE COLORES DIRECTA (SIN CUADRO NUMÉRICO EMERGENTE, SOLO CANTIDAD EXACTA POR COLOR) */}
            <div className="office-card p-3.5 space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2.5">
                {FLOWER_COLORS.map((c) => {
                  const exactBunches = getOfferColorBunches(c.code);
                  const totalStems = Math.round(exactBunches * 10);

                  return (
                    <div
                      key={c.code}
                      style={{
                        backgroundColor: c.softBg,
                        borderColor: c.borderColor,
                      }}
                      className="rounded-xl border-2 p-2.5 flex flex-col justify-between transition-all shadow-2xs"
                    >
                      <div className="flex items-center justify-between gap-1 mb-1.5">
                        <span
                          style={{ color: c.textColor }}
                          className="font-extrabold text-xs tracking-tight"
                        >
                          {c.label}
                        </span>
                        {exactBunches > 0 && (
                          <span className="text-[10px] font-bold bg-[#15803D] text-white px-1.5 py-0.5 rounded">
                            {exactBunches} bch
                          </span>
                        )}
                      </div>

                      <input
                        type="number"
                        min={0}
                        step={1}
                        value={exactBunches === 0 ? '' : exactBunches}
                        placeholder="0 bonches"
                        onChange={(e) => handleDraftQtyChange(c.code, e.target.value)}
                        className={`w-full text-center font-black tabular-nums py-1.5 px-2 rounded-lg text-base border ${
                          exactBunches > 0
                            ? 'bg-[#DCFCE7] text-[#166534] border-[#86EFAC]'
                            : 'bg-white/95 text-[#334155] border-[#CBD5E1]'
                        }`}
                      />

                      <div className="mt-1 text-[10px] font-bold text-[#334155] text-center tabular-nums">
                        {exactBunches > 0 ? `${totalStems} tallos` : 'Cantidad exacta'}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* LISTADO DE OFERTAS DE PROVEEDORES REGISTRADAS (POR CANTIDAD EXACTA DE COLOR, SIN CM) */}
            <div className="office-card p-3.5">
              <h3 className="text-sm font-bold text-[#1E293B] mb-2">
                Ofertas de Proveedores Registradas ({lots.length})
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-sm border-collapse">
                  <thead className="bg-[#EEF2F6] border-b border-[#CBD5E1] text-[#1E293B]">
                    <tr>
                      <th className="p-2.5 text-left font-bold">Proveedor</th>
                      <th className="p-2.5 text-center font-bold">Tipo</th>
                      <th className="p-2.5 text-left font-bold">
                        Colores y Cantidad Exacta (Bonches)
                      </th>
                      <th className="p-2.5 text-right font-bold">Total Bonches</th>
                      <th className="p-2.5 text-right font-bold">Pago Estimado</th>
                      <th className="p-2.5 text-center font-bold">Acción</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {lots.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-4 text-center text-[#64748B]">
                          No hay ofertas de proveedores registradas aún.
                        </td>
                      </tr>
                    ) : (
                      lots.map((lot) => {
                        const sup = suppliers.find((s) => s.id === lot.supplier_id);
                        return (
                          <tr key={lot.id} className="hover:bg-[#F8FAFC]">
                            <td className="p-2.5 font-bold text-[#1E293B]">
                              {sup?.name ?? 'Proveedor Registrado'}
                            </td>
                            <td className="p-2.5 text-center">
                              <span
                                className={`office-badge ${
                                  lot.is_additional
                                    ? 'bg-[#FEF3C7] text-[#92400E]'
                                    : 'bg-[#DBEAFE] text-[#1E40AF]'
                                }`}
                              >
                                {lot.is_additional ? 'ADICIONAL' : 'PRINCIPAL'}
                              </span>
                            </td>
                            <td className="p-2.5">
                              <div className="flex flex-wrap gap-1">
                                {Object.entries(lot.quantities_by_measure_json).map(
                                  ([colorCode, mMap]) => {
                                    if (!mMap) return null;
                                    const totalColorBch = Number(
                                      (
                                        (mMap['70'] ?? 0) +
                                        (mMap['65'] ?? 0) +
                                        (mMap['60'] ?? 0)
                                      ).toFixed(1)
                                    );
                                    if (totalColorBch <= 0) return null;
                                    const cDef = FLOWER_COLORS.find((c) => c.code === colorCode);
                                    return (
                                      <span
                                        key={colorCode}
                                        style={{
                                          backgroundColor: cDef?.softBg,
                                          color: cDef?.textColor,
                                          borderColor: cDef?.borderColor,
                                        }}
                                        className="px-2 py-0.5 rounded border text-xs font-semibold"
                                      >
                                        {cDef?.label}: <strong>{totalColorBch} bch</strong>
                                      </span>
                                    );
                                  }
                                )}
                              </div>
                            </td>
                            <td className="p-2.5 text-right font-bold tabular-nums">
                              {lot.total_bunches.toFixed(1)} bch
                            </td>
                            <td className="p-2.5 text-right font-bold text-[#15803D] tabular-nums">
                              ${lot.estimated_amount_usd.toFixed(2)}
                            </td>
                            <td className="p-2.5 text-center">
                              <button
                                type="button"
                                onClick={() => void handleDeleteLot(lot.id)}
                                className="text-xs font-semibold text-[#B91C1C] hover:underline cursor-pointer"
                              >
                                Eliminar
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}

        {/* ===================================================================== */}
        {/* MÓDULO 3: MOTOR DE COORDINACIÓN FLORAL INTELIGENTE (100% BONCHES)      */}
        {/* ===================================================================== */}
        {activeModule === 'MOD_3_COORDINACION' && (
          <section className="space-y-3">
            {/* BARRA COMPACTA DE COORDINACIÓN CON EL BOTÓN "COORDINAR AHORA" ARRIBA */}
            <div className="office-card p-3.5 border-2 border-[#2563EB] bg-[#FAF9F6] flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="text-base font-extrabold text-[#1E293B]">
                  3. Coordinación Floral y WhatsApp ({coordinationWhatsAppData.greetingByHour})
                </h2>
                <span className="text-[11px] font-bold bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-300 text-emerald-800">
                  ⚡ Auto-coordinación activa{lastAutoCoordAt ? ` · ${lastAutoCoordAt}` : ''}
                </span>
                <span className="text-xs font-bold bg-white px-2.5 py-1 rounded-lg border border-[#CBD5E1] text-[#1E293B]">
                  Pedidos: <strong>{engineResult.totalDemandBunches.toFixed(1)} bch</strong>
                </span>
                <span className="text-xs font-bold bg-white px-2.5 py-1 rounded-lg border border-[#CBD5E1] text-[#2563EB]">
                  Oferta: <strong>{engineResult.totalSupplyBunches.toFixed(1)} bch</strong>
                </span>
                <span className="text-xs font-bold bg-white px-2.5 py-1 rounded-lg border border-[#CBD5E1] text-[#15803D]">
                  Coordinado: <strong>{engineResult.totalAssignedBunches.toFixed(1)} bch</strong>
                </span>
                {coordinationWhatsAppData.missingColors.length > 0 && (
                  <span className="text-xs font-bold bg-[#FEE2E2] px-2.5 py-1 rounded-lg border border-[#FCA5A5] text-[#991B1B]">
                    Faltan:{' '}
                    <strong>
                      {coordinationWhatsAppData.missingColors
                        .reduce((acc, m) => acc + m.missingBunches, 0)
                        .toFixed(1)}{' '}
                      bch
                    </strong>
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {coordinationWhatsAppData.missingColors.length > 0 && (
                  <button
                    type="button"
                    disabled={sendingFollowupTg}
                    onClick={async () => {
                      setSendingFollowupTg(true);
                      try {
                        const res = await triggerMissingFlowersFollowup();
                        notify(res.message, res.sent > 0 ? 'success' : 'warning');
                      } catch (err) {
                        notify(
                          err instanceof Error ? err.message : 'No se pudo enviar seguimiento por Telegram.',
                          'warning'
                        );
                      } finally {
                        setSendingFollowupTg(false);
                      }
                    }}
                    title="Envía por Telegram los colores faltantes a TODOS los demás proveedores disponibles"
                    className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-sm cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>
                      {sendingFollowupTg
                        ? 'Pidiendo a proveedores...'
                        : 'Pedir faltantes a demás proveedores (Telegram)'}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleExecuteCoordinationNow()}
                  disabled={isSavingDb}
                  className="px-6 py-2 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-extrabold flex items-center gap-2 shadow-sm border border-[#166534] cursor-pointer active:scale-95"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>{isSavingDb ? 'COORDINANDO...' : 'COORDINAR AHORA'}</span>
                </button>
              </div>
            </div>

            {/* BANNER: FLOR SOBRANTE DE HOY PARA GUARDAR PARA PEDIDOS FIJOS DE MAÑANA */}
            {engineResult.tomorrowFixedReserves.length > 0 && (
              <div className="office-card p-3.5 border-2 border-indigo-400 bg-indigo-50/70">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div>
                    <h3 className="text-sm font-extrabold text-indigo-950">
                      📦 Sobrante de HOY para GUARDAR para MAÑANA ({engineResult.tomorrowDayName}) — Pedidos Fijos
                    </h3>
                    <p className="text-xs text-indigo-800">
                      Estos colores sobran hoy y hay clientes con pedido fijo mañana que los necesitan. Ya se incluyó la instrucción de guardar en los SMS de los proveedores.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {engineResult.tomorrowFixedReserves.map((r) => (
                    <div
                      key={r.color}
                      style={{
                        backgroundColor: r.softBg,
                        color: r.textColor,
                        borderColor: r.borderColor,
                      }}
                      className="px-3 py-1.5 rounded-lg border text-xs font-bold shadow-xs"
                    >
                      <span>
                        {r.label}: Guardar <strong>{r.reserveBunches} bch</strong>
                      </span>
                      <span className="ml-1.5 font-normal opacity-80">
                        (sobran {r.surplusTodayBunches} hoy · mañana piden {r.tomorrowDemandBunches} bch:{' '}
                        {r.tomorrowCustomers.join(', ')})
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* ================================================================= */}
            {/* SECCIÓN 1: PEDIDOS DE LOS CLIENTES Y QUIÉN TRAE LA FLOR           */}
            {/* ================================================================= */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* TABLA IZQUIERDA (7 cols): PEDIDOS DE CLIENTES Y QUÉ PROVEEDOR LES TRAE LA FLOR */}
              <div className="lg:col-span-7 office-card overflow-hidden">
                <div className="p-4 bg-[#EEF2F6] border-b border-[#CBD5E1] flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-[#1E293B]">
                      1. Pedidos de los Clientes HOY y Quién les Trae la Flor
                    </h3>
                    <p className="text-xs text-[#475569]">
                      Muestra lo que pidió cada cliente, qué proveedor lo abastece y qué le falta por cubrir
                    </p>
                  </div>
                  <span className="office-badge bg-[#DBEAFE] text-[#1E40AF] border border-[#93C5FD]">
                    {engineResult.customerSummaries.length} Clientes Activos HOY
                  </span>
                </div>

                <div className="overflow-x-auto max-h-[580px]">
                  <table className="w-full text-sm border-collapse">
                    <thead className="bg-[#F8FAFC] border-b border-[#CBD5E1] text-[#1E293B] sticky top-0 z-10">
                      <tr>
                        <th className="p-3 text-left font-bold">Cliente Destino</th>
                        <th className="p-3 text-right font-bold">Pedido / Coordinado</th>
                        <th className="p-3 text-left font-bold">
                          Colores Pedidos y Qué Proveedor Trae esa Flor
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {engineResult.customerSummaries.length === 0 ? (
                        <tr>
                          <td colSpan={3} className="p-6 text-center text-[#64748B]">
                            No hay pedidos de clientes activos HOY. Ingresa un pedido en &ldquo;1.
                            Pedidos Clientes&rdquo; y haz clic en <strong>COORDINAR AHORA</strong>.
                          </td>
                        </tr>
                      ) : (
                        engineResult.customerSummaries.map((cs) => {
                          const custAllocs = engineResult.allocations.filter(
                            (a) => a.customerId === cs.customerId
                          );

                          return (
                            <tr key={cs.customerId} className="hover:bg-[#F8FAFC] align-top">
                              <td className="p-3 font-bold text-[#1E293B] min-w-[180px]">
                                <div className="text-xs font-mono text-[#64748B]">
                                  {cs.customerCode} · Caja {cs.boxTypeId} ({cs.bunchesPerBox} bch)
                                </div>
                                <div className="text-sm font-bold text-[#1E293B]">
                                  {cs.customerName}
                                </div>
                                <span
                                  className={`office-badge mt-1 inline-block ${
                                    cs.fulfillmentPercent >= 100
                                      ? 'bg-[#DCFCE7] text-[#166534]'
                                      : cs.fulfillmentPercent > 0
                                      ? 'bg-[#FEF3C7] text-[#92400E]'
                                      : 'bg-[#FEE2E2] text-[#991B1B]'
                                  }`}
                                >
                                  Cubierto: {cs.fulfillmentPercent}%
                                </span>
                              </td>

                              <td className="p-3 text-right tabular-nums min-w-[140px]">
                                <div className="text-xs text-[#475569]">
                                  Pidió: <strong>{cs.requestedBunches.toFixed(1)} bch</strong>
                                </div>
                                <div className="text-xs text-[#15803D] font-bold">
                                  Listo: {cs.assignedBunches.toFixed(1)} bch
                                </div>
                                {cs.missingBunches > 0 && (
                                  <div className="text-xs text-[#B91C1C] font-bold">
                                    Falta: -{cs.missingBunches.toFixed(1)} bch
                                  </div>
                                )}
                              </td>

                              <td className="p-3 space-y-2">
                                {Object.entries(cs.byColor).map(([colorCode, detail]) => {
                                  if (!detail) return null;
                                  const cDef = FLOWER_COLORS.find((c) => c.code === colorCode);
                                  const colorProviders = custAllocs.filter(
                                    (a) => a.color === colorCode
                                  );

                                  // Agrupar por proveedor para no mostrar medidas (cm)
                                  const bySupplierMap = new Map<string, number>();
                                  for (const cp of colorProviders) {
                                    bySupplierMap.set(
                                      cp.supplierName,
                                      Number(
                                        ((bySupplierMap.get(cp.supplierName) ?? 0) + cp.assignedBunches).toFixed(1)
                                      )
                                    );
                                  }

                                  return (
                                    <div
                                      key={colorCode}
                                      style={{
                                        backgroundColor: cDef?.softBg,
                                        borderColor: cDef?.borderColor,
                                      }}
                                      className="p-2 rounded-lg border text-xs space-y-1"
                                    >
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <span
                                          style={{ color: cDef?.textColor }}
                                          className="font-extrabold"
                                        >
                                          {cDef?.label}: pidió {detail.requestedBunches} bch
                                        </span>
                                        <span className="font-bold bg-white/90 px-2 py-0.5 rounded text-[#1E293B]">
                                          Coordinado: {detail.assignedBunches}/{detail.requestedBunches}{' '}
                                          bch
                                          {detail.missingBunches > 0 && (
                                            <strong className="text-[#B91C1C] ml-1">
                                              (Faltan {detail.missingBunches} bch)
                                            </strong>
                                          )}
                                        </span>
                                      </div>

                                      {bySupplierMap.size > 0 ? (
                                        <div className="text-[11px] bg-white/90 rounded px-2 py-1 text-[#1E293B]">
                                          <strong className="text-[#15803D]">Quién trae: </strong>
                                          {Array.from(bySupplierMap.entries())
                                            .map(([supName, bch]) => `${supName} (${bch} bch)`)
                                            .join(' + ')}
                                        </div>
                                      ) : (
                                        <div className="text-[11px] bg-[#FEE2E2] text-[#991B1B] rounded px-2 py-1 font-semibold">
                                          Sin proveedor asignado aún para este color (Faltan{' '}
                                          {detail.missingBunches} bch)
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* TABLA DERECHA (5 cols): QUIÉN TRAE LA FLOR Y PARA QUÉ CLIENTE VA */}
              <div className="lg:col-span-5 office-card overflow-hidden">
                <div className="p-4 bg-[#EEF2F6] border-b border-[#CBD5E1] flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-[#1E293B]">
                      2. Quién Trae la Flor y Para Qué Cliente Va
                    </h3>
                    <p className="text-xs text-[#475569]">
                      Proveedores que pasaron flor hoy y destino exacto de sus bonches
                    </p>
                  </div>
                  <span className="office-badge bg-[#DCFCE7] text-[#166534] border border-[#86EFAC]">
                    {coordinationWhatsAppData.suppliersWithOffers.length} Proveedores con Oferta
                  </span>
                </div>

                <div className="overflow-x-auto max-h-[580px] divide-y divide-[#E2E8F0]">
                  {coordinationWhatsAppData.suppliersWithOffers.length === 0 ? (
                    <div className="p-6 text-center text-sm text-[#64748B]">
                      Ningún proveedor ha registrado oferta de flor todavía. Regístrala en &ldquo;2.
                      Oferta de Proveedores&rdquo;.
                    </div>
                  ) : (
                    coordinationWhatsAppData.suppliersWithOffers.map((supReport) => (
                      <div key={supReport.supplierId} className="p-4 hover:bg-[#F8FAFC] space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="font-bold text-sm text-[#1E293B]">
                              {supReport.supplierName}
                            </span>
                            <span
                              className={`ml-2 office-badge ${
                                supReport.supplierType === 'FIJO'
                                  ? 'bg-[#DCFCE7] text-[#166534]'
                                  : 'bg-[#F1F5F9] text-[#475569]'
                              }`}
                            >
                              {supReport.supplierType}
                            </span>
                          </div>
                          <div className="text-xs font-bold tabular-nums">
                            <span className="text-[#475569]">
                              Trae: {supReport.totalOfferedBunches} bch
                            </span>{' '}
                            ·{' '}
                            <span className="text-[#15803D]">
                              Coordinado: {supReport.totalCoordinatedBunches} bch
                            </span>
                          </div>
                        </div>

                        {/* Desglose de cada color y para qué cliente va (SIN CM) */}
                        <div className="space-y-1.5">
                          {supReport.coordinatedItems.length > 0 ? (
                            supReport.coordinatedItems.map((ci, idx) => {
                              const cDef = FLOWER_COLORS.find((c) => c.code === ci.color);
                              return (
                                <div
                                  key={`${ci.color}-${idx}`}
                                  style={{
                                    backgroundColor: cDef?.softBg,
                                    borderColor: cDef?.borderColor,
                                  }}
                                  className="px-2.5 py-1.5 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2"
                                >
                                  <span
                                    style={{ color: cDef?.textColor }}
                                    className="font-bold"
                                  >
                                    {ci.colorLabel}:{' '}
                                    <strong>{ci.coordinatedBunches} bonches</strong>
                                  </span>
                                  <span className="bg-white/90 px-2 py-0.5 rounded font-semibold text-[#1E40AF]">
                                    Va para:{' '}
                                    {ci.customersList
                                      .map((cl) => `${cl.customerName} (${cl.bunches} bch)`)
                                      .join(', ')}
                                  </span>
                                </div>
                              );
                            })
                          ) : (
                            <div className="text-xs text-[#64748B] bg-[#F1F5F9] p-2 rounded-lg">
                              Ofreció:{' '}
                              {supReport.offeredByColor
                                .map((o) => `${o.colorLabel}: ${o.offeredBunches} bch`)
                                .join(', ')}{' '}
                              (En espera de pedidos de clientes para asignar).
                            </div>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            {/* ================================================================= */}
            {/* SECCIÓN 2: MENSAJES AUTOMÁTICOS DE WHATSAPP (SEGÚN LA HORA)       */}
            {/* ================================================================= */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* PANEL IZQUIERDO (7 cols): SMS PARA PROVEEDORES QUE PASARON FLOR (LO COORDINADO + COLORES QUE FALTAN) */}
              <div className="lg:col-span-7 office-card p-5 border-2 border-[#15803D] bg-[#FAF9F6] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#CBD5E1] pb-3">
                  <div>
                    <h3 className="text-base font-bold text-[#166534]">
                      3A. SMS de WhatsApp para Proveedores que Pasaron Flor Hoy
                    </h3>
                    <p className="text-xs text-[#334155]">
                      Saluda automáticamente (<strong>{coordinationWhatsAppData.greetingByHour}</strong>
                      ), confirma los colores que coordinó y que ya debe traer, y pide extra en los
                      colores que aún faltan.
                    </p>
                  </div>
                  {(() => {
                    const offerQueueItems: WaQueueItem[] = coordinationWhatsAppData.suppliersWithOffers
                      .map((supReport) => {
                        const validPhone = normalizeWhatsappPhone(supReport.supplierPhone);
                        return validPhone
                          ? {
                              id: supReport.supplierId,
                              name: supReport.supplierName,
                              url: buildWhatsappUrl(validPhone, supReport.smsText),
                            }
                          : null;
                      })
                      .filter((item): item is WaQueueItem => item !== null);
                    const invalidCount =
                      coordinationWhatsAppData.suppliersWithOffers.length - offerQueueItems.length;

                    return (
                      <div className="flex items-center gap-2">
                        <span className="office-badge bg-[#DCFCE7] text-[#166534] border border-[#86EFAC]">
                          {coordinationWhatsAppData.suppliersWithOffers.length} SMS Generados
                          {invalidCount > 0 && ` · ${invalidCount} sin número válido`}
                        </span>
                        <button
                          type="button"
                          disabled={offerQueueItems.length === 0}
                          onClick={() => startWaQueue('3A', offerQueueItems)}
                          className="px-3 py-1.5 rounded-lg bg-[#15803D] hover:bg-[#166534] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5" />
                          Enviar a todos ({offerQueueItems.length})
                        </button>
                      </div>
                    );
                  })()}
                </div>

                {renderWaQueueBar('3A')}

                {coordinationWhatsAppData.suppliersWithOffers.length === 0 ? (
                  <p className="text-sm text-[#64748B] italic py-4">
                    Cuando registres la oferta de un proveedor en &ldquo;2. Oferta de
                    Proveedores&rdquo;, aquí aparecerá automáticamente su mensaje de WhatsApp listo
                    para enviar.
                  </p>
                ) : (
                  <div className="space-y-4 max-h-[620px] overflow-y-auto pr-1">
                    {coordinationWhatsAppData.suppliersWithOffers.map((supReport) => {
                      const validPhone = normalizeWhatsappPhone(supReport.supplierPhone);
                      const waUrl = validPhone ? buildWhatsappUrl(validPhone, supReport.smsText) : null;
                      const alreadySent = waSentIds['3A']?.includes(supReport.supplierId);

                      return (
                        <div
                          key={supReport.supplierId}
                          className="bg-white rounded-xl border border-[#CBD5E1] p-4 shadow-2xs space-y-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <span className="font-bold text-sm text-[#1E293B]">
                                {supReport.supplierName}
                              </span>
                              <span
                                className={`text-xs ml-2 font-mono ${
                                  validPhone ? 'text-[#64748B]' : 'text-[#B45309] font-bold'
                                }`}
                              >
                                WhatsApp: {supReport.supplierPhone || '—'}
                                {!validPhone && ' (número inválido)'}
                              </span>
                              {alreadySent && (
                                <span className="text-xs ml-2 text-[#15803D] font-semibold">
                                  Abierto ✓
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  void navigator.clipboard.writeText(supReport.smsText);
                                  notify(
                                    `SMS de ${supReport.supplierName} copiado al portapapeles.`,
                                    'success'
                                  );
                                }}
                                className="px-3 py-1.5 rounded-lg bg-[#EEF2F6] hover:bg-[#E2E8F0] text-[#1E293B] text-xs font-bold cursor-pointer"
                              >
                                Copiar SMS
                              </button>
                              {waUrl ? (
                                <a
                                  href={waUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  onClick={() => markWaSent('3A', supReport.supplierId)}
                                  className="px-3.5 py-1.5 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs"
                                >
                                  <Send className="w-3.5 h-3.5" />
                                  Enviar WhatsApp a {supReport.supplierName}
                                </a>
                              ) : (
                                <span className="px-3.5 py-1.5 rounded-lg bg-[#FEF3C7] text-[#92400E] text-xs font-bold">
                                  Corregir número en Catálogos
                                </span>
                              )}
                            </div>
                          </div>

                          <pre className="text-xs font-sans whitespace-pre-wrap bg-[#F0FDF4] border border-[#86EFAC] rounded-lg p-3 text-[#1E293B] leading-relaxed">
                            {supReport.smsText}
                          </pre>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* PANEL DERECHO (5 cols): SMS GENERAL SOLO CON LOS COLORES QUE FALTAN PARA TODOS LOS PROVEEDORES */}
              <div className="lg:col-span-5 office-card p-5 border-2 border-[#2563EB] bg-[#FAF9F6] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#CBD5E1] pb-3">
                  <div>
                    <h3 className="text-base font-bold text-[#1E40AF]">
                      3B. SMS General de Colores que Faltan (Para Todos los Proveedores)
                    </h3>
                    <p className="text-xs text-[#334155]">
                      Mensaje general automático solo con los colores que faltan para enviar a todos
                      tus proveedores o grupos de WhatsApp.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(
                        coordinationWhatsAppData.generalMissingSms
                      );
                      notify(
                        'SMS General de colores faltantes copiado. Ya puedes pegarlo en WhatsApp.',
                        'success'
                      );
                    }}
                    className="px-3.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold cursor-pointer"
                  >
                    Copiar SMS General
                  </button>
                </div>

                {/* Texto del SMS General */}
                <div className="space-y-2">
                  <span className="text-xs font-bold uppercase text-[#475569] block">
                    Vista Previa del SMS General (Saludo: {coordinationWhatsAppData.greetingByHour}):
                  </span>
                  <pre className="text-xs font-sans whitespace-pre-wrap bg-white border-2 border-[#93C5FD] rounded-xl p-3.5 text-[#1E293B] leading-relaxed">
                    {coordinationWhatsAppData.generalMissingSms}
                  </pre>
                </div>

                {/* Lista de todos los proveedores para mandarles el SMS general de faltantes en 1 clic */}
                <div className="space-y-2 pt-2 border-t border-[#CBD5E1]">
                  {(() => {
                    const generalQueueItems: WaQueueItem[] = suppliers
                      .map((sup) => {
                        const validPhone = normalizeWhatsappPhone(sup.phone_whatsapp);
                        return validPhone
                          ? {
                              id: sup.id,
                              name: sup.name,
                              url: buildWhatsappUrl(
                                validPhone,
                                coordinationWhatsAppData.generalMissingSms
                              ),
                            }
                          : null;
                      })
                      .filter((item): item is WaQueueItem => item !== null);
                    const invalidCount = suppliers.length - generalQueueItems.length;

                    return (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold uppercase text-[#1E293B] block">
                          Enviar este SMS de Faltantes a tus Proveedores ({suppliers.length}):
                          {invalidCount > 0 && (
                            <span className="ml-1.5 normal-case font-semibold text-[#B45309]">
                              {invalidCount} sin número válido
                            </span>
                          )}
                        </span>
                        <button
                          type="button"
                          disabled={generalQueueItems.length === 0}
                          onClick={() => startWaQueue('3B', generalQueueItems)}
                          className="px-3 py-1.5 rounded-lg bg-[#15803D] hover:bg-[#166534] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5" />
                          Enviar a todos ({generalQueueItems.length})
                        </button>
                      </div>
                    );
                  })()}
                  {renderWaQueueBar('3B')}
                  <div className="max-h-[340px] overflow-y-auto space-y-1.5 pr-1">
                    {suppliers.length === 0 ? (
                      <p className="text-xs text-[#64748B] italic">
                        No hay proveedores registrados en tu finca todavía.
                      </p>
                    ) : (
                      suppliers.map((sup) => {
                        const validPhone = normalizeWhatsappPhone(sup.phone_whatsapp);
                        const waGeneralUrl = validPhone
                          ? buildWhatsappUrl(validPhone, coordinationWhatsAppData.generalMissingSms)
                          : null;
                        const alreadySent = waSentIds['3B']?.includes(sup.id);

                        return (
                          <div
                            key={sup.id}
                            className="flex items-center justify-between gap-2 bg-white px-3 py-2 rounded-lg border border-[#E2E8F0] hover:bg-[#F8FAFC]"
                          >
                            <div className="text-xs">
                              <span className="font-bold text-[#1E293B]">{sup.name}</span>
                              <span className="text-[#64748B] ml-1.5">({sup.supplier_type})</span>
                              {!validPhone && (
                                <span className="ml-1.5 text-[#B45309] font-semibold">
                                  · Número inválido
                                </span>
                              )}
                              {alreadySent && (
                                <span className="ml-1.5 text-[#15803D] font-semibold">· Abierto ✓</span>
                              )}
                            </div>
                            {waGeneralUrl ? (
                              <a
                                href={waGeneralUrl}
                                target="_blank"
                                rel="noreferrer"
                                onClick={() => markWaSent('3B', sup.id)}
                                className="px-3 py-1 rounded-md bg-[#15803D] hover:bg-[#166534] text-white text-xs font-bold flex items-center gap-1 shrink-0"
                              >
                                <Send className="w-3 h-3" />
                                Mandar Faltantes
                              </a>
                            ) : (
                              <span className="px-3 py-1 rounded-md bg-[#FEF3C7] text-[#92400E] text-xs font-bold shrink-0">
                                Corregir número
                              </span>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* ================================================================= */}
            {/* SECCIÓN 3: TABLA GENERAL DE BALANCE POR COLOR (LOS 14 COLORES)    */}
            {/* ================================================================= */}
            <div className="office-card overflow-hidden">
              <div className="p-4 bg-[#EEF2F6] border-b border-[#CBD5E1] flex items-center justify-between">
                <h3 className="text-sm font-bold uppercase tracking-wider text-[#1E293B]">
                  4. Balance General por Color (Oferta Fijos + No Fijos vs Demanda HOY en Bonches)
                </h3>
                <span className="text-xs font-semibold text-[#475569]">
                  100% calculado en Bonches
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm border-collapse">
                  <thead className="bg-[#F8FAFC] border-b border-[#CBD5E1] text-[#334155]">
                    <tr>
                      <th className="p-3 text-left font-bold">Color Oficial</th>
                      <th className="p-3 text-right font-bold">Oferta FIJOS (bch)</th>
                      <th className="p-3 text-right font-bold">Oferta NO FIJOS (bch)</th>
                      <th className="p-3 text-right font-bold bg-[#EEF2F6]">Oferta Total (bch)</th>
                      <th className="p-3 text-right font-bold">Demanda Clientes HOY (bch)</th>
                      <th className="p-3 text-right font-bold">Coordinado Real (bch)</th>
                      <th className="p-3 text-right font-bold">Faltante / Excedente (bch)</th>
                      <th className="p-3 text-center font-bold">Estado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {engineResult.colorBalances.map((cb) => (
                      <tr key={cb.color} className="hover:bg-[#F8FAFC]">
                        <td className="p-3 font-bold">
                          <span
                            style={{
                              backgroundColor: cb.softBg,
                              color: cb.textColor,
                              borderColor: cb.borderColor,
                            }}
                            className="px-2.5 py-1 rounded-md border text-xs font-bold inline-block min-w-[100px] text-center"
                          >
                            {cb.label}
                          </span>
                        </td>
                        <td className="p-3 text-right tabular-nums font-medium">
                          {cb.supplyFijoBunches.toFixed(1)} bch
                        </td>
                        <td className="p-3 text-right tabular-nums font-medium">
                          {cb.supplyNoFijoBunches.toFixed(1)} bch
                        </td>
                        <td className="p-3 text-right tabular-nums font-bold bg-[#F8FAFC]">
                          {cb.totalSupplyBunches.toFixed(1)} bch
                        </td>
                        <td className="p-3 text-right tabular-nums font-bold text-[#1E293B]">
                          {cb.totalDemandBunches.toFixed(1)} bch
                        </td>
                        <td className="p-3 text-right tabular-nums font-semibold text-[#2563EB]">
                          {cb.assignedBunches.toFixed(1)} bch
                        </td>
                        <td
                          className={`p-3 text-right tabular-nums font-bold ${
                            cb.balanceBunches < 0
                              ? 'text-[#B91C1C]'
                              : cb.balanceBunches > 0
                              ? 'text-[#15803D]'
                              : 'text-[#475569]'
                          }`}
                        >
                          {cb.balanceBunches > 0 ? '+' : ''}
                          {cb.balanceBunches.toFixed(1)} bch
                        </td>
                        <td className="p-3 text-center">
                          <span
                            className={`office-badge ${
                              cb.status === 'FALTANTE'
                                ? 'bg-[#FEE2E2] text-[#991B1B] border border-[#FCA5A5]'
                                : cb.status === 'EXCEDENTE'
                                ? 'bg-[#DCFCE7] text-[#166534] border border-[#86EFAC]'
                                : cb.status === 'COMPLETO'
                                ? 'bg-[#DBEAFE] text-[#1E40AF] border border-[#93C5FD]'
                                : 'bg-[#F1F5F9] text-[#64748B]'
                            }`}
                          >
                            {cb.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}

        {/* ===================================================================== */}
        {/* MÓDULO 7: INFORMES EN 2 HOJAS A4 (MÁX 3) Y ARCHIVO MENSUAL SIN INTERNET */}
        {/* ===================================================================== */}
        {activeModule === 'MOD_4_DOCUMENTOS' && (
          <DocumentsA4Module
            userId={authUserId}
            operationDate={operationDate}
            isOnline={isBrowserOnline}
            pendingOfflineSync={pendingOfflineSync}
            lots={lots}
            company={company}
            customers={customers}
            verifications={verifications}
            coordination={engineResult}
            onSyncReportToCloud={async (rep) => {
              if (!isAuthenticatedFinca || !isBrowserOnline) {
                setPendingOfflineSync(true);
                return { ok: false, error: 'Guardado en BD Local Sin Internet' };
              }
              return saveCoordinationSnapshotInSupabase(
                rep.coordination,
                rep.operationDate,
                authUserId
              );
            }}
            onNotify={(msg) => notify(msg, 'success')}
          />
        )}

        {/* ===================================================================== */}
        {/* MÓDULO 5: VERIFICACIÓN FÍSICA EN MUELLE E INCIDENCIAS (POR BONCHES)    */}
        {/* ===================================================================== */}
        {activeModule === 'MOD_5_VERIFICACION' && (
          <PhysicalReceptionModule
            userId={authUserId}
            operationDate={operationDate}
            lots={lots}
            suppliers={suppliers}
            verifications={verifications}
            activeSpecialPeriod={activeSpecialPeriod}
            isLocked={false}
            onSaveVerification={(newVer) => {
              const nextVers = [newVer, ...verifications];
              setVerifications(nextVers);
              if (isAuthenticatedFinca) {
                void upsertVerificationInSupabase(newVer, authUserId);
              }
              appendAudit('RECEPCIÓN', 'VERIFICACION_FISICA_MUELLE', {
                lotId: newVer.lot_id,
                affectedBunches: newVer.affected_bunches_total,
                debtCreditUsd: newVer.debt_credit_amount,
              });
            }}
            onSaveNewLotFromDock={(newLot, sup) => {
              const nextLots = [newLot, ...lots];
              setLots(nextLots);
              if (isAuthenticatedFinca) {
                void upsertSupplierInSupabase(sup, authUserId);
                void upsertFlowerLotInSupabase(newLot, authUserId);
                const nextCoord = runCoordinationEngine({
                  customers,
                  suppliers,
                  lots: nextLots,
                  verifications,
                  activeSpecialPeriod,
                  operationDate,
                });
                void saveCoordinationSnapshotInSupabase(nextCoord, operationDate, authUserId);
              }
              appendAudit('RECEPCIÓN', 'RECEPCION_DIRECTA_MUELLE', {
                supplier: sup.name,
                totalBunches: newLot.total_bunches,
              });
            }}
            onAddSupplierFromDock={(createdSup) => {
              setSuppliers((prev) => [...prev, createdSup]);
              if (isAuthenticatedFinca) {
                void upsertSupplierInSupabase(createdSup, authUserId);
              }
              appendAudit('PROVEEDORES', 'CREAR_PROVEEDOR_DESDE_MUELLE', {
                supplier: createdSup.name,
                code: createdSup.code,
              });
            }}
            onNotify={(msg) => notify(msg, 'success')}
          />
        )}

        {/* ===================================================================== */}
        {/* MÓDULO 6: CATÁLOGOS MAESTROS PROPIOS DE LA FINCA (PROVEEDORES/CLIENTES)*/}
        {/* ===================================================================== */}
        {activeModule === 'MOD_6_CATALOGOS' && (
          <SuppliersModule
            userId={authUserId}
            suppliers={suppliers}
            customers={customers}
            isLocked={false}
            onUpdateSupplier={(updated) => {
              setSuppliers((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
              if (isAuthenticatedFinca) {
                void upsertSupplierInSupabase(updated, authUserId);
              }
              appendAudit('PROVEEDORES', 'ACTUALIZAR_PROVEEDOR_TARIFA_BONCHE', {
                supplier: updated.name,
                prices: updated.price_per_measure_json,
              });
            }}
            onAddSupplier={(created) => {
              setSuppliers((prev) => [...prev, created]);
              if (isAuthenticatedFinca) {
                void upsertSupplierInSupabase(created, authUserId);
              }
              appendAudit('PROVEEDORES', 'CREAR_PROVEEDOR', {
                supplier: created.name,
              });
            }}
            onDeleteSupplier={(supplierId) => {
              setSuppliers((prev) => prev.filter((s) => s.id !== supplierId));
              if (isAuthenticatedFinca) {
                void deleteSupplierFromSupabase(supplierId, authUserId);
              }
              notify('Proveedor eliminado del catálogo de tu finca.', 'info');
            }}
            onUpdateCustomer={(updated) => {
              setCustomers((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
              if (isAuthenticatedFinca) {
                void upsertCustomerInSupabase(updated, authUserId);
              }
            }}
            onAddCustomer={(created) => {
              setCustomers((prev) => [...prev, created]);
              if (isAuthenticatedFinca) {
                void upsertCustomerInSupabase(created, authUserId);
              }
              appendAudit('CLIENTES', 'CREAR_CLIENTE', {
                customer: created.name,
              });
            }}
            onDeleteCustomer={(customerId) => {
              setCustomers((prev) => prev.filter((c) => c.id !== customerId));
              if (isAuthenticatedFinca) {
                void deleteCustomerFromSupabase(customerId, authUserId);
              }
              notify('Cliente eliminado del catálogo de tu finca.', 'info');
            }}
            onClearAllCatalogs={() => void handleClearTestCatalogs()}
            onLoadDemoCatalogs={() => void handleLoadDemoTemplateForFinca()}
            onNotify={(msg) => notify(msg, 'success')}
          />
        )}

        {/* ===================================================================== */}
        {/* MÓDULO 7: PRECIOS POR TEMPORADA Y TARIFAS POR BONCHE                   */}
        {/* ===================================================================== */}
        {activeModule === 'MOD_7_TEMPORADAS' && (
          <PricePeriodsModule
            periods={specialPeriods}
            onTogglePeriod={(id) => {
              setSpecialPeriods((prev) =>
                prev.map((p) => (p.id === id ? { ...p, is_active: !p.is_active } : p))
              );
              appendAudit('PRECIOS', 'CAMBIAR_ESTADO_TEMPORADA', { periodId: id });
              notify('Estado de temporada actualizado y liquidaciones por bonche recalculadas.', 'info');
            }}
            onUpdatePeriodMeasurePrice={(id, measure, price) => {
              setSpecialPeriods((prev) =>
                prev.map((p) =>
                  p.id === id
                    ? {
                        ...p,
                        price_per_measure_json: {
                          ...p.price_per_measure_json,
                          [measure]: price,
                        },
                      }
                    : p
                )
              );
            }}
          />
        )}

        {/* ===================================================================== */}
        {/* MÓDULO 8: HISTÓRICO S4, AUDITORÍA Y COPIAS DE SEGURIDAD                */}
        {/* ===================================================================== */}
        {activeModule === 'MOD_8_HISTORICO' && (
          <BackupsAndAuditModule
            auditLogs={auditLogs}
            onExportBackupJson={() => {
              const payload = {
                exportedAt: new Date().toISOString(),
                unit: 'BONCHES',
                userId: authUserId,
                company,
                customers,
                suppliers,
                lots,
                verifications,
                specialPeriods,
                boxPresets,
              };
              const blob = new Blob([JSON.stringify(payload, null, 2)], {
                type: 'application/json',
              });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `florcoord_backup_${operationDate}_bonches.json`;
              a.click();
              URL.revokeObjectURL(url);
              notify('Copia de seguridad (.JSON) generada y descargada.', 'success');
            }}
            onImportBackupJson={(file) => {
              const reader = new FileReader();
              reader.onload = (ev) => {
                try {
                  const data = JSON.parse(String(ev.target?.result ?? '{}'));
                  if (data.company) setCompany(data.company);
                  if (Array.isArray(data.customers)) setCustomers(data.customers);
                  if (Array.isArray(data.suppliers)) setSuppliers(data.suppliers);
                  if (Array.isArray(data.lots)) setLots(data.lots);
                  if (Array.isArray(data.verifications)) setVerifications(data.verifications);
                  if (Array.isArray(data.specialPeriods)) setSpecialPeriods(data.specialPeriods);
                  notify('Respaldo restaurado exitosamente en modo 100% Bonches.', 'success');
                } catch {
                  notify('El archivo seleccionado no tiene un formato JSON válido.', 'warning');
                }
              };
              reader.readAsText(file);
            }}
            onUploadCompressedBackup={async () => {
              const payload = {
                exportedAt: new Date().toISOString(),
                unit: 'BONCHES',
                userId: authUserId,
                company,
                customers,
                suppliers,
                lots,
                verifications,
                specialPeriods,
                boxPresets,
              };
              try {
                const { originalBytes, compressedBytes } = await uploadCompanyBackup(
                  payload,
                  company.companyName || 'Sin nombre',
                  `Manual (${operationDate})`
                );
                const pct = originalBytes > 0
                  ? Math.round((1 - compressedBytes / originalBytes) * 100)
                  : 0;
                notify(
                  `Respaldo comprimido guardado en la nube: ${formatBytes(originalBytes)} → ${formatBytes(compressedBytes)} (-${pct}%).`,
                  'success'
                );
              } catch (err) {
                notify(
                  err instanceof Error ? err.message : 'No se pudo subir el respaldo.',
                  'warning'
                );
              }
            }}
            onResetDailyMovements={() => {
              setLots([]);
              setVerifications([]);
              appendAudit('SISTEMA', 'LIMPIAR_MOVIMIENTOS_DEL_DIA', { date: operationDate });
              notify('Ofertas y verificaciones del día reiniciadas. Tus catálogos siguen intactos.', 'info');
            }}
            onNotify={(msg) => notify(msg, 'success')}
          />
        )}

        {/* ===================================================================== */}
        {/* MÓDULO 9: PANEL ADMINISTRADOR, EMPRESA Y NUBE SUPABASE ZERO-TRUST      */}
        {/* ===================================================================== */}
        {activeModule === 'MOD_ADMIN' && (
          <AdminPanelModule
            company={company}
            onUpdateCompany={setCompany}
            realtimeStatus={lastSyncTime}
            onSyncToSupabaseCloud={async () => {
              if (getStoredCode()) {
                setIsSavingDb(true);
                try {
                  await saveLicenseWorkspaceToCloud({
                    company,
                    customers,
                    suppliers,
                    lots,
                    verifications,
                    specialPeriods,
                    boxPresets,
                  });
                  setLastSyncTime(`Sincronizado en la nube (${new Date().toLocaleTimeString('es-EC')})`);
                  notify('✅ Datos sincronizados correctamente en la nube con tu licencia activa.', 'success');
                } catch (err) {
                  notify(
                    err instanceof Error ? err.message : 'No se pudo sincronizar con la nube.',
                    'warning'
                  );
                } finally {
                  setIsSavingDb(false);
                }
                return;
              }
              if (!isAuthenticatedFinca) {
                setShowAuthModal(true);
                notify(
                  'Activa tu código de licencia para sincronizar en la nube.',
                  'info'
                );
                return;
              }
              const res = await syncFullFincaWorkspaceToSupabase({
                userId: authUserId,
                company,
                boxPresets,
                suppliers,
                customers,
                lots,
                verifications,
                coordination: engineResult,
                operationDate,
              });
              if (res.ok) {
                setLastSyncTime(`Sincronización completa (${new Date().toLocaleTimeString()})`);
                notify(
                  `Sincronización con Supabase Cloud completada (${suppliers.length} proveedores, ${customers.length} clientes, ${lots.length} ofertas).`,
                  'success'
                );
              } else {
                notify(
                  `Sincronización parcial: ${res.errors[0] ?? 'Verifica el esquema SQL en Supabase'}`,
                  'warning'
                );
              }
            }}
            onSaveCompanyToDb={async () => {
              if (isAuthenticatedFinca) {
                await syncFullFincaWorkspaceToSupabase({
                  userId: authUserId,
                  company,
                  boxPresets,
                  suppliers,
                  customers,
                  lots,
                  verifications,
                  coordination: engineResult,
                  operationDate,
                });
              }
              notify('Configuración de tu finca guardada correctamente.', 'success');
            }}
            onApplyTelegramMessage={applyTelegramMessage}
            onSendCoordinationToSuppliers={async (links: TelegramLinkRow[]) => {
              const missingByColor = engineResult.colorBalances.filter((c) => c.balanceBunches < 0);
              const bySupplier = new Map<string, { name: string; lines: string[]; offeredColors: Set<string> }>();
              for (const alloc of engineResult.allocations) {
                const key = alloc.supplierName.toUpperCase();
                const entry = bySupplier.get(key) ?? {
                  name: alloc.supplierName,
                  lines: [],
                  offeredColors: new Set<string>(),
                };
                entry.lines.push(`• ${alloc.color} ${alloc.measure}cm: ${alloc.assignedBunches} bonches`);
                entry.offeredColors.add(alloc.color);
                bySupplier.set(key, entry);
              }
              let sent = 0;
              for (const link of links.filter((l) => l.contact_role === 'PROVEEDOR')) {
                const label = (link.contact_name || link.chat_title || '').toUpperCase();
                const matched = Array.from(bySupplier.values()).find(
                  (s) => s.name.toUpperCase().includes(label) || label.includes(s.name.toUpperCase())
                );
                if (!matched) continue;
                const relevantMissing = missingByColor.filter((m) => matched.offeredColors.has(m.color));
                const askList = relevantMissing.length > 0 ? relevantMissing : missingByColor;
                const parts = [
                  `🌷 COORDINACIÓN ${company.companyName || 'FLORELI'} (${operationDate}) — ${matched.name}`,
                  'Por favor traer esta flor ANTES DEL MEDIODÍA:',
                  ...matched.lines,
                ];
                if (askList.length > 0) {
                  parts.push(
                    '',
                    '❓ ¿Tendrás disponibilidad adicional de estos colores que nos faltan?',
                    ...askList.map((m) => `• ${m.label}: faltan ${Math.abs(m.balanceBunches)} bch`),
                    'Respóndeme SÍ (con la cantidad) o NO por este chat.'
                  );
                }
                await sendTelegramMessage(parts.join('\n'), link.chat_id);
                sent += 1;
              }
              return sent;
            }}
            onNotify={(msg) => notify(msg, 'success')}
          />
        )}
      </main>
    </div>
  );
}
