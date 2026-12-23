import assert from 'node:assert/strict';
import test from 'node:test';
import { parseRemittance } from '../src/lib/gerencia/comprobante';
import { reviewRemittance } from '../src/lib/gerencia/revisionPagos';
import type { InvoiceSettlement } from '../src/lib/gerencia/pagos';
import { preparationMode } from '../src/lib/gerencia/preparacionPagos';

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
