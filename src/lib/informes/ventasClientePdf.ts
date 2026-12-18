import { jsPDF } from 'jspdf';
import { autoTable, type UserOptions } from 'jspdf-autotable';
import { formatDateTimeBogota, formatMonthLong } from '@/lib/gerencia/formato';
import type { CustomerProductsReport } from '@/lib/gerencia/productosCliente';

const money = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 });
const cop = (amount: number | null) => amount === null ? '—' : `$ ${money.format(amount)}`;
const date = (iso: string | null) => iso ? iso.split('-').reverse().join('/') : '—';

export function buildSalesPdf(report: CustomerProductsReport, logo: ArrayBuffer, includeHistory: boolean): Blob {
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4', compress: true, putOnlyUsedFonts: true });
  const { width, height } = pdf.internal.pageSize;
  const margin = 28;
  const right = width - margin;
  const heading = '#253341';
  const secondary = '#495C6B';
  const generated = formatDateTimeBogota(report.generatedAt);
  const period = `${date(report.range.from)} al ${date(report.range.to)}`;
  pdf.setProperties({ title: `Ventas de ${report.customer.name} | ${period}`, author: report.company.name });

  function pageHeader(title: string) {
    pdf.addImage(new Uint8Array(logo), 'PNG', margin, 15, 99, 39.5, 'imprima');
    pdf.setTextColor(heading).setFont('helvetica', 'bold').setFontSize(15).text(title, 145, 30);
    pdf.setFontSize(10).setFont('helvetica', 'normal');
    const client = `${report.customer.name}  |  NIT ${report.customer.vat ?? 'No registrado'}`;
    pdf.setFontSize(Math.min(10, 10 * (right - 150) / pdf.getTextWidth(client))).text(client, 145, 48);
    pdf.setFontSize(10).text(period, right, 30, { align: 'right' });
    pdf.setDrawColor('#9CBB06').setLineWidth(1.5).line(margin, 63, right, 63);
  }
  function table(title: string, labels: string[], textColumns: number[], options: UserOptions) {
    autoTable(pdf, {
      margin: { left: margin, right: margin, top: 78, bottom: 40 }, rowPageBreak: 'avoid',
      head: [labels], styles: { fontSize: 8.5, cellPadding: 5, valign: 'middle', halign: 'right', textColor: heading },
      headStyles: { fillColor: heading, textColor: '#FFFFFF' }, alternateRowStyles: { fillColor: '#F4F6F8' },
      footStyles: { fillColor: '#EAF2CE', textColor: heading }, showFoot: 'lastPage',
      didParseCell: ({ cell, column }) => { if (textColumns.includes(column.index)) cell.styles.halign = 'left'; },
      willDrawPage: () => pageHeader(title),
      ...options,
    });
  }

  const totals = [
    [`Facturas sin IVA (${report.invoiceCount})`, report.invoiced],
    [`Notas crédito sin IVA (${report.creditCount})`, report.credits],
    ['Venta neta sin IVA', report.netSales],
    ['Total con impuestos', report.totalWithTax],
  ] as const;
  totals.forEach(([label, value], i) => {
    const x = margin + i * (width - 2 * margin) / 4;
    pdf.setTextColor(secondary).setFont('helvetica', 'normal').setFontSize(10).text(label, x, 92);
    pdf.setTextColor(heading).setFont('helvetica', 'bold').setFontSize(14).text(cop(value), x, 111);
  });
  pdf.setTextColor(secondary).setFont('helvetica', 'normal').setFontSize(9)
    .text('El cambio compara la venta neta con el mes anterior dentro del período. Los meses parciales solo incluyen los días seleccionados.', margin, 135);
  table('Ventas por cliente  /  Comparativo mensual', ['Mes', 'Facturas', 'Notas cr.', 'Facturas sin IVA', 'Notas sin IVA', 'Venta neta sin IVA', 'Cambio mensual', 'Con impuestos'], [0], {
    startY: 145,
    body: report.months.map(m => [
      formatMonthLong(m.month) + (m.partial ? ' (parcial)' : ''), m.invoiceCount, m.creditCount,
      cop(m.invoiced), cop(m.credits), cop(m.netSales), cop(m.change), cop(m.totalWithTax),
    ]),
    foot: [['Total período', report.invoiceCount, report.creditCount, cop(report.invoiced), cop(report.credits), cop(report.netSales), '', cop(report.totalWithTax)]],
  });

  pdf.addPage();
  table(`Ventas por cliente  /  ${report.products.length} productos`, ['SKU', 'Producto', 'Cantidad neta', 'Compras', 'Última compra', 'Último precio', 'Promedio', 'Venta neta'], [0, 1], {
    columnStyles: { 1: { cellWidth: 220 } },
    body: report.products.map(p => [
      p.sku ?? '—', p.name, p.mixedUnits ? 'Mixtas' : `${p.quantity} ${p.unitName}`, p.purchaseCount, date(p.lastPurchase),
      cop(p.lastUnitPrice), cop(p.averageUnitPrice), cop(p.netSales),
    ]),
  });
  if (includeHistory) {
    pdf.addPage();
    table('Ventas por cliente  /  Historial de precios', ['Fecha', 'Tipo', 'Documento', 'SKU', 'Producto', 'Cantidad', 'Precio unitario', 'Venta neta'], [0, 1, 2, 3, 4], {
      columnStyles: { 4: { cellWidth: 212 } },
      body: report.products.flatMap(p => p.history.map(line => [
        date(line.invoiceDate), line.credit ? 'Nota crédito' : 'Factura', line.document, p.sku ?? '—', p.name,
        `${line.quantity} ${line.unitName}`, cop(line.unitPrice), cop(line.netSales),
      ])),
    });
  }
  const pages = pdf.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    pdf.setPage(page);
    pdf.setFont('helvetica', 'normal').setFontSize(8).setTextColor(secondary);
    pdf.text('COP · Precios y ventas netas sin IVA. Las notas crédito restan. El promedio ponderado solo incluye facturas.', margin, height - 23);
    pdf.text(`${generated} (Bogotá)   |   ${page} / ${pages}`, right, height - 23, { align: 'right' });
  }
  return pdf.output('blob');
}
