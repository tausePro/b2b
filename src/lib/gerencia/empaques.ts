import { roundCurrency } from '@/lib/comisiones/bonoPlataforma';
import { financialMargin, type FinancialLine, type FinancialRange } from './finanzas';

/** Descripción y pedido que no están en el informe financiero general. */
export interface PackagingSource { description: string; order: string | null }

export interface PackagingRow {
  id: number;
  date: string;
  document: string;
  credit: boolean;
  order: string | null;
  clientId: number | null;
  client: string;
  /** Marca o café escrito en Odoo; `null` si la factura no lo dice. */
  brand: string | null;
  sku: string | null;
  product: string;
  category: string | null;
  advisor: string;
  quantity: number;
  weight: string | null;
  cost: number | null;
  sale: number;
  profit: number | null;
}
export interface PackagingTotals {
  sales: number; cost: number | null; profit: number | null; marginPercent: number | null;
  clients: number; documents: number; lines: number;
}
export interface PackagingReport {
  range: FinancialRange;
  previousRange: FinancialRange;
  generatedAt: string;
  company: string;
  totals: PackagingTotals;
  previous: PackagingTotals;
  rows: PackagingRow[];
  /** Posibles ventas de Empaques que Odoo tiene en otra categoría. No suman en los totales. */
  related: PackagingRow[];
  relatedTotals: PackagingTotals;
}

const PACKAGING_SKU_PREFIX = '2300';
const cleanName = (name: string) => name.replace(/^\[[^\]]*\]\s*/, '').trim();
const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();
const normalize = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();

/**
 * Marca escrita en la línea de Odoo: un renglón «CAFÉ …» en la descripción, o el texto tras el gramaje
 * en los empaques de impresión digital («… 500 GRM CAFÉ VILLA NIETA»). «Café marca propia» es un producto, no una marca.
 */
export function packagingBrand(description: string): string | null {
  const [first = '', ...rest] = description.split(/\r?\n/).map(tidy);
  for (const line of rest) if (/^CAFE\s+\S/.test(normalize(line)) && !/MARCA PROPIA/.test(normalize(line))) return line;
  if (!/IMPRESION DIGITAL/.test(normalize(first))) return null;
  return /\d\s*GRM?S?\.?\s+(\S.*)$/i.exec(first)?.[1] ?? null;
}

/** Gramaje o capacidad que declara el nombre del producto: «250 GRM», «125 - 250 GRM», «100 A 120 GRM». */
export function packagingWeight(product: string): string | null {
  const match = /(\d+(?:[.,]\d+)?)(?:\s*(-|A|Y)\s*(\d+(?:[.,]\d+)?))?\s*(GRM?S?|KG|KL|ML|OZ)\b/i.exec(product);
  if (!match) return null;
  const unit = /^GR/i.test(match[4]) ? 'GRM' : match[4].toUpperCase();
  return match[3] ? `${match[1]} ${match[2].toUpperCase()} ${match[3]} ${unit}` : `${match[1]} ${unit}`;
}

/** Candidatas a Empaques por código, por servicio propio de la unidad o por ser un servicio de la misma factura. */
export function isRelatedToPackaging(line: FinancialLine, packagingInvoices: ReadonlySet<number>): boolean {
  if (line.categoryKind === 'packaging') return false;
  const name = normalize(line.productName);
  return Boolean(line.sku?.startsWith(PACKAGING_SKU_PREFIX)) || /ADAPTACION DE EMPAQUE|IMPRIMA EMPAQUES/.test(name)
    || (packagingInvoices.has(line.invoiceId) && (line.isService || /^(SERVICIO|ENVIO)\b/.test(normalize(cleanName(line.productName)))));
}

/** Líneas del período que forman el cuadro: las de la categoría y las que conviene revisar. */
export function selectPackagingLines(lines: readonly FinancialLine[], range: FinancialRange) {
  const current = lines.filter(line => line.invoiceDate >= range.from && line.invoiceDate <= range.to);
  const packaging = current.filter(line => line.categoryKind === 'packaging');
  const invoices = new Set(packaging.map(line => line.invoiceId));
  return { packaging, related: current.filter(line => isRelatedToPackaging(line, invoices)) };
}

export function packagingTotals(lines: readonly FinancialLine[]): PackagingTotals {
  const complete = lines.every(line => line.cost !== null && line.profit !== null);
  const sum = (get: (line: FinancialLine) => number) => roundCurrency(lines.reduce((total, line) => total + get(line), 0));
  const sales = sum(line => line.netSales);
  const profit = complete ? sum(line => line.profit!) : null;
  return {
    sales, cost: complete ? sum(line => line.cost!) : null, profit, marginPercent: financialMargin(profit, sales),
    clients: new Set(lines.map(line => line.clientId ?? line.clientName)).size,
    documents: new Set(lines.map(line => line.invoiceId)).size, lines: lines.length,
  };
}

export function buildPackagingRows(lines: readonly FinancialLine[], all: readonly FinancialLine[], sources: ReadonlyMap<number, PackagingSource>): PackagingRow[] {
  const describe = (line: FinancialLine) => sources.get(line.id)?.description ?? line.productName;
  const byInvoice = new Map<number, FinancialLine[]>();
  for (const line of all) byInvoice.set(line.invoiceId, [...(byInvoice.get(line.invoiceId) ?? []), line]);
  return [...lines].sort((a, b) => a.invoiceDate.localeCompare(b.invoiceDate) || a.invoiceId - b.invoiceId || a.id - b.id).map(line => {
    const siblings = byInvoice.get(line.invoiceId) ?? [line];
    // La impresión nombra el café y la bolsa trae el gramaje: solo se comparten dentro de la misma factura.
    const brands = new Map(siblings.flatMap(row => { const brand = packagingBrand(describe(row)); return brand ? [[normalize(brand), brand] as const] : []; }));
    const weights = [...new Set(siblings.flatMap(row => packagingWeight(cleanName(row.productName)) ?? []))];
    return {
      id: line.id, date: line.invoiceDate, document: line.invoiceName, credit: line.documentType === 'out_refund', order: sources.get(line.id)?.order ?? null,
      clientId: line.clientId, client: line.clientName, brand: packagingBrand(describe(line)) ?? (brands.size === 1 ? [...brands.values()][0] : null),
      sku: line.sku, product: tidy(cleanName(line.productName)), category: line.categoryName, advisor: line.advisorName, quantity: line.quantity,
      weight: packagingWeight(cleanName(line.productName)) ?? (/IMPRESION/.test(normalize(line.productName)) && weights.length ? weights.join(' y ') : null),
      cost: line.cost, sale: line.netSales, profit: line.profit,
    };
  });
}
