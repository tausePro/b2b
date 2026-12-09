import { getBogotaCalendarDate } from '@/lib/comisiones/bonoPlataforma';

export const LEAD_GOALS_MIGRATION_MESSAGE = 'Falta la migración 058 (citas, clientes nuevos y metas de leads). Ejecútala en Supabase para activarlas.';
export const LEAD_GOAL_MAX = 999;

export class LeadGoalError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export interface LeadFirstInvoice { name: string; date: string }
export interface LeadClientStatus { primera_factura: string | null; primera_factura_at: string | null; cliente_existente: boolean }
export interface LeadGoalProgress { done: number; goal: number | null; percent: number | null }
export interface LeadGoalRow { advisorId: string; name: string; citas: LeadGoalProgress; clientesNuevos: LeadGoalProgress }

const isCalendarDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

/**
 * Cliente nuevo: la primera factura publicada del cliente en Odoo es del día en que llegó el lead (hora Bogotá) o posterior.
 * Si es anterior, el cliente ya existía y no cuenta como cliente nuevo.
 */
export function resolveLeadClientStatus(leadCreatedAt: string, firstInvoice: LeadFirstInvoice | null): LeadClientStatus {
  if (!firstInvoice) return { primera_factura: null, primera_factura_at: null, cliente_existente: false };
  if (!isCalendarDate(firstInvoice.date)) throw new LeadGoalError('Odoo devolvió una fecha de factura no válida.', 502);
  const arrival = getBogotaCalendarDate(new Date(leadCreatedAt));
  return { primera_factura: firstInvoice.name, primera_factura_at: firstInvoice.date, cliente_existente: firstInvoice.date < arrival };
}

export const isNewClient = (lead: { primera_factura_at?: string | null; cliente_existente?: boolean | null }) => Boolean(lead.primera_factura_at) && !lead.cliente_existente;

/** Fecha de una cita realizada: válida y no futura. `null` desmarca la cita. */
export function validateCitaDate(value: unknown, today = getBogotaCalendarDate()): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || !isCalendarDate(value)) throw new LeadGoalError('La fecha de la cita no es válida.');
  if (value > today) throw new LeadGoalError('Marca la cita cuando ya se haya realizado: la fecha no puede ser futura.');
  if (value < '2024-01-01') throw new LeadGoalError('La fecha de la cita es demasiado antigua.');
  return value;
}

export function validateGoalMonth(value: unknown, today = getBogotaCalendarDate()): string {
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value) || value < '2026-01') throw new LeadGoalError('Selecciona un mes válido.');
  const [year, month] = today.slice(0, 7).split('-').map(Number);
  const limit = `${year + 1}-${String(month).padStart(2, '0')}`;
  if (value > limit) throw new LeadGoalError('Las metas se cargan como máximo con un año de anticipación.');
  return value;
}

/** Meta mensual: entero de 1 a 999; vacío o `null` significa sin meta. */
export function parseGoalValue(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const number = typeof value === 'string' ? Number(value) : value;
  if (typeof number !== 'number' || !Number.isInteger(number) || number < 1 || number > LEAD_GOAL_MAX) {
    throw new LeadGoalError(`La meta debe ser un número entero entre 1 y ${LEAD_GOAL_MAX}.`);
  }
  return number;
}

const progress = (done: number, goal: number | null): LeadGoalProgress => ({ done, goal, percent: goal ? Math.round(done / goal * 1000) / 10 : null });

/** Avance del mes por asesora: citas realizadas (por fecha de la cita) y clientes nuevos (por fecha de su primera factura en Odoo). */
export function buildLeadGoalProgress(
  month: string,
  advisors: readonly { id: string; nombre: string }[],
  goals: readonly { asesor_id: string; citas: number | null; clientes_nuevos: number | null }[],
  leads: readonly { asignado_a: string | null; cita_at?: string | null; primera_factura_at?: string | null; cliente_existente?: boolean | null }[],
): LeadGoalRow[] {
  const inMonth = (date: string | null | undefined) => typeof date === 'string' && date.slice(0, 7) === month;
  return advisors.map((advisor) => {
    const own = leads.filter((lead) => lead.asignado_a === advisor.id);
    const goal = goals.find((row) => row.asesor_id === advisor.id);
    return {
      advisorId: advisor.id, name: advisor.nombre,
      citas: progress(own.filter((lead) => inMonth(lead.cita_at)).length, goal?.citas ?? null),
      clientesNuevos: progress(own.filter((lead) => isNewClient(lead) && inMonth(lead.primera_factura_at)).length, goal?.clientes_nuevos ?? null),
    };
  }).sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

export function nextMonthStart(month: string): string {
  const [year, value] = month.split('-').map(Number);
  return value === 12 ? `${year + 1}-01-01` : `${year}-${String(value + 1).padStart(2, '0')}-01`;
}
