import type { AdvisorBoard } from '@/lib/comercial/tablero.server';
import type { AdvisorSalesDetail } from '@/lib/comercial/ventasDetalle';
import { formatCOP } from '@/lib/utils';
import { CLIENT_FILTERS, LEVEL_STYLE, actionLabel, dateLabel, monthLabel, pct, type ClientFilter } from './formato';

const timestamp = new Intl.DateTimeFormat('es-CO', { dateStyle: 'long', timeStyle: 'short', timeZone: 'America/Bogota' });
const cellHead = 'border-b border-slate-300 py-1 pr-2 text-left font-semibold';
const cell = 'border-b border-slate-200 py-1 pr-2 align-top';
const COUNTERS: [ClientFilter, (board: AdvisorBoard) => number][] = [
  ['todos', (board) => board.clients.assigned], ['compraron', (board) => board.clients.boughtThisMonth], ['al_dia', (board) => board.clients.active],
  ['seguimiento', (board) => board.clients.followUp], ['prioritaria', (board) => board.clients.priority], ['inactivo', (board) => board.clients.inactive],
  ['sin_compras', (board) => board.clients.withoutPurchases],
];

/**
 * Informe comercial para imprimir o guardar en PDF desde el navegador: solo se ve al imprimir.
 * Resume ventas, meta, clientes, a quién le vendió (con sus productos principales), gestión y alertas.
 */
export default function InformeComercial({ board, sales, salesError, printedAt }: { board: AdvisorBoard; sales: AdvisorSalesDetail | null; salesError: string | null; printedAt: string | null }) {
  const { sales: summary, management } = board;
  const contact = board.alerts.filter((row) => row.alert?.level === 'prioritaria' || row.alert?.level === 'seguimiento');
  return (
    <article aria-label={`Informe comercial de ${board.advisor.name}`} className="hidden text-[11px] leading-snug text-black print:block">
      <div className="flex items-end justify-between border-b-2 border-black pb-2">
        <div>
          <p className="text-[10px] uppercase tracking-wide">Imprima · Informe comercial</p>
          <h1 className="text-xl font-bold">{board.advisor.name}</h1>
        </div>
        <p className="text-right">Ventas de {monthLabel(board.today)}<br />con corte al {dateLabel(board.today)}</p>
      </div>

      <section className="mt-3 break-inside-avoid">
        <h2 className="mb-1 text-[13px] font-bold">Ventas del mes</h2>
        <table className="w-full border-collapse">
          <tbody>
            <tr><th scope="row" className={cellHead}>Ventas facturadas sin IVA</th><td className={cell}>{formatCOP(summary.sales)} · {summary.documents} documentos</td></tr>
            <tr><th scope="row" className={cellHead}>Mismo período del mes anterior</th><td className={cell}>{formatCOP(summary.previousMonth)} ({pct(summary.changeVsPreviousMonth)})</td></tr>
            <tr><th scope="row" className={cellHead}>Mismo período del año anterior</th><td className={cell}>{formatCOP(summary.previousYear)} ({pct(summary.changeVsPreviousYear)})</td></tr>
            <tr><th scope="row" className={cellHead}>Meta del mes</th><td className={cell}>{summary.goal ? `${formatCOP(summary.goal)} · cumplimiento ${summary.goalProgress?.toLocaleString('es-CO')} %` : 'Sin meta cargada'}</td></tr>
            <tr><th scope="row" className={cellHead}>Proyección al cierre</th><td className={cell}>{formatCOP(summary.projection)}{summary.goal ? ` (${Math.round(summary.projection / summary.goal * 100)} % de la meta)` : ''}</td></tr>
          </tbody>
        </table>
      </section>

      <section className="mt-3 break-inside-avoid">
        <h2 className="mb-1 text-[13px] font-bold">Clientes</h2>
        <table className="w-full border-collapse">
          <tbody>
            <tr>{COUNTERS.map(([filter]) => <th key={filter} scope="col" className={cellHead}>{CLIENT_FILTERS[filter].label}</th>)}</tr>
            <tr>{COUNTERS.map(([filter, value]) => <td key={filter} className={cell}>{value(board)}</td>)}</tr>
          </tbody>
        </table>
        {board.features.gestion && (
          <p className="mt-1">Gestión del mes: {management.recovered.count} clientes recuperados ({formatCOP(management.recovered.value)} comprados desde su regreso) · {management.opportunities.count} oportunidades abiertas ({formatCOP(management.opportunities.value)}) · {management.unmanaged} alertas sin gestionar · {management.managed30d} clientes gestionados en 30 días.</p>
        )}
      </section>

      <section className="mt-3">
        <h2 className="mb-1 text-[13px] font-bold">A quién le vendió</h2>
        {salesError && <p>No se pudo incluir el detalle de ventas: {salesError}</p>}
        {sales && (
          <table className="w-full border-collapse">
            <thead><tr><th scope="col" className={cellHead}>Cliente</th><th scope="col" className={cellHead}>Facturas</th><th scope="col" className={`${cellHead} text-right`}>Valor</th><th scope="col" className={`${cellHead} text-right`}>%</th><th scope="col" className={cellHead}>Productos principales</th></tr></thead>
            <tbody>
              {sales.clients.map((client) => (
                <tr key={client.partnerId ?? client.name} className="break-inside-avoid">
                  <th scope="row" className={`${cell} text-left font-semibold`}>{client.name}</th>
                  <td className={cell}>{client.invoiceCount}{client.creditNoteCount ? ` + ${client.creditNoteCount} NC` : ''}</td>
                  <td className={`${cell} text-right`}>{formatCOP(client.netSales)}</td>
                  <td className={`${cell} text-right`}>{client.sharePercent === null ? '—' : `${client.sharePercent.toLocaleString('es-CO')} %`}</td>
                  <td className={cell}>{client.products.slice(0, 3).map((product) => `${product.name} (${formatCOP(product.netSales)})`).join('; ')}{client.products.length > 3 ? `; y ${client.products.length - 3} más` : ''}</td>
                </tr>
              ))}
              <tr><th scope="row" className={`${cellHead} border-t-2 border-black`}>Total · {sales.clients.length} clientes</th><td className={`${cell} border-t-2 border-black`}>{sales.invoiceCount}{sales.creditNoteCount ? ` + ${sales.creditNoteCount} NC` : ''}</td><td className={`${cell} border-t-2 border-black text-right font-semibold`}>{formatCOP(sales.total)}</td><td className={`${cell} border-t-2 border-black`} colSpan={2} /></tr>
            </tbody>
          </table>
        )}
      </section>

      {board.recovered.length > 0 && (
        <section className="mt-3 break-inside-avoid">
          <h2 className="mb-1 text-[13px] font-bold">Clientes recuperados en el mes</h2>
          <ul className="list-disc pl-4">{board.recovered.map((client) => <li key={client.partnerId}>{client.name}: volvió a comprar el {dateLabel(client.lastPurchase)} · {formatCOP(client.valueSince)}</li>)}</ul>
        </section>
      )}

      <section className="mt-3">
        <h2 className="mb-1 text-[13px] font-bold">A quién contactar · {contact.length}</h2>
        {contact.length === 0 ? <p>No hay clientes por contactar.</p> : (
          <table className="w-full border-collapse">
            <thead><tr><th scope="col" className={cellHead}>Cliente</th><th scope="col" className={cellHead}>Estado</th><th scope="col" className={cellHead}>Motivo</th><th scope="col" className={`${cellHead} text-right`}>12 meses</th><th scope="col" className={cellHead}>Última gestión</th></tr></thead>
            <tbody>
              {contact.map((row) => (
                <tr key={row.partnerId} className="break-inside-avoid">
                  <th scope="row" className={`${cell} text-left font-semibold`}>{row.name}</th>
                  <td className={cell}>{row.alert ? LEVEL_STYLE[row.alert.level].label : '—'}</td>
                  <td className={cell}>{row.alert?.reason}</td>
                  <td className={`${cell} text-right`}>{formatCOP(row.sales12m)}</td>
                  <td className={cell}>{row.lastAction ? `${actionLabel(row.lastAction.estado)} · ${dateLabel(row.lastAction.fecha)}` : 'Sin gestión'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <p className="mt-4 border-t border-slate-300 pt-1 text-[9px]">Fuente: facturas publicadas en Odoo, sin IVA; las notas crédito restan. {printedAt ? `Generado el ${timestamp.format(new Date(printedAt))}` : 'Generado'} desde el tablero comercial de b2b.imprima.com.co.</p>
    </article>
  );
}
