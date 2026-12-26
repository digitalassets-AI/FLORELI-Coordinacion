/**
 * Reglas Fundamentales del Negocio Florícola y Tipos Estrictos - FlorCoord ERP
 * REGLA DE ORO OPERATIVA Y FINANCIERA:
 * Todo el sistema trabaja, coordina, verifica y liquida pagos EXCLUSIVAMENTE POR BONCHES.
 */

export type StemMeasure = '60' | '65' | '70';
export type CustomerPreferredMeasure = '60' | '65' | '70' | '80';

/**
 * Tarifas base por defecto pagadas por cada BONCHE según la medida (60cm, 65cm, 70cm)
 */
export const DEFAULT_PRICES_BY_MEASURE: Record<StemMeasure, number> = {
  '60': 0.38,
  '65': 0.42,
  '70': 0.46,
};

export type FlowerColorCode =
  | 'BLANCO'
  | 'MORADO'
  | 'LAVENDER'
  | 'FUXIA'
  | 'ROSADO'
  | 'AMARILLO'
  | 'APRICO'
  | 'REDISH'
  | 'RUBI'
  | 'BEBE'
  | 'MAUVE'
  | 'BICOLOR'
  | 'ASSORTED'
  | 'MOLUCELLAS';

export interface FlowerColorDefinition {
  code: FlowerColorCode;
  label: string;
  hex: string;
  softBg: string;
  textColor: string;
  borderColor: string;
}

export const FLOWER_COLORS: readonly FlowerColorDefinition[] = [
  { code: 'BLANCO', label: 'Blanco', hex: '#f1f5f9', softBg: '#f8fafc', textColor: '#1e293b', borderColor: '#cbd5e1' },
  { code: 'MORADO', label: 'Morado', hex: '#9333ea', softBg: '#f3e8ff', textColor: '#581c87', borderColor: '#c084fc' },
  { code: 'LAVENDER', label: 'Lavender', hex: '#818cf8', softBg: '#e0e7ff', textColor: '#312e81', borderColor: '#a5b4fc' },
  { code: 'FUXIA', label: 'Fuxia', hex: '#ec4899', softBg: '#fce7f3', textColor: '#831843', borderColor: '#f472b6' },
  { code: 'ROSADO', label: 'Rosado', hex: '#fb7185', softBg: '#ffe4e6', textColor: '#881337', borderColor: '#fda4af' },
  { code: 'AMARILLO', label: 'Amarillo', hex: '#eab308', softBg: '#fef9c3', textColor: '#713f12', borderColor: '#facc15' },
  { code: 'APRICO', label: 'Aprico', hex: '#fb923c', softBg: '#ffedd5', textColor: '#7c2d12', borderColor: '#fdba74' },
  { code: 'REDISH', label: 'Redish', hex: '#f87171', softBg: '#fee2e2', textColor: '#7f1d1d', borderColor: '#fca5a5' },
  { code: 'RUBI', label: 'Rubi', hex: '#be123c', softBg: '#ffe4e6', textColor: '#881337', borderColor: '#f43f5e' },
  { code: 'BEBE', label: 'Bebe', hex: '#fbcfe8', softBg: '#fdf2f8', textColor: '#831843', borderColor: '#f9a8d4' },
  { code: 'MAUVE', label: 'Mauve', hex: '#a855f7', softBg: '#f3e8ff', textColor: '#581c87', borderColor: '#d8b4fe' },
  { code: 'BICOLOR', label: 'Bicolor', hex: '#14b8a6', softBg: '#ccfbf1', textColor: '#134e4a', borderColor: '#5eead4' },
  { code: 'ASSORTED', label: 'Assorted', hex: '#10b981', softBg: '#d1fae5', textColor: '#064e3b', borderColor: '#6ee7b7' },
  { code: 'MOLUCELLAS', label: 'Molucellas', hex: '#84cc16', softBg: '#ecfccb', textColor: '#365314', borderColor: '#bef264' },
] as const;

export type PresentationType =
  | 'EMPAPELADO_PAPEL_CAPUCHON'
  | 'SOLO_CAPUCHON'
  | 'SOLO_EMPAPELADO'
  | 'DOBLE_CAPUCHON'
  | 'PAPEL_KRAFT_CAPUCHON'
  | 'SIN_EMPAQUE_GRANEL';

export const PRESENTATION_OPTIONS: readonly {
  id: PresentationType;
  label: string;
  shortLabel: string;
}[] = [
  {
    id: 'EMPAPELADO_PAPEL_CAPUCHON',
    label: 'Papel + Capuchón',
    shortLabel: 'Papel + Capuchón',
  },
  {
    id: 'SOLO_EMPAPELADO',
    label: 'Solo Empapelado (Papel)',
    shortLabel: 'Solo Papel',
  },
  {
    id: 'SOLO_CAPUCHON',
    label: 'Solo Capuchón',
    shortLabel: 'Solo Capuchón',
  },
  {
    id: 'DOBLE_CAPUCHON',
    label: 'Doble Capuchón',
    shortLabel: 'Doble Capuchón',
  },
  {
    id: 'PAPEL_KRAFT_CAPUCHON',
    label: 'Papel Kraft + Capuchón',
    shortLabel: 'Kraft + Capuchón',
  },
  {
    id: 'SIN_EMPAQUE_GRANEL',
    label: 'Sin Empaque (Al Granel)',
    shortLabel: 'Al Granel',
  },
] as const;

export function getPresentationLabel(presentation?: PresentationType | string): string {
  const found = PRESENTATION_OPTIONS.find((p) => p.id === presentation);
  return found ? found.label : 'Papel + Capuchón';
}

export function calculatePackagingSupplies(
  presentation: PresentationType | undefined,
  totalBunches: number
): { paperUnits: number; sleeveUnits: number } {
  const bch = Math.max(0, Math.round(totalBunches));
  switch (presentation) {
    case 'SOLO_EMPAPELADO':
      return { paperUnits: bch, sleeveUnits: 0 };
    case 'SOLO_CAPUCHON':
      return { paperUnits: 0, sleeveUnits: bch };
    case 'DOBLE_CAPUCHON':
      return { paperUnits: 0, sleeveUnits: bch * 2 };
    case 'SIN_EMPAQUE_GRANEL':
      return { paperUnits: 0, sleeveUnits: 0 };
    case 'PAPEL_KRAFT_CAPUCHON':
    case 'EMPAPELADO_PAPEL_CAPUCHON':
    default:
      return { paperUnits: bch, sleeveUnits: bch };
  }
}

export function getEffectiveBunchesPerBox(
  customer: Pick<CustomerRecord, 'bunches_per_box' | 'extra_bunches_per_box'>
): number {
  const base = Math.max(1, Number(customer.bunches_per_box || 12));
  const extra = Math.max(0, Number(customer.extra_bunches_per_box ?? 0));
  return Number((base + extra).toFixed(1));
}

export interface BoxTypePreset {
  id: string;
  name: string;
  bunchesPerBox: number;
}

export const DEFAULT_BOX_PRESETS: BoxTypePreset[] = [
  { id: 'QB', name: 'QB (Quarter Box)', bunchesPerBox: 12 },
  { id: 'HB', name: 'HB (Half Box)', bunchesPerBox: 18 },
  { id: 'TABACO', name: 'TABACO', bunchesPerBox: 18 },
  { id: 'OCTAVO', name: 'OCTAVO (Mini)', bunchesPerBox: 8 },
  { id: 'FULL_BOX', name: 'FULL BOX', bunchesPerBox: 18 },
];

export type OrderStatus = 'HOY' | 'PROGRAMADO' | 'DESPACHADO';
export type SupplierType = 'FIJO' | 'NO_FIJO';
export type LotQualityStatus = 'EXCELENTE' | 'BUENO' | 'REGULAR' | 'OBSERVADO';
export type AppRole = 'admin' | 'operator';

export interface SupplierRecord {
  id: string;
  user_id: string;
  code: string;
  name: string;
  supplier_type: SupplierType;
  fixed_days: string[];
  price_per_measure_json: Partial<Record<StemMeasure, number>>;
  price_per_color_json: Partial<Record<FlowerColorCode, number>>;
  default_price: number;
  enabled_colors: FlowerColorCode[];
  phone_whatsapp: string;
  manager_name: string;
  notes: string;
  is_active: boolean;
  updated_at: string;
}

export interface CustomerRecord {
  id: string;
  user_id: string;
  code: string;
  name: string;
  order_status: OrderStatus;
  is_today_order: boolean;
  is_fixed_order: boolean;
  fixed_days: string[];
  box_type_id: string;
  bunches_per_box: number;
  extra_bunches_per_box?: number;
  preferred_measure: CustomerPreferredMeasure;
  presentation: PresentationType;
  demand_by_color_bunches: Partial<Record<FlowerColorCode, number>>;
  packing_notes: string;
  priority_level: number;
  updated_at: string;
}

/**
 * Cantidades almacenadas siempre en BONCHES por color y medida (60, 65, 70 cm)
 */
export type QuantitiesByMeasureMap = Partial<
  Record<FlowerColorCode, Partial<Record<StemMeasure, number>>>
>;

export interface FlowerLotRecord {
  id: string;
  user_id: string;
  operation_date: string;
  supplier_id: string;
  is_additional: boolean;
  quality_status: LotQualityStatus;
  quantities_by_measure_json: QuantitiesByMeasureMap;
  total_bunches: number;
  estimated_amount_usd: number;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface SpecialPricePeriodRecord {
  id: string;
  user_id: string;
  name: string;
  start_date: string;
  end_date: string;
  is_active: boolean;
  price_per_measure_json: Partial<Record<StemMeasure, number>>;
  unit_prices_by_color_json: Partial<Record<FlowerColorCode, number>>;
  default_price: number;
  updated_at: string;
}

export interface PhysicalVerificationRecord {
  id: string;
  user_id: string;
  operation_date: string;
  lot_id: string;
  supplier_id: string;
  physical_bunches_by_measure_json: QuantitiesByMeasureMap;
  incidences_json: Array<{
    type:
      | 'Gusano'
      | 'Hojas secas'
      | 'Tallos delgados'
      | 'Deshidratado'
      | 'Enfermedades'
      | 'Devoluciones'
      | 'Novedad';
    color: FlowerColorCode;
    measure: StemMeasure;
    affectedBunches: number;
    note: string;
  }>;
  affected_bunches_total: number;
  bunch_difference: number;
  debt_credit_amount: number;
  return_notes: string;
  verified_at: string;
  updated_at: string;
}

export interface AuditLogRecord {
  id: string;
  user_id: string;
  operator_email: string;
  operator_name: string;
  module:
    | 'CLIENTES'
    | 'PROVEEDORES'
    | 'RECEPCIÓN'
    | 'COORDINACIÓN'
    | 'PEDIDOS_CLIENTES'
    | 'PRECIOS'
    | 'SISTEMA'
    | 'AUTH';
  action: string;
  details_json: Record<string, unknown>;
  created_at: string;
}

/**
 * Jerarquía oficial de cálculo de precio POR BONCHE ($/bonche) según medida (60/65/70 cm),
 * color y temporada activa.
 */
export function getSupplierBunchPrice(
  supplier: Pick<
    SupplierRecord,
    'price_per_measure_json' | 'price_per_color_json' | 'default_price'
  >,
  measure: StemMeasure,
  color: FlowerColorCode,
  specialPeriod?: SpecialPricePeriodRecord | null
): number {
  if (specialPeriod && specialPeriod.is_active) {
    const specialByMeasure = specialPeriod.price_per_measure_json?.[measure];
    if (typeof specialByMeasure === 'number' && specialByMeasure > 0) {
      return Number(specialByMeasure.toFixed(4));
    }
    const specialByColor = specialPeriod.unit_prices_by_color_json?.[color];
    if (typeof specialByColor === 'number' && specialByColor > 0) {
      return Number(specialByColor.toFixed(4));
    }
    if (typeof specialPeriod.default_price === 'number' && specialPeriod.default_price > 0) {
      return Number(specialPeriod.default_price.toFixed(4));
    }
  }

  const supplierMeasurePrice = supplier.price_per_measure_json?.[measure];
  if (typeof supplierMeasurePrice === 'number' && supplierMeasurePrice > 0) {
    return Number(supplierMeasurePrice.toFixed(4));
  }

  const supplierColorPrice = supplier.price_per_color_json?.[color];
  if (typeof supplierColorPrice === 'number' && supplierColorPrice > 0) {
    return Number(supplierColorPrice.toFixed(4));
  }

  if (typeof supplier.default_price === 'number' && supplier.default_price > 0) {
    const scaleFactor = DEFAULT_PRICES_BY_MEASURE[measure] / DEFAULT_PRICES_BY_MEASURE['70'];
    return Number((supplier.default_price * scaleFactor).toFixed(4));
  }

  return DEFAULT_PRICES_BY_MEASURE[measure];
}
