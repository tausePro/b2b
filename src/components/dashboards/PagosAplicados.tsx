'use client';

import { useState } from 'react';
import { invoiceReferences, PAYMENT_LOOKUP_LIMIT, type SettlementReport } from '@/lib/gerencia/pagos';
import { HistoryDownload } from './PreparacionPagos';

const money = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0, maximumFractionDigits: 2 });

export default function PagosAplicados({ expanded = false }: { expanded?: boolean }) {
  const [text, setText] = useState('');
  const [report, setReport] = useState<SettlementReport | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const names = invoiceReferences(text);

  async function consult() {
    setBusy(true);
    setError('');
    setReport(null);
    try {
      const response = await fetch(`/api/gerencia/pagos-clientes?facturas=${names.join(',')}`, { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'No se pudieron consultar los pagos.');
      setReport(data);
    } catch (err) {
      setError(err instanceof Error && !(err instanceof SyntaxError) ? err.message : 'No se pudieron consultar los pagos. Revisa tu sesión.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <details open={expanded} className="rounded-xl border border-border bg-white p-4">
      <summary className="cursor-pointer font-semibold">Pagos y retenciones aplicados por factura</summary>
      <p className="mt-2 text-sm text-muted">Pega el texto del comprobante o los números de factura. Solo se consultan referencias INIM en Odoo. No se registra ningún pago.</p>
      <label className="mt-4 block text-sm font-medium">
        Referencias o texto del comprobante
        <textarea rows={3} disabled={busy} value={text} onChange={event => { setText(event.target.value); setReport(null); setError(''); }}
          className="mt-1 block w-full rounded-lg border border-border p-3 text-sm" />
      </label>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" disabled={busy || !names.length || names.length > PAYMENT_LOOKUP_LIMIT} onClick={consult}
          className="min-h-11 rounded-lg bg-foreground px-4 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Consultando…' : 'Consultar en Odoo'}</button>
        <span className="text-sm text-muted" role="status">{names.length} referencias distintas · máximo {PAYMENT_LOOKUP_LIMIT}. Verifica que el conteo coincida con el comprobante.</span>
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      {report && <div className="mt-4 space-y-3 text-sm">
        {!!report.unmatched.length && <p role="alert" className="text-amber-800">Sin factura publicada: {report.unmatched.join(', ')}. No se incluyen en los totales.</p>}
        <p role="status">{report.invoices.length} facturas encontradas. Los cruces corresponden a todo el historial de la factura, no necesariamente a una sola remesa.</p>
        <ul className="flex flex-wrap gap-3">{report.journals.map(row => <li key={row.name} className="rounded-lg bg-background-light px-3 py-2">{row.name} · {row.count} cruces · <strong>{money.format(row.amount)}</strong></li>)}</ul>
        {!!report.invoices.length && !report.unmatched.length && <HistoryDownload invoices={report.invoices} />}
        {report.invoices.map(invoice => <details key={invoice.reference} className="border-t border-border pt-3">
          <summary className="cursor-pointer"><strong>{invoice.reference}</strong> · {invoice.client} · {money.format(invoice.total)} · Saldo: {money.format(invoice.residual)}</summary>
          {invoice.applications.length === 0 && <p className="mt-2 text-muted">Sin cruces registrados.</p>}
          {invoice.applications.map((part, index) => <div key={index} className="mt-2 flex flex-wrap justify-between gap-2 pl-4">
            <span>{part.date} · {part.journal}{part.entry && ` · ${part.entry}`}</span><span className="tabular-nums">{money.format(part.amount)}</span>
          </div>)}
        </details>)}
      </div>}
    </details>
  );
}
