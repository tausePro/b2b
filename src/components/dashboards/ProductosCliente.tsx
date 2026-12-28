'use client';

import { useEffect, useState } from 'react';
import { ArrowLeft, ChevronDown, Loader2, PackageSearch, Search } from 'lucide-react';
import { getBogotaCalendarDate } from '@/lib/comisiones/bonoPlataforma';
import { presetRange } from '@/lib/gerencia/periodos';
import {
  filterCustomerProducts, pricelistName, type CustomerProduct, type CustomerProductsReport, type CustomerSearchResult,
} from '@/lib/gerencia/productosCliente';
import ClientesOdoo from './ClientesOdoo';
import VentasCliente, { formatPrice } from './VentasCliente';
import styles from './ProductosCliente.module.css';

const dateFormatter = new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeZone: 'UTC' });
const quantity = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 3 });
const formatDate = (value: string | null) => (value ? dateFormatter.format(new Date(`${value}T00:00:00Z`)) : '—');
/** Último precio frente al promedio del período: marca si subió o bajó más de 0,5 %. */
function priceTrend(last: number | null, average: number | null) {
  if (last === null || average === null || average <= 0) return null;
  const change = (last - average) / average * 100;
  if (Math.abs(change) < 0.5) return null;
  return { up: change > 0, label: `${change > 0 ? '▲' : '▼'} ${Math.abs(change).toLocaleString('es-CO', { maximumFractionDigits: 1 })} % vs. promedio` };
}
const cell = 'px-4 py-3 text-right tabular-nums align-top';
const heading = 'px-4 py-3 text-right font-medium text-muted';
const input = 'mt-1 block w-full rounded-lg border border-border bg-white px-3 py-2 text-sm';
const button = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-border bg-white px-3 py-2 text-sm font-medium hover:bg-background-light focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50';

type Loaded<T> = { key: string; data: T | null; error: string | null };
type Detail = { id: number; from: string; to: string };

async function fetchJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', signal });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error ?? 'No se pudo consultar Odoo.');
  return payload as T;
}

function ProductRow({ product }: { product: CustomerProduct }) {
  const [open, setOpen] = useState(false);
  const trend = priceTrend(product.lastUnitPrice, product.averageUnitPrice);
  return (
    <>
      <tr>
        <th scope="row" className="min-w-52 border-t border-border px-4 py-3 text-left align-top font-medium">
          <span className="block font-mono text-xs text-muted">{product.sku ?? 'Sin SKU'}</span>
          {product.name}
          <button type="button" aria-expanded={open} aria-label={`Historial de ${product.name}`} onClick={() => setOpen(!open)}
            className="mt-1 flex min-h-8 items-center gap-1 text-xs font-semibold underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-primary">
            <ChevronDown className={`h-4 w-4 ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
            {open ? 'Ocultar historial' : 'Ver historial por factura'}
          </button>
        </th>
        <td data-label="Cantidad neta" className={`${cell} border-t border-border`}>{product.mixedUnits ? 'Unidades mixtas' : `${quantity.format(product.quantity)} ${product.unitName}`}</td>
        <td data-label="Venta neta sin IVA" className={`${cell} whitespace-nowrap border-t border-border font-semibold`}>{formatPrice(product.netSales)}</td>
        <td data-label="Compras" className={`${cell} border-t border-border`}>{product.purchaseCount}</td>
        <td data-label="Última compra" className={`${cell} whitespace-nowrap border-t border-border`}>{formatDate(product.lastPurchase)}</td>
        <td data-label="Último precio sin IVA" className={`${cell} whitespace-nowrap border-t border-border`}>
          {formatPrice(product.lastUnitPrice)}
          {trend && <span className={`block text-xs ${trend.up ? 'text-amber-800' : 'text-emerald-700'}`}>{trend.label}</span>}
        </td>
        <td data-label="Precio promedio" className={`${cell} whitespace-nowrap border-t border-border`}>{formatPrice(product.averageUnitPrice)}</td>
      </tr>
      {open && <tr>
        <td colSpan={7} className="bg-background-light p-3">
          <table className="w-full text-sm">
            <caption className="sr-only">Historial de precios sin IVA de {product.name}</caption>
            <thead><tr>
              <th scope="col" className="p-2 text-left">Documento</th><th scope="col" className={heading}>Fecha</th>
              <th scope="col" className={heading}>Cantidad</th><th scope="col" className={heading}>Precio sin IVA</th>
              <th scope="col" className={heading}>Venta neta sin IVA</th>
            </tr></thead>
            <tbody>{product.history.map(line => (
              <tr key={line.id} className="border-t border-border">
                <th scope="row" className="p-2 text-left font-medium">{line.credit ? 'Nota crédito' : 'Factura'} {line.document}</th>
                <td data-label="Fecha" className={cell}>{formatDate(line.invoiceDate)}</td>
                <td data-label="Cantidad" className={cell}>{quantity.format(line.quantity)} {line.unitName}</td>
                <td data-label="Precio sin IVA" className={cell}>{formatPrice(line.unitPrice)}</td>
                <td data-label="Venta neta sin IVA" className={cell}>{formatPrice(line.netSales)}</td>
              </tr>
            ))}</tbody>
          </table>
        </td>
      </tr>}
    </>
  );
}

export default function ProductosCliente({ initialCustomerId = null }: { initialCustomerId?: number | null }) {
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const [detail, setDetail] = useState<Detail | null>(initialCustomerId ? { id: initialCustomerId, from: '', to: '' } : null);
  const [period, setPeriod] = useState({ from: '', to: '' });
  const [results, setResults] = useState<Loaded<CustomerSearchResult[]> | null>(null);
  const [report, setReport] = useState<Loaded<CustomerProductsReport> | null>(null);
  const detailKey = detail ? `${detail.id}:${detail.from}:${detail.to}` : '';
  // Búsqueda dentro de los productos del cliente (por nombre o SKU); se reinicia al cambiar de cliente.
  const [productQuery, setProductQuery] = useState({ customerId: 0, value: '' });
  const productSearch = productQuery.customerId === detail?.id ? productQuery.value : '';

  useEffect(() => {
    if (search.length < 2) return;
    const controller = new AbortController();
    fetchJson<{ clientes: CustomerSearchResult[] }>(`/api/gerencia/productos-cliente?${new URLSearchParams({ buscar: search })}`, controller.signal)
      .then(data => setResults({ key: search, data: data.clientes, error: null }))
      .catch(error => { if (!controller.signal.aborted) setResults({ key: search, data: null, error: error.message }); });
    return () => controller.abort();
  }, [search]);

  useEffect(() => {
    if (!detail) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ cliente_id: String(detail.id) });
    if (detail.from) params.set('desde', detail.from);
    if (detail.to) params.set('hasta', detail.to);
    fetchJson<CustomerProductsReport>(`/api/gerencia/productos-cliente?${params}`, controller.signal)
      .then(data => { setReport({ key: detailKey, data, error: null }); setPeriod(data.range); })
      .catch(error => { if (!controller.signal.aborted) setReport({ key: detailKey, data: null, error: error.message }); });
    return () => controller.abort();
  }, [detail, detailKey]);

  const currentResults = results?.key === search ? results : null;
  const currentReport = detail && report?.key === detailKey ? report : null;
  const data = currentReport?.data;
  const visibleProducts = data ? filterCustomerProducts(data.products, productSearch) : [];

  return (
    <div className="space-y-6">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-foreground"><PackageSearch className="h-6 w-6 text-primary" aria-hidden="true" />Ventas por cliente</h1>
        <p className="mt-1 text-sm text-muted">Todos los clientes de Odoo, aunque no estén en la plataforma. Abre un cliente para ver sus ventas, productos y precios por factura, y descargar el informe en Excel o PDF. Las asesoras ven solo sus clientes asignados.</p>
      </header>

      {!detail && <>
        <form role="search" className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-white p-4" onSubmit={(event) => { event.preventDefault(); setSearch(draft.trim()); }}>
          <label className="min-w-64 flex-1 text-sm font-medium">Cliente (nombre o NIT)
            <input type="search" value={draft} minLength={2} maxLength={80} required onChange={(event) => setDraft(event.target.value)} className={input} />
          </label>
          <button type="submit" className={button}><Search className="h-4 w-4" aria-hidden="true" />Buscar</button>
        </form>
        {search.length >= 2 && !currentResults && <p role="status" className="flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Buscando clientes en Odoo…</p>}
        {currentResults?.error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{currentResults.error}</p>}
        {currentResults?.data && (
          <div className="overflow-x-auto rounded-xl border border-border bg-white" role="region" aria-labelledby="clientes-resultados" tabIndex={0}>
            <table className="w-full text-sm">
              <caption id="clientes-resultados" className="px-4 py-3 text-left font-semibold">Resultados en todo Odoo{currentResults.data.length >= 50 ? ' · los 50 con factura más reciente; escribe más del nombre para acotar' : ''}</caption>
              <thead className="bg-background-light"><tr><th scope="col" className="px-4 py-3 text-left font-medium text-muted">Cliente</th><th scope="col" className="px-4 py-3 text-left font-medium text-muted">Tarifa en Odoo</th><th scope="col" className="px-4 py-3 text-left font-medium text-muted">Última factura</th><th scope="col" className="px-4 py-3"><span className="sr-only">Acción</span></th></tr></thead>
              <tbody>{currentResults.data.map(customer => (
                <tr key={customer.id} className="border-t border-border">
                  <th scope="row" className="px-4 py-3 text-left font-medium">{customer.name}<span className="mt-1 block text-xs font-normal text-muted">NIT: {customer.vat ?? 'No registrado'}</span></th>
                  <td className="px-4 py-3">{customer.pricelistName ?? '—'}</td>
                  <td className="px-4 py-3">{formatDate(customer.lastInvoiceDate)}</td>
                  <td className="px-4 py-3 text-right"><button type="button" className={button} onClick={() => setDetail({ id: customer.id, from: '', to: '' })}>Ver informe</button></td>
                </tr>
              ))}</tbody>
            </table>
            {currentResults.data.length === 0 && <p className="px-4 pb-4 text-sm text-muted">No hay clientes que coincidan con la búsqueda.</p>}
          </div>
        )}
        <ClientesOdoo query={draft} onSelect={(id, range) => setDetail({ id, ...range })} />
      </>}

      {detail && (
        <section aria-labelledby="productos-cliente" className="space-y-4">
          <button type="button" className={button} onClick={() => { setDetail(null); setReport(null); }}><ArrowLeft className="h-4 w-4" aria-hidden="true" />Volver a la búsqueda</button>
          {!currentReport && <p role="status" className="flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Consultando facturas del cliente…</p>}
          {currentReport?.error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{currentReport.error}</p>}
          {data && <div>
            <h2 id="productos-cliente" className="text-lg font-semibold">{data.customer.name}</h2>
            <p className="text-sm text-muted">NIT: {data.customer.vat ?? 'No registrado'} · Tarifa actual en Odoo: {data.customer.pricelistName ?? 'ninguna'} · {data.products.length} productos</p>
          </div>}
          {currentReport && (
            <form className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-white p-4" onSubmit={(event) => { event.preventDefault(); setDetail({ id: detail.id, ...period }); }}>
              <label className="text-sm font-medium">Desde<input type="date" value={period.from} max={period.to || undefined} required onChange={(event) => setPeriod(value => ({ ...value, from: event.target.value }))} className={input} /></label>
              <label className="text-sm font-medium">Hasta<input type="date" value={period.to} min={period.from || undefined} required onChange={(event) => setPeriod(value => ({ ...value, to: event.target.value }))} className={input} /></label>
              <button type="submit" className={button}>Aplicar período</button>
              <button type="button" className={button} onClick={() => setDetail({ id: detail.id, ...presetRange('anio', getBogotaCalendarDate()) })}>Año a la fecha</button>
              <button type="button" className={button} onClick={() => {
                const year = Number(getBogotaCalendarDate().slice(0, 4)) - 1;
                setDetail({ id: detail.id, from: `${year}-01-01`, to: `${year}-12-31` });
              }}>Año anterior</button>
            </form>
          )}
          {data && <>
            <VentasCliente report={data} datesChanged={period.from !== data.range.from || period.to !== data.range.to} />
            <div className="flex flex-wrap items-center gap-3">
              <label className="relative min-w-64 flex-1 sm:max-w-md">
                <span className="sr-only">Buscar producto del cliente</span>
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
                <input type="search" value={productSearch} onChange={(event) => setProductQuery({ customerId: data.customer.id, value: event.target.value })}
                  placeholder="Buscar producto por nombre o SKU…" className="min-h-11 w-full rounded-xl border border-border bg-white pl-9 pr-3 text-sm" />
              </label>
              <p className="text-sm text-muted" aria-live="polite">
                {visibleProducts.length === data.products.length ? `${data.products.length} productos` : `${visibleProducts.length} de ${data.products.length} productos`}
                {productSearch && <span> · las descargas incluyen todos</span>}
              </p>
            </div>
            <div className={`${styles.products} overflow-auto rounded-xl border border-border bg-white`} style={{ maxBlockSize: 'min(720px, 80vh)' }} role="region" aria-labelledby="productos-cliente-tabla" tabIndex={0}>
              <table className="w-full border-separate border-spacing-0 text-sm">
                <caption id="productos-cliente-tabla" className="px-4 py-3 text-left font-semibold">Productos comprados del {formatDate(data.range.from)} al {formatDate(data.range.to)}</caption>
                <thead className="sticky top-0 z-10 bg-background-light"><tr>
                  <th scope="col" className="px-4 py-3 text-left font-medium text-muted">SKU / Producto</th>
                  <th scope="col" className={heading}>Cantidad neta</th><th scope="col" className={heading}>Venta neta sin IVA</th>
                  <th scope="col" className={heading}>Compras</th><th scope="col" className={heading}>Última compra</th>
                  <th scope="col" className={heading}>Último precio sin IVA</th><th scope="col" className={heading}>Promedio</th>
                </tr></thead>
                <tbody>{visibleProducts.map(product => <ProductRow key={product.productId} product={product} />)}</tbody>
              </table>
              {data.products.length === 0 && <p className="px-4 pb-4 text-sm text-muted">El cliente no tiene productos facturados en el período.</p>}
              {data.products.length > 0 && visibleProducts.length === 0 && <p className="px-4 pb-4 text-sm text-muted">Ningún producto coincide con “{productSearch.trim()}”. Prueba con otra palabra o con el SKU.</p>}
            </div>
            <div className="space-y-1 text-xs text-muted">
              {data.warnings.map(warning => <p key={warning}>{warning}</p>)}
              <p>Para importar en Odoo: crea la tarifa &quot;{pricelistName(data)}&quot; en Ventas › Configuración › Tarifas, llena la columna fixed_price del archivo y cárgalo en Reglas de tarifa › Importar.</p>
            </div>
          </>}
        </section>
      )}
    </div>
  );
}
