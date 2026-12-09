import 'server-only';

import { createClient } from '@supabase/supabase-js';
import { authenticate, read, searchRead, type OdooSession } from '@/lib/odoo/client';
import { getServerOdooConfig } from '@/lib/odoo/serverConfig';
import { getOdooReportCompany } from '@/lib/gerencia/finanzas.server';
import { loadLeadAdvisors } from './seguimiento.server';
import {
  LeadGoalError, buildLeadGoalProgress, isNewClient, nextMonthStart, resolveLeadClientStatus,
  type LeadClientStatus, type LeadFirstInvoice, type LeadGoalRow,
} from './metas';

type Row = Record<string, unknown>;
export interface OdooClientOption { id: number; name: string; vat: string | null; city: string | null }

const admin = () => createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
const relationId = (value: unknown) => (Array.isArray(value) && Number.isSafeInteger(value[0]) && value[0] > 0 ? value[0] as number : null);
const dateLabel = (value: string) => new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${value}T12:00:00Z`));
let goalsCache: { value: boolean; expires: number } | null = null;

/** ¿Está aplicada la migración 058? (columnas de cita y cliente en `leads` y tabla `metas_leads`). */
export async function leadGoalsEnabled(): Promise<boolean> {
  if (goalsCache && goalsCache.expires > Date.now()) return goalsCache.value;
  const client = admin();
  // Consulta normal (no `head`): con `head` Supabase no informa error cuando falta la tabla o la columna.
  const [columns, goals] = await Promise.all([
    client.from('leads').select('cita_at, odoo_partner_id, odoo_partner_nombre, primera_factura, primera_factura_at, cliente_existente, odoo_revisado_at').limit(1),
    client.from('metas_leads').select('id').limit(1),
  ]);
  const value = !columns.error && !goals.error;
  goalsCache = { value, expires: Date.now() + (value ? 300_000 : 30_000) };
  return value;
}

async function openOdoo(): Promise<{ session: OdooSession; companyId: number }> {
  const config = await getServerOdooConfig();
  if (!config) throw new LeadGoalError('No está configurada la conexión Odoo.', 503);
  const session = await authenticate(config);
  const company = await getOdooReportCompany(session);
  return { session, companyId: company.id };
}

/** Clientes de Odoo para vincular un lead. Con `odooUserId` (asesora): los suyos y los que no tienen vendedor. */
export async function searchOdooClientsForLead(query: string, odooUserId: number | null): Promise<OdooClientOption[]> {
  const search = query.trim().slice(0, 80);
  if (search.length < 2) throw new LeadGoalError('Escribe al menos 2 caracteres del nombre, NIT o correo.');
  const { session } = await openOdoo();
  const rows = await searchRead('res.partner', [
    ['parent_id', '=', false],
    ...(odooUserId ? ['|', ['user_id', '=', odooUserId], ['user_id', '=', false]] : []),
    '|', '|', ['name', 'ilike', search], ['vat', 'ilike', search], ['email', 'ilike', search],
  ], ['id', 'name', 'vat', 'city'], { limit: 20, order: 'name asc', session }) as Row[];
  return rows.map((row) => ({
    id: Number(row.id), name: String(row.name ?? ''),
    vat: typeof row.vat === 'string' && row.vat ? row.vat : null, city: typeof row.city === 'string' && row.city ? row.city : null,
  }));
}

async function firstInvoice(session: OdooSession, companyId: number, partnerId: number): Promise<LeadFirstInvoice | null> {
  const [row] = await searchRead('account.move', [
    ['company_id', '=', companyId], ['state', '=', 'posted'], ['move_type', '=', 'out_invoice'], ['commercial_partner_id', '=', partnerId],
  ], ['name', 'invoice_date'], { order: 'invoice_date asc, id asc', limit: 1, session }) as Row[];
  return row && typeof row.invoice_date === 'string' ? { name: String(row.name ?? ''), date: row.invoice_date } : null;
}

/**
 * Cliente de Odoo a vincular (se usa su empresa comercial) y su estado frente al lead.
 * La asesora solo puede vincular clientes suyos o sin vendedor en Odoo.
 */
export async function resolveOdooClientForLead(partnerId: number, leadCreatedAt: string, odooUserId: number | null): Promise<{ id: number; name: string; status: LeadClientStatus }> {
  if (!Number.isSafeInteger(partnerId) || partnerId <= 0) throw new LeadGoalError('Cliente de Odoo no válido.');
  const { session, companyId } = await openOdoo();
  const [partner] = await read('res.partner', [partnerId], ['id', 'name', 'user_id', 'commercial_partner_id'], session) as Row[];
  if (!partner) throw new LeadGoalError('El cliente ya no existe en Odoo.', 404);
  const seller = relationId(partner.user_id);
  if (odooUserId && seller !== null && seller !== odooUserId) throw new LeadGoalError('Ese cliente tiene otra vendedora en Odoo. Pide a Dirección que lo vincule.', 403);
  const commercialId = relationId(partner.commercial_partner_id) ?? partnerId;
  const [commercial] = commercialId === partnerId ? [partner] : await read('res.partner', [commercialId], ['id', 'name'], session) as Row[];
  return {
    id: commercialId, name: String(commercial?.name ?? partner.name ?? '').slice(0, 300),
    status: resolveLeadClientStatus(leadCreatedAt, await firstInvoice(session, companyId, commercialId)),
  };
}

export function clientStatusEvent(status: LeadClientStatus): string | null {
  if (!status.primera_factura_at) return null;
  return status.cliente_existente
    ? `Ya era cliente: primera factura ${status.primera_factura} del ${dateLabel(status.primera_factura_at)}, anterior a la llegada del lead`
    : `Cliente nuevo: primera factura ${status.primera_factura} del ${dateLabel(status.primera_factura_at)} en Odoo`;
}

/**
 * Revisa en Odoo los leads vinculados que aún no tienen factura (como máximo cada `staleHours`).
 * Al encontrar la primera factura guarda el resultado; si es cliente nuevo, el lead pasa a convertido.
 */
export async function refreshPendingLeadClients({ staleHours = 6, limit = 40 }: { staleHours?: number; limit?: number } = {}): Promise<number> {
  const client = admin();
  const cutoff = new Date(Date.now() - staleHours * 3_600_000).toISOString();
  const { data, error } = await client.from('leads').select('id, created_at, estado, odoo_partner_id')
    .not('odoo_partner_id', 'is', null).is('primera_factura_at', null)
    .or(`odoo_revisado_at.is.null,odoo_revisado_at.lt."${cutoff}"`)
    .order('odoo_revisado_at', { ascending: true, nullsFirst: true }).limit(limit);
  if (error) throw new Error(error.message);
  if (!data?.length) return 0;
  const { session, companyId } = await openOdoo();
  let found = 0;
  for (let index = 0; index < data.length; index += 4) {
    await Promise.all(data.slice(index, index + 4).map(async (lead) => {
      const status = resolveLeadClientStatus(lead.created_at, await firstInvoice(session, companyId, Number(lead.odoo_partner_id)));
      const update: Row = { ...status, odoo_revisado_at: new Date().toISOString() };
      if (isNewClient(status) && lead.estado !== 'convertido') update.estado = 'convertido';
      const { error: updateError } = await client.from('leads').update(update).eq('id', lead.id).is('primera_factura_at', null);
      if (updateError) throw new Error(updateError.message);
      const detail = clientStatusEvent(status);
      if (detail) {
        found++;
        const { error: eventError } = await client.from('lead_eventos').insert({ lead_id: lead.id, tipo: 'estado', detalle: detail, usuario_id: null });
        if (eventError) throw new Error(eventError.message);
      }
    }));
  }
  return found;
}

/** Metas del mes y avance por asesora. Con `advisorId` (asesora) solo su fila. */
export async function loadLeadGoals(month: string, advisorId: string | null): Promise<LeadGoalRow[]> {
  const client = admin();
  const start = `${month}-01`;
  const end = nextMonthStart(month);
  const [advisors, goals, citas, clientes] = await Promise.all([
    loadLeadAdvisors(),
    client.from('metas_leads').select('asesor_id, citas, clientes_nuevos').eq('mes', start),
    client.from('leads').select('asignado_a, cita_at').gte('cita_at', start).lt('cita_at', end).not('asignado_a', 'is', null),
    client.from('leads').select('asignado_a, primera_factura_at, cliente_existente').gte('primera_factura_at', start).lt('primera_factura_at', end).eq('cliente_existente', false).not('asignado_a', 'is', null),
  ]);
  for (const result of [goals, citas, clientes]) if (result.error) throw new Error(result.error.message);
  const scope = advisorId ? advisors.filter((advisor) => advisor.id === advisorId) : advisors;
  return buildLeadGoalProgress(month, scope, goals.data ?? [], [...(citas.data ?? []), ...(clientes.data ?? [])]);
}
