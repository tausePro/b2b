import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { getInvoiceLineBase, roundCurrency } from '@/lib/comisiones/bonoPlataforma';
import { authenticate, readGroup, searchRead, type OdooSession } from '@/lib/odoo/client';
import { getServerOdooConfig } from '@/lib/odoo/serverConfig';
import { FinancialDataError, getOdooReportCompany, readIds, searchAll } from './finanzas.server';
import {
  summarizeCustomerMonths, summarizeCustomerProducts,
  type CustomerDocument, type CustomerInvoiceLine, type CustomerProductInfo, type CustomerProductsReport, type CustomerSales, type CustomerSalesList, type CustomerSearchResult,
} from './productosCliente';
import { shiftMonth } from './resumen';

type Row = Record<string, unknown>;
const MAX_LINES = 20000;
const MAX_MATCHES = 1000;
export const CUSTOMER_SEARCH_LIMIT = 50;
const relationId = (value: unknown) => (Array.isArray(value) && Number.isSafeInteger(value[0]) && value[0] > 0 ? value[0] as number : null);
const relationName = (value: unknown) => (Array.isArray(value) && typeof value[1] === 'string' ? value[1] : null);
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

function assertRange(range: { from: string; to: string }) {
  if (!isDate(range.from) || !isDate(range.to) || range.from > range.to
    || (Date.parse(`${range.to}T00:00:00Z`) - Date.parse(`${range.from}T00:00:00Z`)) / 86400000 > 731) {
    throw new FinancialDataError('Revisa el período: fechas válidas y máximo dos años.', 400);
  }
}

async function openSession(): Promise<{ session: OdooSession; company: { id: number; name: string } }> {
  const config = await getServerOdooConfig();
  if (!config) throw new FinancialDataError('No está configurada la conexión Odoo.', 503);
  const session = await authenticate(config);
  const company = await getOdooReportCompany(session);
  return { session, company: { id: company.id, name: company.name } };
}

/**
 * Busca clientes de Odoo; con `odooUserId` (asesora) solo los que tiene asignados como vendedora.
 * Ordena todas las coincidencias por última factura antes de recortar: un recorte alfabético ocultaba clientes activos.
 */
export async function searchCustomers(query: string, odooUserId?: number | null): Promise<CustomerSearchResult[]> {
  const search = query.trim().slice(0, 80);
  if (search.length < 2) throw new FinancialDataError('Escribe al menos 2 caracteres del nombre o NIT.', 400);
  const { session, company } = await openSession();
  const partners = await searchRead('res.partner', [
    ['customer_rank', '>', 0], ['parent_id', '=', false], ...(odooUserId ? [['user_id', '=', odooUserId]] : []),
    '|', '|', ['name', 'ilike', search], ['vat', 'ilike', search], ['ref', 'ilike', search],
  ], ['id', 'name', 'vat', 'property_product_pricelist'], { limit: MAX_MATCHES, order: 'name asc', session }) as Row[];
  const ids = partners.map(row => Number(row.id));
  const last = ids.length ? await readGroup('account.move', [
    ['company_id', '=', company.id], ['state', '=', 'posted'], ['move_type', '=', 'out_invoice'], ['commercial_partner_id', 'in', ids],
  ], ['invoice_date:max'], ['commercial_partner_id'], { session }) : [];
  const lastById = new Map(last.map(group => [relationId(group.commercial_partner_id), typeof group.invoice_date === 'string' ? group.invoice_date : null]));
  return partners.map(row => ({
    id: Number(row.id), name: String(row.name ?? ''), vat: typeof row.vat === 'string' && row.vat ? row.vat : null,
    pricelistName: relationName(row.property_product_pricelist), lastInvoiceDate: lastById.get(Number(row.id)) ?? null,
  })).sort((a, b) => (b.lastInvoiceDate ?? '').localeCompare(a.lastInvoiceDate ?? '') || a.name.localeCompare(b.name, 'es')).slice(0, CUSTOMER_SEARCH_LIMIT);
}

/** Todos los clientes facturados en el período con lecturas agregadas de Odoo; con `odooUserId`, solo los asignados a esa asesora. Sin costos. */
export async function getCustomerSales(admin: SupabaseClient, range: { from: string; to: string }, odooUserId?: number | null): Promise<CustomerSalesList> {
  assertRange(range);
  const [{ session, company }, portal] = await Promise.all([openSession(), admin.from('empresas').select('odoo_partner_id').limit(1000)]);
  if (portal.error) throw new FinancialDataError('No se pudieron leer las empresas de la plataforma.');
  const domain = [
    ['company_id', '=', company.id], ['state', '=', 'posted'], ['move_type', 'in', ['out_invoice', 'out_refund']],
    ['invoice_date', '>=', range.from], ['invoice_date', '<=', range.to], ...(odooUserId ? [['commercial_partner_id.user_id', '=', odooUserId]] : []),
  ];
  const sums = ['amount_untaxed_signed:sum', 'amount_total_signed:sum'];
  const [groups, byMonth, last] = await Promise.all([
    readGroup('account.move', domain, sums, ['commercial_partner_id', 'move_type'], { session }),
    readGroup('account.move', domain, sums.slice(0, 1), ['commercial_partner_id', 'invoice_date:month'], { session }),
    readGroup('account.move', [...domain, ['move_type', '=', 'out_invoice']], ['invoice_date:max'], ['commercial_partner_id'], { session }),
  ]);
  const months: string[] = [];
  for (let month = range.from.slice(0, 7); month <= range.to.slice(0, 7); month = shiftMonth(month, 1)) months.push(month);
  const portalPartners = (portal.data ?? []).map(row => Number(row.odoo_partner_id));
  const customerIds = groups.map(group => {
    const id = relationId(group.commercial_partner_id);
    if (id === null) throw new FinancialDataError('Odoo devolvió facturas sin cliente. No se muestran totales parciales.', 422);
    return id;
  });
  const partners = await readIds(session, 'res.partner', [...customerIds, ...portalPartners], ['id', 'name', 'vat', 'user_id', 'commercial_partner_id']);
  const inPortal = new Set(partners.filter(row => portalPartners.includes(Number(row.id))).map(row => relationId(row.commercial_partner_id)));
  const lastById = new Map(last.map(group => [relationId(group.commercial_partner_id), typeof group.invoice_date === 'string' ? group.invoice_date : null]));
  const customers = new Map<number, CustomerSales>(partners.filter(row => customerIds.includes(Number(row.id))).map(row => [Number(row.id), {
    id: Number(row.id), name: String(row.name ?? ''), vat: typeof row.vat === 'string' && row.vat ? row.vat : null, advisor: relationName(row.user_id),
    inPortal: inPortal.has(Number(row.id)), invoiceCount: 0, creditCount: 0, netSales: 0, totalWithTax: 0,
    lastInvoiceDate: lastById.get(Number(row.id)) ?? null, months: months.map(() => 0),
  }]));
  for (const group of groups) {
    const customer = customers.get(relationId(group.commercial_partner_id)!)!;
    customer[group.move_type === 'out_refund' ? 'creditCount' : 'invoiceCount'] += Number(group.__count ?? 0);
    customer.netSales = roundCurrency(customer.netSales + Number(group.amount_untaxed_signed ?? 0));
    customer.totalWithTax = roundCurrency(customer.totalWithTax + Number(group.amount_total_signed ?? 0));
  }
  for (const group of byMonth) {
    const month = (group.__range as Record<string, { from?: string }> | undefined)?.['invoice_date:month']?.from?.slice(0, 7);
    const index = months.indexOf(month ?? '');
    const customer = customers.get(relationId(group.commercial_partner_id) ?? -1);
    if (index < 0 || !customer) throw new FinancialDataError('Odoo no devolvió el mes de un grupo de facturas.');
    customer.months[index] = roundCurrency(customer.months[index] + Number(group.amount_untaxed_signed ?? 0));
  }
  const rows = [...customers.values()].sort((a, b) => b.netSales - a.netSales || a.name.localeCompare(b.name, 'es'));
  if (rows.some(row => Math.abs(row.months.reduce((sum, value) => sum + value, 0) - row.netSales) > 0.05)) {
    throw new FinancialDataError('Las ventas cambiaron durante la consulta. Vuelve a intentarlo.');
  }
  return { company: company.name, range, generatedAt: new Date().toISOString(), months, netSales: roundCurrency(rows.reduce((sum, row) => sum + row.netSales, 0)), customers: rows };
}

export async function getCustomerProducts(customerId: number, range: { from: string; to: string }, odooUserId?: number | null): Promise<CustomerProductsReport> {
  if (!Number.isSafeInteger(customerId) || customerId <= 0) throw new FinancialDataError('Cliente no válido.', 400);
  assertRange(range);
  const { session, company } = await openSession();
  const [partner] = await readIds(session, 'res.partner', [customerId], ['id', 'name', 'vat', 'property_product_pricelist', 'user_id']).catch((error: unknown) => {
    throw error instanceof FinancialDataError ? new FinancialDataError('El cliente no existe en Odoo.', 404) : error;
  });
  if (odooUserId && relationId(partner.user_id) !== odooUserId) throw new FinancialDataError('Este cliente no está asignado a ti en Odoo.', 403);
  const moves = await searchAll(session, 'account.move', [
    ['company_id', '=', company.id], ['state', '=', 'posted'], ['move_type', 'in', ['out_invoice', 'out_refund']],
    ['commercial_partner_id', '=', customerId], ['invoice_date', '>=', range.from], ['invoice_date', '<=', range.to],
  ], ['id', 'name', 'invoice_date', 'move_type', 'company_currency_id', 'amount_untaxed_signed', 'amount_total_signed'], MAX_LINES);
  const moveById = new Map<number, CustomerDocument & { document: string; lineTotal: number }>();
  for (const move of moves) {
    if (typeof move.name !== 'string' || typeof move.invoice_date !== 'string' || relationName(move.company_currency_id) !== 'COP'
      || typeof move.amount_untaxed_signed !== 'number' || typeof move.amount_total_signed !== 'number') {
      throw new FinancialDataError('No se pudo validar el documento y sus importes en COP.');
    }
    moveById.set(Number(move.id), {
      document: move.name, invoiceDate: move.invoice_date, credit: move.move_type === 'out_refund',
      netSales: roundCurrency(move.amount_untaxed_signed), totalWithTax: roundCurrency(move.amount_total_signed), lineTotal: 0,
    });
  }
  const rows = moves.length ? await searchAll(session, 'account.move.line', [
    ['company_id', '=', company.id], ['parent_state', '=', 'posted'], ['move_id', 'in', [...moveById.keys()]],
    ['display_type', '=', 'product'], ['tax_line_id', '=', false],
  ], ['id', 'move_id', 'product_id', 'quantity', 'product_uom_id', 'balance'], MAX_LINES, undefined, 'El cliente tiene demasiadas líneas en el período; acota las fechas.') : [];
  const products = await readIds(session, 'product.product', rows.flatMap(row => relationId(row.product_id) ?? []), ['id', 'display_name', 'default_code', 'uom_id']);
  const productById = new Map<number, CustomerProductInfo>(products.map(row => [Number(row.id), {
    id: Number(row.id), sku: typeof row.default_code === 'string' && row.default_code ? row.default_code : null,
    name: String(row.display_name ?? '').replace(/^\[[^\]]*\]\s*/, ''), unitName: relationName(row.uom_id) ?? 'Unidad',
  }]));
  const lines: CustomerInvoiceLine[] = rows.map(row => {
    const moveId = relationId(row.move_id);
    const move = moveById.get(moveId ?? -1);
    const productId = relationId(row.product_id);
    if (!move || moveId === null || typeof row.quantity !== 'number' || !Number.isFinite(row.quantity)) {
      throw new FinancialDataError('No se pudo validar una factura del cliente.');
    }
    if (productId === null) throw new FinancialDataError(`El documento ${move.document} tiene una línea sin producto vinculado. No se muestran totales parciales.`, 422);
    // El saldo de Odoo ya trae el signo de las notas crédito y los descuentos en COP.
    const netSales = getInvoiceLineBase(row.balance);
    const quantity = move.credit ? -row.quantity : row.quantity;
    move.lineTotal += netSales;
    return {
      id: Number(row.id), moveId, document: move.document, credit: move.credit, invoiceDate: move.invoiceDate, productId, quantity,
      unitName: relationName(row.product_uom_id) ?? productById.get(productId)?.unitName ?? 'Unidad',
      unitPrice: quantity ? roundCurrency(netSales / quantity) : null, netSales,
    };
  });
  for (const move of moveById.values()) {
    if (roundCurrency(move.lineTotal) !== move.netSales) {
      throw new FinancialDataError(`El documento ${move.document} no cuadra con sus líneas. No se muestran totales parciales.`, 422);
    }
  }
  return {
    company, customer: { id: Number(partner.id), name: String(partner.name ?? ''), vat: typeof partner.vat === 'string' && partner.vat ? partner.vat : null, pricelistName: relationName(partner.property_product_pricelist) },
    range, generatedAt: new Date().toISOString(),
    ...summarizeCustomerMonths(range, [...moveById.values()]),
    products: summarizeCustomerProducts(lines, productById),
    warnings: [
      `Documentos publicados de ${company.name} al cliente y sus contactos, por fecha de factura. Las notas crédito restan cantidades y valores en el mes de emisión.`,
      'Precios en COP sin IVA, después de descuentos. El último precio y el promedio ponderado solo consideran facturas, no notas crédito.',
    ],
  };
}
