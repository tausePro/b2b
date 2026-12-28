import { getBogotaCalendarDate, roundCurrency } from '@/lib/comisiones/bonoPlataforma';
import {
  LOW_MARGIN_COMMISSION_RATE, LOW_MARGIN_COMMISSION_THRESHOLD, NO_COMMISSION_MARGIN_THRESHOLD, PACKAGING_CATEGORY_ID, packagingPaymentSchedule, regularCommissionKind, summarizeRegularCommissions,
  type CommissionCategoryKind, type PackagingCommissionPayment, type RegularCommissionBreakdown, type RegularCommissionKind,
} from '@/lib/comisiones/habitual';

export const GENERIC_TONER_CATEGORY_ID = 26;
export const FINANCIAL_MAX_DAYS = 366;
export const FINANCIAL_PAGE_SIZE = 100;
export const FINANCIAL_DAILY_TREND_MAX_DAYS = 62;
export const ZERO_RECORDED_COST_ISSUE = 'Mercancía con costo cero en Odoo: la venta completa cuenta como utilidad, igual que en Odoo. Revisa si el producto requiere costo.';
export const PENDING_MARGIN_COMMISSION_ISSUE = 'Comisión pendiente: sin costo verificado no se puede confirmar el margen (menor al 10% paga 0%; en productos generales, entre 10% y 15% paga 0,5%).';

export type FinancialChannel = 'portal' | 'mixed' | 'other';
export const BUSINESS_UNIT_LABELS = { imprima: 'Imprima tradicional', plataforma: 'Plataforma B2B', empaques: 'Empaques', pendiente: 'Sin clasificar' } as const;
export type BusinessUnit = keyof typeof BUSINESS_UNIT_LABELS;
export function isBusinessUnit(value: string): value is BusinessUnit {
  return Object.hasOwn(BUSINESS_UNIT_LABELS, value);
}
export interface FinancialRange { from: string; to: string }
export interface FinancialFilters {
  unit?: BusinessUnit;
  advisorId?: number | null;
  clientId?: number;
  productId?: number;
  invoiceId?: number;
  onlyMissingCost?: boolean;
  page: number;
}
export interface FinancialLine {
  id: number;
  invoiceId: number;
  invoiceName: string;
  invoiceDate: string;
  documentType: 'out_invoice' | 'out_refund';
  companyId: number;
  companyName: string;
  advisorId: number | null;
  advisorName: string;
  portalAdvisorId: string | null;
  clientId: number | null;
  clientName: string;
  productId: number | null;
  productName: string;
  sku: string | null;
  isService: boolean;
  categoryId: number | null;
  categoryName: string | null;
  unitId: number | null;
  unitName: string;
  quantity: number;
  netSales: number;
  unitCost: number | null;
  cost: number | null;
  profit: number | null;
  marginPercent: number | null;
  commissionRate: number | null;
  commissionKind: RegularCommissionKind;
  /** Categoría de comisión del producto (general, tóner, Empaques), independiente del margen. */
  categoryKind: CommissionCategoryKind;
  commissionPaymentMonth: string | null;
  commission: number | null;
  channel: FinancialChannel;
  issues: string[];
}
export interface FinancialTotals {
  netSales: number;
  invoicedSales: number;
  creditNotes: number;
  invoiceCount: number;
  creditNoteCount: number;
  clientCount: number;
  lineCount: number;
  cost: number | null;
  profit: number | null;
  knownCost: number;
  verifiedProfit: number;
  verifiedSales: number;
  unverifiedSales: number;
  verifiedMarginPercent: number | null;
  missingCostInvoices: number;
  marginPercent: number | null;
  costCoveragePercent: number | null;
  missingCostLines: number;
  commission: number | null;
  knownCommission: number;
  missingCommissionLines: number;
  averageInvoice: number | null;
}
export interface FinancialGroup extends FinancialTotals {
  key: string;
  id: number | null;
  name: string;
  portalAdvisorId?: string | null;
  sku?: string | null;
  categoryName?: string | null;
  unitName?: string;
  quantity?: number;
  commissionBreakdown?: RegularCommissionBreakdown[];
}
export interface FinancialCostReview {
  zeroCostGoodsLines: number;
  zeroCostGoodsInvoices: number;
  zeroCostGoodsSales: number;
  zeroCostServiceLines: number;
  zeroCostServiceSales: number;
  products: FinancialGroup[];
}
export interface FinancialCompany { id: number; name: string }
export interface FinancialTrend { date: string; netSales: number; profit: number | null; commission: number | null }
export interface FinancialAdvisor { id: number; name: string; portalAdvisorId: string | null }
export interface BusinessUnitSummary extends Pick<FinancialTotals, 'netSales' | 'cost' | 'profit' | 'marginPercent' | 'missingCostLines' | 'clientCount' | 'invoiceCount'> {
  unit: BusinessUnit;
  previousSales: number;
  topClients: { id: number | null; name: string; netSales: number }[];
}
export interface FinancialReport {
  selectedAdvisor?: FinancialAdvisor | null;
  company?: FinancialCompany;
  range: FinancialRange;
  previousRange: FinancialRange;
  comparisonMode: 'calendar_months' | 'month_progress' | 'equal_days';
  filters: FinancialFilters;
  currency: 'COP';
  generatedAt: string;
  totals: FinancialTotals;
  previousTotals: FinancialTotals;
  businessUnits: BusinessUnitSummary[];
  commissionBreakdown: RegularCommissionBreakdown[];
  packagingPayments: PackagingCommissionPayment[];
  advisors: FinancialGroup[];
  clients: FinancialGroup[];
  products: FinancialGroup[];
  costReview: FinancialCostReview;
  trendGranularity: 'day' | 'month';
  trend: FinancialTrend[];
  lines: FinancialLine[];
  /** Todas las líneas del período con comisión reducida por margen: menor al 10 % (0 %) y, en productos generales, entre 10 % y 15 % (0,5 %). */
  lowMarginLines?: FinancialLine[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
  warnings: string[];
}
export interface CompactRows { fields: string[]; rows: unknown[][] }
export type FinancialReportWire = Omit<FinancialReport, 'advisors' | 'clients' | 'products' | 'costReview'> & {
  advisors: CompactRows;
  clients: CompactRows;
  products: CompactRows;
  costReview: Omit<FinancialCostReview, 'products'> & { products: CompactRows };
};

function calendarDate(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Usa fechas válidas con formato AAAA-MM-DD.');
  const timestamp = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) throw new Error('La fecha no existe en el calendario.');
  return timestamp;
}

export function defaultFinancialRange(today = getBogotaCalendarDate()): FinancialRange {
  return { from: `${today.slice(0, 7)}-01`, to: today };
}

export function validateFinancialRange(from: string, to: string, today = getBogotaCalendarDate()): FinancialRange {
  const start = calendarDate(from);
  const end = calendarDate(to);
  if (from < '1900-01-01') throw new Error('La fecha inicial debe ser posterior a 1899.');
  if (start > end) throw new Error('La fecha inicial no puede ser posterior a la final.');
  if (to > today) throw new Error('La fecha final no puede superar hoy en Colombia.');
  if ((end - start) / 86400000 + 1 > FINANCIAL_MAX_DAYS) throw new Error(`Consulta como máximo ${FINANCIAL_MAX_DAYS} días por rango.`);
  return { from, to };
}

export function financialComparison(range: FinancialRange): { range: FinancialRange; mode: FinancialReport['comparisonMode'] } {
  const start = calendarDate(range.from);
  const end = calendarDate(range.to);
  if (end < start) throw new Error('La fecha inicial no puede ser posterior a la final.');
  const first = new Date(start);
  const last = new Date(end);
  const lastDay = new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth() + 1, 0)).getUTCDate();
  const iso = (date: Date) => date.toISOString().slice(0, 10);
  if (first.getUTCDate() === 1 && last.getUTCDate() === lastDay) {
    const months = (last.getUTCFullYear() - first.getUTCFullYear()) * 12 + last.getUTCMonth() - first.getUTCMonth() + 1;
    return {
      range: { from: iso(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() - months, 1))), to: iso(new Date(start - 86400000)) },
      mode: 'calendar_months',
    };
  }
  if (first.getUTCDate() === 1 && range.from.slice(0, 7) === range.to.slice(0, 7)) {
    const previousEnd = new Date(start - 86400000);
    return {
      range: {
        from: iso(new Date(Date.UTC(previousEnd.getUTCFullYear(), previousEnd.getUTCMonth(), 1))),
        to: iso(new Date(Date.UTC(previousEnd.getUTCFullYear(), previousEnd.getUTCMonth(), Math.min(last.getUTCDate(), previousEnd.getUTCDate())))),
      },
      mode: 'month_progress',
    };
  }
  const days = (end - start) / 86400000 + 1;
  return {
    range: { from: iso(new Date(start - days * 86400000)), to: iso(new Date(start - 86400000)) },
    mode: 'equal_days',
  };
}

export function previousFinancialRange(range: FinancialRange): FinancialRange {
  return financialComparison(range).range;
}

export function regularCommissionRate(categoryId: number | null, genericCategoryIds: ReadonlySet<number>, packagingCategoryIds: ReadonlySet<number> = new Set([PACKAGING_CATEGORY_ID])): number | null {
  const kind = regularCommissionKind(categoryId, genericCategoryIds, packagingCategoryIds);
  return kind === 'unknown' ? null : kind === 'general' ? 1 : 2;
}

export function calculateRegularCommission(base: number, rate: number | null): number | null {
  if (!Number.isFinite(base)) throw new Error('La base de comisión no es válida.');
  if (rate === null) return null;
  if (rate !== 0 && rate !== LOW_MARGIN_COMMISSION_RATE && rate !== 1 && rate !== 2) throw new Error('La tasa habitual debe ser 0%, 0,5%, 1% o 2%.');
  return roundCurrency(base * rate / 100);
}

export function lineCommissionRule(categoryKind: CommissionCategoryKind, netSales: number, profit: number | null): { kind: RegularCommissionKind; rate: number | null } {
  if (categoryKind === 'unknown') return { kind: 'unknown', rate: null };
  const categoryRate = categoryKind === 'general' ? 1 : 2;
  if (netSales === 0) return { kind: categoryKind, rate: categoryRate };
  if (profit === null) return { kind: categoryKind, rate: null };
  const margin = roundCurrency(profit / netSales * 100);
  if (margin < NO_COMMISSION_MARGIN_THRESHOLD) return { kind: 'very_low_margin', rate: 0 };
  return categoryKind === 'general' && margin < LOW_MARGIN_COMMISSION_THRESHOLD
    ? { kind: 'low_margin', rate: LOW_MARGIN_COMMISSION_RATE }
    : { kind: categoryKind, rate: categoryRate };
}

export function financialMargin(profit: number | null, sales: number): number | null {
  return profit === null || sales <= 0 ? null : roundCurrency(profit / sales * 100);
}

export function hasZeroRecordedCost(line: Pick<FinancialLine, 'cost' | 'netSales'>): boolean {
  return line.cost === 0 && line.netSales !== 0;
}

export function isZeroCostService(line: Pick<FinancialLine, 'cost' | 'netSales' | 'isService'>): boolean {
  return line.isService && hasZeroRecordedCost(line);
}

export function needsCostReview(line: Pick<FinancialLine, 'cost' | 'profit' | 'netSales' | 'isService'>): boolean {
  return line.cost === null || line.profit === null || (hasZeroRecordedCost(line) && !line.isService);
}

function compactRows(rows: readonly object[]): CompactRows {
  const fields = [...new Set(rows.flatMap(row => Object.keys(row)))];
  return { fields, rows: rows.map(row => fields.map(field => (row as Record<string, unknown>)[field] ?? null)) };
}

function expandRows<T>(compact: CompactRows): T[] {
  if (!compact || !Array.isArray(compact.fields) || !Array.isArray(compact.rows)
    || compact.fields.some(field => typeof field !== 'string')
    || compact.rows.some(row => !Array.isArray(row) || row.length !== compact.fields.length)) {
    throw new Error('El servicio no devolvió un reporte válido. Intenta actualizar.');
  }
  return compact.rows.map(row => Object.fromEntries(compact.fields.map((field, index) => [field, row[index]])) as T);
}

export function encodeFinancialReport(report: FinancialReport): FinancialReportWire {
  return {
    ...report,
    advisors: compactRows(report.advisors), clients: compactRows(report.clients), products: compactRows(report.products),
    costReview: { ...report.costReview, products: compactRows(report.costReview.products) },
  };
}

export function decodeFinancialReport(wire: FinancialReportWire): FinancialReport {
  if (!wire || typeof wire !== 'object' || !wire.costReview || typeof wire.costReview !== 'object') {
    throw new Error('El servicio no devolvió un reporte válido. Intenta actualizar.');
  }
  return {
    ...wire,
    advisors: expandRows<FinancialGroup>(wire.advisors), clients: expandRows<FinancialGroup>(wire.clients),
    products: expandRows<FinancialGroup>(wire.products),
    costReview: { ...wire.costReview, products: expandRows<FinancialGroup>(wire.costReview.products) },
  };
}

export function summarizeFinancialLines(lines: readonly FinancialLine[]): FinancialTotals {
  const invoiceIds = new Set<number>();
  const creditIds = new Set<number>();
  const clients = new Set<number>();
  let netSales = 0;
  let invoicedSales = 0;
  let creditNotes = 0;
  let knownCost = 0;
  let verifiedProfit = 0;
  let verifiedSales = 0;
  const missingCostInvoices = new Set<number>();
  let knownCommission = 0;
  let missingCostLines = 0;
  let missingCommissionLines = 0;
  let coveredSales = 0;
  let absoluteSales = 0;
  for (const line of lines) {
    netSales += line.netSales;
    absoluteSales += Math.abs(line.netSales);
    if (line.documentType === 'out_invoice') {
      invoiceIds.add(line.invoiceId);
      invoicedSales += line.netSales;
    } else {
      creditIds.add(line.invoiceId);
      creditNotes += line.netSales;
    }
    if (line.clientId !== null) clients.add(line.clientId);
    if (line.cost === null || line.profit === null) {
      missingCostLines++;
      missingCostInvoices.add(line.invoiceId);
    }
    else {
      knownCost += line.cost;
      verifiedProfit += line.profit;
      verifiedSales += line.netSales;
      coveredSales += Math.abs(line.netSales);
    }
    if (line.commission === null) missingCommissionLines++;
    else knownCommission += line.commission;
  }
  netSales = roundCurrency(netSales);
  knownCost = roundCurrency(knownCost);
  verifiedProfit = roundCurrency(verifiedProfit);
  verifiedSales = roundCurrency(verifiedSales);
  const profit = missingCostLines ? null : verifiedProfit;
  return {
    netSales, invoicedSales: roundCurrency(invoicedSales), creditNotes: roundCurrency(creditNotes),
    invoiceCount: invoiceIds.size, creditNoteCount: creditIds.size, clientCount: clients.size, lineCount: lines.length,
    cost: missingCostLines ? null : knownCost, profit, knownCost, verifiedProfit,
    verifiedSales, unverifiedSales: roundCurrency(netSales - verifiedSales),
    verifiedMarginPercent: financialMargin(verifiedProfit, verifiedSales), missingCostInvoices: missingCostInvoices.size,
    marginPercent: financialMargin(profit, netSales),
    costCoveragePercent: lines.length ? (absoluteSales ? roundCurrency(coveredSales / absoluteSales * 100) : missingCostLines ? 0 : 100) : null,
    missingCostLines, commission: missingCommissionLines ? null : roundCurrency(knownCommission),
    knownCommission: roundCurrency(knownCommission), missingCommissionLines,
    averageInvoice: invoiceIds.size ? roundCurrency(invoicedSales / invoiceIds.size) : null,
  };
}

/**
 * Cada línea cuenta en un solo bloque: Empaques por categoría, aunque se pida en el portal; lo demás es Plataforma
 * si viene de un pedido del portal, o Imprima tradicional. El tramo de comisión no cambia la categoría.
 */
export function businessUnit(line: FinancialLine): BusinessUnit {
  if (line.categoryKind === 'packaging') return 'empaques';
  if (line.categoryKind === 'unknown') return 'pendiente';
  return line.channel === 'other' ? 'imprima' : 'plataforma';
}

function topUnitClients(lines: readonly FinancialLine[], limit = 5): BusinessUnitSummary['topClients'] {
  const clients = new Map<string, BusinessUnitSummary['topClients'][number]>();
  for (const line of lines) {
    const key = String(line.clientId ?? line.clientName);
    const client = clients.get(key) ?? { id: line.clientId, name: line.clientName, netSales: 0 };
    client.netSales = roundCurrency(client.netSales + line.netSales);
    clients.set(key, client);
  }
  return [...clients.values()].sort((a, b) => b.netSales - a.netSales || a.name.localeCompare(b.name, 'es')).slice(0, limit);
}

function summarizeBusinessUnits(current: FinancialLine[], previous: FinancialLine[]): BusinessUnitSummary[] {
  return (Object.keys(BUSINESS_UNIT_LABELS) as BusinessUnit[]).flatMap(unit => {
    const rows = current.filter(line => businessUnit(line) === unit);
    const comparison = previous.filter(line => businessUnit(line) === unit);
    if (unit === 'pendiente' && !rows.length && !comparison.length) return [];
    const { netSales, cost, profit, marginPercent, missingCostLines, clientCount, invoiceCount } = summarizeFinancialLines(rows);
    const previousSales = roundCurrency(comparison.reduce((sum, row) => sum + row.netSales, 0));
    return [{ unit, netSales, cost, profit, marginPercent, missingCostLines, clientCount, invoiceCount, previousSales, topClients: topUnitClients(rows) }];
  });
}

export function filterFinancialLines(lines: readonly FinancialLine[], filters: FinancialFilters): FinancialLine[] {
  return lines.filter((line) => (filters.unit === undefined || businessUnit(line) === filters.unit)
    && (filters.advisorId === undefined || line.advisorId === filters.advisorId)
    && (filters.clientId === undefined || line.clientId === filters.clientId)
    && (filters.productId === undefined || line.productId === filters.productId)
    && (filters.invoiceId === undefined || line.invoiceId === filters.invoiceId));
}

function groupFinancialLines(lines: readonly FinancialLine[], kind: 'advisor' | 'client' | 'product', withCategory = false): FinancialGroup[] {
  const groups = new Map<string, { first: FinancialLine; lines: FinancialLine[] }>();
  for (const line of lines) {
    const id = kind === 'advisor' ? line.advisorId : kind === 'client' ? line.clientId : line.productId;
    const key = `${id ?? 'none'}${kind === 'product' ? `:${line.unitId ?? 'none'}` : ''}`;
    const group = groups.get(key) ?? { first: line, lines: [] };
    group.lines.push(line);
    groups.set(key, group);
  }
  return [...groups].map(([key, { first, lines: grouped }]) => ({
    key,
    id: kind === 'advisor' ? first.advisorId : kind === 'client' ? first.clientId : first.productId,
    name: kind === 'advisor' ? first.advisorName : kind === 'client' ? first.clientName : first.productId === null ? 'Líneas sin producto identificado' : first.productName,
    ...(kind === 'advisor' ? { portalAdvisorId: first.portalAdvisorId, commissionBreakdown: summarizeRegularCommissions(grouped) } : {}),
    ...(kind === 'product' ? { sku: first.sku, unitName: first.unitName, quantity: Number(grouped.reduce((total, line) => total + line.quantity, 0).toPrecision(15)) } : {}),
    ...(withCategory ? { categoryName: first.categoryName } : {}),
    ...summarizeFinancialLines(grouped),
  })).sort((a, b) => b.netSales - a.netSales || a.name.localeCompare(b.name, 'es'));
}

export function buildFinancialReport(allLines: readonly FinancialLine[], range: FinancialRange, filters: FinancialFilters, generatedAt: string, warnings: string[] = [], detail: 'page' | 'all' = 'page'): FinancialReport {
  if (!Number.isSafeInteger(filters.page) || filters.page < 1) throw new Error('La página solicitada no es válida.');
  const seen = new Set<number>();
  for (const line of allLines) {
    if (seen.has(line.id)) throw new Error('Odoo devolvió una línea de factura duplicada.');
    seen.add(line.id);
  }
  const comparison = financialComparison(range);
  const previousRange = comparison.range;
  const filtered = filterFinancialLines(allLines, filters);
  const current = filtered.filter((line) => line.invoiceDate >= range.from && line.invoiceDate <= range.to);
  const previous = filtered.filter((line) => line.invoiceDate >= previousRange.from && line.invoiceDate <= previousRange.to);
  const trendGranularity = (calendarDate(range.to) - calendarDate(range.from)) / 86400000 + 1 > FINANCIAL_DAILY_TREND_MAX_DAYS ? 'month' : 'day';
  const byDate = new Map<string, FinancialLine[]>();
  for (const line of current) {
    const key = trendGranularity === 'month' ? line.invoiceDate.slice(0, 7) : line.invoiceDate;
    const rows = byDate.get(key) ?? [];
    rows.push(line);
    byDate.set(key, rows);
  }
  const review = current.filter(needsCostReview);
  const zeroCostGoods = review.filter(hasZeroRecordedCost);
  const zeroCostServices = current.filter(isZeroCostService);
  const details = filters.onlyMissingCost ? review : current;
  const pageSize = detail === 'all' ? Math.max(1, details.length) : FINANCIAL_PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(details.length / pageSize));
  const page = Math.min(filters.page, totalPages);
  const ordered = [...details].sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate) || b.invoiceId - a.invoiceId || a.id - b.id);
  return {
    range, previousRange, comparisonMode: comparison.mode, filters: { ...filters, page }, currency: 'COP', generatedAt,
    totals: summarizeFinancialLines(current), previousTotals: summarizeFinancialLines(previous),
    businessUnits: summarizeBusinessUnits(current, previous).filter(row => !filters.unit || row.unit === filters.unit),
    commissionBreakdown: summarizeRegularCommissions(current), packagingPayments: packagingPaymentSchedule(current, range),
    advisors: groupFinancialLines(current, 'advisor'), clients: groupFinancialLines(current, 'client'), products: groupFinancialLines(current, 'product'),
    costReview: {
      zeroCostGoodsLines: zeroCostGoods.length,
      zeroCostGoodsInvoices: new Set(zeroCostGoods.map(line => line.invoiceId)).size,
      zeroCostGoodsSales: roundCurrency(zeroCostGoods.reduce((total, line) => total + line.netSales, 0)),
      zeroCostServiceLines: zeroCostServices.length,
      zeroCostServiceSales: roundCurrency(zeroCostServices.reduce((total, line) => total + line.netSales, 0)),
      products: groupFinancialLines(review, 'product', true),
    },
    trendGranularity,
    trend: [...byDate].sort(([a], [b]) => a.localeCompare(b)).map(([date, rows]) => {
      const totals = summarizeFinancialLines(rows);
      return { date, netSales: totals.netSales, profit: totals.profit, commission: totals.commission };
    }),
    lines: ordered.slice((page - 1) * pageSize, page * pageSize),
    lowMarginLines: current.filter((line) => line.commissionKind === 'low_margin' || line.commissionKind === 'very_low_margin')
      .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate) || b.invoiceId - a.invoiceId || a.id - b.id),
    pagination: { page, pageSize, total: details.length, totalPages },
    warnings: [...new Set(warnings)],
  };
}
