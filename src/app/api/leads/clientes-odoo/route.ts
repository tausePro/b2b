import { NextRequest, NextResponse } from 'next/server';
import { authorizeApiRoles } from '@/lib/auth/apiRouteGuards';
import { userHasAnyRole } from '@/lib/auth/roles';
import { LEAD_GOALS_MIGRATION_MESSAGE, LeadGoalError } from '@/lib/leads/metas';
import { leadGoalsEnabled, searchOdooClientsForLead } from '@/lib/leads/metas.server';

export const dynamic = 'force-dynamic';

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

/** Busca el cliente de Odoo de un lead (nombre, NIT o correo). La asesora ve sus clientes y los que no tienen vendedor. */
export async function GET(request: NextRequest) {
  const auth = await authorizeApiRoles(['super_admin', 'direccion', 'editor_contenido', 'asesor']);
  if (auth instanceof NextResponse) return auth;
  try {
    if (!await leadGoalsEnabled()) return json({ error: LEAD_GOALS_MIGRATION_MESSAGE }, 409);
    let odooUserId: number | null = null;
    if (!userHasAnyRole(auth.actor, ['super_admin', 'direccion', 'editor_contenido'])) {
      const { data, error } = await auth.admin.from('usuarios').select('odoo_user_id').eq('id', auth.actor.id).maybeSingle();
      if (error) throw error;
      odooUserId = Number(data?.odoo_user_id);
      if (!Number.isSafeInteger(odooUserId) || odooUserId <= 0) return json({ error: 'Tu usuario no tiene vendedor de Odoo vinculado. Pide a Dirección que vincule el cliente.' }, 409);
    }
    const clientes = await searchOdooClientsForLead(request.nextUrl.searchParams.get('q') ?? '', odooUserId);
    return json({ clientes });
  } catch (error) {
    if (error instanceof LeadGoalError) return json({ error: error.message }, error.status);
    console.error('[leads/clientes-odoo]', error);
    return json({ error: 'No se pudo consultar Odoo. Intenta de nuevo en unos segundos.' }, 502);
  }
}
