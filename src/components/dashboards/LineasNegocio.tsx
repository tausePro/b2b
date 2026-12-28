'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowRight, Loader2 } from 'lucide-react';
import { roundCurrency } from '@/lib/comisiones/bonoPlataforma';
import { BUSINESS_UNIT_LABELS, type BusinessUnit, type BusinessUnitSummary, type FinancialRange } from '@/lib/gerencia/finanzas';
import { formatMoney, formatMoneyShort, formatPercent, formatSignedPercent } from '@/lib/gerencia/formato';
import { percentChange } from '@/lib/gerencia/resumen';
import { cn } from '@/lib/utils';

const DESCRIPTIONS: Record<BusinessUnit, string> = {
  imprima: 'Ventas de Odoo que no vienen del portal ni son de Empaques', plataforma: 'Ventas de Odoo que nacen de pedidos del portal',
  empaques: 'Soluciones de Empaques', pendiente: 'Productos sin categoría en Odoo',
};
const pending = (value: number | null) => (value === null ? 'Pendiente' : formatMoneyShort(value));

function lineHref(unit: BusinessUnit, { from, to }: FinancialRange) {
  const query = new URLSearchParams({ desde: from, hasta: to });
  if (unit !== 'pendiente') return `/dashboard/gerencia/${unit}?${query}`;
  query.set('unidad', unit);
  return `/dashboard/gerencia?${query}`;
}

/** Los datos de cada línea de negocio, una al lado de la otra. Cada tarjeta abre el dashboard de su línea con el mismo período. */
export function LineasNegocio({ rows, range }: { rows: BusinessUnitSummary[]; range: FinancialRange }) {
  const total = roundCurrency(rows.reduce((sum, row) => sum + row.netSales, 0));
  const profit = rows.some(row => row.profit === null) ? null : roundCurrency(rows.reduce((sum, row) => sum + row.profit!, 0));
  return (
    <section aria-labelledby="lineas-negocio" className="space-y-3">
      <h2 id="lineas-negocio" className="text-lg font-semibold">Líneas de negocio</h2>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {rows.map(row => {
          const variation = percentChange(row.netSales, row.previousSales);
          return (
            <article key={row.unit} aria-labelledby={`linea-${row.unit}`} className="flex flex-col rounded-2xl border border-border bg-white p-5">
              <h3 id={`linea-${row.unit}`} className="font-semibold">{BUSINESS_UNIT_LABELS[row.unit]}</h3>
              <p className="mt-0.5 text-xs text-muted">{DESCRIPTIONS[row.unit]}</p>
              <p className="mt-4 text-sm text-muted">Venta neta sin IVA</p>
              <p className="text-3xl font-semibold tracking-tight tabular-nums">{formatMoneyShort(row.netSales)}</p>
              <p className="mt-2 flex flex-wrap gap-2 text-xs font-medium">
                <span className={cn('rounded-md px-2 py-1 tabular-nums', variation === null ? 'bg-background-light text-muted' : variation >= 0 ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700')}>
                  {variation === null ? 'Sin ventas en el período anterior' : `${formatSignedPercent(variation)} vs período anterior`}</span>
                {total > 0 && <span className="rounded-md bg-background-light px-2 py-1 tabular-nums">{formatPercent(row.netSales / total * 100)} del total</span>}
              </p>
              <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border pt-4 text-sm">
                {([['Utilidad bruta', pending(row.profit)], ['Margen', formatPercent(row.marginPercent)], ['Costo', pending(row.cost)], ['Clientes · facturas', `${row.clientCount} · ${row.invoiceCount}`]] as const).map(([label, value]) => (
                  <div key={label}><dt className="text-muted">{label}</dt><dd className="mt-0.5 font-semibold tabular-nums">{value}</dd></div>
                ))}
              </dl>
              {row.topClients.length > 0 && <div className="mt-4 border-t border-border pt-4 text-sm">
                <p className="text-muted">Clientes que más compraron</p>
                <ol className="mt-2 space-y-1.5">{row.topClients.slice(0, 3).map(client => (
                  <li key={client.id ?? client.name} className="flex justify-between gap-3"><span className="min-w-0 truncate" title={client.name}>{client.name}</span><span className="shrink-0 font-medium tabular-nums">{formatMoneyShort(client.netSales)}</span></li>
                ))}</ol>
              </div>}
              {row.missingCostLines > 0 && <p className="mt-3 text-xs text-amber-800">{row.missingCostLines} líneas sin costo verificado: la utilidad queda pendiente.</p>}
              <Link href={lineHref(row.unit, range)} className="mt-auto inline-flex min-h-11 items-center gap-1 pt-4 text-sm font-semibold text-[#5c7004] underline underline-offset-4">
                Ver {BUSINESS_UNIT_LABELS[row.unit]}<ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </article>
          );
        })}
      </div>
      <p className="text-xs text-muted">Suman {formatMoney(total)} de venta{profit !== null && ` y ${formatMoney(profit)} de utilidad`}, igual que Odoo: cada línea de factura cuenta en una sola. Un cliente puede comprar en varias, así que los clientes no se suman.</p>
    </section>
  );
}

/** El resumen usa cabeceras de factura; las líneas de negocio necesitan una consulta aparte que no frena el resto. */
export default function LineasNegocioPeriodo({ range, refresh }: { range: FinancialRange; refresh: number }) {
  const { from, to } = range;
  const key = `${from}:${to}:${refresh}`;
  const [state, setState] = useState<{ key: string; rows?: BusinessUnitSummary[]; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/gerencia/finanzas?${new URLSearchParams({ desde: from, hasta: to, vista: 'unidades' })}`, { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        const data = await response.json().catch(() => null);
        if (!response.ok || !Array.isArray(data)) throw new Error(data?.error);
        setState({ key, rows: data });
      })
      .catch(error => { if (!controller.signal.aborted) setState({ key, error: (error instanceof Error && error.message) || 'No se pudieron consultar las líneas de negocio. Pulsa Actualizar para reintentar.' }); });
    return () => controller.abort();
  }, [from, to, key]);
  const current = state?.key === key ? state : null;
  if (current?.rows) return <LineasNegocio rows={current.rows} range={range} />;
  if (current?.error) return <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{current.error}</p>;
  return <p role="status" className="flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Consultando Imprima, Plataforma y Empaques…</p>;
}
