'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { getBogotaCalendarDate } from '@/lib/comisiones/bonoPlataforma';
import type { PackagingReport, PackagingRow, PackagingTotals } from '@/lib/gerencia/empaques';
import { formatDateTimeBogota, formatMoney, formatMonthLong, formatPercent, formatSignedPercent, toDisplayName } from '@/lib/gerencia/formato';
import { presetRange } from '@/lib/gerencia/periodos';
import { lastDayOfMonth, percentChange, shiftMonth } from '@/lib/gerencia/resumen';
import ExcelGerencia from './ExcelGerencia';
import styles from './ProductosCliente.module.css';

const quantity = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 3 });
const shortDate = (iso: string) => iso.split('-').reverse().join('/');
const pending = (value: number | null) => (value === null ? 'Pendiente' : formatMoney(value));
const heading = 'px-2 py-3 text-right font-medium text-muted';
const cell = 'border-t border-border px-2 py-3 text-right align-top tabular-nums whitespace-nowrap';
const text = 'border-t border-border px-2 py-3 text-left align-top';

function Lines({ id, title, rows, totals, showCategory }: { id: string; title: string; rows: PackagingRow[]; totals: PackagingTotals; showCategory?: boolean }) {
  return (
    <div className={`${styles.products} overflow-auto rounded-xl border border-border bg-white`} style={{ maxBlockSize: 'min(760px, 80vh)' }} role="region" aria-labelledby={id} tabIndex={0}>
      <table className="w-full border-separate border-spacing-0 text-sm">
        <caption id={id} className="px-2 py-3 text-left font-semibold">{title}</caption>
        <thead className="sticky top-0 z-10 bg-background-light"><tr>
          {['Cliente', 'Fecha', 'Marca o café', 'Producto'].map(label => <th key={label} scope="col" className="px-2 py-3 text-left font-medium text-muted">{label}</th>)}
          {['Cantidad', 'Gramaje', 'Costo', 'Venta', 'Utilidad'].map(label => <th key={label} scope="col" className={heading}>{label}</th>)}
        </tr></thead>
        <tbody>{rows.map(row => (
          <tr key={row.id}>
            <th scope="row" className={`${text} min-w-36 font-medium`}>{toDisplayName(row.client)}
              <span className="block text-xs font-normal text-muted">{row.credit ? 'Nota crédito' : 'Factura'} {row.document}{row.order && ` · Pedido ${row.order}`}</span>
            </th>
            <td data-label="Fecha" className={`${text} whitespace-nowrap tabular-nums`}>{shortDate(row.date)}</td>
            <td data-label="Marca o café" className={text}>{row.brand ?? <span className="text-muted">Sin registrar en Odoo</span>}</td>
            <td data-label="Producto" className={`${text} min-w-44`}>{row.product}{showCategory && <span className="block text-xs text-muted">{row.category}</span>}</td>
            <td data-label="Cantidad" className={cell}>{quantity.format(row.quantity)}</td>
            <td data-label="Gramaje" className="border-t border-border px-2 py-3 text-right align-top">{row.weight ?? '—'}</td>
            <td data-label="Costo" className={cell}>{pending(row.cost)}</td>
            <td data-label="Venta" className={cell}>{formatMoney(row.sale)}</td>
            <td data-label="Utilidad" className={cell}>{pending(row.profit)}</td>
          </tr>
        ))}</tbody>
        {rows.length > 0 && <tfoot><tr className="font-semibold">
          <th scope="row" colSpan={6} className={text}>Total · {totals.clients} clientes · {totals.documents} documentos</th>
          <td data-label="Costo" className={cell}>{pending(totals.cost)}</td>
          <td data-label="Venta" className={cell}>{formatMoney(totals.sales)}</td>
          <td data-label="Utilidad" className={cell}>{pending(totals.profit)}</td>
        </tr></tfoot>}
      </table>
      {rows.length === 0 && <p className="px-3 pb-4 text-sm text-muted">Sin ventas de Empaques facturadas en el período.</p>}
    </div>
  );
}

/** Cuadro mensual de Soluciones de Empaques: cliente, café, producto, gramaje, costo, venta y utilidad de cada línea facturada en Odoo. */
export default function CuadroEmpaques({ initialRange }: { initialRange?: { from: string; to: string } }) {
  const [today] = useState(() => getBogotaCalendarDate());
  const month = today.slice(0, 7);
  const rangeOf = (value: string) => (value === 'anio' ? presetRange('anio', today) : { from: `${value}-01`, to: value === month ? today : lastDayOfMonth(value) });
  const [selected, setSelected] = useState(() => {
    if (!initialRange) return month;
    return ['anio', initialRange.from.slice(0, 7)].find(value => rangeOf(value).from === initialRange.from && rangeOf(value).to === initialRange.to) ?? 'rango';
  });
  const range = selected === 'rango' && initialRange ? initialRange : rangeOf(selected);
  const { from, to } = range;
  const key = `${from}:${to}`;
  const [state, setState] = useState<{ key: string; data?: PackagingReport; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/gerencia/empaques?${new URLSearchParams({ desde: from, hasta: to })}`, { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        const data = await response.json().catch(() => null);
        if (!response.ok || !data) throw new Error(data?.error ?? 'No se pudo consultar Empaques.');
        setState({ key, data });
      })
      .catch(error => { if (!controller.signal.aborted) setState({ key, error: error instanceof Error ? error.message : 'No se pudo consultar Empaques.' }); });
    return () => controller.abort();
  }, [from, to, key]);
  const current = state?.key === key ? state : null;
  const data = current?.data;
  const variation = data && percentChange(data.totals.sales, data.previous.sales);
  const withoutBrand = data ? new Set(data.rows.filter(row => !row.brand).map(row => row.document)).size : 0;
  return (
    <section aria-labelledby="empaques-titulo" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 id="empaques-titulo" className="text-2xl font-semibold tracking-tight">Soluciones de Empaques</h1>
          <p className="mt-1 text-sm text-muted">{data ? `${data.company} · Odoo, consultado ${formatDateTimeBogota(data.generatedAt)}` : 'Ventas facturadas en Odoo, línea por línea.'}</p>
        </div>
        <label className="text-sm font-medium">Período
          <select value={selected} onChange={event => setSelected(event.target.value)} className="mt-1 block min-h-11 rounded-xl border border-border bg-white px-3 text-sm">
            {Array.from({ length: 13 }, (_, index) => shiftMonth(month, -index)).map(value => <option key={value} value={value}>{formatMonthLong(value)}</option>)}
            <option value="anio">Año a la fecha</option>
            {initialRange && selected === 'rango' && <option value="rango">{shortDate(initialRange.from)} a {shortDate(initialRange.to)}</option>}
          </select>
        </label>
      </div>
      {!current && <p role="status" className="flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Consultando Empaques en Odoo…</p>}
      {current?.error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{current.error}</p>}
      {data && <>
        <dl className="grid grid-cols-2 gap-4 rounded-xl border border-border bg-white p-4 lg:grid-cols-5">
          {[
            ['Venta neta sin IVA', formatMoney(data.totals.sales)], ['Costo', pending(data.totals.cost)], ['Utilidad bruta', pending(data.totals.profit)],
            ['Margen', formatPercent(data.totals.marginPercent)], ['Clientes', String(data.totals.clients)],
          ].map(([label, value]) => <div key={label}><dt className="text-sm text-muted">{label}</dt><dd className="mt-1 text-lg font-bold tabular-nums">{value}</dd></div>)}
        </dl>
        <p className="text-sm text-muted">Período anterior ({shortDate(data.previousRange.from)} a {shortDate(data.previousRange.to)}): {formatMoney(data.previous.sales)}{typeof variation === 'number' && ` · ${formatSignedPercent(variation)}`}.</p>
        <div className="flex flex-wrap items-center gap-4">
          <ExcelGerencia key={key} name={`Empaques_${from}_${to}`} source={{ build: async () => (await import('@/lib/informes/gerenciaExcel')).buildPackagingExcel(data) }} />
          <Link href={`/dashboard/gerencia?${new URLSearchParams({ desde: from, hasta: to, unidad: 'empaques' })}`} className="text-sm font-medium text-primary underline underline-offset-4">Ver comisiones y resumen por cliente</Link>
        </div>
        <Lines id="empaques-lineas" title="Ventas de Empaques" rows={data.rows} totals={data.totals} />
        <p className="text-xs text-muted">Fecha de factura, no del pedido. La marca y el gramaje se leen de la descripción y del producto en Odoo; dentro de una misma factura, la marca de la impresión se aplica también a la bolsa.{withoutBrand > 0 && ` ${withoutBrand} documentos no tienen la marca escrita en Odoo.`}</p>
        {data.related.length > 0 && <>
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <strong>{data.related.length} líneas por {formatMoney(data.relatedTotals.sales)} parecen de Empaques, pero Odoo las tiene en otra categoría.</strong> No suman en el cuadro. Si corresponden a Empaques, hay que cambiar la categoría del producto en Odoo; eso también cambia su comisión.
          </p>
          <Lines id="empaques-revisar" title="Por definir: servicios, envíos y bolsas en otra categoría" rows={data.related} totals={data.relatedTotals} showCategory />
        </>}
      </>}
    </section>
  );
}
