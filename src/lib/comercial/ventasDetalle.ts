import { roundCurrency } from '@/lib/comisiones/bonoPlataforma';
import type { FinancialLine } from '@/lib/gerencia/finanzas';

/** Detalle de ventas de una asesora: a qué clientes les vendió, qué productos y en qué facturas. Solo datos de venta, sin costo ni margen. */
export interface SalesDetailProduct { key: string; sku: string | null; name: string; quantity: number; unit: string; netSales: number }
export interface SalesDetailInvoice { id: number; name: string; date: string; creditNote: boolean; netSales: number }
export interface SalesDetailClient {
  partnerId: number | null; name: string; netSales: number; sharePercent: number | null;
  invoiceCount: number; creditNoteCount: number; invoices: SalesDetailInvoice[]; products: SalesDetailProduct[];
}
export interface SalesDetail { total: number; invoiceCount: number; creditNoteCount: number; clients: SalesDetailClient[] }
export interface AdvisorSalesDetail extends SalesDetail { advisorId: string; advisorName: string; range: { from: string; to: string }; generatedAt: string }

const productName = (name: string) => name.replace(/^\[[^\]]*\]\s*/, '');

/** Agrupa líneas facturadas por cliente (con sus facturas y productos), ordenando por venta neta; las notas crédito restan. */
export function buildSalesDetail(lines: readonly FinancialLine[]): SalesDetail {
  const clients = new Map<string, { partnerId: number | null; name: string; netSales: number; invoices: Map<number, SalesDetailInvoice>; products: Map<string, SalesDetailProduct> }>();
  for (const line of lines) {
    const clientKey = String(line.clientId ?? 'sin-cliente');
    const client = clients.get(clientKey) ?? { partnerId: line.clientId, name: line.clientName, netSales: 0, invoices: new Map(), products: new Map() };
    client.netSales += line.netSales;
    const invoice = client.invoices.get(line.invoiceId) ?? { id: line.invoiceId, name: line.invoiceName, date: line.invoiceDate, creditNote: line.documentType === 'out_refund', netSales: 0 };
    invoice.netSales += line.netSales;
    client.invoices.set(line.invoiceId, invoice);
    const productKey = `${line.productId ?? 'sin-producto'}:${line.unitId ?? 'sin-unidad'}`;
    const product = client.products.get(productKey) ?? { key: productKey, sku: line.sku, name: productName(line.productName), quantity: 0, unit: line.unitName, netSales: 0 };
    product.quantity += line.quantity;
    product.netSales += line.netSales;
    client.products.set(productKey, product);
    clients.set(clientKey, client);
  }
  const total = roundCurrency(lines.reduce((sum, line) => sum + line.netSales, 0));
  const documents = new Map(lines.map((line) => [line.invoiceId, line.documentType]));
  return {
    total,
    invoiceCount: [...documents.values()].filter((type) => type === 'out_invoice').length,
    creditNoteCount: [...documents.values()].filter((type) => type === 'out_refund').length,
    clients: [...clients.values()].map((client) => {
      const netSales = roundCurrency(client.netSales);
      const invoices = [...client.invoices.values()].map((invoice) => ({ ...invoice, netSales: roundCurrency(invoice.netSales) }))
        .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
      return {
        partnerId: client.partnerId, name: client.name, netSales,
        sharePercent: total > 0 ? Math.round(netSales / total * 1000) / 10 : null,
        invoiceCount: invoices.filter((invoice) => !invoice.creditNote).length, creditNoteCount: invoices.filter((invoice) => invoice.creditNote).length,
        invoices,
        products: [...client.products.values()]
          .map((product) => ({ ...product, quantity: Number(product.quantity.toPrecision(15)), netSales: roundCurrency(product.netSales) }))
          .sort((a, b) => b.netSales - a.netSales || a.name.localeCompare(b.name, 'es')),
      };
    }).sort((a, b) => b.netSales - a.netSales || a.name.localeCompare(b.name, 'es')),
  };
}
