import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { config } from 'dotenv';
import { readRemittancePdf } from '../src/lib/gerencia/comprobantePdf';
import { lookupInvoiceSettlements } from '../src/lib/gerencia/pagos.server';
import { calculateTaxes, groupIncome, initialPayment, preparationMode, preparePayment } from '../src/lib/gerencia/preparacionPagos';
import { reviewRemittance } from '../src/lib/gerencia/revisionPagos';
import { buildHistoryExcel, buildPaymentExcel } from '../src/lib/informes/pagosExcel';

config({ path: '.env.local', quiet: true });

async function load(path: string | undefined) {
  assert.ok(path, 'Define PDF_CES y PDF_ARIS con los comprobantes originales.');
  const pdf = await readRemittancePdf(new Blob([new Uint8Array(await readFile(path))]));
  const report = await lookupInvoiceSettlements(pdf.lines.map(line => line.reference).join(','), true);
  const review = reviewRemittance(pdf, report);
  assert.deepEqual(report.unmatched, []);
  assert.equal(review.closed, pdf.lines.length);
  assert.equal(review.gross, pdf.gross);
  assert.equal(review.history.bank, pdf.paid);
  assert.ok(review.rows.every(row => row.blocked && row.invoice?.total === row.line.gross));
  const input = initialPayment(pdf, review);
  assert.equal(preparationMode(review), 'history');
  assert.equal(preparePayment(pdf, review, input), null);
  assert.throws(() => buildPaymentExcel(pdf, review, input), /cruces previos/);
  return { pdf, ...review };
}

test('PDF CES 2900024639: las retenciones cuadran globalmente, no por factura', async () => {
  const r = await load(process.env.PDF_CES);
  assert.deepEqual([r.matched, r.gross, r.pdf.paid, r.pdf.retained, r.unexplained], [6, 830144, 788639, 41505, 0]);
  assert.deepEqual([r.history.income, r.history.vat, r.history.ica], [14648, 19881, 6976]);
  assert.deepEqual(r.pdf.breakdown, { income: 14648, vat: 19881, ica: 6976, cree: 0 });
  assert.equal(r.rows.filter(row => row.differentAllocation).length, 6);
  assert.equal(r.rows.find(row => row.line.reference === 'INIM23787')?.history?.retained, 41505);
  assert.deepEqual(r.accumulations.map(a => [a.date, a.base, a.income]), [['2026-10-14', 585900, 14648]]);
  const group = r.accumulations[0];
  const { items } = initialPayment(r.pdf, r);
  const grouped = groupIncome(r.rows, items, group.references, 'INIM23657', 'goods');
  assert.ok(r.rows.every(({ line }) => grouped[line.reference].perThousand === '10'));
  const taxes = calculateTaxes(r.rows, grouped);
  assert.deepEqual(taxes.filter(t => t.income).map(t => [t.row.line.reference, t.income]), [['INIM23657', 14648]]);
  assert.equal(taxes.reduce((s, t) => s + t.retained, 0), 41505);
  assert.ok(taxes.every(t => t.difference === 0 && t.issues.some(i => i.includes('municipio'))));
  // La factura del día 19 no puede aportar base a la agrupación del día 14.
  grouped.INIM23787.income = 'goods';
  grouped.INIM23787.destination = 'INIM23657';
  assert.ok(calculateTaxes(r.rows, grouped).find(t => t.row.line.reference === 'INIM23787')?.issues.some(i => i.includes('agrupación')));
});

test('PDF ARIS 50121: conserva el cero declarado y separa los cálculos de los cruces históricos', async () => {
  const r = await load(process.env.PDF_ARIS);
  assert.deepEqual([r.matched, r.gross, r.pdf.paid, r.pdf.retained, r.unexplained], [32, 39579162, 38019316, 0, 1559846]);
  assert.deepEqual([r.history.income, r.history.vat, r.history.ica], [809140, 750706, 0]);
  assert.equal(r.pdf.breakdown, null);
  assert.deepEqual(r.rows.filter(row => row.dateMismatch).map(row => row.line.reference), ['INIM23319']);
  assert.equal(r.rows.filter(row => row.unexplained !== 0).length, 18);
  assert.deepEqual(r.rows[0].reference, { rate: 2.5, income: 49650, vat: 56601, icaRate: null });
  assert.ok(r.rows[0].issues.some(message => message.includes('fecha')));
  assert.deepEqual(r.rows.filter(row => row.gap).map(row => [row.line.reference, row.gap]), [
    ['INIM23483', -1], ['INIM23489', 1], ['INIM23499', 4], ['INIM23503', 1],
  ]);
  const { items } = initialPayment(r.pdf, r);
  const taxes = calculateTaxes(r.rows, items);
  assert.ok(taxes.every(t => !t.input.ica && !t.input.perThousand && t.ica === 0));
  assert.equal(taxes.filter(t => t.difference !== 0).length, 4);
  assert.ok(taxes[0].issues.some(message => message.includes('fecha')));
  items.INIM23319.dateChecked = true;
  assert.equal(calculateTaxes(r.rows, items)[0].issues.length, 0);
  assert.equal(taxes.flatMap(t => t.receipts).length, 36);
  const first = taxes.find(t => t.row.line.reference === 'INIM23483')!;
  items.INIM23483.vatAdjustment = String(first.row.history!.vat - first.vat);
  const adjusted = calculateTaxes(r.rows, items).find(t => t.row.line.reference === 'INIM23483')!;
  assert.equal(adjusted.difference, 0);
  assert.ok(adjusted.issues.some(i => i.includes('Justifica')));
});

test('ARIS 22/12: diferencia el ingreso bancario único de los ocho cruces y de las diez retenciones', async () => {
  const report = await lookupInvoiceSettlements('INIM24226,INIM24229,INIM24232,INIM24233,INIM24234,INIM24235,INIM24236,INIM24241');
  const parts = report.invoices.flatMap(i => i.applications);
  const bank = parts.filter(p => p.entry === 'BNK2/2026/12/0017');
  assert.equal(bank.length, 8);
  assert.equal(bank.reduce((s, p) => s + p.amount, 0), 8689020);
  assert.equal(parts.length, 18);
  assert.equal(new Set(parts.map(p => p.entry)).size, 11);
  assert.equal(parts.reduce((s, p) => s + p.amount, 0), 9074702);
  const workbook = await buildHistoryExcel(report.invoices);
  assert.equal(workbook.type, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
});
