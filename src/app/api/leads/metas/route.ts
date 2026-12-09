import { NextRequest, NextResponse } from 'next/server';
import { authorizeApiRoles } from '@/lib/auth/apiRouteGuards';
import { userHasAnyRole } from '@/lib/auth/roles';
import { getBogotaCalendarDate } from '@/lib/comisiones/bonoPlataforma';
import { LEAD_ID_PATTERN } from '@/lib/leads-query';
import { LEAD_GOALS_MIGRATION_MESSAGE, LeadGoalError, parseGoalValue, validateGoalMonth } from '@/lib/leads/metas';
import { leadGoalsEnabled, loadLeadGoals, refreshPendingLeadClients } from '@/lib/leads/metas.server';
import { loadLeadAdvisors } from '@/lib/leads/seguimiento.server';

export const dynamic = 'force-dynamic';

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const LEAD_MANAGER_ROLES = ['super_admin', 'direccion', 'editor_contenido'] as const;
const GOAL_EDITOR_ROLES = ['super_admin', 'direccion'] as const;

/** Metas del mes (citas realizadas y clientes nuevos) con su avance. La asesora solo ve las suyas. */
export async function GET(request: NextRequest) {
  const auth = await authorizeApiRoles(['super_admin', 'direccion', 'editor_contenido', 'asesor']);
  if (auth instanceof NextResponse) return auth;
  try {
    if (!await leadGoalsEnabled()) return json({ error: LEAD_GOALS_MIGRATION_MESSAGE }, 409);
    const month = validateGoalMonth(request.nextUrl.searchParams.get('mes') ?? getBogotaCalendarDate().slice(0, 7));
    const fullAccess = userHasAnyRole(auth.actor, LEAD_MANAGER_ROLES);
    const warnings: string[] = [];
    // Detecta primeras facturas nuevas de los leads vinculados (como máximo cada 6 horas por lead).
    await refreshPendingLeadClients().catch((error: unknown) => {
      console.error('[leads/metas] revisión Odoo', error);
      warnings.push('No se pudo revisar Odoo en este momento; los clientes nuevos se muestran con la última revisión.');
    });
    const rows = await loadLeadGoals(month, fullAccess ? null : auth.actor.id);
    return json({ month, rows, canEdit: userHasAnyRole(auth.actor, GOAL_EDITOR_ROLES), warnings });
  } catch (error) {
    if (error instanceof LeadGoalError) return json({ error: error.message }, error.status);
    console.error('[leads/metas] GET', error);
    return json({ error: 'No se pudieron cargar las metas de leads.' }, 500);
  }
}

/** Dirección carga la meta mensual de citas y clientes nuevos de una asesora (vacío = sin meta). */
export async function PUT(request: NextRequest) {
  const auth = await authorizeApiRoles(['super_admin', 'direccion']);
  if (auth instanceof NextResponse) return auth;
  try {
    if (!await leadGoalsEnabled()) return json({ error: LEAD_GOALS_MIGRATION_MESSAGE }, 409);
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) return json({ error: 'Solicitud inválida.' }, 400);
    const month = validateGoalMonth(body.mes);
    const advisorId = typeof body.asesor_id === 'string' ? body.asesor_id.toLowerCase() : '';
    if (!LEAD_ID_PATTERN.test(advisorId)) return json({ error: 'Asesora inválida.' }, 400);
    const citas = parseGoalValue(body.citas);
    const clientesNuevos = parseGoalValue(body.clientes_nuevos);
    if (!(await loadLeadAdvisors()).some((advisor) => advisor.id === advisorId)) return json({ error: 'Solo se pueden cargar metas de asesoras activas.' }, 400);
    const query = citas === null && clientesNuevos === null
      ? auth.admin.from('metas_leads').delete().eq('asesor_id', advisorId).eq('mes', `${month}-01`)
      : auth.admin.from('metas_leads').upsert({
        asesor_id: advisorId, mes: `${month}-01`, citas, clientes_nuevos: clientesNuevos, actualizado_por: auth.actor.id, updated_at: new Date().toISOString(),
      }, { onConflict: 'asesor_id,mes' });
    const { error } = await query;
    if (error) throw error;
    return json({ ok: true, month, advisorId, citas, clientesNuevos });
  } catch (error) {
    if (error instanceof LeadGoalError) return json({ error: error.message }, error.status);
    console.error('[leads/metas] PUT', error);
    return json({ error: 'No se pudo guardar la meta.' }, 500);
  }
}
