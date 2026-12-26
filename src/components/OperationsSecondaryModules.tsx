'use client';

import React, { useState, useMemo } from 'react';
import TelegramBotModule from './TelegramBotModule';
import type { TelegramLinkRow, TelegramMessageRow } from '../lib/telegram';
import {
  Download,
  Upload,
  ShieldCheck,
  Search,
  AlertTriangle,
  Calendar,
  Building2,
  Database,
  Plus,
  RotateCcw,
  Trash2,
  Users,
  Truck,
  Sparkles,
  CheckCircle2,
} from 'lucide-react';
import {
  FLOWER_COLORS,
  DEFAULT_BOX_PRESETS,
  getSupplierBunchPrice,
  type SupplierRecord,
  type CustomerRecord,
  type FlowerLotRecord,
  type PhysicalVerificationRecord,
  type SpecialPricePeriodRecord,
  type AuditLogRecord,
  type FlowerColorCode,
  type StemMeasure,
  type CustomerPreferredMeasure,
  type QuantitiesByMeasureMap,
} from '@/types/florcoord';
import { generateValidUuid } from '@/data/initialCatalogs';
import type { CompanyConfig } from './DocumentsA4Module';

const DAYS_OF_WEEK = ['LUNES', 'MARTES', 'MIERCOLES', 'JUEVES', 'VIERNES', 'SABADO', 'DOMINGO'];

/* ============================================================================
   MÓDULO 6: CATÁLOGOS MAESTROS PROPIOS DE LA FINCA (PROVEEDORES Y CLIENTES)
   ============================================================================ */
export function SuppliersModule({
  userId,
  suppliers,
  customers,
  isLocked,
  onUpdateSupplier,
  onAddSupplier,
  onDeleteSupplier,
  onUpdateCustomer,
  onAddCustomer,
  onDeleteCustomer,
  onClearAllCatalogs,
  onLoadDemoCatalogs,
  onNotify,
}: {
  userId: string;
  suppliers: SupplierRecord[];
  customers?: CustomerRecord[];
  isLocked: boolean;
  onUpdateSupplier: (updated: SupplierRecord) => void;
  onAddSupplier: (newSup: SupplierRecord) => void;
  onDeleteSupplier?: (supplierId: string) => void;
  onUpdateCustomer?: (updated: CustomerRecord) => void;
  onAddCustomer?: (newCust: CustomerRecord) => void;
  onDeleteCustomer?: (customerId: string) => void;
  onClearAllCatalogs?: () => void;
  onLoadDemoCatalogs?: () => void;
  onNotify: (msg: string) => void;
}) {
  const [catalogTab, setCatalogTab] = useState<'PROVEEDORES' | 'CLIENTES'>('PROVEEDORES');
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState<'ALL' | 'FIJO' | 'NO_FIJO'>('ALL');
  const [newSupplierName, setNewSupplierName] = useState('');
  const [newSupplierPhone, setNewSupplierPhone] = useState('59399');
  const [newSupplierType, setNewSupplierType] = useState<'FIJO' | 'NO_FIJO'>('FIJO');

  // Estado para nuevo cliente propio de la finca
  const [newCustomerName, setNewCustomerName] = useState('');
  const [newCustomerBoxType, setNewCustomerBoxType] = useState('HB');
  const [newCustomerMeasure, setNewCustomerMeasure] = useState<CustomerPreferredMeasure>('70');
  const [confirmClearCatalogs, setConfirmClearCatalogs] = useState(false);

  const filteredSuppliers = suppliers.filter((s) => {
    const matchesSearch =
      s.name.toLowerCase().includes(search.toLowerCase()) ||
      s.code.toLowerCase().includes(search.toLowerCase());
    const matchesType = filterType === 'ALL' || s.supplier_type === filterType;
    return matchesSearch && matchesType;
  });

  const filteredCustomers = (customers ?? []).filter(
    (c) =>
      c.name.toLowerCase().includes(search.toLowerCase()) ||
      c.code.toLowerCase().includes(search.toLowerCase())
  );

  const handlePriceMeasureChange = (
    sup: SupplierRecord,
    measure: StemMeasure,
    rawVal: string
  ) => {
    if (isLocked) return;
    const num = Number(rawVal);
    if (Number.isNaN(num) || num < 0) return;
    onUpdateSupplier({
      ...sup,
      price_per_measure_json: {
        ...sup.price_per_measure_json,
        [measure]: num,
      },
      default_price: measure === '70' ? num : sup.default_price,
      updated_at: new Date().toISOString(),
    });
  };

  const toggleFixedDay = (sup: SupplierRecord, day: string) => {
    if (isLocked) return;
    const exists = sup.fixed_days.includes(day);
    const updatedDays = exists
      ? sup.fixed_days.filter((d) => d !== day)
      : [...sup.fixed_days, day];
    onUpdateSupplier({
      ...sup,
      fixed_days: updatedDays,
      updated_at: new Date().toISOString(),
    });
  };

  const handleCreateSupplier = (e: React.FormEvent) => {
    e.preventDefault();
    if (isLocked || !newSupplierName.trim()) return;
    const nextIdx = suppliers.length + 1;
    const created: SupplierRecord = {
      id: generateValidUuid(),
      user_id: userId,
      code: `PRV-${String(nextIdx).padStart(3, '0')}`,
      name: newSupplierName.trim().toUpperCase(),
      supplier_type: newSupplierType,
      fixed_days: newSupplierType === 'FIJO' ? ['LUNES', 'MIERCOLES', 'VIERNES'] : [],
      price_per_measure_json: { '60': 0.38, '65': 0.42, '70': 0.46 },
      price_per_color_json: {},
      default_price: 0.46,
      enabled_colors: FLOWER_COLORS.map((c) => c.code),
      phone_whatsapp: newSupplierPhone.trim(),
      manager_name: newSupplierName.trim().toUpperCase(),
      notes: 'Productor propio de la finca',
      is_active: true,
      updated_at: new Date().toISOString(),
    };
    onAddSupplier(created);
    setNewSupplierName('');
    onNotify(`Proveedor ${created.name} guardado en el catálogo de tu finca.`);
  };

  const handleCreateCustomer = (e: React.FormEvent) => {
    e.preventDefault();
    if (isLocked || !newCustomerName.trim() || !onAddCustomer) return;
    const nextIdx = (customers?.length ?? 0) + 1;
    const preset =
      DEFAULT_BOX_PRESETS.find((b) => b.id === newCustomerBoxType) ?? DEFAULT_BOX_PRESETS[1];
    const created: CustomerRecord = {
      id: generateValidUuid(),
      user_id: userId,
      code: `CLI-${String(nextIdx).padStart(3, '0')}`,
      name: newCustomerName.trim().toUpperCase(),
      order_status: 'HOY',
      is_today_order: true,
      is_fixed_order: true,
      fixed_days: ['LUNES', 'MIERCOLES', 'VIERNES'],
      box_type_id: preset.id,
      bunches_per_box: preset.bunchesPerBox,
      preferred_measure: newCustomerMeasure,
      presentation: 'EMPAPELADO_PAPEL_CAPUCHON',
      demand_by_color_bunches: {},
      packing_notes: 'Cliente propio de la finca',
      priority_level: 1,
      updated_at: new Date().toISOString(),
    };
    onAddCustomer(created);
    setNewCustomerName('');
    onNotify(`Cliente ${created.name} guardado en el catálogo de tu finca.`);
  };

  return (
    <div className="space-y-5">
      {/* BARRA DE CONTROL MULTI-FINCA: PROVEEDORES VS CLIENTES + LIMPIAR DATOS DE PRUEBA */}
      <div className="bg-[#FAF9F6] border border-slate-300 rounded-xl p-5 shadow-xs flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCatalogTab('PROVEEDORES')}
            className={`px-4 py-2 rounded-lg font-bold text-sm flex items-center gap-2 cursor-pointer ${
              catalogTab === 'PROVEEDORES'
                ? 'bg-[#2563EB] text-white shadow-xs'
                : 'bg-slate-200 text-slate-800 hover:bg-slate-300'
            }`}
          >
            <Truck className="w-4 h-4" />
            Proveedores de mi Finca ({suppliers.length})
          </button>

          <button
            type="button"
            onClick={() => setCatalogTab('CLIENTES')}
            className={`px-4 py-2 rounded-lg font-bold text-sm flex items-center gap-2 cursor-pointer ${
              catalogTab === 'CLIENTES'
                ? 'bg-[#2563EB] text-white shadow-xs'
                : 'bg-slate-200 text-slate-800 hover:bg-slate-300'
            }`}
          >
            <Users className="w-4 h-4" />
            Clientes de mi Finca ({customers?.length ?? 0})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onLoadDemoCatalogs && (
            <button
              type="button"
              onClick={onLoadDemoCatalogs}
              className="px-3.5 py-2 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-300 font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              Cargar Plantilla de Prueba
            </button>
          )}

          {onClearAllCatalogs &&
            (!confirmClearCatalogs ? (
              <button
                type="button"
                onClick={() => setConfirmClearCatalogs(true)}
                className="px-3.5 py-2 rounded-lg bg-red-50 hover:bg-red-100 text-red-800 border border-red-300 font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                Borrar Datos de Prueba (Empezar mi Finca desde Cero)
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onClearAllCatalogs();
                    setConfirmClearCatalogs(false);
                  }}
                  className="px-3.5 py-2 rounded-lg bg-red-700 text-white font-bold text-xs cursor-pointer"
                >
                  Confirmar: Vaciar Proveedores y Clientes de Prueba
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearCatalogs(false)}
                  className="px-3 py-2 rounded-lg bg-slate-200 text-slate-800 font-semibold text-xs cursor-pointer"
                >
                  Cancelar
                </button>
              </div>
            ))}
        </div>
      </div>

      {catalogTab === 'PROVEEDORES' ? (
        <>
          <div className="bg-[#FAF9F6] border border-slate-300 rounded-xl p-5 shadow-sm flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search className="w-5 h-5 text-slate-500 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Buscar proveedor de tu finca..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-10 pr-4 py-2 border border-slate-300 rounded-lg bg-white text-sm w-64"
                />
              </div>

              <div className="flex rounded-lg border border-slate-300 overflow-hidden bg-white">
                {(['ALL', 'FIJO', 'NO_FIJO'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setFilterType(t)}
                    className={`px-3.5 py-2 text-sm font-semibold cursor-pointer ${
                      filterType === t
                        ? 'bg-teal-700 text-white'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {t === 'ALL' ? `Todos (${suppliers.length})` : t}
                  </button>
                ))}
              </div>
            </div>

            <form onSubmit={handleCreateSupplier} className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                placeholder="Nombre nuevo proveedor..."
                value={newSupplierName}
                onChange={(e) => setNewSupplierName(e.target.value)}
                disabled={isLocked}
                className="px-3 py-2 border border-slate-300 rounded-lg bg-white text-sm"
              />
              <select
                value={newSupplierType}
                onChange={(e) => setNewSupplierType(e.target.value as 'FIJO' | 'NO_FIJO')}
                className="px-3 py-2 border border-slate-300 rounded-lg bg-white text-sm font-semibold"
              >
                <option value="FIJO">FIJO</option>
                <option value="NO_FIJO">NO FIJO</option>
              </select>
              <input
                type="text"
                placeholder="WhatsApp (59399...)"
                value={newSupplierPhone}
                onChange={(e) => setNewSupplierPhone(e.target.value)}
                disabled={isLocked}
                className="px-3 py-2 border border-slate-300 rounded-lg bg-white text-sm w-40"
              />
              <button
                type="submit"
                disabled={isLocked}
                className="px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white font-semibold text-sm flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Agregar Proveedor
              </button>
            </form>
          </div>

          <div className="bg-[#FAF9F6] border border-slate-300 rounded-xl shadow-sm overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="bg-slate-200/80 text-slate-900 border-b border-slate-300">
                  <th className="px-4 py-3 text-left">Código / Finca Productora</th>
                  <th className="px-4 py-3 text-center">Condición</th>
                  <th className="px-4 py-3 text-center">Pago 60 cm ($ / bonche)</th>
                  <th className="px-4 py-3 text-center">Pago 65 cm ($ / bonche)</th>
                  <th className="px-4 py-3 text-center">Pago 70 cm ($ / bonche)</th>
                  <th className="px-4 py-3 text-left">Días Fijos de Entrega</th>
                  <th className="px-4 py-3 text-left">WhatsApp</th>
                  <th className="px-4 py-3 text-center">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-300">
                {filteredSuppliers.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-8 text-center text-slate-500">
                      Tu finca aún no tiene proveedores registrados. Usa el formulario superior para
                      agregar tus propios proveedores.
                    </td>
                  </tr>
                ) : (
                  filteredSuppliers.map((sup) => (
                    <tr key={sup.id} className="hover:bg-white/80">
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900">{sup.name}</div>
                        <div className="text-xs text-slate-600">{sup.code}</div>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <button
                          type="button"
                          disabled={isLocked}
                          onClick={() =>
                            onUpdateSupplier({
                              ...sup,
                              supplier_type: sup.supplier_type === 'FIJO' ? 'NO_FIJO' : 'FIJO',
                            })
                          }
                          className={`px-3 py-1 rounded-full text-xs font-bold cursor-pointer ${
                            sup.supplier_type === 'FIJO'
                              ? 'bg-teal-100 text-teal-900 border border-teal-300'
                              : 'bg-slate-200 text-slate-800 border border-slate-300'
                          }`}
                        >
                          {sup.supplier_type}
                        </button>
                      </td>
                      {(['60', '65', '70'] as StemMeasure[]).map((m) => (
                        <td key={m} className="px-4 py-3 text-center">
                          <div className="inline-flex items-center border border-slate-300 rounded-lg bg-white px-2.5 py-1">
                            <span className="text-slate-600 font-semibold mr-1">$</span>
                            <input
                              type="number"
                              step="0.01"
                              min="0.05"
                              max="25.00"
                              disabled={isLocked}
                              value={sup.price_per_measure_json?.[m] ?? 0.38}
                              onChange={(e) => handlePriceMeasureChange(sup, m, e.target.value)}
                              className="w-18 text-right font-bold text-slate-900 office-num focus:outline-none"
                            />
                            <span className="text-xs text-slate-500 ml-1">/bch</span>
                          </div>
                        </td>
                      ))}
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          {DAYS_OF_WEEK.map((d) => {
                            const active = sup.fixed_days.includes(d);
                            return (
                              <button
                                key={d}
                                type="button"
                                disabled={isLocked}
                                onClick={() => toggleFixedDay(sup, d)}
                                className={`px-2 py-0.5 rounded text-xs font-bold border cursor-pointer ${
                                  active
                                    ? 'bg-slate-800 text-white border-slate-800'
                                    : 'bg-white text-slate-600 border-slate-300'
                                }`}
                              >
                                {d.slice(0, 3)}
                              </button>
                            );
                          })}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <input
                          type="text"
                          disabled={isLocked}
                          value={sup.phone_whatsapp}
                          onChange={(e) =>
                            onUpdateSupplier({ ...sup, phone_whatsapp: e.target.value })
                          }
                          className="px-2.5 py-1 border border-slate-300 rounded bg-white text-sm office-num w-36"
                        />
                      </td>
                      <td className="px-4 py-3 text-center">
                        {onDeleteSupplier && (
                          <button
                            type="button"
                            onClick={() => onDeleteSupplier(sup.id)}
                            className="text-xs font-semibold text-red-700 hover:underline cursor-pointer"
                          >
                            Eliminar
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <>
          <div className="bg-[#FAF9F6] border border-slate-300 rounded-xl p-5 shadow-sm flex flex-wrap items-center justify-between gap-4">
            <div className="relative">
              <Search className="w-5 h-5 text-slate-500 absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder="Buscar cliente de tu finca..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-10 pr-4 py-2 border border-slate-300 rounded-lg bg-white text-sm w-64"
              />
            </div>

            <form onSubmit={handleCreateCustomer} className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                placeholder="Nombre nuevo cliente..."
                value={newCustomerName}
                onChange={(e) => setNewCustomerName(e.target.value)}
                disabled={isLocked}
                className="px-3 py-2 border border-slate-300 rounded-lg bg-white text-sm"
              />
              <select
                value={newCustomerBoxType}
                onChange={(e) => setNewCustomerBoxType(e.target.value)}
                className="px-3 py-2 border border-slate-300 rounded-lg bg-white text-sm font-semibold"
              >
                {DEFAULT_BOX_PRESETS.map((bp) => (
                  <option key={bp.id} value={bp.id}>
                    Caja {bp.id} ({bp.bunchesPerBox} bch)
                  </option>
                ))}
              </select>
              <select
                value={newCustomerMeasure}
                onChange={(e) =>
                  setNewCustomerMeasure(e.target.value as CustomerPreferredMeasure)
                }
                className="px-3 py-2 border border-slate-300 rounded-lg bg-white text-sm font-semibold"
              >
                <option value="70">70 cm</option>
                <option value="65">65 cm</option>
                <option value="60">60 cm</option>
                <option value="80">80 cm</option>
              </select>
              <button
                type="submit"
                disabled={isLocked}
                className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold text-sm flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Agregar Cliente
              </button>
            </form>
          </div>

          <div className="bg-[#FAF9F6] border border-slate-300 rounded-xl shadow-sm overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="bg-slate-200/80 text-slate-900 border-b border-slate-300">
                  <th className="px-4 py-3 text-left">Código / Cliente</th>
                  <th className="px-4 py-3 text-center">Caja Predeterminada</th>
                  <th className="px-4 py-3 text-center">Medida Preferida</th>
                  <th className="px-4 py-3 text-center">Prioridad</th>
                  <th className="px-4 py-3 text-left">Notas de Empaque</th>
                  <th className="px-4 py-3 text-center">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-300">
                {filteredCustomers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-slate-500">
                      Tu finca aún no tiene clientes registrados. Usa el formulario superior para
                      agregar tus propios clientes.
                    </td>
                  </tr>
                ) : (
                  filteredCustomers.map((cust) => (
                    <tr key={cust.id} className="hover:bg-white/80">
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900">{cust.name}</div>
                        <div className="text-xs text-slate-600">{cust.code}</div>
                      </td>
                      <td className="px-4 py-3 text-center font-semibold">
                        {cust.box_type_id} ({cust.bunches_per_box} bonches)
                      </td>
                      <td className="px-4 py-3 text-center font-semibold">
                        {cust.preferred_measure} cm
                      </td>
                      <td className="px-4 py-3 text-center">
                        <select
                          value={cust.priority_level}
                          onChange={(e) =>
                            onUpdateCustomer?.({
                              ...cust,
                              priority_level: Number(e.target.value),
                              updated_at: new Date().toISOString(),
                            })
                          }
                          className="px-2 py-1 border border-slate-300 rounded bg-white text-xs font-bold"
                        >
                          <option value={1}>Prioridad 1 (Alta)</option>
                          <option value={2}>Prioridad 2 (Media)</option>
                          <option value={3}>Prioridad 3 (Normal)</option>
                        </select>
                      </td>
                      <td className="px-4 py-3">
                        <input
                          type="text"
                          value={cust.packing_notes}
                          onChange={(e) =>
                            onUpdateCustomer?.({
                              ...cust,
                              packing_notes: e.target.value,
                              updated_at: new Date().toISOString(),
                            })
                          }
                          className="w-full px-2.5 py-1 border border-slate-300 rounded bg-white text-xs"
                        />
                      </td>
                      <td className="px-4 py-3 text-center">
                        {onDeleteCustomer && (
                          <button
                            type="button"
                            onClick={() => onDeleteCustomer(cust.id)}
                            className="text-xs font-semibold text-red-700 hover:underline cursor-pointer"
                          >
                            Eliminar
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

/* ============================================================================
   MÓDULO 5: RECEPCIÓN DE MUELLE TÁCTIL (CON CALCULADORA FLOTANTE POR COLOR)
   ============================================================================ */
export function PhysicalReceptionModule({
  userId,
  operationDate,
  lots,
  suppliers,
  verifications,
  activeSpecialPeriod,
  isLocked,
  onSaveVerification,
  onSaveNewLotFromDock,
  onAddSupplierFromDock,
  onNotify,
}: {
  userId: string;
  operationDate?: string;
  lots: FlowerLotRecord[];
  suppliers: SupplierRecord[];
  verifications: PhysicalVerificationRecord[];
  activeSpecialPeriod?: SpecialPricePeriodRecord | null;
  isLocked: boolean;
  onSaveVerification: (ver: PhysicalVerificationRecord) => void;
  onSaveNewLotFromDock?: (lot: FlowerLotRecord, supplier: SupplierRecord) => void;
  onAddSupplierFromDock?: (supplier: SupplierRecord) => void;
  onNotify: (msg: string) => void;
}) {
  const effectiveDate = operationDate || new Date().toISOString().slice(0, 10);

  // Todos los bonches son siempre de 10 tallos
  const STEMS_PER_BUNCH = 10;

  // Ventana flotante para elegir proveedor (1. Pasaron flor, 2. Otros proveedores, 3. Nuevo proveedor)
  const [showSupplierModal, setShowSupplierModal] = useState<boolean>(false);
  const [supplierSearch, setSupplierSearch] = useState<string>('');
  const [showNewSupplierForm, setShowNewSupplierForm] = useState<boolean>(false);

  // Datos para anotar un nuevo proveedor que llega al muelle
  const [newSupName, setNewSupName] = useState<string>('');
  const [newSupType, setNewSupType] = useState<'FIJO' | 'NO_FIJO'>('NO_FIJO');
  const [newSupPhone, setNewSupPhone] = useState<string>('59399');

  // Proveedor seleccionado actualmente en el muelle
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>(
    lots[0]?.supplier_id ?? suppliers[0]?.id ?? ''
  );

  // Modo de operación en muelle
  const [dockActionTab, setDockActionTab] = useState<'RECIBIR_FLOR' | 'INCIDENCIA'>(
    'RECIBIR_FLOR'
  );

  // Cantidades anotadas por color y medida (60, 65, 70 cm)
  const [dockQuantities, setDockQuantities] = useState<QuantitiesByMeasureMap>({});
  const [dockNotes, setDockNotes] = useState<string>('');

  // ===========================================================================
  // ESTADO DE LA SUB-PANTALLA FLOTANTE DE NÚMEROS (AL TOCAR UN COLOR)
  // Permite anotar en TODAS las medidas (60, 65 y 70 cm) sin salir de la pantalla
  // ===========================================================================
  const [calcActiveColor, setCalcActiveColor] = useState<FlowerColorCode | null>(null);
  const [calcActiveMeasure, setCalcActiveMeasure] = useState<StemMeasure>('70');
  const [calcInputMode, setCalcInputMode] = useState<'BONCHES' | 'TALLOS'>('BONCHES');
  const [calcDraftByMeasure, setCalcDraftByMeasure] = useState<Record<StemMeasure, string>>({
    '60': '',
    '65': '',
    '70': '',
  });

  // Estado para registrar incidencia / devolución en muelle
  const [incidenceType, setIncidenceType] = useState<
    | 'Gusano'
    | 'Hojas secas'
    | 'Tallos delgados'
    | 'Deshidratado'
    | 'Enfermedades'
    | 'Devoluciones'
    | 'Novedad'
  >('Tallos delgados');
  const [incidenceColor, setIncidenceColor] = useState<FlowerColorCode>('BLANCO');
  const [incidenceMeasure, setIncidenceMeasure] = useState<StemMeasure>('70');
  const [affectedBunches, setAffectedBunches] = useState<number>(1);
  const [returnNote, setReturnNote] = useState<string>('');

  // Clasificar proveedores en 2 listas:
  // 1) Proveedores que YA pasaron flor hoy
  // 2) Otros proveedores de la finca (por si vienen a dejar flor sin haber avisado antes)
  const { suppliersWhoPassedFlower, otherSuppliers } = useMemo(() => {
    const q = supplierSearch.trim().toLowerCase();
    const matchesSearch = (s: SupplierRecord) =>
      !q || s.name.toLowerCase().includes(q) || s.code.toLowerCase().includes(q);

    const passedList: Array<{
      supplier: SupplierRecord;
      supplierLots: FlowerLotRecord[];
      totalAnnouncedBunches: number;
      colorChips: Array<{ color: FlowerColorCode; label: string; bunches: number }>;
    }> = [];
    const passedIds = new Set<string>();

    for (const sup of suppliers) {
      const supLots = lots.filter(
        (l) => l.supplier_id === sup.id || l.supplier_id === sup.code
      );
      if (supLots.length > 0) {
        passedIds.add(sup.id);
        if (!matchesSearch(sup)) continue;

        const totalAnnouncedBunches = Number(
          supLots.reduce((acc, l) => acc + l.total_bunches, 0).toFixed(1)
        );
        const colorChips: Array<{ color: FlowerColorCode; label: string; bunches: number }> = [];
        for (const cDef of FLOWER_COLORS) {
          const sumColor = supLots.reduce((acc, l) => {
            const mMap = l.quantities_by_measure_json[cDef.code];
            if (!mMap) return acc;
            return acc + (mMap['60'] ?? 0) + (mMap['65'] ?? 0) + (mMap['70'] ?? 0);
          }, 0);
          if (sumColor > 0) {
            colorChips.push({
              color: cDef.code,
              label: cDef.label,
              bunches: Number(sumColor.toFixed(1)),
            });
          }
        }

        passedList.push({
          supplier: sup,
          supplierLots: supLots,
          totalAnnouncedBunches,
          colorChips,
        });
      }
    }

    const others = suppliers.filter((s) => !passedIds.has(s.id) && matchesSearch(s));

    return {
      suppliersWhoPassedFlower: passedList,
      otherSuppliers: others,
    };
  }, [suppliers, lots, supplierSearch]);

  const activeSupplier = useMemo(
    () =>
      suppliers.find((s) => s.id === selectedSupplierId) ??
      suppliers.find((s) => s.code === selectedSupplierId) ??
      suppliers[0] ??
      null,
    [suppliers, selectedSupplierId]
  );

  const activeSupplierLots = useMemo(
    () =>
      activeSupplier
        ? lots.filter(
            (l) =>
              l.supplier_id === activeSupplier.id || l.supplier_id === activeSupplier.code
          )
        : [],
    [lots, activeSupplier]
  );

  // Sincronizar en vivo una medida editada en la calculadora hacia la tabla
  const syncMeasureDraftToDock = (
    color: FlowerColorCode,
    measure: StemMeasure,
    rawStr: string,
    mode: 'BONCHES' | 'TALLOS'
  ) => {
    const numVal = Number(rawStr) || 0;
    const bunchesVal =
      mode === 'TALLOS'
        ? Number((numVal / STEMS_PER_BUNCH).toFixed(1))
        : Number(numVal.toFixed(1));

    setDockQuantities((prev) => ({
      ...prev,
      [color]: {
        ...(prev[color] ?? {}),
        [measure]: Math.max(0, bunchesVal),
      },
    }));
  };

  // Abrir la sub-pantalla de números al tocar un color o medida
  const handleOpenCalculatorForColor = (
    color: FlowerColorCode,
    measure: StemMeasure = '70'
  ) => {
    const b60 = dockQuantities[color]?.['60'] ?? 0;
    const b65 = dockQuantities[color]?.['65'] ?? 0;
    const b70 = dockQuantities[color]?.['70'] ?? 0;

    const formatVal = (bch: number) => {
      if (bch <= 0) return '';
      return calcInputMode === 'TALLOS'
        ? String(Math.round(bch * STEMS_PER_BUNCH))
        : String(bch);
    };

    setCalcActiveColor(color);
    setCalcActiveMeasure(measure);
    setCalcDraftByMeasure({
      '60': formatVal(b60),
      '65': formatVal(b65),
      '70': formatVal(b70),
    });
  };

  // Cambiar entre anotar Bonches o Tallos (1 bonche = 10 tallos)
  const handleToggleCalcInputMode = (newMode: 'BONCHES' | 'TALLOS') => {
    if (newMode === calcInputMode || !calcActiveColor) {
      setCalcInputMode(newMode);
      return;
    }
    const b60 = dockQuantities[calcActiveColor]?.['60'] ?? 0;
    const b65 = dockQuantities[calcActiveColor]?.['65'] ?? 0;
    const b70 = dockQuantities[calcActiveColor]?.['70'] ?? 0;

    const formatForMode = (bch: number) => {
      if (bch <= 0) return '';
      return newMode === 'TALLOS'
        ? String(Math.round(bch * STEMS_PER_BUNCH))
        : String(bch);
    };

    setCalcInputMode(newMode);
    setCalcDraftByMeasure({
      '60': formatForMode(b60),
      '65': formatForMode(b65),
      '70': formatForMode(b70),
    });
  };

  // Presionar un número en la calculadora flotante: actualiza de inmediato la medida activa
  const handleCalcDigitPress = (digit: string) => {
    if (!calcActiveColor) return;
    const currentStr = calcDraftByMeasure[calcActiveMeasure] ?? '';
    if (digit === '.' && currentStr.includes('.')) return;
    if (currentStr.length >= 6) return;

    const nextStr = currentStr === '0' && digit !== '.' ? digit : currentStr + digit;
    setCalcDraftByMeasure((prev) => ({
      ...prev,
      [calcActiveMeasure]: nextStr,
    }));
    syncMeasureDraftToDock(calcActiveColor, calcActiveMeasure, nextStr, calcInputMode);
  };

  const handleCalcBackspace = () => {
    if (!calcActiveColor) return;
    const currentStr = calcDraftByMeasure[calcActiveMeasure] ?? '';
    const nextStr = currentStr.slice(0, -1);
    setCalcDraftByMeasure((prev) => ({
      ...prev,
      [calcActiveMeasure]: nextStr,
    }));
    syncMeasureDraftToDock(calcActiveColor, calcActiveMeasure, nextStr, calcInputMode);
  };

  const handleCalcClearMeasure = () => {
    if (!calcActiveColor) return;
    setCalcDraftByMeasure((prev) => ({
      ...prev,
      [calcActiveMeasure]: '',
    }));
    syncMeasureDraftToDock(calcActiveColor, calcActiveMeasure, '', calcInputMode);
  };

  const handleSelectSupplierFromModal = (sup: SupplierRecord, passedFlower: boolean) => {
    setSelectedSupplierId(sup.id);
    setShowSupplierModal(false);
    setDockActionTab('RECIBIR_FLOR');
    onNotify(
      passedFlower
        ? `Proveedor en muelle: ${sup.name} (Con oferta hoy). Selecciona un color para anotar sus cantidades.`
        : `Proveedor en muelle: ${sup.name}. Selecciona un color de la tabla para anotar en las medidas 60, 65 y 70 cm.`
    );
  };

  // Crear nuevo proveedor desde la ventana de proveedores del muelle
  const handleCreateSupplierInDock = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSupName.trim()) {
      onNotify('Escribe el nombre del nuevo proveedor que llegó al muelle.');
      return;
    }

    const nextIdx = suppliers.length + 1;
    const created: SupplierRecord = {
      id: generateValidUuid(),
      user_id: userId,
      code: `PRV-${String(nextIdx).padStart(3, '0')}`,
      name: newSupName.trim().toUpperCase(),
      supplier_type: newSupType,
      fixed_days: newSupType === 'FIJO' ? ['LUNES', 'MIERCOLES', 'VIERNES'] : [],
      price_per_measure_json: { '60': 0.38, '65': 0.42, '70': 0.46 },
      price_per_color_json: {},
      default_price: 0.46,
      enabled_colors: FLOWER_COLORS.map((c) => c.code),
      phone_whatsapp: newSupPhone.trim(),
      manager_name: newSupName.trim().toUpperCase(),
      notes: 'Anotado directamente en recepción de muelle',
      is_active: true,
      updated_at: new Date().toISOString(),
    };

    onAddSupplierFromDock?.(created);
    setSelectedSupplierId(created.id);
    setNewSupName('');
    setShowNewSupplierForm(false);
    setShowSupplierModal(false);
    setDockActionTab('RECIBIR_FLOR');
    onNotify(
      `Nuevo proveedor "${created.name}" registrado. Selecciona un color de la tabla para anotar.`
    );
  };

  // Resumen total de lo anotado en la tabla de muelle (1 bonche = 10 tallos siempre)
  const dockDraftSummary = useMemo(() => {
    if (!activeSupplier) return { totalBunches: 0, totalStems: 0, totalUsd: 0 };
    let totalBunches = 0;
    let totalStems = 0;
    let totalUsd = 0;
    for (const cDef of FLOWER_COLORS) {
      const mMap = dockQuantities[cDef.code];
      if (!mMap) continue;
      (['60', '65', '70'] as StemMeasure[]).forEach((m) => {
        const bch = mMap[m] ?? 0;
        if (bch > 0) {
          const p = getSupplierBunchPrice(
            activeSupplier,
            m,
            cDef.code,
            activeSpecialPeriod ?? null
          );
          totalBunches += bch;
          totalStems += Math.round(bch * STEMS_PER_BUNCH);
          totalUsd += bch * p;
        }
      });
    }
    return {
      totalBunches: Number(totalBunches.toFixed(1)),
      totalStems,
      totalUsd: Number(totalUsd.toFixed(2)),
    };
  }, [dockQuantities, activeSupplier, activeSpecialPeriod]);

  // Guardar únicamente lo que va llegando al muelle (aquí NO se coordina, se coordina con lo que ofrecen)
  const handleSaveFlowerReceivedAtDock = () => {
    if (!activeSupplier) {
      setShowSupplierModal(true);
      return;
    }
    if (dockDraftSummary.totalBunches <= 0) {
      onNotify(
        'Selecciona un color para anotar la flor que llegó al muelle antes de guardar.'
      );
      return;
    }

    const offeredBunches = activeSupplierLots.reduce((acc, l) => acc + l.total_bunches, 0);
    const targetLot = activeSupplierLots[0];
    const bunchDiff = Number(
      (dockDraftSummary.totalBunches - (offeredBunches > 0 ? offeredBunches : dockDraftSummary.totalBunches)).toFixed(1)
    );

    // Construir resumen legible de los colores y medidas que llegaron al muelle
    const arrivedSummaryParts: string[] = [];
    for (const cDef of FLOWER_COLORS) {
      const mMap = dockQuantities[cDef.code];
      if (!mMap) continue;
      const mParts: string[] = [];
      (['60', '65', '70'] as StemMeasure[]).forEach((m) => {
        const b = mMap[m] ?? 0;
        if (b > 0) mParts.push(`${b}bch(${m}cm)`);
      });
      if (mParts.length > 0) {
        arrivedSummaryParts.push(`${cDef.label}: ${mParts.join(' + ')}`);
      }
    }

    const newVer: PhysicalVerificationRecord = {
      id: generateValidUuid(),
      user_id: userId,
      operation_date: effectiveDate,
      lot_id: targetLot?.id || generateValidUuid(),
      supplier_id: activeSupplier.id,
      physical_bunches_by_measure_json: dockQuantities,
      incidences_json: [],
      affected_bunches_total: 0,
      bunch_difference: bunchDiff,
      debt_credit_amount: 0,
      return_notes:
        dockNotes.trim() ||
        `Llegada en muelle: ${dockDraftSummary.totalBunches} bch (${dockDraftSummary.totalStems} tallos) — ${arrivedSummaryParts.join(' · ')}`,
      verified_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    onSaveVerification(newVer);
    setDockQuantities({});
    setDockNotes('');
    setCalcActiveColor(null);
    onNotify(
      `Llegada registrada en muelle: ${activeSupplier.name} (${dockDraftSummary.totalBunches} bonches / ${dockDraftSummary.totalStems} tallos recibidos).`
    );
  };

  // Registrar devolución / incidencia en muelle
  const handleRegisterVerification = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSupplier || isLocked) return;

    const targetLot = activeSupplierLots[0];
    const bunchPrice = activeSupplier.price_per_measure_json?.[incidenceMeasure] ?? 0.42;
    const debtCreditAmount = Number((-Math.abs(affectedBunches) * bunchPrice).toFixed(2));

    const newVer: PhysicalVerificationRecord = {
      id: generateValidUuid(),
      user_id: userId,
      operation_date: targetLot?.operation_date || effectiveDate,
      lot_id: targetLot?.id || generateValidUuid(),
      supplier_id: activeSupplier.id,
      physical_bunches_by_measure_json: targetLot?.quantities_by_measure_json ?? {},
      incidences_json: [
        {
          type: incidenceType,
          color: incidenceColor,
          measure: incidenceMeasure,
          affectedBunches,
          note: returnNote || `${incidenceType} detectado en muelle`,
        },
      ],
      affected_bunches_total: affectedBunches,
      bunch_difference: -Math.abs(affectedBunches),
      debt_credit_amount: debtCreditAmount,
      return_notes:
        returnNote ||
        `Incidencia (${incidenceType}) en ${incidenceColor} ${incidenceMeasure}cm: -${affectedBunches} bonches`,
      verified_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    onSaveVerification(newVer);
    setReturnNote('');
    onNotify(
      `Descuento registrado en muelle para ${activeSupplier.name}: ${debtCreditAmount.toFixed(2)} USD (-${affectedBunches} bonches de ${incidenceColor}).`
    );
  };

  const activeColorDef = useMemo(
    () => FLOWER_COLORS.find((c) => c.code === calcActiveColor) ?? null,
    [calcActiveColor]
  );

  return (
    <div className="space-y-2.5 relative">
      {/* ===================================================================== */}
      {/* CUADRO DE NÚMEROS GRANDE EN LA MITAD DE LA PANTALLA                   */}
      {/* Permite cambiar a cualquier otro color desde ahí mismo y anotar       */}
      {/* en las 3 medidas (60, 65 y 70 cm) sin salir                           */}
      {/* ===================================================================== */}
      {calcActiveColor && activeColorDef && activeSupplier && (
        <div
          style={{ zIndex: 99999 }}
          className="fixed inset-0 bg-black/65 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 select-none"
        >
          <div
            style={{
              filter: 'drop-shadow(0 28px 48px rgba(0, 0, 0, 0.7))',
            }}
            className="w-full max-w-3xl bg-[#0F172A] text-white border-4 border-[#38BDF8] rounded-3xl p-3.5 sm:p-5 shadow-2xl space-y-3 max-h-[96vh] overflow-y-auto"
          >
            {/* Cabecera: Color actual + Proveedor + Botones Guardar/Cerrar */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-700">
              <div className="flex items-center gap-3">
                <div
                  style={{
                    backgroundColor: activeColorDef.softBg,
                    color: activeColorDef.textColor,
                    borderColor: activeColorDef.borderColor,
                  }}
                  className="px-4 py-1.5 rounded-xl border-2 font-black text-lg sm:text-xl shadow-sm"
                >
                  {activeColorDef.label}
                </div>
                <div>
                  <div className="text-xs sm:text-sm font-extrabold text-[#38BDF8] uppercase">
                    Proveedor en Muelle: {activeSupplier.name}
                  </div>
                  <div className="text-xs text-slate-300">
                    Total anotado hoy: <strong>{dockDraftSummary.totalBunches} bonches</strong> (
                    {dockDraftSummary.totalStems} tallos) · 1 bonche = 10 tallos
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <div className="flex items-center bg-slate-800 p-1 rounded-xl border border-slate-600">
                  <button
                    type="button"
                    onClick={() => handleToggleCalcInputMode('BONCHES')}
                    className={`px-3 py-1 rounded-lg text-xs font-black cursor-pointer ${
                      calcInputMode === 'BONCHES'
                        ? 'bg-[#15803D] text-white'
                        : 'text-slate-400'
                    }`}
                  >
                    En Bonches
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleCalcInputMode('TALLOS')}
                    className={`px-3 py-1 rounded-lg text-xs font-black cursor-pointer ${
                      calcInputMode === 'TALLOS'
                        ? 'bg-[#2563EB] text-white'
                        : 'text-slate-400'
                    }`}
                  >
                    En Tallos
                  </button>
                </div>

                {dockDraftSummary.totalBunches > 0 && (
                  <button
                    type="button"
                    onClick={handleSaveFlowerReceivedAtDock}
                    className="px-3.5 py-2 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white font-black text-xs sm:text-sm border border-[#4ADE80] cursor-pointer"
                  >
                    ✅ Guardar Llegada ({dockDraftSummary.totalBunches} bch)
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setCalcActiveColor(null)}
                  className="w-9 h-9 rounded-xl bg-slate-800 hover:bg-red-600 text-white font-black text-base flex items-center justify-center border border-slate-600 cursor-pointer"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* BARRA INTERNA PARA CAMBIAR A OTRO COLOR DESDE AQUÍ MISMO SIN SALIR */}
            <div className="space-y-1">
              <div className="text-[11px] font-extrabold text-[#38BDF8] uppercase tracking-wider">
                Cambiar de Color aquí mismo (toca cualquier color para seguir anotando):
              </div>
              <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5">
                {FLOWER_COLORS.map((c) => {
                  const cb60 = dockQuantities[c.code]?.['60'] ?? 0;
                  const cb65 = dockQuantities[c.code]?.['65'] ?? 0;
                  const cb70 = dockQuantities[c.code]?.['70'] ?? 0;
                  const cTotal = Number((cb60 + cb65 + cb70).toFixed(1));
                  const isCurrentColor = calcActiveColor === c.code;

                  return (
                    <button
                      key={c.code}
                      type="button"
                      onClick={() => handleOpenCalculatorForColor(c.code, calcActiveMeasure)}
                      style={{
                        backgroundColor: c.softBg,
                        color: c.textColor,
                        borderColor: isCurrentColor ? '#38BDF8' : c.borderColor,
                      }}
                      className={`px-2 py-1.5 rounded-xl border-2 text-xs font-extrabold flex items-center justify-between gap-1 cursor-pointer transition-all ${
                        isCurrentColor
                          ? 'ring-3 ring-[#38BDF8] scale-103 shadow-md'
                          : 'opacity-85 hover:opacity-100'
                      }`}
                    >
                      <span className="truncate">{c.label}</span>
                      {cTotal > 0 && (
                        <span className="px-1.5 py-0.2 rounded bg-[#15803D] text-white text-[10px] font-black shrink-0">
                          {cTotal}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* LAS 3 MEDIDAS GRANDES (60 CM, 65 CM, 70 CM) EN LA MISMA SUB-PANTALLA */}
            <div className="grid grid-cols-3 gap-2.5">
              {(['60', '65', '70'] as StemMeasure[]).map((m) => {
                const isSelectedMeasure = calcActiveMeasure === m;
                const displayVal = calcDraftByMeasure[m] || '0';
                const savedBch = dockQuantities[calcActiveColor]?.[m] ?? 0;
                const savedStems = Math.round(savedBch * STEMS_PER_BUNCH);

                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setCalcActiveMeasure(m)}
                    className={`p-3 rounded-2xl border-2 flex flex-col items-center justify-between cursor-pointer transition-all ${
                      isSelectedMeasure
                        ? 'bg-[#020617] border-[#38BDF8] ring-2 ring-[#38BDF8] shadow-lg'
                        : 'bg-slate-800/90 border-slate-600 hover:bg-slate-800'
                    }`}
                  >
                    <span
                      className={`text-xs sm:text-sm font-black uppercase ${
                        isSelectedMeasure ? 'text-[#38BDF8]' : 'text-slate-300'
                      }`}
                    >
                      MEDIDA {m} CM
                    </span>
                    <span className="text-3xl sm:text-4xl font-black text-white tabular-nums my-1">
                      {displayVal}
                    </span>
                    <span className="text-xs font-bold text-[#4ADE80] tabular-nums">
                      {savedBch} bch ({savedStems} tallos)
                    </span>
                  </button>
                );
              })}
            </div>

            {/* TECLADO NUMÉRICO GRANDE EN EL CENTRO */}
            <div className="grid grid-cols-4 gap-2.5">
              {['7', '8', '9'].map((num) => (
                <button
                  key={num}
                  type="button"
                  onClick={() => handleCalcDigitPress(num)}
                  className="h-14 sm:h-16 rounded-2xl bg-[#1E293B] hover:bg-[#334155] active:scale-95 border-2 border-slate-500 shadow-[0_8px_16px_rgba(0,0,0,0.45)] flex items-center justify-center text-2xl sm:text-3xl font-black text-white cursor-pointer"
                >
                  {num}
                </button>
              ))}
              <button
                type="button"
                onClick={handleCalcBackspace}
                className="h-14 sm:h-16 rounded-2xl bg-amber-600 hover:bg-amber-500 active:scale-95 border-2 border-amber-400 shadow-[0_8px_16px_rgba(0,0,0,0.45)] flex items-center justify-center text-base font-black text-white cursor-pointer"
              >
                ⌫ Borrar
              </button>

              {['4', '5', '6'].map((num) => (
                <button
                  key={num}
                  type="button"
                  onClick={() => handleCalcDigitPress(num)}
                  className="h-14 sm:h-16 rounded-2xl bg-[#1E293B] hover:bg-[#334155] active:scale-95 border-2 border-slate-500 shadow-[0_8px_16px_rgba(0,0,0,0.45)] flex items-center justify-center text-2xl sm:text-3xl font-black text-white cursor-pointer"
                >
                  {num}
                </button>
              ))}
              <button
                type="button"
                onClick={handleCalcClearMeasure}
                className="h-14 sm:h-16 rounded-2xl bg-red-700 hover:bg-red-600 active:scale-95 border-2 border-red-400 shadow-[0_8px_16px_rgba(0,0,0,0.45)] flex flex-col items-center justify-center text-xs sm:text-sm font-black text-white cursor-pointer"
              >
                <span>C Limpiar</span>
                <span className="text-[11px]">({calcActiveMeasure}cm)</span>
              </button>

              {['1', '2', '3'].map((num) => (
                <button
                  key={num}
                  type="button"
                  onClick={() => handleCalcDigitPress(num)}
                  className="h-14 sm:h-16 rounded-2xl bg-[#1E293B] hover:bg-[#334155] active:scale-95 border-2 border-slate-500 shadow-[0_8px_16px_rgba(0,0,0,0.45)] flex items-center justify-center text-2xl sm:text-3xl font-black text-white cursor-pointer"
                >
                  {num}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  const idx = FLOWER_COLORS.findIndex((c) => c.code === calcActiveColor);
                  const nextColor = FLOWER_COLORS[(idx + 1) % FLOWER_COLORS.length].code;
                  handleOpenCalculatorForColor(nextColor, calcActiveMeasure);
                }}
                className="h-14 sm:h-16 rounded-2xl bg-[#2563EB] hover:bg-[#1D4ED8] active:scale-95 border-2 border-[#60A5FA] shadow-[0_8px_16px_rgba(0,0,0,0.45)] flex flex-col items-center justify-center font-black text-white cursor-pointer"
              >
                <span className="text-xs sm:text-sm leading-tight">Siguiente Color</span>
                <span className="text-[11px] font-bold text-[#93C5FD]">Avanzar →</span>
              </button>

              <button
                type="button"
                onClick={() => handleCalcDigitPress('0')}
                className="col-span-2 h-14 sm:h-16 rounded-2xl bg-[#1E293B] hover:bg-[#334155] active:scale-95 border-2 border-slate-500 shadow-[0_8px_16px_rgba(0,0,0,0.45)] flex items-center justify-center text-2xl sm:text-3xl font-black text-white cursor-pointer"
              >
                0
              </button>
              <button
                type="button"
                onClick={() => handleCalcDigitPress('.')}
                className="h-14 sm:h-16 rounded-2xl bg-[#1E293B] hover:bg-[#334155] active:scale-95 border-2 border-slate-500 shadow-[0_8px_16px_rgba(0,0,0,0.45)] flex items-center justify-center text-2xl sm:text-3xl font-black text-white cursor-pointer"
              >
                .
              </button>
              <button
                type="button"
                onClick={() => setCalcActiveColor(null)}
                className="h-14 sm:h-16 rounded-2xl bg-[#15803D] hover:bg-[#166534] active:scale-95 border-2 border-[#4ADE80] shadow-[0_8px_16px_rgba(0,0,0,0.45)] flex flex-col items-center justify-center font-black text-white cursor-pointer"
              >
                <span className="text-sm sm:text-base leading-none">✔ LISTO</span>
                <span className="text-[11px] font-bold">Cerrar Teclado</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL FLOTANTE PARA ELEGIR PROVEEDOR (PASARON FLOR / OTROS / NUEVO)   */}
      {/* ===================================================================== */}
      {showSupplierModal && (
        <div
          style={{ zIndex: 99990 }}
          className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
        >
          <div className="bg-[#FAF9F6] border-4 border-[#1E293B] rounded-2xl max-w-3xl w-full max-h-[88vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="p-4 bg-[#1E293B] text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <Truck className="w-6 h-6 text-[#38BDF8]" />
                <div>
                  <h3 className="text-base sm:text-lg font-extrabold">
                    Seleccionar Proveedor que Llega al Muelle
                  </h3>
                  <p className="text-xs text-slate-300">
                    Arriba los proveedores que pasaron oferta hoy, abajo otros proveedores, o anota
                    uno nuevo
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowSupplierModal(false)}
                className="px-3.5 py-1.5 rounded-xl bg-slate-700 hover:bg-slate-600 text-white text-xs font-bold cursor-pointer"
              >
                Cerrar ✕
              </button>
            </div>

            <div className="p-3.5 bg-[#EEF2F6] border-b border-slate-300 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Buscar proveedor..."
                    value={supplierSearch}
                    onChange={(e) => setSupplierSearch(e.target.value)}
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-white border border-slate-300 text-sm font-semibold"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setShowNewSupplierForm((v) => !v)}
                  className="px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>{showNewSupplierForm ? 'Ocultar' : 'Anotar Nuevo Proveedor'}</span>
                </button>
              </div>

              {showNewSupplierForm && (
                <form
                  onSubmit={handleCreateSupplierInDock}
                  className="bg-white border-2 border-[#2563EB] rounded-xl p-3.5 space-y-2.5"
                >
                  <div className="text-xs font-extrabold text-[#1E293B]">
                    ➕ Registrar Nuevo Proveedor que acaba de llegar al Muelle:
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      required
                      placeholder="Nombre del proveedor..."
                      value={newSupName}
                      onChange={(e) => setNewSupName(e.target.value)}
                      className="px-3 py-2 rounded-lg border border-slate-300 text-sm font-semibold"
                    />
                    <select
                      value={newSupType}
                      onChange={(e) => setNewSupType(e.target.value as 'FIJO' | 'NO_FIJO')}
                      className="px-3 py-2 rounded-lg border border-slate-300 text-sm font-semibold"
                    >
                      <option value="NO_FIJO">NO FIJO / Eventual</option>
                      <option value="FIJO">FIJO</option>
                    </select>
                    <input
                      type="text"
                      placeholder="WhatsApp (59399...)"
                      value={newSupPhone}
                      onChange={(e) => setNewSupPhone(e.target.value)}
                      className="px-3 py-2 rounded-lg border border-slate-300 text-sm font-semibold"
                    />
                  </div>
                  <button
                    type="submit"
                    className="w-full py-2.5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white font-extrabold text-sm cursor-pointer"
                  >
                    Guardar Proveedor y Anotar su Flor
                  </button>
                </form>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-5">
              {/* 1. PROVEEDORES QUE PASARON FLOR HOY */}
              <div className="space-y-2">
                <div className="bg-[#DCFCE7] border border-[#86EFAC] px-3.5 py-2 rounded-xl font-extrabold text-xs sm:text-sm text-[#166534]">
                  1. PROVEEDORES QUE PASARON OFERTA HOY ({suppliersWhoPassedFlower.length})
                </div>
                {suppliersWhoPassedFlower.length === 0 ? (
                  <p className="text-xs text-slate-500 italic p-2">
                    Ningún proveedor ha pasado oferta previa hoy.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {suppliersWhoPassedFlower.map((item) => (
                      <button
                        key={item.supplier.id}
                        type="button"
                        onClick={() => handleSelectSupplierFromModal(item.supplier, true)}
                        className="text-left p-3 rounded-xl bg-white hover:bg-[#F0FDF4] border-2 border-[#15803D] flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <div>
                          <div className="font-extrabold text-sm text-[#1E293B]">
                            {item.supplier.name}
                          </div>
                          <div className="text-xs text-slate-600">
                            Ofreció: {item.totalAnnouncedBunches} bonches
                          </div>
                        </div>
                        <span className="px-2.5 py-1 rounded-lg bg-[#15803D] text-white text-xs font-extrabold">
                          Recibir →
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* 2. OTROS PROVEEDORES (SIN AVISO PREVIO) */}
              <div className="space-y-2">
                <div className="bg-[#DBEAFE] border border-[#93C5FD] px-3.5 py-2 rounded-xl font-extrabold text-xs sm:text-sm text-[#1E40AF]">
                  2. OTROS PROVEEDORES (Si llegan a dejar flor sin haber avisado antes) (
                  {otherSuppliers.length})
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {otherSuppliers.map((sup) => (
                    <button
                      key={sup.id}
                      type="button"
                      onClick={() => handleSelectSupplierFromModal(sup, false)}
                      className="text-left p-3 rounded-xl bg-white hover:bg-[#EFF6FF] border border-slate-300 hover:border-[#2563EB] flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <div>
                        <div className="font-bold text-sm text-[#1E293B]">{sup.name}</div>
                        <div className="text-xs text-slate-500">
                          {sup.code} · {sup.supplier_type}
                        </div>
                      </div>
                      <span className="px-2.5 py-1 rounded-lg bg-[#DBEAFE] text-[#1E40AF] text-xs font-extrabold">
                        Recibir →
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* BARRA SUPERIOR COMPACTA: PROVEEDOR EN MUELLE + GUARDAR LLEGADA        */}
      {/* ===================================================================== */}
      <div className="bg-[#FAF9F6] border-2 border-[#1E293B] rounded-xl p-2.5 shadow-xs flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded bg-[#1E293B] text-white">
            RECEPCIÓN MUELLE (SOLO LO QUE VA LLEGANDO)
          </span>
          <h3 className="text-base sm:text-lg font-extrabold text-[#1E293B]">
            {activeSupplier ? activeSupplier.name : 'Selecciona un Proveedor'}
          </h3>
          {activeSupplierLots.length > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-[#DCFCE7] text-[#166534] border border-[#86EFAC] text-xs font-extrabold">
              Ofreció hoy: {activeSupplierLots.reduce((a, l) => a + l.total_bunches, 0)} bch
            </span>
          )}
          <span className="px-2.5 py-0.5 rounded-lg bg-emerald-50 border border-emerald-300 text-xs font-extrabold text-[#15803D] tabular-nums">
            Llegando ahora: {dockDraftSummary.totalBunches} bch ({dockDraftSummary.totalStems}{' '}
            tallos)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowSupplierModal(true)}
            className="px-3 py-1.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-extrabold text-xs flex items-center gap-1.5 shadow-xs cursor-pointer"
          >
            <Truck className="w-3.5 h-3.5" />
            <span>Cambiar / Nuevo Proveedor</span>
          </button>

          {dockActionTab === 'RECIBIR_FLOR' && activeSupplier && (
            <>
              <button
                type="button"
                onClick={handleSaveFlowerReceivedAtDock}
                className="px-3.5 py-1.5 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white font-extrabold text-xs shadow-xs cursor-pointer"
              >
                ✅ Guardar Llegada en Muelle
              </button>
              <button
                type="button"
                onClick={() => setDockQuantities({})}
                className="px-2.5 py-1.5 rounded-xl bg-white border border-slate-300 text-slate-700 font-bold text-xs cursor-pointer"
              >
                Limpiar
              </button>
              <button
                type="button"
                onClick={() => setDockActionTab('INCIDENCIA')}
                className="px-2.5 py-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 text-xs font-extrabold cursor-pointer"
              >
                ⚠️ Devoluciones
              </button>
            </>
          )}
        </div>
      </div>

      {/* ===================================================================== */}
      {/* CUADRÍCULA COMPACTA DE LOS 14 COLORES (VISIBLE COMPLETA SIN BAJAR)     */}
      {/* ===================================================================== */}
      {dockActionTab === 'RECIBIR_FLOR' && activeSupplier && (
        <div className="bg-[#FAF9F6] border border-slate-300 rounded-xl p-3 shadow-xs space-y-2">
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2">
            {FLOWER_COLORS.map((c) => {
              const b60 = dockQuantities[c.code]?.['60'] ?? 0;
              const b65 = dockQuantities[c.code]?.['65'] ?? 0;
              const b70 = dockQuantities[c.code]?.['70'] ?? 0;
              const totalBch = Number((b60 + b65 + b70).toFixed(1));
              const totalStems = Math.round(totalBch * STEMS_PER_BUNCH);
              const isCalcOpenOnThis = calcActiveColor === c.code;

              return (
                <div
                  key={c.code}
                  onClick={() => handleOpenCalculatorForColor(c.code, '70')}
                  style={{
                    backgroundColor: c.softBg,
                    borderColor: isCalcOpenOnThis ? '#2563EB' : c.borderColor,
                  }}
                  className={`rounded-xl border-2 p-2 flex flex-col justify-between transition-all shadow-2xs cursor-pointer hover:scale-101 ${
                    isCalcOpenOnThis ? 'ring-2 ring-[#2563EB]' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 mb-1.5">
                    <span
                      style={{ color: c.textColor }}
                      className="font-extrabold text-xs tracking-tight truncate"
                    >
                      {c.label}
                    </span>
                    {totalBch > 0 && (
                      <span className="text-[10px] font-black bg-[#15803D] text-white px-1.5 py-0.5 rounded tabular-nums shrink-0">
                        {totalBch} bch
                      </span>
                    )}
                  </div>

                  {/* Las 3 medidas (60, 65 y 70 cm) dentro de cada tarjeta */}
                  <div className="grid grid-cols-3 gap-1 text-center">
                    {(['60', '65', '70'] as StemMeasure[]).map((m) => {
                      const bVal = dockQuantities[c.code]?.[m] ?? 0;
                      return (
                        <button
                          key={m}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenCalculatorForColor(c.code, m);
                          }}
                          className={`py-1 px-0.5 rounded-lg border text-xs font-extrabold tabular-nums cursor-pointer ${
                            bVal > 0
                              ? 'bg-[#15803D] text-white border-[#166534]'
                              : 'bg-white/95 text-slate-600 border-slate-300 hover:border-[#2563EB]'
                          }`}
                        >
                          <div className="text-[9px] uppercase opacity-80">{m}cm</div>
                          <div>{bVal}</div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-1 text-[10px] font-bold text-slate-700 text-center tabular-nums">
                    {totalBch > 0 ? `${totalStems} tallos` : '60 / 65 / 70 cm'}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODO 2: REGISTRAR DEVOLUCIÓN O INCIDENCIA EN MUELLE                    */}
      {/* ===================================================================== */}
      {dockActionTab === 'INCIDENCIA' && activeSupplier && (
        <div className="bg-[#FAF9F6] border-2 border-amber-600 rounded-xl p-4 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-amber-700" />
              Descontar Bonches por Devolución o Mal Estado — {activeSupplier.name}
            </h3>
            <button
              type="button"
              onClick={() => setDockActionTab('RECIBIR_FLOR')}
              className="px-3.5 py-1.5 rounded-xl bg-[#2563EB] text-white text-xs font-extrabold cursor-pointer"
            >
              ← Volver a Recepción de Colores
            </button>
          </div>

          <form
            onSubmit={handleRegisterVerification}
            className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
          >
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Causal en Muelle:
              </label>
              <select
                value={incidenceType}
                onChange={(e) => setIncidenceType(e.target.value as typeof incidenceType)}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white text-sm font-bold"
              >
                {[
                  'Gusano',
                  'Hojas secas',
                  'Tallos delgados',
                  'Deshidratado',
                  'Enfermedades',
                  'Devoluciones',
                  'Novedad',
                ].map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Color:</label>
                <select
                  value={incidenceColor}
                  onChange={(e) => setIncidenceColor(e.target.value as FlowerColorCode)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-xl bg-white text-sm font-bold"
                >
                  {FLOWER_COLORS.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Porte:</label>
                <select
                  value={incidenceMeasure}
                  onChange={(e) => setIncidenceMeasure(e.target.value as StemMeasure)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-xl bg-white text-sm font-bold"
                >
                  <option value="70">70 cm</option>
                  <option value="65">65 cm</option>
                  <option value="60">60 cm</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Bonches Devueltos:
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setAffectedBunches((b) => Math.max(1, b - 1))}
                  className="px-3 py-2 rounded-xl bg-white border border-slate-300 font-extrabold text-sm cursor-pointer"
                >
                  −
                </button>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={affectedBunches}
                  onChange={(e) => setAffectedBunches(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full px-2 py-2 border border-slate-300 rounded-xl bg-white text-center text-sm font-extrabold office-num"
                />
                <button
                  type="button"
                  onClick={() => setAffectedBunches((b) => b + 1)}
                  className="px-3 py-2 rounded-xl bg-amber-600 text-white font-extrabold text-sm cursor-pointer"
                >
                  +
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isLocked}
              className="px-4 py-2.5 rounded-xl bg-amber-700 hover:bg-amber-800 text-white font-extrabold text-xs sm:text-sm cursor-pointer"
            >
              Registrar Descuento
            </button>
          </form>
        </div>
      )}

      {/* ===================================================================== */}
      {/* RESUMEN COMPACTO DE LO QUE HA IDO LLEGANDO AL MUELLE HOY              */}
      {/* ===================================================================== */}
      <div className="bg-[#FAF9F6] border border-slate-300 rounded-xl p-3 shadow-xs">
        <div className="flex items-center justify-between mb-2">
          <h4 className="font-extrabold text-xs sm:text-sm text-slate-900 uppercase tracking-wider">
            Llegadas y Verificaciones Registradas en Muelle ({verifications.length})
          </h4>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 max-h-[180px] overflow-y-auto">
          {verifications.map((v) => {
            const sup = suppliers.find((s) => s.id === v.supplier_id);
            const isCleanOk = v.affected_bunches_total === 0;
            return (
              <div
                key={v.id}
                className="bg-white border border-slate-300 rounded-lg p-2.5 flex justify-between items-center gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 truncate">
                    {sup?.name ?? 'Proveedor'} ({v.operation_date})
                  </div>
                  <p className="text-[11px] text-slate-600 truncate">{v.return_notes}</p>
                </div>
                <div className="text-right shrink-0">
                  <span
                    className={`font-extrabold px-2 py-0.5 rounded text-[11px] ${
                      isCleanOk
                        ? 'bg-[#DCFCE7] text-[#166534]'
                        : 'bg-red-100 text-red-800'
                    }`}
                  >
                    {isCleanOk
                      ? '✔ Recibido'
                      : `-$${Math.abs(v.debt_credit_amount).toFixed(2)}`}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
   MÓDULO 7: PRECIOS POR PERÍODO Y TEMPORADA (PAGO POR BONCHE)
   ============================================================================ */
export function PricePeriodsModule({
  periods,
  onTogglePeriod,
  onUpdatePeriodMeasurePrice,
}: {
  periods: SpecialPricePeriodRecord[];
  onTogglePeriod: (id: string) => void;
  onUpdatePeriodMeasurePrice: (id: string, measure: StemMeasure, price: number) => void;
}) {
  return (
    <div className="space-y-6">
      <div className="bg-[#FAF9F6] border border-slate-300 rounded-xl p-6 shadow-sm">
        <h3 className="text-xl font-bold text-slate-900 mb-2 flex items-center gap-2">
          <Calendar className="w-6 h-6 text-teal-700" />
          Temporadas Pico y Tarifas Especiales por Bonche (60 cm / 65 cm / 70 cm)
        </h3>
        <p className="text-base text-slate-700 mb-5">
          Al activar una temporada especial, el motor de liquidación prioriza automáticamente sus
          tarifas por bonche ($/bonche) sobre el tarifario regular de finca.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {periods.map((p) => (
            <div
              key={p.id}
              className={`rounded-xl border-2 p-5 transition-colors ${
                p.is_active
                  ? 'bg-teal-50/70 border-teal-700'
                  : 'bg-white border-slate-300'
              }`}
            >
              <div className="flex justify-between items-start gap-3 mb-4">
                <div>
                  <h4 className="text-lg font-bold text-slate-900">{p.name}</h4>
                  <p className="text-sm text-slate-600 font-medium">
                    Vigencia: {p.start_date} hasta {p.end_date}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onTogglePeriod(p.id)}
                  className={`px-4 py-1.5 rounded-lg font-bold text-sm cursor-pointer ${
                    p.is_active
                      ? 'bg-teal-700 text-white'
                      : 'bg-slate-200 text-slate-800 hover:bg-slate-300'
                  }`}
                >
                  {p.is_active ? 'TEMPORADA ACTIVA' : 'Activar Temporada'}
                </button>
              </div>

              <div className="grid grid-cols-3 gap-3">
                {(['60', '65', '70'] as StemMeasure[]).map((m) => (
                  <div
                    key={m}
                    className="bg-[#FAF9F6] border border-slate-300 rounded-lg p-3 text-center"
                  >
                    <div className="text-sm font-bold text-slate-700 mb-1">
                      Bonche {m} cm ($/bch)
                    </div>
                    <div className="inline-flex items-center bg-white border border-slate-300 rounded px-2 py-1">
                      <span className="text-slate-600 font-bold mr-1">$</span>
                      <input
                        type="number"
                        step="0.01"
                        value={p.price_per_measure_json?.[m] ?? 0.45}
                        onChange={(e) =>
                          onUpdatePeriodMeasurePrice(p.id, m, Number(e.target.value))
                        }
                        className="w-16 text-right font-bold office-num text-slate-900 focus:outline-none"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
   MÓDULO 8: AUDITORÍA INMUTABLE, TRAZABILIDAD Y COPIAS DE SEGURIDAD SEMANALES
   ============================================================================ */
export function BackupsAndAuditModule({
  auditLogs,
  onExportBackupJson,
  onImportBackupJson,
  onUploadCompressedBackup,
  onResetDailyMovements,
  onNotify,
}: {
  auditLogs: AuditLogRecord[];
  onExportBackupJson: () => void;
  onImportBackupJson: (file: File) => void;
  onUploadCompressedBackup?: () => Promise<void>;
  onResetDailyMovements: () => void;
  onNotify: (msg: string) => void;
}) {
  const [subTab, setSubTab] = useState<'AUDIT' | 'BACKUPS'>('AUDIT');
  const [moduleFilter, setModuleFilter] = useState<string>('ALL');
  const [confirmReset, setConfirmReset] = useState(false);
  const [uploadingCloud, setUploadingCloud] = useState(false);

  const filteredLogs = auditLogs.filter(
    (l) => moduleFilter === 'ALL' || l.module === moduleFilter
  );

  const exportAuditCsv = () => {
    const headers = ['ID', 'Fecha_Hora', 'Modulo', 'Operador', 'Correo', 'Accion'];
    const rows = filteredLogs.map((l) => [
      l.id,
      l.created_at,
      l.module,
      `"${l.operator_name.replace(/"/g, '""')}"`,
      l.operator_email,
      `"${l.action.replace(/"/g, '""')}"`,
    ]);
    const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `auditoria_florcoord_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    onNotify('Bitácora de auditoría exportada en formato CSV (Excel UTF-8 BOM).');
  };

  return (
    <div className="space-y-6">
      <div className="bg-[#FAF9F6] border border-slate-300 rounded-xl p-4 flex flex-wrap justify-between items-center gap-3">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setSubTab('AUDIT')}
            className={`px-4 py-2 rounded-lg font-semibold text-base cursor-pointer ${
              subTab === 'AUDIT'
                ? 'bg-teal-700 text-white'
                : 'bg-slate-200 text-slate-800'
            }`}
          >
            Pestaña 1: Bitácora de Auditoría Inmutable ({auditLogs.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('BACKUPS')}
            className={`px-4 py-2 rounded-lg font-semibold text-base cursor-pointer ${
              subTab === 'BACKUPS'
                ? 'bg-teal-700 text-white'
                : 'bg-slate-200 text-slate-800'
            }`}
          >
            Pestaña 2: Copias de Seguridad Semanales (/backups/)
          </button>
        </div>

        {subTab === 'AUDIT' && (
          <div className="flex items-center gap-3">
            <select
              value={moduleFilter}
              onChange={(e) => setModuleFilter(e.target.value)}
              className="px-3 py-2 border border-slate-300 rounded-lg bg-white text-base font-medium"
            >
              <option value="ALL">Todos los Módulos</option>
              {[
                'CLIENTES',
                'PROVEEDORES',
                'RECEPCIÓN',
                'COORDINACIÓN',
                'PEDIDOS_CLIENTES',
                'PRECIOS',
                'SISTEMA',
                'AUTH',
              ].map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={exportAuditCsv}
              className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-900 text-white font-semibold text-base flex items-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4" /> Exportar Auditoría CSV
            </button>
          </div>
        )}
      </div>

      {subTab === 'AUDIT' ? (
        <div className="bg-[#FAF9F6] border border-slate-300 rounded-xl shadow-sm overflow-x-auto">
          <table className="w-full border-collapse text-base">
            <thead>
              <tr className="bg-slate-200/80 border-b border-slate-300 text-slate-900">
                <th className="px-4 py-3 text-left">Fecha / Hora</th>
                <th className="px-4 py-3 text-left">Módulo</th>
                <th className="px-4 py-3 text-left">Operador</th>
                <th className="px-4 py-3 text-left">Acción Registrada</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-300">
              {filteredLogs.map((log) => (
                <tr key={log.id} className="hover:bg-white">
                  <td className="px-4 py-2.5 office-num text-slate-700">
                    {new Date(log.created_at).toLocaleString('es-EC')}
                  </td>
                  <td className="px-4 py-2.5">
                    <span className="px-2.5 py-0.5 rounded bg-slate-200 text-slate-800 font-bold text-xs">
                      {log.module}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 font-semibold text-slate-900">
                    {log.operator_name}
                  </td>
                  <td className="px-4 py-2.5 text-slate-800">{log.action}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="bg-[#FAF9F6] border border-slate-300 rounded-xl p-6 shadow-sm space-y-6">
          <div className="flex flex-wrap justify-between items-center gap-4">
            <div>
              <h4 className="text-xl font-bold text-slate-900">
                Respaldo Semanal Automático y Restauración JSON
              </h4>
              <p className="text-base text-slate-700">
                Carpeta activa:{' '}
                <code className="bg-slate-200 px-2 py-0.5 rounded font-semibold">
                  /backups/2026-W43_LUN_DOM/
                </code>
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={onExportBackupJson}
                className="px-4 py-2.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold text-base flex items-center gap-2 cursor-pointer"
              >
                <Download className="w-5 h-5" /> Descargar Respaldo .JSON
              </button>

              {onUploadCompressedBackup && (
                <button
                  type="button"
                  disabled={uploadingCloud}
                  onClick={async () => {
                    setUploadingCloud(true);
                    try {
                      await onUploadCompressedBackup();
                    } finally {
                      setUploadingCloud(false);
                    }
                  }}
                  className="px-4 py-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-semibold text-base flex items-center gap-2 cursor-pointer"
                >
                  <Upload className="w-5 h-5" />{' '}
                  {uploadingCloud ? 'Comprimiendo y subiendo…' : 'Guardar Copia Comprimida en Nube'}
                </button>
              )}

              <label className="px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white font-semibold text-base flex items-center gap-2 cursor-pointer">
                <Upload className="w-5 h-5" /> Restaurar desde .JSON
                <input
                  type="file"
                  accept=".json"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onImportBackupJson(f);
                  }}
                />
              </label>
            </div>
          </div>

          <div className="border-t border-slate-300 pt-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h5 className="font-bold text-slate-900 text-base">
                Limpiar Movimientos del Día (Conservar Proveedores y Clientes de tu Finca)
              </h5>
              <p className="text-sm text-slate-600">
                Reinicia las ofertas recibidas hoy y las verificaciones físicas sin borrar tus
                clientes ni proveedores.
              </p>
            </div>
            {!confirmReset ? (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="px-4 py-2 rounded-lg border border-red-300 bg-red-50 text-red-800 font-semibold text-base flex items-center gap-2 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" /> Limpiar Movimientos del Día
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onResetDailyMovements();
                    setConfirmReset(false);
                  }}
                  className="px-4 py-2 rounded-lg bg-red-700 text-white font-bold text-base cursor-pointer"
                >
                  Confirmar Limpieza Ahora
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="px-3 py-2 rounded-lg bg-slate-200 text-slate-800 font-semibold text-base cursor-pointer"
                >
                  Cancelar
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
   MÓDULO 9: PANEL ADMINISTRADOR, CONFIGURACIÓN DE FINCA Y NUBE SUPABASE
   ============================================================================ */
export function AdminPanelModule({
  company,
  onUpdateCompany,
  realtimeStatus,
  onSyncToSupabaseCloud,
  onSaveCompanyToDb,
  onApplyTelegramMessage,
  onSendCoordinationToSuppliers,
  onNotify,
}: {
  company: CompanyConfig;
  onUpdateCompany: (c: CompanyConfig) => void;
  realtimeStatus: string;
  onSyncToSupabaseCloud: () => Promise<void>;
  onSaveCompanyToDb?: () => Promise<void>;
  onApplyTelegramMessage?: (msg: TelegramMessageRow) => Promise<boolean>;
  onSendCoordinationToSuppliers?: (links: TelegramLinkRow[]) => Promise<number>;
  onNotify: (msg: string) => void;
}) {
  const [isSyncing, setIsSyncing] = useState(false);

  const handleCloudSync = async () => {
    setIsSyncing(true);
    try {
      await onSyncToSupabaseCloud();
    } finally {
      setIsSyncing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-[#FAF9F6] border border-slate-300 rounded-xl p-6 shadow-sm">
        <div className="flex flex-wrap justify-between items-center gap-4 mb-6">
          <div>
            <h3 className="text-xl font-bold text-slate-900 flex items-center gap-2">
              <Building2 className="w-6 h-6 text-teal-700" />
              Configuración Institucional de tu Finca & Nube Supabase Multi-Finca
            </h3>
            <p className="text-base text-slate-700">
              Proyecto Conectado:{' '}
              <code className="bg-slate-200 px-2 py-0.5 rounded font-semibold">
                https://yggbhjfxjrrwtvunxxei.supabase.co
              </code>{' '}
              | Estado Canal Realtime: <strong>{realtimeStatus}</strong>
            </p>
          </div>

          <button
            type="button"
            onClick={handleCloudSync}
            disabled={isSyncing}
            className="px-5 py-2.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold text-base flex items-center gap-2 shadow-sm cursor-pointer"
          >
            <Database className="w-5 h-5" />
            {isSyncing
              ? 'Sincronizando con Supabase PostgreSQL...'
              : 'Sincronizar Todo con Supabase Cloud'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-bold text-slate-700 mb-1">
              Nombre Oficial de tu Finca / Exportadora:
            </label>
            <input
              type="text"
              value={company.companyName}
              onChange={(e) => onUpdateCompany({ ...company, companyName: e.target.value })}
              className="w-full px-3.5 py-2 border border-slate-300 rounded-lg bg-white text-base font-semibold"
            />
          </div>
          <div>
            <label className="block text-sm font-bold text-slate-700 mb-1">
              Propietario / Gerente General:
            </label>
            <input
              type="text"
              value={company.ownerName}
              onChange={(e) => onUpdateCompany({ ...company, ownerName: e.target.value })}
              className="w-full px-3.5 py-2 border border-slate-300 rounded-lg bg-white text-base font-semibold"
            />
          </div>
          <div>
            <label className="block text-sm font-bold text-slate-700 mb-1">RUC Oficial:</label>
            <input
              type="text"
              value={company.ruc}
              onChange={(e) => onUpdateCompany({ ...company, ruc: e.target.value })}
              className="w-full px-3.5 py-2 border border-slate-300 rounded-lg bg-white text-base font-semibold office-num"
            />
          </div>
          <div>
            <label className="block text-sm font-bold text-slate-700 mb-1">
              Teléfono / WhatsApp Corporativo:
            </label>
            <input
              type="text"
              value={company.phone}
              onChange={(e) => onUpdateCompany({ ...company, phone: e.target.value })}
              className="w-full px-3.5 py-2 border border-slate-300 rounded-lg bg-white text-base font-semibold office-num"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-sm font-bold text-slate-700 mb-1">
              Planta Poscosecha / Ubicación:
            </label>
            <input
              type="text"
              value={company.location}
              onChange={(e) => onUpdateCompany({ ...company, location: e.target.value })}
              className="w-full px-3.5 py-2 border border-slate-300 rounded-lg bg-white text-base font-semibold"
            />
          </div>
        </div>

        <div className="mt-5 pt-4 border-t border-slate-300 flex items-center justify-between">
          <div className="flex items-center gap-2 text-emerald-800 font-semibold text-base">
            <ShieldCheck className="w-5 h-5" />
            Aislamiento Multi-Finca RLS activo: cada finca autenticada tiene sus propios proveedores y clientes.
          </div>
          <button
            type="button"
            onClick={async () => {
              if (onSaveCompanyToDb) {
                await onSaveCompanyToDb();
              } else {
                onNotify('Datos institucionales guardados correctamente.');
              }
            }}
            className="px-4 py-2 rounded-lg bg-slate-800 text-white font-semibold text-base cursor-pointer"
          >
            Guardar Configuración de la Finca
          </button>
        </div>
      </div>

      <TelegramBotModule
        onNotify={onNotify}
        onApplyMessageToErp={onApplyTelegramMessage}
        onSendCoordinationToSuppliers={onSendCoordinationToSuppliers}
      />
    </div>
  );
}
