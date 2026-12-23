import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { config } from 'dotenv';
import { readRemittancePdf } from '../src/lib/gerencia/comprobantePdf';
import { lookupInvoiceSettlements } from '../src/lib/gerencia/pagos.server';
import { reviewRemittance } from '../src/lib/gerencia/revisionPagos';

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
});

test('PDF ARIS 50121: conserva el cero declarado y separa los cálculos de los cruces históricos', async () => {
  const r = await load(process.env.PDF_ARIS);
  assert.deepEqual([r.matched, r.gross, r.pdf.paid, r.pdf.retained, r.unexplained], [32, 39579162, 38019316, 0, 1559846]);
  assert.deepEqual([r.history.income, r.history.vat, r.history.ica], [809140, 750706, 0]);
  assert.equal(r.pdf.breakdown, null);
  assert.deepEqual(r.rows.filter(row => row.dateMismatch).map(row => row.line.reference), ['INIM23319']);
  assert.equal(r.rows.filter(row => row.unexplained !== 0).length, 18);
  assert.deepEqual(r.rows[0].reference, { rate: 2.5, income: 49650, vat: 56601 });
  assert.ok(r.rows[0].issues.some(message => message.includes('fecha')));
  assert.deepEqual(r.rows.filter(row => row.gap).map(row => [row.line.reference, row.gap]), [
    ['INIM23483', -1], ['INIM23489', 1], ['INIM23499', 4], ['INIM23503', 1],
  ]);
});
