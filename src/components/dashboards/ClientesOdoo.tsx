'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { getBogotaCalendarDate } from '@/lib/comisiones/bonoPlataforma';
import { purchaseHistoryRange } from '@/lib/compras/historial';
import { formatMoney, toDisplayName } from '@/lib/gerencia/formato';
import { presetRange } from '@/lib/gerencia/periodos';
import { filterCustomers, type CustomerSalesList } from '@/lib/gerencia/productosCliente';
import ExcelGerencia from './ExcelGerencia';
import styles from './ProductosCliente.module.css';

type Period = { from: string; to: string };
const cell = 'border-t border-border px-4 py-3 text-right align-top tabular-nums whitespace-nowrap';
const input = 'mt-1 block min-h-11 rounded-lg border border-border bg-white px-3 text-sm';
const button = 'inline-flex min-h-11 items-center justify-center rounded-lg border border-border bg-white px-3 py-2 text-sm font-medium hover:bg-background-light focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
const shortDate = (iso: string | null) => iso?.split('-').reverse().join('/') ?? '—';

/** Todos los clientes facturados en Odoo en el período, estén o no en la plataforma. Cada uno abre su informe de ventas. */
export default function ClientesOdoo({ query, onSelect }: { query: string; onSelect: (id: number, period: Period) => void }) {
  const [today] = useState(() => getBogotaCalendarDate());
  const [range, setRange] = useState<Period>(() => purchaseHistoryRange(today));
  const [draft, setDraft] = useState(range);
  const [portal, setPortal] = useState<'todos' | 'plataforma' | 'odoo'>('todos');
  const [state, setState] = useState<{ key: string; data?: CustomerSalesList; error?: string }>();
  const key = `${range.from}:${range.to}`;
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/gerencia/productos-cliente?${new URLSearchParams({ vista: 'clientes', desde: range.from, hasta: range.to })}`, { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        const data = await response.json().catch(() => null);
        if (!response.ok || !data) throw new Error(data?.error ?? 'No se pudieron consultar los clientes en Odoo.');
        setState({ key, data });
      })
      .catch(error => { if (!controller.signal.aborted) setState({ key, error: error instanceof Error ? error.message : 'No se pudieron consultar los clientes en Odoo.' }); });
    return () => controller.abort();
  }, [key, range.from, range.to]);
  function apply(period: Period) {
    setDraft(period);
    setRange(period);
  }
  const current = state?.key === key ? state : null;
  const data = current?.data;
  const visible = data ? filterCustomers(data.customers, query, portal) : [];
  return (
    <section aria-labelledby="clientes-odoo" className="space-y-3">
      <h2 id="clientes-odoo" className="text-lg font-semibold">Clientes con ventas en Odoo</h2>
      <form className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-white p-4" onSubmit={event => { event.preventDefault(); setRange(draft); }}>
        <label className="text-sm font-medium">Desde<input type="date" required value={draft.from} max={draft.to || today} onChange={event => setDraft({ ...draft, from: event.target.value })} className={input} /></label>
        <label className="text-sm font-medium">Hasta<input type="date" required value={draft.to} min={draft.from || undefined} max={today} onChange={event => setDraft({ ...draft, to: event.target.value })} className={input} /></label>
        <button type="submit" className={button}>Aplicar período</button>
        <button type="button" className={button} onClick={() => apply(presetRange('mes_anterior', today))}>Mes anterior</button>
        <button type="button" className={button} onClick={() => apply(presetRange('anio', today))}>Año a la fecha</button>
        <label className="text-sm font-medium">Mostrar
          <select value={portal} onChange={event => setPortal(event.target.value as typeof portal)} className={input}>
            <option value="todos">Todos los clientes</option><option value="plataforma">En la plataforma</option><option value="odoo">Aún no están en la plataforma</option>
          </select>
        </label>
      </form>
      {!current && <p role="status" className="flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Consultando las ventas de todos los clientes…</p>}
      {current?.error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{current.error}</p>}
      {data && <>
        <div className="flex flex-wrap items-center gap-3">
          <ExcelGerencia key={`${key}:${portal}:${query}`} name={`Ventas_por_cliente_${range.from}_${range.to}`}
            source={{ build: async () => (await import('@/lib/informes/gerenciaExcel')).buildCustomersExcel(data, visible) }} />
          <p className="text-sm text-muted" aria-live="polite">{visible.length === data.customers.length ? `${visible.length} clientes` : `${visible.length} de ${data.customers.length} clientes`} · {formatMoney(visible.reduce((sum, row) => sum + row.netSales, 0))} de venta neta sin IVA</p>
        </div>
        <div className={`${styles.products} overflow-auto rounded-xl border border-border bg-white`} style={{ maxBlockSize: 'min(720px, 80vh)' }} role="region" aria-labelledby="clientes-odoo" tabIndex={0}>
          <table className="w-full border-separate border-spacing-0 text-sm">
            <caption className="sr-only">Ventas por cliente del {shortDate(data.range.from)} al {shortDate(data.range.to)}, sin IVA y menos notas crédito</caption>
            <thead className="sticky top-0 z-10 bg-background-light"><tr>
              <th scope="col" className="px-4 py-3 text-left font-medium text-muted">Cliente</th>
              {['Venta neta sin IVA', 'Facturas', 'Notas crédito', 'Última factura', 'Informe'].map(label => <th key={label} scope="col" className="px-4 py-3 text-right font-medium text-muted">{label}</th>)}
            </tr></thead>
            <tbody>{visible.map(row => (
              <tr key={row.id}>
                <th scope="row" className="min-w-56 border-t border-border px-4 py-3 text-left align-top font-medium">{row.name}
                  <span className="mt-1 block text-xs font-normal text-muted">NIT: {row.vat ?? 'No registrado'} · {row.inPortal ? 'En la plataforma' : 'Solo en Odoo'}{row.advisor && ` · ${toDisplayName(row.advisor)}`}</span>
                </th>
                <td data-label="Venta neta sin IVA" className={`${cell} font-semibold`}>{formatMoney(row.netSales)}</td>
                <td data-label="Facturas" className={cell}>{row.invoiceCount}</td>
                <td data-label="Notas crédito" className={cell}>{row.creditCount}</td>
                <td data-label="Última factura" className={cell}>{shortDate(row.lastInvoiceDate)}</td>
                <td className={cell}><button type="button" className={button} aria-label={`Ver informe de ${row.name}`} onClick={() => onSelect(row.id, data.range)}>Ver informe</button></td>
              </tr>
            ))}</tbody>
          </table>
          {visible.length === 0 && <p className="px-4 pb-4 text-sm text-muted">Ningún cliente con ventas en el período coincide. Pulsa Buscar para incluir a los que no compraron en estas fechas.</p>}
        </div>
      </>}
    </section>
  );
}
