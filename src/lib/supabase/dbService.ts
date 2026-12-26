import { supabase, isSupabaseConfigured } from './client';
import {
  DEFAULT_BOX_PRESETS,
  FLOWER_COLORS,
  type CustomerRecord,
  type SupplierRecord,
  type FlowerLotRecord,
  type PhysicalVerificationRecord,
  type SpecialPricePeriodRecord,
  type BoxTypePreset,
  type FlowerColorCode,
  type StemMeasure,
  type CustomerPreferredMeasure,
  type PresentationType,
  type OrderStatus,
  type SupplierType,
  type LotQualityStatus,
} from '../../types/florcoord';
import { generateValidUuid, isValidUuid } from '../../data/initialCatalogs';
import type { CompanyConfig } from '../../components/DocumentsA4Module';
import { getIsoWeekInfo, type CoordinationEngineResult } from '../coordinationEngine';

export interface FincaWorkspaceData {
  company: CompanyConfig;
  boxPresets: BoxTypePreset[];
  suppliers: SupplierRecord[];
  customers: CustomerRecord[];
  lots: FlowerLotRecord[];
  verifications: PhysicalVerificationRecord[];
  specialPeriods: SpecialPricePeriodRecord[];
}

export function normalizeUuid(id: string | undefined): string {
  if (id && isValidUuid(id)) return id;
  return generateValidUuid();
}

/**
 * Mapea una fila cruda de `public.clientes` (compatible con columnas en bonches o tallos heredados)
 */
export function mapDbRowToCustomer(row: Record<string, unknown>): CustomerRecord {
  const bunchesPerBox = Number(
    row.bunches_per_box ?? row.stems_per_box ?? 18
  );
  const rawDemand =
    (row.demand_by_color_bunches as Record<string, number> | undefined) ??
    (row.demand_by_color_stems as Record<string, number> | undefined) ??
    {};

  const demandByColor: Partial<Record<FlowerColorCode, number>> = {};
  for (const [k, v] of Object.entries(rawDemand)) {
    const num = Number(v);
    if (!Number.isNaN(num) && num >= 0) {
      demandByColor[k as FlowerColorCode] = num;
    }
  }

  return {
    id: String(row.id),
    user_id: String(row.user_id),
    code: String(row.code ?? 'CLI-001'),
    name: String(row.name ?? 'CLIENTE'),
    order_status: (row.order_status as OrderStatus) ?? 'HOY',
    is_today_order: Boolean(row.is_today_order ?? true),
    is_fixed_order: Boolean(row.is_fixed_order ?? false),
    fixed_days: Array.isArray(row.fixed_days) ? (row.fixed_days as string[]) : [],
    box_type_id: String(row.box_type_id ?? 'HB'),
    bunches_per_box: bunchesPerBox > 0 ? bunchesPerBox : 18,
    preferred_measure: (row.preferred_measure as CustomerPreferredMeasure) ?? '70',
    presentation:
      (row.presentation as PresentationType) ?? 'EMPAPELADO_PAPEL_CAPUCHON',
    demand_by_color_bunches: demandByColor,
    packing_notes: String(row.packing_notes ?? ''),
    priority_level: Number(row.priority_level ?? 1),
    updated_at: String(row.updated_at ?? new Date().toISOString()),
  };
}

/**
 * Mapea una fila cruda de `public.proveedores`
 */
export function mapDbRowToSupplier(row: Record<string, unknown>): SupplierRecord {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    code: String(row.code ?? 'PRV-001'),
    name: String(row.name ?? 'PROVEEDOR'),
    supplier_type: (row.supplier_type as SupplierType) ?? 'FIJO',
    fixed_days: Array.isArray(row.fixed_days) ? (row.fixed_days as string[]) : [],
    price_per_measure_json:
      (row.price_per_measure_json as Partial<Record<StemMeasure, number>>) ?? {
        '60': 0.38,
        '65': 0.42,
        '70': 0.46,
      },
    price_per_color_json:
      (row.price_per_color_json as Partial<Record<FlowerColorCode, number>>) ?? {},
    default_price: Number(row.default_price ?? 0.46),
    enabled_colors: Array.isArray(row.enabled_colors)
      ? (row.enabled_colors as FlowerColorCode[])
      : FLOWER_COLORS.map((c) => c.code),
    phone_whatsapp: String(row.phone_whatsapp ?? ''),
    manager_name: String(row.manager_name ?? ''),
    notes: String(row.notes ?? ''),
    is_active: Boolean(row.is_active ?? true),
    updated_at: String(row.updated_at ?? new Date().toISOString()),
  };
}

/**
 * Mapea una fila cruda de `public.recepciones_lotes`
 */
export function mapDbRowToLot(row: Record<string, unknown>): FlowerLotRecord {
  const totalBunches = Number(row.total_bunches ?? row.total_stems ?? 0);
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    operation_date: String(row.operation_date ?? new Date().toISOString().slice(0, 10)),
    supplier_id: String(row.supplier_id),
    is_additional: Boolean(row.is_additional ?? false),
    quality_status: (row.quality_status as LotQualityStatus) ?? 'EXCELENTE',
    quantities_by_measure_json:
      (row.quantities_by_measure_json as FlowerLotRecord['quantities_by_measure_json']) ?? {},
    total_bunches: totalBunches,
    estimated_amount_usd: Number(row.estimated_amount_usd ?? 0),
    notes: String(row.notes ?? ''),
    created_at: String(row.created_at ?? new Date().toISOString()),
    updated_at: String(row.updated_at ?? new Date().toISOString()),
  };
}

/**
 * Mapea una fila cruda de `public.verificaciones_fisicas`
 */
export function mapDbRowToVerification(
  row: Record<string, unknown>
): PhysicalVerificationRecord {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    operation_date: String(row.operation_date ?? new Date().toISOString().slice(0, 10)),
    lot_id: String(row.lot_id),
    supplier_id: String(row.supplier_id),
    physical_bunches_by_measure_json:
      (row.physical_bunches_by_measure_json as PhysicalVerificationRecord['physical_bunches_by_measure_json']) ??
      (row.physical_stems_by_measure_json as PhysicalVerificationRecord['physical_bunches_by_measure_json']) ??
      {},
    incidences_json: Array.isArray(row.incidences_json)
      ? (row.incidences_json as PhysicalVerificationRecord['incidences_json'])
      : [],
    affected_bunches_total: Number(
      row.affected_bunches_total ?? row.affected_stems_total ?? 0
    ),
    bunch_difference: Number(row.bunch_difference ?? row.stem_difference ?? 0),
    debt_credit_amount: Number(row.debt_credit_amount ?? 0),
    return_notes: String(row.return_notes ?? ''),
    verified_at: String(row.verified_at ?? new Date().toISOString()),
    updated_at: String(row.updated_at ?? new Date().toISOString()),
  };
}

/**
 * Garantiza que el usuario autenticado tenga su registro en `user_roles` y `configuracion_estado`
 */
export async function ensureAuthenticatedFincaProfile(params: {
  userId: string;
  email: string;
  companyName?: string;
  ownerName?: string;
}): Promise<void> {
  if (!isSupabaseConfigured) return;

  const { userId, email, companyName, ownerName } = params;

  try {
    await supabase.from('user_roles').upsert(
      {
        user_id: userId,
        email,
        full_name: ownerName || companyName || email,
        role: 'admin',
        is_active: true,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' }
    );
  } catch {
    // Si user_roles ya existe o tiene trigger automático, continúa sin bloquear
  }
}

/**
 * Carga todos los datos propios de la finca autenticada (`user_id`) desde Supabase
 */
export async function fetchFincaWorkspaceFromSupabase(
  userId: string
): Promise<FincaWorkspaceData | null> {
  if (!isSupabaseConfigured || !isValidUuid(userId)) return null;

  const [
    configRes,
    suppliersRes,
    customersRes,
    lotsRes,
    verificationsRes,
    periodsRes,
  ] = await Promise.all([
    supabase.from('configuracion_estado').select('*').eq('user_id', userId).maybeSingle(),
    supabase
      .from('proveedores')
      .select('*')
      .eq('user_id', userId)
      .order('code', { ascending: true }),
    supabase
      .from('clientes')
      .select('*')
      .eq('user_id', userId)
      .order('code', { ascending: true }),
    supabase
      .from('recepciones_lotes')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false }),
    supabase
      .from('verificaciones_fisicas')
      .select('*')
      .eq('user_id', userId)
      .order('verified_at', { ascending: false }),
    supabase
      .from('periodos_precios')
      .select('*')
      .eq('user_id', userId)
      .order('start_date', { ascending: true }),
  ]);

  const cfgRow = configRes.data as Record<string, unknown> | null;
  const rawName = String(cfgRow?.company_name ?? '').trim();
  const isGenericName =
    !rawName ||
    rawName === 'MI FINCA EXPORT S.A.' ||
    rawName === 'FLORELI COORDINACIÓN (MODO DEMO)';
  const company: CompanyConfig = {
    companyName: isGenericName ? 'FINCA EMILIA FLOWER' : rawName,
    ownerName: String(cfgRow?.owner_name ?? 'Administración General'),
    ruc: String(cfgRow?.ruc ?? '1790000000001'),
    phone: String(cfgRow?.phone ?? '+593 99 000 0000'),
    location: String(cfgRow?.location ?? 'Tabacundo - Cayambe, Ecuador'),
  };

  const boxPresets: BoxTypePreset[] = Array.isArray(cfgRow?.box_presets_json)
    ? (cfgRow.box_presets_json as Array<Record<string, unknown>>).map((b) => ({
        id: String(b.id),
        name: String(b.name),
        bunchesPerBox: Number(b.bunchesPerBox ?? b.stemsPerBox ?? 18),
      }))
    : DEFAULT_BOX_PRESETS;

  const suppliers = (suppliersRes.data ?? []).map((r) =>
    mapDbRowToSupplier(r as Record<string, unknown>)
  );
  const customers = (customersRes.data ?? []).map((r) =>
    mapDbRowToCustomer(r as Record<string, unknown>)
  );
  const lots = (lotsRes.data ?? []).map((r) =>
    mapDbRowToLot(r as Record<string, unknown>)
  );
  const verifications = (verificationsRes.data ?? []).map((r) =>
    mapDbRowToVerification(r as Record<string, unknown>)
  );
  const specialPeriods: SpecialPricePeriodRecord[] = (periodsRes.data ?? []).map(
    (r: Record<string, unknown>) => ({
      id: String(r.id),
      user_id: String(r.user_id),
      name: String(r.name),
      start_date: String(r.start_date),
      end_date: String(r.end_date),
      is_active: Boolean(r.is_active),
      price_per_measure_json:
        (r.price_per_measure_json as Partial<Record<StemMeasure, number>>) ?? {
          '60': 0.45,
          '65': 0.5,
          '70': 0.55,
        },
      unit_prices_by_color_json:
        (r.unit_prices_by_color_json as Partial<Record<FlowerColorCode, number>>) ?? {},
      default_price: Number(r.default_price ?? 0.5),
      updated_at: String(r.updated_at ?? new Date().toISOString()),
    })
  );

  return {
    company,
    boxPresets,
    suppliers,
    customers,
    lots,
    verifications,
    specialPeriods,
  };
}

/**
 * Guarda o actualiza un Cliente y su pedido en `public.clientes` (compatible con esquema nuevo y legado)
 */
export async function upsertCustomerInSupabase(
  customer: CustomerRecord,
  userId: string
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !isValidUuid(userId)) {
    return { ok: false, error: 'Modo local (sin sesión Supabase activa)' };
  }

  const validId = normalizeUuid(customer.id);
  const payloadNew = {
    id: validId,
    user_id: userId,
    code: customer.code,
    name: customer.name,
    order_status: customer.order_status,
    is_today_order: customer.is_today_order,
    is_fixed_order: customer.is_fixed_order,
    fixed_days: customer.fixed_days,
    box_type_id: customer.box_type_id,
    bunches_per_box: Math.max(1, Math.round(customer.bunches_per_box)),
    stems_per_box: Math.max(1, Math.round(customer.bunches_per_box)),
    preferred_measure: customer.preferred_measure,
    presentation: customer.presentation,
    demand_by_color_bunches: customer.demand_by_color_bunches,
    demand_by_color_stems: customer.demand_by_color_bunches,
    packing_notes: customer.packing_notes,
    priority_level: customer.priority_level,
    updated_at: new Date().toISOString(),
  };

  const { error } = await supabase.from('clientes').upsert(payloadNew, { onConflict: 'id' });
  if (!error) return { ok: true };

  // Fallback automático si la tabla remota aún no tiene bunches_per_box / demand_by_color_bunches
  const payloadLegacy = {
    id: validId,
    user_id: userId,
    code: customer.code,
    name: customer.name,
    order_status: customer.order_status,
    is_today_order: customer.is_today_order,
    is_fixed_order: customer.is_fixed_order,
    fixed_days: customer.fixed_days,
    box_type_id: customer.box_type_id,
    stems_per_box: Math.max(1, Math.round(customer.bunches_per_box)),
    preferred_measure: customer.preferred_measure,
    presentation: customer.presentation,
    demand_by_color_stems: customer.demand_by_color_bunches,
    packing_notes: customer.packing_notes,
    priority_level: customer.priority_level,
    updated_at: new Date().toISOString(),
  };

  const { error: retryErr } = await supabase
    .from('clientes')
    .upsert(payloadLegacy, { onConflict: 'id' });

  if (retryErr) {
    return { ok: false, error: retryErr.message };
  }
  return { ok: true };
}

export async function deleteCustomerFromSupabase(
  customerId: string,
  userId: string
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !isValidUuid(userId) || !isValidUuid(customerId)) {
    return { ok: false };
  }
  const { error } = await supabase
    .from('clientes')
    .delete()
    .eq('id', customerId)
    .eq('user_id', userId);
  return { ok: !error, error: error?.message };
}

/**
 * Guarda o actualiza un Proveedor en `public.proveedores`
 */
export async function upsertSupplierInSupabase(
  supplier: SupplierRecord,
  userId: string
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !isValidUuid(userId)) {
    return { ok: false, error: 'Modo local (sin sesión Supabase activa)' };
  }

  const validId = normalizeUuid(supplier.id);
  const { error } = await supabase.from('proveedores').upsert(
    {
      id: validId,
      user_id: userId,
      code: supplier.code,
      name: supplier.name,
      supplier_type: supplier.supplier_type,
      fixed_days: supplier.fixed_days,
      price_per_measure_json: supplier.price_per_measure_json,
      price_per_color_json: supplier.price_per_color_json,
      default_price: supplier.default_price,
      enabled_colors: supplier.enabled_colors,
      phone_whatsapp: supplier.phone_whatsapp,
      manager_name: supplier.manager_name,
      notes: supplier.notes,
      is_active: supplier.is_active,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' }
  );

  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function deleteSupplierFromSupabase(
  supplierId: string,
  userId: string
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !isValidUuid(userId) || !isValidUuid(supplierId)) {
    return { ok: false };
  }
  const { error } = await supabase
    .from('proveedores')
    .delete()
    .eq('id', supplierId)
    .eq('user_id', userId);
  return { ok: !error, error: error?.message };
}

/**
 * Guarda una Oferta / Lote de Proveedor en `public.recepciones_lotes`
 */
export async function upsertFlowerLotInSupabase(
  lot: FlowerLotRecord,
  userId: string
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !isValidUuid(userId)) {
    return { ok: false, error: 'Modo local (sin sesión Supabase activa)' };
  }

  const validId = normalizeUuid(lot.id);
  const payloadNew = {
    id: validId,
    user_id: userId,
    operation_date: lot.operation_date,
    supplier_id: lot.supplier_id,
    is_additional: lot.is_additional,
    quality_status: lot.quality_status,
    quantities_by_measure_json: lot.quantities_by_measure_json,
    total_bunches: lot.total_bunches,
    total_stems: Math.max(0, Math.round(lot.total_bunches)),
    estimated_amount_usd: lot.estimated_amount_usd,
    notes: lot.notes,
    updated_at: new Date().toISOString(),
  };

  const { error } = await supabase
    .from('recepciones_lotes')
    .upsert(payloadNew, { onConflict: 'id' });
  if (!error) return { ok: true };

  // Fallback a columna legado total_stems
  const payloadLegacy = {
    id: validId,
    user_id: userId,
    operation_date: lot.operation_date,
    supplier_id: lot.supplier_id,
    is_additional: lot.is_additional,
    quality_status: lot.quality_status,
    quantities_by_measure_json: lot.quantities_by_measure_json,
    total_stems: Math.max(0, Math.round(lot.total_bunches)),
    estimated_amount_usd: lot.estimated_amount_usd,
    notes: lot.notes,
    updated_at: new Date().toISOString(),
  };

  const { error: retryErr } = await supabase
    .from('recepciones_lotes')
    .upsert(payloadLegacy, { onConflict: 'id' });

  if (retryErr) return { ok: false, error: retryErr.message };
  return { ok: true };
}

export async function deleteFlowerLotFromSupabase(
  lotId: string,
  userId: string
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !isValidUuid(userId) || !isValidUuid(lotId)) {
    return { ok: false };
  }
  const { error } = await supabase
    .from('recepciones_lotes')
    .delete()
    .eq('id', lotId)
    .eq('user_id', userId);
  return { ok: !error, error: error?.message };
}

/**
 * Guarda una Verificación Física en `public.verificaciones_fisicas`
 */
export async function upsertVerificationInSupabase(
  ver: PhysicalVerificationRecord,
  userId: string
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !isValidUuid(userId)) {
    return { ok: false };
  }

  const validId = normalizeUuid(ver.id);
  const payloadNew = {
    id: validId,
    user_id: userId,
    operation_date: ver.operation_date,
    lot_id: ver.lot_id,
    supplier_id: ver.supplier_id,
    physical_bunches_by_measure_json: ver.physical_bunches_by_measure_json,
    physical_stems_by_measure_json: ver.physical_bunches_by_measure_json,
    incidences_json: ver.incidences_json,
    affected_bunches_total: ver.affected_bunches_total,
    affected_stems_total: Math.max(0, Math.round(ver.affected_bunches_total)),
    bunch_difference: ver.bunch_difference,
    stem_difference: Math.round(ver.bunch_difference),
    debt_credit_amount: ver.debt_credit_amount,
    return_notes: ver.return_notes,
    updated_at: new Date().toISOString(),
  };

  const { error } = await supabase
    .from('verificaciones_fisicas')
    .upsert(payloadNew, { onConflict: 'id' });
  if (!error) return { ok: true };

  const payloadLegacy = {
    id: validId,
    user_id: userId,
    operation_date: ver.operation_date,
    lot_id: ver.lot_id,
    supplier_id: ver.supplier_id,
    physical_stems_by_measure_json: ver.physical_bunches_by_measure_json,
    incidences_json: ver.incidences_json,
    affected_stems_total: Math.max(0, Math.round(ver.affected_bunches_total)),
    stem_difference: Math.round(ver.bunch_difference),
    debt_credit_amount: ver.debt_credit_amount,
    return_notes: ver.return_notes,
    updated_at: new Date().toISOString(),
  };

  const { error: retryErr } = await supabase
    .from('verificaciones_fisicas')
    .upsert(payloadLegacy, { onConflict: 'id' });

  return { ok: !retryErr, error: retryErr?.message };
}

/**
 * Guarda el resultado de la Coordinación Floral del día en `public.coordinaciones`
 */
export async function saveCoordinationSnapshotInSupabase(
  coordination: CoordinationEngineResult,
  operationDate: string,
  userId: string
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !isValidUuid(userId)) {
    return { ok: false };
  }

  const { isoYear, isoWeek } = getIsoWeekInfo(new Date(operationDate));

  // Buscar si ya existe coordinación para esta finca y fecha
  const { data: existing } = await supabase
    .from('coordinaciones')
    .select('id')
    .eq('user_id', userId)
    .eq('operation_date', operationDate)
    .maybeSingle();

  const coordId = existing?.id ? String(existing.id) : generateValidUuid();

  const { error } = await supabase.from('coordinaciones').upsert(
    {
      id: coordId,
      user_id: userId,
      operation_date: operationDate,
      iso_year: isoYear,
      iso_week: isoWeek,
      allocations_json: coordination.allocations,
      color_balance_json: coordination.colorBalances,
      settlements_by_supplier_json: coordination.supplierSettlements,
      is_locked: false,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' }
  );

  return { ok: !error, error: error?.message };
}

/**
 * Sincroniza la configuración de la finca y los catálogos completos con Supabase
 */
export async function syncFullFincaWorkspaceToSupabase(params: {
  userId: string;
  company: CompanyConfig;
  boxPresets: BoxTypePreset[];
  suppliers: SupplierRecord[];
  customers: CustomerRecord[];
  lots: FlowerLotRecord[];
  verifications: PhysicalVerificationRecord[];
  coordination: CoordinationEngineResult;
  operationDate: string;
}): Promise<{ ok: boolean; errors: string[] }> {
  const {
    userId,
    company,
    boxPresets,
    suppliers,
    customers,
    lots,
    verifications,
    coordination,
    operationDate,
  } = params;

  if (!isSupabaseConfigured || !isValidUuid(userId)) {
    return {
      ok: false,
      errors: ['Debes iniciar sesión con tu cuenta de Finca para sincronizar en Supabase Cloud.'],
    };
  }

  const errors: string[] = [];

  // 1. Configuración de la Finca
  const { data: existingCfg } = await supabase
    .from('configuracion_estado')
    .select('id')
    .eq('user_id', userId)
    .maybeSingle();

  const cfgId = existingCfg?.id ? String(existingCfg.id) : generateValidUuid();
  const { error: cfgErr } = await supabase.from('configuracion_estado').upsert(
    {
      id: cfgId,
      user_id: userId,
      company_name: company.companyName,
      owner_name: company.ownerName,
      ruc: company.ruc,
      phone: company.phone,
      location: company.location,
      box_presets_json: boxPresets,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' }
  );
  if (cfgErr) errors.push(`Configuración: ${cfgErr.message}`);

  // 2. Proveedores de la Finca
  for (const sup of suppliers) {
    const res = await upsertSupplierInSupabase({ ...sup, user_id: userId }, userId);
    if (!res.ok && res.error) {
      errors.push(`Proveedor ${sup.name}: ${res.error}`);
      break;
    }
  }

  // 3. Clientes de la Finca
  for (const cust of customers) {
    const res = await upsertCustomerInSupabase({ ...cust, user_id: userId }, userId);
    if (!res.ok && res.error) {
      errors.push(`Cliente ${cust.name}: ${res.error}`);
      break;
    }
  }

  // 4. Lotes / Ofertas del día
  for (const lot of lots) {
    const res = await upsertFlowerLotInSupabase({ ...lot, user_id: userId }, userId);
    if (!res.ok && res.error) {
      errors.push(`Lote ${lot.id}: ${res.error}`);
      break;
    }
  }

  // 5. Verificaciones físicas
  for (const ver of verifications) {
    await upsertVerificationInSupabase({ ...ver, user_id: userId }, userId);
  }

  // 6. Coordinación activa
  const coordRes = await saveCoordinationSnapshotInSupabase(
    coordination,
    operationDate,
    userId
  );
  if (!coordRes.ok && coordRes.error) {
    errors.push(`Coordinación: ${coordRes.error}`);
  }

  return { ok: errors.length === 0, errors };
}
