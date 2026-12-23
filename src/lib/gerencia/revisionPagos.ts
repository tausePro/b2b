import { roundCurrency } from '@/lib/comisiones/bonoPlataforma';
import type { Remittance, RemittanceLine } from './comprobante';
import type { InvoiceBasis, InvoiceSettlement, SettlementReport } from './pagos';

// Diarios verificados en Imprima. Los de retenciones también son de tipo "bank" en Odoo.
const journals = new Map<number, 'income' | 'vat' | 'ica' | 'bank'>([
  [15, 'income'], [18, 'income'], [19, 'vat'], [17, 'ica'], [14, 'bank'], [42, 'bank'],
]);

export function applied(invoices: InvoiceSettlement[]) {
  const totals = { bank: 0, income: 0, vat: 0, ica: 0, other: 0 };
  for (const invoice of invoices) {
    for (const part of invoice.applications) {
      const key = journals.get(part.journalId) ?? 'other';
      totals[key] = roundCurrency(totals[key] + part.amount);
    }
  }
  return { ...totals, retained: roundCurrency(totals.income + totals.vat + totals.ica) };
}

// Referencias aritméticas al peso, sin presuponer bases mínimas ni la obligación de retener.
function estimate(base: number, rate: number) {
  return Math.round(Math.round(base * 100) * rate / 10000);
}

// Solo sugerir una tarifa si la proporción exacta cabe en el campo (tres decimales por mil).
// Un importe redondeado puede corresponder a varias tarifas municipales.
function observedIcaRate(base: number, declared: number | undefined) {
  if (!declared || declared <= 0 || declared > base || !Number.isInteger(declared)) return null;
  const cents = BigInt(Math.round(base * 100));
  const scaled = BigInt(declared) * BigInt(100_000_000);
  return cents > 0 && scaled % cents === BigInt(0) ? Number(scaled / cents) / 1000 : null;
}

function rates(basis: InvoiceBasis, line: RemittanceLine) {
  const rate = basis.concept === 'goods' ? 2.5 : basis.concept === 'services' ? 4 : null;
  return {
    rate, income: rate === null ? null : estimate(basis.base, rate),
    vat: basis.vat === null ? null : estimate(basis.vat, 15),
    icaRate: observedIcaRate(basis.base, line.breakdown?.ica),
  };
}

function reviewLine(pdf: Remittance, line: RemittanceLine, invoice?: InvoiceSettlement) {
  const basis = invoice?.basis;
  const issues: string[] = [];
  const difference = roundCurrency(line.gross - line.discount - line.paid);
  const unexplained = roundCurrency(difference - line.retained);
  const history = invoice ? applied([invoice]) : null;
  const nit = basis?.nit?.replace(/\s*-\s*\d$/, '').replace(/\D/g, '');
  const clientMatches = invoice?.client.trim().toUpperCase() === pdf.payer && (!pdf.nit || pdf.nit === nit);
  const dateMismatch = !!basis && basis.date !== line.date;
  if (!invoice) issues.push('Sin factura publicada en Odoo.');
  else {
    if (!clientMatches) issues.push('El cliente o el NIT no coincide con el comprobante.');
    if (invoice.total !== line.gross) issues.push('El bruto del PDF no coincide con el total facturado.');
    if (!basis) issues.push('No se pudo comprobar la base de Odoo.');
    else if (dateMismatch) issues.push('La fecha del documento no coincide con la fecha de factura de Odoo.');
    if (invoice.residual > 0 && invoice.residual < line.gross) issues.push('Hay cruces previos. El saldo no cubre el importe completo.');
  }
  if (unexplained !== 0) issues.push(line.breakdown ? 'El desglose del PDF no cuadra con el pago.' : 'El PDF no explica la diferencia entre bruto y pago.');
  if (line.breakdown?.ica) issues.push('ReteICA: confirmar sede, municipio y tarifa por mil.');
  if (line.breakdown?.cree) issues.push('Revisar el concepto CREE informado en el PDF.');
  const canCompare = basis && clientMatches && invoice?.total === line.gross && basis.base > 0
    && (difference > 0 || line.breakdown !== null) && unexplained >= 0;
  const reference = canCompare ? rates(basis, line) : null;
  if (reference?.income === null) issues.push('Concepto mixto o sin clasificar: confirmar la base de renta.');
  if (reference?.vat === null) issues.push('No se pudo aislar el IVA de los demás impuestos.');
  const gap = !line.breakdown && reference && reference.income !== null && reference.vat !== null
    ? roundCurrency(difference - reference.income - reference.vat) : null;
  if (gap) issues.push('El cálculo de renta y ReteIVA no explica el importe exacto. No se ajustó el redondeo.');
  if (!line.breakdown && line.retained > 0 && !invoice?.applications.length) issues.push('El comprobante no discrimina el concepto retenido.');
  if (line.breakdown && reference) {
    if (line.breakdown.income && line.breakdown.income !== reference.income) issues.push('La renta informada no coincide con el cálculo individual.');
    if (line.breakdown.vat && line.breakdown.vat !== reference.vat) issues.push('La ReteIVA informada no coincide con el cálculo individual.');
  }
  const differentAllocation = !!(invoice?.applications.length && history && (line.paid !== history.bank
    || (line.breakdown && (line.breakdown.income !== history.income || line.breakdown.vat !== history.vat || line.breakdown.ica !== history.ica))
    || (line.retained > 0 && line.retained !== history.retained)));
  if (differentAllocation) issues.push('El historial de Odoo distribuye importes distintos al PDF.');
  if (history?.other) issues.push('Otros cruces en Odoo: revisar el diario y el concepto.');
  const blocked = !invoice || !clientMatches || !basis || invoice.total !== line.gross || invoice.residual < line.gross || invoice.residual <= 0 || unexplained < 0;
  return { line, invoice, history, issues, reference, gap, difference, unexplained, differentAllocation, blocked, clientMatches, dateMismatch };
}

export function reviewRemittance(pdf: Remittance, report: SettlementReport) {
  const byName = new Map(report.invoices.map(invoice => [invoice.reference, invoice]));
  const rows = pdf.lines.map(line => reviewLine(pdf, line, byName.get(line.reference)));
  const matched = rows.flatMap(row => row.invoice && row.clientMatches ? [row.invoice] : []);
  const sum = (get: (invoice: InvoiceSettlement) => number) => roundCurrency(matched.reduce((n, invoice) => n + get(invoice), 0));
  const groups = new Map<string, typeof rows>();
  const accumulations = [];
  // Solo mostrar coincidencias de día completo, sin repartir la retención entre las facturas.
  for (const row of rows) {
    if (matched.length !== rows.length) break;
    const basis = row.invoice?.basis;
    if (!basis || !row.line.breakdown) continue;
    const key = `${basis.clientId}:${basis.date}`;
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    const rate = group[0].reference?.rate;
    if (!rate || group.length < 2 || !group.every(r => r.reference?.rate === rate && r.line.date === r.invoice?.basis?.date)) continue;
    const income = roundCurrency(group.reduce((n, row) => n + row.line.breakdown!.income, 0));
    const base = roundCurrency(group.reduce((n, row) => n + row.invoice!.basis!.base, 0));
    if (income > 0 && income === estimate(base, rate) && group.some(r => r.line.breakdown!.income !== r.reference?.income)) {
      accumulations.push({ date: group[0].line.date, rate, base, income, references: group.map(r => r.line.reference) });
    }
  }
  return {
    rows, accumulations, matched: matched.length, history: applied(matched),
    gross: sum(i => i.total), residual: sum(i => i.residual), closed: matched.filter(i => i.residual === 0).length,
    unexplained: roundCurrency(pdf.gross - pdf.discount - pdf.paid - pdf.retained),
  };
}

export type PaymentReview = ReturnType<typeof reviewRemittance>;
