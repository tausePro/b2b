'use client';

import { useEffect, useRef, useState } from 'react';
import { FileSpreadsheet } from 'lucide-react';
import type { OpenBalanceReport } from '@/lib/gerencia/cartera';
import type { FinancialReport } from '@/lib/gerencia/finanzas';
import { EXCEL_TYPE, exportControl } from '@/lib/informes/descargaGerencia';
import { downloadBlob } from '@/lib/informes/downloadBlob';

type Source = { url: string; report: FinancialReport | OpenBalanceReport } | { build: () => Promise<Blob> };

class DownloadError extends Error {}

async function requestExcel(source: Source, signal: AbortSignal) {
  if ('build' in source) return source.build();
  const response = await fetch(`${source.url}&vista=excel`, { signal, cache: 'no-store' });
  if (response.redirected) throw new DownloadError('Revisa tu sesión y vuelve a consultar.');
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new DownloadError(result?.error || 'No se pudo descargar el detalle. Revisa tu sesión o reduce el rango.');
  }
  if (response.headers.get('content-type') !== EXCEL_TYPE || response.headers.get('X-Imprima-Control') !== exportControl(source.report)) {
    throw new DownloadError('La descarga no coincide con la consulta. Actualiza las cifras antes de volver a intentarlo.');
  }
  return response.blob();
}

export default function ExcelGerencia({ name, source }: { name: string; source: Source }) {
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => () => request.current?.abort(), []);

  async function download() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      const file = await requestExcel(source, controller.signal);
      if (!controller.signal.aborted) downloadBlob(file, `${name}.xlsx`);
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof DownloadError ? err.message : 'No se pudo generar el Excel. Vuelve a intentarlo.');
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <button type="button" disabled={busy} onClick={download}
        className="inline-flex min-h-12 items-center gap-2 rounded-lg border border-border bg-white px-3 py-2 font-medium hover:bg-background-light disabled:opacity-60">
        <FileSpreadsheet aria-hidden="true" className="h-4 w-4" />Descargar Excel
      </button>
      <span role="status" className="text-muted">{busy ? 'Preparando Excel…' : 'report' in source
        ? `Detalle completo: ${source.report.pagination.total} líneas con los filtros aplicados.` : ''}</span>
      {error && <p role="alert" className="text-red-700">{error}</p>}
    </div>
  );
}
