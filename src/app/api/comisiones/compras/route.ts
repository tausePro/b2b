import { NextRequest, NextResponse } from 'next/server';
import { authorizeApiRoles } from '@/lib/auth/apiRouteGuards';
import { saveAdminCommissionStart } from '@/lib/comisiones/administrador.server';
import { FinancialDataError } from '@/lib/gerencia/finanzas.server';

export const dynamic = 'force-dynamic';

const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });

/** Gerencia elige desde qué mes rige el 0,1 % de la comisión de Compras. */
export async function PUT(request: NextRequest) {
  const context = await authorizeApiRoles(['direccion', 'super_admin']);
  if (context instanceof NextResponse) return context;
  try {
    const body = await request.json().catch(() => null) as { desde?: unknown } | null;
    return json({ desde: await saveAdminCommissionStart(context, body?.desde) });
  } catch (error) {
    if (error instanceof FinancialDataError) return json({ error: error.message }, error.status);
    console.error('[comisiones/compras]', error);
    return json({ error: 'No se pudo guardar el mes.' }, 500);
  }
}
