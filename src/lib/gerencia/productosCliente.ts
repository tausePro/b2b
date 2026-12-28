import { roundCurrency } from '@/lib/comisiones/bonoPlataforma';
import { escapeCsvCell } from '@/lib/informes/pedidos';
import { lastDayOfMonth, shiftMonth, type PeriodRange } from './resumen';

export interface CustomerSearchResult { id: number; name: string; vat: string | null; pricelistName: string | null; lastInvoiceDate: string | null }
/** Cliente facturado en el período, esté o no en la plataforma. `months` sigue el orden de `CustomerSalesList.months`. */
export interface CustomerSales {
  id: number; name: string; vat: string | null; advisor: string | null; inPortal: boolean;
  invoiceCount: number; creditCount: number; netSales: number; totalWithTax: number; lastInvoiceDate: string | null; months: number[];
}
export interface CustomerSalesList {
  company: string; range: { from: string; to: string }; generatedAt: string; months: string[]; netSales: number; customers: CustomerSales[];
}
export interface CustomerProduct {
  productId: number;
  sku: string | null;
  name: string;
  unitName: string;
  mixedUnits: boolean;
  quantity: number;
  purchaseCount: number;
  lastPurchase: string | null;
  /** Último precio unitario facturado (sin IVA, con descuento) y su fecha. */
  lastUnitPrice: number | null;
  lastPriceDate: string | null;
  /** Promedio ponderado del período: valor facturado / cantidad facturada (sin notas crédito). */
  averageUnitPrice: number | null;
  netSales: number;
  history: CustomerPrice[];
}
export interface CustomerSalesTotals {
  invoiceCount: number;
  creditCount: number;
  invoiced: number;
  credits: number;
  netSales: number;
  totalWithTax: number;
}
export interface CustomerSalesMonth extends CustomerSalesTotals {
  month: string;
  partial: boolean;
  change: number | null;
}
export interface CustomerProductsReport extends CustomerSalesTotals {
  company: { id: number; name: string };
  customer: { id: number; name: string; vat: string | null; pricelistName: string | null };
  range: { from: string; to: string };
  generatedAt: string;
  months: CustomerSalesMonth[];
  products: CustomerProduct[];
  warnings: string[];
}
export interface CustomerPrice {
  id: number;
  document: string;
  credit: boolean;
  invoiceDate: string;
  /** Cantidad y venta ya llevan el signo contable de la línea. */
  quantity: number;
  netSales: number;
  unitName: string;
  unitPrice: number | null;
}
export interface CustomerInvoiceLine extends CustomerPrice {
  moveId: number;
  productId: number;
}
export interface CustomerDocument {
  invoiceDate: string;
  credit: boolean;
  netSales: number;
  totalWithTax: number;
}
export interface CustomerProductInfo { id: number; sku: string | null; name: string; unitName: string }

const roundQuantity = (value: number) => Math.round(value * 1000) / 1000 || 0;

const emptyTotals = (): CustomerSalesTotals => ({ invoiceCount: 0, creditCount: 0, invoiced: 0, credits: 0, netSales: 0, totalWithTax: 0 });

/** Cuenta cada cabecera una vez, incluso si contiene varios productos. Incluye meses sin movimientos. */
export function summarizeCustomerMonths(range: PeriodRange, documents: readonly CustomerDocument[]) {
  const byMonth = new Map<string, CustomerSalesMonth>();
  for (let month = range.from.slice(0, 7); month <= range.to.slice(0, 7); month = shiftMonth(month, 1)) {
    const partial = `${month}-01` < range.from || lastDayOfMonth(month) > range.to;
    byMonth.set(month, { ...emptyTotals(), month, partial, change: null });
  }
  const totals = emptyTotals();
  for (const doc of documents) {
    const month = byMonth.get(doc.invoiceDate.slice(0, 7));
    if (!month || doc.invoiceDate < range.from || doc.invoiceDate > range.to) throw new Error('Documento fuera del período.');
    for (const row of [month, totals]) {
      if (doc.credit) {
        row.creditCount++;
        row.credits = roundCurrency(row.credits + doc.netSales);
      } else {
        row.invoiceCount++;
        row.invoiced = roundCurrency(row.invoiced + doc.netSales);
      }
      row.netSales = roundCurrency(row.invoiced + row.credits);
      row.totalWithTax = roundCurrency(row.totalWithTax + doc.totalWithTax);
    }
  }
  const months = [...byMonth.values()];
  for (let i = 1; i < months.length; i++) months[i].change = roundCurrency(months[i].netSales - months[i - 1].netSales);
  return { ...totals, months };
}

type ProductGroup = {
  quantity: number; invoices: Set<number>; units: Set<string>;
  invoicedQuantity: number; invoicedValue: number; netSales: number; history: CustomerPrice[];
};

/** Agrupa las líneas facturadas por producto: cantidad neta (facturas menos notas crédito), veces comprado, última compra y precios. */
export function summarizeCustomerProducts(lines: readonly CustomerInvoiceLine[], products: ReadonlyMap<number, CustomerProductInfo>): CustomerProduct[] {
  const groups = new Map<number, ProductGroup>();
  for (const { productId, moveId, ...line } of lines) {
    if (!Number.isFinite(line.quantity)) throw new Error('Cantidad facturada no válida.');
    if ((line.unitPrice !== null && !Number.isFinite(line.unitPrice)) || !Number.isFinite(line.netSales)) throw new Error('Precio facturado no válido.');
    const group: ProductGroup = groups.get(productId) ?? {
      quantity: 0, invoices: new Set(), units: new Set(), invoicedQuantity: 0, invoicedValue: 0, netSales: 0, history: [],
    };
    group.quantity += line.quantity;
    group.netSales += line.netSales;
    group.history.push(line);
    group.units.add(line.unitName);
    if (!line.credit) {
      group.invoices.add(moveId);
      group.invoicedQuantity += line.quantity;
      group.invoicedValue += line.netSales;
    }
    groups.set(productId, group);
  }
  return [...groups].map(([productId, group]) => {
    const product = products.get(productId);
    if (!product) throw new Error('No se pudo leer un producto facturado.');
    group.history.sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate) || b.id - a.id);
    const last = group.history.find(line => !line.credit);
    return {
      productId, sku: product.sku, name: product.name, unitName: group.units.size === 1 ? [...group.units][0] : product.unitName,
      mixedUnits: group.units.size > 1, quantity: roundQuantity(group.quantity), purchaseCount: group.invoices.size, lastPurchase: last?.invoiceDate ?? null,
      lastUnitPrice: last?.unitPrice ?? null, lastPriceDate: last?.invoiceDate ?? null,
      averageUnitPrice: group.units.size === 1 && group.invoicedQuantity > 0 ? roundCurrency(group.invoicedValue / group.invoicedQuantity) : null,
      netSales: roundCurrency(group.netSales), history: group.history,
    };
  }).sort((a, b) => b.purchaseCount - a.purchaseCount || (b.lastPurchase ?? '').localeCompare(a.lastPurchase ?? '') || a.name.localeCompare(b.name, 'es'));
}

const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

export function filterCustomers(customers: readonly CustomerSales[], query: string, portal: 'todos' | 'plataforma' | 'odoo' = 'todos'): CustomerSales[] {
  const words = normalize(query).split(' ').filter(Boolean);
  return customers.filter(customer => (portal === 'todos' || customer.inPortal === (portal === 'plataforma'))
    && words.every(word => normalize(`${customer.name} ${customer.vat ?? ''}`).includes(word)));
}

/** Busca dentro de los productos del cliente por nombre o SKU; todas las palabras deben aparecer, sin importar tildes ni mayúsculas. */
export function filterCustomerProducts(products: readonly CustomerProduct[], query: string): CustomerProduct[] {
  const words = normalize(query).split(' ').filter(Boolean);
  if (words.length === 0) return [...products];
  return products.filter(product => {
    const haystack = normalize(`${product.sku ?? ''} ${product.name}`);
    return words.every(word => haystack.includes(word));
  });
}

/** Excel para trabajar (separador ;, compatible con Excel en español), con último precio y promedio de referencia. "Precio nuevo" queda vacía para llenarla. */
export function buildWorkCsv(report: Pick<CustomerProductsReport, 'products'>): string {
  const headers = ['SKU', 'Producto', 'Unidad', 'Cantidad facturada (neta)', 'Veces comprado', 'Última compra', 'Último precio (sin IVA)', 'Fecha último precio', 'Precio promedio (sin IVA)', 'Precio nuevo (sin IVA)'];
  const rows = report.products.map(product => [
    product.sku ?? '', product.name, product.mixedUnits ? 'Mixtas' : product.unitName, product.mixedUnits ? '' : product.quantity, product.purchaseCount, product.lastPurchase ?? '',
    product.lastUnitPrice ?? '', product.lastPriceDate ?? '', product.averageUnitPrice ?? '', '',
  ]);
  return `\uFEFF${[headers, ...rows].map(row => row.map(escapeCsvCell).join(';')).join('\r\n')}`;
}

export function pricelistName(report: Pick<CustomerProductsReport, 'customer'>): string {
  return `Tarifa ${report.customer.name}`.slice(0, 120);
}

/** Archivo para importar reglas de tarifa en Odoo (product.pricelist.item). El precio fijo queda vacío para llenarlo antes de importar. */
export function buildOdooPricelistCsv(report: Pick<CustomerProductsReport, 'products' | 'customer'>): string {
  const headers = ['pricelist_id', 'applied_on', 'product_id', 'compute_price', 'fixed_price', 'min_quantity'];
  const name = pricelistName(report);
  const rows = report.products.map(product => [name, '0_product_variant', product.sku ? `[${product.sku}] ${product.name.replace(/^\[[^\]]*\]\s*/, '')}` : product.name, 'fixed', '', 0]);
  return [headers, ...rows].map(row => row.map(escapeCsvCell).join(',')).join('\r\n');
}
