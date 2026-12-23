import assert from 'node:assert/strict';
import test from 'node:test';
import { parseRemittance } from '../src/lib/gerencia/comprobante';
import { reviewRemittance } from '../src/lib/gerencia/revisionPagos';
import type { InvoiceSettlement } from '../src/lib/gerencia/pagos';
import { icaLocationTargets, initialPayment, preparationMode, preparePayment, sharedIcaRows } from '../src/lib/gerencia/preparacionPagos';

// Renglones del CES sin cuenta, teléfono ni correo.
const ces = [
  'Comprobante de Pago', 'UNIVERSIDAD CES', 'NIT 890.984.002 - 6', 'No. de Comprobante', '2900024639',
  'Inversiones imprima s.a.s', 'Fecha de Pago', 'Transferencia Bancaria 04.12.2026',
  'Tipo Documento No. Ref. Fecha Valor Valor Valor Rete Valor Rete Valor Rete Valor Rete Valor a Pagar',
  'Documento Documento Documento Descuento Renta IVA ICA CREE',
  'Factura 5100012395 INIM23658 14.10.2026 419.356 0 0 10.043 3.524 0 405.789',
  'Factura 5100012596 INIM23656 14.10.2026 187.425 0 0 4.489 1.575 0 181.361',
  'Factura 5100012598 INIM23705 16.10.2026 8.568 0 0 205 72 0 8.291',
  'Factura 5100012613 INIM23787 19.10.2026 55.335 0 0 1.325 465 0 53.545',
  'Factura 5100012616 INIM23700 16.10.2026 69.020 0 0 1.653 580 0 66.787',
  'Factura 5100013674 INIM23657 14.10.2026 90.440 0 14.648 2.166 760 0 72.866',
  'Valor Total 830.144 0 14.648 19.881 6.976 0 788.639',
];

test('CES: distingue comprobante, referencia interna, fecha de pago y conceptos por factura', () => {
  const pdf = parseRemittance([ces]);
  assert.deepEqual([pdf.voucher, pdf.date, pdf.lines.length, pdf.gross, pdf.retained, pdf.paid], ['2900024639', '2026-12-04', 6, 830144, 41505, 788639]);
  assert.deepEqual(pdf.lines.at(-1)?.breakdown, { income: 14648, vat: 2166, ica: 760, cree: 0 });
  assert.equal(pdf.lines[0].reference, 'INIM23658');
  assert.equal(pdf.lines[0].date, '2026-10-14');
});

test('rechaza referencias duplicadas, tablas truncadas, importes incompletos y documentos concatenados', () => {
  const firstInvoice = ces.find(row => row.includes('INIM23658'))!;
  assert.throws(() => parseRemittance([[...ces.slice(0, -1), firstInvoice, ces.at(-1)!]]), /repetida/);
  assert.throws(() => parseRemittance([ces.slice(0, -1)]), /totales/);
  assert.throws(() => parseRemittance([ces.filter(row => !row.includes('INIM23657'))]), /totales/);
  assert.throws(() => parseRemittance([ces.map(row => row.replace(' 10.043 ', ' '))]), /fila/);
  assert.throws(() => parseRemittance([ces, ces]), /página/);
});

test('cruce parcial: una factura sin coincidencia no tiene saldo cero ni se completa desde el PDF', () => {
  const pdf = parseRemittance([ces]);
  const invoice: InvoiceSettlement = {
    reference: 'INIM23658', client: 'UNIVERSIDAD CES', total: 419356, residual: 0,
    applications: [{ journal: 'BANCOLOMBIA CTE (Nuevo)', journalId: 42, amount: 419356, date: '2026-12-05' }],
    basis: { clientId: 956, nit: '890984002', base: 352400, vat: 66956, concept: 'goods', date: '2026-10-14', deliveryCity: 'MEDELLIN', paymentState: 'in_payment' },
  };
  const result = reviewRemittance(pdf, { invoices: [invoice], journals: [], unmatched: pdf.lines.slice(1).map(line => line.reference) });
  assert.equal(preparationMode(result), 'blocked');
  assert.deepEqual([result.matched, result.closed, result.gross, result.history.retained], [1, 1, 419356, 0]);
  assert.equal(result.rows[0].differentAllocation, true);
  assert.equal(result.rows[0].blocked, true);
  assert.equal(result.rows[1].history, null);
  assert.equal(result.rows[1].reference, null);
  assert.equal(result.accumulations.length, 0);
});

test('CES 2900027328: incluye el ICA de cada factura sin dar por confirmado el municipio', () => {
  const pdf = parseRemittance([[
    ...ces.slice(0, 4), '2900027328', 'Inversiones imprima s.a.s', 'Fecha de Pago', 'Transferencia Bancaria 23.12.2026',
    ...ces.slice(8, 10),
    'Factura 5100014204 INIM24303 12.11.2026 171.360 0 3.600 4.104 1.440 0 162.216',
    'Factura 5100014468 INIM24371 17.11.2026 238.140 0 0 1.701 2.268 0 234.171',
    'Factura 5100015097 INIM24458 20.11.2026 555.660 0 13.230 3.969 5.292 0 533.169',
    'Valor Total 965.160 0 16.830 9.774 9.000 0 929.556',
  ]]);
  // Saldos abiertos y bases verificadas en Odoo el 23/12/2026, antes de aplicar el comprobante.
  const invoices: InvoiceSettlement[] = [
    { reference: 'INIM24303', date: '2026-11-12', total: 171360, base: 144000, vat: 27360 },
    { reference: 'INIM24371', date: '2026-11-17', total: 238140, base: 226800, vat: 11340 },
    { reference: 'INIM24458', date: '2026-11-20', total: 555660, base: 529200, vat: 26460 },
  ].map(({ reference, total, ...basis }) => ({
    reference, client: 'UNIVERSIDAD CES', total, residual: total, applications: [],
    basis: { ...basis, clientId: 956, nit: '890984002', deliveryCity: 'MEDELLIN', concept: 'goods', paymentState: 'not_paid' },
  }));
  const review = reviewRemittance(pdf, { invoices, journals: [], unmatched: [] });
  const input = initialPayment(pdf, review);
  input.received = '929556';
  input.bank = 'BANCOLOMBIA CTE (Nuevo)';
  const plan = preparePayment(pdf, review, input)!;
  assert.deepEqual(plan.rows.map(r => [r.ica, r.retained, r.projected]), [[1440, 9144, 0], [2268, 3969, 0], [5292, 22491, 0]]);
  assert.deepEqual([plan.ica, plan.retained, plan.difference, plan.count, plan.crossings], [9000, 35604, 0, 8, 11]);
  assert.ok(plan.rows.every(r => r.input.perThousand === '10' && !r.input.site && !r.input.municipality && r.missingIcaLocation));
  assert.deepEqual(sharedIcaRows(plan).map(r => r.row.line.reference), ['INIM24303', 'INIM24371', 'INIM24458']);
  assert.equal(plan.balanced, false);
  const first = input.items.INIM24303;
  first.perThousand = '';
  const pending = preparePayment(pdf, review, input)!;
  assert.equal(pending.ica, 9000);
  assert.equal(pending.rows[0].icaFromPdf, true);
  assert.deepEqual(sharedIcaRows(pending), []);
  assert.equal(pending.count, 7);
  assert.equal(pending.balanced, false);
  first.perThousand = '10';
  // Usar las etiquetas de entrega solo para comprobar la edición local, no como regla fiscal.
  first.site = invoices[0].client;
  first.municipality = invoices[0].basis!.deliveryCity!;
  const edited = preparePayment(pdf, review, input)!;
  assert.deepEqual(icaLocationTargets(edited, edited.rows[0]), ['INIM24371', 'INIM24458']);
  input.items.INIM24371.site = invoices[1].client;
  const partial = preparePayment(pdf, review, input)!;
  assert.deepEqual(sharedIcaRows(partial), []);
  assert.deepEqual(icaLocationTargets(partial, partial.rows[0]), ['INIM24458']);
  for (const item of Object.values(input.items)) {
    item.site = first.site;
    item.municipality = first.municipality;
  }
  assert.ok(preparePayment(pdf, review, input)?.balanced);
  first.icaBase = '';
  assert.equal(preparePayment(pdf, review, input)?.balanced, false);
});
