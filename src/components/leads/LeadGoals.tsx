'use client';

import { useEffect, useState } from 'react';
import { CalendarCheck, Loader2, UserCheck } from 'lucide-react';
import { getBogotaCalendarDate } from '@/lib/comisiones/bonoPlataforma';
import { LEAD_GOAL_MAX, type LeadGoalProgress, type LeadGoalRow } from '@/lib/leads/metas';
import { cn } from '@/lib/utils';

type Loaded = { key: string; rows: LeadGoalRow[]; canEdit: boolean; warnings: string[]; error: string | null };
const card = 'rounded-2xl border border-border bg-white';
const monthLabel = (month: string) => new Intl.DateTimeFormat('es-CO', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T12:00:00Z`));
const shiftMonth = (month: string, delta: number) => {
  const [year, value] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, value - 1 + delta, 1));
  return date.toISOString().slice(0, 7);
};

function Progress({ value, label }: { value: LeadGoalProgress; label: string }) {
  return (
    <div className="min-w-36">
      <p className="tabular-nums"><span className="text-lg font-semibold">{value.done}</span>{value.goal ? <span className="text-muted"> de {value.goal}</span> : <span className="text-xs text-muted"> · sin meta</span>}</p>
      {value.goal !== null && (
        <>
          <span role="progressbar" aria-label={`${label}: ${value.done} de ${value.goal}`} aria-valuemin={0} aria-valuemax={value.goal} aria-valuenow={Math.min(value.done, value.goal)} className="mt-1 block h-1.5 rounded-full bg-background-light">
            <span className={cn('block h-full rounded-full', (value.percent ?? 0) >= 100 ? 'bg-emerald-600' : 'bg-primary')} style={{ width: `${Math.min(100, value.percent ?? 0)}%` }} />
          </span>
          <span className="mt-1 block text-xs text-muted">{(value.percent ?? 0).toLocaleString('es-CO')} % de la meta</span>
        </>
      )}
    </div>
  );
}

/** Metas mensuales de citas realizadas y clientes nuevos por asesora (Dirección las carga; la asesora ve las suyas). */
export default function LeadGoals({ ownOnly }: { ownOnly: boolean }) {
  const today = getBogotaCalendarDate().slice(0, 7);
  const [month, setMonth] = useState(today);
  const [refresh, setRefresh] = useState(0);
  const [state, setState] = useState<Loaded | null>(null);
  const [drafts, setDrafts] = useState<Record<string, { citas: string; clientes: string }>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const key = `${month}:${refresh}`;

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/leads/metas?mes=${month}`, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null);
        if (!response.ok) throw new Error(data?.error ?? 'No se pudieron cargar las metas.');
        if (data?.month !== month || !Array.isArray(data.rows)) throw new Error('La respuesta no corresponde al mes solicitado.');
        setState({ key, rows: data.rows, canEdit: Boolean(data.canEdit), warnings: Array.isArray(data.warnings) ? data.warnings : [], error: null });
      })
      .catch((error) => { if (!controller.signal.aborted) setState({ key, rows: [], canEdit: false, warnings: [], error: error instanceof Error ? error.message : 'No se pudieron cargar las metas.' }); });
    return () => controller.abort();
  }, [key, month]);

  const current = state?.key === key ? state : null;
  const draftKey = (row: LeadGoalRow) => `${month}:${row.advisorId}`;
  const draft = (row: LeadGoalRow) => drafts[draftKey(row)] ?? { citas: row.citas.goal?.toString() ?? '', clientes: row.clientesNuevos.goal?.toString() ?? '' };
  const changed = (row: LeadGoalRow) => {
    const value = draft(row);
    return value.citas !== (row.citas.goal?.toString() ?? '') || value.clientes !== (row.clientesNuevos.goal?.toString() ?? '');
  };

  const saveGoal = async (row: LeadGoalRow) => {
    const value = draft(row);
    setSaving(row.advisorId);
    setMessage(null);
    try {
      const response = await fetch('/api/leads/metas', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mes: month, asesor_id: row.advisorId, citas: value.citas || null, clientes_nuevos: value.clientes || null }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error ?? 'No se pudo guardar la meta.');
      setDrafts((previous) => { const next = { ...previous }; delete next[draftKey(row)]; return next; });
      setMessage({ tone: 'ok', text: `Meta de ${row.name} guardada para ${monthLabel(month)}.` });
      setRefresh((previous) => previous + 1);
    } catch (error) {
      setMessage({ tone: 'error', text: error instanceof Error ? error.message : 'No se pudo guardar la meta.' });
    } finally {
      setSaving(null);
    }
  };

  const goalInput = (row: LeadGoalRow, field: 'citas' | 'clientes', label: string) => (
    <label className="block">
      <span className="sr-only">{label} de {row.name}</span>
      <input type="number" inputMode="numeric" min={1} max={LEAD_GOAL_MAX} step={1} placeholder="Sin meta" value={draft(row)[field]} disabled={saving !== null}
        onChange={(event) => setDrafts((previous) => ({ ...previous, [draftKey(row)]: { ...draft(row), [field]: event.target.value } }))}
        className="min-h-10 w-24 rounded-lg border border-border px-2 text-right tabular-nums" />
    </label>
  );

  return (
    <section aria-labelledby="leads-metas" className={cn(card, 'p-5')}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="leads-metas" className="font-semibold">{ownOnly ? 'Mis metas' : 'Metas del mes'} · citas y clientes nuevos</h2>
          <p className="mt-1 text-xs text-muted">Citas: realizadas en el mes, según la fecha de la cita. Clientes nuevos: leads cuyo cliente tuvo su primera factura en Odoo ese mes.</p>
        </div>
        <label className="text-sm font-medium">Mes
          <input type="month" value={month} min="2026-01" max={shiftMonth(today, 12)} onChange={(event) => event.target.value && setMonth(event.target.value)}
            className="ml-2 min-h-10 rounded-lg border border-border px-2" />
        </label>
      </div>

      {!current && <p role="status" className="mt-4 flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Cargando metas…</p>}
      {current?.error && <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{current.error}</p>}
      {current?.warnings.map((warning) => <p key={warning} className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{warning}</p>)}

      {current && !current.error && (ownOnly ? (
        current.rows[0] ? (
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <article className="rounded-xl bg-background-light p-4"><p className="mb-2 flex items-center gap-2 text-sm font-medium"><CalendarCheck className="h-4 w-4 text-primary" aria-hidden="true" />Citas realizadas</p><Progress value={current.rows[0].citas} label="Citas realizadas" /></article>
            <article className="rounded-xl bg-background-light p-4"><p className="mb-2 flex items-center gap-2 text-sm font-medium"><UserCheck className="h-4 w-4 text-primary" aria-hidden="true" />Clientes nuevos</p><Progress value={current.rows[0].clientesNuevos} label="Clientes nuevos" /></article>
          </div>
        ) : <p className="mt-4 text-sm text-muted">Tu usuario no está habilitado como asesora.</p>
      ) : (
        <div className="mt-4 overflow-x-auto" role="region" aria-labelledby="leads-metas" tabIndex={0}>
          <table className="w-full min-w-[40rem] text-sm">
            <caption className="sr-only">Avance de citas realizadas y clientes nuevos de cada asesora en {monthLabel(month)}{current.canEdit ? ', con sus metas editables' : ''}.</caption>
            <thead className="text-left text-xs text-muted">
              <tr>
                <th scope="col" className="py-2 pr-3 font-medium">Asesora</th>
                <th scope="col" className="px-3 py-2 font-medium">Citas realizadas</th>
                <th scope="col" className="px-3 py-2 font-medium">Clientes nuevos</th>
                {current.canEdit && <th scope="col" className="px-3 py-2 font-medium">Meta citas</th>}
                {current.canEdit && <th scope="col" className="px-3 py-2 font-medium">Meta clientes nuevos</th>}
                {current.canEdit && <th scope="col" className="py-2 pl-3"><span className="sr-only">Guardar</span></th>}
              </tr>
            </thead>
            <tbody>
              {current.rows.map((row) => (
                <tr key={row.advisorId} className="border-t border-border align-top">
                  <th scope="row" className="py-3 pr-3 text-left font-medium">{row.name}</th>
                  <td className="px-3 py-3"><Progress value={row.citas} label={`Citas de ${row.name}`} /></td>
                  <td className="px-3 py-3"><Progress value={row.clientesNuevos} label={`Clientes nuevos de ${row.name}`} /></td>
                  {current.canEdit && <td className="px-3 py-3">{goalInput(row, 'citas', 'Meta de citas')}</td>}
                  {current.canEdit && <td className="px-3 py-3">{goalInput(row, 'clientes', 'Meta de clientes nuevos')}</td>}
                  {current.canEdit && (
                    <td className="py-3 pl-3 text-right">
                      <button type="button" disabled={saving !== null || !changed(row)} onClick={() => void saveGoal(row)}
                        className="min-h-10 rounded-lg bg-foreground px-3 text-sm font-semibold text-white disabled:opacity-40">
                        {saving === row.advisorId ? 'Guardando…' : 'Guardar'}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
              {current.rows.length === 0 && <tr><td colSpan={6} className="py-4 text-center text-muted">No hay asesoras activas.</td></tr>}
            </tbody>
          </table>
        </div>
      ))}
      {message && <p role={message.tone === 'error' ? 'alert' : 'status'} className={cn('mt-3 rounded-xl p-3 text-sm', message.tone === 'error' ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-800')}>{message.text}</p>}
    </section>
  );
}
