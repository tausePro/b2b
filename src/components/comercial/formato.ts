import { ALERT_ACTIONS } from '@/lib/comercial/tablero';
import type { ClientRow } from '@/lib/comercial/tablero.server';

export const LEVEL_STYLE = {
  prioritaria: { label: 'Prioritaria', chip: 'bg-red-50 text-red-700', border: 'border-l-red-500' },
  seguimiento: { label: 'Seguimiento', chip: 'bg-amber-50 text-amber-800', border: 'border-l-amber-400' },
  inactivo: { label: 'Inactivo +6 meses', chip: 'bg-slate-100 text-slate-600', border: 'border-l-slate-300' },
  al_dia: { label: 'Al día', chip: 'bg-emerald-50 text-emerald-800', border: 'border-l-emerald-400' },
} as const;

export const card = 'rounded-2xl border border-border bg-white p-5';
export const pct = (value: number | null) => (value === null ? 'sin base de comparación' : `${value > 0 ? '+' : ''}${value.toLocaleString('es-CO', { maximumFractionDigits: 1 })} %`);
export const dateLabel = (iso: string) => new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso.slice(0, 10)}T12:00:00Z`));
export const monthLabel = (iso: string) => new Intl.DateTimeFormat('es-CO', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso.slice(0, 7)}-01T12:00:00Z`));
export const actionLabel = (value: string) => ALERT_ACTIONS.find((action) => action.value === value)?.label ?? value;

export type ClientFilter = 'todos' | 'compraron' | 'al_dia' | 'seguimiento' | 'prioritaria' | 'inactivo' | 'sin_compras' | 'oportunidad';

/** Cada indicador de clientes del tablero y los clientes que cuenta (mismo criterio que el número que se muestra). */
export const CLIENT_FILTERS: Record<ClientFilter, { label: string; description: string; match: (row: ClientRow, monthStart: string) => boolean }> = {
  todos: { label: 'Clientes asignados en Odoo', description: 'Todos los clientes que tiene a su nombre en Odoo.', match: () => true },
  compraron: { label: 'Compraron este mes', description: 'Clientes con factura o pedido confirmado en el mes. "Este mes" muestra lo ya facturado.', match: (row) => row.boughtThisMonth },
  al_dia: { label: 'Al día con su ritmo', description: 'Compraron dentro de su intervalo normal de compra.', match: (row) => row.alert?.level === 'al_dia' },
  seguimiento: { label: 'En seguimiento', description: 'Pasaron su intervalo normal de compra.', match: (row) => row.alert?.level === 'seguimiento' },
  prioritaria: { label: 'Prioritarias', description: 'Doblaron su intervalo típico de compra: hay que contactarlos.', match: (row) => row.alert?.level === 'prioritaria' },
  inactivo: { label: 'Inactivos +6 meses', description: 'Más de 6 meses sin comprar; se recuperan aparte.', match: (row) => row.alert?.level === 'inactivo' },
  sin_compras: { label: 'Sin compras en 18 meses', description: 'Asignados en Odoo, sin facturas ni pedidos en los últimos 18 meses.', match: (row) => !row.lastPurchase },
  oportunidad: {
    label: 'Oportunidades abiertas', description: 'Alertas gestionadas este mes como oportunidad de venta que aún no compran.',
    match: (row, monthStart) => row.lastAction?.estado === 'oportunidad' && row.lastAction.fecha >= monthStart,
  },
};

export const rhythmLabel = (row: ClientRow) => (row.pattern ? `Cada ~${row.pattern.medianDays} días` : 'Sin ritmo definido');
