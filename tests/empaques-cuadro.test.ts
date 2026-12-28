import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPackagingRows, isRelatedToPackaging, packagingBrand, packagingTotals, packagingWeight, selectPackagingLines } from '../src/lib/gerencia/empaques';
import { businessUnit, type FinancialLine } from '../src/lib/gerencia/finanzas';
import { filterCustomers, type CustomerSales } from '../src/lib/gerencia/productosCliente';

// Líneas reales de las facturas INIM24599 e INIM24531 (noviembre de 2026).
const line = (values: Partial<FinancialLine>): FinancialLine => ({
  id: 0, invoiceId: 24599, invoiceName: 'INIM24599', invoiceDate: '2026-11-27', documentType: 'out_invoice', companyId: 1, companyName: 'INVERSIONES IMPRIMA SAS',
  advisorId: 44, advisorName: 'VANESA PATIÑO GALVIS', portalAdvisorId: null, clientId: 1, clientName: 'COMERCIALIZADORA MORANDANO S.A.S.', productId: 1, productName: '', sku: null,
  isService: false, categoryId: 132, categoryName: 'Soluciones de Empaques', unitId: 1, unitName: 'Units', quantity: 1, netSales: 0, unitCost: null, cost: 0, profit: 0,
  marginPercent: null, commissionRate: 2, commissionKind: 'packaging', categoryKind: 'packaging', commissionPaymentMonth: null, commission: null, channel: 'other', issues: [], ...values,
});
const LINES = [
  line({ id: 1, sku: '2300100190', productName: '[2300100190] IMPRESION CMYK PARA EMPAQUE GENERICO DOS CARAS', quantity: 200, netSales: 320000, cost: 40000, profit: 280000 }),
  line({ id: 2, sku: '2300100156', productName: '[2300100156] (MUZ00218) BOLSA QUADSEAL, BOLSA PAPEL KRAFT 250 GRM', quantity: 100, netSales: 102100, cost: 80630, profit: 21470 }),
  line({ id: 3, sku: '2300100157', productName: '[2300100157] (MUZ00219) BOLSA QUADSEAL, BOLSA PAPEL KRAFT 500 GRM', quantity: 100, netSales: 112800, cost: 77065, profit: 35735 }),
  line({ id: 4, sku: 'Delivery', productName: '[Delivery] ENVIO IMPRIMA EMPAQUES ( CON IVA )', isService: true, categoryKind: 'general', categoryName: 'Suministros de Oficina / Transporte', netSales: 12000, profit: 12000 }),
  line({ id: 5, invoiceId: 24531, invoiceName: 'INIM24531', invoiceDate: '2026-11-24', clientId: 2, clientName: 'SEBASTIAN MONCADA ARBOLEDA', sku: '2300100112', categoryKind: 'general', categoryName: 'Suministros de Oficina',
    productName: '[2300100112] (C27948CV) BOLSA FLEX UP CON VALVULA Y ZIPPER PAPEL KRAFT 250 GRM', quantity: 100, netSales: 96500, cost: 77200, profit: 19300 }),
  line({ id: 6, invoiceId: 24464, invoiceName: 'INIM24464', invoiceDate: '2026-11-20', clientId: 3, clientName: 'AVERY DENNINSON RETAIL INFORMATION SERVICE COLOMBIA SAS', sku: '1200600244',
    productName: '[1200600244] SERVICIO DE EMPAQUE', isService: true, categoryKind: 'general', categoryName: 'Suministros de Oficina', netSales: 36000, cost: 24000, profit: 12000 }),
];
const NOVEMBER = { from: '2026-11-01', to: '2026-11-30' };

test('marca de Empaques: solo la que está escrita en la factura de Odoo', () => {
  assert.equal(packagingBrand('[2300100190] IMPRESION CMYK PARA EMPAQUE GENERICO DOS CARAS \nCAFÉ LAS TAYRAS'), 'CAFÉ LAS TAYRAS');
  assert.equal(packagingBrand('[2300100191] MUESTRAS IMPRESION CMYK PARA EMPAQUE GENERICO\n(MUZ00219) BOLSA QUADSEAL, BOLSA PAPEL KRAFT 500 GRM\n\nCAFE LA DOCTORA'), 'CAFE LA DOCTORA');
  assert.equal(packagingBrand('[2300100215] (D82633) EMPAQUE RECIPLUS CON IMPRESION DIGITAL CON VÁLVULA Y PEEL 500 GRM CAFÉ VILLA NIETA'), 'CAFÉ VILLA NIETA');
  assert.equal(packagingBrand('[2300100113] (D54829) EMPAQUE CON IMPRESION DIGITAL VALVULA - PEEL 500 GRM LUNA LLENA'), 'LUNA LLENA');
  // Es un producto, no una marca.
  assert.equal(packagingBrand('[2300100203] CAFE MARCA PROPIA CON ENVASADA Y SELLADA X 250 GRM'), null);
  assert.equal(packagingBrand('[1200100342] SERVICIO DE ADAPTACION DE EMPAQUE\nCREACIÓN DE ARTE PERSONALIZADO'), null);
});

test('gramaje: el que declara el producto, con sus rangos', () => {
  assert.equal(packagingWeight('(MUZ00218) BOLSA QUADSEAL, BOLSA PAPEL KRAFT 250 GRM'), '250 GRM');
  assert.equal(packagingWeight('(C26299) BOLSA PAPEL FLEX UP METALIZADOCON ZIPPER 125 - 250 GRM'), '125 - 250 GRM');
  assert.equal(packagingWeight('(C28594) BOLSA PAPEL FLEX METALIZADA ALTA BARRERA CON ZIPER 100 A 120 GRM'), '100 A 120 GRM');
  assert.equal(packagingWeight('(LI1006) PLATO REDONDO 16 CM X 20 UND'), null);
});

test('cuadro de Empaques: la marca y el gramaje se comparten dentro de la factura y lo de otra categoría no suma', () => {
  const { packaging, related } = selectPackagingLines(LINES, NOVEMBER);
  assert.deepEqual(packaging.map(l => l.id), [1, 2, 3]);
  // El servicio de empaque de una factura sin productos de Empaques no se propone.
  assert.deepEqual(related.map(l => l.id), [4, 5]);
  assert.equal(isRelatedToPackaging(LINES[5], new Set()), false);
  const rows = buildPackagingRows(packaging, [...packaging, ...related], new Map([[1, { description: `${LINES[0].productName} \nCAFÉ ALICIA`, order: 'S48284' }]]));
  assert.deepEqual(rows.map(r => [r.brand, r.weight]), [['CAFÉ ALICIA', '250 GRM y 500 GRM'], ['CAFÉ ALICIA', '250 GRM'], ['CAFÉ ALICIA', '500 GRM']]);
  assert.equal(buildPackagingRows(related, [...packaging, ...related], new Map())[0].brand, null);
  const totals = packagingTotals(packaging);
  assert.deepEqual([totals.sales, totals.cost, totals.profit, totals.clients, totals.documents], [534900, 197695, 337205, 1, 1]);
  // Un costo sin verificar deja la utilidad pendiente, no en cero.
  assert.deepEqual([packagingTotals([...packaging, line({ cost: null, profit: null })]).cost, packagingTotals([...packaging, line({ cost: null, profit: null })]).profit], [null, null]);
});

test('unidades de negocio: cada línea en una sola, y Empaques manda aunque se pida en el portal', () => {
  assert.equal(businessUnit(line({ channel: 'portal' })), 'empaques');
  assert.equal(businessUnit(line({ categoryKind: 'general', channel: 'portal' })), 'plataforma');
  assert.equal(businessUnit(line({ categoryKind: 'generic_toner', channel: 'mixed' })), 'plataforma');
  assert.equal(businessUnit(line({ categoryKind: 'general' })), 'imprima');
  assert.equal(businessUnit(line({ categoryKind: 'unknown', channel: 'portal' })), 'pendiente');
});

test('clientes de Odoo: búsqueda sin tildes por nombre o NIT y filtro de plataforma', () => {
  const customer = (id: number, name: string, vat: string, inPortal: boolean): CustomerSales => ({
    id, name, vat, inPortal, advisor: null, invoiceCount: 0, creditCount: 0, netSales: 0, totalWithTax: 0, lastInvoiceDate: null, months: [],
  });
  const customers = [customer(956, 'UNIVERSIDAD CES', '890984002', false), customer(17, 'ARIS MINING SEGOVIA', '', true), customer(3, 'LA TRINIDAD DEL CAFÉ S.A.S.', '', false)];
  assert.deepEqual(filterCustomers(customers, 'cafe trinidad').map(c => c.id), [3]);
  assert.deepEqual(filterCustomers(customers, '8909').map(c => c.id), [956]);
  assert.deepEqual(filterCustomers(customers, '', 'odoo').map(c => c.id), [956, 3]);
  assert.deepEqual(filterCustomers(customers, '', 'plataforma').map(c => c.id), [17]);
});
