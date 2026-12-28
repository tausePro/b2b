import assert from 'node:assert/strict';
import test from 'node:test';
import { canAccessDashboardPath } from '../src/lib/auth/routeAccess';
import { userHasAnyRole } from '../src/lib/auth/roles';
import { OPEN_BALANCE_ROLES } from '../src/lib/gerencia/cartera';
import { invoiceReferences, PAYMENT_LOOKUP_ROLES } from '../src/lib/gerencia/pagos';
import { buildMenuGroups, buildMobileDestinations, isMenuItemActive, MENU_BY_ROLE } from '../src/lib/navigation/menu';
import type { UserRole } from '../src/types';

test('Contabilidad solo consulta pagos de clientes y Cartera conserva su tablero sin acceso a pagos', () => {
  assert.deepEqual(buildMenuGroups(['contabilidad']).flatMap(group => group.items.map(item => item.href)), ['/dashboard/pagos-clientes']);
  assert.equal(userHasAnyRole({ rol: 'contabilidad' }, PAYMENT_LOOKUP_ROLES), true);
  assert.equal(userHasAnyRole({ rol: 'contabilidad' }, OPEN_BALANCE_ROLES), false);
  assert.equal(userHasAnyRole({ rol: 'cartera' }, OPEN_BALANCE_ROLES), true);
  assert.equal(canAccessDashboardPath('contabilidad', '/dashboard/pagos-clientes'), true);
  assert.equal(canAccessDashboardPath('cartera', '/dashboard/cartera'), true);
  for (const rol of ['cartera', 'asesor', 'compras', 'editor_contenido', 'comprador', 'aprobador'] as const) {
    assert.equal(userHasAnyRole({ rol }, PAYMENT_LOOKUP_ROLES), false);
    assert.equal(canAccessDashboardPath(rol, '/dashboard/pagos-clientes'), false);
  }
  for (const path of ['cartera', 'gerencia', 'analitica', 'comisiones', 'compras', 'pedidos', 'leads', 'clientes']) {
    assert.equal(canAccessDashboardPath('contabilidad', `/dashboard/${path}`), false);
  }
  for (const rol of ['direccion', 'super_admin'] as const) {
    assert.equal(userHasAnyRole({ rol }, OPEN_BALANCE_ROLES), true);
    assert.equal(userHasAnyRole({ rol }, PAYMENT_LOOKUP_ROLES), true);
  }
});

test('pagos: extrae las referencias de los comprobantes de CES y ARIS sin repetir ni tomar números internos', () => {
  assert.deepEqual(invoiceReferences('5100012395 INIM23658 14.10.2026\nINIM23510. 7/10/2026 COP\nINIM23512. INIM23510'), ['INIM23658', 'INIM23510', 'INIM23512']);
});

test('menú agrupado: Dirección ve Gerencia, Comercial, Operación y Sistema como en la propuesta', () => {
  const groups = buildMenuGroups(['direccion']);
  assert.deepEqual(groups.map(group => group.label), ['Gerencia', 'Comercial', 'Operación', 'Sistema']);
  assert.deepEqual(groups[0].items.map(item => item.label), ['Resumen Ejecutivo', 'Analítica Ventas', 'Cartera', 'Comisiones', 'Presupuestos', 'Liquidación plataforma']);
  assert.deepEqual(groups[1].items.map(item => item.label), ['Tablero comercial', 'Clientes', 'Leads', 'Ventas por cliente', 'Equipo Ventas']);
  assert.equal(groups[3].items.find(item => item.label === 'Alertas')?.badge, 'notificaciones');
});

test('menú agrupado: cada opción de cada rol está permitida por sus reglas de acceso', () => {
  for (const [role, groups] of Object.entries(MENU_BY_ROLE) as [UserRole, typeof MENU_BY_ROLE[UserRole]][]) {
    for (const item of groups.flatMap(group => group.items)) {
      if (item.href.startsWith('/admin')) continue;
      assert.equal(canAccessDashboardPath(role, item.href), true, `${role} → ${item.href}`);
    }
  }
});

test('menú agrupado: multi-rol fusiona grupos y no repite opciones; clientes sin encabezados', () => {
  const asesoraEditora = buildMenuGroups(['asesor', 'editor_contenido']);
  assert.deepEqual(asesoraEditora.map(group => group.label), ['Comercial', 'Operación', 'Contenido']);
  const comprasYAsesora = buildMenuGroups(['asesor', 'compras']);
  const hrefs = comprasYAsesora.flatMap(group => group.items.map(item => item.href));
  assert.equal(new Set(hrefs).size, hrefs.length);
  assert.ok(comprasYAsesora.find(group => group.label === 'Operación')?.items.some(item => item.href === '/dashboard/pedidos'));
  assert.deepEqual(buildMenuGroups(['comprador']).map(group => group.label), [null]);
  assert.equal(isMenuItemActive('/dashboard', '/dashboard$'), true);
  assert.equal(isMenuItemActive('/dashboard/cartera', '/dashboard$'), false);
  assert.equal(isMenuItemActive('/dashboard/cartera', '/dashboard/cartera'), true);
});

test('barra inferior del celular: Gerencia según la propuesta y cada destino permitido para su rol', () => {
  assert.deepEqual(buildMobileDestinations(['direccion']).map(item => [item.label, item.href]), [
    ['Resumen', '/dashboard'], ['Ventas', '/dashboard/analitica'], ['Pedidos', '/dashboard/por-facturar'], ['Cartera', '/dashboard/cartera'],
  ]);
  assert.deepEqual(buildMobileDestinations(['asesor']).map(item => item.label), ['Dashboard', 'Tablero', 'Clientes', 'Bono']);
  assert.equal(buildMenuGroups(['asesor']).flatMap(group => group.items).some(item => item.href === '/dashboard/catalogo'), false);
  assert.equal(canAccessDashboardPath('asesor', '/dashboard/catalogo'), false);
  assert.deepEqual(buildMobileDestinations(['cartera']).map(item => item.label), ['Dashboard', 'Cartera']);
  assert.deepEqual(buildMobileDestinations(['compras']).map(item => item.label), ['Compras', 'Pedidos', 'Catálogo', 'Ventas']);
  for (const role of ['super_admin', 'direccion', 'asesor', 'compras', 'cartera', 'contabilidad'] as UserRole[]) {
    for (const item of buildMobileDestinations([role])) assert.equal(canAccessDashboardPath(role, item.href), true, `${role} → ${item.href}`);
  }
});
