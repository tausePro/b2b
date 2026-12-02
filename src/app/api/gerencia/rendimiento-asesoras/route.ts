import { NextRequest, NextResponse } from 'next/server';
import { authorizeApiRoles } from '@/lib/auth/apiRouteGuards';
import { defaultFinancialRange, validateFinancialRange } from '@/lib/gerencia/finanzas';
import { FinancialDataError } from '@/lib/gerencia/finanzas.server';
import { getAdvisorPerformance } from '@/lib/gerencia/rendimientoAsesoras.server';

export const dynamic = 'force-dynamic';

const HEADERS = { 'Cache-Control': 'private, no-store' };

// Rendimiento de las asesoras en el período elegido (Dirección y Super Admin). Solo lectura en Odoo y Supabase.
export async function GET(request: NextRequest) {
  const auth = await authorizeApiRoles(['direccion', 'super_admin']);
  if (auth instanceof NextResponse) return auth;
  const params = request.nextUrl.searchParams;
  const defaults = defaultFinancialRange();
  let range;
  try { range = validateFinancialRange(params.get('desde') ?? defaults.from, params.get('hasta') ?? defaults.to); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : 'Período no válido.' }, { status: 400, headers: HEADERS }); }
  try {
    return NextResponse.json(await getAdvisorPerformance(auth.admin, range), { headers: HEADERS });
  } catch (error) {
    if (!(error instanceof FinancialDataError)) console.error('[gerencia/rendimiento-asesoras]', error);
    return NextResponse.json(
      { error: error instanceof FinancialDataError ? error.message : 'No se pudo consultar Odoo.' },
      { status: error instanceof FinancialDataError ? error.status : 502, headers: HEADERS },
    );
  }
}
