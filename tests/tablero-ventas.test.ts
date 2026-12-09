import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeFinancialLine } from '../src/lib/gerencia/finanzas.server';
import { buildSalesDetail } from '../src/lib/comercial/ventasDetalle';

// Lecturas reales de Odoo (facturas de Adriana, septiembre y octubre de 2026).
const company = [1, 'INVERSIONES IMPRIMA SAS'];
const cop = [8, 'COP'];
const adriana = [11, 'ADRIANA LUCIA ARROYO FUENTES'];
const superpack = [89, 'EMPAQUES Y SERVICIOS SUPERIORES SAS - SUPERPACK'];
const head = (fields: Record<string, unknown>) => ({ company_id: company, currency_id: cop, companyCurrencyId: 8, invoice_user_id: adriana, ...fields });
const normalize = (invoice: Record<string, unknown>, line: Record<string, unknown>, product: Record<string, unknown>) => normalizeFinancialLine(head(invoice), line, product, new Set([26]), new Set(), null);

const lines = [
  normalize(
    { id: 276181, name: 'INIM23422', move_type: 'out_invoice', invoice_date: '2026-10-02', commercial_partner_id: [18, 'ELECTRICAS DE MEDELLIN - INGENIERIA Y SERVICIOS SAS'], partner_id: [18, 'ELECTRICAS DE MEDELLIN - INGENIERIA Y SERVICIOS SAS'], amount_untaxed: 14800000, amount_untaxed_signed: 14800000, margin_signed: 1778628, cost_total: 13021372 },
    { id: 938082, move_id: [276181, 'INIM23422'], name: '[1600400497] CAJA FUERTE SUPER BLINDADA CON CERRADURA DIGITAL 89X50X50 CM', product_id: [13472, '[1600400497] CAJA FUERTE SUPER BLINDADA CON CERRADURA DIGITAL 89X50X50 CM'], product_uom_id: [1, 'Units'], quantity: 1, balance: -14800000, price_subtotal: 14800000, purchase_price: 13021372, margin: 1778628, margin_signed: 1778628, sale_line_ids: [262364] },
    { id: 13472, default_code: '1600400497', categ_id: [52, 'Suministros de Oficina / Mobiliario y Almacenaje / Amoblamiento y Dotación'], type: 'consu' },
  ),
  normalize(
    { id: 273628, name: 'INIM23327', move_type: 'out_invoice', invoice_date: '2026-10-01', commercial_partner_id: superpack, partner_id: superpack, amount_untaxed: 235000, amount_untaxed_signed: 235000, margin_signed: 175000, cost_total: 60000 },
    { id: 937143, move_id: [273628, 'INIM23327 (No. OCP-00009873)'], name: '[1900100002] MANTENIMIENTO IMPRESORA TIPO DOS\nIMPRESORA CANON MF 249', product_id: [664, '[1900100002] MANTENIMIENTO IMPRESORA TIPO DOS'], product_uom_id: [1, 'Units'], quantity: 1, balance: -160000, price_subtotal: 160000, purchase_price: 0, margin: 160000, margin_signed: 160000, sale_line_ids: [257383] },
    { id: 664, default_code: '1900100002', categ_id: [67, 'Suministros de Oficina / Mantenimientos,Recargas y  Remanufacturas / Mantenimientos Impresoras'], type: 'service' },
  ),
  normalize(
    { id: 273835, name: 'RINV/2026/124', move_type: 'out_refund', invoice_date: '2026-10-02', commercial_partner_id: superpack, partner_id: superpack, amount_untaxed: 150000, amount_untaxed_signed: -150000, margin_signed: -150000, cost_total: 0 },
    { id: 937911, move_id: [273835, 'RINV/2026/124 (Reversión de: INIM23258, NOTA CREDITO [...])'], name: '[2000100002] RENTA IMPRESORA KYOCERA MONOCROMATICA MULTIFUNCIONAL 3145', product_id: [1257, '[2000100002] RENTA IMPRESORA KYOCERA MONOCROMATICA MULTIFUNCIONAL'], product_uom_id: [1, 'Units'], quantity: 1, balance: 150000, price_subtotal: 150000, purchase_price: 0, margin: 150000, margin_signed: -150000, sale_line_ids: [261035] },
    { id: 1257, default_code: '2000100002', categ_id: [93, 'Suministros de Oficina / Renta de equipos / renta de impresoras'], type: 'service' },
  ),
  normalize(
    { id: 269117, name: 'INIM22509', move_type: 'out_invoice', invoice_date: '2026-09-01', commercial_partner_id: [2493, 'SURAGAS S.A'], partner_id: [2493, 'SURAGAS S.A'], amount_untaxed: 1258790, amount_untaxed_signed: 1258790, margin_signed: 270048.66, cost_total: 988741.34 },
    { id: 921597, move_id: [269117, 'INIM22509 (PED-2026-0041 (4aa3866c))'], name: '[1200400062] LAPICERO RETRACTIL OFFI-ESCO GEL (NEGRO)\nLAPICERO RETRACTIL OFFI-ESCO GEL', product_id: [1827, '[1200400062] LAPICERO RETRACTIL OFFI-ESCO GEL (NEGRO)'], product_uom_id: [1, 'Units'], quantity: 10, balance: -7000, price_subtotal: 7000, purchase_price: 654.31, margin: 456.9, margin_signed: 456.9, sale_line_ids: [254722] },
    { id: 1827, default_code: '1200400062', categ_id: [21, 'Suministros de Oficina / Papelería / Escritura'], type: 'consu' },
  ),
];

test('qué vendió y a quién con facturas reales: clientes por valor, notas crédito restando y productos sin costo ni margen', () => {
  const detail = buildSalesDetail(lines);
  assert.deepEqual([detail.total, detail.invoiceCount, detail.creditNoteCount], [14817000, 3, 1]);
  assert.deepEqual(detail.clients.map((client) => [client.name, client.netSales, client.sharePercent, client.invoiceCount, client.creditNoteCount]), [
    ['ELECTRICAS DE MEDELLIN - INGENIERIA Y SERVICIOS SAS', 14800000, 99.9, 1, 0],
    ['EMPAQUES Y SERVICIOS SUPERIORES SAS - SUPERPACK', 10000, 0.1, 1, 1],
    ['SURAGAS S.A', 7000, 0, 1, 0],
  ]);
  const superpackDetail = detail.clients[1];
  assert.deepEqual(superpackDetail.invoices.map((invoice) => [invoice.name, invoice.date, invoice.creditNote, invoice.netSales]), [
    ['RINV/2026/124', '2026-10-02', true, -150000],
    ['INIM23327', '2026-10-01', false, 160000],
  ]);
  assert.deepEqual(superpackDetail.products.map((product) => [product.sku, product.name, product.quantity, product.unit, product.netSales]), [
    ['1900100002', 'MANTENIMIENTO IMPRESORA TIPO DOS', 1, 'Units', 160000],
    ['2000100002', 'RENTA IMPRESORA KYOCERA MONOCROMATICA MULTIFUNCIONAL', -1, 'Units', -150000],
  ]);
  // El detalle no expone costos, utilidad ni margen.
  const keys = new Set(detail.clients.flatMap((client) => [...Object.keys(client), ...client.products.flatMap(Object.keys), ...client.invoices.flatMap(Object.keys)]));
  for (const sensitive of ['cost', 'unitCost', 'profit', 'marginPercent', 'commission']) assert.equal(keys.has(sensitive), false);
  assert.deepEqual(buildSalesDetail([]), { total: 0, invoiceCount: 0, creditNoteCount: 0, clients: [] });
});
