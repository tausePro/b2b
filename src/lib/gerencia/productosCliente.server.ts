import 'server-only';

import { getInvoiceLineBase, roundCurrency } from '@/lib/comisiones/bonoPlataforma';
import { authenticate, readGroup, searchRead, type OdooSession } from '@/lib/odoo/client';
import { getServerOdooConfig } from '@/lib/odoo/serverConfig';
import { FinancialDataError, getOdooReportCompany, readIds, searchAll } from './finanzas.server';
import {
  summarizeCustomerMonths, summarizeCustomerProducts,
  type CustomerDocument, type CustomerInvoiceLine, type CustomerProductInfo, type CustomerProductsReport, type CustomerSearchResult,
} from './productosCliente';

type Row = Record<string, unknown>;
const MAX_LINES = 20000;
const relationId = (value: unknown) => (Array.isArray(value) && Number.isSafeInteger(value[0]) && value[0] > 0 ? value[0] as number : null);
const relationName = (value: unknown) => (Array.isArray(value) && typeof value[1] === 'string' ? value[1] : null);
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

async function openSession(): Promise<{ session: OdooSession; company: { id: number; name: string } }> {
  const config = await getServerOdooConfig();
  if (!config) throw new FinancialDataError('No está configurada la conexión Odoo.', 503);
  const session = await authenticate(config);
  const company = await getOdooReportCompany(session);
  return { session, company: { id: company.id, name: company.name } };
}

/** Busca clientes de Odoo; con `odooUserId` (asesora) solo los que tiene asignados como vendedora. */
export async function searchCustomers(query: string, odooUserId?: number | null): Promise<CustomerSearchResult[]> {
  const search = query.trim().slice(0, 80);
  if (search.length < 2) throw new FinancialDataError('Escribe al menos 2 caracteres del nombre o NIT.', 400);
  const { session, company } = await openSession();
  const partners = await searchRead('res.partner', [
    ['customer_rank', '>', 0], ['parent_id', '=', false], ...(odooUserId ? [['user_id', '=', odooUserId]] : []),
    '|', '|', ['name', 'ilike', search], ['vat', 'ilike', search], ['ref', 'ilike', search],
  ], ['id', 'name', 'vat', 'property_product_pricelist'], { limit: 20, order: 'name asc', session }) as Row[];
  const ids = partners.map(row => Number(row.id));
  const last = ids.length ? await readGroup('account.move', [
    ['company_id', '=', company.id], ['state', '=', 'posted'], ['move_type', '=', 'out_invoice'], ['commercial_partner_id', 'in', ids],
  ], ['invoice_date:max'], ['commercial_partner_id'], { session }) : [];
  const lastById = new Map(last.map(group => [relationId(group.commercial_partner_id), typeof group.invoice_date === 'string' ? group.invoice_date : null]));
  return partners.map(row => ({
    id: Number(row.id), name: String(row.name ?? ''), vat: typeof row.vat === 'string' && row.vat ? row.vat : null,
    pricelistName: relationName(row.property_product_pricelist), lastInvoiceDate: lastById.get(Number(row.id)) ?? null,
  })).sort((a, b) => (b.lastInvoiceDate ?? '').localeCompare(a.lastInvoiceDate ?? '') || a.name.localeCompare(b.name, 'es'));
}

export async function getCustomerProducts(customerId: number, range: { from: string; to: string }, odooUserId?: number | null): Promise<CustomerProductsReport> {
  if (!Number.isSafeInteger(customerId) || customerId <= 0) throw new FinancialDataError('Cliente no válido.', 400);
  if (!isDate(range.from) || !isDate(range.to) || range.from > range.to
    || (Date.parse(`${range.to}T00:00:00Z`) - Date.parse(`${range.from}T00:00:00Z`)) / 86400000 > 731) {
    throw new FinancialDataError('Revisa el período: fechas válidas y máximo dos años.', 400);
  }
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
