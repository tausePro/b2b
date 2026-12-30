import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test, { after } from 'node:test';
import { config } from 'dotenv';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { authenticate, read, searchCount, searchRead, type OdooSession } from '../src/lib/odoo/client';
import { getServerOdooConfig } from '../src/lib/odoo/serverConfig';
import { getBogotaCalendarDate, PLATFORM_BONUS_PERCENT, roundCurrency } from '../src/lib/comisiones/bonoPlataforma';
import {
  buildFinancialReport,
  defaultFinancialRange,
  filterFinancialLines,
  FINANCIAL_PAGE_SIZE,
  previousFinancialRange,
  regularCommissionRate,
  summarizeFinancialLines,
  validateFinancialRange,
  ZERO_RECORDED_COST_ISSUE,
  encodeFinancialReport,
  type FinancialFilters,
  type FinancialLine,
  type FinancialRange,
  type FinancialTotals,
} from '../src/lib/gerencia/finanzas';
import {
  getFinancialReport,
  getOdooReportCompany,
  loadFinancialDataset,
  normalizeFinancialLine,
  searchAll,
  type FinancialDataset,
} from '../src/lib/gerencia/finanzas.server';
import { buildOpenBalanceReport, overdueDays } from '../src/lib/gerencia/cartera';
import { EXCLUDED_WRITTEN_OFF_MOVES, loadOpenBalanceDataset } from '../src/lib/gerencia/cartera.server';
import { getProductPurchaseHistory } from '../src/lib/compras/historial.server';
import { CUSTOMER_SEARCH_LIMIT, getCustomerProducts, getCustomerSales, searchCustomers } from '../src/lib/gerencia/productosCliente.server';
import { getPackagingReport } from '../src/lib/gerencia/empaques.server';
import { getPlatformAnalytics } from '../src/lib/plataforma/analitica.server';
import { loadExecutiveSummary } from '../src/lib/gerencia/resumen.server';
import { buildFinancialExcel, buildBalanceExcel } from '../src/lib/informes/gerenciaExcel';
import { exportControl } from '../src/lib/informes/descargaGerencia';
import { adminCommissionRate } from '../src/lib/comisiones/administrador';
import { loadAdminCommissionStart, saveAdminCommissionStart } from '../src/lib/comisiones/administrador.server';
import { nextCommissionMonth, type RegularCommissionBreakdown } from '../src/lib/comisiones/habitual';
import { getRegularCommissionReport, resolveRegularCommissionScope } from '../src/lib/comisiones/habitual.server';
import type { AuthorizedApiContext, ApiActorRole } from '../src/lib/auth/apiRouteGuards';

config({ path: '.env.local', quiet: true });

const originalFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  if (url.pathname.endsWith('/xmlrpc/2/object')) {
    const params = [...String(init?.body).matchAll(/<param>([\s\S]*?)<\/param>/g)];
    const method = params[4]?.[1].match(/<string>(.*?)<\/string>/)?.[1];
    assert.ok(method && ['read', 'search_read', 'search_count', 'fields_get', 'read_group'].includes(method), 'La prueba bloquea mutaciones Odoo.');
  } else if (!url.pathname.endsWith('/xmlrpc/2/common')) {
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    assert.ok(method === 'GET' || method === 'HEAD', 'La prueba bloquea mutaciones Supabase.');
  }
  return originalFetch(input, init);
};
after(() => { globalThis.fetch = originalFetch; });

type Row = Record<string, unknown>;
const DAY_MS = 86_400_000;
const invoiceFields = [
  'id', 'name', 'state', 'move_type', 'invoice_date', 'invoice_user_id', 'commercial_partner_id',
  'partner_id', 'company_id', 'currency_id', 'company_currency_id', 'amount_untaxed',
  'amount_untaxed_signed', 'amount_tax_signed', 'amount_total_signed', 'margin_signed', 'cost_total',
];
const lineFields = [
  'id', 'move_id', 'name', 'display_type', 'tax_line_id', 'product_id', 'product_uom_id',
  'quantity', 'balance', 'price_subtotal', 'purchase_price', 'margin', 'margin_signed', 'sale_line_ids',
];

function relationId(value: unknown): number | null {
  return Array.isArray(value) && typeof value[0] === 'number' ? value[0] : null;
}

function numeric(value: unknown): number {
  assert.ok(typeof value === 'number' && Number.isFinite(value), 'Odoo debe confirmar un valor numérico finito.');
  return value;
}

function getReadonlyAdmin(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  assert.ok(url && key, 'Faltan variables Supabase para las pruebas de solo lectura.');
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => {
        const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
        assert.ok(method === 'GET' || method === 'HEAD', 'La prueba bloquea cualquier mutación Supabase.');
        return fetch(input, init);
      },
    },
  });
}

async function readChunks(session: OdooSession, model: string, ids: number[], fields: string[]): Promise<Row[]> {
  const unique = [...new Set(ids)];
  const result: Row[] = [];
  for (let offset = 0; offset < unique.length; offset += 500) {
    const batch = unique.slice(offset, offset + 500);
    const rows = await read(model, batch, fields, session);
    assert.deepEqual(rows.map((row) => numeric(row.id)).sort((a, b) => a - b), [...batch].sort((a, b) => a - b));
    result.push(...rows);
  }
  return result;
}

async function boundedSearch(session: OdooSession, model: string, domain: unknown[], fields: string[], maximum: number): Promise<Row[]> {
  const rows: Row[] = [];
  let lastId = 0;
  for (;;) {
    const page = await searchRead(model, [...domain, ['id', '>', lastId]], fields, { session, limit: 1000, order: 'id asc' });
    for (const row of page) {
      const id = numeric(row.id);
      assert.ok(id > lastId, `La paginación real de ${model} debe avanzar sin repetir IDs.`);
      lastId = id;
      rows.push(row);
    }
    assert.ok(rows.length <= maximum, `Se alcanzó el límite de lectura de ${model}; no se aceptan totales parciales.`);
    if (page.length < 1000) return rows;
  }
}

async function readBonusSnapshot(admin: SupabaseClient) {
  const tables: Record<string, { count: number; hash: string }> = {};
  const states: Record<string, number> = {};
  for (const table of ['comision_periodos', 'comision_clientes', 'comision_detalles']) {
    const rows: Row[] = [];
    for (let offset = 0; ; offset += 500) {
      assert.ok(offset < 10_000, 'La verificación del bono supera el límite de lectura; requiere una revisión acotada.');
      const { data, error } = await admin.from(table).select('*').order('id').range(offset, offset + 499);
      assert.ifError(error);
      rows.push(...(data ?? []));
      if ((data?.length ?? 0) < 500) break;
    }
    tables[table] = { count: rows.length, hash: createHash('sha256').update(JSON.stringify(rows)).digest('hex') };
    if (table === 'comision_periodos') {
      for (const row of rows) {
        assert.equal(Number(row.porcentaje_bono), 0.5);
        const state = String(row.estado);
        states[state] = (states[state] ?? 0) + 1;
      }
    }
  }
  return { tables, states };
}

async function loadIndependentRows(session: OdooSession, dataset: FinancialDataset, range: FinancialRange) {
  const previous = previousFinancialRange(range);
  const company = await getOdooReportCompany(session);
  assert.deepEqual(dataset.company, company);
  const invoiceDomain = [
    ['state', '=', 'posted'], ['move_type', 'in', ['out_invoice', 'out_refund']], ['company_id', '=', company.id],
    '|', '&', ['invoice_date', '>=', previous.from], ['invoice_date', '<=', previous.to],
    '&', ['invoice_date', '>=', range.from], ['invoice_date', '<=', range.to],
  ];
  const [invoices, categories, packaging, namedCategories] = await Promise.all([
    boundedSearch(session, 'account.move', invoiceDomain, invoiceFields, 20_000),
    boundedSearch(session, 'product.category', [['id', 'child_of', 26]], ['id', 'name', 'parent_id'], 10_000),
    boundedSearch(session, 'product.category', [['id', 'child_of', 132]], ['id', 'name', 'parent_id'], 10_000),
    readChunks(session, 'product.category', [25, 26, 132], ['id', 'name', 'parent_id']),
  ]);
  const lineDomain = [['move_id', 'in', invoices.map((row) => numeric(row.id))], ['display_type', '=', 'product']];
  const [invoiceCount, lineCount, rawLines, products] = await Promise.all([
    searchCount('account.move', invoiceDomain, session),
    searchCount('account.move.line', lineDomain, session),
    readChunks(session, 'account.move.line', dataset.lines.map((line) => line.id), lineFields),
    readChunks(session, 'product.product', dataset.lines.flatMap((line) => line.productId === null ? [] : [line.productId]), ['id', 'default_code', 'categ_id', 'type']),
  ]);
  assert.equal(invoices.length, invoiceCount, 'La consulta independiente no debe omitir cabeceras.');
  assert.ok(lineCount <= 100_000, 'El rango real supera el máximo de líneas admitido.');
  assert.equal(dataset.lines.length, lineCount, 'El dataset debe contener todas las líneas de producto, no solo la primera página.');
  return {
    invoices,
    rawLines,
    namedCategories,
    invoiceById: new Map(invoices.map((row) => [numeric(row.id), row])),
    lineById: new Map(rawLines.map((row) => [numeric(row.id), row])),
    productById: new Map(products.map((row) => [numeric(row.id), row])),
    genericIds: new Set(categories.map((row) => numeric(row.id))),
    packagingIds: new Set(packaging.map((row) => numeric(row.id))),
  };
}

function assertTotals(totals: FinancialTotals, lines: FinancialLine[]) {
  const sum = (values: number[]) => roundCurrency(values.reduce((total, value) => total + value, 0));
  const invoices = lines.filter((line) => line.documentType === 'out_invoice');
  const refunds = lines.filter((line) => line.documentType === 'out_refund');
  const costKnown = lines.filter((line) => line.cost !== null && line.profit !== null);
  const missingCosts = lines.length - costKnown.length;
  const missingCommissions = lines.filter((line) => line.commission === null).length;
  assert.equal(totals.netSales, sum(lines.map((line) => line.netSales)));
  assert.equal(totals.invoicedSales, sum(invoices.map((line) => line.netSales)));
  assert.equal(totals.creditNotes, sum(refunds.map((line) => line.netSales)));
  assert.equal(totals.invoiceCount, new Set(invoices.map((line) => line.invoiceId)).size);
  assert.equal(totals.creditNoteCount, new Set(refunds.map((line) => line.invoiceId)).size);
  assert.equal(totals.clientCount, new Set(lines.flatMap((line) => line.clientId === null ? [] : [line.clientId])).size);
  assert.equal(totals.lineCount, lines.length);
  assert.equal(totals.missingCostLines, missingCosts);
  assert.equal(totals.knownCost, sum(costKnown.map((line) => line.cost!)));
  assert.equal(totals.verifiedProfit, sum(costKnown.map((line) => line.profit!)));
  assert.equal(totals.verifiedSales, sum(costKnown.map(line => line.netSales)));
  assert.equal(totals.unverifiedSales, sum(lines.filter(line => line.cost === null).map(line => line.netSales)));
  assert.equal(totals.missingCostInvoices, new Set(lines.filter(line => line.cost === null).map(line => line.invoiceId)).size);
  assert.equal(totals.verifiedMarginPercent, totals.verifiedSales > 0 ? roundCurrency(totals.verifiedProfit / totals.verifiedSales * 100) : null);
  assert.equal(totals.cost, missingCosts ? null : totals.knownCost);
  assert.equal(totals.profit, missingCosts ? null : totals.verifiedProfit);
  assert.equal(totals.marginPercent, totals.profit === null || totals.netSales <= 0 ? null : roundCurrency(totals.profit / totals.netSales * 100));
  assert.equal(totals.missingCommissionLines, missingCommissions);
  assert.equal(totals.knownCommission, sum(lines.flatMap((line) => line.commission === null ? [] : [line.commission])));
  assert.equal(totals.commission, missingCommissions ? null : totals.knownCommission);
  assert.equal(totals.averageInvoice, totals.invoiceCount ? roundCurrency(totals.invoicedSales / totals.invoiceCount) : null);
  const absoluteSales = lines.reduce((total, line) => total + Math.abs(line.netSales), 0);
  const coveredSales = costKnown.reduce((total, line) => total + Math.abs(line.netSales), 0);
  assert.equal(totals.costCoveragePercent, lines.length ? (absoluteSales ? roundCurrency(coveredSales / absoluteSales * 100) : missingCosts ? 0 : 100) : null);
}

function assertCommissionBreakdown(breakdown: RegularCommissionBreakdown[], lines: FinancialLine[]) {
  assert.deepEqual(breakdown.map(row => row.kind), ['general', 'low_margin', 'very_low_margin', 'generic_toner', 'packaging', 'unknown']);
  for (const row of breakdown) {
    const selected = lines.filter(line => line.commissionKind === row.kind);
    const sum = (values: number[]) => roundCurrency(values.reduce((total, value) => total + value, 0));
    const missing = selected.filter(line => line.commission === null).length;
    assert.equal(row.netSales, sum(selected.map(line => line.netSales)));
    assert.equal(row.invoicedSales, sum(selected.filter(line => line.documentType === 'out_invoice').map(line => line.netSales)));
    assert.equal(row.creditNotes, sum(selected.filter(line => line.documentType === 'out_refund').map(line => line.netSales)));
    assert.equal(row.knownCommission, sum(selected.flatMap(line => line.commission === null ? [] : [line.commission])));
    assert.equal(row.commission, missing ? null : row.knownCommission);
    assert.equal(row.missingCommissionLines, missing);
    assert.equal(row.lineCount, selected.length);
    assert.equal(row.invoiceCount, new Set(selected.filter(line => line.documentType === 'out_invoice').map(line => line.invoiceId)).size);
    assert.equal(row.creditNoteCount, new Set(selected.filter(line => line.documentType === 'out_refund').map(line => line.invoiceId)).size);
  }
  assert.equal(roundCurrency(breakdown.reduce((sum, row) => sum + row.netSales, 0)), summarizeFinancialLines(lines).netSales);
  assert.equal(roundCurrency(breakdown.reduce((sum, row) => sum + row.knownCommission, 0)), summarizeFinancialLines(lines).knownCommission);
}

async function realCommissionContext(admin: SupabaseClient, id: string): Promise<AuthorizedApiContext> {
  const profile = await admin.from('usuarios').select('id, auth_id, rol, activo, empresa_id').eq('id', id).single();
  assert.ifError(profile.error);
  assert.ok(profile.data?.activo && profile.data.auth_id);
  const extras = await admin.from('usuario_roles_extra').select('rol').eq('usuario_id', id).eq('activo', true);
  assert.ifError(extras.error);
  return {
    admin,
    actor: {
      id: profile.data.id, authUserId: profile.data.auth_id, rol: profile.data.rol as ApiActorRole,
      empresa_id: profile.data.empresa_id, rolesExtra: (extras.data ?? []).map(row => row.rol as ApiActorRole),
    },
  };
}

test('Gerencia: Odoo y Supabase reales, lecturas acotadas y bono sin mutaciones', { timeout: 600_000 }, async (t) => {
  const admin = getReadonlyAdmin();
  const odooConfig = await getServerOdooConfig();
  assert.ok(odooConfig, 'Falta la configuración autoritativa real de Odoo.');
  const session = await authenticate(odooConfig);
  const today = getBogotaCalendarDate();
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
  const range = validateFinancialRange(new Date(Date.parse(`${yesterday}T00:00:00Z`) - 6 * DAY_MS).toISOString().slice(0, 10), yesterday);
  const previous = previousFinancialRange(range);
  t.diagnostic(`Conciliación de siete días completos hasta ${yesterday}; la facturación de hoy se mantiene fuera de las lecturas comparativas.`);
  const before = await readBonusSnapshot(admin);
  try {
    await t.test('INIM23801: el Coste mostrado en Odoo es unitario y concilia con el margen de factura', async () => {
      const [invoice] = await readChunks(session, 'account.move', [276521], invoiceFields);
      assert.equal(invoice.name, 'INIM23801');
      const [raw] = await readChunks(session, 'account.move.line', [947688], lineFields);
      const [product] = await readChunks(session, 'product.product', [relationId(raw.product_id)!], ['id', 'default_code', 'categ_id']);
      const line = normalizeFinancialLine({ ...invoice, companyCurrencyId: relationId(invoice.company_currency_id) }, raw, product, new Set([26]), new Set(), null);
      assert.equal(line.quantity, 24);
      assert.equal(line.unitCost, 1260.54);
      assert.equal(line.cost, 30252.96);
      assert.equal(line.profit, 15347.04);
      assert.equal(line.cost, invoice.cost_total);
      assert.equal(line.profit, invoice.margin_signed);
      assert.equal(line.marginPercent, 33.66);
    });
    await t.test('normalización de la NC real 269551, línea 922982: cantidad, costo y comisión con signo de devolución', async () => {
      const [invoices, rawLines, products, genericCategories] = await Promise.all([
        readChunks(session, 'account.move', [269551], invoiceFields),
        readChunks(session, 'account.move.line', [922982], lineFields),
        readChunks(session, 'product.product', [2003], ['id', 'default_code', 'categ_id']),
        boundedSearch(session, 'product.category', [['id', 'child_of', 26]], ['id'], 10_000),
      ]);
      const invoice = invoices[0];
      const raw = rawLines[0];
      const product = products[0];
      assert.equal(invoice.state, 'posted');
      assert.equal(invoice.move_type, 'out_refund');
      assert.equal(invoice.invoice_date, '2026-09-04');
      assert.equal(relationId(invoice.currency_id), 8);
      assert.equal(relationId(invoice.company_currency_id), 8);
      assert.equal(relationId(invoice.company_id), 1);
      assert.equal(relationId(invoice.invoice_user_id), 9);
      assert.equal(relationId(raw.move_id), 269551);
      assert.equal(relationId(raw.product_id), 2003);
      assert.equal(raw.quantity, 11);
      assert.equal(raw.price_subtotal, 187000);
      assert.equal(raw.balance, 187000);
      assert.equal(raw.purchase_price, 13445);
      assert.equal(raw.margin, 39105);
      assert.equal(raw.margin_signed, -39105);
      assert.equal(product.default_code, '2100100012');
      const genericIds = new Set(genericCategories.map((row) => numeric(row.id)));
      const categoryId = relationId(product.categ_id);
      assert.ok(categoryId !== null);
      assert.equal(genericIds.has(categoryId), false);
      const normalized = normalizeFinancialLine({ ...invoice, companyCurrencyId: relationId(invoice.company_currency_id) }, raw, product, genericIds, new Set(), null);
      assert.equal(normalized.id, 922982);
      assert.equal(normalized.invoiceId, 269551);
      assert.equal(normalized.quantity, -11);
      assert.equal(normalized.netSales, -187000);
      assert.equal(normalized.cost, -147895);
      assert.equal(normalized.profit, -39105);
      assert.equal(normalized.marginPercent, null);
      assert.equal(normalized.commissionRate, 1);
      assert.equal(normalized.commission, -1870);
      assert.equal(normalized.categoryId, categoryId);
      assert.equal(normalized.sku, product.default_code);
      assertTotals(summarizeFinancialLines([normalized]), [normalized]);
      assert.throws(() => buildFinancialReport([normalized, normalized], { from: '2026-09-04', to: '2026-09-04' }, { page: 1 }, new Date().toISOString()), /duplicada/);
    });

    const dataset = await loadFinancialDataset(admin, range, false);
    assert.ok(dataset.lines.length > 0, 'No hay líneas reales en los últimos siete días completos y su comparativo para validar importes.');
    const independent = await loadIndependentRows(session, dataset, range);
    const current = dataset.lines.filter((line) => line.invoiceDate >= range.from && line.invoiceDate <= range.to);
    const old = dataset.lines.filter((line) => line.invoiceDate >= previous.from && line.invoiceDate <= previous.to);
    const report = buildFinancialReport(dataset.lines, range, { page: 1 }, dataset.generatedAt, dataset.warnings);

    await t.test('rango predeterminado hasta hoy Bogotá y comparativo UTC equivalente sin solapamiento', () => {
      const defaults = defaultFinancialRange(today);
      assert.deepEqual(defaults, { from: `${today.slice(0, 7)}-01`, to: today });
      assert.deepEqual(validateFinancialRange(defaults.from, defaults.to), defaults);
      assert.deepEqual(report.range, range);
      assert.deepEqual(report.previousRange, previous);
      if (report.comparisonMode === 'equal_days') assert.equal(Date.parse(`${range.from}T00:00:00Z`) - Date.parse(`${previous.to}T00:00:00Z`), DAY_MS);
      else assert.ok(previous.from.endsWith('-01'));
      assert.equal((Date.parse(`${previous.to}T00:00:00Z`) - Date.parse(`${previous.from}T00:00:00Z`)) / DAY_MS + 1, 7);
      assert.equal(current.length + old.length, dataset.lines.length);
      assertTotals(report.totals, current);
      assertTotals(report.previousTotals, old);
    });

    await t.test('conciliación independiente: todas las cabeceras publicadas, COP y base contable sin IVA', () => {
      assert.equal(new Set(dataset.lines.map((line) => line.id)).size, dataset.lines.length);
      for (const line of dataset.lines) {
        const raw = independent.lineById.get(line.id)!;
        const invoice = independent.invoiceById.get(line.invoiceId)!;
        assert.ok(raw && invoice);
        assert.equal(raw.display_type, 'product');
        assert.equal(raw.tax_line_id, false);
        assert.equal(relationId(raw.move_id), line.invoiceId);
        assert.equal(invoice.state, 'posted');
        assert.equal(line.documentType, invoice.move_type);
        assert.equal(line.invoiceDate, invoice.invoice_date);
        assert.equal(line.companyId, relationId(invoice.company_id));
        assert.equal(line.advisorId, relationId(invoice.invoice_user_id));
        assert.equal(line.clientId, relationId(invoice.commercial_partner_id) ?? relationId(invoice.partner_id));
        assert.equal(line.productId, relationId(raw.product_id));
        assert.equal(line.unitId, relationId(raw.product_uom_id));
        assert.equal((invoice.company_currency_id as [number, string])[1], 'COP');
        assert.equal(line.netSales, roundCurrency(-numeric(raw.balance)));
        assert.equal(line.quantity, numeric(raw.quantity) * (invoice.move_type === 'out_refund' ? -1 : 1));
        assert.ok(line.invoiceDate >= previous.from && line.invoiceDate <= range.to);
      }
      for (const invoice of independent.invoices) {
        const lines = dataset.lines.filter((line) => line.invoiceId === invoice.id);
        const net = roundCurrency(lines.reduce((total, line) => total + line.netSales, 0));
        const tolerance = Math.max(0.05, lines.length * 0.01);
        assert.ok(Math.abs(net - numeric(invoice.amount_untaxed_signed)) <= tolerance, `No concilia la cabecera Odoo ${invoice.id}.`);
        assert.ok(Math.abs(numeric(invoice.amount_total_signed) - numeric(invoice.amount_tax_signed) - numeric(invoice.amount_untaxed_signed)) <= tolerance);
      }
      t.diagnostic(JSON.stringify({ range, previous, invoices: independent.invoices.length, lines: dataset.lines.length, currentLines: current.length, netSales: report.totals.netSales, creditNotes: report.totals.creditNotes }));
    });

    await t.test('categorías reales: tóner y Empaques al 2%; resto al 1%, incluso en facturas mixtas', () => {
      assert.deepEqual(independent.namedCategories.map((row) => numeric(row.id)).sort((a, b) => a - b), [25, 26, 132]);
      assert.equal(independent.genericIds.has(26), true);
      assert.equal(independent.genericIds.has(25), false);
      assert.equal(independent.packagingIds.has(132), true);
      for (const id of [...independent.genericIds, ...independent.packagingIds]) assert.equal(regularCommissionRate(id, independent.genericIds, independent.packagingIds), 2);
      assert.equal(regularCommissionRate(25, independent.genericIds, independent.packagingIds), 1);
      const counts = { generic_toner: 0, packaging: 0, general: 0, low_margin: 0, very_low_margin: 0, unknown: 0, refunds: 0, pendingMargin: 0 };
      for (const line of dataset.lines) {
        const product = line.productId === null ? undefined : independent.productById.get(line.productId);
        const categoryId = product ? relationId(product.categ_id) : null;
        const categoryKind = categoryId === null ? 'unknown' : independent.packagingIds.has(categoryId) ? 'packaging' : independent.genericIds.has(categoryId) ? 'generic_toner' : 'general';
        const margin = line.profit === null || line.netSales === 0 ? null : roundCurrency(line.profit / line.netSales * 100);
        const kind = categoryKind === 'unknown' || margin === null ? categoryKind : margin < 10 ? 'very_low_margin' : categoryKind === 'general' && margin < 15 ? 'low_margin' : categoryKind;
        const rate = categoryKind === 'unknown' ? null : line.netSales === 0 ? (categoryKind === 'general' ? 1 : 2) : margin === null ? null : margin < 10 ? 0 : categoryKind !== 'general' ? 2 : margin < 15 ? 0.5 : 1;
        if (categoryKind !== 'unknown' && rate === null) counts.pendingMargin++;
        assert.equal(line.categoryId, categoryId);
        assert.equal(line.commissionKind, kind);
        assert.equal(line.commissionRate, rate);
        assert.equal(line.commission, rate === null || line.advisorId === null ? null : roundCurrency(-numeric(independent.lineById.get(line.id)!.balance) * rate / 100));
        assert.equal(line.commissionPaymentMonth, kind === 'packaging' ? nextCommissionMonth(line.invoiceDate) : null);
        counts[kind]++;
        if (line.documentType === 'out_refund') counts.refunds++;
      }
      const ratesByInvoice = new Map<number, Set<number | null>>();
      for (const line of dataset.lines) {
        const rates = ratesByInvoice.get(line.invoiceId) ?? new Set();
        rates.add(line.commissionRate);
        ratesByInvoice.set(line.invoiceId, rates);
      }
      t.diagnostic(JSON.stringify({ ...counts, genericCategoryCount: independent.genericIds.size, mixedInvoices: [...ratesByInvoice.values()].filter((rates) => rates.has(1) && rates.has(2)).length }));
    });

    await t.test('clientes, asesoras, productos y tendencia suman exclusivamente sus líneas reales', () => {
      for (const [groups, select] of [
        [report.clients, (line: FinancialLine) => String(line.clientId ?? 'none')],
        [report.advisors, (line: FinancialLine) => String(line.advisorId ?? 'none')],
        [report.products, (line: FinancialLine) => `${line.productId ?? 'none'}:${line.unitId ?? 'none'}`],
      ] as const) {
        assert.equal(groups.length, new Set(current.map(select)).size);
        assert.equal(roundCurrency(groups.reduce((sum, group) => sum + group.netSales, 0)), report.totals.netSales);
        assert.equal(groups.reduce((sum, group) => sum + group.lineCount, 0), current.length);
        assert.equal(roundCurrency(groups.reduce((sum, group) => sum + group.knownCommission, 0)), report.totals.knownCommission);
        for (const group of groups) assertTotals(group, current.filter((line) => select(line) === group.key));
      }
      for (const group of report.products) {
        const rows = current.filter((line) => `${line.productId ?? 'none'}:${line.unitId ?? 'none'}` === group.key);
        assert.equal(group.quantity, roundCurrency(rows.reduce((sum, line) => sum + line.quantity, 0)));
        assert.equal(group.sku, rows[0].sku);
      }
      assert.deepEqual(report.trend.map((point) => point.date), [...new Set(current.map((line) => line.invoiceDate))].sort());
      for (const point of report.trend) {
        const totals = summarizeFinancialLines(current.filter((line) => line.invoiceDate === point.date));
        assert.equal(point.netSales, totals.netSales);
        assert.equal(point.profit, totals.profit);
        assert.equal(point.commission, totals.commission);
      }
    });

    await t.test('el desglose de Empaques cuadra por asesora y asigna el pago al mes siguiente sin sumar el bono', () => {
      assertCommissionBreakdown(report.commissionBreakdown, current);
      for (const advisor of report.advisors) {
        assert.ok(advisor.commissionBreakdown);
        assertCommissionBreakdown(advisor.commissionBreakdown, current.filter(line => line.advisorId === advisor.id));
      }
      const packageLines = current.filter(line => independent.packagingIds.has(line.categoryId ?? -1));
      assert.equal(report.packagingPayments.reduce((sum, payment) => sum + payment.lineCount, 0), packageLines.length);
      for (const payment of report.packagingPayments) {
        const rows = packageLines.filter(line => line.advisorId === payment.advisorId && line.invoiceDate.slice(0, 7) === payment.invoiceMonth);
        assert.ok(rows.length);
        const date = new Date(`${payment.invoiceMonth}-01T00:00:00Z`);
        date.setUTCMonth(date.getUTCMonth() + 1);
        assert.equal(payment.paymentMonth, date.toISOString().slice(0, 7));
        assert.equal(payment.netSales, roundCurrency(rows.reduce((sum, row) => sum + row.netSales, 0)));
        assert.equal(payment.knownCommission, roundCurrency(rows.reduce((sum, row) => sum + (row.commission ?? 0), 0)));
        assert.equal(payment.rate, 2);
        assert.equal(payment.kind, 'packaging');
      }
      assert.equal(PLATFORM_BONUS_PERCENT, 0.5);
    });

    await t.test('Vanesa consulta su comisión real y no puede solicitar la de otra asesora', async () => {
      const vanesa = await admin.from('usuarios').select('id, odoo_user_id').eq('odoo_user_id', 44).eq('rol', 'asesor').eq('activo', true).single();
      assert.ifError(vanesa.error);
      assert.ok(vanesa.data);
      const context = await realCommissionContext(admin, vanesa.data.id);
      assert.deepEqual(await resolveRegularCommissionScope(context, 'all'), {
        canViewTeam: false, advisorId: vanesa.data.id, odooUserId: 44,
      });
      const other = await admin.from('usuarios').select('id').eq('rol', 'asesor').eq('activo', true).neq('id', vanesa.data.id).limit(1).single();
      assert.ifError(other.error);
      await assert.rejects(resolveRegularCommissionScope(context, other.data!.id),
        (error: unknown) => error instanceof Error && 'status' in error && error.status === 403);
      const result = await getRegularCommissionReport(context, '2026-09', null);
      assert.equal(result.advisorId, vanesa.data.id);
      assert.equal(result.canViewTeam, false);
      assert.equal(result.paymentPeriod, '2026-10');
      assert.equal(result.completeMonth, true);
      assert.ok(result.advisors.length > 0 && result.advisors.every(advisor => advisor.id === 44));
      assert.ok(result.payments.every(payment => payment.advisorId === 44 && payment.paymentMonth === '2026-10'));
      assert.deepEqual(Object.keys(result).sort(), [
        'administrator', 'advisorId', 'advisors', 'breakdown', 'canViewTeam', 'completeMonth', 'currency', 'generatedAt', 'lowMarginLines', 'paymentPeriod', 'payments', 'period', 'range',
      ]);
      assert.equal(result.administrator, null);
      const real = await loadFinancialDataset(admin, result.range, false, { advisorId: 44 });
      const rows = real.lines.filter(line => line.invoiceDate >= result.range.from && line.invoiceDate <= result.range.to);
      assertCommissionBreakdown(result.breakdown, rows);
      const byId = (a: (number | string)[], b: (number | string)[]) => Number(a[0]) - Number(b[0]);
      assert.deepEqual(result.lowMarginLines.map(line => [line.id, line.commissionKind]).sort(byId),
        rows.filter(line => line.commissionKind === 'low_margin' || line.commissionKind === 'very_low_margin').map(line => [line.id, line.commissionKind]).sort(byId));
      for (const line of result.lowMarginLines) {
        assert.deepEqual(Object.keys(line).sort(), ['advisorName', 'clientName', 'commission', 'commissionKind', 'documentType', 'id', 'invoiceDate', 'invoiceName', 'netSales', 'productName', 'quantity', 'sku', 'unitName']);
      }
      assert.ok(rows.some(line => line.commissionKind === 'packaging'));
      const manager = await admin.from('usuarios').select('id').eq('activo', true).in('rol', ['direccion', 'super_admin']).not('auth_id', 'is', null).limit(1).single();
      assert.ifError(manager.error);
      const managerContext = await realCommissionContext(admin, manager.data!.id);
      assert.deepEqual(await resolveRegularCommissionScope(managerContext, vanesa.data.id), {
        canViewTeam: true, advisorId: vanesa.data.id, odooUserId: 44,
      });
      assert.deepEqual(await resolveRegularCommissionScope(managerContext, null), { canViewTeam: true, advisorId: null, odooUserId: undefined });
      // Comisión de Compras de septiembre: toda la venta del mes sin Empaques (categorías calculadas aparte desde Odoo).
      const team = await getRegularCommissionReport(managerContext, '2026-09', null);
      assert.ok(team.administrator);
      const teamLines = (await loadFinancialDataset(admin, team.range, false)).lines.filter(line => line.invoiceDate >= team.range.from && line.invoiceDate <= team.range.to);
      const total = (values: number[]) => roundCurrency(values.reduce((sum, value) => sum + value, 0));
      const isPackaging = (line: FinancialLine) => line.categoryId !== null && independent.packagingIds.has(line.categoryId);
      const margin = (line: FinancialLine) => line.profit === null || line.netSales === 0 ? null : roundCurrency(line.profit / line.netSales * 100);
      const base = teamLines.filter(line => !isPackaging(line) && line.categoryId !== null);
      const full = total(base.filter(line => line.netSales === 0 || (margin(line) ?? -1) >= 15).map(line => line.netSales));
      const half = total(base.filter(line => { const value = margin(line); return value !== null && value >= 10 && value < 15; }).map(line => line.netSales));
      const { start } = team.administrator;
      assert.equal(team.administrator.rate, adminCommissionRate('2026-09', start.month));
      // Andrés ve su comisión, pero no puede elegir desde cuándo rige: la API lo rechaza antes de escribir.
      const holder = await realCommissionContext(admin, 'f4ec9a9b-e26c-4f2d-820e-52377e15f2d8');
      assert.equal((await loadAdminCommissionStart(holder)).canEdit, false);
      await assert.rejects(saveAdminCommissionStart(holder, '2026-12'), (error: unknown) => error instanceof Error && 'status' in error && error.status === 403);
      await assert.rejects(saveAdminCommissionStart(managerContext.actor.id === holder.actor.id ? holder : managerContext, '2026-08'), (error: unknown) => error instanceof Error && 'status' in error && [400, 403].includes(Number(error.status)));
      assert.equal(team.administrator.packagingSales, total(teamLines.filter(isPackaging).map(line => line.netSales)));
      assert.equal(roundCurrency(team.administrator.netSales + team.administrator.packagingSales), total(teamLines.map(line => line.netSales)));
      assert.equal(team.administrator.tiers.find(row => row.tier === 'full')!.netSales, full);
      assert.equal(team.administrator.knownCommission, roundCurrency(roundCurrency(full * team.administrator.rate / 100) + roundCurrency(half * team.administrator.rate / 2 / 100)));
      t.diagnostic(JSON.stringify({ septiembreAdministrador: { base: team.administrator.netSales, empaques: team.administrator.packagingSales, comision: team.administrator.commission } }));
    });

    await t.test('costos ausentes o negativos impiden margen validado; costo cero cuenta como en Odoo y se señala; costos actuales solo en muestra', async (subtest) => {
      const unavailable = dataset.lines.filter((line) => {
        const price = independent.lineById.get(line.id)!.purchase_price;
        return typeof price !== 'number' || !Number.isFinite(price) || price < 0;
      });
      const zeroCost = dataset.lines.filter((line) => independent.lineById.get(line.id)!.purchase_price === 0 && line.netSales !== 0);
      if (!unavailable.length) subtest.diagnostic('El rango real no contiene costos ausentes o negativos; no se fabricaron filas para esa condición.');
      if (!zeroCost.length) subtest.diagnostic('El rango real no contiene costos cero; no se fabricaron filas para esa condición.');
      for (const line of dataset.lines) {
        const product = line.productId === null ? undefined : independent.productById.get(line.productId);
        assert.equal(line.isService, product?.type === 'service');
      }
      for (const line of zeroCost) {
        if (line.cost === null) {
          assert.ok(line.issues.length > 0 && !line.issues.includes(ZERO_RECORDED_COST_ISSUE));
          continue;
        }
        assert.equal(line.cost, 0);
        assert.equal(line.profit, line.netSales);
        assert.equal(line.profit, roundCurrency(numeric(independent.lineById.get(line.id)!.margin_signed)));
        assert.equal(line.issues.includes(ZERO_RECORDED_COST_ISSUE), !line.isService);
      }
      for (const line of unavailable) {
        assert.equal(line.cost, null);
        assert.equal(line.profit, null);
        assert.equal(line.marginPercent, null);
        assert.ok(line.issues.length > 0);
      }
      for (const line of dataset.lines) {
        if (line.cost === null || line.profit === null) {
          assert.equal(line.cost, null);
          assert.equal(line.profit, null);
          assert.equal(line.marginPercent, null);
          assert.ok(line.issues.length > 0);
          continue;
        }
        const raw = independent.lineById.get(line.id)!;
        const invoice = independent.invoiceById.get(line.invoiceId)!;
        const sign = invoice.move_type === 'out_refund' ? -1 : 1;
        const conversion = relationId(invoice.currency_id) === relationId(invoice.company_currency_id) ? 1 : numeric(invoice.amount_untaxed_signed) / (sign * numeric(invoice.amount_untaxed));
        assert.equal(line.cost, roundCurrency(sign * numeric(raw.quantity) * numeric(raw.purchase_price) * conversion));
        assert.equal(line.profit, roundCurrency(line.netSales - line.cost));
      }
      if (unavailable.length) {
        const totals = summarizeFinancialLines(unavailable);
        assert.equal(totals.cost, null);
        assert.equal(totals.profit, null);
        assert.equal(totals.marginPercent, null);
        assert.equal(totals.costCoveragePercent, 0);
        assert.equal(totals.missingCostLines, unavailable.length);
      }
      const sampleIds = [...new Set(dataset.lines.flatMap((line) => line.productId === null ? [] : [line.productId]))].slice(0, 8);
      const currentProducts = await readChunks(session, 'product.product', sampleIds, ['id', 'standard_price']);
      let historicalDifferences = 0;
      for (const product of currentProducts) {
        const line = dataset.lines.find((row) => row.productId === product.id)!;
        const raw = independent.lineById.get(line.id)!;
        if (typeof raw.purchase_price === 'number' && typeof product.standard_price === 'number' && roundCurrency(raw.purchase_price) !== roundCurrency(product.standard_price)) historicalDifferences++;
      }
      subtest.diagnostic(JSON.stringify({ missingCostLines: unavailable.length, zeroCostLines: zeroCost.length, zeroCostServiceLines: zeroCost.filter(line => line.isService).length, validatedCostLines: dataset.lines.filter((line) => line.cost !== null).length, currentCostSampleOnly: currentProducts.length, historicalDifferences }));
    });

    await t.test('la utilidad y el costo completos coinciden con el margen firmado y el costo de las cabeceras Odoo', (subtest) => {
      const headers = independent.invoices.filter(invoice => String(invoice.invoice_date) >= range.from && String(invoice.invoice_date) <= range.to);
      const odooMargin = roundCurrency(headers.reduce((total, invoice) => total + numeric(invoice.margin_signed), 0));
      const odooCost = roundCurrency(headers.reduce((total, invoice) => total + numeric(invoice.cost_total), 0));
      subtest.diagnostic(JSON.stringify({ odooMargin, odooCost, profit: report.totals.profit, cost: report.totals.cost, zeroCostGoodsLines: report.costReview.zeroCostGoodsLines, zeroCostGoodsSales: report.costReview.zeroCostGoodsSales, zeroCostServiceLines: report.costReview.zeroCostServiceLines, zeroCostServiceSales: report.costReview.zeroCostServiceSales, missingCostLines: report.totals.missingCostLines }));
      if (report.totals.profit === null || report.totals.cost === null) {
        subtest.diagnostic('Hay costos pendientes en el rango real; la utilidad total no se presenta y no se compara con Odoo.');
        return;
      }
      const tolerance = Math.max(0.05, current.length * 0.01);
      assert.ok(Math.abs(report.totals.profit - odooMargin) <= tolerance, `Utilidad ${report.totals.profit} frente a margen Odoo ${odooMargin}.`);
      assert.ok(Math.abs(report.totals.cost - odooCost) <= tolerance, `Costo ${report.totals.cost} frente a costo Odoo ${odooCost}.`);
    });

    await t.test('filtros por vendedor, cliente, producto y factura conservan intersección y comparación anterior', () => {
      const selected = current.find((line) => line.clientId !== null && line.productId !== null);
      assert.ok(selected, 'No hay una línea actual con cliente y producto reales para verificar los filtros.');
      const filters: FinancialFilters[] = [
        { advisorId: selected.advisorId, page: 1 },
        { advisorId: null, page: 1 },
        { clientId: selected.clientId!, page: 1 },
        { productId: selected.productId!, page: 1 },
        { invoiceId: selected.invoiceId, page: 1 },
        { advisorId: selected.advisorId, clientId: selected.clientId!, productId: selected.productId!, invoiceId: selected.invoiceId, page: 1 },
      ];
      for (const filter of filters) {
        const expected = dataset.lines.filter((line) =>
          (filter.advisorId === undefined || line.advisorId === filter.advisorId)
          && (filter.clientId === undefined || line.clientId === filter.clientId)
          && (filter.productId === undefined || line.productId === filter.productId)
          && (filter.invoiceId === undefined || line.invoiceId === filter.invoiceId));
        assert.deepEqual(filterFinancialLines(dataset.lines, filter), expected);
        const filtered = buildFinancialReport(dataset.lines, range, filter, dataset.generatedAt);
        assertTotals(filtered.totals, expected.filter((line) => line.invoiceDate >= range.from && line.invoiceDate <= range.to));
        assertTotals(filtered.previousTotals, expected.filter((line) => line.invoiceDate >= previous.from && line.invoiceDate <= previous.to));
        assert.ok(filtered.lines.every((line) => expected.includes(line)));
      }
    });

    await t.test('paginación del informe: cobertura completa, orden estable, sin repetidos ni cambios de totales', () => {
      const allPages: FinancialLine[] = [];
      for (let page = 1; page <= report.pagination.totalPages; page++) {
        const paged = buildFinancialReport(dataset.lines, range, { page }, dataset.generatedAt);
        assert.equal(paged.pagination.page, page);
        assert.ok(paged.lines.length <= FINANCIAL_PAGE_SIZE);
        assert.deepEqual(paged.totals, report.totals);
        assert.deepEqual(paged.previousTotals, report.previousTotals);
        allPages.push(...paged.lines);
      }
      const ordered = [...current].sort((left, right) => right.invoiceDate.localeCompare(left.invoiceDate) || right.invoiceId - left.invoiceId || left.id - right.id);
      assert.deepEqual(allPages.map((line) => line.id), ordered.map((line) => line.id));
      assert.equal(new Set(allPages.map((line) => line.id)).size, current.length);
      assert.equal(report.pagination.total, current.length);
      const download = buildFinancialReport(dataset.lines, range, { page: report.pagination.totalPages }, dataset.generatedAt, [], 'all');
      assert.deepEqual(download.lines, allPages);
      assert.equal(exportControl(download), exportControl(report));
      if (report.pagination.totalPages > 1) assert.throws(() => buildFinancialExcel(report), /Faltan líneas/);
      const beyond = buildFinancialReport(dataset.lines, range, { page: report.pagination.totalPages + 1 }, dataset.generatedAt);
      assert.equal(beyond.pagination.page, report.pagination.totalPages);
      assert.throws(() => buildFinancialReport([...dataset.lines, dataset.lines[0]], range, { page: 1 }, dataset.generatedAt), /duplicada/);
      t.diagnostic(JSON.stringify({ reportPages: report.pagination.totalPages, odooLineBatches: Math.ceil(dataset.lines.length / 500) }));
    });

    await t.test('filtrar pendientes cambia solo el detalle, sin perder importes verificados de los KPI', () => {
      const pending = buildFinancialReport(dataset.lines, range, { page: 1, onlyMissingCost: true }, dataset.generatedAt);
      assert.deepEqual(pending.totals, report.totals);
      assert.deepEqual(pending.advisors, report.advisors);
      const review = current.filter(line => line.cost === null || line.profit === null || (line.cost === 0 && line.netSales !== 0 && !line.isService));
      const zeroCost = review.filter(line => line.cost === 0);
      const services = current.filter(line => line.cost === 0 && line.netSales !== 0 && line.isService);
      assert.equal(pending.pagination.total, review.length);
      const exportPending = buildFinancialReport(dataset.lines, range, { page: 1, onlyMissingCost: true }, dataset.generatedAt, [], 'all');
      assert.deepEqual(new Set(exportPending.lines.map(l => l.id)), new Set(review.map(l => l.id)));
      assert.deepEqual(exportPending.totals, report.totals);
      assert.equal(report.costReview.zeroCostGoodsLines, zeroCost.length);
      assert.equal(report.costReview.zeroCostGoodsInvoices, new Set(zeroCost.map(line => line.invoiceId)).size);
      assert.equal(report.costReview.zeroCostGoodsSales, roundCurrency(zeroCost.reduce((total, line) => total + line.netSales, 0)));
      assert.equal(report.costReview.zeroCostServiceLines, services.length);
      assert.equal(report.costReview.zeroCostServiceSales, roundCurrency(services.reduce((total, line) => total + line.netSales, 0)));
      assert.equal(review.length, report.totals.missingCostLines + report.costReview.zeroCostGoodsLines);
      assert.ok(pending.lines.every(line => review.includes(line)));
      assert.deepEqual(pending.costReview, report.costReview);
      assert.equal(report.costReview.products.reduce((total, group) => total + group.lineCount, 0), review.length);
      assert.equal(report.costReview.products.reduce((total, group) => total + group.lineCount - group.missingCostLines, 0), zeroCost.length);
      assert.equal(roundCurrency(report.costReview.products.reduce((total, group) => total + group.netSales, 0)), roundCurrency(review.reduce((total, line) => total + line.netSales, 0)));
    });

    await t.test('los filtros se aplican al leer Odoo y conservan las líneas completas para conciliar cada factura', async () => {
      const selected = current.find(line => line.clientId !== null && line.productId !== null && line.advisorId !== null
        && current.some(other => other.invoiceId === line.invoiceId && other.productId !== line.productId));
      assert.ok(selected, 'Se necesita una factura real con varios productos para verificar el filtro.');
      const scopes: FinancialFilters[] = [
        { clientId: selected.clientId!, page: 1 },
        { productId: selected.productId!, page: 1 },
        { invoiceId: selected.invoiceId, page: 1 },
        { advisorId: selected.advisorId, clientId: selected.clientId!, productId: selected.productId!, page: 1 },
        { advisorId: null, page: 1 },
      ];
      for (const filters of scopes) {
        const scoped = await loadFinancialDataset(admin, range, false, filters);
        const expected = buildFinancialReport(dataset.lines, range, filters, scoped.generatedAt);
        const actual = buildFinancialReport(scoped.lines, range, filters, scoped.generatedAt);
        assert.deepEqual(actual, expected);
        const expectedInvoices = [...new Set(filterFinancialLines(dataset.lines, filters).map(line => line.invoiceId))].sort((a, b) => a - b);
        assert.deepEqual([...new Set(scoped.lines.map(line => line.invoiceId))].sort((a, b) => a - b), expectedInvoices);
        if (filters.productId) {
          assert.ok(scoped.lines.some(line => line.invoiceId === selected.invoiceId && line.productId !== filters.productId),
            'Las otras líneas de la factura deben seguir disponibles para conciliar la cabecera.');
        }
      }
    });

    await t.test('la caché separa asesoras y reutiliza un alcance al cambiar solo página o pendientes', async () => {
      const advisors = [...new Set(current.flatMap(line => line.advisorId === null ? [] : [line.advisorId]))];
      assert.ok(advisors.length >= 2);
      const first = await loadFinancialDataset(admin, range, true, { advisorId: advisors[0] });
      const second = await loadFinancialDataset(admin, range, true, { advisorId: advisors[1] });
      assert.ok(first.lines.length && second.lines.length);
      assert.ok(first.lines.every(line => line.advisorId === advisors[0]));
      assert.ok(second.lines.every(line => line.advisorId === advisors[1]));
      const otherPage: FinancialFilters = { advisorId: advisors[0], page: 2, onlyMissingCost: true };
      assert.equal(await loadFinancialDataset(admin, range, true, otherPage), first);
      assert.notEqual(first, second);
    });

    await t.test('getFinancialReport sin caché coincide con el dataset y su filtro real, sin recalcular liquidaciones', async () => {
      const selected = current.find((line) => line.advisorId !== null);
      assert.ok(selected, 'No hay una asesora Odoo real en el periodo para verificar el servicio.');
      const filters = { advisorId: selected.advisorId, page: 1 };
      const actual = await getFinancialReport(admin, range, filters, false);
      const expected = buildFinancialReport(dataset.lines, range, filters, actual.generatedAt, dataset.warnings);
      expected.company = dataset.company;
      expected.selectedAdvisor = dataset.advisors.find((advisor) => advisor.id === selected.advisorId) ?? null;
      assert.deepEqual(actual, expected, 'Los datos reales cambiaron durante la lectura o el servicio devuelve un reporte inconsistente.');
      assert.equal(actual.currency, 'COP');
      assert.equal(PLATFORM_BONUS_PERCENT, 0.5);
      const another = current.find((line) => line.advisorId !== selected.advisorId);
      if (another) {
        const empty = await getFinancialReport(admin, range, { ...filters, invoiceId: another.invoiceId });
        assert.equal(empty.totals.lineCount, 0);
        assert.deepEqual(empty.selectedAdvisor, actual.selectedAdvisor, 'La identidad del bono no debe desaparecer al filtrar sin resultados.');
      }
    });

    await t.test('septiembre de Gloria incluye agosto completo en el comparativo, también el día uno', async () => {
      const [reference] = await readChunks(session, 'account.move', [276521], ['invoice_user_id']);
      const advisorId = relationId(reference.invoice_user_id);
      assert.ok(advisorId);
      const monthly = await getFinancialReport(admin, { from: '2026-09-01', to: '2026-09-30' }, { advisorId, page: 1 }, false);
      assert.deepEqual(monthly.previousRange, { from: '2026-08-01', to: '2026-08-31' });
      assert.equal(monthly.comparisonMode, 'calendar_months');
      const august = await boundedSearch(session, 'account.move', [
        ['state', '=', 'posted'], ['move_type', 'in', ['out_invoice', 'out_refund']], ['company_id', '=', monthly.company!.id],
        ['invoice_user_id', '=', advisorId], ['invoice_date', '>=', '2026-08-01'], ['invoice_date', '<=', '2026-08-31'],
      ], ['id', 'amount_untaxed_signed'], 10000);
      assert.equal(monthly.previousTotals.netSales, roundCurrency(august.reduce((sum, invoice) => sum + numeric(invoice.amount_untaxed_signed), 0)));
    });

    await t.test('366 días y su comparativo superan 10.000 documentos combinados sin perder totales ni desbordar la respuesta', async (subtest) => {
      const annualRange = validateFinancialRange(
        new Date(Date.parse(`${yesterday}T00:00:00Z`) - 365 * DAY_MS).toISOString().slice(0, 10), yesterday,
      );
      const previousAnnual = previousFinancialRange(annualRange);
      const started = Date.now();
      const annual = await loadFinancialDataset(admin, annualRange, false);
      const result = buildFinancialReport(annual.lines, annualRange, { page: 1 }, annual.generatedAt, annual.warnings);
      let combinedInvoices = 0;
      for (const [period, totals] of [[annualRange, result.totals], [previousAnnual, result.previousTotals]] as const) {
        const documents = await boundedSearch(session, 'account.move', [
          ['state', '=', 'posted'], ['move_type', 'in', ['out_invoice', 'out_refund']], ['company_id', '=', annual.company.id],
          ['invoice_date', '>=', period.from], ['invoice_date', '<=', period.to],
        ], ['id', 'amount_untaxed_signed'], 10000);
        combinedInvoices += documents.length;
        assert.equal(totals.netSales, roundCurrency(documents.reduce((sum, row) => sum + numeric(row.amount_untaxed_signed), 0)));
      }
      assert.ok(combinedInvoices > 10000, 'El período real debe reproducir el límite conjunto anterior.');
      const count = await searchCount('account.move.line', [
        ['parent_state', '=', 'posted'], ['move_id.move_type', 'in', ['out_invoice', 'out_refund']], ['company_id', '=', annual.company.id],
        ['display_type', '=', 'product'], ['tax_line_id', '=', false],
        '|', '&', ['move_id.invoice_date', '>=', annualRange.from], ['move_id.invoice_date', '<=', annualRange.to],
        '&', ['move_id.invoice_date', '>=', previousAnnual.from], ['move_id.invoice_date', '<=', previousAnnual.to],
      ], session);
      assert.equal(annual.lines.length, count);
      assert.equal(new Set(annual.lines.map(line => line.id)).size, count);
      assertTotals(result.totals, annual.lines.filter(line => line.invoiceDate >= annualRange.from && line.invoiceDate <= annualRange.to));
      assertTotals(result.previousTotals, annual.lines.filter(line => line.invoiceDate >= previousAnnual.from && line.invoiceDate <= previousAnnual.to));
      assert.equal(result.trendGranularity, 'month');
      assert.deepEqual(result.trend.map(point => point.date), [...new Set(annual.lines.filter(line => line.invoiceDate >= annualRange.from && line.invoiceDate <= annualRange.to).map(line => line.invoiceDate.slice(0, 7)))].sort());
      const rawBytes = Buffer.byteLength(JSON.stringify(result));
      const bytes = Buffer.byteLength(JSON.stringify(encodeFinancialReport(result)));
      assert.ok(bytes <= 3 * 1024 * 1024, 'El informe debe caber en el límite real del API.');
      assert.ok(bytes < rawBytes * 0.6, 'El formato compacto debe reducir sustancialmente la respuesta.');
      subtest.diagnostic(JSON.stringify({ annualRange, previousAnnual, documents: combinedInvoices, lines: count, responseBytes: bytes, rawBytes, durationMs: Date.now() - started }));
    });

    await t.test('el lector conserva su límite y devuelve una indicación útil en vez de truncar registros', async () => {
      await assert.rejects(searchAll(session, 'account.move', [
        ['id', 'in', independent.invoices.slice(0, 2).map(row => numeric(row.id))],
      ], ['id'], 1, undefined, 'Reduce las fechas o filtra una asesora.'),
      (error: unknown) => error instanceof Error && error.message === 'Reduce las fechas o filtra una asesora.');
    });
  } finally {
    await t.test('Supabase: snapshots, detalles, estados, versiones y bono 0,5% idénticos antes/después de consultar', async (subtest) => {
      const after = await readBonusSnapshot(admin);
      assert.deepEqual(after, before, 'Cambió el estado persistido del bono durante la lectura; no se ejecutó ninguna RPC de liquidación.');
      subtest.diagnostic(JSON.stringify({ rows: Object.fromEntries(Object.entries(after.tables).map(([table, summary]) => [table, summary.count])), states: after.states, persistedSnapshotsAvailable: (after.states.cerrado ?? 0) + (after.states.pagado ?? 0) > 0 }));
    });
  }
});

test('Cartera: los saldos actuales concilian con partidas reales de Odoo y conservan abonos y vencimientos', { timeout: 600_000 }, async () => {
  const config = await getServerOdooConfig();
  assert.ok(config);
  const session = await authenticate(config);
  const dataset = await loadOpenBalanceDataset(false);
  const company = await getOdooReportCompany(session);
  assert.deepEqual(dataset.company, company);
  const fields = ['id', 'move_id', 'account_type', 'amount_residual', 'date_maturity', 'date', 'company_currency_id', 'company_id'];
  const openDomain = [
    ['parent_state', '=', 'posted'], ['company_id', '=', company.id], ['account_id.account_type', 'in', ['asset_receivable', 'liability_payable']],
    ['reconciled', '=', false], ['amount_residual', '!=', 0], ['date', '<=', dataset.asOfDate],
  ];
  const excludedMoves = (await readChunks(session, 'account.move', EXCLUDED_WRITTEN_OFF_MOVES.map(move => move.id), ['id', 'name']))
    .filter(move => EXCLUDED_WRITTEN_OFF_MOVES.some(rule => rule.id === numeric(move.id) && rule.name === move.name)).map(move => numeric(move.id));
  const writtenOffRaw = excludedMoves.length ? await boundedSearch(session, 'account.move.line', [...openDomain, ['move_id', 'in', excludedMoves]], fields, 1000) : [];
  assert.equal(dataset.writtenOff.lineCount, writtenOffRaw.length);
  assert.equal(dataset.writtenOff.balance, roundCurrency(writtenOffRaw.reduce((sum, line) => sum + numeric(line.amount_residual) * (line.account_type === 'liability_payable' ? -1 : 1), 0)));
  const domain = excludedMoves.length ? [...openDomain, ['move_id', 'not in', excludedMoves]] : openDomain;
  const openInvoices = await boundedSearch(session, 'account.move', [
    ['company_id', '=', company.id], ['state', '=', 'posted'], ['move_type', 'in', ['out_invoice', 'out_refund', 'in_invoice', 'in_refund']], ['payment_state', 'in', ['not_paid', 'partial']],
  ], ['id', 'move_type', 'journal_id', 'amount_total_signed', 'amount_residual_signed'], 25000);
  assert.equal(dataset.invoices.length, openInvoices.length);
  const invoiceJournals = new Set<number>();
  for (const journalId of new Set(openInvoices.map(row => relationId(row.journal_id)!))) {
    if (await searchCount('account.move', [['journal_id', '=', journalId], ['state', '=', 'posted'], ['move_type', 'in', ['out_invoice', 'in_invoice']]], session) > 0) invoiceJournals.add(journalId);
  }
  const full = buildOpenBalanceReport(dataset.lines, dataset.asOfDate, dataset.generatedAt, { side: 'receivable', status: 'all', search: '', page: 1 }, dataset.company, {
    invoices: dataset.invoices, writtenOff: dataset.writtenOff,
  });
  const overdueByPartner = new Map<string, number>();
  for (const line of dataset.lines) {
    if (line.side !== 'receivable' || line.balance <= 0 || line.daysOverdue === null || line.daysOverdue <= 0) continue;
    const key = line.partnerId === null ? `sin:${line.partnerName}` : `${line.companyId}:${line.partnerId}`;
    overdueByPartner.set(key, (overdueByPartner.get(key) ?? 0) + line.balance);
  }
  assert.ok(full.topReceivablePartners.length <= 10);
  const over90 = dataset.lines.filter(line => line.side === 'receivable' && line.balance > 0 && line.daysOverdue !== null && line.daysOverdue > 90);
  assert.deepEqual(full.receivableOver90, {
    minDays: 90, amount: roundCurrency(over90.reduce((sum, line) => sum + line.balance, 0)),
    documentCount: new Set(over90.map(line => line.documentId)).size,
    partnerCount: new Set(over90.map(line => (line.partnerId === null ? `sin:${line.partnerName}` : `${line.companyId}:${line.partnerId}`))).size,
  });
  assert.equal(full.topReceivablePartners[0]?.overdue ?? 0, roundCurrency(Math.max(0, ...overdueByPartner.values())));
  for (const [side, prefix, sign] of [['receivable', 'out_', 1], ['payable', 'in_', -1]] as const) {
    const rows = openInvoices.filter(row => String(row.move_type).startsWith(prefix) && invoiceJournals.has(relationId(row.journal_id)!));
    const summary = full.invoices![side];
    assert.equal(summary.total, roundCurrency(rows.reduce((sum, row) => sum + sign * numeric(row.amount_total_signed), 0)));
    assert.equal(summary.residual, roundCurrency(rows.reduce((sum, row) => sum + sign * numeric(row.amount_residual_signed), 0)));
    assert.equal(summary.documentCount, rows.length);
    assert.equal(roundCurrency(summary.total + summary.partialPayments + summary.creditNoteResidual + summary.otherOpen), full[side].balance);
  }
  const raw = await boundedSearch(session, 'account.move.line', domain, fields, 25000);
  assert.equal(dataset.lines.length, await searchCount('account.move.line', domain, session));
  assert.deepEqual(dataset.lines.map(line => line.id).sort((a, b) => a - b), raw.map(line => numeric(line.id)).sort((a, b) => a - b));
  const byId = new Map(raw.map(line => [numeric(line.id), line]));
  for (const line of dataset.lines) {
    const source = byId.get(line.id)!;
    assert.equal((source.company_currency_id as [number, string])[1], 'COP');
    assert.equal(line.balance, roundCurrency(numeric(source.amount_residual) * (source.account_type === 'liability_payable' ? -1 : 1)));
    assert.equal(line.dueDate, source.date_maturity || null);
    assert.equal(line.daysOverdue, overdueDays(line.dueDate, dataset.asOfDate));
    assert.ok(line.date <= dataset.asOfDate);
  }
  const report = buildOpenBalanceReport(dataset.lines, dataset.asOfDate, dataset.generatedAt, { side: 'receivable', status: 'all', search: '', page: 1 });
  if (report.pagination.totalPages > 1) assert.throws(() => buildBalanceExcel(report), /Faltan líneas/);
  for (const [side, accountType] of [['receivable', 'asset_receivable'], ['payable', 'liability_payable']] as const) {
    const rows = raw.filter(line => line.account_type === accountType);
    const download = buildOpenBalanceReport(dataset.lines, dataset.asOfDate, dataset.generatedAt, { side, status: 'all', search: '', page: 1 }, dataset.company, { detail: 'all' });
    assert.equal(download.lines.length, rows.length);
    assert.ok(download.lines.every(line => line.side === side));
    assert.equal(download.filteredBalance, report[side].balance);
    const values = rows.map(line => roundCurrency(numeric(line.amount_residual) * (side === 'payable' ? -1 : 1)));
    assert.equal(report[side].balance, roundCurrency(values.reduce((sum, value) => sum + value, 0)));
    assert.ok(rows.every(line => relationId(line.company_id) === company.id));
    assert.equal(roundCurrency(report[side].accounts.reduce((sum, account) => sum + account.balance, 0)), report[side].balance);
    assert.equal(report[side].accounts.reduce((sum, account) => sum + account.lineCount, 0), rows.length);
    assert.equal(report[side].documentCount, new Set(rows.map(line => relationId(line.move_id))).size);
    assert.equal(report[side].charges, roundCurrency(values.filter(value => value > 0).reduce((sum, value) => sum + value, 0)));
    assert.equal(report[side].credits, roundCurrency(values.filter(value => value < 0).reduce((sum, value) => sum + value, 0)));
    const expectedOverdue = rows.reduce((sum, row, index) => sum + (values[index] > 0 && typeof row.date_maturity === 'string' && row.date_maturity < dataset.asOfDate ? values[index] : 0), 0);
    assert.equal(report[side].overdue, roundCurrency(expectedOverdue));
    assert.equal(roundCurrency(report[side].aging.reduce((sum, bucket) => sum + bucket.amount, 0)), report[side].overdue);
    const credits = buildOpenBalanceReport(dataset.lines, dataset.asOfDate, dataset.generatedAt, { side, status: 'credit', search: '', page: 1 });
    assert.ok(credits.lines.every(line => line.balance < 0 && line.side === side));
    assert.deepEqual(credits.receivable, report.receivable);
    assert.deepEqual(credits.payable, report.payable);
    const total = values.length;
    const pageCount = Math.max(1, Math.ceil(total / 50));
    const ids: number[] = [];
    for (let page = 1; page <= pageCount; page++) {
      const result = buildOpenBalanceReport(dataset.lines, dataset.asOfDate, dataset.generatedAt, { side, status: 'all', search: '', page });
      ids.push(...result.lines.map(line => line.id));
      assert.equal(result.pagination.total, total);
    }
    assert.equal(new Set(ids).size, total);
  }
  const invoiceBalance = dataset.lines.filter(line => line.documentId === 276521 && line.side === 'receivable');
  const [invoice] = await readChunks(session, 'account.move', [276521], ['amount_residual_signed']);
  assert.equal(roundCurrency(invoiceBalance.reduce((sum, line) => sum + line.balance, 0)), invoice.amount_residual_signed);
  const selected = dataset.lines.find(line => line.partnerId !== null);
  assert.ok(selected);
  const filtered = buildOpenBalanceReport(dataset.lines, dataset.asOfDate, dataset.generatedAt, { side: selected.side, status: 'all', search: selected.partnerName, page: 1 });
  assert.ok(filtered.lines.every(line => `${line.partnerName} ${line.documentName} ${line.reference ?? ''} ${line.accountName}`.toLocaleLowerCase('es').includes(selected.partnerName.toLocaleLowerCase('es'))));
  assert.deepEqual(filtered.receivable, report.receivable);
  assert.deepEqual(filtered.payable, report.payable);
});

test('historial de compras real: costo más bajo y promedio coinciden con las órdenes de compra de Odoo', async () => {
  const config = await getServerOdooConfig();
  assert.ok(config);
  const session = await authenticate(config);
  const company = await getOdooReportCompany(session);
  const report = await getProductPurchaseHistory(408);
  assert.deepEqual(report.company, { id: company.id, name: company.name });
  const next = new Date(`${report.range.to}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const raw = await boundedSearch(session, 'purchase.order.line', [
    ['company_id', '=', company.id], ['state', 'in', ['purchase', 'done']], ['display_type', '=', false], ['product_id', '=', 408],
    ['order_id.date_order', '>=', `${report.range.from} 05:00:00`], ['order_id.date_order', '<', `${next.toISOString().slice(0, 10)} 05:00:00`],
    ['product_qty', '>', 0], ['price_subtotal', '>', 0],
  ], ['id', 'product_qty', 'price_subtotal'], 5000);
  assert.ok(raw.length > 0);
  assert.deepEqual(report.lines.map(line => line.id).sort((a, b) => a - b), raw.map(row => numeric(row.id)).sort((a, b) => a - b));
  assert.equal(report.summary.lowest?.unitCost, Math.min(...raw.map(row => roundCurrency(numeric(row.price_subtotal) / numeric(row.product_qty)))));
  const quantity = raw.reduce((sum, row) => sum + numeric(row.product_qty), 0);
  assert.equal(report.summary.averageUnitCost, roundCurrency(raw.reduce((sum, row) => sum + numeric(row.price_subtotal), 0) / quantity));
  console.log(JSON.stringify({ producto: report.product.name, compras: report.summary.purchaseCount, costoMasBajo: report.summary.lowest, promedio: report.summary.averageUnitCost }));
});

test('ventas de Universidad CES: productos, historial y meses cuadran con facturas y notas crédito de Odoo', async () => {
  const config = await getServerOdooConfig();
  assert.ok(config);
  const session = await authenticate(config);
  const company = await getOdooReportCompany(session);
  const range = { from: '2026-01-01', to: '2026-11-30' };
  const report = await getCustomerProducts(956, range);
  const docs = await boundedSearch(session, 'account.move', [
    ['company_id', '=', company.id], ['commercial_partner_id', '=', 956], ['state', '=', 'posted'],
    ['move_type', 'in', ['out_invoice', 'out_refund']], ['invoice_date', '>=', range.from], ['invoice_date', '<=', range.to],
  ], ['name', 'invoice_date', 'move_type', 'amount_untaxed_signed', 'amount_total_signed'], 1000);
  assert.ok(report.creditCount > 0 && report.invoiceCount > 0);
  assert.equal(report.invoiceCount + report.creditCount, docs.length);
  assert.equal(report.months.length, 11);
  for (const m of report.months) {
    const month = docs.filter(doc => String(doc.invoice_date).startsWith(m.month));
    assert.equal(m.netSales, roundCurrency(month.reduce((sum, doc) => sum + numeric(doc.amount_untaxed_signed), 0)));
    assert.equal(m.totalWithTax, roundCurrency(month.reduce((sum, doc) => sum + numeric(doc.amount_total_signed), 0)));
  }
  const history = report.products.flatMap(p => p.history);
  for (const doc of docs) {
    const lines = history.filter(line => line.document === doc.name);
    assert.ok(lines.length && lines.every(line => line.credit === (doc.move_type === 'out_refund')));
    assert.equal(roundCurrency(lines.reduce((sum, line) => sum + line.netSales, 0)), doc.amount_untaxed_signed);
  }
  assert.equal(roundCurrency(report.products.reduce((sum, p) => sum + p.netSales, 0)), report.netSales);
  assert.equal(report.netSales, roundCurrency(docs.reduce((sum, doc) => sum + numeric(doc.amount_untaxed_signed), 0)));
});

test('resumen ejecutivo real: mes cerrado, borradores y pedidos por facturar coinciden con Odoo', async () => {
  const config = await getServerOdooConfig();
  assert.ok(config);
  const session = await authenticate(config);
  const company = await getOdooReportCompany(session);
  const summary = await loadExecutiveSummary(false);
  assert.deepEqual(summary.company, { id: company.id, name: company.name });
  const closed = summary.months[1];
  const [year, month] = closed.month.split('-').map(Number);
  const to = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  const headers = await boundedSearch(session, 'account.move', [
    ['company_id', '=', company.id], ['state', '=', 'posted'], ['move_type', 'in', ['out_invoice', 'out_refund']],
    ['invoice_date', '>=', `${closed.month}-01`], ['invoice_date', '<=', to],
  ], ['id', 'amount_untaxed_signed', 'margin_signed', 'cost_total'], 20000);
  const sum = (field: string) => roundCurrency(headers.reduce((total, row) => total + numeric(row[field]), 0));
  assert.deepEqual([closed.sales, closed.profit, closed.cost, closed.documents], [sum('amount_untaxed_signed'), sum('margin_signed'), sum('cost_total'), headers.length]);
  assert.equal(summary.drafts.count, await searchCount('account.move', [['company_id', '=', company.id], ['state', '=', 'draft'], ['move_type', 'in', ['out_invoice', 'out_refund']]], session));
  assert.equal(summary.toInvoice.orderCount, await searchCount('sale.order', [['company_id', '=', company.id], ['state', '=', 'sale'], ['invoice_status', '=', 'to invoice']], session));
  assert.equal(roundCurrency(summary.toInvoice.byAdvisor.reduce((total, row) => total + row.amount, 0)), summary.toInvoice.untaxed);
  console.log(JSON.stringify({ mesCerrado: closed.month, ventas: closed.sales, utilidad: closed.profit, borradores: summary.drafts.count, porFacturar: summary.toInvoice.untaxed }));
});

test('ventas por cliente real: aparecen todos los clientes facturados, también los que no están en la plataforma', async () => {
  const odoo = await getServerOdooConfig();
  assert.ok(odoo);
  const session = await authenticate(odoo);
  const company = await getOdooReportCompany(session);
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const range = { from: '2026-10-01', to: '2026-11-30' };
  const list = await getCustomerSales(admin, range);
  const docs = await boundedSearch(session, 'account.move', [
    ['company_id', '=', company.id], ['state', '=', 'posted'], ['move_type', 'in', ['out_invoice', 'out_refund']], ['invoice_date', '>=', range.from], ['invoice_date', '<=', range.to],
  ], ['id', 'commercial_partner_id', 'invoice_date', 'amount_untaxed_signed', 'amount_total_signed'], 20000);
  assert.equal(list.customers.length, new Set(docs.map(doc => relationId(doc.commercial_partner_id))).size);
  assert.equal(list.netSales, roundCurrency(docs.reduce((sum, doc) => sum + numeric(doc.amount_untaxed_signed), 0)));
  assert.equal(list.customers.reduce((sum, row) => sum + row.invoiceCount + row.creditCount, 0), docs.length);
  assert.deepEqual(list.months, ['2026-10', '2026-11']);
  list.months.forEach((month, index) => assert.equal(roundCurrency(list.customers.reduce((sum, row) => sum + row.months[index], 0)),
    roundCurrency(docs.filter(doc => String(doc.invoice_date).startsWith(month)).reduce((sum, doc) => sum + numeric(doc.amount_untaxed_signed), 0))));
  const outside = list.customers.filter(row => !row.inPortal);
  assert.ok(outside.length > 0 && outside.length < list.customers.length);
  for (const customer of outside.slice(0, 5)) {
    const report = await getCustomerProducts(customer.id, range);
    assert.deepEqual([report.netSales, report.totalWithTax, report.invoiceCount, report.creditCount], [customer.netSales, customer.totalWithTax, customer.invoiceCount, customer.creditCount]);
  }
  // Una asesora solo recibe sus clientes.
  const own = await getCustomerSales(admin, range, 44);
  assert.ok(own.customers.length > 0 && own.customers.length < list.customers.length);
  assert.ok(own.customers.every(row => row.advisor === own.customers[0].advisor));
  // La búsqueda no recorta por orden alfabético: el más reciente de todas las coincidencias va primero.
  const matches = await searchCustomers('maria');
  assert.ok(matches.length > 20 && matches.length <= CUSTOMER_SEARCH_LIMIT);
  assert.ok(matches.every((row, index) => index === 0 || (matches[index - 1].lastInvoiceDate ?? '') >= (row.lastInvoiceDate ?? '')));
});

test('Gerencia por separado: Imprima tradicional, Plataforma y Empaques suman el consolidado de noviembre de 2026', async () => {
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const range = { from: '2026-11-01', to: '2026-11-30' };
  const report = await getFinancialReport(admin, range, { page: 1 });
  const [platform, packaging] = [await getPlatformAnalytics(admin, range), await getPackagingReport(admin, range)];
  assert.equal(roundCurrency(report.businessUnits.reduce((sum, unit) => sum + unit.netSales, 0)), report.totals.netSales);
  assert.equal(roundCurrency(report.businessUnits.reduce((sum, unit) => sum + unit.profit!, 0)), report.totals.profit);
  const unit = (name: string) => report.businessUnits.find(row => row.unit === name)!;
  assert.equal(unit('plataforma').netSales, platform.invoiced.portal);
  assert.deepEqual([unit('empaques').netSales, unit('empaques').profit, unit('empaques').clientCount], [packaging.totals.sales, packaging.totals.profit, packaging.totals.clients]);
  assert.equal(roundCurrency(packaging.rows.reduce((sum, row) => sum + row.sale, 0)), packaging.totals.sales);
  const ids = new Set(packaging.rows.map(row => row.id));
  assert.ok(packaging.related.every(row => !ids.has(row.id)));
  assert.equal(roundCurrency(platform.clients.reduce((sum, client) => sum + client.portal, 0)), platform.invoiced.portal);
  assert.equal(platform.clients.reduce((sum, client) => sum + client.orders, 0), platform.orders.count);
});
