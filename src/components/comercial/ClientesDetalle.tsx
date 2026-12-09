'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Search, X } from 'lucide-react';
import type { AdvisorBoard } from '@/lib/comercial/tablero.server';
import { normalizeSearchText } from '@/lib/busqueda/buscar';
import { cn, formatCOP } from '@/lib/utils';
import { CLIENT_FILTERS, LEVEL_STYLE, actionLabel, card, dateLabel, rhythmLabel, type ClientFilter } from './formato';

/** Clientes detrás de un indicador del tablero (al día, prioritarias, compraron este mes…), con acceso a lo que han comprado. */
export default function ClientesDetalle({ board, filter, onClose }: { board: AdvisorBoard; filter: ClientFilter; onClose: () => void }) {
  const [search, setSearch] = useState('');
  const config = CLIENT_FILTERS[filter];
  const monthStart = `${board.today.slice(0, 7)}-01`;
  const needle = normalizeSearchText(search);
  const rows = board.clientList
    .filter((row) => config.match(row, monthStart) && (!needle || normalizeSearchText(row.name).includes(needle)))
    .sort((a, b) => (filter === 'compraron' ? b.monthSales - a.monthSales : 0) || b.sales12m - a.sales12m || a.name.localeCompare(b.name, 'es'));
  const total = board.clientList.filter((row) => config.match(row, monthStart)).length;
  return (
    <section aria-labelledby="detalle-clientes" className={card}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="detalle-clientes" className="font-semibold">{config.label} · <span className="tabular-nums">{total}</span></h2>
          <p className="mt-1 text-sm text-muted">{config.description}</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Cerrar la lista de clientes" className="rounded-lg p-2 text-muted hover:bg-background-light focus-visible:outline-2 focus-visible:outline-primary"><X className="h-5 w-5" aria-hidden="true" /></button>
      </div>
      {total > 8 && (
        <label className="relative mt-3 block max-w-sm">
          <span className="sr-only">Buscar cliente en la lista</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar cliente…" className="min-h-11 w-full rounded-xl border border-border bg-white pl-9 pr-3 text-sm" />
        </label>
      )}
      <div className="mt-3 overflow-x-auto" role="region" aria-labelledby="detalle-clientes" tabIndex={0}>
        <table className="w-full min-w-[46rem] text-sm">
          <caption className="sr-only">{config.label}: última compra, ritmo, compras del mes y de 12 meses, estado y última gestión de cada cliente.</caption>
          <thead className="text-left text-xs text-muted">
            <tr>
              <th scope="col" className="py-2 pr-3 font-medium">Cliente</th>
              <th scope="col" className="px-3 py-2 font-medium">Última compra</th>
              <th scope="col" className="px-3 py-2 font-medium">Ritmo</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Este mes</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">12 meses</th>
              <th scope="col" className="px-3 py-2 font-medium">Estado</th>
              <th scope="col" className="py-2 pl-3 font-medium">Última gestión</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const level = row.alert ? LEVEL_STYLE[row.alert.level] : null;
              return (
                <tr key={row.partnerId} className="border-t border-border align-top">
                  <th scope="row" className="py-2.5 pr-3 text-left font-medium">
                    {row.name}
                    <Link href={`/dashboard/productos-cliente?cliente=${row.partnerId}`} className="mt-0.5 block text-xs font-normal text-[#5c7004] hover:underline">Ver qué ha comprado</Link>
                  </th>
                  <td className="px-3 py-2.5">{row.lastPurchase ? <>{dateLabel(row.lastPurchase)}<span className="block text-xs text-muted">hace {row.alert?.daysSince ?? 0} días</span></> : <span className="text-muted">Sin compras</span>}</td>
                  <td className="px-3 py-2.5">{rhythmLabel(row)}{row.pattern && <span className="block text-xs text-muted">{row.purchases} compras</span>}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{row.monthSales ? formatCOP(row.monthSales) : '—'}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{row.sales12m ? formatCOP(row.sales12m) : '—'}</td>
                  <td className="px-3 py-2.5">{level ? <span className={cn('rounded-md px-1.5 py-0.5 text-xs font-medium', level.chip)}>{level.label}</span> : <span className="text-muted">—</span>}</td>
                  <td className="py-2.5 pl-3 text-xs">{row.lastAction ? <>{actionLabel(row.lastAction.estado)}<span className="block text-muted">{dateLabel(row.lastAction.fecha)}{row.lastAction.autor ? ` · ${row.lastAction.autor}` : ''}</span></> : <span className="text-muted">—</span>}</td>
                </tr>
              );
            })}
            {rows.length === 0 && <tr><td colSpan={7} className="py-4 text-center text-muted">{total ? 'Ningún cliente coincide con la búsqueda.' : 'No hay clientes en este grupo.'}</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
