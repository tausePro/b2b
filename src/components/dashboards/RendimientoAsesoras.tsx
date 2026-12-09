'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, Loader2 } from 'lucide-react';
import type { AdvisorPerformanceReport, AdvisorPerformanceRow } from '@/lib/gerencia/rendimientoAsesoras.server';
import { getBogotaCalendarDate } from '@/lib/comisiones/bonoPlataforma';
import { formatMoney, formatMoneyShort } from '@/lib/gerencia/formato';
import { lastDayOfMonth, shiftMonth } from '@/lib/gerencia/resumen';
import { cn } from '@/lib/utils';

type Preset = 'mes' | 'mes_anterior' | 'anio' | 'personalizado';
type SortKey = 'name' | 'sales' | 'changeVsPrevious' | 'changeVsPreviousYear' | 'goalProgress' | 'profit' | 'marginPercent' | 'invoiceCount' | 'clientCount' | 'averageInvoice' | 'lowMarginSales' | 'portalOrders' | 'leads';

const PRESETS: { value: Preset; label: string }[] = [
  { value: 'mes', label: 'Mes en curso' }, { value: 'mes_anterior', label: 'Mes anterior' }, { value: 'anio', label: 'Año a la fecha' }, { value: 'personalizado', label: 'Personalizado' },
];
const card = 'rounded-2xl border border-border bg-white';
const pct = (value: number | null) => (value === null ? '—' : `${value > 0 ? '+' : ''}${value.toLocaleString('es-CO', { maximumFractionDigits: 1 })} %`);
const dateLabel = (date: string) => new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));

function presetRange(preset: Exclude<Preset, 'personalizado'>, today: string) {
  const month = today.slice(0, 7);
  if (preset === 'mes') return { from: `${month}-01`, to: today };
  if (preset === 'anio') return { from: `${today.slice(0, 4)}-01-01`, to: today };
  const previous = shiftMonth(month, -1);
  return { from: `${previous}-01`, to: lastDayOfMonth(previous) };
}

const sortValue = (row: AdvisorPerformanceRow, key: SortKey): number | string => {
  if (key === 'name') return row.name;
  if (key === 'portalOrders') return row.portalOrders.value;
  if (key === 'leads') return row.leads.assigned;
  return row[key] ?? -Infinity;
};

/** Analítica de ventas · rendimiento de las asesoras (Odoo) en el período elegido. */
export default function RendimientoAsesoras() {
  const [today] = useState(() => getBogotaCalendarDate());
  const [preset, setPreset] = useState<Preset>('mes');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [applied, setApplied] = useState(() => presetRange('mes', getBogotaCalendarDate()));
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'sales', desc: true });
  const [state, setState] = useState<{ key: string; data: AdvisorPerformanceReport | null; error: string | null } | null>(null);
  const key = `${applied.from}:${applied.to}`;

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/gerencia/rendimiento-asesoras?${new URLSearchParams({ desde: applied.from, hasta: applied.to })}`, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null);
        if (!response.ok) throw new Error(data?.error ?? 'No se pudo consultar Odoo.');
        setState({ key, data, error: null });
      })
      .catch((error) => { if (!controller.signal.aborted) setState({ key, data: null, error: error instanceof Error ? error.message : 'No se pudo consultar Odoo.' }); });
    return () => controller.abort();
  }, [key, applied.from, applied.to]);

  const current = state?.key === key ? state : null;
  const report = current?.data;
  const rows = report ? [...report.rows].sort((a, b) => {
    const [x, y] = [sortValue(a, sort.key), sortValue(b, sort.key)];
    const result = typeof x === 'string' ? x.localeCompare(String(y), 'es') : (x as number) - (y as number);
    return sort.desc ? -result : result;
  }) : [];
  const maxSales = Math.max(1, ...rows.map((row) => row.sales));
  const header = (label: string, sortKey: SortKey, align = 'text-right') => (
    <th scope="col" aria-sort={sort.key === sortKey ? (sort.desc ? 'descending' : 'ascending') : 'none'} className={cn('px-3 py-3 font-medium text-muted', align)}>
      <button type="button" onClick={() => setSort({ key: sortKey, desc: sort.key === sortKey ? !sort.desc : sortKey !== 'name' })} className="inline-flex items-center gap-1 hover:text-foreground">
        {label}{sort.key === sortKey && (sort.desc ? <ArrowDown className="h-3 w-3" aria-hidden="true" /> : <ArrowUp className="h-3 w-3" aria-hidden="true" />)}
      </button>
    </th>
  );

  return (
    <section aria-labelledby="rendimiento-asesoras" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="rendimiento-asesoras" className="text-lg font-semibold">Rendimiento de asesoras</h2>
          <p className="text-sm text-muted">Fuente: Odoo · facturas publicadas por vendedor{report ? ` del ${dateLabel(report.range.from)} al ${dateLabel(report.range.to)}` : ''}.</p>
        </div>
        <div role="group" aria-label="Período" className="flex flex-wrap rounded-xl border border-border bg-white p-1">
          {PRESETS.map((option) => (
            <button key={option.value} type="button" aria-pressed={preset === option.value}
              onClick={() => { setPreset(option.value); if (option.value !== 'personalizado') setApplied(presetRange(option.value, today)); }}
              className={cn('min-h-9 rounded-lg px-3 text-sm font-medium', preset === option.value ? 'bg-foreground text-white' : 'text-muted hover:text-foreground')}>
              {option.label}
            </button>
          ))}
        </div>
      </div>
      {preset === 'personalizado' && (
        <form className="flex flex-wrap items-end gap-3 rounded-2xl border border-border bg-white p-4" onSubmit={(event) => { event.preventDefault(); if (custom.from && custom.to && custom.from <= custom.to) setApplied({ ...custom }); }}>
          <label className="text-sm font-medium">Desde<input type="date" required value={custom.from} max={custom.to || today} onChange={(event) => setCustom((value) => ({ ...value, from: event.target.value }))} className="mt-1 block min-h-11 rounded-xl border border-border px-3 text-sm" /></label>
          <label className="text-sm font-medium">Hasta<input type="date" required value={custom.to} min={custom.from || undefined} max={today} onChange={(event) => setCustom((value) => ({ ...value, to: event.target.value }))} className="mt-1 block min-h-11 rounded-xl border border-border px-3 text-sm" /></label>
          <button type="submit" className="inline-flex min-h-11 items-center rounded-xl bg-foreground px-4 text-sm font-semibold text-white">Ver período</button>
          <p className="w-full text-xs text-muted">Hasta 366 días. La meta aparece cuando el período es un solo mes.</p>
        </form>
      )}

      {!current && <p role="status" className="flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Consultando Odoo; puede tardar unos segundos…</p>}
      {current?.error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{current.error}</p>}
      {report && <>
        <p className="text-sm">Ventas del equipo: <strong>{formatMoney(report.totals.sales)}</strong> · {pct(report.totals.previousSales ? Math.round((report.totals.sales - report.totals.previousSales) / report.totals.previousSales * 1000) / 10 : null)} vs período anterior · {pct(report.totals.previousYearSales ? Math.round((report.totals.sales - report.totals.previousYearSales) / report.totals.previousYearSales * 1000) / 10 : null)} vs año anterior</p>
        <figure className={cn(card, 'p-5')}>
          <figcaption className="font-semibold">Ventas por asesora</figcaption>
          <ul className="mt-4 space-y-2">
            {rows.map((row) => (
              <li key={row.key} className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3 text-sm">
                <span className="truncate">{row.name}</span>
                <span className="h-3 rounded-full bg-background-light" aria-hidden="true"><span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(0, row.sales / maxSales * 100)}%` }} /></span>
                <span className="font-semibold tabular-nums">{formatMoneyShort(row.sales)}</span>
              </li>
            ))}
          </ul>
        </figure>
        <div className={cn(card, 'overflow-x-auto')} role="region" aria-labelledby="tabla-asesoras" tabIndex={0}>
          <table className="w-full min-w-[64rem] text-sm">
            <caption id="tabla-asesoras" className="px-4 py-3 text-left font-semibold">Detalle por asesora · clic en una columna para ordenar</caption>
            <thead className="bg-background-light"><tr>
              {header('Asesora', 'name', 'text-left')}{header('Ventas', 'sales')}{header('vs anterior', 'changeVsPrevious')}{header('vs año ant.', 'changeVsPreviousYear')}
              {report.singleMonth && header('Meta', 'goalProgress')}{header('Utilidad', 'profit')}{header('Margen', 'marginPercent')}{header('Facturas', 'invoiceCount')}
              {header('Clientes', 'clientCount')}{header('Ticket', 'averageInvoice')}{header('Margen <15%', 'lowMarginSales')}{header('Pedidos plataforma', 'portalOrders')}{header('Leads', 'leads')}
            </tr></thead>
            <tbody>{rows.map((row) => (
              <tr key={row.key} className="border-t border-border">
                <th scope="row" className="px-3 py-3 text-left font-medium">{row.name}</th>
                <td className="px-3 py-3 text-right font-semibold tabular-nums">{formatMoney(row.sales)}</td>
                <td className={cn('px-3 py-3 text-right tabular-nums', (row.changeVsPrevious ?? 0) < 0 ? 'text-red-700' : 'text-emerald-700')}>{pct(row.changeVsPrevious)}</td>
                <td className={cn('px-3 py-3 text-right tabular-nums', (row.changeVsPreviousYear ?? 0) < 0 ? 'text-red-700' : 'text-emerald-700')}>{pct(row.changeVsPreviousYear)}</td>
                {report.singleMonth && <td className="px-3 py-3 text-right tabular-nums">{row.goal ? <>{row.goalProgress?.toLocaleString('es-CO')} %<span className="block text-xs text-muted">de {formatMoneyShort(row.goal)}</span></> : <span className="text-muted">Sin meta</span>}</td>}
                <td className="px-3 py-3 text-right tabular-nums">{row.profit === null ? '—' : formatMoneyShort(row.profit)}</td>
                <td className="px-3 py-3 text-right tabular-nums">{row.marginPercent === null ? '—' : `${row.marginPercent.toLocaleString('es-CO', { maximumFractionDigits: 1 })} %`}</td>
                <td className="px-3 py-3 text-right tabular-nums">{row.invoiceCount}</td>
                <td className="px-3 py-3 text-right tabular-nums">{row.clientCount}</td>
                <td className="px-3 py-3 text-right tabular-nums">{row.averageInvoice === null ? '—' : formatMoneyShort(row.averageInvoice)}</td>
                <td className="px-3 py-3 text-right tabular-nums">{row.lowMarginSales ? formatMoneyShort(row.lowMarginSales) : '—'}{row.veryLowMarginSales !== 0 && <span className="block text-xs text-muted">&lt;10 %: {formatMoneyShort(row.veryLowMarginSales)}</span>}</td>
                <td className="px-3 py-3 text-right tabular-nums">{row.portalOrders.count}{row.portalOrders.count > 0 && <span className="block text-xs text-muted">{formatMoneyShort(row.portalOrders.value)}</span>}</td>
                <td className="px-3 py-3 text-right tabular-nums">{row.leads.assigned}{row.leads.assigned > 0 && <span className="block text-xs text-muted">{row.leads.converted} convertidos</span>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <p className="text-xs text-muted">
          Ventas, utilidad y margen: facturas menos notas crédito, sin IVA, por vendedor de la factura en Odoo. Pedidos plataforma: pedidos aprobados en el portal de las empresas asignadas a cada asesora.
          Leads: asignados en el período. Para el detalle diario de clientes y alertas, abre el <Link href="/dashboard/tablero-comercial" className="font-medium text-[#5c7004] underline underline-offset-2">tablero comercial</Link>.
        </p>
      </>}
    </section>
  );
}
