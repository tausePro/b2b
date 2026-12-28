'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Building2, Loader2, Percent, ReceiptText, ShoppingBag } from 'lucide-react';
import KpiCard from '@/components/ui/KpiCard';
import { getBogotaCalendarDate } from '@/lib/comisiones/bonoPlataforma';
import { formatMoney, formatMoneyShort, toDisplayName } from '@/lib/gerencia/formato';
import { PERIOD_PRESETS, presetRange, type PeriodPreset } from '@/lib/gerencia/periodos';
import { PLATFORM_CLIENT_STATUS, sharePercent, type PlatformAnalytics, type PlatformClient } from '@/lib/plataforma/analitica';
import { cn } from '@/lib/utils';
import ExcelGerencia from './ExcelGerencia';
import styles from './ProductosCliente.module.css';

const card = 'rounded-2xl border border-border bg-white p-5';
const dateLabel = (date: string) => new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));
const monthLabel = (month: string) => {
  const label = new Intl.DateTimeFormat('es-CO', { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(new Date(`${month}-01T12:00:00Z`));
  return label.charAt(0).toUpperCase() + label.slice(1);
};
const change = (current: number, previous: number) => (previous > 0 ? Math.round((current - previous) / previous * 1000) / 10 : null);
const trend = (value: number | null, label = 'vs período anterior') => (value === null ? undefined : { value: `${value > 0 ? '+' : ''}${value.toLocaleString('es-CO')} % ${label}`, positive: value >= 0 });
const percent = (value: number | null) => (value === null ? '—' : `${value.toLocaleString('es-CO', { maximumFractionDigits: 1 })} %`);

const cell = 'border-t border-border px-3 py-3 text-right align-top tabular-nums whitespace-nowrap';

/** Cada empresa montada: qué pidió por el portal y cuánto de su compra en Odoo entra por otros canales. */
function PlatformClients({ clients }: { clients: PlatformClient[] }) {
  const sum = (get: (client: PlatformClient) => number) => clients.reduce((total, client) => total + get(client), 0);
  const count = (status: PlatformClient['status']) => clients.filter((client) => client.status === status).length;
  const [total, portal] = [sum((client) => client.total), sum((client) => client.portal)];
  return (
    <div className="space-y-2">
      <div className={cn(styles.products, 'overflow-auto rounded-2xl border border-border bg-white')} style={{ maxBlockSize: 'min(760px, 80vh)' }} role="region" aria-labelledby="plataforma-directorio" tabIndex={0}>
        <table className="w-full border-separate border-spacing-0 text-sm">
          <caption id="plataforma-directorio" className="px-3 py-3 text-left"><span className="font-semibold">Clientes de la plataforma ({clients.length})</span>
            <span className="mt-1 block text-muted">{count('pidio')} pidieron en el período · {count('sin_pedidos')} han pedido antes, pero no en el período · {count('nunca')} nunca han pedido</span>
          </caption>
          <thead className="sticky top-0 z-10 bg-background-light text-muted"><tr>
            <th scope="col" className="px-3 py-3 text-left font-medium">Cliente</th><th scope="col" className="px-3 py-3 text-left font-medium">Situación</th>
            {['Pedidos', 'Último pedido', 'Facturado por plataforma', 'Otros canales', 'Compra total', '% plataforma'].map((label) => <th key={label} scope="col" className="px-3 py-3 text-right font-medium">{label}</th>)}
          </tr></thead>
          <tbody>{clients.map((client) => (
            <tr key={client.id}>
              <th scope="row" className="min-w-52 border-t border-border px-3 py-3 text-left align-top font-medium"><Link href={`/dashboard/clientes/${client.id}`} className="underline underline-offset-4">{client.name}</Link>
                <span className="block text-xs font-normal text-muted">{client.advisor ? toDisplayName(client.advisor) : 'Sin asesora asignada'}</span></th>
              <td data-label="Situación" className="border-t border-border px-3 py-3 align-top">{PLATFORM_CLIENT_STATUS[client.status]}</td>
              <td data-label="Pedidos" className={cell}>{client.orders}{client.orders > 0 && <span className="block text-xs text-muted">{formatMoney(client.ordersValue)}</span>}</td>
              <td data-label="Último pedido" className={cell}>{client.lastOrder ? dateLabel(client.lastOrder) : '—'}</td>
              <td data-label="Facturado por plataforma" className={cell}>{formatMoney(client.portal)}</td>
              <td data-label="Otros canales" className={cell}>{formatMoney(client.other)}</td>
              <td data-label="Compra total" className={cn(cell, 'font-semibold')}>{formatMoney(client.total)}</td>
              <td data-label="% plataforma" className={cell}>{percent(client.sharePercent)}</td>
            </tr>
          ))}</tbody>
          <tfoot><tr className="font-semibold">
            <th scope="row" colSpan={2} className="border-t border-border px-3 py-3 text-left">Total</th>
            <td data-label="Pedidos" className={cell}>{sum((client) => client.orders)}</td><td className={cell} />
            <td data-label="Facturado por plataforma" className={cell}>{formatMoney(portal)}</td><td data-label="Otros canales" className={cell}>{formatMoney(sum((client) => client.other))}</td>
            <td data-label="Compra total" className={cell}>{formatMoney(total)}</td><td data-label="% plataforma" className={cell}>{percent(sharePercent(portal, total))}</td>
          </tr></tfoot>
        </table>
      </div>
      <p className="text-xs text-muted">Compra total: facturas de Odoo sin IVA, menos notas crédito, de cada empresa montada. «Otros canales» es lo que compró sin un pedido del portal.</p>
    </div>
  );
}

/** Analítica · Plataforma B2B: pedidos aprobados en el portal y lo que de ellos se facturó en Odoo, con su peso en la venta total. */
export default function AnaliticaPlataforma() {
  const [today] = useState(() => getBogotaCalendarDate());
  const [preset, setPreset] = useState<PeriodPreset>('mes');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [applied, setApplied] = useState(() => presetRange('mes', getBogotaCalendarDate()));
  const [state, setState] = useState<{ key: string; data: PlatformAnalytics | null; error: string | null } | null>(null);
  const key = `${applied.from}:${applied.to}`;

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/gerencia/plataforma?${new URLSearchParams({ desde: applied.from, hasta: applied.to })}`, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null);
        if (!response.ok) throw new Error(data?.error ?? 'No se pudo consultar la plataforma.');
        setState({ key, data, error: null });
      })
      .catch((error) => { if (!controller.signal.aborted) setState({ key, data: null, error: error instanceof Error ? error.message : 'No se pudo consultar la plataforma.' }); });
    return () => controller.abort();
  }, [key, applied.from, applied.to]);

  const current = state?.key === key ? state : null;
  const data = current?.data;
  const maxMonth = Math.max(1, ...(data?.monthly ?? []).flatMap((month) => [month.ordersValue, month.portalInvoiced]));

  return (
    <section aria-labelledby="analitica-plataforma" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="analitica-plataforma" className="text-lg font-semibold">Plataforma B2B</h2>
          <p className="text-sm text-muted">Pedidos aprobados en el portal y su facturación en Odoo{data ? ` del ${dateLabel(data.range.from)} al ${dateLabel(data.range.to)}` : ''}.</p>
        </div>
        <div role="group" aria-label="Período" className="flex flex-wrap rounded-xl border border-border bg-white p-1">
          {PERIOD_PRESETS.map((option) => (
            <button key={option.value} type="button" aria-pressed={preset === option.value}
              onClick={() => { setPreset(option.value); if (option.value !== 'personalizado') setApplied(presetRange(option.value, today)); }}
              className={cn('min-h-9 rounded-lg px-3 text-sm font-medium', preset === option.value ? 'bg-foreground text-white' : 'text-muted hover:text-foreground')}>
              {option.label}
            </button>
          ))}
        </div>
      </div>
      {preset === 'personalizado' && (
        <form className="flex flex-wrap items-end gap-3 rounded-2xl border border-border bg-white p-4" onSubmit={(event) => { event.preventDefault(); if (custom.from && custom.to && custom.from <= custom.to) setApplied({ ...custom }); }}>
          <label className="text-sm font-medium">Desde<input type="date" required value={custom.from} max={custom.to || today} onChange={(event) => setCustom((value) => ({ ...value, from: event.target.value }))} className="mt-1 block min-h-11 rounded-xl border border-border px-3 text-sm" /></label>
          <label className="text-sm font-medium">Hasta<input type="date" required value={custom.to} min={custom.from || undefined} max={today} onChange={(event) => setCustom((value) => ({ ...value, to: event.target.value }))} className="mt-1 block min-h-11 rounded-xl border border-border px-3 text-sm" /></label>
          <button type="submit" className="inline-flex min-h-11 items-center rounded-xl bg-foreground px-4 text-sm font-semibold text-white">Ver período</button>
          <p className="w-full text-xs text-muted">Hasta 366 días.</p>
        </form>
      )}

      {!current && <p role="status" className="flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Consultando la plataforma y Odoo…</p>}
      {current?.error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{current.error}</p>}
      {data && <>
        {(preset !== 'personalizado' || (custom.from === applied.from && custom.to === applied.to)) &&
          <ExcelGerencia key={key} name={`Plataforma_B2B_${applied.from}_${applied.to}`}
            source={{ build: async () => (await import('@/lib/informes/gerenciaExcel')).buildPlatformExcel(data) }} />}
        <Link href={`/dashboard/gerencia?${new URLSearchParams({ desde: applied.from, hasta: applied.to, unidad: 'plataforma' })}`} className="inline-block text-sm font-medium text-primary underline underline-offset-4">Ver utilidad, productos y facturas de la plataforma</Link>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <KpiCard title="Facturado en Odoo desde la plataforma" value={formatMoney(data.invoiced.portal)} subtitle="Facturas de pedidos del portal, sin IVA y menos notas crédito" trend={trend(change(data.invoiced.portal, data.invoiced.previousPortal))} icon={<ReceiptText className="h-5 w-5" aria-hidden="true" />} />
          <KpiCard title="Participación en las ventas" value={percent(data.invoiced.sharePercent)} subtitle={`De ${formatMoneyShort(data.invoiced.total)} facturados en Odoo · período anterior ${percent(data.invoiced.previousSharePercent)}`} icon={<Percent className="h-5 w-5" aria-hidden="true" />} />
          <KpiCard title="Pedidos aprobados en el portal" value={String(data.orders.count)} subtitle={`${formatMoney(data.orders.value)} en pedidos${data.orders.averageTicket !== null ? ` · ticket ${formatMoneyShort(data.orders.averageTicket)}` : ''}`} trend={trend(change(data.orders.count, data.orders.previous.count))} icon={<ShoppingBag className="h-5 w-5" aria-hidden="true" />} />
          <KpiCard title="Empresas que pidieron" value={String(data.orders.companies)} subtitle={`Período anterior: ${data.orders.previous.companies}`} icon={<Building2 className="h-5 w-5" aria-hidden="true" />} />
        </div>
        <p className="text-xs text-muted">Fuentes: pedidos aprobados en la plataforma (por fecha de creación) y facturas publicadas en Odoo vinculadas a esos pedidos (por fecha de factura). Un pedido se factura después de aprobarse, así que ambas cifras no tienen por qué coincidir en el mismo período.</p>
        <PlatformClients clients={data.clients} />
        {data.warnings.map((warning) => <p key={warning} className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{warning}</p>)}

        <figure className={card}>
          <figcaption className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">Evolución · últimos 6 meses</span>
            <span className="flex gap-4 text-xs text-muted">
              <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-primary/40" aria-hidden="true" />Pedidos en el portal</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-[#5c7004]" aria-hidden="true" />Facturado en Odoo</span>
            </span>
          </figcaption>
          <div className="mt-4 flex h-44 items-end gap-3" aria-hidden="true">
            {data.monthly.map((month) => (
              <div key={month.month} className="flex flex-1 flex-col items-center gap-1">
                <span className="text-xs font-semibold">{percent(month.sharePercent)}</span>
                <div className="flex h-32 w-full items-end justify-center gap-1">
                  <span className="w-1/2 max-w-6 rounded-t bg-primary/40" style={{ height: `${Math.max(2, month.ordersValue / maxMonth * 100)}%` }} />
                  <span className="w-1/2 max-w-6 rounded-t bg-[#5c7004]" style={{ height: `${Math.max(2, month.portalInvoiced / maxMonth * 100)}%` }} />
                </div>
                <span className="text-xs text-muted">{monthLabel(month.month)}</span>
              </div>
            ))}
          </div>
          <div className="mt-4 overflow-x-auto" role="region" aria-label="Detalle mensual de la plataforma" tabIndex={0}>
            <table className="w-full min-w-[40rem] text-sm">
              <caption className="sr-only">Pedidos aprobados en el portal, facturado en Odoo desde la plataforma, ventas totales y participación por mes.</caption>
              <thead className="text-left text-xs text-muted"><tr>
                <th scope="col" className="py-2 pr-3 font-medium">Mes</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Pedidos</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Valor pedidos</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Facturado desde la plataforma</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Ventas totales Odoo</th>
                <th scope="col" className="py-2 pl-3 text-right font-medium">Participación</th>
              </tr></thead>
              <tbody>
                {data.monthly.map((month) => (
                  <tr key={month.month} className="border-t border-border">
                    <th scope="row" className="py-2 pr-3 text-left font-medium">{monthLabel(month.month)}</th>
                    <td className="px-3 py-2 text-right tabular-nums">{month.orders}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatMoneyShort(month.ordersValue)}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">{formatMoneyShort(month.portalInvoiced)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatMoneyShort(month.totalSales)}</td>
                    <td className="py-2 pl-3 text-right tabular-nums">{percent(month.sharePercent)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.monthly.at(-1)?.month === today.slice(0, 7) && <p className="mt-2 text-xs text-muted">El mes en curso va hasta {dateLabel(data.range.to <= today ? data.range.to : today)}.</p>}
        </figure>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <section aria-labelledby="plataforma-empresas" className={card}>
            <h3 id="plataforma-empresas" className="font-semibold">Empresas con más pedidos en el portal</h3>
            <ol className="mt-3 space-y-2">
              {data.orders.topCompanies.slice(0, 10).map((company, index) => (
                <li key={company.id} className="flex items-center gap-3 text-sm">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-[#5c7004]">{index + 1}</span>
                  <span className="min-w-0 flex-1"><span className="block truncate font-medium">{company.name}</span><span className="text-xs text-muted">{company.count} {company.count === 1 ? 'pedido' : 'pedidos'}</span></span>
                  <span className="font-semibold tabular-nums">{formatMoneyShort(company.value)}</span>
                </li>
              ))}
              {data.orders.topCompanies.length === 0 && <li className="text-sm text-muted">Sin pedidos aprobados en el período.</li>}
            </ol>
          </section>
          <section aria-labelledby="plataforma-clientes" className={card}>
            <h3 id="plataforma-clientes" className="font-semibold">Clientes con más facturado desde la plataforma</h3>
            <ol className="mt-3 space-y-2">
              {data.invoiced.topClients.slice(0, 10).map((client, index) => (
                <li key={client.partnerId ?? client.name} className="flex items-center gap-3 text-sm">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-[#5c7004]">{index + 1}</span>
                  <span className="min-w-0 flex-1 truncate font-medium">{client.name}</span>
                  <span className={cn('font-semibold tabular-nums', client.net < 0 && 'text-red-700')}>{formatMoneyShort(client.net)}</span>
                </li>
              ))}
              {data.invoiced.topClients.length === 0 && <li className="text-sm text-muted">Sin facturas de pedidos del portal en el período.</li>}
            </ol>
          </section>
        </div>
      </>}
    </section>
  );
}
