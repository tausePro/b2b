'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { UnidadesNegocio } from './UnidadesNegocio';
import ExcelGerencia from './ExcelGerencia';
import { decodeFinancialReport, type FinancialReport, type FinancialReportWire } from '@/lib/gerencia/finanzas';
import { formatMoney, formatMoneyShort } from '@/lib/gerencia/formato';
import { shiftDateYear } from '@/lib/gerencia/resumen';
import { cn } from '@/lib/utils';

const card = 'rounded-2xl border border-border bg-white';
const shiftYear = shiftDateYear;
const change = (current: number | null, previous: number | null) => (current === null || !previous ? null : Math.round((current - previous) / Math.abs(previous) * 1000) / 10);
const dateLabel = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const monthLabel = new Intl.DateTimeFormat('es-CO', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const formatDay = (date: string) => dateLabel.format(new Date(`${date}T12:00:00Z`));

async function loadReport(from: string, to: string, signal: AbortSignal): Promise<FinancialReport> {
  const response = await fetch(`/api/gerencia/finanzas?${new URLSearchParams({ desde: from, hasta: to })}`, { cache: 'no-store', signal });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? 'No se pudo consultar Odoo.');
  return decodeFinancialReport(data as FinancialReportWire);
}

function Comparison({ value, label }: { value: number | null; label: string }) {
  if (value === null) return <span className="rounded-full bg-background-light px-2 py-0.5 text-xs text-muted">Sin base {label}</span>;
  return <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', value >= 0 ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700')}>{value >= 0 ? '↑' : '↓'} {Math.abs(value).toLocaleString('es-CO')} % {label}</span>;
}

/** Resumen ejecutivo para un período elegido por Gerencia (Odoo): ventas, utilidad, margen y facturas, con comparaciones y tendencia. */
export default function ResumenPeriodo({ from, to }: { from: string; to: string }) {
  const key = `${from}:${to}`;
  const [state, setState] = useState<{ key: string; report: FinancialReport | null; lastYear: FinancialReport | null; error: string | null } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([loadReport(from, to, controller.signal), loadReport(shiftYear(from), shiftYear(to), controller.signal).catch(() => null)])
      .then(([report, lastYear]) => setState({ key, report, lastYear, error: null }))
      .catch((error) => { if (!controller.signal.aborted) setState({ key, report: null, lastYear: null, error: error instanceof Error ? error.message : 'No se pudo consultar Odoo.' }); });
    return () => controller.abort();
  }, [key, from, to]);

  const current = state?.key === key ? state : null;
  if (!current) return <p role="status" className="flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Consultando Odoo para el período…</p>;
  if (!current.report) return <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{current.error}</p>;
  const { totals, previousTotals, previousRange, trend, trendGranularity } = current.report;
  const lastYear = current.lastYear?.totals ?? null;
  const maxSales = Math.max(1, ...trend.map((row) => row.netSales));
  const kpis = [
    { title: 'Ventas', value: formatMoneyShort(totals.netSales), current: totals.netSales, previous: previousTotals.netSales, yearAgo: lastYear?.netSales ?? null },
    { title: 'Utilidad', value: totals.profit === null ? '—' : formatMoneyShort(totals.profit), current: totals.profit, previous: previousTotals.profit, yearAgo: lastYear?.profit ?? null },
    { title: 'Margen', value: totals.marginPercent === null ? '—' : `${totals.marginPercent.toLocaleString('es-CO', { maximumFractionDigits: 1 })} %`, current: null, previous: null, yearAgo: null },
    { title: 'Facturas', value: totals.invoiceCount.toLocaleString('es-CO'), current: totals.invoiceCount, previous: previousTotals.invoiceCount, yearAgo: lastYear?.invoiceCount ?? null },
  ];
  return (
    <section aria-labelledby="periodo-personalizado" className="space-y-4">
      <p id="periodo-personalizado" className="text-sm text-muted">
        Fuente: Odoo · facturas publicadas del <strong className="text-foreground">{formatDay(from)}</strong> al <strong className="text-foreground">{formatDay(to)}</strong>.
        Se compara con el período anterior ({formatDay(previousRange.from)} al {formatDay(previousRange.to)}) y con el mismo período del año anterior.
      </p>
      <ExcelGerencia key={key} name={`Resumen_${from}_${to}`}
        source={{ build: async () => (await import('@/lib/informes/gerenciaExcel')).buildPeriodExcel(current.report!, current.lastYear) }} />
      <UnidadesNegocio range={current.report.range} rows={current.report.businessUnits} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((kpi) => (
          <article key={kpi.title} className={cn(card, 'p-5')}>
            <h3 className="text-sm text-muted">{kpi.title}</h3>
            <p className="mt-2 text-3xl font-semibold tabular-nums">{kpi.value}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {kpi.title === 'Margen' ? <>
                {previousTotals.marginPercent !== null && totals.marginPercent !== null && <span className="rounded-full bg-background-light px-2 py-0.5 text-xs">{(totals.marginPercent - previousTotals.marginPercent >= 0 ? '+' : '') + (totals.marginPercent - previousTotals.marginPercent).toLocaleString('es-CO', { maximumFractionDigits: 1 })} pp vs anterior</span>}
                {lastYear?.marginPercent != null && totals.marginPercent !== null && <span className="rounded-full bg-background-light px-2 py-0.5 text-xs">{(totals.marginPercent - lastYear.marginPercent >= 0 ? '+' : '') + (totals.marginPercent - lastYear.marginPercent).toLocaleString('es-CO', { maximumFractionDigits: 1 })} pp vs año anterior</span>}
              </> : <>
                <Comparison value={change(kpi.current, kpi.previous)} label="vs anterior" />
                <Comparison value={change(kpi.current, kpi.yearAgo)} label="vs año anterior" />
              </>}
            </div>
            {kpi.title === 'Facturas' && <p className="mt-2 text-xs text-muted">{totals.clientCount} clientes · ticket {totals.averageInvoice === null ? '—' : formatMoneyShort(totals.averageInvoice)}</p>}
          </article>
        ))}
      </div>
      <figure className={cn(card, 'p-5')}>
        <figcaption className="font-semibold">Ventas sin IVA por {trendGranularity === 'month' ? 'mes' : 'día'}</figcaption>
        <ol className="mt-6 flex h-48 items-end gap-1 overflow-x-auto">
          {trend.map((row) => {
            const label = trendGranularity === 'month' ? monthLabel.format(new Date(`${row.date}-01T12:00:00Z`)) : String(Number(row.date.slice(8)));
            return (
              <li key={row.date} className="group relative flex h-full min-w-4 flex-1 flex-col items-center justify-end">
                <div tabIndex={0} aria-label={`${trendGranularity === 'month' ? label : formatDay(row.date)}: ventas ${formatMoney(row.netSales)}`}
                  className="w-full rounded-t bg-primary outline-none group-hover:bg-primary-dark focus-visible:ring-2 focus-visible:ring-foreground" style={{ height: `${Math.max(2, Math.round(row.netSales / maxSales * 100))}%` }} />
                <span className="mt-1 text-[10px] capitalize text-muted">{label}</span>
                <span role="presentation" className="pointer-events-none absolute bottom-full z-10 mb-1 hidden whitespace-nowrap rounded bg-foreground px-2 py-1 text-xs text-white group-hover:block group-focus-within:block">{formatMoneyShort(row.netSales)}</span>
              </li>
            );
          })}
        </ol>
      </figure>
    </section>
  );
}
