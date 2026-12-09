import { NextRequest, NextResponse } from 'next/server';
import { authorizeApiRoles } from '@/lib/auth/apiRouteGuards';
import { userHasAnyRole } from '@/lib/auth/roles';
import { FinancialDataError } from '@/lib/gerencia/finanzas.server';
import { loadAdvisorMonthSales } from '@/lib/comercial/tablero.server';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

// Qué vendió la asesora en el mes y a qué clientes (facturas de Odoo, sin costo ni margen). La asesora solo consulta las suyas.
export async function GET(request: NextRequest) {
  const auth = await authorizeApiRoles(['asesor', 'direccion', 'super_admin']);
  if (auth instanceof NextResponse) return auth;
  const canViewTeam = userHasAnyRole(auth.actor, ['direccion', 'super_admin']);
  const requested = request.nextUrl.searchParams.get('asesora')?.toLowerCase() ?? null;
  if (requested !== null && !UUID.test(requested)) return json({ error: 'La asesora solicitada no es válida.' }, 400);
  if (!canViewTeam && requested && requested !== auth.actor.id) return json({ error: 'Solo puedes consultar tus propias ventas.' }, 403);
  const advisorId = canViewTeam ? requested : auth.actor.id;
  if (!advisorId) return json({ error: 'Selecciona una asesora.' }, 400);
  try {
    const detail = await loadAdvisorMonthSales(auth.admin, advisorId);
    if (!detail) return json({ error: 'La asesora no tiene un vendedor de Odoo vinculado.' }, 404);
    return json(detail);
  } catch (error) {
    if (error instanceof FinancialDataError) return json({ error: error.message }, error.status);
    console.error('[comercial/tablero/ventas]', error);
    return json({ error: 'No se pudo consultar el detalle de ventas en Odoo. Intenta de nuevo.' }, 502);
  }
}
