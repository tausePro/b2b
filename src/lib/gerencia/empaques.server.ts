import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { authenticate } from '@/lib/odoo/client';
import { getServerOdooConfig } from '@/lib/odoo/serverConfig';
import { buildPackagingRows, packagingTotals, selectPackagingLines, type PackagingReport, type PackagingSource } from './empaques';
import { previousFinancialRange, type FinancialRange } from './finanzas';
import { FinancialDataError, loadFinancialDataset, readIds } from './finanzas.server';

/** Cuadro de Empaques (solo lectura): líneas ya conciliadas del informe financiero, con la descripción y el pedido de Odoo. */
export async function getPackagingReport(admin: SupabaseClient, range: FinancialRange): Promise<PackagingReport> {
  const dataset = await loadFinancialDataset(admin, range);
  const previousRange = previousFinancialRange(range);
  const { packaging, related } = selectPackagingLines(dataset.lines, range);
  const selected = [...packaging, ...related];
  const sources = new Map<number, PackagingSource>();
  if (selected.length) {
    const config = await getServerOdooConfig();
    if (!config) throw new FinancialDataError('No está configurada la conexión Odoo.', 503);
    const session = await authenticate(config);
    const [lines, moves] = await Promise.all([
      readIds(session, 'account.move.line', selected.map(line => line.id), ['id', 'name']),
      readIds(session, 'account.move', selected.map(line => line.invoiceId), ['id', 'invoice_origin']),
    ]);
    const orders = new Map(moves.map(move => [Number(move.id), typeof move.invoice_origin === 'string' && move.invoice_origin ? move.invoice_origin : null]));
    const descriptions = new Map(lines.map(line => [Number(line.id), typeof line.name === 'string' ? line.name : '']));
    for (const line of selected) sources.set(line.id, { description: descriptions.get(line.id) || line.productName, order: orders.get(line.invoiceId) ?? null });
  }
  return {
    range, previousRange, generatedAt: dataset.generatedAt, company: dataset.company.name,
    totals: packagingTotals(packaging), previous: packagingTotals(selectPackagingLines(dataset.lines, previousRange).packaging),
    rows: buildPackagingRows(packaging, selected, sources), related: buildPackagingRows(related, selected, sources), relatedTotals: packagingTotals(related),
  };
}
