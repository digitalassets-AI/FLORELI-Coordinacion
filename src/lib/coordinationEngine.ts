import {
  FLOWER_COLORS,
  getSupplierBunchPrice,
  type CustomerRecord,
  type SupplierRecord,
  type FlowerLotRecord,
  type PhysicalVerificationRecord,
  type SpecialPricePeriodRecord,
  type BoxTypePreset,
  type FlowerColorCode,
  type StemMeasure,
} from '../types/florcoord';

export interface ColorBalanceItem {
  color: FlowerColorCode;
  label: string;
  hex: string;
  softBg: string;
  textColor: string;
  borderColor: string;
  supplyFijoBunches: number;
  supplyNoFijoBunches: number;
  totalSupplyBunches: number;
  totalDemandBunches: number;
  assignedBunches: number;
  balanceBunches: number;
  status: 'COMPLETO' | 'FALTANTE' | 'EXCEDENTE' | 'SIN_MOVIMIENTO';
}

export interface AllocationTraceItem {
  supplierId: string;
  supplierName: string;
  supplierType: 'FIJO' | 'NO_FIJO';
  customerId: string;
  customerName: string;
  color: FlowerColorCode;
  measure: StemMeasure;
  assignedBunches: number;
}

export interface CustomerCoordinationSummary {
  customerId: string;
  customerCode: string;
  customerName: string;
  boxTypeId: string;
  bunchesPerBox: number;
  preferredMeasure: string;
  requestedBunches: number;
  assignedBunches: number;
  missingBunches: number;
  fulfillmentPercent: number;
  byColor: Partial<
    Record<
      FlowerColorCode,
      {
        requestedBunches: number;
        assignedBunches: number;
        missingBunches: number;
      }
    >
  >;
}

export interface SupplierMeasureSettlement {
  supplierId: string;
  supplierCode: string;
  supplierName: string;
  supplierType: 'FIJO' | 'NO_FIJO';
  phoneWhatsapp: string;
  bunches60: number;
  price60: number;
  subtotal60: number;
  bunches65: number;
  price65: number;
  subtotal65: number;
  bunches70: number;
  price70: number;
  subtotal70: number;
  totalOfferedBunches: number;
  totalPhysicalBunches: number;
  totalAffectedBunches: number;
  grossAmountUsd: number;
  debtCreditAmountUsd: number;
  netPayableUsd: number;
}

export interface TomorrowFixedReserveItem {
  color: FlowerColorCode;
  label: string;
  softBg: string;
  textColor: string;
  borderColor: string;
  surplusTodayBunches: number;
  tomorrowDemandBunches: number;
  reserveBunches: number;
  tomorrowDayName: string;
  tomorrowCustomers: string[];
}

export interface CoordinationEngineResult {
  colorBalances: ColorBalanceItem[];
  allocations: AllocationTraceItem[];
  customerSummaries: CustomerCoordinationSummary[];
  supplierSettlements: SupplierMeasureSettlement[];
  tomorrowFixedReserves: TomorrowFixedReserveItem[];
  todayDayName: string;
  tomorrowDayName: string;
  totalSupplyBunches: number;
  totalDemandBunches: number;
  totalAssignedBunches: number;
  netBalanceBunches: number;
}

const WEEKDAY_NAMES = [
  'DOMINGO',
  'LUNES',
  'MARTES',
  'MIERCOLES',
  'JUEVES',
  'VIERNES',
  'SABADO',
] as const;

/** Devuelve el día de la semana en español sin tildes ('LUNES'..'DOMINGO') para YYYY-MM-DD */
export function getWeekdayNameForDate(dateStr?: string): string {
  const base =
    dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
      ? new Date(`${dateStr}T12:00:00Z`)
      : new Date(Date.now() - 5 * 3600 * 1000);
  return WEEKDAY_NAMES[base.getUTCDay()];
}

/** Devuelve el día de la semana de MAÑANA para YYYY-MM-DD */
export function getNextDayWeekdayName(dateStr?: string): string {
  const base =
    dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
      ? new Date(`${dateStr}T12:00:00Z`)
      : new Date(Date.now() - 5 * 3600 * 1000);
  const next = new Date(base.getTime() + 24 * 3600 * 1000);
  return WEEKDAY_NAMES[next.getUTCDay()];
}

/** Devuelve la fecha operativa YYYY-MM-DD (corte diario a las 05:00 AM hora Ecuador / 10:00 UTC) */
export function getOperationalDateEcuadorFromMs(ms: number): string {
  return new Date(ms - 10 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * Criterio único para saber si un pedido de cliente sale HOY:
 * - Es un cliente con PEDIDO FIJO (is_fixed_order === true) para el día de hoy (ej. todos los LUNES),
 *   siempre que no haya sido pospuesto explícitamente para hoy ([NO_HOY:YYYY-MM-DD]), O
 * - Marcado como HOY (is_today_order === true) en la jornada operativa ACTUAL (no arrastrado de ayer).
 */
export const isCustomerShippingToday = (
  c: CustomerRecord,
  operationDate?: string
): boolean => {
  if (c.order_status === 'DESPACHADO') return false;
  if (c.is_fixed_order === true && Array.isArray(c.fixed_days) && c.fixed_days.length > 0) {
    if (operationDate && c.packing_notes?.includes(`[NO_HOY:${operationDate}]`)) {
      return false;
    }
    const todayDay = getWeekdayNameForDate(operationDate);
    if (c.fixed_days.includes(todayDay)) return true;
  }
  if (c.is_today_order === true) {
    // Nunca coordinar un pedido eventual marcado "HOY" de un día anterior
    if (operationDate && c.updated_at) {
      const updatedMs = Date.parse(c.updated_at);
      if (!Number.isNaN(updatedMs)) {
        const updatedOpDate = getOperationalDateEcuadorFromMs(updatedMs);
        if (updatedOpDate < operationDate) return false;
      }
    }
    return true;
  }
  return false;
};

/**
 * Motor Algorítmico de Coordinación Floral Inteligente (100% EN BONCHES):
 * 1. Filtra únicamente los clientes marcados como HOY (is_today_order) y la oferta de la fecha de operación.
 * 2. Prioridad Nivel 1 (Proveedores FIJOS -> Clientes Prioritarios): Asigna primero los bonches
 *    de proveedores FIJO.
 * 3. Prioridad Nivel 2 (Fair-Share con Método del Resto Mayor): Cuando hay escasez de un color,
 *    reparte exactamente el 100% de los bonches disponibles de forma proporcional al peso de la
 *    demanda de cada cliente (sin perder ni un solo bonche por redondeo).
 * 4. Liquidación Financiera: Se paga estrictamente POR BONCHE (Bonches × Precio_Por_Bonche).
 */
export function runCoordinationEngine(params: {
  customers: readonly CustomerRecord[];
  suppliers: readonly SupplierRecord[];
  lots: readonly FlowerLotRecord[];
  verifications: readonly PhysicalVerificationRecord[];
  activeSpecialPeriod?: SpecialPricePeriodRecord | null;
  /** Fecha de operación (YYYY-MM-DD). Si se envía, solo se usan ofertas y recepciones de ese día. */
  operationDate?: string;
}): CoordinationEngineResult {
  const { customers, suppliers, activeSpecialPeriod, operationDate } = params;

  // Solo la flor ofertada / recibida en la fecha de operación (no la de días anteriores)
  const lots = operationDate
    ? params.lots.filter((l) => l.operation_date === operationDate)
    : params.lots;
  const verifications = operationDate
    ? params.verifications.filter((v) => v.operation_date === operationDate)
    : params.verifications;

  const todayDayName = getWeekdayNameForDate(operationDate);
  const tomorrowDayName = getNextDayWeekdayName(operationDate);

  // Incluir clientes marcados HOY y clientes con PEDIDO FIJO que toca hoy (ej. todos los LUNES)
  const todayCustomers = customers
    .filter((c) => isCustomerShippingToday(c, operationDate))
    .sort((a, b) => {
      if (a.priority_level !== b.priority_level) return a.priority_level - b.priority_level;
      return (b.is_fixed_order ? 1 : 0) - (a.is_fixed_order ? 1 : 0);
    });

  // Clientes con PEDIDO FIJO para MAÑANA (para reservar excedentes de hoy)
  const tomorrowFixedCustomers = customers.filter(
    (c) =>
      c.order_status !== 'DESPACHADO' &&
      c.is_fixed_order === true &&
      Array.isArray(c.fixed_days) &&
      c.fixed_days.includes(tomorrowDayName)
  );

  const supplierMap = new Map<string, SupplierRecord>(suppliers.map((s) => [s.id, s]));
  const supplierByCode = new Map<string, SupplierRecord>(
    suppliers.map((s) => [s.code.toUpperCase(), s])
  );

  // Resolución resiliente de proveedor (soporta UUIDs nuevos e IDs heredados supp-01 -> PRV-001)
  const resolveSupplierForLot = (lot: FlowerLotRecord): SupplierRecord => {
    const direct = supplierMap.get(lot.supplier_id);
    if (direct) return direct;

    const legacyMatch = lot.supplier_id.match(/^supp-(\d+)$/i);
    if (legacyMatch) {
      const code = `PRV-${legacyMatch[1].padStart(3, '0')}`;
      const byCode = supplierByCode.get(code);
      if (byCode) return byCode;
    }

    if (suppliers[0]) return suppliers[0];

    return {
      id: lot.supplier_id,
      user_id: lot.user_id,
      code: 'PRV-GEN',
      name: 'PROVEEDOR REGISTRADO',
      supplier_type: 'FIJO',
      fixed_days: [],
      price_per_measure_json: { '60': 0.38, '65': 0.42, '70': 0.46 },
      price_per_color_json: {},
      default_price: 0.46,
      enabled_colors: FLOWER_COLORS.map((c) => c.code),
      phone_whatsapp: '',
      manager_name: '',
      notes: '',
      is_active: true,
      updated_at: lot.updated_at,
    };
  };

  interface SupplyBucket {
    supplierId: string;
    supplierName: string;
    supplierType: 'FIJO' | 'NO_FIJO';
    color: FlowerColorCode;
    measure: StemMeasure;
    initialBunches: number;
    availableBunches: number;
  }

  const supplyBuckets: SupplyBucket[] = [];
  for (const lot of lots) {
    const sup = resolveSupplierForLot(lot);

    for (const colorDef of FLOWER_COLORS) {
      const byMeasure = lot.quantities_by_measure_json?.[colorDef.code];
      if (!byMeasure) continue;

      for (const m of ['70', '65', '60'] as StemMeasure[]) {
        const bunches = Number(byMeasure[m] ?? 0);
        if (bunches > 0) {
          supplyBuckets.push({
            supplierId: sup.id,
            supplierName: sup.name,
            supplierType: sup.supplier_type,
            color: colorDef.code,
            measure: m,
            initialBunches: bunches,
            availableBunches: bunches,
          });
        }
      }
    }
  }

  // Prioridad Nivel 1 base: Proveedores FIJO primero, luego medida 70 -> 65 -> 60
  supplyBuckets.sort((a, b) => {
    if (a.supplierType !== b.supplierType) {
      return a.supplierType === 'FIJO' ? -1 : 1;
    }
    return Number(b.measure) - Number(a.measure);
  });

  const allocations: AllocationTraceItem[] = [];
  const colorBalances: ColorBalanceItem[] = [];

  const customerSummaryMap = new Map<string, CustomerCoordinationSummary>();
  for (const cust of todayCustomers) {
    customerSummaryMap.set(cust.id, {
      customerId: cust.id,
      customerCode: cust.code,
      customerName: cust.name,
      boxTypeId: cust.box_type_id,
      bunchesPerBox: cust.bunches_per_box,
      preferredMeasure: cust.preferred_measure,
      requestedBunches: 0,
      assignedBunches: 0,
      missingBunches: 0,
      fulfillmentPercent: 100,
      byColor: {},
    });
  }

  let totalSupplyBunches = 0;
  let totalDemandBunches = 0;
  let totalAssignedBunches = 0;

  for (const colorDef of FLOWER_COLORS) {
    const color = colorDef.code;
    const colorSupplyBuckets = supplyBuckets.filter((b) => b.color === color);

    const supplyFijoBunches = colorSupplyBuckets
      .filter((b) => b.supplierType === 'FIJO')
      .reduce((acc, b) => acc + b.initialBunches, 0);

    const supplyNoFijoBunches = colorSupplyBuckets
      .filter((b) => b.supplierType === 'NO_FIJO')
      .reduce((acc, b) => acc + b.initialBunches, 0);

    const supplyForColor = Number((supplyFijoBunches + supplyNoFijoBunches).toFixed(2));

    const customerDemands = todayCustomers
      .map((c) => ({
        customer: c,
        demandBunches: Number(c.demand_by_color_bunches?.[color] ?? 0),
      }))
      .filter((d) => d.demandBunches > 0);

    const demandForColor = Number(
      customerDemands.reduce((acc, d) => acc + d.demandBunches, 0).toFixed(2)
    );

    totalSupplyBunches += supplyForColor;
    totalDemandBunches += demandForColor;

    // Determinar cupo exacto en BONCHES a asignar por cliente (Fair-Share con Método del Resto Mayor)
    const targetBunchesByCustomer = new Map<string, number>();

    if (supplyForColor >= demandForColor) {
      for (const item of customerDemands) {
        targetBunchesByCustomer.set(item.customer.id, item.demandBunches);
      }
    } else if (supplyForColor > 0 && demandForColor > 0) {
      const quotas = customerDemands.map((item, idx) => {
        const exactBunches = (item.demandBunches / demandForColor) * supplyForColor;
        const floored = Math.floor(exactBunches);
        return {
          customerId: item.customer.id,
          demandBunches: item.demandBunches,
          floored,
          remainder: exactBunches - floored,
          priorityOrder: idx,
        };
      });

      const distributed = quotas.reduce((acc, q) => acc + q.floored, 0);
      let leftover = Number((supplyForColor - distributed).toFixed(2));

      const byRemainder = [...quotas].sort((a, b) => {
        if (Math.abs(b.remainder - a.remainder) > 0.0001) return b.remainder - a.remainder;
        return a.priorityOrder - b.priorityOrder;
      });

      for (const q of byRemainder) {
        if (leftover <= 0) break;
        if (q.floored < q.demandBunches) {
          const step = Math.min(1, leftover, q.demandBunches - q.floored);
          q.floored = Number((q.floored + step).toFixed(2));
          leftover = Number((leftover - step).toFixed(2));
        }
      }

      if (leftover > 0) {
        for (const q of quotas) {
          if (leftover <= 0) break;
          const room = Number((q.demandBunches - q.floored).toFixed(2));
          if (room > 0) {
            const add = Math.min(leftover, room);
            q.floored = Number((q.floored + add).toFixed(2));
            leftover = Number((leftover - add).toFixed(2));
          }
        }
      }

      for (const q of quotas) {
        targetBunchesByCustomer.set(q.customerId, q.floored);
      }
    } else {
      for (const item of customerDemands) {
        targetBunchesByCustomer.set(item.customer.id, 0);
      }
    }

    let assignedForColor = 0;

    // =========================================================================
    // REPARTO JUSTO ENTRE PROVEEDORES (FIJO PRIMERO + POCO A POCO A TODOS):
    // 1) Nivel 1: Proveedores FIJO tienen preferencia total. Si sobra flor entre
    //    varios FIJO del mismo color, se saca proporcionalmente a todos ellos.
    // 2) Nivel 2: Con lo que falte cubrir, se reparte proporcionalmente ("poco a poco")
    //    entre todos los proveedores NO_FIJO de ese color para sacarle flor a todos.
    // =========================================================================
    const distributeProportionalToBuckets = (
      buckets: SupplyBucket[],
      amountToTake: number
    ): Map<SupplyBucket, number> => {
      const result = new Map<SupplyBucket, number>();
      const totalAvail = buckets.reduce((acc, b) => acc + b.initialBunches, 0);
      if (amountToTake <= 0 || totalAvail <= 0) {
        for (const b of buckets) result.set(b, 0);
        return result;
      }
      if (amountToTake >= totalAvail) {
        for (const b of buckets) result.set(b, b.initialBunches);
        return result;
      }
      const shares = buckets.map((b, idx) => {
        const exact = (b.initialBunches / totalAvail) * amountToTake;
        const floored = Math.floor(exact);
        return {
          bucket: b,
          floored,
          remainder: exact - floored,
          idx,
        };
      });
      let leftover = Number(
        (amountToTake - shares.reduce((acc, s) => acc + s.floored, 0)).toFixed(2)
      );
      const byRem = [...shares].sort((a, b) => {
        if (Math.abs(b.remainder - a.remainder) > 0.0001) return b.remainder - a.remainder;
        return a.idx - b.idx;
      });
      for (const s of byRem) {
        if (leftover <= 0) break;
        const room = Number((s.bucket.initialBunches - s.floored).toFixed(2));
        if (room > 0) {
          const step = Math.min(1, leftover, room);
          s.floored = Number((s.floored + step).toFixed(2));
          leftover = Number((leftover - step).toFixed(2));
        }
      }
      if (leftover > 0) {
        for (const s of shares) {
          if (leftover <= 0) break;
          const room = Number((s.bucket.initialBunches - s.floored).toFixed(2));
          if (room > 0) {
            const add = Math.min(leftover, room);
            s.floored = Number((s.floored + add).toFixed(2));
            leftover = Number((leftover - add).toFixed(2));
          }
        }
      }
      for (const s of shares) {
        result.set(s.bucket, s.floored);
      }
      return result;
    };

    const totalToAssignForColor = Number(
      Array.from(targetBunchesByCustomer.values())
        .reduce((acc, v) => acc + v, 0)
        .toFixed(2)
    );
    const fijoBuckets = colorSupplyBuckets.filter((b) => b.supplierType === 'FIJO');
    const noFijoBuckets = colorSupplyBuckets.filter((b) => b.supplierType === 'NO_FIJO');

    const fijoTake = Number(Math.min(totalToAssignForColor, supplyFijoBunches).toFixed(2));
    const noFijoTake = Number(
      Math.max(0, Math.min(totalToAssignForColor - fijoTake, supplyNoFijoBunches)).toFixed(2)
    );

    const fijoQuotas = distributeProportionalToBuckets(fijoBuckets, fijoTake);
    const noFijoQuotas = distributeProportionalToBuckets(noFijoBuckets, noFijoTake);

    for (const b of fijoBuckets) {
      b.availableBunches = fijoQuotas.get(b) ?? 0;
    }
    for (const b of noFijoBuckets) {
      b.availableBunches = noFijoQuotas.get(b) ?? 0;
    }

    for (const item of customerDemands) {
      const targetBunches = targetBunchesByCustomer.get(item.customer.id) ?? 0;
      let remainingNeeded = targetBunches;
      let actualAssignedToCustomer = 0;

      // Ordenar los buckets con su cupo justo priorizando FIJO y medida preferida
      const prefMeasure = item.customer.preferred_measure === '80' ? '70' : item.customer.preferred_measure;
      const orderedBucketsForCustomer = [...colorSupplyBuckets].sort((a, b) => {
        if (a.supplierType !== b.supplierType) {
          return a.supplierType === 'FIJO' ? -1 : 1;
        }
        const aMatchesPref = a.measure === prefMeasure ? 1 : 0;
        const bMatchesPref = b.measure === prefMeasure ? 1 : 0;
        if (aMatchesPref !== bMatchesPref) {
          return bMatchesPref - aMatchesPref;
        }
        return Number(b.measure) - Number(a.measure);
      });

      for (const bucket of orderedBucketsForCustomer) {
        if (remainingNeeded <= 0) break;
        if (bucket.availableBunches <= 0) continue;

        const taken = Number(Math.min(bucket.availableBunches, remainingNeeded).toFixed(2));
        bucket.availableBunches = Number((bucket.availableBunches - taken).toFixed(2));
        remainingNeeded = Number((remainingNeeded - taken).toFixed(2));
        actualAssignedToCustomer = Number((actualAssignedToCustomer + taken).toFixed(2));
        assignedForColor = Number((assignedForColor + taken).toFixed(2));

        const existingAlloc = allocations.find(
          (a) =>
            a.supplierId === bucket.supplierId &&
            a.customerId === item.customer.id &&
            a.color === color &&
            a.measure === bucket.measure
        );

        if (existingAlloc) {
          existingAlloc.assignedBunches = Number(
            (existingAlloc.assignedBunches + taken).toFixed(2)
          );
        } else {
          allocations.push({
            supplierId: bucket.supplierId,
            supplierName: bucket.supplierName,
            supplierType: bucket.supplierType,
            customerId: item.customer.id,
            customerName: item.customer.name,
            color,
            measure: bucket.measure,
            assignedBunches: Number(taken.toFixed(2)),
          });
        }
      }

      const summary = customerSummaryMap.get(item.customer.id);
      if (summary) {
        const missing = Number(Math.max(0, item.demandBunches - actualAssignedToCustomer).toFixed(2));
        summary.requestedBunches = Number((summary.requestedBunches + item.demandBunches).toFixed(2));
        summary.assignedBunches = Number((summary.assignedBunches + actualAssignedToCustomer).toFixed(2));
        summary.missingBunches = Number((summary.missingBunches + missing).toFixed(2));
        summary.byColor[color] = {
          requestedBunches: item.demandBunches,
          assignedBunches: actualAssignedToCustomer,
          missingBunches: missing,
        };
      }
    }

    totalAssignedBunches = Number((totalAssignedBunches + assignedForColor).toFixed(2));

    const balanceBunches = Number((supplyForColor - demandForColor).toFixed(2));
    let status: ColorBalanceItem['status'] = 'COMPLETO';
    if (supplyForColor === 0 && demandForColor === 0) {
      status = 'SIN_MOVIMIENTO';
    } else if (balanceBunches < 0) {
      status = 'FALTANTE';
    } else if (balanceBunches > 0) {
      status = 'EXCEDENTE';
    } else {
      status = 'COMPLETO';
    }

    colorBalances.push({
      color,
      label: colorDef.label,
      hex: colorDef.hex,
      softBg: colorDef.softBg,
      textColor: colorDef.textColor,
      borderColor: colorDef.borderColor,
      supplyFijoBunches,
      supplyNoFijoBunches,
      totalSupplyBunches: supplyForColor,
      totalDemandBunches: demandForColor,
      assignedBunches: assignedForColor,
      balanceBunches,
      status,
    });
  }

  const customerSummaries: CustomerCoordinationSummary[] = Array.from(
    customerSummaryMap.values()
  ).map((s) => ({
    ...s,
    fulfillmentPercent:
      s.requestedBunches > 0 ? Math.round((s.assignedBunches / s.requestedBunches) * 100) : 100,
  }));

  // Liquidación Financiera por Proveedor y por Medida (60cm, 65cm, 70cm) — ESTRICTAMENTE POR BONCHE
  // Nota: La coordinación usa únicamente las ofertas (lots), mientras que el muelle (verifications) registra lo que va llegando físicamente por medida.
  const supplierSettlements: SupplierMeasureSettlement[] = [];
  const activityBySupplier = new Map<
    string,
    { sup: SupplierRecord; lots: FlowerLotRecord[]; verifications: PhysicalVerificationRecord[] }
  >();

  for (const lot of lots) {
    const resolvedSup = resolveSupplierForLot(lot);
    const existingGroup = activityBySupplier.get(resolvedSup.id);
    if (existingGroup) {
      existingGroup.lots.push(lot);
    } else {
      activityBySupplier.set(resolvedSup.id, {
        sup: resolvedSup,
        lots: [lot],
        verifications: [],
      });
    }
  }

  for (const ver of verifications) {
    const directSup =
      supplierMap.get(ver.supplier_id) ??
      suppliers.find((s) => s.code.toUpperCase() === ver.supplier_id.toUpperCase()) ??
      null;
    if (!directSup) continue;
    const existingGroup = activityBySupplier.get(directSup.id);
    if (existingGroup) {
      existingGroup.verifications.push(ver);
    } else {
      activityBySupplier.set(directSup.id, {
        sup: directSup,
        lots: [],
        verifications: [ver],
      });
    }
  }

  for (const { sup, lots: supplierLots, verifications: supVerifications } of activityBySupplier.values()) {
    if (supplierLots.length === 0 && supVerifications.length === 0) continue;

    let lotBunches60 = 0;
    let lotBunches65 = 0;
    let lotBunches70 = 0;
    let lotSubtotal60 = 0;
    let lotSubtotal65 = 0;
    let lotSubtotal70 = 0;

    for (const lot of supplierLots) {
      for (const colorDef of FLOWER_COLORS) {
        const c = colorDef.code;
        const mMap = lot.quantities_by_measure_json?.[c];
        if (!mMap) continue;

        const b60 = Number(mMap['60'] ?? 0);
        const b65 = Number(mMap['65'] ?? 0);
        const b70 = Number(mMap['70'] ?? 0);

        if (b60 > 0) {
          const p60 = getSupplierBunchPrice(sup, '60', c, activeSpecialPeriod);
          lotBunches60 += b60;
          lotSubtotal60 += b60 * p60;
        }
        if (b65 > 0) {
          const p65 = getSupplierBunchPrice(sup, '65', c, activeSpecialPeriod);
          lotBunches65 += b65;
          lotSubtotal65 += b65 * p65;
        }
        if (b70 > 0) {
          const p70 = getSupplierBunchPrice(sup, '70', c, activeSpecialPeriod);
          lotBunches70 += b70;
          lotSubtotal70 += b70 * p70;
        }
      }
    }

    const totalOfferedBunches = Number((lotBunches60 + lotBunches65 + lotBunches70).toFixed(1));

    let physBunches60 = 0;
    let physBunches65 = 0;
    let physBunches70 = 0;
    let physSubtotal60 = 0;
    let physSubtotal65 = 0;
    let physSubtotal70 = 0;
    let totalAffectedBunches = 0;

    for (const ver of supVerifications) {
      totalAffectedBunches += Number(ver.affected_bunches_total ?? 0);
      for (const colorDef of FLOWER_COLORS) {
        const c = colorDef.code;
        const pMap = ver.physical_bunches_by_measure_json?.[c];
        if (!pMap) continue;

        const pb60 = Number(pMap['60'] ?? 0);
        const pb65 = Number(pMap['65'] ?? 0);
        const pb70 = Number(pMap['70'] ?? 0);

        if (pb60 > 0) {
          const p60 = getSupplierBunchPrice(sup, '60', c, activeSpecialPeriod);
          physBunches60 += pb60;
          physSubtotal60 += pb60 * p60;
        }
        if (pb65 > 0) {
          const p65 = getSupplierBunchPrice(sup, '65', c, activeSpecialPeriod);
          physBunches65 += pb65;
          physSubtotal65 += pb65 * p65;
        }
        if (pb70 > 0) {
          const p70 = getSupplierBunchPrice(sup, '70', c, activeSpecialPeriod);
          physBunches70 += pb70;
          physSubtotal70 += pb70 * p70;
        }
      }
    }

    const countedPhysical = Number((physBunches60 + physBunches65 + physBunches70).toFixed(1));
    const hasPhysicalReception = countedPhysical > 0;

    const bunches60 = hasPhysicalReception ? physBunches60 : lotBunches60;
    const bunches65 = hasPhysicalReception ? physBunches65 : lotBunches65;
    const bunches70 = hasPhysicalReception ? physBunches70 : lotBunches70;
    const subtotal60 = hasPhysicalReception ? physSubtotal60 : lotSubtotal60;
    const subtotal65 = hasPhysicalReception ? physSubtotal65 : lotSubtotal65;
    const subtotal70 = hasPhysicalReception ? physSubtotal70 : lotSubtotal70;

    const totalPhysicalBunches = hasPhysicalReception ? countedPhysical : totalOfferedBunches;
    const grossAmountUsd = Number((subtotal60 + subtotal65 + subtotal70).toFixed(2));
    const avgBunchPrice =
      totalPhysicalBunches > 0 ? grossAmountUsd / totalPhysicalBunches : sup.default_price;

    const debtCreditAmountUsd = Number((-totalAffectedBunches * avgBunchPrice).toFixed(2));
    const netPayableUsd = Number(Math.max(0, grossAmountUsd + debtCreditAmountUsd).toFixed(2));

    const price60 = getSupplierBunchPrice(sup, '60', 'BLANCO', activeSpecialPeriod);
    const price65 = getSupplierBunchPrice(sup, '65', 'BLANCO', activeSpecialPeriod);
    const price70 = getSupplierBunchPrice(sup, '70', 'BLANCO', activeSpecialPeriod);

    supplierSettlements.push({
      supplierId: sup.id,
      supplierCode: sup.code,
      supplierName: sup.name,
      supplierType: sup.supplier_type,
      phoneWhatsapp: sup.phone_whatsapp,
      bunches60,
      price60,
      subtotal60: Number(subtotal60.toFixed(2)),
      bunches65,
      price65,
      subtotal65: Number(subtotal65.toFixed(2)),
      bunches70,
      price70,
      subtotal70: Number(subtotal70.toFixed(2)),
      totalOfferedBunches,
      totalPhysicalBunches,
      totalAffectedBunches,
      grossAmountUsd,
      debtCreditAmountUsd,
      netPayableUsd,
    });
  }

  // Calcular sobrantes de HOY que deben GUARDARSE para pedidos FIJOS de MAÑANA
  const tomorrowFixedReserves: TomorrowFixedReserveItem[] = [];
  for (const cb of colorBalances) {
    if (cb.balanceBunches <= 0) continue;
    let tomorrowDemandBunches = 0;
    const tomorrowCustomers: string[] = [];
    for (const tc of tomorrowFixedCustomers) {
      const qty = Number(tc.demand_by_color_bunches?.[cb.color] ?? 0);
      if (qty > 0) {
        tomorrowDemandBunches += qty;
        tomorrowCustomers.push(`${tc.name} (${qty} bch)`);
      }
    }
    if (tomorrowDemandBunches > 0) {
      const surplusToday = Number(cb.balanceBunches.toFixed(1));
      const tomDemand = Number(tomorrowDemandBunches.toFixed(1));
      tomorrowFixedReserves.push({
        color: cb.color,
        label: cb.label,
        softBg: cb.softBg,
        textColor: cb.textColor,
        borderColor: cb.borderColor,
        surplusTodayBunches: surplusToday,
        tomorrowDemandBunches: tomDemand,
        reserveBunches: Number(Math.min(surplusToday, tomDemand).toFixed(1)),
        tomorrowDayName,
        tomorrowCustomers,
      });
    }
  }

  return {
    colorBalances,
    allocations,
    customerSummaries,
    supplierSettlements,
    tomorrowFixedReserves,
    todayDayName,
    tomorrowDayName,
    totalSupplyBunches,
    totalDemandBunches,
    totalAssignedBunches,
    netBalanceBunches: totalSupplyBunches - totalDemandBunches,
  };
}

/**
 * Diccionario ampliado de sinónimos, errores de tipeo frecuentes (ej. "blando" -> BLANCO)
 * y abreviaturas de finca/clientes para los 14 colores oficiales.
 */
const COLOR_SYNONYMS: Array<{ code: FlowerColorCode; patterns: RegExp[] }> = [
  {
    code: 'BLANCO',
    patterns: [
      /\bBLANCOS?\b/,
      /\bBLANDOS?\b/,
      /\bBLNCO\b/,
      /\bBLANC\b/,
      /\bBCO\b/,
      /\bBL\b/,
      /\bWHITE\b/,
      /\bNATURAL\b/,
    ],
  },
  {
    code: 'MORADO',
    patterns: [/\bMORADOS?\b/, /\bMORDO\b/, /\bMRD\b/, /\bMOR\b/, /\bPURPLE\b/],
  },
  {
    code: 'LAVENDER',
    patterns: [/\bLAVENDER\b/, /\bLAVANDER\b/, /\bLAVANDA\b/, /\bLAV\b/],
  },
  {
    code: 'FUXIA',
    patterns: [/\bFUXIAS?\b/, /\bFUCSIAS?\b/, /\bFUXSIA\b/, /\bFUX\b/, /\bFUC\b/, /\bHOT\s*PINK\b/],
  },
  {
    code: 'ROSADO',
    patterns: [/\bROSADOS?\b/, /\bROSA\b/, /\bROS\b/, /\bPINK\b/],
  },
  {
    code: 'AMARILLO',
    patterns: [/\bAMARILLOS?\b/, /\bAMARILO\b/, /\bAMAR\b/, /\bAMA\b/, /\bYELLOW\b/],
  },
  {
    code: 'APRICO',
    patterns: [/\bAPRICOT?\b/, /\bAPRICOS?\b/, /\bDAMASCO\b/, /\bMELOCOTON\b/, /\bAPR\b/, /\bPEACH\b/],
  },
  {
    code: 'REDISH',
    patterns: [/\bREDISH\b/, /\bREDDISH\b/, /\bREDIS\b/, /\bROJIZO\b/, /\bROJO\b/, /\bRED\b/],
  },
  {
    code: 'RUBI',
    patterns: [/\bRUBIS?\b/, /\bRUBY\b/, /\bVINO\b/],
  },
  {
    code: 'BEBE',
    patterns: [/\bBEBES?\b/, /\bBEBI\b/, /\bBABY\s*PINK\b/, /\bBABY\b/, /\bROSADO\s*BEBE\b/],
  },
  {
    code: 'MAUVE',
    patterns: [/\bMAUVE\b/, /\bMALVA\b/, /\bMAU\b/],
  },
  {
    code: 'BICOLOR',
    patterns: [/\bBICOLOR\b/, /\bBICO\b/, /\bBIC\b/, /\bDOS\s*TONOS\b/],
  },
  {
    code: 'ASSORTED',
    patterns: [/\bASSORTED\b/, /\bASORTED\b/, /\bSURTIDO\b/, /\bMIXTO\b/, /\bARCOIRIS\b/, /\bRAINBOW\b/],
  },
  {
    code: 'MOLUCELLAS',
    patterns: [/\bMOLUCELLAS?\b/, /\bMOLUCELAS?\b/, /\bMOLU\b/, /\bCAMPANAS\b/],
  },
];

function matchColorInSegment(segment: string): FlowerColorCode | null {
  for (const entry of COLOR_SYNONYMS) {
    if (entry.patterns.some((regex) => regex.test(segment))) {
      return entry.code;
    }
  }
  return null;
}

/**
 * Analizador Inteligente de Texto para Oferta de Proveedores (100% EN BONCHES).
 * Ejemplo: "25 BLANCO 70cm, 15 MORADO 65cm, 10 FUXIA 60cm" -> 25 bonches, 15 bonches, 10 bonches.
 */
export function parseSmartFlowerText(
  rawText: string,
  defaultMeasure: StemMeasure = '70'
): Array<{ color: FlowerColorCode; measure: StemMeasure; bunches: number }> {
  const results: Array<{
    color: FlowerColorCode;
    measure: StemMeasure;
    bunches: number;
  }> = [];

  if (!rawText.trim()) return results;

  const normalized = rawText
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const segments = normalized
    .split(/[,;\n/|]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const segment of segments) {
    const matchedColor = matchColorInSegment(segment);
    if (!matchedColor) continue;

    let measure: StemMeasure = defaultMeasure;
    if (/\b60\s*(CM|CENTIMETROS?)?\b/.test(segment)) measure = '60';
    else if (/\b65\s*(CM|CENTIMETROS?)?\b/.test(segment)) measure = '65';
    else if (/\b70\s*(CM|CENTIMETROS?)?\b/.test(segment)) measure = '70';

    const cleanedWithoutMeasure = segment.replace(/\b(60|65|70)\s*(CM|CENTIMETROS?)?\b/g, ' ');
    const qtyMatch = cleanedWithoutMeasure.match(/\b(\d+(?:\.\d+)?)\b/);
    if (!qtyMatch) continue;

    const bunches = Number(qtyMatch[1]);
    if (bunches <= 0 || Number.isNaN(bunches)) continue;

    const existing = results.find((r) => r.color === matchedColor && r.measure === measure);
    if (existing) {
      existing.bunches = Number((existing.bunches + bunches).toFixed(1));
    } else {
      results.push({
        color: matchedColor,
        measure,
        bunches: Number(bunches.toFixed(1)),
      });
    }
  }

  return results;
}

export interface ParsedCustomerBoxOrderItem {
  color: FlowerColorCode;
  boxTypeId: string;
  bunchesPerBox: number;
  boxCount: number;
  totalBunches: number;
  isExplicitBunches: boolean;
}

/**
 * Analizador Inteligente de Pedidos de Clientes por Cajas (100% EN BONCHES):
 * - "2qb de blando" -> 2 cajas QB (12 bonches c/u) de BLANCO = 24 bonches
 * - "3hb morado, 1 tabaco fuxia, 2 octavo bebe, 1 full lavender"
 * - "15 bonches de rosado" -> 15 bonches directos
 */
export function parseCustomerOrderSmartText(
  rawText: string,
  boxPresets: readonly BoxTypePreset[],
  defaultCustomerBoxTypeId: string = 'QB'
): ParsedCustomerBoxOrderItem[] {
  const results: ParsedCustomerBoxOrderItem[] = [];
  if (!rawText.trim()) return results;

  const normalized = rawText
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const segments = normalized
    .split(/[,;\n/|]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const findPreset = (id: string): BoxTypePreset => {
    const found = boxPresets.find((b) => b.id.toUpperCase() === id.toUpperCase());
    if (found) return found;
    return (
      boxPresets.find((b) => b.id === defaultCustomerBoxTypeId) ?? {
        id: 'QB',
        name: 'QB (Quarter Box)',
        bunchesPerBox: 12,
      }
    );
  };

  for (const segment of segments) {
    const spacedSegment = segment.replace(/(\d+(?:\.\d+)?)\s*([A-Z]+)/g, '$1 $2');

    const matchedColor = matchColorInSegment(spacedSegment);
    if (!matchedColor) continue;

    const isExplicitBunches = /\b(BONCHES?|BUNCHES?|BCH)\b/.test(spacedSegment);

    let detectedPreset: BoxTypePreset | null = null;

    if (/\b(QB|QUARTER|CUARTO)\b/.test(spacedSegment)) {
      detectedPreset = findPreset('QB');
    } else if (/\b(HB|HALF|MEDIA)\b/.test(spacedSegment)) {
      detectedPreset = findPreset('HB');
    } else if (/\b(TABACO|TAB|TB)\b/.test(spacedSegment)) {
      detectedPreset = findPreset('TABACO');
    } else if (/\b(OCTAVO|OCT|MINI)\b/.test(spacedSegment)) {
      detectedPreset = findPreset('OCTAVO');
    } else if (/\b(FULL\s*BOX|FULL|FB)\b/.test(spacedSegment)) {
      detectedPreset = findPreset('FULL_BOX');
    } else {
      for (const custom of boxPresets) {
        const escaped = custom.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`\\b${escaped}\\b`).test(spacedSegment)) {
          detectedPreset = custom;
          break;
        }
      }
    }

    const activePreset = detectedPreset ?? findPreset(defaultCustomerBoxTypeId);

    const cleaned = spacedSegment.replace(/\b(60|65|70|80)\s*(CM|CENTIMETROS?)?\b/g, ' ');
    const qtyMatch = cleaned.match(/\b(\d+(?:\.\d+)?)\b/);
    if (!qtyMatch) continue;

    const qty = Number(qtyMatch[1]);
    if (qty <= 0 || Number.isNaN(qty)) continue;

    let totalBunches = 0;
    let boxCount = 0;

    if (isExplicitBunches) {
      totalBunches = Number(qty.toFixed(1));
      boxCount = Number((totalBunches / activePreset.bunchesPerBox).toFixed(2));
    } else {
      boxCount = qty;
      totalBunches = Number((qty * activePreset.bunchesPerBox).toFixed(1));
    }

    const existing = results.find((r) => r.color === matchedColor);
    if (existing) {
      existing.boxCount = Number((existing.boxCount + boxCount).toFixed(2));
      existing.totalBunches = Number((existing.totalBunches + totalBunches).toFixed(1));
      if (detectedPreset) {
        existing.boxTypeId = detectedPreset.id;
        existing.bunchesPerBox = detectedPreset.bunchesPerBox;
      }
    } else {
      results.push({
        color: matchedColor,
        boxTypeId: activePreset.id,
        bunchesPerBox: activePreset.bunchesPerBox,
        boxCount,
        totalBunches,
        isExplicitBunches,
      });
    }
  }

  return results;
}

/**
 * Calcula Año ISO y Semana ISO (1-53) para una fecha dada.
 */
export function getIsoWeekInfo(dateInput: Date = new Date()): {
  isoYear: number;
  isoMonth: number;
  isoWeek: number;
} {
  const date = new Date(Date.UTC(dateInput.getFullYear(), dateInput.getMonth(), dateInput.getDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return {
    isoYear: date.getUTCFullYear(),
    isoMonth: dateInput.getMonth() + 1,
    isoWeek: weekNo,
  };
}
