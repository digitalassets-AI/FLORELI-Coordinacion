'use client';

import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  FLOWER_COLORS,
  type CustomerRecord,
  type PhysicalVerificationRecord,
  type FlowerLotRecord,
} from '../types/florcoord';
import {
  type CoordinationEngineResult,
  type SupplierMeasureSettlement,
  getIsoWeekInfo,
} from '../lib/coordinationEngine';
import {
  saveDailyReportOffline,
  getMonthlyReportsForUser,
  deleteDailyReportOffline,
  formatYearMonthLabel,
  type SavedDailyCoordinationReport,
} from '../lib/offlineDb';
import {
  Printer,
  Copy,
  Check,
  Eraser,
  Save,
  Calendar,
  FolderArchive,
  Wifi,
  WifiOff,
  FileText,
  Trash2,
  Eye,
  RotateCcw,
  CheckCircle2,
  Clock,
} from 'lucide-react';

export interface CompanyConfig {
  companyName: string;
  ownerName: string;
  ruc: string;
  phone: string;
  location: string;
}

interface DocumentsA4ModuleProps {
  userId?: string;
  operationDate?: string;
  isOnline?: boolean;
  pendingOfflineSync?: boolean;
  lots?: FlowerLotRecord[];
  company: CompanyConfig;
  customers: CustomerRecord[];
  verifications: PhysicalVerificationRecord[];
  coordination: CoordinationEngineResult;
  onSyncReportToCloud?: (
    report: SavedDailyCoordinationReport
  ) => Promise<{ ok: boolean; error?: string }>;
  onNotify: (msg: string) => void;
}

export function DocumentsA4Module({
  userId = 'demo-user',
  operationDate,
  isOnline = true,
  pendingOfflineSync = false,
  lots = [],
  company,
  customers,
  verifications,
  coordination,
  onSyncReportToCloud,
  onNotify,
}: DocumentsA4ModuleProps) {
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const activeDate = operationDate || todayIso;
  const currentYearMonth = activeDate.slice(0, 7); // YYYY-MM

  // Vista activa: 'REPORT_2_SHEETS' (las 2 hojas A4 del día) o 'MONTHLY_ARCHIVE' (archivo por meses)
  const [viewMode, setViewMode] = useState<'REPORT_2_SHEETS' | 'MONTHLY_ARCHIVE'>(
    'REPORT_2_SHEETS'
  );
  // Opción para incluir una 3ra hoja A4 con el resumen acumulado del mes al imprimir (máx 3 hojas)
  const [includeSheet3Monthly, setIncludeSheet3Monthly] = useState<boolean>(false);

  // Archivo mensual guardado en BD sin internet (IndexedDB + localStorage)
  const [selectedYearMonth, setSelectedYearMonth] = useState<string>(currentYearMonth);
  const [monthlyReports, setMonthlyReports] = useState<SavedDailyCoordinationReport[]>([]);
  const [allAvailableMonths, setAllAvailableMonths] = useState<string[]>([currentYearMonth]);
  const [viewingHistoricalReport, setViewingHistoricalReport] =
    useState<SavedDailyCoordinationReport | null>(null);
  const [isSavingReport, setIsSavingReport] = useState<boolean>(false);

  const [copiedSupplierId, setCopiedSupplierId] = useState<string | null>(null);

  // Datos de Guía de Remisión / Transporte integrados en la Hoja 2
  const [waybill, setWaybill] = useState({
    driverName: 'Carlos Alberto Tipán',
    truckPlate: 'PBA-4829 (TermoKing)',
    driverIdRuc: '1714928374001',
    destinationAgency: 'Carguera Aeropuerto Mariscal Sucre - Tababela',
    chamberTemp: '2.4 °C',
    sealNumber: 'PRECINTO-EC-99412',
  });

  // Canvas para Firma Digital en la Hoja 2
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [signerName, setSignerName] = useState(
    company.ownerName || 'Ing. Coordinación General'
  );
  const [signedTimestamp, setSignedTimestamp] = useState<string | null>(null);

  // Sincronizar mes seleccionado cuando cambia la fecha activa
  useEffect(() => {
    setSelectedYearMonth(activeDate.slice(0, 7));
  }, [activeDate]);

  // Cargar todos los informes guardados del usuario desde la BD local sin internet
  const refreshMonthlyArchive = useCallback(async () => {
    const allUserReports = await getMonthlyReportsForUser(userId);
    const monthsSet = new Set<string>([currentYearMonth, selectedYearMonth]);
    for (const r of allUserReports) {
      if (r.yearMonth) monthsSet.add(r.yearMonth);
    }
    const sortedMonths = Array.from(monthsSet).sort((a, b) => b.localeCompare(a));
    setAllAvailableMonths(sortedMonths);

    const filtered = allUserReports.filter((r) => r.yearMonth === selectedYearMonth);
    setMonthlyReports(filtered);
  }, [userId, currentYearMonth, selectedYearMonth]);

  useEffect(() => {
    void refreshMonthlyArchive();
  }, [refreshMonthlyArchive]);

  // Construir el objeto de informe diario actual
  const buildCurrentDailyReportSnapshot = useCallback(
    (synced: boolean): SavedDailyCoordinationReport => {
      const ym = activeDate.slice(0, 7);
      const totalNetUsd = coordination.supplierSettlements.reduce(
        (acc, s) => acc + s.netPayableUsd,
        0
      );
      return {
        reportKey: `${userId}__${activeDate}`,
        userId,
        operationDate: activeDate,
        yearMonth: ym,
        monthLabel: formatYearMonthLabel(ym),
        company: { ...company },
        coordination,
        customers: customers.filter(
          (c) => c.is_today_order === true && c.order_status !== 'DESPACHADO'
        ),
        verifications,
        lotsCount: lots.length,
        totalSupplyBunches: coordination.totalSupplyBunches,
        totalDemandBunches: coordination.totalDemandBunches,
        totalAssignedBunches: coordination.totalAssignedBunches,
        totalNetPayableUsd: Number(totalNetUsd.toFixed(2)),
        waybill: { ...waybill },
        signerName,
        syncedToCloud: synced,
        savedAt: new Date().toISOString(),
      };
    },
    [
      activeDate,
      userId,
      company,
      coordination,
      customers,
      verifications,
      lots.length,
      waybill,
      signerName,
    ]
  );

  // Auto-guardar silenciosamente el informe del día actual en la BD local cada vez que cambian los datos del día
  useEffect(() => {
    const hasActivity =
      coordination.totalSupplyBunches > 0 ||
      coordination.totalDemandBunches > 0 ||
      verifications.length > 0;
    if (!hasActivity) return;

    const timer = setTimeout(() => {
      const snapshot = buildCurrentDailyReportSnapshot(isOnline && !pendingOfflineSync);
      void saveDailyReportOffline(snapshot).then(() => {
        void refreshMonthlyArchive();
      });
    }, 600);

    return () => clearTimeout(timer);
  }, [
    coordination,
    verifications,
    isOnline,
    pendingOfflineSync,
    buildCurrentDailyReportSnapshot,
    refreshMonthlyArchive,
  ]);

  // Guardar manualmente el informe del día en el archivo mensual (BD sin internet + Nube si hay conexión)
  const handleSaveDailyReportNow = async () => {
    setIsSavingReport(true);
    try {
      let synced = false;
      const draft = buildCurrentDailyReportSnapshot(false);

      if (isOnline && onSyncReportToCloud) {
        const res = await onSyncReportToCloud(draft);
        synced = res.ok;
      }

      const finalSnapshot = buildCurrentDailyReportSnapshot(synced);
      await saveDailyReportOffline(finalSnapshot);
      await refreshMonthlyArchive();

      if (synced) {
        onNotify(
          `Informe del día ${activeDate} guardado en el mes ${formatYearMonthLabel(
            activeDate.slice(0, 7)
          )} (BD Local + Nube sincronizada).`
        );
      } else {
        onNotify(
          `Informe del día ${activeDate} guardado en BD Local Sin Internet (${formatYearMonthLabel(
            activeDate.slice(0, 7)
          )}). Se sincronizará automáticamente al volver internet.`
        );
      }
    } finally {
      setIsSavingReport(false);
    }
  };

  // Datos que se están visualizando (el día actual en vivo o un día histórico del archivo mensual)
  const activeReportData = useMemo(() => {
    if (viewingHistoricalReport) {
      return {
        isHistorical: true,
        date: viewingHistoricalReport.operationDate,
        yearMonth: viewingHistoricalReport.yearMonth,
        company: viewingHistoricalReport.company,
        coordination: viewingHistoricalReport.coordination,
        todayCustomers: viewingHistoricalReport.customers,
        verifications: viewingHistoricalReport.verifications,
        waybill: viewingHistoricalReport.waybill ?? waybill,
        savedAt: viewingHistoricalReport.savedAt,
        syncedToCloud: viewingHistoricalReport.syncedToCloud,
      };
    }

    return {
      isHistorical: false,
      date: activeDate,
      yearMonth: currentYearMonth,
      company,
      coordination,
      todayCustomers: customers.filter(
        (c) => c.is_today_order === true && c.order_status !== 'DESPACHADO'
      ),
      verifications,
      waybill,
      savedAt: new Date().toISOString(),
      syncedToCloud: isOnline && !pendingOfflineSync,
    };
  }, [
    viewingHistoricalReport,
    activeDate,
    currentYearMonth,
    company,
    coordination,
    customers,
    verifications,
    waybill,
    isOnline,
    pendingOfflineSync,
  ]);

  const { isoYear, isoWeek } = useMemo(
    () => getIsoWeekInfo(new Date(`${activeReportData.date}T12:00:00`)),
    [activeReportData.date]
  );

  // Totales de liquidación financiera (Hoja 2)
  const settlementTotals = useMemo(() => {
    const list = activeReportData.coordination.supplierSettlements;
    return list.reduce(
      (acc, s) => ({
        bunches60: acc.bunches60 + s.bunches60,
        subtotal60: acc.subtotal60 + s.subtotal60,
        bunches65: acc.bunches65 + s.bunches65,
        subtotal65: acc.subtotal65 + s.subtotal65,
        bunches70: acc.bunches70 + s.bunches70,
        subtotal70: acc.subtotal70 + s.subtotal70,
        totalOffered: acc.totalOffered + s.totalOfferedBunches,
        totalPhysical: acc.totalPhysical + s.totalPhysicalBunches,
        grossUsd: acc.grossUsd + s.grossAmountUsd,
        adjUsd: acc.adjUsd + s.debtCreditAmountUsd,
        netUsd: acc.netUsd + s.netPayableUsd,
      }),
      {
        bunches60: 0,
        subtotal60: 0,
        bunches65: 0,
        subtotal65: 0,
        bunches70: 0,
        subtotal70: 0,
        totalOffered: 0,
        totalPhysical: 0,
        grossUsd: 0,
        adjUsd: 0,
        netUsd: 0,
      }
    );
  }, [activeReportData.coordination.supplierSettlements]);

  // Totales acumulados del mes seleccionado (Hoja 3 / Archivo Mensual)
  const monthlyAccumulatedTotals = useMemo(() => {
    return monthlyReports.reduce(
      (acc, r) => ({
        daysCount: acc.daysCount + 1,
        supplyBunches: acc.supplyBunches + r.totalSupplyBunches,
        demandBunches: acc.demandBunches + r.totalDemandBunches,
        assignedBunches: acc.assignedBunches + r.totalAssignedBunches,
        netPayableUsd: acc.netPayableUsd + r.totalNetPayableUsd,
      }),
      {
        daysCount: 0,
        supplyBunches: 0,
        demandBunches: 0,
        assignedBunches: 0,
        netPayableUsd: 0,
      }
    );
  }, [monthlyReports]);

  // Inicializar lienzo de firma digital
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
  }, [viewMode]);

  const startDrawing = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.beginPath();
    ctx.moveTo(e.clientX - rect.left, e.clientY - rect.top);
    setIsDrawing(true);
  };

  const draw = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.lineTo(e.clientX - rect.left, e.clientY - rect.top);
    ctx.stroke();
    setSignedTimestamp(new Date().toLocaleString('es-EC'));
  };

  const stopDrawing = () => {
    setIsDrawing(false);
  };

  const clearSignature = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setSignedTimestamp(null);
  };

  const handlePrintA4 = () => {
    window.print();
  };

  const copySupplierSettlementWhatsapp = (s: SupplierMeasureSettlement) => {
    const lines = [
      `*LIQUIDACIÓN DE RECEPCIÓN POR BONCHES - ${activeReportData.company.companyName}*`,
      `Fecha Operativa: ${activeReportData.date}`,
      `Proveedor: *${s.supplierName}* (${s.supplierCode})`,
      `-----------------------------------------`,
      `• *60 cm:* ${s.bunches60} bonches x $${s.price60.toFixed(2)} = *$${s.subtotal60.toFixed(2)}*`,
      `• *65 cm:* ${s.bunches65} bonches x $${s.price65.toFixed(2)} = *$${s.subtotal65.toFixed(2)}*`,
      `• *70 cm:* ${s.bunches70} bonches x $${s.price70.toFixed(2)} = *$${s.subtotal70.toFixed(2)}*`,
      `-----------------------------------------`,
      `Total Oferta Registrada: *${s.totalOfferedBunches} bonches*`,
      `Total Verificado Muelle: *${s.totalPhysicalBunches} bonches*`,
      `Subtotal Bruto: *$${s.grossAmountUsd.toFixed(2)} USD*`,
      `Ajuste / Descuento Muelle: *$${s.debtCreditAmountUsd.toFixed(2)} USD*`,
      `*NETO A PAGAR: $${s.netPayableUsd.toFixed(2)} USD*`,
    ];

    void navigator.clipboard.writeText(lines.join('\n'));
    setCopiedSupplierId(s.supplierId);
    onNotify(`Comprobante WhatsApp copiado para ${s.supplierName}`);
    setTimeout(() => setCopiedSupplierId(null), 2500);
  };

  const totalPagesToPrint = includeSheet3Monthly ? 3 : 2;

  return (
    <div className="space-y-3">
      {/* =====================================================================
          BARRA SUPERIOR COMPACTA DE CONTROL E IMPRESIÓN (OCULTA EN IMPRESIÓN)
         ===================================================================== */}
      <div className="no-print bg-[#FAF9F6] border-2 border-[#CBD5E1] rounded-xl p-3 shadow-xs space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Selector de Vista: Informe 2 Hojas A4 vs Archivo por Meses */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setViewMode('REPORT_2_SHEETS')}
              className={`px-3.5 py-2 rounded-lg font-extrabold text-xs flex items-center gap-1.5 border transition cursor-pointer ${
                viewMode === 'REPORT_2_SHEETS'
                  ? 'bg-[#0F766E] text-white border-[#0F766E] shadow-xs'
                  : 'bg-white text-[#1E293B] border-[#CBD5E1] hover:bg-[#F1F5F9]'
              }`}
            >
              <FileText className="w-4 h-4" />
              <span>Informe Integral del Día (2 Hojas A4)</span>
            </button>

            <button
              type="button"
              onClick={() => setViewMode('MONTHLY_ARCHIVE')}
              className={`px-3.5 py-2 rounded-lg font-extrabold text-xs flex items-center gap-1.5 border transition cursor-pointer ${
                viewMode === 'MONTHLY_ARCHIVE'
                  ? 'bg-[#1E40AF] text-white border-[#1E40AF] shadow-xs'
                  : 'bg-white text-[#1E293B] border-[#CBD5E1] hover:bg-[#F1F5F9]'
              }`}
            >
              <FolderArchive className="w-4 h-4" />
              <span>
                Archivo por Meses ({monthlyReports.length} días en{' '}
                {formatYearMonthLabel(selectedYearMonth)})
              </span>
            </button>

            {/* Selector rápido de Mes (YYYY-MM) */}
            <div className="flex items-center gap-1.5 bg-white px-2.5 py-1.5 rounded-lg border border-[#CBD5E1]">
              <Calendar className="w-3.5 h-3.5 text-[#0F766E]" />
              <span className="text-xs font-bold text-[#475569]">Mes:</span>
              <select
                value={selectedYearMonth}
                onChange={(e) => setSelectedYearMonth(e.target.value)}
                className="text-xs font-extrabold text-[#0F172A] bg-transparent focus:outline-none cursor-pointer"
              >
                {allAvailableMonths.map((ym) => (
                  <option key={ym} value={ym}>
                    {formatYearMonthLabel(ym)} ({ym})
                  </option>
                ))}
              </select>
            </div>

            {/* Checkbox para incluir Hoja 3 (Resumen Mensual) al imprimir */}
            <label className="flex items-center gap-1.5 text-xs font-bold text-[#334155] bg-white px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] cursor-pointer">
              <input
                type="checkbox"
                checked={includeSheet3Monthly}
                onChange={(e) => setIncludeSheet3Monthly(e.target.checked)}
                className="rounded accent-[#0F766E]"
              />
              <span>Incluir Hoja 3 (Resumen del Mes)</span>
            </label>
          </div>

          {/* Botones de Acción Directa Arriba */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Estado BD Sin Internet / En Línea */}
            <span
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 border ${
                isOnline
                  ? 'bg-[#DCFCE7] text-[#166534] border-[#86EFAC]'
                  : 'bg-[#FEF3C7] text-[#92400E] border-[#FCD34D]'
              }`}
            >
              {isOnline ? (
                <>
                  <Wifi className="w-3.5 h-3.5" />
                  <span>BD Local + Nube Activa</span>
                </>
              ) : (
                <>
                  <WifiOff className="w-3.5 h-3.5" />
                  <span>Modo Sin Internet (Guardado en BD Local)</span>
                </>
              )}
            </span>

            <button
              type="button"
              onClick={() => void handleSaveDailyReportNow()}
              disabled={isSavingReport}
              className="px-3.5 py-2 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white font-extrabold text-xs inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>
                {isSavingReport
                  ? 'Guardando...'
                  : `Guardar Día en ${formatYearMonthLabel(activeDate.slice(0, 7))}`}
              </span>
            </button>

            <button
              type="button"
              onClick={handlePrintA4}
              className="px-4 py-2 rounded-lg bg-[#0F172A] hover:bg-[#1E293B] text-white font-extrabold text-xs inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>Imprimir ({totalPagesToPrint} Hojas A4)</span>
            </button>
          </div>
        </div>

        {/* Banner cuando se está inspeccionando un día pasado del Archivo Mensual */}
        {viewingHistoricalReport && (
          <div className="bg-[#DBEAFE] border border-[#93C5FD] rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#1E3A8A]">
            <div className="font-bold flex items-center gap-2">
              <Eye className="w-4 h-4" />
              <span>
                Visualizando Informe Histórico Guardado del día{' '}
                <strong className="underline">{viewingHistoricalReport.operationDate}</strong> (
                {viewingHistoricalReport.monthLabel}) — Guardado:{' '}
                {new Date(viewingHistoricalReport.savedAt).toLocaleString('es-EC')}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setViewingHistoricalReport(null)}
              className="px-3 py-1 rounded bg-[#1E40AF] hover:bg-[#1E3A8A] text-white font-extrabold inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Volver al Día Actual ({activeDate})</span>
            </button>
          </div>
        )}
      </div>

      {/* =====================================================================
          VISTA DE ARCHIVO MENSUAL (GUARDADO POR MESES EN BD SIN INTERNET + NUBE)
         ===================================================================== */}
      {viewMode === 'MONTHLY_ARCHIVE' && (
        <div className="no-print bg-white border-2 border-[#CBD5E1] rounded-xl p-4 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3">
            <div>
              <h3 className="text-base font-extrabold text-[#0F172A] uppercase">
                Archivo Mensual de Informes de Coordinación —{' '}
                {formatYearMonthLabel(selectedYearMonth)}
              </h3>
              <p className="text-xs text-[#475569]">
                Todos los informes se guardan en la Base de Datos Local del navegador (funciona sin
                internet) y se sincronizan automáticamente con Supabase Cloud cuando vuelve la
                conexión.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
              <span className="px-3 py-1.5 rounded-lg bg-[#F1F5F9] text-[#0F172A] border border-[#CBD5E1]">
                Días Guardados: <strong>{monthlyAccumulatedTotals.daysCount}</strong>
              </span>
              <span className="px-3 py-1.5 rounded-lg bg-[#EFF6FF] text-[#1E40AF] border border-[#BFDBFE]">
                Coordinado Mes:{' '}
                <strong>{monthlyAccumulatedTotals.assignedBunches.toFixed(1)} bch</strong>
              </span>
              <span className="px-3 py-1.5 rounded-lg bg-[#DCFCE7] text-[#166534] border border-[#86EFAC]">
                Liquidación Acumulada Mes:{' '}
                <strong>${monthlyAccumulatedTotals.netPayableUsd.toFixed(2)} USD</strong>
              </span>
            </div>
          </div>

          {monthlyReports.length === 0 ? (
            <div className="p-8 text-center bg-[#F8FAFC] rounded-xl border border-dashed border-[#CBD5E1] space-y-2">
              <p className="text-sm font-bold text-[#334155]">
                No hay informes guardados todavía en {formatYearMonthLabel(selectedYearMonth)}.
              </p>
              <p className="text-xs text-[#64748B]">
                Haz clic en el botón verde{' '}
                <strong>
                  &ldquo;Guardar Día en {formatYearMonthLabel(activeDate.slice(0, 7))}&rdquo;
                </strong>{' '}
                arriba para archivar el informe completo de hoy.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse border border-[#CBD5E1]">
                <thead>
                  <tr className="bg-[#F1F5F9] text-[#0F172A]">
                    <th className="border border-[#CBD5E1] px-3 py-2 text-left">Fecha Operativa</th>
                    <th className="border border-[#CBD5E1] px-3 py-2 text-right">
                      Oferta Proveedores
                    </th>
                    <th className="border border-[#CBD5E1] px-3 py-2 text-right">
                      Demanda Clientes
                    </th>
                    <th className="border border-[#CBD5E1] px-3 py-2 text-right">
                      Coordinado Real
                    </th>
                    <th className="border border-[#CBD5E1] px-3 py-2 text-right">
                      Clientes / Verif. Muelle
                    </th>
                    <th className="border border-[#CBD5E1] px-3 py-2 text-right">
                      Neto a Pagar (USD)
                    </th>
                    <th className="border border-[#CBD5E1] px-3 py-2 text-center">
                      Estado Base de Datos
                    </th>
                    <th className="border border-[#CBD5E1] px-3 py-2 text-center">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {monthlyReports.map((rep) => (
                    <tr key={rep.reportKey} className="hover:bg-[#F8FAFC]">
                      <td className="border border-[#CBD5E1] px-3 py-2 font-extrabold text-[#0F172A]">
                        {rep.operationDate}
                        <div className="text-[11px] font-normal text-[#64748B]">
                          Guardado: {new Date(rep.savedAt).toLocaleTimeString('es-EC')}
                        </div>
                      </td>
                      <td className="border border-[#CBD5E1] px-3 py-2 text-right font-bold tabular-nums">
                        {rep.totalSupplyBunches.toFixed(1)} bch
                      </td>
                      <td className="border border-[#CBD5E1] px-3 py-2 text-right font-bold tabular-nums">
                        {rep.totalDemandBunches.toFixed(1)} bch
                      </td>
                      <td className="border border-[#CBD5E1] px-3 py-2 text-right font-extrabold text-[#1E40AF] tabular-nums">
                        {rep.totalAssignedBunches.toFixed(1)} bch
                      </td>
                      <td className="border border-[#CBD5E1] px-3 py-2 text-right tabular-nums">
                        {rep.customers.length} cli / {rep.verifications.length} muelle
                      </td>
                      <td className="border border-[#CBD5E1] px-3 py-2 text-right font-extrabold text-[#15803D] tabular-nums">
                        ${rep.totalNetPayableUsd.toFixed(2)}
                      </td>
                      <td className="border border-[#CBD5E1] px-3 py-2 text-center">
                        {rep.syncedToCloud ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#DCFCE7] text-[#166534] font-bold">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Local + Nube
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#FEF3C7] text-[#92400E] font-bold">
                            <Clock className="w-3.5 h-3.5" /> BD Local (Sin Internet)
                          </span>
                        )}
                      </td>
                      <td className="border border-[#CBD5E1] px-3 py-2 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setViewingHistoricalReport(rep);
                              setViewMode('REPORT_2_SHEETS');
                            }}
                            className="px-2.5 py-1 rounded bg-[#0F766E] hover:bg-[#115E59] text-white font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" /> Abrir 2 Hojas A4
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await deleteDailyReportOffline(userId, rep.operationDate);
                              if (
                                viewingHistoricalReport?.operationDate === rep.operationDate
                              ) {
                                setViewingHistoricalReport(null);
                              }
                              await refreshMonthlyArchive();
                              onNotify(
                                `Informe del ${rep.operationDate} eliminado del archivo mensual.`
                              );
                            }}
                            className="p-1 rounded bg-[#FEE2E2] hover:bg-[#FECACA] text-[#991B1B] cursor-pointer"
                            title="Eliminar día del archivo"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          HOJA A4 #1: COORDINACIÓN INTEGRAL DEL DÍA, 14 COLORES Y CLIENTES
         ===================================================================== */}
      <div className="a4-compact-sheet bg-white border-2 border-slate-300 rounded-xl p-5 shadow-xs space-y-3">
        {/* Encabezado Compacto Hoja 1 */}
        <div className="border-b-2 border-slate-800 pb-2 flex flex-wrap justify-between items-start gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-extrabold text-slate-900 tracking-tight uppercase">
                {activeReportData.company.companyName}
              </h2>
              <span className="px-2 py-0.5 rounded bg-slate-900 text-white text-[11px] font-extrabold uppercase">
                Hoja 1 de {totalPagesToPrint} — Coordinación y Pedidos
              </span>
            </div>
            <p className="text-xs text-slate-700 font-medium">
              Responsable: <strong>{activeReportData.company.ownerName}</strong> | RUC:{' '}
              <strong>{activeReportData.company.ruc}</strong> | Tel:{' '}
              <strong>{activeReportData.company.phone}</strong> |{' '}
              {activeReportData.company.location}
            </p>
          </div>

          <div className="text-right text-xs">
            <div className="font-extrabold text-slate-900 text-sm">
              FECHA OPERATIVA: {activeReportData.date}
            </div>
            <div className="text-slate-600 font-semibold">
              Mes: {formatYearMonthLabel(activeReportData.yearMonth)} · Sem. ISO {isoWeek}/{isoYear}{' '}
              · <strong>1 Bonche = 10 Tallos</strong>
            </div>
          </div>
        </div>

        {/* 6 KPIs Resumen Ejecutivo del Día */}
        <div className="grid grid-cols-3 md:grid-cols-6 gap-2 text-xs">
          <div className="border border-slate-300 rounded-lg px-2.5 py-1.5 bg-slate-50">
            <span className="text-[10px] font-bold uppercase text-slate-500 block">
              1. Oferta Total Hoy
            </span>
            <span className="text-sm font-extrabold text-slate-900 tabular-nums">
              {activeReportData.coordination.totalSupplyBunches.toFixed(1)} bch
            </span>
          </div>
          <div className="border border-slate-300 rounded-lg px-2.5 py-1.5 bg-slate-50">
            <span className="text-[10px] font-bold uppercase text-slate-500 block">
              2. Demanda Clientes
            </span>
            <span className="text-sm font-extrabold text-slate-900 tabular-nums">
              {activeReportData.coordination.totalDemandBunches.toFixed(1)} bch
            </span>
          </div>
          <div className="border border-slate-300 rounded-lg px-2.5 py-1.5 bg-blue-50 border-blue-200">
            <span className="text-[10px] font-bold uppercase text-blue-700 block">
              3. Coordinado Real
            </span>
            <span className="text-sm font-extrabold text-blue-900 tabular-nums">
              {activeReportData.coordination.totalAssignedBunches.toFixed(1)} bch
            </span>
          </div>
          <div className="border border-slate-300 rounded-lg px-2.5 py-1.5 bg-slate-50">
            <span className="text-[10px] font-bold uppercase text-slate-500 block">
              4. Balance Neto
            </span>
            <span
              className={`text-sm font-extrabold tabular-nums ${
                activeReportData.coordination.netBalanceBunches < 0
                  ? 'text-red-700'
                  : 'text-emerald-700'
              }`}
            >
              {activeReportData.coordination.netBalanceBunches > 0 ? '+' : ''}
              {activeReportData.coordination.netBalanceBunches.toFixed(1)} bch
            </span>
          </div>
          <div className="border border-slate-300 rounded-lg px-2.5 py-1.5 bg-slate-50">
            <span className="text-[10px] font-bold uppercase text-slate-500 block">
              5. Recepción Muelle
            </span>
            <span className="text-sm font-extrabold text-slate-900 tabular-nums">
              {settlementTotals.totalPhysical.toFixed(1)} bch
            </span>
          </div>
          <div className="border border-emerald-300 rounded-lg px-2.5 py-1.5 bg-emerald-50">
            <span className="text-[10px] font-bold uppercase text-emerald-800 block">
              6. Neto a Pagar Día
            </span>
            <span className="text-sm font-extrabold text-emerald-900 tabular-nums">
              ${settlementTotals.netUsd.toFixed(2)} USD
            </span>
          </div>
        </div>

        {/* SECCIÓN 1A: BALANCE COMPACTO DE LOS 14 COLORES (EN 2 COLUMNAS PARALELAS DE 7 COLORES PARA AHORRAR ALTURA EN A4) */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <h3 className="text-xs font-extrabold text-slate-900 uppercase tracking-wide border-l-4 border-teal-700 pl-2">
              1A. Balance General de los 14 Colores del Día (Oferta Fijos / No Fijos vs Pedidos en
              Bonches)
            </h3>
            <span className="text-[11px] font-semibold text-slate-600">
              Cantidades exactas en Bonches (sin medidas cm)
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {[
              activeReportData.coordination.colorBalances.slice(0, 7),
              activeReportData.coordination.colorBalances.slice(7, 14),
            ].map((halfColors, colIdx) => (
              <table
                key={colIdx}
                className="w-full border-collapse border border-slate-300 text-[11px]"
              >
                <thead>
                  <tr className="bg-slate-100 text-slate-900">
                    <th className="border border-slate-300 px-1.5 py-1 text-left">Color</th>
                    <th className="border border-slate-300 px-1.5 py-1 text-right">Fijo</th>
                    <th className="border border-slate-300 px-1.5 py-1 text-right">No Fijo</th>
                    <th className="border border-slate-300 px-1.5 py-1 text-right bg-slate-200/70">
                      Oferta
                    </th>
                    <th className="border border-slate-300 px-1.5 py-1 text-right">Pedido</th>
                    <th className="border border-slate-300 px-1.5 py-1 text-right">Coord.</th>
                    <th className="border border-slate-300 px-1.5 py-1 text-right">Dif.</th>
                    <th className="border border-slate-300 px-1.5 py-1 text-center">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {halfColors.map((row) => (
                    <tr key={row.color}>
                      <td className="border border-slate-300 px-1.5 py-0.5 font-bold">
                        <span className="inline-flex items-center gap-1">
                          <span
                            className="w-2.5 h-2.5 rounded-full border border-slate-400 shrink-0"
                            style={{ backgroundColor: row.hex }}
                          />
                          {row.label}
                        </span>
                      </td>
                      <td className="border border-slate-300 px-1.5 py-0.5 text-right tabular-nums">
                        {row.supplyFijoBunches}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-0.5 text-right tabular-nums">
                        {row.supplyNoFijoBunches}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-0.5 text-right font-bold tabular-nums bg-slate-50">
                        {row.totalSupplyBunches}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-0.5 text-right font-bold tabular-nums">
                        {row.totalDemandBunches}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-0.5 text-right font-bold text-blue-800 tabular-nums">
                        {row.assignedBunches}
                      </td>
                      <td
                        className={`border border-slate-300 px-1.5 py-0.5 text-right font-extrabold tabular-nums ${
                          row.balanceBunches < 0
                            ? 'text-red-700'
                            : row.balanceBunches > 0
                            ? 'text-emerald-700'
                            : 'text-slate-600'
                        }`}
                      >
                        {row.balanceBunches > 0 ? `+${row.balanceBunches}` : row.balanceBunches}
                      </td>
                      <td className="border border-slate-300 px-1 py-0.5 text-center font-bold text-[10px]">
                        {row.status === 'FALTANTE' ? (
                          <span className="text-red-700">FALTA</span>
                        ) : row.status === 'EXCEDENTE' ? (
                          <span className="text-emerald-700">SOBRA</span>
                        ) : row.status === 'COMPLETO' ? (
                          <span className="text-blue-800">OK</span>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
          </div>
        </div>

        {/* SECCIÓN 1B: PEDIDOS DE CLIENTES HOY, CAJAS, INSUMOS Y QUÉ PROVEEDOR TRAE CADA COLOR (SIN CM) */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <h3 className="text-xs font-extrabold text-slate-900 uppercase tracking-wide border-l-4 border-teal-700 pl-2">
              1B. Pedidos de Clientes HOY, Cajas de Despacho y Proveedor Asignado por Color
            </h3>
            <span className="text-[11px] font-semibold text-slate-600">
              {activeReportData.todayCustomers.length} Clientes Activos Hoy
            </span>
          </div>

          <table className="w-full border-collapse border border-slate-300 text-xs">
            <thead>
              <tr className="bg-slate-100 text-slate-900">
                <th className="border border-slate-300 px-2 py-1 text-left">Cliente / Código</th>
                <th className="border border-slate-300 px-2 py-1 text-center">Caja / Presentación</th>
                <th className="border border-slate-300 px-2 py-1 text-left">
                  Colores Pedidos y Proveedor que Abastece (En Bonches)
                </th>
                <th className="border border-slate-300 px-2 py-1 text-right">Pedido / Coord.</th>
                <th className="border border-slate-300 px-2 py-1 text-right">Cajas</th>
                <th className="border border-slate-300 px-2 py-1 text-left">Insumos</th>
              </tr>
            </thead>
            <tbody>
              {activeReportData.todayCustomers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="border border-slate-300 px-3 py-3 text-center text-slate-500">
                    Sin pedidos de clientes marcados para HOY en esta fecha.
                  </td>
                </tr>
              ) : (
                activeReportData.todayCustomers.map((cust) => {
                  const totalBunches = FLOWER_COLORS.reduce(
                    (acc, col) => acc + Number(cust.demand_by_color_bunches?.[col.code] ?? 0),
                    0
                  );
                  const totalBoxes = Number((totalBunches / cust.bunches_per_box).toFixed(2));
                  const custSummary = activeReportData.coordination.customerSummaries.find(
                    (cs) => cs.customerId === cust.id
                  );
                  const custAllocs = activeReportData.coordination.allocations.filter(
                    (a) => a.customerId === cust.id
                  );

                  const paperCount =
                    cust.presentation === 'EMPAPELADO_PAPEL_CAPUCHON' ||
                    cust.presentation === 'SOLO_EMPAPELADO'
                      ? totalBunches
                      : 0;
                  const sleeveCount =
                    cust.presentation === 'EMPAPELADO_PAPEL_CAPUCHON' ||
                    cust.presentation === 'SOLO_CAPUCHON'
                      ? totalBunches
                      : 0;

                  return (
                    <tr key={cust.id} className="align-top">
                      <td className="border border-slate-300 px-2 py-1 font-bold text-slate-900">
                        <div>{cust.name}</div>
                        <div className="text-[10px] text-slate-600 font-mono">
                          {cust.code} · Prioridad P{cust.priority_level}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-center font-semibold">
                        <div>
                          {cust.box_type_id} ({cust.bunches_per_box} bch)
                        </div>
                        <div className="text-[10px] text-slate-600">
                          {cust.presentation.replaceAll('_', ' ')}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-1">
                        <div className="flex flex-wrap gap-1">
                          {FLOWER_COLORS.map((col) => {
                            const reqBch = Number(cust.demand_by_color_bunches?.[col.code] ?? 0);
                            if (reqBch <= 0) return null;

                            // Agrupar proveedores que traen este color para este cliente (SIN CM)
                            const colorProviders = custAllocs.filter((a) => a.color === col.code);
                            const supMap = new Map<string, number>();
                            for (const cp of colorProviders) {
                              supMap.set(
                                cp.supplierName,
                                Number(((supMap.get(cp.supplierName) ?? 0) + cp.assignedBunches).toFixed(1))
                              );
                            }
                            const providersText =
                              supMap.size > 0
                                ? Array.from(supMap.entries())
                                    .map(([sName, b]) => `${sName}:${b}`)
                                    .join('+')
                                : 'Pendiente';

                            return (
                              <span
                                key={col.code}
                                className="px-1.5 py-0.5 rounded border text-[10px] font-semibold"
                                style={{
                                  backgroundColor: col.softBg,
                                  color: col.textColor,
                                  borderColor: col.borderColor,
                                }}
                              >
                                <strong>
                                  {col.label}: {reqBch}
                                </strong>{' '}
                                ({providersText})
                              </span>
                            );
                          })}
                        </div>
                        {cust.packing_notes && (
                          <div className="text-[10px] text-slate-600 italic mt-0.5">
                            Nota: {cust.packing_notes}
                          </div>
                        )}
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-right tabular-nums font-bold">
                        <div>Pidió: {totalBunches} bch</div>
                        <div className="text-emerald-800">
                          Coord: {(custSummary?.assignedBunches ?? 0).toFixed(1)} bch
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-right tabular-nums font-extrabold text-teal-800">
                        {totalBoxes} cajas
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-[10px] font-semibold">
                        <div>Papel: {paperCount}</div>
                        <div>Capuchón: {sleeveCount}</div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* =====================================================================
          HOJA A4 #2: RECEPCIÓN EN MUELLE (60/65/70 CM), LIQUIDACIÓN PROVEEDORES Y FIRMAS
         ===================================================================== */}
      <div className="a4-compact-sheet bg-white border-2 border-slate-300 rounded-xl p-5 shadow-xs space-y-3">
        {/* Encabezado Compacto Hoja 2 */}
        <div className="border-b-2 border-slate-800 pb-2 flex flex-wrap justify-between items-center gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-extrabold text-slate-900 uppercase">
                {activeReportData.company.companyName} — Recepción Muelle, Liquidación y Despacho
              </h2>
              <span className="px-2 py-0.5 rounded bg-teal-800 text-white text-[11px] font-extrabold uppercase">
                Hoja 2 de {totalPagesToPrint} — Muelle (60/65/70 cm) y Pagos
              </span>
            </div>
            <p className="text-xs text-slate-600 font-medium">
              Las medidas (60 cm / 65 cm / 70 cm) corresponden al conteo físico en muelle para
              liquidación por bonche.
            </p>
          </div>
          <div className="text-right text-xs font-bold text-slate-900">
            FECHA: {activeReportData.date} · Mes: {formatYearMonthLabel(activeReportData.yearMonth)}
          </div>
        </div>

        {/* SECCIÓN 2A: LIQUIDACIÓN FINANCIERA Y CONTEO DE MUELLE POR MEDIDAS (60 / 65 / 70 CM) */}
        <div>
          <h3 className="text-xs font-extrabold text-slate-900 uppercase tracking-wide border-l-4 border-teal-700 pl-2 mb-1">
            2A. Recepción en Muelle por Medida (60 cm / 65 cm / 70 cm) y Liquidación de Pago a
            Proveedores
          </h3>

          <table className="w-full border-collapse border border-slate-300 text-xs">
            <thead>
              <tr className="bg-slate-100 text-slate-900">
                <th className="border border-slate-300 px-2 py-1 text-left">Proveedor</th>
                <th className="border border-slate-300 px-2 py-1 text-right">
                  60 cm (Bch × $/bch = Sub)
                </th>
                <th className="border border-slate-300 px-2 py-1 text-right">
                  65 cm (Bch × $/bch = Sub)
                </th>
                <th className="border border-slate-300 px-2 py-1 text-right">
                  70 cm (Bch × $/bch = Sub)
                </th>
                <th className="border border-slate-300 px-2 py-1 text-right">
                  Oferta / Muelle
                </th>
                <th className="border border-slate-300 px-2 py-1 text-right">Monto Bruto</th>
                <th className="border border-slate-300 px-2 py-1 text-right">Ajuste Muelle</th>
                <th className="border border-slate-300 px-2 py-1 text-right">Neto a Pagar</th>
                <th className="border border-slate-300 px-2 py-1 text-center no-print">
                  WhatsApp
                </th>
              </tr>
            </thead>
            <tbody>
              {activeReportData.coordination.supplierSettlements.length === 0 ? (
                <tr>
                  <td colSpan={9} className="border border-slate-300 px-3 py-3 text-center text-slate-500">
                    Sin proveedores con recepción o liquidación registrada en esta fecha.
                  </td>
                </tr>
              ) : (
                activeReportData.coordination.supplierSettlements.map((s) => (
                  <tr key={s.supplierId} className="hover:bg-slate-50">
                    <td className="border border-slate-300 px-2 py-1 font-bold text-slate-900">
                      <div>{s.supplierName}</div>
                      <div className="text-[10px] text-slate-600">
                        {s.supplierCode} · {s.supplierType}
                      </div>
                    </td>
                    <td className="border border-slate-300 px-2 py-1 text-right tabular-nums">
                      {s.bunches60} × ${s.price60.toFixed(2)} ={' '}
                      <strong>${s.subtotal60.toFixed(2)}</strong>
                    </td>
                    <td className="border border-slate-300 px-2 py-1 text-right tabular-nums">
                      {s.bunches65} × ${s.price65.toFixed(2)} ={' '}
                      <strong>${s.subtotal65.toFixed(2)}</strong>
                    </td>
                    <td className="border border-slate-300 px-2 py-1 text-right tabular-nums">
                      {s.bunches70} × ${s.price70.toFixed(2)} ={' '}
                      <strong>${s.subtotal70.toFixed(2)}</strong>
                    </td>
                    <td className="border border-slate-300 px-2 py-1 text-right tabular-nums font-semibold">
                      {s.totalOfferedBunches} / <strong>{s.totalPhysicalBunches} bch</strong>
                    </td>
                    <td className="border border-slate-300 px-2 py-1 text-right tabular-nums font-semibold">
                      ${s.grossAmountUsd.toFixed(2)}
                    </td>
                    <td
                      className={`border border-slate-300 px-2 py-1 text-right tabular-nums font-bold ${
                        s.debtCreditAmountUsd < 0 ? 'text-red-700' : 'text-slate-700'
                      }`}
                    >
                      ${s.debtCreditAmountUsd.toFixed(2)}
                    </td>
                    <td className="border border-slate-300 px-2 py-1 text-right tabular-nums font-extrabold text-teal-800">
                      ${s.netPayableUsd.toFixed(2)}
                    </td>
                    <td className="border border-slate-300 px-2 py-1 text-center no-print">
                      <button
                        type="button"
                        onClick={() => copySupplierSettlementWhatsapp(s)}
                        className="px-2 py-1 rounded bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedSupplierId === s.supplierId ? (
                          <>
                            <Check className="w-3 h-3" /> Copiado
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" /> Pago SMS
                          </>
                        )}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {activeReportData.coordination.supplierSettlements.length > 0 && (
              <tfoot>
                <tr className="bg-slate-100 font-extrabold text-slate-900">
                  <td className="border border-slate-300 px-2 py-1.5">TOTALES DEL DÍA</td>
                  <td className="border border-slate-300 px-2 py-1.5 text-right tabular-nums">
                    {settlementTotals.bunches60} bch (${settlementTotals.subtotal60.toFixed(2)})
                  </td>
                  <td className="border border-slate-300 px-2 py-1.5 text-right tabular-nums">
                    {settlementTotals.bunches65} bch (${settlementTotals.subtotal65.toFixed(2)})
                  </td>
                  <td className="border border-slate-300 px-2 py-1.5 text-right tabular-nums">
                    {settlementTotals.bunches70} bch (${settlementTotals.subtotal70.toFixed(2)})
                  </td>
                  <td className="border border-slate-300 px-2 py-1.5 text-right tabular-nums">
                    {settlementTotals.totalOffered} / {settlementTotals.totalPhysical} bch
                  </td>
                  <td className="border border-slate-300 px-2 py-1.5 text-right tabular-nums">
                    ${settlementTotals.grossUsd.toFixed(2)}
                  </td>
                  <td className="border border-slate-300 px-2 py-1.5 text-right tabular-nums text-red-700">
                    ${settlementTotals.adjUsd.toFixed(2)}
                  </td>
                  <td className="border border-slate-300 px-2 py-1.5 text-right tabular-nums text-emerald-800">
                    ${settlementTotals.netUsd.toFixed(2)} USD
                  </td>
                  <td className="border border-slate-300 px-2 py-1.5 no-print" />
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {/* SECCIÓN 2B: DOS COLUMNAS COMPACTAS -> NOVEDADES DE MUELLE + DATOS DE TRANSPORTE / GUÍA DE REMISIÓN */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {/* Izquierda: Conciliación e Incidencias Físicas de Muelle */}
          <div className="border border-slate-300 rounded-lg p-2.5 bg-slate-50/60">
            <h4 className="text-xs font-extrabold text-slate-900 uppercase mb-1.5">
              2B. Novedades, Devoluciones y Descuentos en Muelle
            </h4>
            {activeReportData.verifications.length === 0 ? (
              <p className="text-xs text-slate-600">
                Sin devoluciones ni descuentos fitosanitarios registrados en muelle hoy.
              </p>
            ) : (
              <div className="space-y-1.5">
                {activeReportData.verifications.map((v) => (
                  <div
                    key={v.id}
                    className="border border-slate-300 rounded px-2 py-1 bg-white flex justify-between items-center gap-2 text-[11px]"
                  >
                    <div>
                      <span className="font-bold text-slate-900">
                        Afectados: {v.affected_bunches_total} bch
                      </span>{' '}
                      | Diferencia: <strong>{v.bunch_difference} bch</strong>
                      {v.return_notes && (
                        <div className="text-[10px] text-slate-600">{v.return_notes}</div>
                      )}
                    </div>
                    <span className="font-extrabold text-red-700 tabular-nums shrink-0">
                      ${v.debt_credit_amount.toFixed(2)} USD
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Derecha: Manifiesto de Transporte / Guía de Remisión Refrigerada */}
          <div className="border border-slate-300 rounded-lg p-2.5 bg-slate-50/60">
            <h4 className="text-xs font-extrabold text-slate-900 uppercase mb-1.5">
              2C. Guía de Remisión y Despacho Refrigerado
            </h4>
            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              <div>
                <span className="text-slate-500 font-bold block">Conductor:</span>
                <input
                  type="text"
                  value={activeReportData.waybill.driverName}
                  onChange={(e) => setWaybill({ ...waybill, driverName: e.target.value })}
                  className="w-full px-1.5 py-0.5 border border-slate-300 rounded bg-white font-semibold"
                />
              </div>
              <div>
                <span className="text-slate-500 font-bold block">Placa Camión:</span>
                <input
                  type="text"
                  value={activeReportData.waybill.truckPlate}
                  onChange={(e) => setWaybill({ ...waybill, truckPlate: e.target.value })}
                  className="w-full px-1.5 py-0.5 border border-slate-300 rounded bg-white font-semibold"
                />
              </div>
              <div>
                <span className="text-slate-500 font-bold block">Destino / Agencia:</span>
                <input
                  type="text"
                  value={activeReportData.waybill.destinationAgency}
                  onChange={(e) => setWaybill({ ...waybill, destinationAgency: e.target.value })}
                  className="w-full px-1.5 py-0.5 border border-slate-300 rounded bg-white font-semibold"
                />
              </div>
              <div className="grid grid-cols-2 gap-1">
                <div>
                  <span className="text-slate-500 font-bold block">Temp.:</span>
                  <input
                    type="text"
                    value={activeReportData.waybill.chamberTemp}
                    onChange={(e) => setWaybill({ ...waybill, chamberTemp: e.target.value })}
                    className="w-full px-1.5 py-0.5 border border-slate-300 rounded bg-white font-semibold"
                  />
                </div>
                <div>
                  <span className="text-slate-500 font-bold block">Precinto:</span>
                  <input
                    type="text"
                    value={activeReportData.waybill.sealNumber}
                    onChange={(e) => setWaybill({ ...waybill, sealNumber: e.target.value })}
                    className="w-full px-1.5 py-0.5 border border-slate-300 rounded bg-white font-semibold"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* SECCIÓN 2D: FIRMAS DE CONFORMIDAD Y LIENZO DE FIRMA DIGITAL */}
        <div className="border-t-2 border-slate-300 pt-2.5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end text-xs">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                1. Responsable Coordinación General:
              </label>
              <input
                type="text"
                value={signerName}
                onChange={(e) => setSignerName(e.target.value)}
                className="w-full px-2 py-1 border border-slate-300 rounded font-bold bg-[#FAF9F6]"
              />
              <p className="text-[10px] text-slate-600 mt-1">
                Sello de Tiempo: <strong>{signedTimestamp ?? activeReportData.date}</strong>
              </p>
            </div>

            <div>
              <div className="flex justify-between items-center mb-0.5">
                <span className="text-[11px] font-bold text-slate-700">
                  2. Firma Digital / Autorización:
                </span>
                <button
                  type="button"
                  onClick={clearSignature}
                  className="no-print text-[11px] text-slate-600 hover:text-red-700 inline-flex items-center gap-0.5 font-semibold cursor-pointer"
                >
                  <Eraser className="w-3 h-3" /> Limpiar
                </button>
              </div>
              <canvas
                ref={canvasRef}
                width={320}
                height={70}
                onMouseDown={startDrawing}
                onMouseMove={draw}
                onMouseUp={stopDrawing}
                onMouseLeave={stopDrawing}
                className="w-full h-[70px] border border-dashed border-slate-400 rounded bg-[#FAF9F6] cursor-crosshair"
              />
            </div>

            <div className="text-center border-t-2 border-slate-800 pt-1.5">
              <p className="font-extrabold text-slate-900 text-[11px]">
                3. RECEPCIÓN MUELLE / TRANSPORTE
              </p>
              <p className="text-[10px] text-slate-600">
                {activeReportData.waybill.driverName} — {activeReportData.waybill.truckPlate}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* =====================================================================
          HOJA A4 #3 (OPCIONAL, MÁXIMO 3 HOJAS): RESUMEN MENSUAL ACUMULADO
         ===================================================================== */}
      {includeSheet3Monthly && (
        <div className="a4-compact-sheet bg-white border-2 border-slate-300 rounded-xl p-5 shadow-xs space-y-3">
          <div className="border-b-2 border-slate-800 pb-2 flex flex-wrap justify-between items-center gap-2">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-extrabold text-slate-900 uppercase">
                  {activeReportData.company.companyName} — Consolidado Mensual de Coordinación
                </h2>
                <span className="px-2 py-0.5 rounded bg-blue-900 text-white text-[11px] font-extrabold uppercase">
                  Hoja 3 de 3 — Resumen del Mes ({formatYearMonthLabel(selectedYearMonth)})
                </span>
              </div>
              <p className="text-xs text-slate-600 font-medium">
                Registro histórico mensual almacenado en Base de Datos Local y Nube.
              </p>
            </div>
            <div className="text-right text-xs font-extrabold text-slate-900">
              MES: {formatYearMonthLabel(selectedYearMonth)} ({monthlyReports.length} días)
            </div>
          </div>

          <table className="w-full border-collapse border border-slate-300 text-xs">
            <thead>
              <tr className="bg-slate-100 text-slate-900">
                <th className="border border-slate-300 px-2.5 py-1.5 text-left">Fecha Operativa</th>
                <th className="border border-slate-300 px-2.5 py-1.5 text-right">
                  Oferta Total (Bonches)
                </th>
                <th className="border border-slate-300 px-2.5 py-1.5 text-right">
                  Pedidos Clientes (Bonches)
                </th>
                <th className="border border-slate-300 px-2.5 py-1.5 text-right">
                  Coordinado Real (Bonches)
                </th>
                <th className="border border-slate-300 px-2.5 py-1.5 text-right">
                  Clientes Atendidos
                </th>
                <th className="border border-slate-300 px-2.5 py-1.5 text-right">
                  Liquidación Neta (USD)
                </th>
              </tr>
            </thead>
            <tbody>
              {monthlyReports.map((r) => (
                <tr key={r.reportKey}>
                  <td className="border border-slate-300 px-2.5 py-1 font-bold">
                    {r.operationDate}
                  </td>
                  <td className="border border-slate-300 px-2.5 py-1 text-right tabular-nums">
                    {r.totalSupplyBunches.toFixed(1)} bch
                  </td>
                  <td className="border border-slate-300 px-2.5 py-1 text-right tabular-nums">
                    {r.totalDemandBunches.toFixed(1)} bch
                  </td>
                  <td className="border border-slate-300 px-2.5 py-1 text-right font-bold text-blue-900 tabular-nums">
                    {r.totalAssignedBunches.toFixed(1)} bch
                  </td>
                  <td className="border border-slate-300 px-2.5 py-1 text-right tabular-nums">
                    {r.customers.length} clientes
                  </td>
                  <td className="border border-slate-300 px-2.5 py-1 text-right font-bold text-emerald-800 tabular-nums">
                    ${r.totalNetPayableUsd.toFixed(2)} USD
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-slate-100 font-extrabold text-slate-900">
                <td className="border border-slate-300 px-2.5 py-1.5">
                  TOTAL ACUMULADO ({monthlyAccumulatedTotals.daysCount} DÍAS)
                </td>
                <td className="border border-slate-300 px-2.5 py-1.5 text-right tabular-nums">
                  {monthlyAccumulatedTotals.supplyBunches.toFixed(1)} bch
                </td>
                <td className="border border-slate-300 px-2.5 py-1.5 text-right tabular-nums">
                  {monthlyAccumulatedTotals.demandBunches.toFixed(1)} bch
                </td>
                <td className="border border-slate-300 px-2.5 py-1.5 text-right tabular-nums text-blue-900">
                  {monthlyAccumulatedTotals.assignedBunches.toFixed(1)} bch
                </td>
                <td className="border border-slate-300 px-2.5 py-1.5 text-right tabular-nums">
                  —
                </td>
                <td className="border border-slate-300 px-2.5 py-1.5 text-right tabular-nums text-emerald-800">
                  ${monthlyAccumulatedTotals.netPayableUsd.toFixed(2)} USD
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
