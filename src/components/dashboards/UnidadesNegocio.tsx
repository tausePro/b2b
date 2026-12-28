'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { roundCurrency } from '@/lib/comisiones/bonoPlataforma';
import { BUSINESS_UNIT_LABELS, financialMargin, type BusinessUnitSummary, type FinancialRange } from '@/lib/gerencia/finanzas';
import { formatMoney, formatPercent, formatSignedPercent } from '@/lib/gerencia/formato';
import { percentChange } from '@/lib/gerencia/resumen';

interface Props {
  rows: BusinessUnitSummary[];
  range: FinancialRange;
  detailQuery?: string;
}

export function UnidadesNegocio({ rows, range, detailQuery }: Props) {
  const sum = (get: (row: BusinessUnitSummary) => number | null) => rows.some(row => get(row) === null) ? null : roundCurrency(rows.reduce((total, row) => total + get(row)!, 0));
  const total = { sales: sum(row => row.netSales)!, previous: sum(row => row.previousSales)!, cost: sum(row => row.cost), profit: sum(row => row.profit) };
  const totalVariation = percentChange(total.sales, total.previous);
  return (
    <div className="rounded-xl border border-border bg-white p-4">
      <div className="overflow-x-auto" role="region" aria-label="Unidades de negocio" tabIndex={0}>
        <table className="w-full whitespace-nowrap text-right text-sm tabular-nums">
          <caption className="pb-3 text-left font-semibold">Unidades de negocio · Odoo</caption>
          <thead className="text-muted">
            <tr>{['Unidad', 'Venta neta', 'vs. anterior', 'Costo', 'Utilidad bruta', 'Margen', 'Clientes'].map(label => (
              <th key={label} scope="col" className="px-3 py-2 font-medium first:sticky first:left-0 first:bg-white first:pl-0 first:text-left">{label}</th>
            ))}</tr>
          </thead>
          <tbody>{rows.map(row => {
            const query = new URLSearchParams(detailQuery ?? { desde: range.from, hasta: range.to });
            query.set('unidad', row.unit);
            query.delete('pagina');
            const variation = percentChange(row.netSales, row.previousSales);
            return (
              <tr key={row.unit} className="border-t border-border">
                <th scope="row" className="sticky left-0 bg-white py-3 pr-3 text-left font-medium">
                  <Link href={`/dashboard/gerencia?${query}`} className="text-primary underline underline-offset-4">{BUSINESS_UNIT_LABELS[row.unit]}</Link>
                </th>
                <td className="px-3">{formatMoney(row.netSales)}</td>
                <td className="px-3">{variation === null ? 'Sin base' : formatSignedPercent(variation)}</td>
                <td className="px-3">{row.cost === null ? 'Pendiente' : formatMoney(row.cost)}</td>
                <td className="px-3">{row.profit === null ? 'Pendiente' : formatMoney(row.profit)}</td>
                <td className="px-3">{formatPercent(row.marginPercent)}</td>
                <td className="px-3">{row.clientCount}</td>
              </tr>
            );
          })}</tbody>
          {rows.length > 1 && <tfoot className="border-t-2 border-border font-semibold"><tr>
            <th scope="row" className="sticky left-0 bg-white py-3 pr-3 text-left">Total Odoo</th>
            <td className="px-3">{formatMoney(total.sales)}</td>
            <td className="px-3">{totalVariation === null ? 'Sin base' : formatSignedPercent(totalVariation)}</td>
            <td className="px-3">{total.cost === null ? 'Pendiente' : formatMoney(total.cost)}</td>
            <td className="px-3">{total.profit === null ? 'Pendiente' : formatMoney(total.profit)}</td>
            <td className="px-3">{formatPercent(financialMargin(total.profit, total.sales))}</td>
            <td className="px-3" aria-label="Los clientes no se suman entre unidades">—</td>
          </tr></tfoot>}
        </table>
      </div>
      <p className="mt-2 text-xs text-muted">Abre una unidad para ver asesoras, clientes, productos y facturas. Cada línea de factura cuenta en una sola unidad: Empaques, si es de Soluciones de Empaques; Plataforma, si viene de un pedido del portal; Imprima tradicional, el resto. Un cliente puede comprar en varias, así que los clientes no se suman. Las notas crédito restan.</p>
      {rows.some(row => row.missingCostLines > 0) && <p className="mt-2 text-xs text-amber-800">Hay costos sin verificar. Consulta el detalle de la unidad antes de comparar utilidades.</p>}
    </div>
  );
}

/** El resumen usa cabeceras. Solo se necesitan las líneas al abrir el desglose por unidad. */
export function DesgloseEjecutivo({ range, refresh }: { range: FinancialRange; refresh: number }) {
  const [open, setOpen] = useState(true);
  const key = `${range.from}:${range.to}:${refresh}`;
  const [state, setState] = useState<{ key: string; rows?: BusinessUnitSummary[]; error?: string }>();
  const current = state?.key === key ? state : null;
  const { from, to } = range;
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ desde: from, hasta: to, vista: 'unidades' });
    fetch(`/api/gerencia/finanzas?${query}`, { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        const data = await response.json();
        if (!response.ok || !Array.isArray(data)) throw new Error();
        if (!controller.signal.aborted) setState({ key, rows: data });
      })
      .catch(() => { if (!controller.signal.aborted) setState({ key, error: 'No se pudo consultar el desglose. Cierra y vuelve a abrir para reintentar.' }); });
    return () => controller.abort();
  }, [from, to, key, open]);
  return (
    <details open={open} onToggle={event => { setOpen(event.currentTarget.open); if (!event.currentTarget.open) setState(undefined); }}>
      <summary className="cursor-pointer py-2 text-sm font-semibold text-primary">Imprima tradicional, Plataforma y Empaques por separado</summary>
      {open && !current && <p role="status" className="text-sm text-muted">Consultando líneas de facturación en Odoo…</p>}
      {current?.error && <p role="alert" className="text-sm text-red-700">{current.error}</p>}
      {current?.rows && <UnidadesNegocio range={range} rows={current.rows} />}
    </details>
  );
}
