import { getBogotaCalendarDate } from '@/lib/comisiones/bonoPlataforma';
import type { FinancialRange } from '@/lib/gerencia/finanzas';

/**
 * Analítica de la plataforma B2B: pedidos hechos en el portal (fuente: plataforma) y lo facturado en Odoo
 * desde esos pedidos, con su participación en las ventas totales (fuente: Odoo).
 */
export interface PortalOrderRow {
  id: string; empresa_id: string; valor_total_cop: number | string | null; estado: string;
  fecha_creacion: string; fecha_aprobacion: string | null; odoo_sale_order_id: number | null;
}
export interface OrdersSummary { count: number; value: number; companies: number; averageTicket: number | null }
export interface PlatformMonth { month: string; orders: number; ordersValue: number; portalInvoiced: number; totalSales: number; sharePercent: number | null }
export interface PlatformAnalytics {
  range: FinancialRange;
  previousRange: FinancialRange;
  generatedAt: string;
  orders: OrdersSummary & { previous: OrdersSummary; pendingApproval: number; withoutOdoo: number; topCompanies: { id: string; name: string; count: number; value: number }[] };
  invoiced: {
    portal: number; total: number; sharePercent: number | null;
    previousPortal: number; previousTotal: number; previousSharePercent: number | null;
    topClients: { partnerId: number | null; name: string; net: number }[];
  };
  monthly: PlatformMonth[];
  clients: PlatformClient[];
  warnings: string[];
}
/** Situación en el período, sin umbrales de inactividad: Gerencia no los ha definido. */
export type PlatformClientStatus = 'pidio' | 'sin_pedidos' | 'nunca';
export const PLATFORM_CLIENT_STATUS: Record<PlatformClientStatus, string> = {
  pidio: 'Pidió en el período', sin_pedidos: 'Sin pedidos en el período', nunca: 'Nunca ha pedido',
};
/** Empresa montada en la plataforma: sus pedidos en el portal y toda su compra en Odoo, por el portal o por otros canales. */
export interface PlatformClient {
  id: string; name: string; advisor: string | null; status: PlatformClientStatus;
  orders: number; ordersValue: number; lastOrder: string | null;
  portal: number; other: number; total: number; sharePercent: number | null;
}
export interface PlatformCompany { id: string; name: string; customerId: number | null; advisor: string | null; registered: string }

/** Pedido de plataforma: enviado y aprobado (por el cliente o automático), no rechazado. Mismo criterio de la liquidación. */
export const isPlatformOrder = (order: Pick<PortalOrderRow, 'estado' | 'fecha_aprobacion'>) => Boolean(order.fecha_aprobacion) && !['rechazado', 'borrador', 'en_aprobacion'].includes(order.estado);
/** Fecha calendario en Bogotá del pedido (se guarda en UTC). */
export const orderDate = (order: Pick<PortalOrderRow, 'fecha_creacion'>) => getBogotaCalendarDate(new Date(order.fecha_creacion));
export const orderValue = (order: Pick<PortalOrderRow, 'valor_total_cop'>) => {
  const value = Number(order.valor_total_cop ?? 0);
  return Number.isFinite(value) ? value : 0;
};
export const sharePercent = (part: number, total: number) => (total > 0 ? Math.round(part / total * 1000) / 10 : null);
const inRange = (date: string, range: FinancialRange) => date >= range.from && date <= range.to;

export function summarizeOrders(orders: readonly PortalOrderRow[], range: FinancialRange): OrdersSummary {
  const selected = orders.filter((order) => isPlatformOrder(order) && inRange(orderDate(order), range));
  const value = Math.round(selected.reduce((sum, order) => sum + orderValue(order), 0) * 100) / 100;
  return { count: selected.length, value, companies: new Set(selected.map((order) => order.empresa_id)).size, averageTicket: selected.length ? Math.round(value / selected.length) : null };
}

export function topOrderCompanies(orders: readonly PortalOrderRow[], range: FinancialRange, names: ReadonlyMap<string, string>, limit = 10) {
  const groups = new Map<string, { count: number; value: number }>();
  for (const order of orders) {
    if (!isPlatformOrder(order) || !inRange(orderDate(order), range)) continue;
    const entry = groups.get(order.empresa_id) ?? { count: 0, value: 0 };
    entry.count++;
    entry.value += orderValue(order);
    groups.set(order.empresa_id, entry);
  }
  return [...groups].map(([id, entry]) => ({ id, name: names.get(id) ?? 'Empresa sin nombre', count: entry.count, value: Math.round(entry.value * 100) / 100 }))
    .sort((a, b) => b.value - a.value || b.count - a.count || a.name.localeCompare(b.name, 'es')).slice(0, limit);
}

/** Los `count` meses calendario que terminan en `month` (incluido), del más antiguo al más reciente. */
export function monthsEnding(month: string, count: number): string[] {
  const [year, value] = month.split('-').map(Number);
  return Array.from({ length: count }, (_, index) => new Date(Date.UTC(year, value - count + index, 1)).toISOString().slice(0, 7));
}

export function buildPlatformMonths(
  months: readonly string[], orders: readonly PortalOrderRow[], portalByMonth: ReadonlyMap<string, number>, totalByMonth: ReadonlyMap<string, number>, lastDay: string,
): PlatformMonth[] {
  return months.map((month) => {
    const selected = orders.filter((order) => {
      const date = orderDate(order);
      return isPlatformOrder(order) && date.slice(0, 7) === month && date <= lastDay;
    });
    const portalInvoiced = portalByMonth.get(month) ?? 0;
    const totalSales = totalByMonth.get(month) ?? 0;
    return {
      month, orders: selected.length, ordersValue: Math.round(selected.reduce((sum, order) => sum + orderValue(order), 0) * 100) / 100,
      portalInvoiced, totalSales, sharePercent: sharePercent(portalInvoiced, totalSales),
    };
  });
}

/** `total` y `portal` son ventas netas de Odoo por cliente comercial. Las empresas montadas después del período no aparecen. */
export function buildPlatformClients(
  companies: readonly PlatformCompany[], orders: readonly PortalOrderRow[], range: FinancialRange, total: ReadonlyMap<number, number>, portal: ReadonlyMap<number, number>,
): PlatformClient[] {
  const byCompany = new Map<string, PortalOrderRow[]>();
  for (const order of orders) if (isPlatformOrder(order) && orderDate(order) <= range.to) byCompany.set(order.empresa_id, [...(byCompany.get(order.empresa_id) ?? []), order]);
  return companies.filter((company) => company.registered <= range.to || byCompany.has(company.id)).map((company) => {
    const placed = byCompany.get(company.id) ?? [];
    const current = summarizeOrders(placed, range);
    const sales = total.get(company.customerId ?? -1) ?? 0;
    const fromPortal = portal.get(company.customerId ?? -1) ?? 0;
    return {
      id: company.id, name: company.name, advisor: company.advisor, status: current.count ? 'pidio' as const : placed.length ? 'sin_pedidos' as const : 'nunca' as const,
      orders: current.count, ordersValue: current.value, lastOrder: placed.map(orderDate).sort().at(-1) ?? null,
      portal: fromPortal, other: Math.round((sales - fromPortal) * 100) / 100, total: sales, sharePercent: sharePercent(fromPortal, sales),
    };
  }).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'es'));
}
