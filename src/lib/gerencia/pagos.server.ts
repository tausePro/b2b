import 'server-only';

import { roundCurrency } from '@/lib/comisiones/bonoPlataforma';
import { authenticate } from '@/lib/odoo/client';
import { getServerOdooConfig } from '@/lib/odoo/serverConfig';
import { FinancialDataError, getOdooReportCompany, searchAll } from './finanzas.server';
import { invoiceReferences, PAYMENT_LOOKUP_LIMIT, type InvoiceSettlement, type SettlementReport } from './pagos';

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

export async function lookupInvoiceSettlements(input: string): Promise<SettlementReport> {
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
  ], ['id', 'name', 'commercial_partner_id', 'amount_total_signed', 'amount_residual_signed', 'company_currency_id', 'currency_id'], PAYMENT_LOOKUP_LIMIT);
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
  const lines = invoices.size ? await searchAll(session, 'account.move.line', [
    scope, ['move_id', 'in', [...invoices.keys()]], ['account_id.account_type', '=', 'asset_receivable'],
  ], ['id', 'move_id'], 1000) : [];
  const byDebit = new Map(lines.map(line => [line.id, invoices.get(relation(line.move_id)[0])]));
  // Un abono puede cubrir varias facturas. Solo corresponde el importe de cada cruce, nunca el pago completo.
  const parts = lines.length ? await searchAll(session, 'account.partial.reconcile', [
    scope, ['debit_move_id', 'in', [...byDebit.keys()]],
  ], ['id', 'debit_move_id', 'credit_move_id', 'amount'], 3000) : [];
  const creditIds = [...new Set(parts.map(part => relation(part.credit_move_id)[0]))];
  const credits = creditIds.length ? await searchAll(session, 'account.move.line', [
    scope, ['parent_state', '=', 'posted'], ['id', 'in', creditIds],
  ], ['id', 'journal_id', 'date'], 3000) : [];
  const byCredit = new Map(credits.map(line => [line.id, line]));
  const journals = new Map<number, SettlementReport['journals'][number]>();
  for (const part of parts) {
    const invoice = byDebit.get(relation(part.debit_move_id)[0]);
    const credit = byCredit.get(relation(part.credit_move_id)[0]);
    if (!invoice || !credit || typeof credit.date !== 'string') throw new FinancialDataError('No se pudo verificar un cruce de cartera.');
    const [id, name] = relation(credit.journal_id);
    const applied = amount(part.amount);
    invoice.applications.push({ journal: name, date: credit.date, amount: applied });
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
