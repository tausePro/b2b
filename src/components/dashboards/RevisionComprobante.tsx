'use client';

import { useEffect, useRef, useState } from 'react';
import { FileText, Loader2 } from 'lucide-react';
import { RemittanceError, type Remittance } from '@/lib/gerencia/comprobante';
import { readRemittancePdf } from '@/lib/gerencia/comprobantePdf';
import { reviewRemittance, type PaymentReview } from '@/lib/gerencia/revisionPagos';
import type { SettlementReport } from '@/lib/gerencia/pagos';
import PreparacionPagos from './PreparacionPagos';

const money = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0, maximumFractionDigits: 2 });
const cop = (value: number | null) => value === null ? 'Por confirmar' : money.format(value);
const date = (iso: string) => iso.split('-').reverse().join('/');
const decimal = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 3 });
type Row = PaymentReview['rows'][number];

async function consult(pdf: Remittance, signal: AbortSignal) {
  const references = pdf.lines.map(line => line.reference).join(',');
  const response = await fetch(`/api/gerencia/pagos-clientes?bases=1&facturas=${references}`, { cache: 'no-store', signal });
  if (response.redirected || !response.headers.get('content-type')?.includes('application/json')) throw new RemittanceError('Revisa tu sesión e intenta de nuevo.');
  if (!response.ok) throw new RemittanceError((await response.json()).error || 'No se pudo consultar Odoo.');
  const report: SettlementReport = await response.json();
  return reviewRemittance(pdf, report);
}

function Amounts({ title, entries }: { title: string; entries: [string, number | null][] }) {
  return (
    <div>
      <h4 className="mb-2 font-semibold">{title}</h4>
      <dl className="space-y-1">
        {entries.map(([label, value]) => <div key={label} className="flex flex-wrap justify-between gap-x-2">
          <dt className="text-muted">{label}</dt><dd className="tabular-nums">{cop(value)}</dd>
        </div>)}
      </dl>
    </div>
  );
}

function InvoiceReview({ row }: { row: Row }) {
  const { line, invoice, history, reference, gap } = row;
  const basis = invoice?.basis;
  const breakdown = line.breakdown;
  const status = !invoice ? 'No encontrada' : !row.clientMatches ? 'Otro cliente' : invoice.residual === 0 ? 'Sin saldo' : row.blocked ? 'Bloqueada' : 'Con saldo';
  return (
    <details className="border-t border-border py-2">
      <summary className="cursor-pointer py-1 focus-visible:outline-2 focus-visible:outline-primary">
        <span className="inline-grid w-[calc(100%-1.5rem)] grid-cols-2 items-start gap-2 align-top tabular-nums md:grid-cols-5">
          <span className="font-semibold">{line.reference}<span className="block text-xs font-normal text-muted">{date(line.date)} · PDF</span></span>
          <span><span className="block text-xs text-muted">Pago PDF</span>{cop(line.paid)}</span>
          <span><span className="block text-xs text-muted">Bruto menos descuento y pago</span>{cop(row.difference)}</span>
          <span><span className="block text-xs text-muted">Saldo Odoo</span>{invoice ? cop(invoice.residual) : '—'}</span>
          <span className="font-medium">{status}{row.issues.length > 0 && <span className="block text-xs text-amber-800">
            {gap ? `Desfase de cálculo: ${cop(gap)}` : row.differentAllocation ? 'Distribución distinta' : 'Por revisar'}
          </span>}</span>
        </span>
      </summary>
      <div className="mt-2 space-y-4 rounded-lg bg-background-light p-3 sm:p-4">
        {row.issues.length > 0 && <ul className="list-disc space-y-1 pl-5 text-amber-900">{row.issues.map(issue => <li key={issue}>{issue}</li>)}</ul>}
        <div className="grid gap-5 lg:grid-cols-3">
          <Amounts title="Comprobante del cliente" entries={[
            ['Bruto', line.gross], ['Descuento', line.discount],
            ...(breakdown ? [['Renta', breakdown.income], ['ReteIVA', breakdown.vat], ['ReteICA', breakdown.ica], ['CREE', breakdown.cree]] as [string, number][] : []),
            ['Retenido informado', line.retained], ['Pago informado', line.paid], ['Sin explicar', row.unexplained],
          ]} />
          {invoice && history && <div>
            <Amounts title="Historial de Odoo" entries={[
              ['Total factura', invoice.total], ['Bancos identificados', history.bank], ['Renta', history.income], ['ReteIVA', history.vat],
              ['ReteICA', history.ica], ['Otros cruces', history.other], ['Saldo pendiente', invoice.residual],
            ]} />
            <p className="mt-2 text-xs text-muted">{invoice.client} · {basis && date(basis.date)}{basis?.paymentState === 'in_payment' && ' · En proceso de pago'}</p>
          </div>}
          {basis && row.clientMatches && <div>
            <Amounts title="Cálculo de referencia" entries={[['Base sin impuestos', basis.base], ['IVA identificado', basis.vat]]} />
            {reference && <>
              <p className="mt-2">{reference.rate ? `RTF ${reference.rate === 2.5 ? 'compras 2,5 %' : 'servicios 4 %'}` : 'RTF'}: <strong>{cop(reference.income)}</strong></p>
              <p>ReteIVA 15 %: <strong>{cop(reference.vat)}</strong></p>
              {gap !== null && <p>Diferencia menos RTF y ReteIVA: <strong>{cop(gap)}</strong></p>}
              {!!breakdown?.ica && <p>ReteICA del PDF sobre la base total: <strong>{reference.icaRate
                ? `${decimal.format(reference.icaRate)} ‰` : 'verificar base y tarifa'}</strong>.</p>}
            </>}
            <p className="mt-2 text-xs text-muted">Ciudad de entrega en factura: {basis.deliveryCity ?? 'sin dato'}. No determina el municipio ni la tarifa de ICA.</p>
          </div>}
        </div>
        {!!invoice?.applications.length && <details>
          <summary className="cursor-pointer font-medium">Ver {invoice.applications.length} cruces por diario y fecha</summary>
          <ul className="mt-2 space-y-1">{invoice.applications.map((entry, i) => <li key={i} className="flex flex-wrap justify-between gap-x-2">
            <span>{date(entry.date)} · {entry.journal}{entry.entry && ` · ${entry.entry}`}</span><span className="tabular-nums">{cop(entry.amount)}</span>
          </li>)}</ul>
        </details>}
      </div>
    </details>
  );
}

const filters = [
  { title: 'Todas las facturas', matches: () => true },
  { title: 'Por revisar', matches: (row: Row) => row.issues.length > 0 },
  { title: 'Diferencia sin explicar', matches: (row: Row) => row.unexplained !== 0 },
  { title: 'Desfase de cálculo', matches: (row: Row) => !!row.gap },
  { title: 'Distribución distinta', matches: (row: Row) => row.differentAllocation },
  { title: 'Fechas distintas', matches: (row: Row) => row.dateMismatch },
  { title: 'Sin saldo', matches: (row: Row) => row.invoice?.residual === 0 },
  { title: 'No encontrada u otro cliente', matches: (row: Row) => !row.clientMatches },
];

function Review({ pdf, result: initial }: { pdf: Remittance; result: PaymentReview }) {
  const [result, setResult] = useState(initial);
  const [filter, setFilter] = useState(0);
  const [query, setQuery] = useState('');
  const { rows, history, matched, closed } = result;
  const pdfBreakdown = pdf.breakdown;
  const dateDifferences = rows.filter(row => row.dateMismatch);
  const unexplained = rows.filter(row => row.unexplained !== 0);
  const visible = rows.filter(filters[filter].matches).filter(row => row.line.reference.includes(query.trim().toUpperCase()));
  return (
    <div className="mt-5 space-y-4 text-sm">
      <div>
        <h3 className="text-base font-semibold">{pdf.payer} · Comprobante {pdf.voucher}</h3>
        <p role="status">Pago del {date(pdf.date)} · {rows.length} facturas en el PDF · {matched} del mismo cliente en Odoo · {closed} sin saldo.</p>
      </div>
      {matched !== rows.length && <p role="alert" className="font-medium text-red-800">Cruce incompleto. Los totales de Odoo excluyen referencias no encontradas o de otro cliente. No compares los totales como si estuvieran completos.</p>}
      {closed > 0 && <p className="rounded-lg border border-border bg-background-light p-3">
        <strong>{closed === rows.length ? 'Todas las facturas están sin saldo.' : `${closed} facturas están sin saldo.`}</strong> No vuelvas a aplicar esos pagos. El saldo cero no confirma la conciliación bancaria.
      </p>}
      <div className="grid gap-5 sm:grid-cols-2">
        <Amounts title="Lo que informa el PDF" entries={[
          ['Valor bruto', pdf.gross], ['Retenciones declaradas', pdf.retained], ['Pago neto', pdf.paid], ['Descuentos', pdf.discount], ['Diferencia sin explicar', result.unexplained],
        ]} />
        <Amounts title="Lo aplicado en Odoo · historial completo" entries={[
          ['Valor bruto', result.gross], ['Retenciones identificadas', history.retained], ['Bancos identificados', history.bank], ['Otros cruces', history.other], ['Saldo pendiente', result.residual],
        ]} />
      </div>
      <div className="text-muted">
        {pdfBreakdown && <p>Retenciones del PDF: renta {cop(pdfBreakdown.income)} · ReteIVA {cop(pdfBreakdown.vat)} · ReteICA {cop(pdfBreakdown.ica)}{pdfBreakdown.cree > 0 && ` · CREE ${cop(pdfBreakdown.cree)}`}.</p>}
        <p>Retenciones en Odoo: renta {cop(history.income)} · ReteIVA {cop(history.vat)} · ReteICA {cop(history.ica)}. Los cruces pueden corresponder a más de un pago.</p>
      </div>
      {unexplained.length > 0 && <p className="font-medium text-amber-900">El pago y los descuentos informados no cuadran con el bruto en {unexplained.length} de {rows.length} facturas. Diferencia neta sin explicar: {cop(result.unexplained)}. No se asigna a retenciones.</p>}
      {dateDifferences.length > 0 && <p className="font-medium text-amber-900">Fechas distintas en el PDF y Odoo: {dateDifferences.map(row => row.line.reference).join(', ')}.</p>}
      {rows.some(row => row.differentAllocation) && <p className="font-medium text-amber-900">La distribución por factura del PDF difiere de los cruces históricos. Revisa cada referencia aunque coincidan los totales.</p>}
      {result.accumulations.map(group => <p key={group.references[0]} className="rounded-lg bg-amber-50 p-3 text-amber-900">
        <strong>Posible acumulación del {date(group.date)}.</strong> {group.references.join(', ')} suman una base de {cop(group.base)}. El {decimal.format(group.rate)} % coincide con los {cop(group.income)} de renta del PDF. Confirma la agrupación; no se ha repartido el importe.
      </p>)}
      <p className="text-xs text-muted">Importes en COP. El cálculo individual es orientativo: 2,5 % en compras o 4 % en servicios y 15 % del IVA identificado, redondeados al peso. Confirma bases mínimas, excepciones y acumulaciones. ReteICA requiere validar sede, municipio y tarifa por mil.</p>
      {result !== initial && <p role="status" className="font-medium text-amber-900">
        Saldos actualizados. La propuesta anterior ya no es válida. Revisa los cruces de cada factura antes de continuar.
      </p>}
      <PreparacionPagos pdf={pdf} review={result} refresh={signal => consult(pdf, signal)} onUpdate={fresh => {
        setResult(fresh);
        setFilter(0);
        setQuery('');
      }} />
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-0 font-medium">Mostrar
          <select value={filter} onChange={e => setFilter(Number(e.target.value))} className="mt-1 block min-h-10 w-full rounded-lg border border-border bg-white px-2">
            {filters.map((f, i) => <option key={f.title} value={i}>{f.title} ({rows.filter(f.matches).length})</option>)}
          </select>
        </label>
        <label className="min-w-0 font-medium">Buscar factura
          <input type="search" value={query} onChange={e => setQuery(e.target.value)} className="mt-1 block min-h-10 w-full rounded-lg border border-border px-3" />
        </label>
        <span role="status" className="py-2 text-muted">{visible.length} de {rows.length}</span>
      </div>
      <div>{visible.map(row => <InvoiceReview key={row.line.reference} row={row} />)}</div>
    </div>
  );
}

export default function RevisionComprobante() {
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [review, setReview] = useState<{ pdf: Remittance; result: PaymentReview } | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function load(file: File) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setReview(null);
    setError('');
    setProgress('Leyendo el PDF en este dispositivo…');
    try {
      const pdf = await readRemittancePdf(file);
      if (controller.signal.aborted) return;
      setProgress(`Consultando ${pdf.lines.length} facturas en Odoo…`);
      const result = await consult(pdf, controller.signal);
      if (!controller.signal.aborted) setReview({ pdf, result });
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof RemittanceError ? err.message : 'No se pudo completar la revisión. Vuelve a seleccionar el PDF.');
    } finally {
      if (!controller.signal.aborted) setProgress('');
    }
  }

  return (
    <section className="rounded-xl border border-border bg-white p-4" aria-labelledby="comprobante-titulo">
      <h2 id="comprobante-titulo" className="flex items-center gap-2 font-semibold"><FileText className="h-5 w-5" aria-hidden="true" />Revisar comprobante de pago</h2>
      <p id="comprobante-ayuda" className="mt-2 text-sm text-muted">PDF con texto del CES o ARIS Mining Segovia, hasta 10 MB y 100 facturas. El PDF no se sube ni se guarda. Solo se consultan las referencias INIM.</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label className="relative inline-flex min-h-11 cursor-pointer items-center rounded-lg bg-foreground px-4 text-sm font-semibold text-white focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary">
          {review ? 'Revisar otro PDF' : 'Seleccionar PDF'}
          <input type="file" accept=".pdf,application/pdf" disabled={!!progress} aria-describedby="comprobante-ayuda"
            className="absolute inset-0 w-full cursor-pointer opacity-0" onChange={event => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void load(file);
            }} />
        </label>
        {progress && <span role="status" className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{progress}</span>}
        {review && <button className="min-h-10 px-2 text-sm underline" onClick={() => setReview(null)} type="button">Limpiar revisión</button>}
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      {review && <Review {...review} />}
    </section>
  );
}
