import writeExcelFile, { type FileContent, type Row, type Sheet } from 'write-excel-file/universal';
import { roundCurrency } from '@/lib/comisiones/bonoPlataforma';
import { REGULAR_COMMISSION_LABELS } from '@/lib/comisiones/habitual';
import type { OpenBalanceReport } from '@/lib/gerencia/cartera';
import {
  BUSINESS_UNIT_LABELS, businessUnit, type BusinessUnitSummary, type FinancialGroup,
  type FinancialRange, type FinancialReport, type FinancialTotals,
} from '@/lib/gerencia/finanzas';
import type { PackagingReport, PackagingRow } from '@/lib/gerencia/empaques';
import { formatDateTimeBogota } from '@/lib/gerencia/formato';
import type { CustomerSales, CustomerSalesList } from '@/lib/gerencia/productosCliente';
import type { AdvisorPerformanceReport } from '@/lib/gerencia/rendimientoAsesoras.server';
import type { ExecutiveSummary, PeriodKpi } from '@/lib/gerencia/resumen';
import { PLATFORM_CLIENT_STATUS, type PlatformAnalytics } from '@/lib/plataforma/analitica';

type Tab = Sheet<FileContent>;
const cop = (value: number | null) => value === null ? null : { value, format: '"$" #,##0.00;[Red]-"$" #,##0.00;0' };
const pct = (value: number | null) => value === null ? null : { value: value / 100, format: '0.00%' };
const date = (iso: string | null) => iso ? { value: new Date(`${iso}T00:00:00Z`), format: 'dd/mm/yyyy' } : null;
const period = (r: FinancialRange) => `${r.from} a ${r.to}`;
const columns = (widths: number[]) => widths.map(width => ({ width }));
const workbook = (sheets: Tab[]) => writeExcelFile(sheets, { worker: false }).toBlob();
const header = (labels: string[]): Row => labels.map(value => ({
  value, height: 28, fontWeight: 'bold', textColor: '#FFFFFF', backgroundColor: '#253341', alignVertical: 'center', wrap: true,
}));

function summary(title: string, generatedAt: string, rows: Row[], warnings: string[] = []): Tab {
  return {
    sheet: 'Resumen', columns: columns([40, 80]), showGridLines: false,
    data: [
      header(['Imprima · Gerencia', title]), ['Consulta (Bogotá)', formatDateTimeBogota(generatedAt)],
      ['Moneda', 'COP · Las celdas sin dato no representan ceros.'], ...rows,
      ...warnings.map(text => ['Nota', { value: text, wrap: true, height: 66 }]),
    ],
  };
}

function table(sheet: string, labels: string[], widths: number[], rows: Row[]): Tab {
  return {
    sheet, columns: columns(widths), orientation: 'landscape', stickyRowsCount: 1, stickyColumnsCount: 1,
    autoFilter: rows.length ? { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: labels.length } } : undefined,
    data: [header(labels), ...rows],
  };
}

function units(rows: BusinessUnitSummary[]) {
  return table('Unidades', ['Unidad', 'Venta neta', 'Venta anterior', 'Costo', 'Utilidad bruta', 'Margen', 'Clientes', 'Líneas sin costo verificado'],
    [30, 22, 22, 22, 22, 15, 14, 25], rows.map(r => [
      BUSINESS_UNIT_LABELS[r.unit], cop(r.netSales), cop(r.previousSales), cop(r.cost), cop(r.profit), pct(r.marginPercent), r.clientCount, r.missingCostLines,
    ]));
}

const metrics = ['Facturas', 'Notas crédito', 'Facturado sin IVA', 'NC con signo', 'Venta neta', 'Costo', 'Utilidad bruta', 'Margen', 'Comisión habitual',
  'Venta verificada', 'Costo verificado', 'Utilidad verificada', 'Líneas sin costo verificado', 'Comisión pendiente (líneas)'];
function values(r: FinancialTotals) {
  return [r.invoiceCount, r.creditNoteCount, cop(r.invoicedSales), cop(r.creditNotes), cop(r.netSales), cop(r.cost), cop(r.profit), pct(r.marginPercent),
    cop(r.commission), cop(r.verifiedSales), cop(r.knownCost), cop(r.verifiedProfit), r.missingCostLines, r.missingCommissionLines];
}
function groups(sheet: string, rows: FinancialGroup[], products = false) {
  return table(sheet, [sheet, 'ID Odoo', ...(products ? ['SKU', 'Unidad', 'Cantidad neta'] : []), ...metrics],
    [51, 14, ...(products ? [21, 18, 18] : []), ...metrics.map(() => 22)], rows.map(r => [
      r.name, r.id, ...(products ? [r.sku ?? null, r.unitName ?? null, r.quantity ?? null] : []), ...values(r),
    ]));
}

/** Las descargas paginadas deben proceder de una sola lectura, no de la página visible. */
function requireAll(report: FinancialReport | OpenBalanceReport) {
  if (report.lines.length !== report.pagination.total) throw new Error('Faltan líneas de la consulta.');
}

export function buildFinancialExcel(r: FinancialReport) {
  requireAll(r);
  const { filters: f, totals: t } = r;
  return workbook([
    summary('Rentabilidad · Facturas y notas crédito publicadas sin IVA', r.generatedAt, [
      ['Compañía', r.company?.name ?? null], ['Período', period(r.range)], ['Comparativo', period(r.previousRange)],
      ['Unidad de negocio', f.unit ? BUSINESS_UNIT_LABELS[f.unit] : 'Consolidado'],
      ['Asesora', f.advisorId === null ? 'Sin asesora' : r.selectedAdvisor?.name ?? f.advisorId ?? 'Todas'],
      ['Cliente · ID Odoo', f.clientId ?? 'Todos'], ['Producto · ID Odoo', f.productId ?? 'Todos'], ['Documento · ID Odoo', f.invoiceId ?? 'Todos'],
      ['Detalle', f.onlyMissingCost ? 'Solo costos por revisar. El filtro no modifica los indicadores ni agrupaciones.' : 'Todas las líneas del período consultado'],
      ['Líneas de detalle', r.lines.length], ['Clientes', t.clientCount], ['Facturas', t.invoiceCount], ['Notas crédito', t.creditNoteCount],
      ['Venta neta', cop(t.netSales)], ['Costo', cop(t.cost)], ['Utilidad bruta', cop(t.profit)], ['Margen', pct(t.marginPercent)],
      ['Venta neta anterior', cop(r.previousTotals.netSales)], ['Utilidad bruta anterior', cop(r.previousTotals.profit)],
      ['Factura promedio', cop(t.averageInvoice)], ['Comisión habitual calculada', cop(t.commission)],
      ['Cobertura de costo', pct(t.costCoveragePercent)], ['Utilidad verificada', cop(t.verifiedProfit)],
      ['Mercancía con costo cero · venta', cop(r.costReview.zeroCostGoodsSales)], ['Servicios con costo cero · venta', cop(r.costReview.zeroCostServiceSales)],
    ], r.warnings),
    units(r.businessUnits), groups('Asesoras', r.advisors), groups('Clientes', r.clients), groups('Productos', r.products, true),
    table('Detalle', ['Documento', 'Fecha', 'Tipo', 'Cliente', 'Asesora', 'SKU', 'Producto', 'Categoría', 'Unidad de negocio', 'Origen',
      'Cantidad', 'Unidad', 'Venta neta', 'Costo unitario', 'Costo', 'Utilidad bruta', 'Margen', 'Tasa comisión', 'Comisión habitual', 'Mes pago Empaques', 'Incidencias', 'ID línea Odoo'],
    [23, 16, 18, 45, 34, 19, 60, 43, 29, 29, 15, 16, 21, 21, 21, 21, 15, 16, 20, 20, 72, 16], r.lines.map(l => [
      l.invoiceName, date(l.invoiceDate), l.documentType === 'out_refund' ? 'Nota crédito' : 'Factura', l.clientName, l.advisorName, l.sku,
      l.productName, l.categoryName, BUSINESS_UNIT_LABELS[businessUnit(l)], { portal: 'Portal', mixed: 'Mixto', other: 'Otros / sin vínculo al portal' }[l.channel],
      l.quantity, l.unitName, cop(l.netSales), cop(l.unitCost), cop(l.cost), cop(l.profit), pct(l.marginPercent), pct(l.commissionRate),
      cop(l.commission), l.commissionPaymentMonth, l.issues.join(' · '), l.id,
    ])),
    table('Evolución', ['Período', 'Venta neta', 'Utilidad bruta', 'Comisión habitual'], [20, 23, 23, 23],
      r.trend.map(m => [m.date, cop(m.netSales), cop(m.profit), cop(m.commission)])),
    table('Comisiones', ['Categoría', 'Tasa', 'Venta neta', 'Comisión habitual', 'Líneas pendientes'], [34, 15, 22, 22, 22],
      r.commissionBreakdown.map(c => [REGULAR_COMMISSION_LABELS[c.kind], pct(c.rate), cop(c.netSales), cop(c.commission), c.missingCommissionLines])),
  ]);
}

export function buildBalanceExcel(r: OpenBalanceReport) {
  requireAll(r);
  const { side, status, search } = r.filters;
  const label = side === 'receivable' ? 'Cuentas por cobrar' : 'Cuentas por pagar';
  const states = { all: 'Todos', overdue: 'Cargos vencidos', not_due: 'Cargos no vencidos', credit: 'Abonos / notas crédito', no_due_date: 'Sin vencimiento' };
  return workbook([
    summary(label, r.generatedAt, [
      ['Compañía', r.company?.name ?? null], ['Corte', date(r.asOfDate)], ['Estado', states[status]], ['Búsqueda', search || 'Sin filtro'],
      ['Partidas seleccionadas', r.lines.length], ['Saldo filtrado', cop(r.filteredBalance)], [],
      ['Sin filtros', label], ['Facturas pendientes', cop(r.invoices?.[side].total ?? null)], ['Saldo contable', cop(r[side].balance)],
      ['Cargos vencidos', cop(r[side].overdue)], ['Por vencer', cop(r[side].notDue)], ['Sin vencimiento', cop(r[side].withoutDueDate)],
      ...r[side].aging.map(a => [a.label, cop(a.amount)]),
    ], r.warnings),
    table('Partidas', ['Documento', 'Tercero', 'Referencia', 'Cuenta', 'Fecha', 'Vencimiento', 'Días vencidos', 'Saldo', 'ID partida Odoo'],
      [27, 49, 42, 42, 16, 16, 18, 22, 19], r.lines.map(l => [
        l.documentName, l.partnerName, l.reference, l.accountName, date(l.date), date(l.dueDate), l.daysOverdue, cop(l.balance), l.id,
      ])),
  ]);
}

export function buildPlatformExcel(r: PlatformAnalytics) {
  const { orders, invoiced } = r;
  return workbook([
    summary('Plataforma B2B', r.generatedAt, [
      ['Período', period(r.range)], ['Comparativo', period(r.previousRange)],
      ['Pedidos aprobados', orders.count], ['Importe de pedidos', cop(orders.value)], ['Empresas que pidieron', orders.companies],
      ['Pedido promedio', cop(orders.averageTicket)], ['En aprobación', orders.pendingApproval], ['Sin orden en Odoo', orders.withoutOdoo],
      ['Facturado B2B sin IVA', cop(invoiced.portal)], ['Venta neta Odoo', cop(invoiced.total)], ['Participación', pct(invoiced.sharePercent)],
      ['Pedidos anteriores', orders.previous.count], ['Empresas anteriores', orders.previous.companies], ['Facturado B2B anterior', cop(invoiced.previousPortal)],
      ['Venta neta Odoo anterior', cop(invoiced.previousTotal)], ['Participación anterior', pct(invoiced.previousSharePercent)],
    ], ['Pedidos por fecha de creación en Bogotá. Facturas menos notas crédito por fecha de factura. Las dos listas pueden diferir y no se suman.', ...r.warnings]),
    table('Clientes', ['Cliente', 'Asesora', 'Situación', 'Pedidos', 'Valor de pedidos', 'Último pedido', 'Facturado por plataforma', 'Otros canales', 'Compra total', '% plataforma'],
      [48, 36, 28, 13, 22, 18, 26, 22, 22, 17], r.clients.map(c => [
        c.name, c.advisor, PLATFORM_CLIENT_STATUS[c.status], c.orders, cop(c.ordersValue), date(c.lastOrder), cop(c.portal), cop(c.other), cop(c.total), pct(c.total > 0 ? c.portal / c.total * 100 : null),
      ])),
    table('Pedidos por empresa', ['Empresa', 'Pedidos aprobados', 'Valor de pedidos'], [55, 22, 25], orders.topCompanies.map(c => [c.name, c.count, cop(c.value)])),
    table('Facturado por cliente', ['Cliente de factura', 'ID Odoo', 'Venta neta B2B'], [55, 16, 25], invoiced.topClients.map(c => [c.name, c.partnerId, cop(c.net)])),
    table('Últimos 6 meses', ['Mes', 'Pedidos', 'Valor de pedidos', 'Venta neta B2B', 'Venta total Odoo', 'Participación'], [17, 14, 23, 23, 23, 19],
      r.monthly.map(m => [m.month, m.orders, cop(m.ordersValue), cop(m.portalInvoiced), cop(m.totalSales), pct(m.sharePercent)])),
  ]);
}

function packagingLines(sheet: string, rows: PackagingRow[]) {
  return table(sheet, ['Fecha', 'Cliente', 'Marca o café', 'Producto', 'Cantidad', 'Gramaje', 'Costo', 'Venta', 'Utilidad', 'Tipo', 'Documento', 'Pedido', 'SKU', 'Categoría Odoo', 'Vendedor'],
    [14, 42, 32, 66, 13, 24, 19, 19, 19, 16, 20, 15, 16, 52, 32], rows.map(r => [
      date(r.date), r.client, r.brand, r.product, r.quantity, r.weight, cop(r.cost), cop(r.sale), cop(r.profit), r.credit ? 'Nota crédito' : 'Factura', r.document, r.order, r.sku, r.category, r.advisor,
    ]));
}

export function buildPackagingExcel(r: PackagingReport) {
  return workbook([
    summary('Soluciones de Empaques', r.generatedAt, [
      ['Compañía', r.company], ['Período', period(r.range)], ['Venta neta', cop(r.totals.sales)], ['Costo', cop(r.totals.cost)], ['Utilidad bruta', cop(r.totals.profit)],
      ['Margen', pct(r.totals.marginPercent)], ['Clientes', r.totals.clients], ['Documentos', r.totals.documents], ['Líneas', r.totals.lines],
      ['Período anterior', period(r.previousRange)], ['Venta neta anterior', cop(r.previous.sales)], ['Utilidad bruta anterior', cop(r.previous.profit)],
      ['Por definir · venta fuera de la categoría', cop(r.relatedTotals.sales)], ['Por definir · utilidad', cop(r.relatedTotals.profit)],
    ], [
      'La marca y el gramaje se leen de la descripción y del producto en Odoo. Vacío: Odoo no lo registra. Dentro de una factura, la marca de la impresión se aplica también a la bolsa.',
      'La hoja Por definir reúne servicios, envíos y bolsas que Odoo tiene en otra categoría. No suman en los totales de Empaques.',
    ]),
    packagingLines('Empaques', r.rows), packagingLines('Por definir', r.related),
  ]);
}

/** `rows` son los clientes visibles: el archivo respeta la búsqueda y el filtro de plataforma. */
export function buildCustomersExcel(r: CustomerSalesList, rows: CustomerSales[]) {
  return workbook([
    summary('Ventas por cliente', r.generatedAt, [
      ['Compañía', r.company], ['Período', period(r.range)], ['Clientes en el archivo', rows.length], ['Clientes con ventas en el período', r.customers.length],
      ['Venta neta sin IVA', cop(roundCurrency(rows.reduce((sum, c) => sum + c.netSales, 0)))], ['En la plataforma', rows.filter(c => c.inPortal).length], ['Solo en Odoo', rows.filter(c => !c.inPortal).length],
    ], ['Facturas publicadas en Odoo por fecha de factura, menos notas crédito. No incluye costos.']),
    table('Clientes', ['Cliente', 'NIT', 'Plataforma', 'Vendedor en Odoo', 'Venta neta sin IVA', 'Total con impuestos', 'Facturas', 'Notas crédito', 'Última factura'],
      [52, 18, 18, 36, 23, 23, 13, 16, 18], rows.map(c => [c.name, c.vat, c.inPortal ? 'Sí' : 'No', c.advisor, cop(c.netSales), cop(c.totalWithTax), c.invoiceCount, c.creditCount, date(c.lastInvoiceDate)])),
    table('Mes a mes', ['Cliente', ...r.months, 'Total'], [52, ...r.months.map(() => 19), 21], rows.map(c => [c.name, ...c.months.map(cop), cop(c.netSales)])),
  ]);
}

export function buildAdvisorExcel(r: AdvisorPerformanceReport) {
  return workbook([
    summary('Rendimiento de asesoras', r.generatedAt, [
      ['Período', period(r.range)], ['Ventas del equipo', cop(r.totals.sales)], [period(r.previousRange), cop(r.totals.previousSales)],
      [period(r.previousYearRange), cop(r.totals.previousYearSales)], ['Mes de meta', r.singleMonth],
    ], ['Venta neta sin IVA, menos notas crédito. Los pedidos del portal corresponden a empresas asignadas; no se suman a la facturación.']),
    units(r.businessUnits),
    table('Asesoras', ['Asesora', 'Venta neta', 'Anterior', 'Variación', 'Año anterior', 'Variación anual', 'Meta', 'Avance', 'Utilidad bruta', 'Margen',
      'Facturas', 'Clientes', 'Factura promedio', 'Ventas margen <15%', 'Ventas margen <10%', 'Pedidos B2B', 'Valor pedidos B2B', 'Leads asignados', 'Convertidos'],
    [40, 22, 22, 17, 22, 17, 22, 16, 22, 16, 14, 14, 22, 22, 22, 15, 22, 16, 16], r.rows.map(a => [
      a.name, cop(a.sales), cop(a.previousSales), pct(a.changeVsPrevious), cop(a.previousYearSales), pct(a.changeVsPreviousYear),
      cop(a.goal), pct(a.goalProgress), cop(a.profit), pct(a.marginPercent), a.invoiceCount, a.clientCount, cop(a.averageInvoice),
      cop(a.lowMarginSales), cop(a.veryLowMarginSales), a.portalOrders.count, cop(a.portalOrders.value), a.leads.assigned, a.leads.converted,
    ])),
  ]);
}

export function buildPeriodExcel(r: FinancialReport, lastYear: FinancialReport | null) {
  return workbook([
    summary('Resumen ejecutivo · Período personalizado', r.generatedAt, [
      ['Compañía', r.company?.name ?? null], ['Período', period(r.range)], ['Venta neta', cop(r.totals.netSales)],
      ['Utilidad bruta', cop(r.totals.profit)], ['Margen', pct(r.totals.marginPercent)], ['Facturas', r.totals.invoiceCount],
      ['Año anterior', lastYear ? period(lastYear.range) : 'Sin información'],
    ], r.warnings),
    units(r.businessUnits),
    table('Comparación', ['Período', ...metrics], [34, ...metrics.map(() => 22)], [
      [period(r.range), ...values(r.totals)], [period(r.previousRange), ...values(r.previousTotals)],
      ...(lastYear ? [[period(lastYear.range), ...values(lastYear.totals)]] : []),
    ]),
    table('Evolución', ['Período', 'Venta neta', 'Utilidad bruta'], [20, 23, 23], r.trend.map(m => [m.date, cop(m.netSales), cop(m.profit)])),
  ]);
}

export function buildExecutiveExcel(r: ExecutiveSummary, kpi: PeriodKpi, range: FinancialRange) {
  if (r.scope !== 'full' || r.drafts.items.length !== r.drafts.count) throw new Error('Resumen ejecutivo incompleto.');
  return workbook([
    summary('Resumen ejecutivo', r.generatedAt, [
      ['Compañía', r.company.name], ['Período', period(range)], ['Venta neta', cop(kpi.totals.sales)], ['Costo', cop(kpi.totals.cost)],
      ['Utilidad bruta', cop(kpi.totals.profit)], ['Margen', pct(kpi.marginPercent)], ['Documentos', kpi.totals.documents],
      ...kpi.comparisons.flatMap(c => [[`Ventas · ${c.label}`, cop(c.totals.sales)], [`Utilidad · ${c.label}`, cop(c.totals.profit)]]),
      [], ['Pendientes al corte actual', date(r.asOfDate)], ['Borradores · sin publicar', cop(r.drafts.untaxed)], ['Por facturar sin IVA', cop(r.toInvoice.untaxed)],
    ], r.warnings),
    table('Evolución', ['Mes', 'Corte', 'Venta neta', 'Costo', 'Utilidad bruta', 'Margen', 'Documentos', 'Venta vs. mes anterior', 'Venta vs. año anterior'],
      [16, 16, 23, 23, 23, 14, 16, 22, 22], r.months.map(m => [
        m.month, m.partial ? 'Parcial' : 'Completo', cop(m.sales), cop(m.cost), cop(m.profit), pct(m.marginPercent), m.documents, pct(m.salesVsPreviousMonth), pct(m.salesVsPreviousYear),
      ])),
    table('Borradores actuales', ['Documento', 'Fecha', 'Cliente', 'Asesora', 'Sin IVA'], [25, 17, 48, 35, 22],
      r.drafts.items.map(d => [d.name, date(d.date), d.partnerName, d.advisorName, cop(d.untaxed)])),
    table('Por facturar actual', ['Pedido', 'Fecha', 'Cliente', 'Asesora', 'Días', 'Saldo sin IVA'], [21, 17, 48, 35, 14, 22],
      r.toInvoice.orders.map(o => [o.name, date(o.date), o.partnerName, o.advisorName, o.ageDays, cop(o.amountToInvoice)])),
  ]);
}
