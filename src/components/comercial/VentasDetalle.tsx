'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2, Search, X } from 'lucide-react';
import type { AdvisorSalesDetail } from '@/lib/comercial/ventasDetalle';
import { normalizeSearchText } from '@/lib/busqueda/buscar';
import { cn, formatCOP } from '@/lib/utils';
import { card, dateLabel, monthLabel } from './formato';

export type SalesDetailState = { data: AdvisorSalesDetail | null; error: string | null; loading: boolean };
const quantityFormatter = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 3 });

/** Carga (una vez por asesora) el detalle de ventas del mes cuando se necesita: al abrirlo o al generar el informe. */
export function useSalesDetail(advisorId: string, enabled: boolean): SalesDetailState {
  const [state, setState] = useState<{ advisorId: string; data: AdvisorSalesDetail | null; error: string | null } | null>(null);
  const loaded = state?.advisorId === advisorId;
  useEffect(() => {
    if (!enabled || loaded) return;
    const controller = new AbortController();
    fetch(`/api/comercial/tablero/ventas?asesora=${encodeURIComponent(advisorId)}`, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null);
        if (!response.ok) throw new Error(data?.error ?? 'No se pudo cargar el detalle de ventas.');
        if (data?.advisorId !== advisorId || !Array.isArray(data.clients)) throw new Error('La respuesta no corresponde a la asesora consultada.');
        setState({ advisorId, data, error: null });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setState({ advisorId, data: null, error: error instanceof Error ? error.message : 'No se pudo cargar el detalle de ventas.' });
      });
    return () => controller.abort();
  }, [advisorId, enabled, loaded]);
  return { data: loaded ? state.data : null, error: loaded ? state.error : null, loading: enabled && !loaded };
}

/** Qué vendió la asesora en el mes: clientes ordenados por valor, con sus productos y facturas. */
export default function VentasDetalle({ state, onClose }: { state: SalesDetailState; onClose: () => void }) {
  const [search, setSearch] = useState('');
  const data = state.data;
  const needle = normalizeSearchText(search);
  const clients = (data?.clients ?? []).filter((client) => !needle
    || normalizeSearchText(client.name).includes(needle)
    || client.products.some((product) => normalizeSearchText(`${product.sku ?? ''} ${product.name}`).includes(needle)));
  return (
    <section aria-labelledby="detalle-ventas" className={card}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="detalle-ventas" className="font-semibold">Qué vendió y a quién{data ? ` · ${monthLabel(data.range.from)}` : ''}</h2>
          <p className="mt-1 text-sm text-muted">Facturas publicadas en Odoo con su nombre, sin IVA; las notas crédito restan. Abre cada cliente para ver sus productos y facturas.</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Cerrar el detalle de ventas" className="rounded-lg p-2 text-muted hover:bg-background-light focus-visible:outline-2 focus-visible:outline-primary"><X className="h-5 w-5" aria-hidden="true" /></button>
      </div>
      {state.loading && <p role="status" className="mt-4 flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Consultando las facturas del mes en Odoo…</p>}
      {state.error && <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{state.error}</p>}
      {data && (
        <>
          <dl className="mt-4 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            <div className="rounded-xl bg-background-light p-3"><dt className="text-xs text-muted">Ventas del mes</dt><dd className="font-semibold tabular-nums">{formatCOP(data.total)}</dd></div>
            <div className="rounded-xl bg-background-light p-3"><dt className="text-xs text-muted">Clientes</dt><dd className="font-semibold tabular-nums">{data.clients.length}</dd></div>
            <div className="rounded-xl bg-background-light p-3"><dt className="text-xs text-muted">Facturas</dt><dd className="font-semibold tabular-nums">{data.invoiceCount}</dd></div>
            <div className="rounded-xl bg-background-light p-3"><dt className="text-xs text-muted">Notas crédito</dt><dd className="font-semibold tabular-nums">{data.creditNoteCount}</dd></div>
          </dl>
          {data.clients.length > 6 && (
            <label className="relative mt-3 block max-w-sm">
              <span className="sr-only">Buscar cliente o producto</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
              <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar cliente, producto o SKU…" className="min-h-11 w-full rounded-xl border border-border bg-white pl-9 pr-3 text-sm" />
            </label>
          )}
          <ul className="mt-3 divide-y divide-border rounded-xl border border-border">
            {clients.map((client) => (
              <li key={client.partnerId ?? client.name}>
                <details>
                  <summary className="flex cursor-pointer flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 hover:bg-background-light">
                    <span className="min-w-0 font-medium">{client.name}<span className="ml-2 text-xs font-normal text-muted">{client.invoiceCount} {client.invoiceCount === 1 ? 'factura' : 'facturas'}{client.creditNoteCount ? ` · ${client.creditNoteCount} NC` : ''} · {client.products.length} {client.products.length === 1 ? 'producto' : 'productos'}</span></span>
                    <span className="tabular-nums"><strong className={cn(client.netSales < 0 && 'text-red-700')}>{formatCOP(client.netSales)}</strong>{client.sharePercent !== null && <span className="ml-2 text-xs text-muted">{client.sharePercent.toLocaleString('es-CO')} %</span>}</span>
                  </summary>
                  <div className="space-y-3 px-4 pb-4">
                    <div className="overflow-x-auto" role="region" aria-label={`Productos vendidos a ${client.name}`} tabIndex={0}>
                      <table className="w-full min-w-[30rem] text-sm">
                        <caption className="sr-only">Productos facturados a {client.name} en el mes: cantidad y valor sin IVA.</caption>
                        <thead className="text-left text-xs text-muted"><tr><th scope="col" className="py-1.5 pr-3 font-medium">Producto</th><th scope="col" className="px-3 py-1.5 text-right font-medium">Cantidad</th><th scope="col" className="py-1.5 pl-3 text-right font-medium">Valor</th></tr></thead>
                        <tbody>
                          {client.products.map((product) => (
                            <tr key={product.key} className="border-t border-border/60">
                              <th scope="row" className="py-1.5 pr-3 text-left font-normal">{product.sku && <span className="mr-1 font-mono text-xs text-muted">{product.sku}</span>}{product.name}</th>
                              <td className="px-3 py-1.5 text-right tabular-nums">{quantityFormatter.format(product.quantity)} {product.unit}</td>
                              <td className={cn('py-1.5 pl-3 text-right tabular-nums', product.netSales < 0 && 'text-red-700')}>{formatCOP(product.netSales)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <p className="text-xs text-muted">
                      {client.invoices.map((invoice) => `${invoice.name} (${dateLabel(invoice.date)}${invoice.creditNote ? ', nota crédito' : ''}): ${formatCOP(invoice.netSales)}`).join(' · ')}
                    </p>
                    {client.partnerId && <Link href={`/dashboard/productos-cliente?cliente=${client.partnerId}`} className="inline-block text-sm font-medium text-[#5c7004] hover:underline">Ver todo lo que ha comprado este cliente</Link>}
                  </div>
                </details>
              </li>
            ))}
            {clients.length === 0 && <li className="px-4 py-4 text-center text-sm text-muted">{data.clients.length ? 'Ningún cliente o producto coincide con la búsqueda.' : 'Aún no hay facturas este mes.'}</li>}
          </ul>
        </>
      )}
    </section>
  );
}
