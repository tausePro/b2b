'use client';

import { useEffect, useRef, useState } from 'react';
import { FileSpreadsheet } from 'lucide-react';
import { RemittanceError, type Remittance } from '@/lib/gerencia/comprobante';
import type { InvoiceSettlement } from '@/lib/gerencia/pagos';
import {
  banks, groupCandidates, groupIncome, icaLocationTargets, initialPayment, preparePayment, preparationMode, sharedIcaRows,
  type Income, type PaymentInput, type PaymentPlan, type TaxInput,
} from '@/lib/gerencia/preparacionPagos';
import type { PaymentReview } from '@/lib/gerencia/revisionPagos';

const money = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0, maximumFractionDigits: 2 });
const cop = (n: number | null) => n === null ? 'Pendiente' : money.format(n);
const field = 'mt-1 block min-h-12 w-full min-w-0 rounded-lg border border-border bg-white px-2 text-base';
const button = 'inline-flex min-h-12 items-center justify-center gap-2 rounded-lg border border-border bg-white px-3 py-2 font-medium disabled:opacity-50';

export function HistoryDownload({ invoices, pdf }: { invoices: InvoiceSettlement[]; pdf?: Remittance }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function download() {
    setFailed(false);
    setBusy(true);
    try {
      const { buildHistoryExcel, downloadReview } = await import('@/lib/informes/pagosExcel');
      const blob = await buildHistoryExcel(invoices, pdf);
      downloadReview(blob, `Historico_pagos_${pdf?.voucher ?? invoices[0].reference}.xlsx`);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <button type="button" className={button} disabled={busy} onClick={download}>
        <FileSpreadsheet aria-hidden="true" className="h-4 w-4" />{busy ? 'Generando…' : 'Descargar histórico en Excel'}
      </button>
      {failed && <p role="alert" className="text-red-700">No se pudo generar el histórico. Vuelve a intentarlo.</p>}
    </div>
  );
}

function DecimalField({ label, value, change, signed }: { label: string; value: string; change: (value: string) => void; signed?: boolean }) {
  return <label className="min-w-0">{label}
    <input type="text" className={field} inputMode={signed ? 'text' : 'decimal'} autoComplete="off" maxLength={16}
      value={value} onChange={event => change(event.target.value)} />
  </label>;
}

type LinePlan = PaymentPlan['rows'][number];
type Update = (change: Partial<TaxInput>) => void;

function SharedIca({ rows, apply }: { rows: LinePlan[]; apply: (site: string, municipality: string) => void }) {
  const [site, setSite] = useState('');
  const [municipality, setMunicipality] = useState('');
  const cities = [...new Set(rows.map(r => r.row.invoice?.basis?.deliveryCity ?? 'sin dato'))];
  return (
    <fieldset className="min-w-0 space-y-2 rounded-lg bg-background-light p-3">
      <legend className="font-semibold">ReteICA · Sede y municipio pendientes</legend>
      <p>Tarifa sugerida por el PDF: <strong>{rows[0].input.perThousand} ‰</strong> en {rows.map(r => r.row.line.reference).join(', ')}.</p>
      <p>Entrega en Odoo: {cities.join(', ')}. La ciudad de entrega no determina el municipio de la retención ni la tarifa.</p>
      <p>Confirma estos datos con el soporte de retención o con el cliente. Si varían, abre cada factura y completa su ReteICA por separado.</p>
      <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="min-w-0">Sede del cliente
          <input name="sede_comun" autoComplete="off" className={field} value={site} maxLength={120} onChange={e => setSite(e.target.value)} />
        </label>
        <label className="min-w-0">Municipio de la retención
          <input name="municipio_comun" autoComplete="off" className={field} value={municipality} maxLength={100} onChange={e => setMunicipality(e.target.value)} />
        </label>
        <button type="button" className={button} disabled={!site.trim() || !municipality.trim()} onClick={() => apply(site.trim(), municipality.trim())}>
          Usar esta ubicación en las {rows.length} facturas
        </button>
      </div>
    </fieldset>
  );
}

function InvoiceInputs({ item, review, update, targets, copyLocation }: {
  item: LinePlan; review: PaymentReview; update: Update; targets: string[]; copyLocation: () => void;
}) {
  const { row, input, issues, receipts, projected, sources } = item;
  const { line, invoice } = row;
  const basis = invoice!.basis!;
  const destinations = groupCandidates(review.rows, row);
  const own = input.destination === line.reference;
  const adjustment = !!(input.incomeAdjustment || input.vatAdjustment || input.icaAdjustment);
  const grid = 'grid gap-3 sm:grid-cols-2 lg:grid-cols-3';
  return (
    <details id={`preparar-${line.reference}`} className="border-t border-border py-2">
      <summary className="cursor-pointer py-2">
        <strong>{line.reference}</strong> · Pago {cop(line.paid)} · Retenciones {cop(item.retained)} · Saldo proyectado {cop(projected)}
        {input.ica && <span> · ReteICA {cop(item.ica)}{item.icaFromPdf ? ' del PDF' : item.ica > 0 && ` (${input.perThousand} ‰)`}</span>}
        {input.ica && !item.missingIcaLocation && <span className="break-words"> · {input.site} / {input.municipality}</span>}
        {issues.length > 0 && <span className="ml-2 font-medium text-amber-900">
          {item.icaFromPdf ? 'Falta tarifa' : item.missingIcaLocation ? 'Falta sede o municipio' : 'Revisar'}
        </span>}
      </summary>
      <div className="space-y-4 rounded-lg bg-background-light p-3">
        <p>Factura del {basis.date} · Base {cop(basis.base)} · IVA {cop(basis.vat)} · Saldo Odoo {cop(invoice!.residual)}</p>
        <p>PDF: {line.breakdown ? `renta ${cop(line.breakdown.income)} · ReteIVA ${cop(line.breakdown.vat)} · ReteICA ${cop(line.breakdown.ica)}`
          : `retenido informado ${cop(line.retained)} · diferencia sin desglose ${cop(row.unexplained)}`}</p>
        {row.dateMismatch && <label className="flex min-h-10 items-center gap-2 text-amber-900">
          <input type="checkbox" checked={input.dateChecked} onChange={e => update({ dateChecked: e.target.checked })} />
          Verifiqué que el PDF indica {line.date} y Odoo {basis.date}. Esta factura no se puede acumular.
        </label>}
        <fieldset className="space-y-2">
          <legend className="font-semibold">Retefuente</legend>
          <div className={grid}>
            <label>Concepto
              <select className={field} value={input.income} onChange={event => update({
                income: event.target.value as Income, destination: line.reference, incomeAdjustment: '',
              })}>
                <option value="none">No aplicar renta</option>
                <option value="goods">Compras · 2,5 %</option>
                <option value="services">Servicios · 4 %</option>
              </select>
            </label>
            {input.income !== 'none' && <>
              <DecimalField label="Base sujeta de esta factura" value={input.incomeBase} change={incomeBase => update({ incomeBase })} />
              {destinations.length > 1 && <label>Aplicar la renta en
                <select className={field} value={input.destination} onChange={event => update({ destination: event.target.value, incomeAdjustment: '' })}>
                  {destinations.map(r => <option key={r.line.reference} value={r.line.reference}>
                    {r.line.reference === line.reference ? 'Esta factura' : `Acumular en ${r.line.reference}`}
                  </option>)}
                </select>
              </label>}
            </>}
          </div>
          {sources.length > 1 && <p>Base acumulada una sola vez: {sources.join(', ')}.</p>}
          {!own && <p>Destino seleccionado para la base: {input.destination}. No se duplica el importe aquí.</p>}
        </fieldset>
        <fieldset>
          <legend className="sr-only">Retención sobre IVA</legend>
          <label className="inline-flex min-h-10 items-center gap-2 font-semibold">
            <input type="checkbox" checked={input.vat} onChange={e => update({ vat: e.target.checked, vatAdjustment: '' })} /> ReteIVA · 15 %
          </label>
          {input.vat && <div className={grid}>
            <DecimalField label="IVA sujeto a retención" value={input.vatBase} change={vatBase => update({ vatBase })} />
          </div>}
        </fieldset>
        <fieldset className="space-y-2">
          <legend className="sr-only">Retención municipal</legend>
          <label className="inline-flex min-h-10 items-center gap-2 font-semibold">
            <input type="checkbox" checked={input.ica} onChange={e => update({ ica: e.target.checked, icaAdjustment: '' })} /> ReteICA
          </label>
          {input.ica && <>
            {row.reference?.icaRate && <p>El ICA del PDF ({cop(line.breakdown!.ica)}) equivale al <strong>{String(row.reference.icaRate).replace('.', ',')} ‰</strong> de la base de Odoo. Verifica la tarifa sugerida para esta factura.</p>}
            <p>Entrega en Odoo: {basis.deliveryCity ?? 'sin dato'}. Confirma la sede y el municipio aplicable; la dirección no fija la tarifa.</p>
            <div className={grid}>
              <label>Sede del cliente<input name={`sede_${line.reference}`} autoComplete="off" className={field} required value={input.site} maxLength={120} onChange={e => update({ site: e.target.value })} /></label>
              <label>Municipio de la retención<input name={`municipio_${line.reference}`} autoComplete="off" className={field} required value={input.municipality} maxLength={100} onChange={e => update({ municipality: e.target.value })} /></label>
              <DecimalField label="Tarifa por mil (‰)" value={input.perThousand} change={perThousand => update({ perThousand })} />
              <DecimalField label="Base sujeta a ICA" value={input.icaBase} change={icaBase => update({ icaBase })} />
            </div>
            {targets.length > 0 && <div className="space-y-1">
              <p>Solo si también corresponden a esta sede y municipio: {targets.join(', ')}.</p>
              <button type="button" className={button} onClick={copyLocation}>
                Usar la misma sede y municipio en {targets.length === 1 ? 'esa factura' : `esas ${targets.length} facturas`}
              </button>
            </div>}
          </>}
        </fieldset>
        {(input.income !== 'none' && own || input.vat || input.ica) && <details>
          <summary className="cursor-pointer py-2 font-medium">Ajustes de redondeo {adjustment && '· con cambios'}</summary>
          <p className="mb-2">Ingresa solo la diferencia en COP, con signo negativo para restar. No incluyas descuentos ni abonos.</p>
          <div className={grid}>
            {input.income !== 'none' && own && <DecimalField signed label="Ajuste RTF" value={input.incomeAdjustment} change={incomeAdjustment => update({ incomeAdjustment })} />}
            {input.vat && <DecimalField signed label="Ajuste ReteIVA" value={input.vatAdjustment} change={vatAdjustment => update({ vatAdjustment })} />}
            {input.ica && <DecimalField signed label="Ajuste ReteICA" value={input.icaAdjustment} change={icaAdjustment => update({ icaAdjustment })} />}
          </div>
          <label className="mt-2 block">Justificación del ajuste
            <input className={field} value={input.reason} maxLength={300} onChange={e => update({ reason: e.target.value })} />
          </label>
        </details>}
        {receipts.map(r => <p key={r.journal} className="break-words"><strong>{r.memo}</strong> · {r.rate} sobre {cop(r.base)}
          {r.adjustment !== 0 && ` · cálculo ${cop(r.calculated)} · ajuste ${cop(r.adjustment)}`} · <strong>{cop(r.total)}</strong></p>)}
        {!!issues.length && <ul className="list-disc pl-5 text-amber-900">{issues.map(message => <li key={message}>{message}</li>)}</ul>}
      </div>
    </details>
  );
}

type Props = {
  pdf: Remittance;
  review: PaymentReview;
  refresh: (signal: AbortSignal) => Promise<PaymentReview>;
  onUpdate: (result: PaymentReview) => void;
};

function PreparationForm({ pdf, review, refresh, onUpdate }: Props) {
  const [input, setInput] = useState(() => initialPayment(pdf, review));
  const [confirmed, setConfirmed] = useState(false);
  const [filteredRefs, setFilteredRefs] = useState<string[] | null>(null);
  const [busy, setBusy] = useState<'export' | 'check' | null>(null);
  const [exported, setExported] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const plan = preparePayment(pdf, review, input)!;
  const shared = sharedIcaRows(plan);
  const missing = plan.rows.find(r => r.missingIcaLocation);
  // Conservar la fila mientras se escribe la justificación, incluso si ya cuadra.
  const visible = filteredRefs ? plan.rows.filter(r => filteredRefs.includes(r.row.line.reference) || r.issues.length || r.projected !== 0) : plan.rows;
  function change(patch: Partial<PaymentInput>) {
    setInput({ ...input, ...patch });
    setConfirmed(false);
    setError('');
    setExported(false);
    setNotice('');
  }
  function applyLocation(refs: string[], site: string, municipality: string) {
    const items = { ...input.items };
    for (const ref of refs) items[ref] = { ...items[ref], site, municipality };
    change({ items });
    setNotice(`Ubicación aplicada a ${refs.join(', ')}. Puedes corregirla abriendo cada factura.`);
  }
  function focusLocation(row: LinePlan) {
    const ref = row.row.line.reference;
    const details = document.getElementById(`preparar-${ref}`);
    if (!(details instanceof HTMLDetailsElement)) return;
    const name = row.input.site.trim() ? 'municipio' : 'sede';
    if (!shared.length) details.open = true;
    const control = shared.length ? document.querySelector<HTMLInputElement>('[name="sede_comun"]')
      : details.querySelector<HTMLInputElement>(`[name="${name}_${ref}"]`);
    control?.scrollIntoView({ block: 'center' });
    control?.focus({ preventScroll: true });
  }
  async function verify(action: 'export' | 'check') {
    if (busy || (action === 'export' && (!confirmed || !plan.balanced))) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(action);
    setNotice('');
    setError('');
    try {
      const fresh = await refresh(controller.signal);
      if (controller.signal.aborted) return;
      if (preparationMode(fresh) !== 'open') {
        onUpdate(fresh);
        return;
      }
      if (fresh.rows.some((r, i) =>
        JSON.stringify(r.invoice?.basis) !== JSON.stringify(review.rows[i].invoice?.basis))) {
        setExported(false);
        throw new RemittanceError('Los datos de las facturas cambiaron. No uses la propuesta anterior. Vuelve a cargar el PDF.');
      }
      if (action === 'check') {
        setNotice('Las facturas siguen abiertas sin cruces. Antes de registrar algo, comprueba si hay recibos pendientes de aplicar en Odoo.');
        return;
      }
      const { buildPaymentExcel, downloadReview } = await import('@/lib/informes/pagosExcel');
      const blob = await buildPaymentExcel(pdf, fresh, input);
      if (!controller.signal.aborted) {
        downloadReview(blob, `Revision_${pdf.voucher}_${input.date}.xlsx`);
        setExported(true);
        setConfirmed(false);
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setConfirmed(false);
        setError(err instanceof RemittanceError ? err.message : 'No se pudo verificar Odoo o generar el Excel. No se registró ningún pago.');
      }
    } finally {
      if (!controller.signal.aborted) setBusy(null);
    }
  }
  return (
    <form aria-label="Preparación contable" onSubmit={e => { e.preventDefault(); void verify('export'); }}>
      <fieldset disabled={!!busy} className="mt-3 min-w-0 space-y-4">
        <legend className="font-semibold">1. Revisar las retenciones</legend>
        <p>Las opciones iniciales son sugerencias, no una liquidación fiscal. Verifica bases mínimas y excepciones. Escribe los importes sin separadores de miles. Los cambios solo duran mientras tengas esta revisión abierta.</p>
        {shared.length > 0 && <SharedIca rows={shared} key={shared.map(r => r.row.line.reference).join(',')}
          apply={(site, municipality) => applyLocation(shared.map(r => r.row.line.reference), site, municipality)} />}
        {missing && !shared.length && <p className="text-amber-900">Confirma la sede y el municipio de ReteICA con el soporte de retención o con el cliente. La dirección de entrega no los determina.</p>}
        {review.accumulations.map(group => {
          const targets = review.rows.filter(row => group.references.includes(row.line.reference) && row.line.breakdown?.income === group.income);
          if (targets.length !== 1) return null;
          const target = targets[0].line.reference;
          return <button key={target} type="button" className={button} onClick={() => change({
            items: groupIncome(review.rows, input.items, group.references, target, group.rate === 2.5 ? 'goods' : 'services'),
          })}>Acumular renta del {group.date} en {target} · {group.references.length} facturas</button>;
        })}
        <button type="button" className={button} aria-pressed={!!filteredRefs} onClick={() => setFilteredRefs(filteredRefs ? null :
          plan.rows.filter(r => r.issues.length || r.projected !== 0).map(r => r.row.line.reference))}>
          {filteredRefs ? 'Mostrar todas las facturas' : `Revisar pendientes (${plan.pending})`}
        </button>
        <div>{visible.map(item => {
          const ref = item.row.line.reference;
          const targets = icaLocationTargets(plan, item);
          return <InvoiceInputs key={ref} item={item} review={review} targets={targets}
            copyLocation={() => applyLocation(targets, item.input.site.trim(), item.input.municipality.trim())}
            update={patch => change({ items: { ...input.items, [ref]: { ...item.input, ...patch } } })} />;
        })}</div>
        <h4 className="font-semibold">2. Verificar el recibo de caja</h4>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label>Banco de ingreso
            <select className={field} value={input.bank} onChange={e => change({ bank: e.target.value })}>
              <option value="">Selecciona el banco</option>
              {banks.map(bank => <option key={bank}>{bank}</option>)}
            </select>
          </label>
          <label>Fecha contable<input className={field} type="date" value={input.date} onChange={e => change({ date: e.target.value })} /></label>
          <DecimalField label="Ingreso recibido (COP)" value={input.received} change={received => change({ received })} />
        </div>
        <p className="break-all">Memo sugerido: <strong>{plan.bankMemo}</strong></p>
        <div className="rounded-lg bg-background-light p-3 tabular-nums">
          <p>{plan.count} recibos de retención · 1 recibo de caja · {plan.crossings} cruces previstos</p>
          <p>Renta {cop(plan.income)} · ReteIVA {cop(plan.vat)} · ReteICA {cop(plan.ica)}</p>
          <p>Bruto {cop(pdf.gross)} · Retenciones {cop(plan.retained)} · Neto PDF {cop(pdf.paid)} · Diferencia con el ingreso: <strong>{cop(plan.difference)}</strong></p>
          {plan.issues.map(message => <p key={message} className="text-amber-900">{message}</p>)}
        </div>
        <h4 className="font-semibold">3. Confirmar y descargar la revisión</h4>
        {missing && <button type="button" className={button} onClick={() => focusLocation(missing)}>
          {shared.length ? 'Completar sede y municipio de ReteICA' : `Completar ReteICA de ${missing.row.line.reference}`}
        </button>}
        <p role="status">{notice} {plan.balanced && !exported && !busy
          && 'Todos los saldos proyectados están en cero. Revisa los datos y marca la casilla para habilitar la descarga.'}</p>
        <label className="flex min-h-12 items-start gap-2">
          <input type="checkbox" className="mt-1" checked={confirmed} disabled={!plan.balanced} onChange={e => setConfirmed(e.target.checked)} />
          Revisé facturas, fechas, bases, tarifas, agrupaciones y ajustes. {plan.ica > 0 && 'Confirmé sede, municipio y tarifa de ReteICA. '}Confirmé el ingreso y que no hay recibos pendientes de cruzar en Odoo.
        </label>
        <button type="submit" disabled={!confirmed || !plan.balanced || !!busy} className={button}>
          <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />{busy === 'export' ? 'Verificando saldos en Odoo…' : 'Verificar saldos y descargar Excel de revisión'}
        </button>
        {error && <p role="alert" className="text-red-700">{error}</p>}
        {exported && <div className="space-y-2 rounded-lg bg-background-light p-3">
          <h4 role="status" className="font-semibold">Excel generado · No se registró ningún pago</h4>
          <p>No importes el Excel. Compara la propuesta con tu procedimiento habitual y con el ingreso bancario. Verifica que no existan recibos sin aplicar.</p>
          <p>{plan.count > 0 && 'Revisa primero las retenciones y después el recibo de caja. '}El ingreso es uno solo, por {cop(plan.received)}. Comprueba su distribución por factura.</p>
          <p>Después del registro manual, consulta los cruces y el saldo real. La conciliación bancaria se verifica aparte en Odoo.</p>
          <button type="button" className={button} onClick={() => void verify('check')}>
            {busy === 'check' ? 'Consultando…' : 'Consultar cruces y saldos en Odoo'}
          </button>
        </div>}
      </fieldset>
    </form>
  );
}

export default function PreparacionPagos(props: Props) {
  const { review, pdf } = props;
  const mode = preparationMode(review);
  if (mode === 'history') return <HistoryDownload invoices={review.rows.map(r => r.invoice!)} pdf={pdf} />;
  if (mode === 'blocked') return <p className="text-amber-900">Solo consulta. No se prepara un lote parcial: revisa cliente, saldos, cruces, importes, descuentos o conceptos sin identificar.</p>;
  return (
    <details className="rounded-lg border border-border p-3">
      <summary className="cursor-pointer font-semibold">Preparar revisión contable · Sin registro ni importación en Odoo</summary>
      <PreparationForm {...props} />
    </details>
  );
}
