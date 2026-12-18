'use client';

import { useEffect, useRef, useState } from 'react';
import { Download, FileSpreadsheet, FileText, Loader2 } from 'lucide-react';
import { formatMonthLong } from '@/lib/gerencia/formato';
import { buildOdooPricelistCsv, buildWorkCsv, type CustomerProductsReport } from '@/lib/gerencia/productosCliente';
import type { SalesExport } from '@/lib/informes/ventasCliente.worker';

const money = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0, maximumFractionDigits: 2 });
export const formatPrice = (value: number | null) => value === null ? '—' : money.format(value);
const button = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-border bg-white px-3 py-2 text-sm font-medium hover:bg-background-light focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50';

function download(filename: string, content: Blob | string) {
  const url = URL.createObjectURL(typeof content === 'string' ? new Blob([content], { type: 'text/csv;charset=utf-8;' }) : content);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function SalesDownloads({ report }: { report: CustomerProductsReport }) {
  const [busy, setBusy] = useState<SalesExport['format'] | null>(null);
  const [includeHistory, setIncludeHistory] = useState(false);
  const [failed, setFailed] = useState(false);
  const worker = useRef<Worker | null>(null);
  useEffect(() => () => worker.current?.terminate(), []);
  const slug = report.customer.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'cliente';
  const name = `${slug}-${report.range.from}-a-${report.range.to}`;

  function generate(format: SalesExport['format']) {
    if (worker.current) return;
    setBusy(format);
    setFailed(false);
    function finish(file: Blob | null) {
      worker.current?.terminate();
      worker.current = null;
      setBusy(null);
      if (file) download(`ventas-${name}.${format}`, file);
      else setFailed(true);
    }
    try {
      const task = new Worker(new URL('../../lib/informes/ventasCliente.worker.ts', import.meta.url));
      worker.current = task;
      task.onmessage = (event: MessageEvent<Blob | null>) => finish(event.data);
      task.onerror = task.onmessageerror = () => finish(null);
      task.postMessage({ report, format, includeHistory } satisfies SalesExport);
    } catch {
      finish(null);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={button} disabled={!!busy} onClick={() => generate('xlsx')}>
          <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />Descargar Excel (.xlsx)
        </button>
        <button type="button" className={button} disabled={!!busy} onClick={() => generate('pdf')}>
          <FileText className="h-4 w-4" aria-hidden="true" />Descargar PDF
        </button>
        <label className="inline-flex min-h-10 items-center gap-2 text-sm">
          <input type="checkbox" checked={includeHistory} disabled={!!busy} onChange={event => setIncludeHistory(event.target.checked)} />
          Incluir historial por factura en el PDF
        </label>
      </div>
      {busy && <p role="status" className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Preparando {busy === 'pdf' ? 'PDF' : 'Excel'}…</p>}
      {failed && <p role="alert" className="text-sm text-red-700">No se pudo generar el archivo. Reintenta o selecciona un período más corto.</p>}
      <details className="text-sm">
        <summary className="w-fit cursor-pointer py-1 font-medium">Archivos CSV para tarifas</summary>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className={button} onClick={() => download(`productos-${name}.csv`, buildWorkCsv(report))}>
            <Download className="h-4 w-4" aria-hidden="true" />Descargar CSV para trabajar
          </button>
          <button type="button" className={button} onClick={() => download(`tarifa-odoo-${slug}.csv`, buildOdooPricelistCsv(report))}>
            <Download className="h-4 w-4" aria-hidden="true" />Descargar para importar en Odoo
          </button>
        </div>
      </details>
    </div>
  );
}

export default function VentasCliente({ report, datesChanged }: { report: CustomerProductsReport; datesChanged: boolean }) {
  return (
    <>
      <section className="space-y-4 rounded-xl border border-border bg-white p-4" aria-label="Ventas del período">
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {([
            [`Facturas sin IVA (${report.invoiceCount})`, report.invoiced],
            [`Notas crédito sin IVA (${report.creditCount})`, report.credits],
            ['Venta neta sin IVA', report.netSales],
            ['Total con impuestos', report.totalWithTax],
          ] as const).map(([title, value]) => (
            <div key={title}>
              <dt className="text-sm text-muted">{title}</dt>
              <dd className="mt-1 text-lg font-bold tabular-nums">{formatPrice(value)}</dd>
            </div>
          ))}
        </dl>
        <details>
          <summary className="w-fit cursor-pointer py-1 text-sm font-semibold">Comparar ventas mes a mes</summary>
          <div className="mt-2 max-h-96 overflow-auto" role="region" aria-label="Ventas mensuales" tabIndex={0}>
            <table className="w-full whitespace-nowrap text-right text-sm tabular-nums [&_td]:px-3 [&_td]:py-2 [&_th]:px-3 [&_th]:py-2">
              <caption className="sr-only">Ventas netas y cambio en pesos frente al mes anterior del período</caption>
              <thead className="sticky top-0 z-10 bg-background-light">
                <tr>
                  <th scope="col" className="sticky left-0 bg-background-light text-left">Mes</th>
                  <th scope="col">Venta neta sin IVA</th><th scope="col">Cambio vs. mes anterior</th>
                  <th scope="col">Facturas</th><th scope="col">Notas crédito</th><th scope="col">Total con impuestos</th>
                </tr>
              </thead>
              <tbody>{report.months.map(m => (
                <tr key={m.month} className="border-b border-border">
                  <th scope="row" className="sticky left-0 bg-white text-left font-medium">{formatMonthLong(m.month)}{m.partial && <span className="block text-xs text-muted">Parcial</span>}</th>
                  <td>{formatPrice(m.netSales)}</td>
                  <td>{m.change !== null && m.change > 0 ? '+' : ''}{formatPrice(m.change)}</td>
                  <td>{m.invoiceCount}</td><td>{m.creditCount}</td><td>{formatPrice(m.totalWithTax)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </details>
      </section>
      {datesChanged ? <p className="text-sm" role="status">Aplica las fechas nuevas para actualizar el informe y descargarlo.</p>
        : report.products.length > 0 && <SalesDownloads report={report} />}
    </>
  );
}
