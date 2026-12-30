'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { BadgeDollarSign, CalendarDays, Loader2, RefreshCw } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import KpiCard from '@/components/ui/KpiCard';
import { getBogotaCalendarDate, roundCurrency } from '@/lib/comisiones/bonoPlataforma';
import { ADMIN_COMMISSION_FIRST_MONTH, ADMIN_COMMISSION_HOLDER, lastAdminCommissionStart, type AdminCommissionStart, type AdminCommissionSummary } from '@/lib/comisiones/administrador';
import {
  REGULAR_COMMISSION_LABELS, regularCommissionPeriod,
  type LowMarginCommissionKind, type PackagingCommissionPayment, type RegularCommissionBreakdown, type RegularCommissionLowMarginLine, type RegularCommissionReport,
} from '@/lib/comisiones/habitual';

const moneyFormatter = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const monthFormatter = new Intl.DateTimeFormat('es-CO', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const rateFormatter = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 });
const timestampFormatter = new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Bogota' });
const cell = 'px-4 py-3 text-right tabular-nums align-top';
const heading = 'px-4 py-3 text-right font-medium text-muted';
const button = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-border bg-white px-3 py-2 text-sm font-medium hover:bg-background-light focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

export function commissionMonthLabel(month: string): string {
  return monthFormatter.format(new Date(`${month}-01T00:00:00Z`));
}

function Amount({ value, known }: { value: number | null; known?: number }) {
  return <><span className={value === null ? 'text-amber-800' : value < 0 ? 'text-danger' : undefined}>{value === null && known === undefined ? 'Pendiente' : moneyFormatter.format(value ?? known!)}</span>{value === null && known !== undefined && <span className="mt-1 block text-xs text-amber-800">Parcial · requiere revisión</span>}</>;
}

export function CommissionBreakdown({ breakdown }: { breakdown: RegularCommissionBreakdown[] }) {
  return (
    <div className="overflow-x-auto" role="region" aria-label="Comisión habitual discriminada por categoría" tabIndex={0}>
      <table className="w-full text-sm">
        <caption className="sr-only">Comisión por categoría sobre ventas netas sin IVA, con notas crédito y ajustes conservando su signo.</caption>
        <thead><tr className="border-b border-border bg-background-light/50"><th scope="col" className="px-4 py-3 text-left font-medium text-muted">Categoría de comisión</th><th scope="col" className={heading}>Facturación sin IVA</th><th scope="col" className={heading}>Notas crédito</th><th scope="col" className={heading}>Base neta</th><th scope="col" className={heading}>Comisión calculada</th><th scope="col" className="px-4 py-3 text-left font-medium text-muted">Pago</th></tr></thead>
        <tbody>{breakdown.map(row => <tr key={row.kind} className="border-b border-border/50">
          <th scope="row" className="px-4 py-3 text-left align-top font-medium">{REGULAR_COMMISSION_LABELS[row.kind]}{row.rate !== null && <span className="ml-1 text-primary">{rateFormatter.format(row.rate)}%</span>}</th>
          <td className={cell}><Amount value={row.invoicedSales} /></td><td className={cell}><Amount value={row.creditNotes} /></td><td className={cell}><Amount value={row.netSales} /></td>
          <td className={cell}><Amount value={row.commission} known={row.knownCommission} />{row.missingCommissionLines > 0 && <span className="mt-1 block text-xs text-muted">{row.missingCommissionLines} líneas pendientes</span>}</td>
          <td className="px-4 py-3 align-top text-muted">{row.kind === 'packaging' ? 'Mes siguiente a la facturación' : '—'}</td>
        </tr>)}</tbody>
      </table>
    </div>
  );
}

export function PackagingPayments({ payments }: { payments: PackagingCommissionPayment[] }) {
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(payments.length / 50));
  const current = Math.min(page, totalPages);
  return (
    <details className="overflow-hidden rounded-xl border border-border bg-white">
      <summary className="cursor-pointer px-5 py-4 font-semibold">Empaques 2% · mes previsto de pago</summary>
      <p className="px-5 pb-3 text-xs text-muted">Desglose según las fechas y filtros consultados. Las notas crédito ajustan la base del mes en que se registran. El mes previsto no confirma un pago realizado.</p>
      <div className="overflow-x-auto" role="region" aria-label="Comisiones de Empaques por mes y asesora" tabIndex={0}>
        <table className="w-full text-sm">
          <caption className="sr-only">Comisión de Soluciones de Empaques por mes de facturación, asesora y mes siguiente de pago.</caption>
          <thead><tr className="border-b border-border bg-background-light/50"><th scope="col" className="px-4 py-3 text-left font-medium text-muted">Asesora</th><th scope="col" className="px-4 py-3 text-left font-medium text-muted">Facturación</th><th scope="col" className="px-4 py-3 text-left font-medium text-muted">Pago previsto</th><th scope="col" className={heading}>Base neta sin IVA</th><th scope="col" className={heading}>Comisión 2%</th></tr></thead>
          <tbody>{payments.slice((current - 1) * 50, current * 50).map(row => <tr key={`${row.advisorId ?? 'none'}:${row.invoiceMonth}`} className="border-b border-border/50">
            <th scope="row" className="px-4 py-3 text-left align-top font-medium">{row.advisorName}</th>
            <td className="px-4 py-3 align-top">{commissionMonthLabel(row.invoiceMonth)}{!row.completeMonth && <span className="mt-1 block text-xs text-amber-800">Mes parcial según el rango</span>}</td>
            <td className="px-4 py-3 align-top">{commissionMonthLabel(row.paymentMonth)}</td>
            <td className={cell}><Amount value={row.netSales} /></td><td className={cell}><Amount value={row.commission} known={row.knownCommission} /></td>
          </tr>)}</tbody>
        </table>
      </div>
      {payments.length === 0 && <p className="px-5 pb-4 text-sm text-muted">Sin facturación de Soluciones de Empaques en esta consulta.</p>}
      {totalPages > 1 && <nav aria-label="Páginas de pagos previstos de Empaques" className="flex items-center justify-between gap-3 p-4 text-sm"><span>Página {current} de {totalPages}</span><div className="flex gap-2"><button type="button" className={button} disabled={current <= 1} onClick={() => setPage(current - 1)}>Anterior</button><button type="button" className={button} disabled={current >= totalPages} onClick={() => setPage(current + 1)}>Siguiente</button></div></nav>}
    </details>
  );
}

const dateFormatter = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const quantityFormatter = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 3 });

const LOW_MARGIN_DETAIL: Record<LowMarginCommissionKind, { title: string; rate: string; description: string; empty: string }> = {
  very_low_margin: {
    title: 'Productos con margen menor al 10%', rate: '0%',
    description: 'Productos facturados en el período cuyo margen quedó por debajo del 10%; por eso no pagan comisión. Aplica a todas las categorías, incluidos tóner genéricos y Empaques.',
    empty: 'Ningún producto quedó con margen menor al 10% en esta consulta.',
  },
  low_margin: {
    title: 'Productos con margen entre 10% y 15%', rate: '0,5%',
    description: 'Productos generales facturados en el período con margen entre 10% y 15%; por eso su comisión es 0,5% en vez de 1%.',
    empty: 'Ningún producto quedó con margen entre 10% y 15% en esta consulta.',
  },
};

/** Productos facturados con margen menor al 10 % (pagan 0 %) o entre 10 % y 15 % (pagan 0,5 %): factura, cliente y producto, sin costo ni margen. */
export function LowMarginLines({ kind, lines, showAdvisor }: { kind: LowMarginCommissionKind; lines: RegularCommissionLowMarginLine[]; showAdvisor: boolean }) {
  const [page, setPage] = useState(1);
  const detail = LOW_MARGIN_DETAIL[kind];
  const totalPages = Math.max(1, Math.ceil(lines.length / 50));
  const current = Math.min(page, totalPages);
  return (
    <details className="overflow-hidden rounded-xl border border-border bg-white">
      <summary className="cursor-pointer px-5 py-4 font-semibold">{detail.title} · {detail.rate} <span className="font-normal text-muted">({lines.length} {lines.length === 1 ? 'línea' : 'líneas'})</span></summary>
      <p className="px-5 pb-3 text-xs text-muted">{detail.description} Las notas crédito aparecen con valor negativo.</p>
      <div className="overflow-x-auto" role="region" aria-label={detail.title} tabIndex={0}>
        <table className="w-full text-sm">
          <caption className="sr-only">{`${detail.title}: fecha, factura, cliente, producto, cantidad, base sin IVA y comisión de ${detail.rate}.`}</caption>
          <thead><tr className="border-b border-border bg-background-light/50">
            <th scope="col" className="px-4 py-3 text-left font-medium text-muted">Fecha</th>
            <th scope="col" className="px-4 py-3 text-left font-medium text-muted">Factura</th>
            {showAdvisor && <th scope="col" className="px-4 py-3 text-left font-medium text-muted">Asesora</th>}
            <th scope="col" className="px-4 py-3 text-left font-medium text-muted">Cliente</th>
            <th scope="col" className="px-4 py-3 text-left font-medium text-muted">Producto</th>
            <th scope="col" className={heading}>Cantidad</th>
            <th scope="col" className={heading}>Base sin IVA</th>
            <th scope="col" className={heading}>Comisión {detail.rate}</th>
          </tr></thead>
          <tbody>{lines.slice((current - 1) * 50, current * 50).map(line => <tr key={line.id} className="border-b border-border/50">
            <td className="px-4 py-3 align-top whitespace-nowrap">{dateFormatter.format(new Date(`${line.invoiceDate}T12:00:00Z`))}</td>
            <td className="px-4 py-3 align-top whitespace-nowrap">{line.invoiceName}{line.documentType === 'out_refund' && <span className="mt-1 block text-xs text-muted">Nota crédito</span>}</td>
            {showAdvisor && <td className="px-4 py-3 align-top">{line.advisorName}</td>}
            <td className="px-4 py-3 align-top">{line.clientName}</td>
            <th scope="row" className="px-4 py-3 text-left align-top font-medium">{line.sku && <span className="mr-1 font-mono text-xs text-muted">{line.sku}</span>}{line.productName}</th>
            <td className={cell}>{quantityFormatter.format(line.quantity)} {line.unitName}</td>
            <td className={cell}><Amount value={line.netSales} /></td>
            <td className={cell}><Amount value={line.commission} /></td>
          </tr>)}</tbody>
        </table>
      </div>
      {lines.length === 0 && <p className="px-5 pb-4 text-sm text-muted">{detail.empty}</p>}
      {totalPages > 1 && <nav aria-label={`Páginas de ${detail.title.toLowerCase()}`} className="flex items-center justify-between gap-3 p-4 text-sm"><span>Página {current} de {totalPages}</span><div className="flex gap-2"><button type="button" className={button} disabled={current <= 1} onClick={() => setPage(current - 1)}>Anterior</button><button type="button" className={button} disabled={current >= totalPages} onClick={() => setPage(current + 1)}>Siguiente</button></div></nav>}
    </details>
  );
}

const adminRateFormatter = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 3 });

/** Gerencia elige desde qué mes rige el 0,1 %. Los meses anteriores conservan el 0,01 %. */
function AdminCommissionStartForm({ start, onSaved }: { start: AdminCommissionStart; onSaved: () => void }) {
  const [month, setMonth] = useState(start.month ?? ADMIN_COMMISSION_FIRST_MONTH);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function save() {
    setSaving(true);
    setError('');
    try {
      const response = await fetch('/api/comisiones/compras', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ desde: month }) });
      const payload = await response.json().catch(() => null);
      if (!response.ok || payload?.desde !== month) throw new Error(payload?.error ?? 'No se pudo guardar el mes. Revisa tu sesión.');
      onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo guardar el mes.');
      setSaving(false);
    }
  }
  return (
    <div className="mx-5 mt-3 rounded-lg bg-background-light p-3 text-sm">
      <p>{start.month ? <>El 0,1% rige desde <strong>{commissionMonthLabel(start.month)}</strong>; los meses anteriores se calculan con 0,01%.</> : 'El 0,1% aplica a todos los meses.'}
        {start.chosenAt && <span className="text-muted"> Elegido{start.chosenBy && ` por ${start.chosenBy}`} el {timestampFormatter.format(new Date(start.chosenAt))}.</span>}</p>
      {start.canEdit && (
        <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); void save(); }}>
          <label className="font-medium">Rige desde
            <input type="month" required min={ADMIN_COMMISSION_FIRST_MONTH} max={lastAdminCommissionStart(getBogotaCalendarDate())} value={month} disabled={saving}
              onChange={event => { setMonth(event.target.value); setError(''); }} className="mt-1 block min-h-11 rounded-lg border border-border bg-white px-3" />
          </label>
          <button type="submit" className={`${button} min-h-11 disabled:opacity-50`} disabled={saving || !month || month === start.month}>{saving ? 'Guardando…' : 'Guardar mes'}</button>
        </form>
      )}
      {start.notice && <p className="mt-2 text-amber-800">{start.notice}</p>}
      {error && <p role="alert" className="mt-2 text-red-700">{error}</p>}
    </div>
  );
}

/** Comisión de Compras: porcentaje de toda la venta de la compañía sin Empaques, con las condiciones de margen de las asesoras. */
export function AdminCommission({ summary, period, completeMonth, onSaved }: { summary: AdminCommissionSummary & { start: AdminCommissionStart }; period: string; completeMonth: boolean; onSaved: () => void }) {
  const lines = summary.tiers.reduce((sum, row) => sum + row.lineCount, 0);
  return (
    <section aria-labelledby="comision-administrador" className="overflow-hidden rounded-xl border border-border bg-white">
      <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-4">
        <div className="max-w-2xl">
          <h3 id="comision-administrador" className="font-semibold">Comisión de {ADMIN_COMMISSION_HOLDER} · {adminRateFormatter.format(summary.rate)}% de las ventas</h3>
          <p className="mt-1 text-xs text-muted">Toda la venta neta sin IVA de {commissionMonthLabel(period)}, menos notas crédito y sin Empaques, que es una unidad de negocio aparte y no comisiona. Igual que en las asesoras: margen menor al 10% no paga y entre 10% y 15% paga la mitad.</p>
        </div>
        <div className="text-right">
          <p className="text-2xl font-semibold tabular-nums"><Amount value={summary.commission} known={summary.knownCommission} /></p>
          <p className="text-xs text-muted">{completeMonth ? 'Mes terminado · cálculo para revisión' : 'Mes en curso: importe provisional'}</p>
        </div>
      </div>
      <AdminCommissionStartForm key={summary.start.chosenAt ?? 'sin-elegir'} start={summary.start} onSaved={onSaved} />
      <div className="mt-3 overflow-x-auto" role="region" aria-label="Comisión de Compras por tramo de margen" tabIndex={0}>
        <table className="w-full text-sm">
          <caption className="sr-only">Base neta sin IVA y comisión de Compras por tramo de margen, con Empaques excluido.</caption>
          <thead><tr className="border-b border-border bg-background-light/50"><th scope="col" className="px-4 py-3 text-left font-medium text-muted">Tramo de margen</th><th scope="col" className={heading}>Tasa</th><th scope="col" className={heading}>Base neta sin IVA</th><th scope="col" className={heading}>Líneas</th><th scope="col" className={heading}>Comisión</th></tr></thead>
          <tbody>
            {summary.tiers.map(row => (
              <tr key={row.tier} className="border-b border-border/50">
                <th scope="row" className="px-4 py-3 text-left align-top font-medium">{row.label}</th>
                <td className={cell}>{row.rate === null ? 'Pendiente' : `${adminRateFormatter.format(row.rate)}%`}</td>
                <td className={cell}><Amount value={row.netSales} /></td>
                <td className={cell}>{row.lineCount}</td>
                <td className={cell}><Amount value={row.commission} /></td>
              </tr>
            ))}
            <tr className="border-b border-border/50 font-semibold">
              <th scope="row" className="px-4 py-3 text-left">Total sin Empaques</th>
              <td className={cell}>{adminRateFormatter.format(summary.rate)}%</td>
              <td className={cell}><Amount value={summary.netSales} /></td>
              <td className={cell}>{lines}</td>
              <td className={cell}><Amount value={summary.commission} known={summary.knownCommission} /></td>
            </tr>
            <tr>
              <th scope="row" className="px-4 py-3 text-left font-medium text-muted">Empaques · excluido</th>
              <td className={cell}>0%</td>
              <td className={cell}><Amount value={summary.packagingSales} /></td>
              <td className={cell}>—</td>
              <td className={cell}>—</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Fila de Carlos en la tabla del equipo: no vende, comisiona sobre toda la venta sin Empaques con los mismos tramos de margen. */
function AdminCommissionRow({ summary }: { summary: AdminCommissionSummary }) {
  const tier = (name: AdminCommissionSummary['tiers'][number]['tier']) => summary.tiers.find(row => row.tier === name)!;
  const [full, half, zero] = [tier('full'), tier('half'), tier('zero')];
  const base = (netSales: number) => <span className="mt-1 block text-xs text-muted">Base: {moneyFormatter.format(netSales)}</span>;
  return (
    <tr className="border-b border-border/50 bg-primary/5">
      <th scope="row" className="px-4 py-3 text-left align-top font-medium">{ADMIN_COMMISSION_HOLDER}
        <span className="mt-1 block text-xs font-normal text-muted">{adminRateFormatter.format(summary.rate)}% de la venta de toda la compañía, sin Empaques</span></th>
      <td className={cell}>—</td><td className={cell}>—</td>
      <td className={cell}><Amount value={half.commission} />{base(half.netSales)}<span className="block text-xs text-muted">Paga {adminRateFormatter.format(half.rate!)}%</span></td>
      <td className={cell}><Amount value={zero.commission} />{base(zero.netSales)}</td>
      <td className={cell}><Amount value={full.commission} />{base(full.netSales)}</td>
      <td className={cell}><Amount value={summary.commission} known={summary.knownCommission} /></td>
    </tr>
  );
}

/** Vendedores de Odoo que no son asesoras del portal: su venta sigue a la vista, pero no como si comisionaran. */
function OtherSellers({ sellers, range }: { sellers: RegularCommissionReport['advisors']; range: RegularCommissionReport['range'] }) {
  const query = new URLSearchParams({ desde: range.from, hasta: range.to });
  return (
    <div className="border-t border-border px-4 py-3 text-xs text-muted">
      <p>Ventas a nombre de vendedores de Odoo que no son asesoras del portal. No se incluyen en la tabla; si corresponden a una asesora, cambia el vendedor de la factura en Odoo.</p>
      <ul className="mt-1 space-y-1">{sellers.map(seller => (
        <li key={seller.id ?? 'none'}><span className="font-medium text-foreground">{seller.name}</span>: {moneyFormatter.format(roundCurrency(seller.breakdown.reduce((sum, row) => sum + row.netSales, 0)))} ·{' '}
          <Link href={`/dashboard/comisiones/asesoras/${seller.id ?? 'none'}?${query}`} className="underline underline-offset-2">Ver facturas</Link></li>
      ))}</ul>
    </div>
  );
}

export default function ComisionHabitual({ period, advisorId, refresh }: { period: string; advisorId: string; refresh: number }) {
  const { user } = useAuth();
  const [retry, setRetry] = useState(0);
  const key = JSON.stringify([user?.id, period, advisorId, refresh, retry]);
  const [result, setResult] = useState<{ key: string; data: RegularCommissionReport | null; error: string | null } | null>(null);
  useEffect(() => {
    if (!user?.id) return;
    const controller = new AbortController();
    const load = async () => {
      try {
        regularCommissionPeriod(period, getBogotaCalendarDate());
        const params = new URLSearchParams({ periodo: period });
        if (advisorId !== 'all') params.set('asesor_id', advisorId);
        const response = await fetch(`/api/comisiones/habitual?${params}`, { cache: 'no-store', signal: controller.signal });
        const payload = await response.json().catch(() => null);
        if (controller.signal.aborted) return;
        if (response.status === 401 || (response.redirected && new URL(response.url).pathname === '/login')) throw new Error('Inicia sesión para consultar tu comisión.');
        if (!response.ok) throw new Error(payload?.error || 'No se pudo consultar la comisión habitual.');
        const data = payload as RegularCommissionReport;
        if (data?.period !== period || data.currency !== 'COP' || !Array.isArray(data.breakdown) || !Array.isArray(data.advisors)
          || !Array.isArray(data.payments) || typeof data.canViewTeam !== 'boolean'
          || !data.breakdown.some(row => row.kind === 'packaging')
          || data.advisors.some(advisor => !Array.isArray(advisor.breakdown) || !advisor.breakdown.some(row => row.kind === 'packaging'))
          || (advisorId !== 'all' && data.advisorId !== advisorId)
          || (!data.canViewTeam && data.advisorId !== user.id)) throw new Error('La respuesta no corresponde al período y la asesora solicitados.');
        setResult({ key, data, error: null });
      } catch (error) {
        if (!controller.signal.aborted) setResult({ key, data: null, error: error instanceof Error ? error.message : 'No se pudo consultar la comisión habitual.' });
      }
    };
    void load();
    return () => controller.abort();
  }, [key, user?.id, period, advisorId]);
  const current = result?.key === key ? result : null;
  const data = current?.data;
  const packaging = data?.breakdown.find(row => row.kind === 'packaging');
  const team = data?.advisorId ? data.advisors : data?.advisors.filter(advisor => advisor.portalAdvisorId) ?? [];
  const otherSellers = data?.advisors.filter(advisor => !team.includes(advisor) && advisor.breakdown.some(row => row.lineCount > 0)) ?? [];
  return (
    <section className="space-y-4" aria-label="Comisión habitual por categoría">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">Comisión habitual · Empaques 2%</h2><p className="mt-1 text-sm text-muted">Facturas publicadas sin IVA, menos notas crédito. El 2% se aplica a Soluciones de Empaques y sus subcategorías, salvo los productos con margen menor al 10%, que no pagan comisión; el bono plataforma 0,5% conserva su liquidación separada.</p></div><button type="button" className={button} onClick={() => setRetry(value => value + 1)}><RefreshCw className="h-4 w-4" aria-hidden="true" />Actualizar comisión</button></div>
      {!current && <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted" role="status"><Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />Consultando comisiones de Odoo…</div>}
      {current?.error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{current.error}</p>}
      {data && packaging && <>
        {data.administrator && <AdminCommission summary={data.administrator} period={data.period} completeMonth={data.completeMonth} onSaved={() => setRetry(value => value + 1)} />}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <KpiCard title="Base neta Empaques" value={moneyFormatter.format(packaging.netSales)} subtitle={`${packaging.invoiceCount} facturas · ${packaging.creditNoteCount} notas crédito`} icon={<BadgeDollarSign className="h-5 w-5" aria-hidden="true" />} />
          <KpiCard title="Comisión Empaques 2%" value={moneyFormatter.format(packaging.commission ?? packaging.knownCommission)} subtitle={packaging.commission === null ? 'Parcial: revisar líneas pendientes' : `${commissionMonthLabel(data.period)} · Cálculo para revisión`} icon={<BadgeDollarSign className="h-5 w-5" aria-hidden="true" />} />
          <KpiCard title="Mes previsto de pago de Empaques" value={commissionMonthLabel(data.paymentPeriod)} subtitle={data.completeMonth ? 'Mes facturado terminado; no confirma pago realizado' : 'Mes en curso: importe provisional'} icon={<CalendarDays className="h-5 w-5" aria-hidden="true" />} />
        </div>
        <div className="overflow-hidden rounded-xl border border-border bg-white"><CommissionBreakdown breakdown={data.breakdown} /></div>
        {(['very_low_margin', 'low_margin'] as const).map(kind => <LowMarginLines key={kind} kind={kind} lines={(data.lowMarginLines ?? []).filter(line => line.commissionKind === kind)} showAdvisor={data.canViewTeam} />)}
        {data.canViewTeam && <div className="overflow-x-auto rounded-xl border border-border bg-white" role="region" aria-label="Comisión mensual por asesora" tabIndex={0}>
          <table className="w-full text-sm"><caption className="sr-only">Desglose de la comisión habitual por asesora; no incluye bono plataforma.</caption><thead><tr className="border-b border-border bg-background-light/50"><th scope="col" className="px-4 py-3 text-left font-medium text-muted">Persona</th><th scope="col" className={heading}>Base Empaques</th><th scope="col" className={heading}>Comisión Empaques 2%</th><th scope="col" className={heading}>Margen 10–15% · 0,5%</th><th scope="col" className={heading}>Margen &lt; 10% · 0%</th><th scope="col" className={heading}>Otras comisiones</th><th scope="col" className={heading}>Total habitual</th></tr></thead>
            <tbody>{team.map(advisor => {
              const pack = advisor.breakdown.find(row => row.kind === 'packaging')!;
              const low = advisor.breakdown.find(row => row.kind === 'low_margin');
              const veryLow = advisor.breakdown.find(row => row.kind === 'very_low_margin');
              const others = advisor.breakdown.filter(row => row.kind !== 'packaging' && row.kind !== 'low_margin' && row.kind !== 'very_low_margin');
              const otherKnown = roundCurrency(others.reduce((sum, row) => sum + row.knownCommission, 0));
              const otherMissing = others.some(row => row.commission === null);
              const totalKnown = roundCurrency(otherKnown + pack.knownCommission + (low?.knownCommission ?? 0) + (veryLow?.knownCommission ?? 0));
              return <tr key={advisor.id ?? 'none'} className="border-b border-border/50"><th scope="row" className="px-4 py-3 text-left align-top font-medium">{advisor.name}</th><td className={cell}><Amount value={pack.netSales} /></td><td className={cell}><Amount value={pack.commission} known={pack.knownCommission} /></td><td className={cell}>{low ? <><Amount value={low.commission} known={low.knownCommission} /><span className="mt-1 block text-xs text-muted">Base: {moneyFormatter.format(low.netSales)}</span></> : 'No disponible'}</td><td className={cell}>{veryLow ? <><Amount value={veryLow.commission} known={veryLow.knownCommission} /><span className="mt-1 block text-xs text-muted">Base: {moneyFormatter.format(veryLow.netSales)}</span></> : 'No disponible'}</td><td className={cell}><Amount value={otherMissing ? null : otherKnown} known={otherKnown} /></td><td className={cell}><Amount value={otherMissing || pack.commission === null || low?.commission === null || veryLow?.commission === null ? null : totalKnown} known={totalKnown} /></td></tr>;
            })}{data.administrator && <AdminCommissionRow summary={data.administrator} />}</tbody></table>
          {otherSellers.length > 0 && <OtherSellers sellers={otherSellers} range={data.range} />}
        </div>}
        <PackagingPayments payments={data.payments} />
        <p className="text-xs text-muted">Consultado: {timestampFormatter.format(new Date(data.generatedAt))} (Bogotá). Este bloque calcula la comisión comercial; las acciones de cerrar o marcar pagado pertenecen al bono plataforma de abajo.</p>
      </>}
    </section>
  );
}
