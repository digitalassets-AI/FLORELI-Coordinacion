import type {
  BoxTypePreset,
  CustomerRecord,
  FlowerLotRecord,
  PhysicalVerificationRecord,
  SpecialPricePeriodRecord,
  SupplierRecord,
} from '../types/florcoord';
import type { CoordinationEngineResult } from './coordinationEngine';

export interface OfflineCompanyConfig {
  companyName: string;
  ownerName: string;
  ruc: string;
  phone: string;
  location: string;
}

export interface WaybillSnapshot {
  driverName: string;
  truckPlate: string;
  driverIdRuc: string;
  destinationAgency: string;
  chamberTemp: string;
  sealNumber: string;
}

export interface SavedDailyCoordinationReport {
  reportKey: string; // `${userId}__${operationDate}`
  userId: string;
  operationDate: string; // YYYY-MM-DD
  yearMonth: string; // YYYY-MM
  monthLabel: string; // ej. "Octubre 2026"
  company: OfflineCompanyConfig;
  coordination: CoordinationEngineResult;
  customers: CustomerRecord[];
  verifications: PhysicalVerificationRecord[];
  lotsCount: number;
  totalSupplyBunches: number;
  totalDemandBunches: number;
  totalAssignedBunches: number;
  totalNetPayableUsd: number;
  waybill?: WaybillSnapshot;
  signerName?: string;
  syncedToCloud: boolean;
  savedAt: string;
}

export interface OfflineWorkspaceRecord {
  userId: string;
  company: OfflineCompanyConfig;
  customers: CustomerRecord[];
  suppliers: SupplierRecord[];
  lots: FlowerLotRecord[];
  verifications: PhysicalVerificationRecord[];
  specialPeriods: SpecialPricePeriodRecord[];
  boxPresets: BoxTypePreset[];
  pendingSync: boolean;
  updatedAt: string;
}

const DB_NAME = 'florcoord_offline_db_v1';
const DB_VERSION = 1;
const STORE_WORKSPACES = 'workspaces';
const STORE_MONTHLY_REPORTS = 'monthly_reports';

const MONTH_NAMES_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

export function formatYearMonthLabel(yearMonth: string): string {
  const [y, m] = yearMonth.split('-');
  const monthIdx = Math.max(0, Math.min(11, Number(m || 1) - 1));
  return `${MONTH_NAMES_ES[monthIdx]} ${y || new Date().getFullYear()}`;
}

function getLocalStorageReportsKey(userId: string): string {
  return `florcoord_monthly_reports_v1_${userId}`;
}

function getLocalStorageWorkspaceKey(userId: string): string {
  return `florcoord_offline_workspace_v1_${userId}`;
}

function openOfflineIndexedDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_WORKSPACES)) {
          db.createObjectStore(STORE_WORKSPACES, { keyPath: 'userId' });
        }
        if (!db.objectStoreNames.contains(STORE_MONTHLY_REPORTS)) {
          const store = db.createObjectStore(STORE_MONTHLY_REPORTS, { keyPath: 'reportKey' });
          store.createIndex('by_user', 'userId', { unique: false });
          store.createIndex('by_year_month', 'yearMonth', { unique: false });
        }
      };

      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Guarda el estado completo de la finca en la BD sin internet (IndexedDB + respaldo localStorage)
 */
export async function saveOfflineWorkspaceState(record: OfflineWorkspaceRecord): Promise<void> {
  if (typeof window === 'undefined') return;

  try {
    localStorage.setItem(getLocalStorageWorkspaceKey(record.userId), JSON.stringify(record));
  } catch {
    // Ignorar si localStorage alcanza límite
  }

  const db = await openOfflineIndexedDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_WORKSPACES, 'readwrite');
      tx.objectStore(STORE_WORKSPACES).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Carga el estado de la finca desde la BD sin internet (IndexedDB o localStorage)
 */
export async function loadOfflineWorkspaceState(
  userId: string
): Promise<OfflineWorkspaceRecord | null> {
  if (typeof window === 'undefined') return null;

  const db = await openOfflineIndexedDb();
  if (db) {
    const fromIdb = await new Promise<OfflineWorkspaceRecord | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_WORKSPACES, 'readonly');
        const req = tx.objectStore(STORE_WORKSPACES).get(userId);
        req.onsuccess = () => resolve((req.result as OfflineWorkspaceRecord) ?? null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    if (fromIdb) return fromIdb;
  }

  try {
    const raw = localStorage.getItem(getLocalStorageWorkspaceKey(userId));
    if (raw) return JSON.parse(raw) as OfflineWorkspaceRecord;
  } catch {
    // Ignorar error
  }
  return null;
}

/**
 * Guarda o actualiza el informe completo del día en el archivo mensual sin internet (IndexedDB + localStorage)
 */
export async function saveDailyReportOffline(
  report: SavedDailyCoordinationReport
): Promise<SavedDailyCoordinationReport> {
  if (typeof window === 'undefined') return report;

  // 1. Guardar en espejo localStorage para disponibilidad inmediata
  try {
    const key = getLocalStorageReportsKey(report.userId);
    const existingRaw = localStorage.getItem(key);
    const existingList: SavedDailyCoordinationReport[] = existingRaw ? JSON.parse(existingRaw) : [];
    const filtered = existingList.filter((r) => r.reportKey !== report.reportKey);
    const nextList = [report, ...filtered].sort((a, b) =>
      b.operationDate.localeCompare(a.operationDate)
    );
    localStorage.setItem(key, JSON.stringify(nextList));
  } catch {
    // Ignorar si excede cuota
  }

  // 2. Guardar en IndexedDB
  const db = await openOfflineIndexedDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_MONTHLY_REPORTS, 'readwrite');
        tx.objectStore(STORE_MONTHLY_REPORTS).put(report);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  return report;
}

/**
 * Obtiene todos los informes guardados de un usuario (opcionalmente filtrados por mes YYYY-MM)
 */
export async function getMonthlyReportsForUser(
  userId: string,
  yearMonth?: string
): Promise<SavedDailyCoordinationReport[]> {
  if (typeof window === 'undefined') return [];

  const mergedMap = new Map<string, SavedDailyCoordinationReport>();

  // 1. Leer de localStorage
  try {
    const raw = localStorage.getItem(getLocalStorageReportsKey(userId));
    if (raw) {
      const parsed = JSON.parse(raw) as SavedDailyCoordinationReport[];
      for (const item of parsed) {
        if (item.userId === userId) {
          mergedMap.set(item.reportKey, item);
        }
      }
    }
  } catch {
    // Ignorar
  }

  // 2. Leer de IndexedDB
  const db = await openOfflineIndexedDb();
  if (db) {
    const idbList = await new Promise<SavedDailyCoordinationReport[]>((resolve) => {
      try {
        const tx = db.transaction(STORE_MONTHLY_REPORTS, 'readonly');
        const store = tx.objectStore(STORE_MONTHLY_REPORTS);
        const idx = store.index('by_user');
        const req = idx.getAll(userId);
        req.onsuccess = () => resolve((req.result as SavedDailyCoordinationReport[]) ?? []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
    for (const item of idbList) {
      mergedMap.set(item.reportKey, item);
    }
  }

  const allReports = Array.from(mergedMap.values()).sort((a, b) =>
    b.operationDate.localeCompare(a.operationDate)
  );

  if (yearMonth) {
    return allReports.filter((r) => r.yearMonth === yearMonth);
  }
  return allReports;
}

/**
 * Elimina un informe diario del archivo mensual local
 */
export async function deleteDailyReportOffline(
  userId: string,
  operationDate: string
): Promise<void> {
  if (typeof window === 'undefined') return;
  const reportKey = `${userId}__${operationDate}`;

  try {
    const key = getLocalStorageReportsKey(userId);
    const raw = localStorage.getItem(key);
    if (raw) {
      const list = (JSON.parse(raw) as SavedDailyCoordinationReport[]).filter(
        (r) => r.reportKey !== reportKey
      );
      localStorage.setItem(key, JSON.stringify(list));
    }
  } catch {
    // Ignorar
  }

  const db = await openOfflineIndexedDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_MONTHLY_REPORTS, 'readwrite');
        tx.objectStore(STORE_MONTHLY_REPORTS).delete(reportKey);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
}

/**
 * Marca un informe diario como sincronizado con Supabase Cloud
 */
export async function markDailyReportSynced(
  userId: string,
  operationDate: string
): Promise<void> {
  const reports = await getMonthlyReportsForUser(userId);
  const target = reports.find((r) => r.operationDate === operationDate);
  if (!target) return;
  await saveDailyReportOffline({
    ...target,
    syncedToCloud: true,
  });
}

/**
 * Obtiene los informes diarios que se guardaron sin internet y están pendientes de subir a Supabase
 */
export async function getPendingUnsyncedReports(
  userId: string
): Promise<SavedDailyCoordinationReport[]> {
  const reports = await getMonthlyReportsForUser(userId);
  return reports.filter((r) => !r.syncedToCloud);
}
