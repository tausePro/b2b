import { roundCurrency } from '@/lib/comisiones/bonoPlataforma';
import type { Remittance } from './comprobante';
import type { PaymentReview } from './revisionPagos';

type ReviewRow = PaymentReview['rows'][number];
export const banks = ['BANCO DE OCCIDENTE', 'BANCOLOMBIA CTE (Nuevo)'] as const;
export type Income = 'goods' | 'services' | 'none';
export interface TaxInput {
  income: Income;
  incomeBase: string;
  destination: string;
  vat: boolean;
  vatBase: string;
  ica: boolean;
  icaBase: string;
  site: string;
  municipality: string;
  perThousand: string;
  incomeAdjustment: string;
  vatAdjustment: string;
  icaAdjustment: string;
  reason: string;
  dateChecked: boolean;
}
export interface PaymentInput {
  date: string;
  bank: string;
  received: string;
  items: Record<string, TaxInput>;
}

export function preparationMode(review: PaymentReview) {
  const { rows } = review;
  if (!rows.length || review.matched !== rows.length || new Set(rows.map(r => r.invoice?.basis?.clientId)).size !== 1 ||
    rows.some(r => !r.clientMatches || !r.invoice?.basis || r.invoice.total !== r.line.gross)) return 'blocked';
  if (rows.every(r => r.invoice?.residual === 0)) return 'history';
  // Nunca preparar un lote parcial ni reutilizar el saldo anterior a un cruce.
  if (rows.some(r => r.blocked || r.invoice!.applications.length || r.invoice!.residual !== r.line.gross
    || r.invoice!.basis!.paymentState !== 'not_paid' || r.line.discount || r.line.breakdown?.cree)) return 'blocked';
  return 'open';
}

export function initialPayment(pdf: Remittance, review: PaymentReview): PaymentInput {
  const items: Record<string, TaxInput> = {};
  for (const { line, invoice, difference, reference } of review.rows) {
    const basis = invoice?.basis;
    const base = String(basis?.base ?? '');
    const income = line.breakdown ? line.breakdown.income > 0 : difference > 0;
    items[line.reference] = {
      income: income && basis?.concept ? basis.concept : 'none', incomeBase: base, destination: line.reference,
      vat: line.breakdown ? line.breakdown.vat > 0 : difference > 0 && !!basis?.vat,
      vatBase: String(basis?.vat ?? ''), ica: !!line.breakdown?.ica, icaBase: base,
      site: '', municipality: '', perThousand: reference?.icaRate?.toString().replace('.', ',') ?? '',
      incomeAdjustment: '', vatAdjustment: '', icaAdjustment: '', reason: '', dateChecked: false,
    };
  }
  return { date: pdf.date, bank: '', received: '', items };
}

// Sin separadores de miles: no interpretar "1.000" como un peso.
function amount(text: string, signed = false) {
  const value = text.trim();
  if (signed && !value) return 0;
  if (!(signed ? /^[+-]?\d{1,12}([.,]\d{1,2})?$/ : /^\d{1,12}([.,]\d{1,2})?$/).test(value)) return null;
  return Number(value.replace(',', '.'));
}

export function groupCandidates(rows: ReviewRow[], row: ReviewRow) {
  const basis = row.invoice?.basis;
  return rows.filter(other => basis && other.invoice?.basis?.clientId === basis.clientId
    && other.invoice.basis.date === basis.date && !other.dateMismatch && !row.dateMismatch);
}

export function groupIncome(rows: ReviewRow[], items: Record<string, TaxInput>, references: string[], destination: string, income: Income) {
  const next = { ...items };
  const target = rows.find(row => row.line.reference === destination);
  if (!target || !references.includes(destination) || income === 'none') return items;
  const candidates = groupCandidates(rows, target);
  if (!references.every(ref => candidates.some(row => row.line.reference === ref))) return items;
  for (const ref of references) {
    next[ref] = { ...items[ref], income, destination, incomeAdjustment: '' };
  }
  return next;
}

function numberOf(reference: string) {
  return reference.replace(/^INIM/, '');
}

// La base se lleva a centavos antes de redondear al peso, incluso en el medio peso.
function roundedTax(base: number, milliRate: number) {
  const cents = BigInt(Math.round(base * 100));
  return Number((cents * BigInt(milliRate) + BigInt(50_000_000)) / BigInt(100_000_000));
}

export function calculateTaxes(rows: ReviewRow[], items: Record<string, TaxInput>) {
  const groups = new Map<string, ReviewRow[]>();
  const invalid = new Set<string>();
  for (const row of rows) {
    const { reference } = row.line;
    const { destination, income } = items[reference];
    if (income === 'none') continue;
    const target = items[destination];
    if (destination !== reference && (!target || target.destination !== destination || target.income !== income
      || !groupCandidates(rows, row).some(r => r.line.reference === destination))) {
      invalid.add(reference);
      continue;
    }
    const group = groups.get(destination) ?? [];
    group.push(row);
    groups.set(destination, group);
  }
  return rows.map(row => {
    const { line, invoice } = row;
    const ref = line.reference;
    const input = items[ref];
    const basis = invoice?.basis;
    const issues: string[] = [];
    if (row.dateMismatch && !input.dateChecked) issues.push('Confirma la diferencia entre la fecha de la factura y la del PDF.');
    const receipts: { journal: string; memo: string; base: number; rate: string; calculated: number; adjustment: number; total: number }[] = [];
    function baseFor(label: string, text: string, max?: number | null) {
      const value = amount(text);
      if (!value || !max || value > max) {
        issues.push(`Verifica la base de ${label}: debe ser positiva y no superar el importe verificado en Odoo.`);
        return 0;
      }
      return value;
    }
    function tax(journal: string, memo: string, base: number, rate: string, milliRate: number, delta: string) {
      const adjustment = amount(delta, true);
      const calculated = roundedTax(base, milliRate);
      const total = roundCurrency(calculated + (adjustment ?? 0));
      if (adjustment === null || calculated <= 0 || total <= 0 || total > base) {
        issues.push(`Revisa el importe y el ajuste de ${journal}.`);
        return 0;
      }
      if (adjustment && !input.reason.trim() && !issues.includes('Justifica el ajuste de redondeo.')) issues.push('Justifica el ajuste de redondeo.');
      receipts.push({ journal, memo, base, rate, calculated, adjustment, total });
      return total;
    }

    const sources = groups.get(ref) ?? [];
    const ownBase = input.income !== 'none' ? baseFor('renta', input.incomeBase, basis?.base) : 0;
    let income = 0;
    if (invalid.has(ref)) issues.push('La agrupación de renta requiere la misma fecha, cliente y concepto, y un único destino.');
    if (sources.length) {
      const base = roundCurrency(sources.reduce((sum, r) => sum + (amount(items[r.line.reference].incomeBase) ?? 0), 0));
      const goods = input.income === 'goods';
      const refs = sources.map(r => numberOf(r.line.reference)).join('-');
      income = tax(goods ? 'RF POR VENTAS 2.5%' : 'RF POR SERVICIO 4%',
        `${goods ? 'RTF' : 'RF SERVICIOS'} FACT${sources.length > 1 ? 'S' : ''} ${refs}`,
        base, goods ? '2,5 %' : '4 %', goods ? 25000 : 40000, input.incomeAdjustment);
    }
    const vat = input.vat ? tax('RF POR IVA', `RF IVA FACT ${numberOf(ref)}`,
      baseFor('ReteIVA', input.vatBase, basis?.vat), '15 %', 150000, input.vatAdjustment) : 0;
    let ica = 0;
    const missingIcaLocation = input.ica && (!input.municipality.trim() || !input.site.trim());
    const icaFromPdf = input.ica && !!line.breakdown?.ica && !input.perThousand.trim();
    if (input.ica) {
      const rate = Number(input.perThousand.trim().replace(',', '.'));
      if (missingIcaLocation) issues.push('Confirma la sede y el municipio de ReteICA.');
      if (icaFromPdf) {
        // Conservar el importe explícito en la proyección sin generar un recibo sin tarifa.
        ica = line.breakdown!.ica;
        issues.push('ReteICA incluida según el PDF. Verifica la base y escribe la tarifa para calcular el recibo.');
      } else if (!/^\d{1,4}([.,]\d{1,3})?$/.test(input.perThousand.trim()) || rate <= 0 || rate > 1000) {
        issues.push('Indica una tarifa de ReteICA válida por mil.');
      } else {
        ica = tax('Rete ICA', `RETE ICA ${rate}X1000 FACT ${numberOf(ref)}`,
          baseFor('ReteICA', input.icaBase, basis?.base), `${rate} ‰`, Math.round(rate * 1000), input.icaAdjustment);
      }
    }
    const retained = roundCurrency(income + vat + ica);
    const difference = roundCurrency(line.gross - line.discount - line.paid - retained);
    if (difference) issues.push('El pago y las retenciones no cuadran con esta factura.');
    if (line.breakdown && (line.breakdown.income !== income || line.breakdown.vat !== vat || line.breakdown.ica !== ica)) {
      issues.push('Los conceptos no coinciden con el desglose del PDF.');
    } else if (line.retained > 0 && line.retained !== retained) issues.push('El total retenido difiere del PDF.');
    const projected = invoice ? roundCurrency(invoice.residual - retained - line.paid) : null;
    return { row, input, ownBase, sources: sources.map(r => r.line.reference), receipts, income, vat, ica, missingIcaLocation, icaFromPdf, retained, difference, projected, issues };
  });
}

export function preparePayment(pdf: Remittance, review: PaymentReview, input: PaymentInput) {
  if (preparationMode(review) !== 'open') return null;
  const rows = calculateTaxes(review.rows, input.items);
  const issues: string[] = [];
  const received = amount(input.received);
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(input.date) && Number.isFinite(Date.parse(input.date))
    && new Date(input.date).toISOString().slice(0, 10) === input.date;
  if (!validDate) issues.push('Confirma la fecha contable.');
  if (!banks.some(bank => bank === input.bank)) issues.push('Selecciona el banco de ingreso.');
  if (!received || received !== pdf.paid) issues.push('El ingreso confirmado debe coincidir con el pago neto del PDF.');
  const sum = (field: 'income' | 'vat' | 'ica' | 'retained') => roundCurrency(rows.reduce((n, r) => n + r[field], 0));
  const retained = sum('retained');
  const difference = received === null ? null : roundCurrency(pdf.gross - received - retained);
  const pending = rows.filter(r => r.issues.length || r.projected !== 0);
  if (pending.length) {
    const locationOnly = pending.every(r => r.missingIcaLocation && r.issues.length === 1 && r.projected === 0);
    issues.push(locationOnly
      ? `Los importes por factura cuadran. Falta confirmar la sede y el municipio de ReteICA en ${pending.length} de ${rows.length} facturas.`
      : `Revisa ${pending.length} de ${rows.length} facturas. No se compensan diferencias entre facturas.`);
  }
  const bankRows = rows.filter(r => r.row.line.paid > 0);
  const bankMemo = `PAGO FACT${bankRows.length > 1 ? 'S' : ''} ${bankRows.map(r => numberOf(r.row.line.reference)).join('-')}`;
  const count = rows.reduce((sum, r) => sum + r.receipts.length, 0);
  return {
    rows, issues, count, bankMemo, received, retained, difference, crossings: count + bankRows.length,
    income: sum('income'), vat: sum('vat'), ica: sum('ica'),
    balanced: !issues.length && difference === 0, pending: pending.length, bank: input.bank, date: input.date,
  };
}

export type PaymentPlan = NonNullable<ReturnType<typeof preparePayment>>;

function hasSuggestedIca({ input, row, ica }: PaymentPlan['rows'][number]) {
  const rate = row.reference?.icaRate;
  return !!rate && input.ica && amount(input.icaBase) === row.invoice?.basis?.base && !input.icaAdjustment
    && input.perThousand.replace(',', '.') === String(rate) && ica === row.line.breakdown?.ica;
}

/** No ofrecer la confirmación conjunta si hay tarifas distintas o una ubicación a medio editar. */
export function sharedIcaRows(plan: PaymentPlan) {
  const pending = plan.rows.filter(r => r.missingIcaLocation);
  return pending.length > 1 && pending.every(r => !r.input.site && !r.input.municipality && hasSuggestedIca(r)
    && r.row.reference?.icaRate === pending[0].row.reference?.icaRate) ? pending : [];
}

/** Solo se comparte la ubicación por decisión de la usuaria, nunca la base, la tarifa ni los ajustes. */
export function icaLocationTargets(plan: PaymentPlan, source: PaymentPlan['rows'][number]) {
  if (source.missingIcaLocation || !hasSuggestedIca(source)) return [];
  return plan.rows.filter(r => !r.input.site && !r.input.municipality && hasSuggestedIca(r)
    && r.row.reference?.icaRate === source.row.reference?.icaRate)
    .map(r => r.row.line.reference);
}
