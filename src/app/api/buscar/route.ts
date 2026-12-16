import { NextRequest, NextResponse } from 'next/server';
import { authorizeApiRoles } from '@/lib/auth/apiRouteGuards';
import { searchPortal } from '@/lib/busqueda/buscar.server';
import { INTERNAL_ROLES } from '@/types';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await authorizeApiRoles(INTERNAL_ROLES);
  if (auth instanceof NextResponse) return auth;
  const result = await searchPortal([auth.actor.rol, ...auth.actor.rolesExtra], request.nextUrl.searchParams.get('q') ?? '');
  return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
}
