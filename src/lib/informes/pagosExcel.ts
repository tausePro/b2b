import writeExcelFile, { type FileContent, type Row, type Sheet } from 'write-excel-file/universal';
import { roundCurrency } from '@/lib/comisiones/bonoPlataforma';
import type { Remittance } from '@/lib/gerencia/comprobante';
import { formatDateTimeBogota } from '@/lib/gerencia/formato';
import type { InvoiceSettlement } from '@/lib/gerencia/pagos';
import { preparePayment, type PaymentInput } from '@/lib/gerencia/preparacionPagos';
import { applied, type PaymentReview } from '@/lib/gerencia/revisionPagos';
export { downloadBlob as downloadReview } from './downloadBlob';

const cop = (value: number | null) => value === null ? null : { value, format: '"$" #,##0.00;[Red]-"$" #,##0.00;0' };
const warning = 'Solo revisión · No importar en Odoo';
const title = (text: string): Row => [{ value: text, fontWeight: 'bold', textColor: '#9A3412', height: 22 }];
const columns = (widths: number[]) => widths.map(width => ({ width }));

function table(sheet: string, labels: string[], widths: number[], rows: Row[]): Sheet<FileContent> {
  return {
    sheet, columns: columns(widths), orientation: 'landscape', stickyRowsCount: 2, stickyColumnsCount: 1,
    autoFilter: { from: { row: 2, column: 1 }, to: { row: rows.length + 2, column: labels.length } },
    data: [
      title(warning),
      labels.map(value => ({ value, fontWeight: 'bold', textColor: '#FFFFFF', backgroundColor: '#253341', height: 22 })),
      ...rows,
    ],
  };
}

function summary(label: string, rows: Row[]): Sheet<FileContent> {
  return {
    sheet: 'Resumen', columns: columns([42, 72]), showGridLines: false,
    data: [title(warning), title(label), ['Generado en Bogotá', formatDateTimeBogota(new Date().toISOString())], ...rows],
  };
}

export function buildHistoryExcel(invoices: InvoiceSettlement[], pdf?: Remittance) {
  const history = applied(invoices);
  const entries = invoices.flatMap(i => i.applications);
  const pdfByRef = new Map(pdf?.lines.map(line => [line.reference, line]));
  const sum = (get: (i: InvoiceSettlement) => number) => roundCurrency(invoices.reduce((n, i) => n + get(i), 0));
  const report = summary('Histórico de Odoo · No aplicar nuevamente', [
    ...(pdf ? [['Cliente', pdf.payer], ['Comprobante PDF', pdf.voucher], ['Fecha de pago PDF', pdf.date],
      ['Retenciones declaradas PDF', cop(pdf.retained)], ['Pago neto PDF', cop(pdf.paid)]] : []),
    ['Facturas', invoices.length], ['Total facturado', cop(sum(i => i.total))],
    ['Renta aplicada', cop(history.income)], ['ReteIVA aplicada', cop(history.vat)], ['ReteICA aplicada', cop(history.ica)],
    ['Retenciones identificadas', cop(history.retained)], ['Bancos identificados', cop(history.bank)],
    ['Otros cruces', cop(history.other)], ['Saldo actual', cop(sum(i => i.residual))],
    ['Asientos de contrapartida identificados', new Set(entries.map(a => a.entry).filter(Boolean)).size],
    ['Cruces con facturas', entries.length],
    ['Alcance', 'Historial completo. No acredita conciliación bancaria.'],
  ]);
  const detail = table('Facturas', ['Factura', 'Cliente', 'Bruto Odoo', 'Renta', 'ReteIVA', 'ReteICA', 'Banco aplicado', 'Otros', 'Saldo',
    ...(pdf ? ['Retenido PDF', 'Pago PDF', 'Pago PDF menos banco'] : [])],
  [19, 36, 19, 18, 18, 18, 21, 18, 18, 19, 19, 26], invoices.map(i => {
    const h = applied([i]);
    const line = pdfByRef.get(i.reference);
    return [i.reference, i.client, cop(i.total), cop(h.income), cop(h.vat), cop(h.ica), cop(h.bank), cop(h.other), cop(i.residual),
      ...(line ? [cop(line.retained), cop(line.paid), cop(roundCurrency(line.paid - h.bank))] : [])];
  }));
  const crossings = table('Cruces Odoo', ['Factura', 'Fecha', 'Asiento', 'Diario', 'Importe aplicado'],
    [19, 16, 28, 36, 23], invoices.flatMap(i => i.applications.map(a => [i.reference, a.date, a.entry ?? null, a.journal, cop(a.amount)])));
  return writeExcelFile([report, detail, crossings], { worker: false }).toBlob();
}

export function buildPaymentExcel(pdf: Remittance, review: PaymentReview, input: PaymentInput) {
  const plan = preparePayment(pdf, review, input);
  if (!plan?.balanced) throw new Error('No se puede generar una propuesta incompleta o con cruces previos.');
  const { rows, count, bankMemo, bank, date, received, retained, crossings } = plan;
  const report = summary('Propuesta sin registrar · Importes en COP', [
    ['Cliente', pdf.payer], ['Comprobante PDF', pdf.voucher], ['Fecha de pago PDF', pdf.date], ['Fecha contable', date],
    ['Facturas', rows.length], ['Valor bruto', cop(pdf.gross)], ['Neto PDF', cop(pdf.paid)],
    ['Renta', cop(plan.income)], ['ReteIVA', cop(plan.vat)], ['ReteICA', cop(plan.ica)],
    ['Recibos de retención', count], ['Retenciones propuestas', cop(retained)], ['Ingreso confirmado', cop(received)],
    ['Banco', bank], ['Cruces previstos', crossings], ['Diferencia', cop(plan.difference)],
    ['Antes del registro', 'Verificar el ingreso y descartar recibos pendientes de aplicar.'],
    ['Orden de revisión', 'Primero las retenciones y después el único recibo de caja.'],
    ['Después del registro manual', 'Consultar cruces y saldos en Odoo. No concilia el banco.'],
  ]);
  const invoices = table('Por factura',
    ['Factura', 'Fecha PDF', 'Fecha Odoo', 'Saldo Odoo', 'Base sin IVA', 'IVA Odoo', 'Base RTF propia', 'RTF en factura',
      'RTF', 'ReteIVA', 'ReteICA', 'Retenido PDF', 'Retención propuesta', 'Pago PDF', 'Saldo proyectado', 'Sede', 'Municipio', 'Justificación'],
    [18, 16, 16, 19, 19, 18, 20, 19, 18, 18, 18, 19, 23, 19, 22, 26, 24, 55],
    rows.map(r => {
      const { line, invoice } = r.row;
      return [line.reference, line.date, invoice!.basis!.date, cop(invoice!.residual), cop(invoice!.basis!.base), cop(invoice!.basis!.vat),
        cop(r.ownBase), r.input.income !== 'none' ? r.input.destination : null, cop(r.income), cop(r.vat), cop(r.ica), cop(line.retained),
        cop(r.retained), cop(line.paid), cop(r.projected), r.input.ica ? r.input.site : null, r.input.ica ? r.input.municipality : null, r.input.reason];
    }));
  const taxes = table('Retenciones', ['Factura de aplicación', 'Concepto', 'Base sujeta', 'Tarifa', 'Cálculo', 'Ajuste', 'Importe', 'Memo sugerido', 'Motivo del ajuste', 'Sede ICA', 'Municipio ICA'],
    [24, 29, 20, 15, 18, 15, 19, 58, 48, 28, 25], rows.flatMap(r => r.receipts.map(t =>
      [r.row.line.reference, t.journal, cop(t.base), t.rate, cop(t.calculated), cop(t.adjustment), cop(t.total), t.memo, t.adjustment ? r.input.reason : null,
        t.journal === 'Rete ICA' ? r.input.site : null, t.journal === 'Rete ICA' ? r.input.municipality : null])));
  const receipt: Sheet<FileContent> = {
    sheet: 'Recibo de caja', columns: columns([28, 86]),
    data: [title(warning), ['Fecha contable', date], ['Banco', bank], ['Ingreso único', cop(received)], ['Memo sugerido', { value: bankMemo, wrap: true }],
      [], title('Distribución del ingreso por factura'), ...rows.filter(r => r.row.line.paid > 0).map(r => [r.row.line.reference, cop(r.row.line.paid)])],
  };
  return writeExcelFile([report, invoices, ...(count ? [taxes] : []), receipt], { worker: false }).toBlob();
}
