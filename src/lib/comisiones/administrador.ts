import { roundCurrency } from './bonoPlataforma';
import { LOW_MARGIN_COMMISSION_THRESHOLD, NO_COMMISSION_MARGIN_THRESHOLD } from './habitual';
import type { FinancialLine } from '@/lib/gerencia/finanzas';

/**
 * Comisión de Andrés Muñoz (Compras): 0,1 % de la venta neta sin IVA de toda la compañía (todas las asesoras y facturas sin vendedor),
 * con las mismas condiciones de margen de las asesoras. Empaques es una unidad de negocio aparte y no comisiona.
 * Gerencia corrigió la tasa el 2026-12-30; hasta v2.14.73 se calculaba con 0,01 %.
 */
export const ADMIN_COMMISSION_RATE = 0.1;
export const ADMIN_COMMISSION_HOLDER = 'Andrés Muñoz · Compras';

export type AdminCommissionTier = 'full' | 'half' | 'zero' | 'pending';
export const ADMIN_COMMISSION_TIERS: readonly { tier: AdminCommissionTier; label: string; rate: number | null }[] = [
  { tier: 'full', label: 'Margen desde 15%', rate: ADMIN_COMMISSION_RATE },
  { tier: 'half', label: 'Margen entre 10% y 15%', rate: ADMIN_COMMISSION_RATE / 2 },
  { tier: 'zero', label: 'Margen menor al 10%', rate: 0 },
  { tier: 'pending', label: 'Sin costo o categoría verificados', rate: null },
];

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
export function summarizeAdminCommission(lines: readonly FinancialLine[]): AdminCommissionSummary {
  const totals = new Map<AdminCommissionTier, { netSales: number; lineCount: number }>(ADMIN_COMMISSION_TIERS.map(({ tier }) => [tier, { netSales: 0, lineCount: 0 }]));
  let packagingSales = 0;
  for (const line of lines) {
    const tier = adminCommissionTier(line);
    if (tier === null) { packagingSales += line.netSales; continue; }
    const bucket = totals.get(tier)!;
    bucket.netSales += line.netSales;
    bucket.lineCount++;
  }
  const tiers = ADMIN_COMMISSION_TIERS.map(({ tier, label, rate }) => {
    const { netSales, lineCount } = totals.get(tier)!;
    return { tier, label, rate, netSales: roundCurrency(netSales), commission: rate === null ? null : roundCurrency(netSales * rate / 100), lineCount };
  });
  const pending = tiers.find((row) => row.tier === 'pending')!;
  const knownCommission = roundCurrency(tiers.reduce((sum, row) => sum + (row.commission ?? 0), 0));
  return {
    rate: ADMIN_COMMISSION_RATE,
    netSales: roundCurrency(tiers.reduce((sum, row) => sum + row.netSales, 0)),
    packagingSales: roundCurrency(packagingSales),
    commission: pending.lineCount ? null : knownCommission,
    knownCommission, pendingLines: pending.lineCount, tiers,
  };
}
