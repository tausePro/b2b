import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LEAD_GOAL_MAX, buildLeadGoalProgress, isNewClient, nextMonthStart, parseGoalValue, resolveLeadClientStatus, validateCitaDate, validateGoalMonth,
} from '../src/lib/leads/metas';

const VANESA = { id: '246eeb42-780f-4753-aec9-3ec82bd3e319', nombre: 'VANESA PATIÑO GALVIS' };

test('cliente nuevo con leads y facturas reales: primera factura desde el día de llegada (hora Bogotá); anterior = ya era cliente', () => {
  // Julian Alzate llegó el 3 nov a las 22:56 en Bogotá (4 nov en UTC); su primera factura en Odoo es INIM24132 del 6 nov.
  const julian = resolveLeadClientStatus('2026-11-04T03:56:24.944969+00:00', { name: 'INIM24132', date: '2026-11-06' });
  assert.deepEqual(julian, { primera_factura: 'INIM24132', primera_factura_at: '2026-11-06', cliente_existente: false });
  assert.equal(isNewClient(julian), true);
  // La llegada se compara en fecha de Bogotá: una factura del 3 nov también sería del mismo día de llegada.
  assert.equal(resolveLeadClientStatus('2026-11-04T03:56:24.944969+00:00', { name: 'INIM24132', date: '2026-11-03' }).cliente_existente, false);
  assert.equal(resolveLeadClientStatus('2026-11-04T03:56:24.944969+00:00', { name: 'INIM24132', date: '2026-11-02' }).cliente_existente, true);
  // Universidad CES escribió por WhatsApp el 7 dic y ya facturaba desde 2021 (FEI14169): no es cliente nuevo.
  const ces = resolveLeadClientStatus('2026-12-07T14:23:18.855608+00:00', { name: 'FEI14169', date: '2021-09-20' });
  assert.deepEqual(ces, { primera_factura: 'FEI14169', primera_factura_at: '2021-09-20', cliente_existente: true });
  assert.equal(isNewClient(ces), false);
  // Sin facturas todavía: queda pendiente.
  assert.deepEqual(resolveLeadClientStatus('2026-11-18T20:27:21.446676+00:00', null), { primera_factura: null, primera_factura_at: null, cliente_existente: false });
  assert.equal(isNewClient({ primera_factura_at: null, cliente_existente: false }), false);
  assert.throws(() => resolveLeadClientStatus('2026-11-18T20:27:21.446676+00:00', { name: 'INIM24465', date: '2026-02-30' }), /fecha de factura/);
});

test('avance del mes con los clientes nuevos reales de Vanesa en noviembre; las citas cuentan por su fecha', () => {
  const leads = [
    { asignado_a: VANESA.id, primera_factura_at: '2026-11-06', cliente_existente: false }, // Julian Alzate · INIM24132
    { asignado_a: VANESA.id, primera_factura_at: '2026-11-20', cliente_existente: false }, // Servicios Activos · INIM24465
    { asignado_a: VANESA.id, primera_factura_at: '2026-11-27', cliente_existente: false }, // Monterosa · INIM24604
    { asignado_a: null, primera_factura_at: '2021-09-20', cliente_existente: true }, // Universidad CES: sin asignar y ya era cliente
    // Límites de mes de la casilla de cita (es nueva: aún no hay citas reales registradas).
    { asignado_a: VANESA.id, cita_at: '2026-11-30' },
    { asignado_a: VANESA.id, cita_at: '2026-12-01' },
  ];
  const [november] = buildLeadGoalProgress('2026-11', [VANESA], [{ asesor_id: VANESA.id, citas: 2, clientes_nuevos: 4 }], leads);
  assert.deepEqual(november.clientesNuevos, { done: 3, goal: 4, percent: 75 });
  assert.deepEqual(november.citas, { done: 1, goal: 2, percent: 50 });
  const [december] = buildLeadGoalProgress('2026-12', [VANESA], [], leads);
  assert.deepEqual(december.citas, { done: 1, goal: null, percent: null });
  assert.deepEqual(december.clientesNuevos, { done: 0, goal: null, percent: null });
});

test('validaciones: cita realizada no futura, metas enteras de 1 a 999 y meses válidos', () => {
  assert.equal(validateCitaDate('2026-12-09', '2026-12-09'), '2026-12-09');
  assert.equal(validateCitaDate(null, '2026-12-09'), null);
  assert.throws(() => validateCitaDate('2026-12-10', '2026-12-09'), /futura/);
  assert.throws(() => validateCitaDate('2026-02-30', '2026-12-09'), /no es válida/);
  assert.throws(() => validateCitaDate('2023-12-31', '2026-12-09'), /antigua/);
  assert.throws(() => validateCitaDate(20261209, '2026-12-09'), /no es válida/);
  for (const value of [null, undefined, '']) assert.equal(parseGoalValue(value), null);
  assert.equal(parseGoalValue('12'), 12);
  assert.equal(parseGoalValue(LEAD_GOAL_MAX), 999);
  for (const value of [0, 1000, 2.5, -3, 'abc', '1e2x', NaN]) assert.throws(() => parseGoalValue(value), /entero entre 1 y 999/);
  assert.equal(validateGoalMonth('2026-12', '2026-12-09'), '2026-12');
  assert.equal(validateGoalMonth('2027-12', '2026-12-09'), '2027-12');
  for (const value of ['2028-01', '2025-12', '2026-13', '2026-1', null]) assert.throws(() => validateGoalMonth(value, '2026-12-09'));
  assert.equal(nextMonthStart('2026-12'), '2027-01-01');
  assert.equal(nextMonthStart('2026-01'), '2026-02-01');
});
