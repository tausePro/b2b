import 'server-only';

import { roundCurrency } from '@/lib/comisiones/bonoPlataforma';
import { authenticate, type OdooSession } from '@/lib/odoo/client';
import { getServerOdooConfig } from '@/lib/odoo/serverConfig';
import { FinancialDataError, getOdooReportCompany, readIds, searchAll } from './finanzas.server';
import { invoiceReferences, PAYMENT_LOOKUP_LIMIT, type InvoiceBasis, type InvoiceSettlement, type SettlementReport } from './pagos';

function amount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new FinancialDataError('Odoo no confirmó todos los importes.');
  return roundCurrency(value);
}

function relation(value: unknown): [number, string] {
  if (!Array.isArray(value) || !Number.isSafeInteger(value[0]) || typeof value[1] !== 'string') {
    throw new FinancialDataError('No se pudieron comprobar los vínculos contables en Odoo.');
  }
  return [value[0], value[1]];
}

type Row = Record<string, unknown>;

async function readBases(session: OdooSession, companyId: number, invoices: Row[]) {
  const [lines, partners] = await Promise.all([
    searchAll(session, 'account.move.line', [
      ['company_id', '=', companyId], ['parent_state', '=', 'posted'], ['move_id', 'in', invoices.map(row => row.id)],
      ['display_type', 'in', ['product', 'tax']],
    ], ['move_id', 'display_type', 'product_id', 'tax_line_id', 'balance'], 10000),
    readIds(session, 'res.partner', invoices.flatMap(row => [
      relation(row.commercial_partner_id)[0], ...(row.partner_shipping_id ? [relation(row.partner_shipping_id)[0]] : []),
    ]), ['vat', 'city']),
  ]);
  const products = await readIds(session, 'product.product', lines.flatMap(line => line.product_id ? [relation(line.product_id)[0]] : []), ['type']);
  const types = new Map(products.map(row => [row.id, row.type]));
  const partnerById = new Map(partners.map(row => [row.id, row]));
  const grouped = new Map<number, Row[]>();
  for (const line of lines) {
    const id = relation(line.move_id)[0];
    const group = grouped.get(id) ?? [];
    group.push(line);
    grouped.set(id, group);
  }
  const bases = new Map<number, InvoiceBasis>();
  for (const invoice of invoices) {
    const clientId = relation(invoice.commercial_partner_id)[0];
    const nit = partnerById.get(clientId)?.vat;
    const city = invoice.partner_shipping_id && partnerById.get(relation(invoice.partner_shipping_id)[0])?.city;
    const details = grouped.get(Number(invoice.id)) ?? [];
    const items = details.filter(line => line.display_type === 'product');
    const taxes = details.filter(line => line.display_type === 'tax');
    const kinds = new Set(items.map(line => line.product_id ? types.get(relation(line.product_id)[0]) : null));
    const base = amount(invoice.amount_untaxed);
    const sum = (rows: Row[]) => roundCurrency(rows.reduce((n, line) => n - amount(line.balance), 0));
    if (sum(items) !== base || typeof invoice.invoice_date !== 'string') {
      throw new FinancialDataError(`No se pudo confirmar la base de ${invoice.name} con sus líneas.`, 422);
    }
    // No atribuir todos los impuestos al IVA si hay conceptos distintos o faltan líneas.
    const confirmedVat = taxes.every(line => line.tax_line_id && /^IVA VENTAS\b/i.test(relation(line.tax_line_id)[1]))
      && sum(taxes) === amount(invoice.amount_tax);
    bases.set(Number(invoice.id), {
      clientId, nit: typeof nit === 'string' ? nit : null, date: invoice.invoice_date, base,
      vat: confirmedVat ? sum(taxes) : null, deliveryCity: typeof city === 'string' ? city : null,
      concept: kinds.size !== 1 ? null : kinds.has('consu') ? 'goods' : kinds.has('service') ? 'services' : null,
      paymentState: String(invoice.payment_state),
    });
  }
  return bases;
}

export async function lookupInvoiceSettlements(input: string, includeBases = false): Promise<SettlementReport> {
  const names = invoiceReferences(input);
  if (!names.length || names.length > PAYMENT_LOOKUP_LIMIT || names.join(',') !== input) {
    throw new FinancialDataError(`Consulta entre 1 y ${PAYMENT_LOOKUP_LIMIT} referencias INIM distintas.`, 400);
  }
  const config = await getServerOdooConfig();
  if (!config) throw new FinancialDataError('Falta la configuración de Odoo.', 503);
  const session = await authenticate(config);
  const company = await getOdooReportCompany(session);
  const scope = ['company_id', '=', company.id];
  const rows = await searchAll(session, 'account.move', [
    scope, ['move_type', '=', 'out_invoice'], ['state', '=', 'posted'], ['name', 'in', names],
  ], ['id', 'name', 'commercial_partner_id', 'amount_total_signed', 'amount_residual_signed', 'company_currency_id', 'currency_id',
    ...(includeBases ? ['invoice_date', 'partner_shipping_id', 'amount_untaxed', 'amount_tax', 'payment_state'] : [])], PAYMENT_LOOKUP_LIMIT);
  const invoices = new Map<number, InvoiceSettlement>();
  for (const row of rows) {
    if (relation(row.company_currency_id)[1] !== 'COP' || relation(row.currency_id)[1] !== 'COP') {
      throw new FinancialDataError('La consulta de pagos solo admite facturas en COP. Separa las demás referencias.', 422);
    }
    const reference = String(row.name);
    if (rows.filter(other => other.name === reference).length !== 1) throw new FinancialDataError(`Referencia no única: ${reference}.`, 422);
    invoices.set(Number(row.id), {
      reference, client: relation(row.commercial_partner_id)[1], total: amount(row.amount_total_signed),
      residual: amount(row.amount_residual_signed), applications: [],
    });
  }
  const [lines, bases] = await Promise.all([
    invoices.size ? searchAll(session, 'account.move.line', [
      scope, ['move_id', 'in', [...invoices.keys()]], ['account_id.account_type', '=', 'asset_receivable'],
    ], ['id', 'move_id'], 1000) : [],
    includeBases && invoices.size ? readBases(session, company.id, rows) : null,
  ]);
  if (bases) for (const [id, invoice] of invoices) invoice.basis = bases.get(id);
  const byDebit = new Map(lines.map(line => [line.id, invoices.get(relation(line.move_id)[0])]));
  // Un abono puede cubrir varias facturas. Solo corresponde el importe de cada cruce, nunca el pago completo.
  const parts = lines.length ? await searchAll(session, 'account.partial.reconcile', [
    scope, ['debit_move_id', 'in', [...byDebit.keys()]],
  ], ['id', 'debit_move_id', 'credit_move_id', 'amount'], 3000) : [];
  const creditIds = [...new Set(parts.map(part => relation(part.credit_move_id)[0]))];
  const credits = creditIds.length ? await searchAll(session, 'account.move.line', [
    scope, ['parent_state', '=', 'posted'], ['id', 'in', creditIds],
  ], ['id', 'journal_id', 'date', 'move_name'], 3000) : [];
  const byCredit = new Map(credits.map(line => [line.id, line]));
  const journals = new Map<number, SettlementReport['journals'][number]>();
  for (const part of parts) {
    const invoice = byDebit.get(relation(part.debit_move_id)[0]);
    const credit = byCredit.get(relation(part.credit_move_id)[0]);
    if (!invoice || !credit || typeof credit.date !== 'string') throw new FinancialDataError('No se pudo verificar un cruce de cartera.');
    const [id, name] = relation(credit.journal_id);
    const applied = amount(part.amount);
    invoice.applications.push({
      journal: name, journalId: id, date: credit.date, amount: applied,
      entry: typeof credit.move_name === 'string' ? credit.move_name : undefined,
    });
    const bucket = journals.get(id) ?? { name, amount: 0, count: 0 };
    bucket.amount = roundCurrency(bucket.amount + applied);
    bucket.count++;
    journals.set(id, bucket);
  }
  for (const invoice of invoices.values()) {
    const applied = invoice.applications.reduce((sum, part) => sum + part.amount, 0);
    if (roundCurrency(invoice.total - invoice.residual - applied) !== 0) {
      throw new FinancialDataError(`Los cruces de ${invoice.reference} no concilian con el saldo de Odoo. Revisa la factura.`, 422);
    }
  }
  const results = [...invoices.values()].sort((a, b) => names.indexOf(a.reference) - names.indexOf(b.reference));
  return {
    invoices: results, unmatched: names.filter(name => !results.some(row => row.reference === name)),
    journals: [...journals.values()].sort((a, b) => b.amount - a.amount),
  };
}
