import writeExcelFile, { type Row, type FileContent, type Sheet } from 'write-excel-file/universal';
import { formatDateTimeBogota, formatMonthLong } from '@/lib/gerencia/formato';
import type { CustomerProductsReport } from '@/lib/gerencia/productosCliente';

const currency = (value: number | null) => value === null ? null : { value, format: '"$" #,##0.00;[Red]-"$" #,##0.00;0' };
const date = (iso: string | null) => iso ? { value: new Date(`${iso}T00:00:00Z`), format: 'dd/mm/yyyy' } : null;
const header = (labels: string[]): Row => labels.map(value => ({
  value, fontWeight: 'bold', textColor: '#FFFFFF', backgroundColor: '#253341', height: 24, alignVertical: 'center',
}));
const columns = (widths: number[]) => widths.map(width => ({ width }));
const filterRange = (count: number, column: number) => ({ from: { row: 1, column: 1 }, to: { row: count + 1, column } });

export function buildSalesExcel(report: CustomerProductsReport, logo: ArrayBuffer): Promise<Blob> {
  const title = (value: string): Row => [null, { value, columnSpan: 7, fontWeight: 'bold', height: 20 }, null, null, null, null, null, null];
  const sheets: Sheet<FileContent>[] = [
    {
      sheet: 'Resumen mensual', showGridLines: false, orientation: 'landscape',
      columns: columns([27, 13, 13, 23, 22, 23, 23, 24]),
      images: [{ content: logo, contentType: 'image/png', width: 139, height: 55, dpi: 96, anchor: { row: 1, column: 1 }, title: 'Imprima' }],
      data: [
        title(`${report.company.name} | Informe de ventas por cliente`),
        title(`${report.customer.name} | NIT: ${report.customer.vat ?? 'No registrado'}`),
        title(`${report.range.from} a ${report.range.to} | ${report.products.length} productos | Generado: ${formatDateTimeBogota(report.generatedAt)} (Bogotá)`),
        [],
        header(['Mes', 'Facturas', 'Notas cr.', 'Facturas sin IVA', 'Notas sin IVA', 'Venta neta sin IVA', 'Cambio vs. mes ant.', 'Total con impuestos']),
        ...report.months.map(m => [
          formatMonthLong(m.month) + (m.partial ? ' (parcial)' : ''), m.invoiceCount, m.creditCount,
          currency(m.invoiced), currency(m.credits), currency(m.netSales), currency(m.change), currency(m.totalWithTax),
        ]),
        [{ value: 'Total período', fontWeight: 'bold', backgroundColor: '#EAF2CE' }, report.invoiceCount, report.creditCount,
          currency(report.invoiced), currency(report.credits), currency(report.netSales), null, currency(report.totalWithTax)],
        [],
        ['Valores en COP. El cambio compara las ventas netas de los meses incluidos en el período.'],
        ...report.warnings.map(warning => [warning]),
      ],
    },
    {
      sheet: 'Productos', stickyRowsCount: 1, stickyColumnsCount: 2, autoFilter: filterRange(report.products.length, 10), orientation: 'landscape',
      columns: columns([19, 55, 17, 19, 16, 20, 21, 22, 24, 20]),
      data: [
        header(['SKU', 'Producto', 'Unidad', 'Cantidad neta', 'Compras', 'Última compra', 'Último precio', 'Precio promedio', 'Venta neta sin IVA', 'Precio nuevo']),
        ...report.products.map(p => [
          p.sku, p.name, p.mixedUnits ? 'Mixtas' : p.unitName, p.mixedUnits ? null : p.quantity, p.purchaseCount, date(p.lastPurchase),
          currency(p.lastUnitPrice), currency(p.averageUnitPrice), currency(p.netSales), null,
        ]),
      ],
    },
    {
      sheet: 'Historial', stickyRowsCount: 1, autoFilter: filterRange(report.products.reduce((sum, p) => sum + p.history.length, 0), 9), orientation: 'landscape',
      columns: columns([18, 20, 24, 19, 55, 16, 16, 22, 24]),
      data: [
        header(['Fecha', 'Tipo', 'Documento', 'SKU', 'Producto', 'Unidad', 'Cantidad', 'Precio sin IVA', 'Venta neta sin IVA']),
        ...report.products.flatMap(p => p.history.map(line => [
          date(line.invoiceDate), line.credit ? 'Nota crédito' : 'Factura', line.document, p.sku, p.name, line.unitName,
          line.quantity, currency(line.unitPrice), currency(line.netSales),
        ])),
      ],
    },
  ];
  return writeExcelFile(sheets, { worker: false }).toBlob();
}
