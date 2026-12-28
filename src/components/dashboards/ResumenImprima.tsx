'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { getBogotaCalendarDate } from '@/lib/comisiones/bonoPlataforma';
import { decodeFinancialReport, type FinancialGroup, type FinancialReport } from '@/lib/gerencia/finanzas';
import { formatDateTimeBogota, formatMoney, formatMoneyShort, formatMonthShort, formatPercent, formatSignedPercent, toDisplayName } from '@/lib/gerencia/formato';
import { presetRange } from '@/lib/gerencia/periodos';
import { percentChange } from '@/lib/gerencia/resumen';
import ExcelGerencia from './ExcelGerencia';
import SelectorPeriodo from './SelectorPeriodo';
import styles from './ProductosCliente.module.css';

const card = 'rounded-2xl border border-border bg-white';
const cell = 'border-t border-border px-4 py-3 text-right align-top tabular-nums whitespace-nowrap';
const pending = (value: number | null) => (value === null ? 'Pendiente' : formatMoney(value));
const shortDate = (iso: string) => iso.split('-').reverse().join('/');

function Ranking({ id, title, label, groups, total, person }: { id: string; title: string; label: string; groups: FinancialGroup[]; total: number; person?: boolean }) {
  const rows = groups.filter(group => group.lineCount > 0).slice(0, 10);
  return (
    <div className={`${styles.products} overflow-x-auto ${card}`} role="region" aria-labelledby={id} tabIndex={0}>
      <table className="w-full border-separate border-spacing-0 text-sm">
        <caption id={id} className="px-4 py-4 text-left font-semibold">{title}</caption>
        <thead className="bg-background-light text-muted"><tr>
          <th scope="col" className="px-4 py-3 text-left font-medium">{label}</th>
          {['Venta neta', 'Participación', 'Utilidad', 'Margen'].map(name => <th key={name} scope="col" className="px-4 py-3 text-right font-medium">{name}</th>)}
        </tr></thead>
        <tbody>{rows.map(group => (
          <tr key={group.key}>
            <th scope="row" className="min-w-48 border-t border-border px-4 py-3 text-left align-top font-medium">{person ? toDisplayName(group.name) : group.name.replace(/^\[[^\]]*\]\s*/, '')}</th>
            <td data-label="Venta neta" className={`${cell} font-semibold`}>{formatMoney(group.netSales)}</td>
            <td data-label="Participación" className={cell}>{formatPercent(total > 0 ? group.netSales / total * 100 : null)}</td>
            <td data-label="Utilidad" className={cell}>{pending(group.profit)}</td>
            <td data-label="Margen" className={cell}>{formatPercent(group.marginPercent)}</td>
          </tr>
        ))}</tbody>
      </table>
      {rows.length === 0 && <p className="px-4 pb-4 text-sm text-muted">Sin ventas en el período.</p>}
    </div>
  );
}

/** Dashboard de Imprima tradicional: lo facturado en Odoo que no viene del portal ni es de Empaques. */
export default function ResumenImprima({ initialRange }: { initialRange?: { from: string; to: string } }) {
  const [today] = useState(() => getBogotaCalendarDate());
  const [range, setRange] = useState(() => initialRange ?? presetRange('mes', today));
  const query = new URLSearchParams({ desde: range.from, hasta: range.to, unidad: 'imprima' }).toString();
  const [state, setState] = useState<{ key: string; report?: FinancialReport; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/gerencia/finanzas?${query}`, { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        const data = await response.json().catch(() => null);
        if (!response.ok || !data) throw new Error(data?.error ?? 'No se pudo consultar Odoo.');
        setState({ key: query, report: decodeFinancialReport(data) });
      })
      .catch(error => { if (!controller.signal.aborted) setState({ key: query, error: error instanceof Error ? error.message : 'No se pudo consultar Odoo.' }); });
    return () => controller.abort();
  }, [query]);
  const current = state?.key === query ? state : null;
  const report = current?.report;
  const max = Math.max(1, ...(report?.trend ?? []).map(point => point.netSales));
  const chip = (value: number | null) => (value === null ? 'Sin base de comparación' : `${formatSignedPercent(value)} vs período anterior`);
  return (
    <section aria-labelledby="imprima-titulo" className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 id="imprima-titulo" className="text-2xl font-semibold tracking-tight">Imprima · Odoo</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">Facturación de Odoo sin los pedidos de la plataforma ni Empaques, que tienen su propio resumen.{report && ` Del ${shortDate(report.range.from)} al ${shortDate(report.range.to)}, consultado ${formatDateTimeBogota(report.generatedAt)}`}</p>
        </div>
        <SelectorPeriodo range={range} today={today} onChange={setRange} />
      </div>
      {!current && <p role="status" className="flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Consultando la facturación en Odoo…</p>}
      {current?.error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{current.error}</p>}
      {report && <>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[
            ['Venta neta sin IVA', formatMoneyShort(report.totals.netSales), chip(percentChange(report.totals.netSales, report.previousTotals.netSales))],
            ['Utilidad bruta', report.totals.profit === null ? 'Pendiente' : formatMoneyShort(report.totals.profit), report.totals.profit === null || report.previousTotals.profit === null
              ? `${report.totals.missingCostLines} líneas sin costo verificado` : chip(percentChange(report.totals.profit, report.previousTotals.profit))],
            ['Margen bruto', formatPercent(report.totals.marginPercent), `Período anterior: ${formatPercent(report.previousTotals.marginPercent)}`],
            ['Clientes', String(report.totals.clientCount), `${report.totals.invoiceCount} facturas · ${report.totals.creditNoteCount} notas crédito`],
          ].map(([title, value, detail]) => (
            <article key={title} className={`${card} p-5`}><h2 className="text-sm text-muted">{title}</h2><p className="mt-2 text-3xl font-semibold tracking-tight tabular-nums">{value}</p><p className="mt-2 text-xs font-medium text-muted">{detail}</p></article>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <ExcelGerencia key={query} name={`Imprima_${range.from}_${range.to}`} source={{ url: `/api/gerencia/finanzas?${query}`, report }} />
          <Link href={`/dashboard/gerencia?${query}`} className="text-sm font-medium text-[#5c7004] underline underline-offset-4">Ver facturas y detalle por línea</Link>
        </div>
        {report.trend.length > 1 && <figure className={`${card} p-5`}>
          <figcaption className="font-semibold">Ventas {report.trendGranularity === 'month' ? 'por mes' : 'por día'}</figcaption>
          <ol className="mt-4 flex h-40 items-end gap-1">{report.trend.map(point => (
            <li key={point.date} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end" title={`${report.trendGranularity === 'month' ? formatMonthShort(point.date) : shortDate(point.date)}: ${formatMoney(point.netSales)}`}>
              <span className="sr-only">{point.date}: {formatMoney(point.netSales)}</span>
              <span aria-hidden="true" className="w-full rounded-t bg-primary" style={{ height: `${Math.max(1, point.netSales / max * 100)}%` }} />
              <span aria-hidden="true" className="mt-1 text-[10px] text-muted">{report.trendGranularity === 'month' ? formatMonthShort(point.date) : Number(point.date.slice(8))}</span>
            </li>
          ))}</ol>
        </figure>}
        <Ranking id="imprima-clientes" title="Clientes que más compraron" label="Cliente" groups={report.clients} total={report.totals.netSales} />
        <Ranking id="imprima-asesoras" title="Ventas por asesora" label="Asesora" groups={report.advisors} total={report.totals.netSales} person />
        <Ranking id="imprima-productos" title="Productos más vendidos" label="Producto" groups={report.products} total={report.totals.netSales} />
      </>}
    </section>
  );
}
