import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { roundCurrency } from '@/lib/comisiones/bonoPlataforma';
import { getFinancialReport } from './finanzas.server';
import type { BusinessUnitSummary, FinancialGroup, FinancialRange } from './finanzas';
import { percentChange, shiftDateYear } from './resumen';

export interface AdvisorPerformanceRow {
  key: string;
  odooUserId: number | null;
  portalAdvisorId: string | null;
  name: string;
  sales: number;
  previousSales: number;
  previousYearSales: number;
  changeVsPrevious: number | null;
  changeVsPreviousYear: number | null;
  profit: number | null;
  marginPercent: number | null;
  invoiceCount: number;
  clientCount: number;
  averageInvoice: number | null;
  lowMarginSales: number;
  veryLowMarginSales: number;
  goal: number | null;
  goalProgress: number | null;
  portalOrders: { count: number; value: number };
  leads: { assigned: number; converted: number };
}

export interface AdvisorPerformanceReport {
  range: FinancialRange;
  previousRange: FinancialRange;
  previousYearRange: FinancialRange;
  generatedAt: string;
  singleMonth: string | null;
  rows: AdvisorPerformanceRow[];
  businessUnits: BusinessUnitSummary[];
  totals: { sales: number; previousSales: number; previousYearSales: number };
}

/** El rango cubre un solo mes calendario (del día 1 a fin de mes o a hoy): entonces aplica la meta mensual. */
function singleMonthOf(range: FinancialRange): string | null {
  return range.from.endsWith('-01') && range.from.slice(0, 7) === range.to.slice(0, 7) ? range.from.slice(0, 7) : null;
}

const round = (value: number) => Math.round(value * 100) / 100;

/**
 * Rendimiento de las asesoras en un período (Odoo, solo lectura): ventas, variación contra el período anterior
 * y el mismo período del año anterior, utilidad, margen, facturas, clientes, ventas con margen menor al 15 %,
 * meta (si el período es un mes), pedidos del portal de sus empresas y leads asignados y convertidos.
 */
export async function getAdvisorPerformance(admin: SupabaseClient, range: FinancialRange): Promise<AdvisorPerformanceReport> {
  const previousYearRange = { from: shiftDateYear(range.from), to: shiftDateYear(range.to) };
  const current = await getFinancialReport(admin, range, { page: 1 });
  const [previous, previousYear] = await Promise.all([
    getFinancialReport(admin, current.previousRange, { page: 1 }),
    getFinancialReport(admin, previousYearRange, { page: 1 }),
  ]);
  const salesByKey = (groups: FinancialGroup[]) => new Map(groups.map((group) => [group.key, group.netSales]));
  const [previousSales, previousYearSales] = [salesByKey(previous.advisors), salesByKey(previousYear.advisors)];
  const singleMonth = singleMonthOf(range);
  const portalIds = current.advisors.map((group) => group.portalAdvisorId).filter((id): id is string => Boolean(id));

  const [goals, assignments, orders, leads] = await Promise.all([
    singleMonth && portalIds.length
      ? admin.from('metas_comerciales').select('asesor_id, valor').eq('mes', `${singleMonth}-01`).in('asesor_id', portalIds)
      : Promise.resolve({ data: [], error: null }),
    portalIds.length ? admin.from('asesor_empresas').select('usuario_id, empresa_id').in('usuario_id', portalIds) : Promise.resolve({ data: [], error: null }),
    admin.from('pedidos').select('empresa_id, valor_total_cop, estado, fecha_aprobacion')
      .gte('fecha_creacion', `${range.from}T05:00:00Z`).lt('fecha_creacion', `${new Date(Date.parse(`${range.to}T05:00:00Z`) + 86_400_000).toISOString()}`)
      .not('fecha_aprobacion', 'is', null).neq('estado', 'rechazado').limit(5000),
    portalIds.length
      ? admin.from('leads').select('asignado_a, estado').in('asignado_a', portalIds)
        .gte('created_at', `${range.from}T05:00:00Z`).lt('created_at', `${new Date(Date.parse(`${range.to}T05:00:00Z`) + 86_400_000).toISOString()}`).limit(5000)
      : Promise.resolve({ data: [], error: null }),
  ]);
  // Metas: si falta la migración 057 la consulta falla y simplemente no se muestran.
  const goalByAdvisor = new Map((goals.error ? [] : goals.data ?? []).map((row) => [row.asesor_id as string, Number(row.valor)]));
  const advisorsByCompany = new Map<string, string[]>();
  for (const row of assignments.data ?? []) advisorsByCompany.set(row.empresa_id, [...(advisorsByCompany.get(row.empresa_id) ?? []), row.usuario_id]);
  const portalOrders = new Map<string, { count: number; value: number }>();
  for (const order of orders.data ?? []) {
    for (const advisorId of advisorsByCompany.get(order.empresa_id) ?? []) {
      const entry = portalOrders.get(advisorId) ?? { count: 0, value: 0 };
      entry.count++;
      entry.value = round(entry.value + Number(order.valor_total_cop ?? 0));
      portalOrders.set(advisorId, entry);
    }
  }
  const leadStats = new Map<string, { assigned: number; converted: number }>();
  for (const lead of leads.error ? [] : leads.data ?? []) {
    const entry = leadStats.get(lead.asignado_a) ?? { assigned: 0, converted: 0 };
    entry.assigned++;
    if (lead.estado === 'convertido') entry.converted++;
    leadStats.set(lead.asignado_a, entry);
  }

  const rows = current.advisors.map((group): AdvisorPerformanceRow => {
    const previousValue = previousSales.get(group.key) ?? 0;
    const previousYearValue = previousYearSales.get(group.key) ?? 0;
    const goal = group.portalAdvisorId ? goalByAdvisor.get(group.portalAdvisorId) ?? null : null;
    const veryLowMarginSales = group.commissionBreakdown?.find((row) => row.kind === 'very_low_margin')?.netSales ?? 0;
    return {
      key: group.key, odooUserId: group.id, portalAdvisorId: group.portalAdvisorId ?? null, name: group.name,
      sales: group.netSales, previousSales: previousValue, previousYearSales: previousYearValue,
      changeVsPrevious: percentChange(group.netSales, previousValue), changeVsPreviousYear: percentChange(group.netSales, previousYearValue),
      profit: group.profit, marginPercent: group.marginPercent, invoiceCount: group.invoiceCount, clientCount: group.clientCount, averageInvoice: group.averageInvoice,
      lowMarginSales: roundCurrency((group.commissionBreakdown?.find((row) => row.kind === 'low_margin')?.netSales ?? 0) + veryLowMarginSales),
      veryLowMarginSales,
      goal, goalProgress: goal && goal > 0 ? Math.round(group.netSales / goal * 1000) / 10 : null,
      portalOrders: group.portalAdvisorId ? portalOrders.get(group.portalAdvisorId) ?? { count: 0, value: 0 } : { count: 0, value: 0 },
      leads: group.portalAdvisorId ? leadStats.get(group.portalAdvisorId) ?? { assigned: 0, converted: 0 } : { assigned: 0, converted: 0 },
    };
  }).sort((a, b) => b.sales - a.sales);

  return {
    range, previousRange: current.previousRange, previousYearRange, generatedAt: current.generatedAt, singleMonth, rows, businessUnits: current.businessUnits,
    totals: { sales: current.totals.netSales, previousSales: previous.totals.netSales, previousYearSales: previousYear.totals.netSales },
  };
}
