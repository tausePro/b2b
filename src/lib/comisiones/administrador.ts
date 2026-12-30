import { PLATFORM_BONUS_START_DATE, roundCurrency } from './bonoPlataforma';
import { LOW_MARGIN_COMMISSION_THRESHOLD, NO_COMMISSION_MARGIN_THRESHOLD } from './habitual';
import type { FinancialLine } from '@/lib/gerencia/finanzas';

/**
 * Comisión de Carlos Andrés Muñoz Villa (Compras): 0,1 % de la venta neta sin IVA de toda la compañía (todas las asesoras y facturas sin vendedor),
 * con las mismas condiciones de margen de las asesoras. Empaques es una unidad de negocio aparte y no comisiona.
 * Gerencia corrigió la tasa el 2026-12-30 y elige desde qué mes rige; los anteriores conservan el 0,01 % que se calculaba antes.
 */
export const ADMIN_COMMISSION_RATE = 0.1;
export const ADMIN_COMMISSION_PREVIOUS_RATE = 0.01;
/** Primer mes que se puede consultar en Comisiones. */
export const ADMIN_COMMISSION_FIRST_MONTH = PLATFORM_BONUS_START_DATE.slice(0, 7);
/** Nombre en Odoo; en el portal su usuario es «Andrés Muñoz» (compras@imprima.com.co). */
export const ADMIN_COMMISSION_HOLDER = 'Carlos Andrés Muñoz Villa';

export type AdminCommissionTier = 'full' | 'half' | 'zero' | 'pending';
/** `share`: parte de la tasa que paga cada tramo. */
const ADMIN_COMMISSION_TIERS: readonly { tier: AdminCommissionTier; label: string; share: number | null }[] = [
  { tier: 'full', label: 'Margen desde 15%', share: 1 },
  { tier: 'half', label: 'Margen entre 10% y 15%', share: 0.5 },
  { tier: 'zero', label: 'Margen menor al 10%', share: 0 },
  { tier: 'pending', label: 'Sin costo o categoría verificados', share: null },
];

/** Mes desde el que rige el 0,1 %; `month: null` si Gerencia no lo ha elegido y aplica a todos. */
export interface AdminCommissionStart { month: string | null; chosenBy: string | null; chosenAt: string | null; canEdit: boolean; notice: string | null }

export function adminCommissionRate(period: string, startMonth: string | null): number {
  return startMonth !== null && period < startMonth ? ADMIN_COMMISSION_PREVIOUS_RATE : ADMIN_COMMISSION_RATE;
}

export function lastAdminCommissionStart(today: string): string {
  return `${Number(today.slice(0, 4)) + 1}-${today.slice(5, 7)}`;
}

/** Desde el primer mes consultable hasta un año adelante, para poder dejarlo listo antes de que empiece. */
export function validateAdminCommissionStart(value: unknown, today: string): string {
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) throw new Error('Elige un mes válido.');
  if (value < ADMIN_COMMISSION_FIRST_MONTH || value > lastAdminCommissionStart(today)) throw new Error('Elige un mes entre septiembre de 2026 y un año adelante.');
  return value;
}

export interface AdminCommissionTierSummary { tier: AdminCommissionTier; label: string; rate: number | null; netSales: number; commission: number | null; lineCount: number }
export interface AdminCommissionSummary {
  rate: number;
  /** Base: venta neta sin IVA, sin Empaques, con notas crédito restando. */
  netSales: number;
  /** Venta neta de Empaques, excluida de la base. */
  packagingSales: number;
  commission: number | null;
  knownCommission: number;
  pendingLines: number;
  tiers: AdminCommissionTierSummary[];
}

/** Tramo de una línea: `null` si es de Empaques (no comisiona). */
export function adminCommissionTier(line: Pick<FinancialLine, 'categoryKind' | 'netSales' | 'profit'>): AdminCommissionTier | null {
  if (line.categoryKind === 'packaging') return null;
  if (line.categoryKind === 'unknown') return 'pending';
  if (line.netSales === 0) return 'full';
  if (line.profit === null) return 'pending';
  const margin = roundCurrency(line.profit / line.netSales * 100);
  if (margin < NO_COMMISSION_MARGIN_THRESHOLD) return 'zero';
  return margin < LOW_MARGIN_COMMISSION_THRESHOLD ? 'half' : 'full';
}

/** Liquida la comisión de Compras del período: base por tramo de margen y comisión de cada tramo (redondeada una vez). */
export function summarizeAdminCommission(lines: readonly FinancialLine[], rate = ADMIN_COMMISSION_RATE): AdminCommissionSummary {
  const totals = new Map<AdminCommissionTier, { netSales: number; lineCount: number }>(ADMIN_COMMISSION_TIERS.map(({ tier }) => [tier, { netSales: 0, lineCount: 0 }]));
  let packagingSales = 0;
  for (const line of lines) {
    const tier = adminCommissionTier(line);
    if (tier === null) { packagingSales += line.netSales; continue; }
    const bucket = totals.get(tier)!;
    bucket.netSales += line.netSales;
    bucket.lineCount++;
  }
  const tiers = ADMIN_COMMISSION_TIERS.map(({ tier, label, share }) => {
    const { netSales, lineCount } = totals.get(tier)!;
    const tierRate = share === null ? null : rate * share;
    return { tier, label, rate: tierRate, netSales: roundCurrency(netSales), commission: tierRate === null ? null : roundCurrency(netSales * tierRate / 100), lineCount };
  });
  const pending = tiers.find((row) => row.tier === 'pending')!;
  const knownCommission = roundCurrency(tiers.reduce((sum, row) => sum + (row.commission ?? 0), 0));
  return {
    rate,
    netSales: roundCurrency(tiers.reduce((sum, row) => sum + row.netSales, 0)),
    packagingSales: roundCurrency(packagingSales),
    commission: pending.lineCount ? null : knownCommission,
    knownCommission, pendingLines: pending.lineCount, tiers,
  };
}
