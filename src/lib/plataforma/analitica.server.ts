import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { authenticate, readGroup } from '@/lib/odoo/client';
import { getServerOdooConfig } from '@/lib/odoo/serverConfig';
import { getBogotaCalendarDate, roundCurrency } from '@/lib/comisiones/bonoPlataforma';
import { previousFinancialRange, type FinancialRange } from '@/lib/gerencia/finanzas';
import { FinancialDataError, getOdooReportCompany, readIds } from '@/lib/gerencia/finanzas.server';
import {
  buildPlatformClients, buildPlatformMonths, isPlatformOrder, monthsEnding, orderDate, sharePercent, summarizeOrders, topOrderCompanies,
  type PlatformAnalytics, type PlatformCompany, type PortalOrderRow,
} from './analitica';

type Row = Record<string, unknown>;
const relationId = (value: unknown) => (Array.isArray(value) && Number.isSafeInteger(value[0]) && value[0] > 0 ? Number(value[0]) : null);
const relationName = (value: unknown) => (Array.isArray(value) && typeof value[1] === 'string' ? value[1] : null);
const monthKey = (row: Row) => (row.__range as Record<string, { from?: string }> | undefined)?.['invoice_date:month']?.from?.slice(0, 7) ?? null;
/** Las líneas de producto de facturas de cliente van al crédito: la venta neta es el saldo con signo contrario. */
const lineSales = (rows: Row[]) => roundCurrency(rows.reduce((sum, row) => sum - Number(row.balance ?? 0), 0));
const moveSales = (rows: Row[]) => roundCurrency(rows.reduce((sum, row) => sum + Number(row.amount_untaxed_signed ?? 0), 0));

async function loadPortalOrders(admin: SupabaseClient): Promise<PortalOrderRow[]> {
  const orders: PortalOrderRow[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await admin.from('pedidos').select('id, empresa_id, valor_total_cop, estado, fecha_creacion, fecha_aprobacion, odoo_sale_order_id').order('id').range(offset, offset + 999);
    if (error) throw new FinancialDataError('No se pudieron leer los pedidos de la plataforma.');
    orders.push(...((data ?? []) as PortalOrderRow[]));
    if ((data?.length ?? 0) < 1000) return orders;
  }
}

type CompanyRow = { id: string; nombre: string; odoo_partner_id: number; created_at: string };
type AdvisorRow = { empresa_id: string; usuario: { nombre: string | null; apellido: string | null } | { nombre: string | null; apellido: string | null }[] | null };

async function loadCompanies(admin: SupabaseClient): Promise<(CompanyRow & { advisor: string | null })[]> {
  const [companies, advisors] = await Promise.all([
    admin.from('empresas').select('id, nombre, odoo_partner_id, created_at').order('nombre').limit(1000),
    admin.from('asesor_empresas').select('empresa_id, usuario:usuarios(nombre, apellido)').eq('activo', true).limit(1000),
  ]);
  if (companies.error || advisors.error) throw new FinancialDataError('No se pudieron leer las empresas de la plataforma.');
  const names = new Map<string, string[]>();
  for (const row of (advisors.data ?? []) as AdvisorRow[]) {
    const user = Array.isArray(row.usuario) ? row.usuario[0] : row.usuario;
    const name = [user?.nombre, user?.apellido].filter(Boolean).join(' ');
    if (name) names.set(row.empresa_id, [...(names.get(row.empresa_id) ?? []), name]);
  }
  return ((companies.data ?? []) as CompanyRow[]).map((row) => ({ ...row, advisor: names.get(row.id)?.join(', ') ?? null }));
}

/**
 * Plataforma B2B en un período: pedidos aprobados en el portal y lo facturado en Odoo desde esos pedidos
 * (líneas de factura vinculadas a sus órdenes de venta, menos notas crédito), con su participación en la venta total.
 * Lecturas agregadas de solo lectura en Odoo.
 */
export async function getPlatformAnalytics(admin: SupabaseClient, range: FinancialRange): Promise<PlatformAnalytics> {
  const previousRange = previousFinancialRange(range);
  const months = monthsEnding(range.to.slice(0, 7), 6);
  const [orders, companies] = await Promise.all([loadPortalOrders(admin), loadCompanies(admin)]);
  const portalOrderIds = [...new Set(orders.map((order) => Number(order.odoo_sale_order_id)).filter((id) => Number.isSafeInteger(id) && id > 0))];
  const inRange = orders.filter((order) => inside(orderDate(order), range));
  const companyIds = [...new Set(inRange.filter(isPlatformOrder).map((order) => order.empresa_id))];
  const names = new Map(companies.map((company) => [company.id, company.nombre]));

  const config = await getServerOdooConfig();
  if (!config) throw new FinancialDataError('No está configurada la conexión Odoo.', 503);
  const session = await authenticate(config);
  const company = await getOdooReportCompany(session);
  const portalLines = (from: string, to: string) => [
    ['company_id', '=', company.id], ['parent_state', '=', 'posted'], ['move_id.move_type', 'in', ['out_invoice', 'out_refund']], ['display_type', '=', 'product'],
    ['invoice_date', '>=', from], ['invoice_date', '<=', to], ['sale_line_ids.order_id', 'in', portalOrderIds],
  ];
  const allSales = (from: string, to: string) => [
    ['company_id', '=', company.id], ['state', '=', 'posted'], ['move_type', 'in', ['out_invoice', 'out_refund']], ['invoice_date', '>=', from], ['invoice_date', '<=', to],
  ];
  const portal = (from: string, to: string, groupby: string[]) => (portalOrderIds.length
    ? readGroup('account.move.line', portalLines(from, to), ['balance:sum'], groupby, { session }) : Promise.resolve([] as Row[]));
  const evolutionFrom = `${months[0]}-01`;
  // Las facturas se agrupan por cliente comercial: la empresa puede estar vinculada a uno de sus contactos.
  const partners = await readIds(session, 'res.partner', companies.map((row) => Number(row.odoo_partner_id)), ['id', 'commercial_partner_id']);
  const customerByPartner = new Map(partners.map((row) => [Number(row.id), relationId(row.commercial_partner_id)]));
  const platformCompanies: PlatformCompany[] = companies.map((row) => ({
    id: row.id, name: row.nombre, advisor: row.advisor, customerId: customerByPartner.get(Number(row.odoo_partner_id)) ?? null, registered: getBogotaCalendarDate(new Date(row.created_at)),
  }));
  const customerIds = [...new Set(platformCompanies.flatMap((row) => row.customerId ?? []))];
  const [portalRange, portalPrevious, portalClients, portalMonths, totalRange, totalPrevious, totalMonths, customerSales] = await Promise.all([
    portal(range.from, range.to, ['company_id']),
    portal(previousRange.from, previousRange.to, ['company_id']),
    portal(range.from, range.to, ['partner_id']),
    portal(evolutionFrom, range.to, ['invoice_date:month']),
    readGroup('account.move', allSales(range.from, range.to), ['amount_untaxed_signed:sum'], ['company_id'], { session }),
    readGroup('account.move', allSales(previousRange.from, previousRange.to), ['amount_untaxed_signed:sum'], ['company_id'], { session }),
    readGroup('account.move', allSales(evolutionFrom, range.to), ['amount_untaxed_signed:sum'], ['invoice_date:month'], { session }),
    readGroup('account.move', [...allSales(range.from, range.to), ['commercial_partner_id', 'in', customerIds]], ['amount_untaxed_signed:sum'], ['commercial_partner_id'], { session }),
  ]);
  const byMonth = (rows: Row[], sum: (rows: Row[]) => number) => {
    const values = new Map<string, number>();
    for (const row of rows) {
      const month = monthKey(row);
      if (month) values.set(month, roundCurrency((values.get(month) ?? 0) + sum([row])));
    }
    return values;
  };

  const portalTotal = lineSales(portalRange);
  const total = moveSales(totalRange);
  const previousPortal = lineSales(portalPrevious);
  const previousTotal = moveSales(totalPrevious);
  const warnings: string[] = [];
  const pendingApproval = inRange.filter((order) => order.estado === 'en_aprobacion').length;
  const withoutOdoo = inRange.filter((order) => isPlatformOrder(order) && !order.odoo_sale_order_id).length;
  if (pendingApproval) warnings.push(`${pendingApproval} ${pendingApproval === 1 ? 'pedido del período sigue' : 'pedidos del período siguen'} en aprobación; cuentan cuando se aprueben.`);
  if (withoutOdoo) warnings.push(`${withoutOdoo} ${withoutOdoo === 1 ? 'pedido aprobado no tiene' : 'pedidos aprobados no tienen'} orden de venta en Odoo, así que su facturación no se puede rastrear.`);

  const byCustomer = (rows: Row[], field: string, sum: (rows: Row[]) => number) => new Map(rows.flatMap((row) => {
    const id = relationId(row[field]);
    return id === null ? [] : [[id, sum([row])] as const];
  }));
  const clients = buildPlatformClients(platformCompanies, orders, range, byCustomer(customerSales, 'commercial_partner_id', moveSales), byCustomer(portalClients, 'partner_id', lineSales));
  const unassigned = roundCurrency(portalTotal - clients.reduce((sum, client) => sum + client.portal, 0));
  if (unassigned) warnings.push(`${unassigned.toLocaleString('es-CO', { style: 'currency', currency: 'COP' })} facturados desde pedidos del portal están a nombre de un cliente que no corresponde a una empresa de la plataforma. No aparecen en la tabla de clientes.`);

  return {
    range, previousRange, generatedAt: new Date().toISOString(),
    orders: {
      ...summarizeOrders(orders, range), previous: summarizeOrders(orders, previousRange), pendingApproval, withoutOdoo,
      topCompanies: topOrderCompanies(orders, range, names, companyIds.length),
    },
    invoiced: {
      portal: portalTotal, total, sharePercent: sharePercent(portalTotal, total),
      previousPortal, previousTotal, previousSharePercent: sharePercent(previousPortal, previousTotal),
      topClients: portalClients
        .map((row) => ({ partnerId: relationId(row.partner_id), name: relationName(row.partner_id) ?? 'Cliente sin identificar', net: lineSales([row]) }))
        .sort((a, b) => b.net - a.net || a.name.localeCompare(b.name, 'es')),
    },
    clients,
    monthly: buildPlatformMonths(months, orders, byMonth(portalMonths, lineSales), byMonth(totalMonths, moveSales), range.to),
    warnings,
  };
}

function inside(date: string, range: FinancialRange) {
  return date >= range.from && date <= range.to;
}
