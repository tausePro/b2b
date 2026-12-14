import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPlatformMonths, isPlatformOrder, monthsEnding, orderDate, sharePercent, summarizeOrders, topOrderCompanies, type PortalOrderRow,
} from '../src/lib/plataforma/analitica';

// Pedidos reales de la plataforma (Supabase), con sus estados y fechas tal como están guardados.
const ORDERS: PortalOrderRow[] = [
  { id: '1c5a6f5f-35e4-4077-a737-b89c27fced92', empresa_id: '8f103a8b-6274-49dd-ada6-a8611b1e6a17', valor_total_cop: 4489700, estado: 'procesado_odoo', fecha_creacion: '2026-10-26T16:59:34.789523+00:00', fecha_aprobacion: '2026-10-26T19:16:43.803+00:00', odoo_sale_order_id: 46823 },
  { id: '6c454992-0f2d-49ce-98ce-e1ad1437e008', empresa_id: '6241f857-52fc-465c-bbb8-308ce163cc23', valor_total_cop: 5674680, estado: 'procesado_odoo', fecha_creacion: '2026-10-26T19:43:42.029348+00:00', fecha_aprobacion: '2026-10-26T19:43:42.029348+00:00', odoo_sale_order_id: 46825 },
  { id: '7e95d30a-7d3b-42d0-a94a-85d168a11dcf', empresa_id: '132fbb12-0036-4113-8a99-2e17f80aac17', valor_total_cop: 187740, estado: 'procesado_odoo', fecha_creacion: '2026-10-29T13:52:22.401547+00:00', fecha_aprobacion: '2026-10-29T13:52:22.401547+00:00', odoo_sale_order_id: 46915 },
  { id: '41b75620-3172-4606-9791-e2b0d15ff03f', empresa_id: '54ce7835-4960-4f86-a7e9-0f347f68db8d', valor_total_cop: 636329, estado: 'rechazado', fecha_creacion: '2026-09-07T19:57:12.463819+00:00', fecha_aprobacion: null, odoo_sale_order_id: null },
  { id: '204512e5-7491-4695-889f-75a83ea2d60a', empresa_id: '132fbb12-0036-4113-8a99-2e17f80aac17', valor_total_cop: 36, estado: 'en_aprobacion', fecha_creacion: '2026-08-25T22:00:24.411489+00:00', fecha_aprobacion: null, odoo_sale_order_id: null },
  { id: 'e4b15a0e-7bf6-482a-b6de-f957a29c2690', empresa_id: '54ce7835-4960-4f86-a7e9-0f347f68db8d', valor_total_cop: 432670, estado: 'borrador', fecha_creacion: '2026-07-09T20:58:26.088575+00:00', fecha_aprobacion: null, odoo_sale_order_id: null },
];
const NAMES = new Map([
  ['8f103a8b-6274-49dd-ada6-a8611b1e6a17', 'ARIS MINING SEGOVIA'],
  ['6241f857-52fc-465c-bbb8-308ce163cc23', 'ASOCIACION MUTUAL DE MINEROS EL COGOTE'],
  ['132fbb12-0036-4113-8a99-2e17f80aac17', 'VIAJES COLEGIOS Y TURISMO S.A.'],
]);
const OCTOBER = { from: '2026-10-01', to: '2026-10-31' };

test('pedidos reales de la plataforma: solo cuentan los aprobados, por fecha de Bogotá, con valor, empresas y ticket', () => {
  assert.deepEqual(ORDERS.map(isPlatformOrder), [true, true, true, false, false, false]);
  assert.equal(orderDate(ORDERS[4]), '2026-08-25');
  assert.deepEqual(summarizeOrders(ORDERS, OCTOBER), { count: 3, value: 10352120, companies: 3, averageTicket: 3450707 });
  // Rechazado, en aprobación y borrador no cuentan como pedidos de la plataforma.
  assert.deepEqual(summarizeOrders(ORDERS, { from: '2026-07-01', to: '2026-09-30' }), { count: 0, value: 0, companies: 0, averageTicket: null });
  assert.deepEqual(topOrderCompanies(ORDERS, OCTOBER, NAMES).map((company) => [company.name, company.count, company.value]), [
    ['ASOCIACION MUTUAL DE MINEROS EL COGOTE', 1, 5674680],
    ['ARIS MINING SEGOVIA', 1, 4489700],
    ['VIAJES COLEGIOS Y TURISMO S.A.', 1, 187740],
  ]);
});

test('evolución mensual y participación con los totales reales de Odoo de octubre y noviembre', () => {
  assert.deepEqual(monthsEnding('2026-11', 6), ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']);
  assert.deepEqual(monthsEnding('2027-02', 3), ['2026-12', '2027-01', '2027-02']);
  // Noviembre: $25.222.890 facturados desde la plataforma de $824.696.026 vendidos en Odoo.
  assert.equal(sharePercent(25222890, 824696026), 3.1);
  assert.equal(sharePercent(13177366, 607606414), 2.2);
  assert.equal(sharePercent(1451948, 0), null);
  const portal = new Map([['2026-10', 13177366], ['2026-11', 25222890]]);
  const totals = new Map([['2026-10', 607606414], ['2026-11', 824696026]]);
  assert.deepEqual(buildPlatformMonths(['2026-10', '2026-11'], ORDERS, portal, totals, '2026-11-30'), [
    { month: '2026-10', orders: 3, ordersValue: 10352120, portalInvoiced: 13177366, totalSales: 607606414, sharePercent: 2.2 },
    { month: '2026-11', orders: 0, ordersValue: 0, portalInvoiced: 25222890, totalSales: 824696026, sharePercent: 3.1 },
  ]);
  // Con corte al 28 de octubre, el pedido del 29 no entra.
  assert.deepEqual(buildPlatformMonths(['2026-10'], ORDERS, new Map(), new Map(), '2026-10-28').map((month) => [month.orders, month.ordersValue, month.sharePercent]), [[2, 10164380, null]]);
});
