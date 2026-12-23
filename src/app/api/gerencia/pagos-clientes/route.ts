import { NextRequest, NextResponse } from 'next/server';
import { authorizeApiRoles } from '@/lib/auth/apiRouteGuards';
import { FinancialDataError } from '@/lib/gerencia/finanzas.server';
import { PAYMENT_LOOKUP_ROLES } from '@/lib/gerencia/pagos';
import { lookupInvoiceSettlements } from '@/lib/gerencia/pagos.server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request: NextRequest) {
  const auth = await authorizeApiRoles(PAYMENT_LOOKUP_ROLES);
  if (auth instanceof NextResponse) return auth;
  try {
    const params = request.nextUrl.searchParams;
    const report = await lookupInvoiceSettlements(params.get('facturas') ?? '', params.get('bases') === '1');
    return NextResponse.json(report, { headers });
  } catch (error) {
    if (error instanceof FinancialDataError) return NextResponse.json({ error: error.message }, { headers, status: error.status });
    return NextResponse.json({ error: 'No se pudieron consultar los pagos en Odoo. Intenta de nuevo.' }, { headers, status: 502 });
  }
}
