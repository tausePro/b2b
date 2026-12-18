import assert from 'node:assert/strict';
import test from 'node:test';
import { buildOdooPricelistCsv, buildWorkCsv, filterCustomerProducts, summarizeCustomerMonths, summarizeCustomerProducts } from '../src/lib/gerencia/productosCliente';

const products = new Map([
  [408, { id: 408, sku: '1300200002', name: 'TONER GENERICO STONER HPCF280X/CE505X', unitName: 'Units' }],
  [13472, { id: 13472, sku: '1600400497', name: 'CAJA FUERTE SUPER BLINDADA CON CERRADURA DIGITAL 89X50X50 CM', unitName: 'Units' }],
]);
// Líneas reales de facturas de octubre de 2026 en Odoo (INIM23860 e INIM23422), con su precio sin IVA.
const lines = [
  { id: 949874, moveId: 276947, document: 'INIM23860', credit: false, invoiceDate: '2026-10-22', productId: 408, quantity: 3, unitName: 'Units', unitPrice: 35000, netSales: 105000 },
  { id: 938082, moveId: 273872, document: 'INIM23422', credit: false, invoiceDate: '2026-10-02', productId: 13472, quantity: 1, unitName: 'Units', unitPrice: 14800000, netSales: 14800000 },
];
// Líneas reales de la UPS CDP 1000VA (producto 12441) facturadas a HOGAR Y MODA SAS en 2026.
const ups = [
  { id: 825070, moveId: 239873, document: 'INIM18807', credit: false, invoiceDate: '2026-02-17', productId: 12441, quantity: 1, unitName: 'Units', unitPrice: 174300, netSales: 174300 },
  { id: 845948, moveId: 245434, document: 'INIM19617', credit: false, invoiceDate: '2026-04-06', productId: 12441, quantity: 2, unitName: 'Units', unitPrice: 167970, netSales: 335940 },
  { id: 885046, moveId: 256376, document: 'INIM21612', credit: false, invoiceDate: '2026-07-15', productId: 12441, quantity: 1, unitName: 'Units', unitPrice: 174300, netSales: 174300 },
  { id: 911658, moveId: 266114, document: 'INIM22037', credit: false, invoiceDate: '2026-08-03', productId: 12441, quantity: 5, unitName: 'Units', unitPrice: 194400, netSales: 972000 },
];
const upsProduct = new Map([[12441, { id: 12441, sku: '1400301537', name: 'UPS INTERACTIVA CDP 1000VA/500W', unitName: 'Units' }]]);

test('productos por cliente: agrupa por producto con SKU, cantidad, veces comprado y última compra', () => {
  const summary = summarizeCustomerProducts(lines, products);
  assert.deepEqual(summary.map(product => [product.sku, product.quantity, product.purchaseCount, product.lastPurchase, product.mixedUnits]), [
    ['1300200002', 3, 1, '2026-10-22', false], ['1600400497', 1, 1, '2026-10-02', false],
  ]);
  assert.throws(() => summarizeCustomerProducts([{ ...lines[0], productId: 999 }], products));
  assert.throws(() => summarizeCustomerProducts([{ ...lines[0], quantity: Number.NaN }], products));
  assert.throws(() => summarizeCustomerProducts([{ ...lines[0], unitPrice: Number.NaN }], products));
});

test('productos por cliente: la lupa busca por nombre o SKU, sin tildes ni mayúsculas', () => {
  const summary = summarizeCustomerProducts(lines, products);
  assert.deepEqual(filterCustomerProducts(summary, 'toner').map(product => product.sku), ['1300200002']);
  assert.deepEqual(filterCustomerProducts(summary, '1600400497').map(product => product.sku), ['1600400497']);
  assert.deepEqual(filterCustomerProducts(summary, '  caja  DIGITAL ').map(product => product.sku), ['1600400497']);
  assert.deepEqual(filterCustomerProducts(summary, 'caja toner'), []);
  assert.equal(filterCustomerProducts(summary, '   ').length, 2);
});

test('productos por cliente: último precio facturado y promedio ponderado del período', () => {
  const [product] = summarizeCustomerProducts([...ups].reverse(), upsProduct);
  assert.deepEqual([product.lastUnitPrice, product.lastPriceDate, product.averageUnitPrice, product.purchaseCount, product.quantity], [194400, '2026-08-03', 184060, 4, 9]);
  assert.equal(product.netSales, 1656540);
  assert.deepEqual(product.history.map(line => [line.document, line.unitPrice]), [
    ['INIM22037', 194400], ['INIM21612', 174300], ['INIM19617', 167970], ['INIM18807', 174300],
  ]);
});

test('CES: la nota RINV/2026/144 resta al neto sin registrar una compra o un precio de referencia', () => {
  const [product] = summarizeCustomerProducts([
    { id: 959003, moveId: 279466, document: 'RINV/2026/144', credit: true, invoiceDate: '2026-11-11', productId: 1932, quantity: -2, unitName: 'Units', unitPrice: 2650, netSales: -5300 },
  ], new Map([[1932, { id: 1932, sku: '1200600164', name: 'ARCILLA ESCOLAR X LIBRA', unitName: 'Units' }]]));
  assert.deepEqual([product.netSales, product.quantity, product.purchaseCount, product.lastUnitPrice, product.averageUnitPrice], [-5300, -2, 0, null, null]);
  assert.equal(product.history[0].unitPrice, 2650);
});

test('CES: el comparativo usa cabeceras firmadas, incluye meses sin actividad y distingue cortes parciales', () => {
  // Selección real de dos documentos: INIM23787 y RINV/2026/144 (tres líneas).
  const totals = summarizeCustomerMonths({ from: '2026-09-01', to: '2026-11-11' }, [
    { invoiceDate: '2026-10-19', credit: false, netSales: 46500, totalWithTax: 55335 },
    { invoiceDate: '2026-11-11', credit: true, netSales: -63500, totalWithTax: -75565 },
  ]);
  assert.deepEqual([totals.invoiceCount, totals.creditCount, totals.netSales, totals.totalWithTax], [1, 1, -17000, -20230]);
  assert.deepEqual(totals.months.map(row => [row.month, row.partial, row.netSales, row.change]), [
    ['2026-09', false, 0, null], ['2026-10', false, 46500, 46500], ['2026-11', true, -63500, -110000],
  ]);
});

test('productos por cliente: Excel con precios de referencia y archivo de reglas de tarifa para Odoo con precio fijo vacío', () => {
  const report = {
    customer: { id: 78, name: 'SUPER MERCADO BOOM S.A.S.', vat: null, pricelistName: null },
    products: summarizeCustomerProducts([lines[0]], products),
  };
  const work = buildWorkCsv(report).split('\r\n');
  assert.equal(work[0], '\uFEFFSKU;Producto;Unidad;Cantidad facturada (neta);Veces comprado;Última compra;Último precio (sin IVA);Fecha último precio;Precio promedio (sin IVA);Precio nuevo (sin IVA)');
  assert.equal(work[1], '1300200002;TONER GENERICO STONER HPCF280X/CE505X;Units;3;1;2026-10-22;35000;2026-10-22;35000;');
  const odoo = buildOdooPricelistCsv(report).split('\r\n');
  assert.equal(odoo[0], 'pricelist_id,applied_on,product_id,compute_price,fixed_price,min_quantity');
  assert.equal(odoo[1], 'Tarifa SUPER MERCADO BOOM S.A.S.,0_product_variant,[1300200002] TONER GENERICO STONER HPCF280X/CE505X,fixed,,0');
  assert.equal(odoo.length, 2);
});
