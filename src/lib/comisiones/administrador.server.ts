import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthorizedApiContext } from '@/lib/auth/apiRouteGuards';
import { userHasAnyRole } from '@/lib/auth/roles';
import { FinancialDataError } from '@/lib/gerencia/finanzas.server';
import { validateAdminCommissionStart, type AdminCommissionStart } from './administrador';
import { getBogotaCalendarDate } from './bonoPlataforma';

/** Carlos Andrés Muñoz tiene rol Dirección: consulta su comisión, pero no decide desde cuándo rige. */
const HOLDER_USER_ID = 'f4ec9a9b-e26c-4f2d-820e-52377e15f2d8';
const TABLE = 'comision_compras_vigencias';
const MISSING_TABLE = ['PGRST205', '42P01'];
const MIGRATION_MESSAGE = 'Para elegir el mes falta aplicar la migración 060 en Supabase.';

const canChooseStart = ({ actor }: AuthorizedApiContext) => userHasAnyRole(actor, ['direccion', 'super_admin']) && actor.id !== HOLDER_USER_ID;

async function latestStart(admin: SupabaseClient) {
  const { data, error } = await admin.from(TABLE).select('desde, created_at, usuario:usuarios(nombre, apellido)').order('id', { ascending: false }).limit(1).maybeSingle();
  if (error && MISSING_TABLE.includes(error.code)) return { missing: true as const, row: null };
  // Un fallo no puede pasar por «sin elegir»: mostraría otra tasa.
  if (error) throw new FinancialDataError('No se pudo verificar desde qué mes rige la comisión de Compras.');
  return { missing: false as const, row: data };
}

export async function loadAdminCommissionStart(context: AuthorizedApiContext): Promise<AdminCommissionStart> {
  const { missing, row } = await latestStart(context.admin);
  const user = Array.isArray(row?.usuario) ? row.usuario[0] : row?.usuario as { nombre: string | null; apellido: string | null } | null | undefined;
  return {
    month: typeof row?.desde === 'string' ? row.desde.slice(0, 7) : null,
    chosenBy: [user?.nombre, user?.apellido].filter(Boolean).join(' ') || null, chosenAt: row?.created_at ?? null,
    canEdit: canChooseStart(context) && !missing, notice: missing && userHasAnyRole(context.actor, ['super_admin']) ? MIGRATION_MESSAGE : null,
  };
}

export async function saveAdminCommissionStart(context: AuthorizedApiContext, value: unknown): Promise<string> {
  if (!canChooseStart(context)) throw new FinancialDataError('No puedes cambiar desde qué mes rige tu propia comisión.', 403);
  let month: string;
  try { month = validateAdminCommissionStart(value, getBogotaCalendarDate()); }
  catch (error) { throw new FinancialDataError(error instanceof Error ? error.message : 'Mes no válido.', 400); }
  const { error } = await context.admin.from(TABLE).insert({ desde: `${month}-01`, registrado_por: context.actor.id });
  if (error && MISSING_TABLE.includes(error.code)) throw new FinancialDataError(MIGRATION_MESSAGE, 409);
  if (error) throw new FinancialDataError('No se pudo guardar el mes. La comisión sigue como estaba.');
  return month;
}
