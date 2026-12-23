import { roundCurrency } from '@/lib/comisiones/bonoPlataforma';
import { PAYMENT_LOOKUP_LIMIT } from './pagos';

export interface RemittanceLine {
  reference: string;
  date: string;
  gross: number;
  discount: number;
  retained: number;
  breakdown: { income: number; vat: number; ica: number; cree: number } | null;
  paid: number;
}

export interface Remittance {
  payer: string;
  nit: string | null;
  voucher: string;
  date: string;
  lines: RemittanceLine[];
  breakdown: RemittanceLine['breakdown'];
  gross: number;
  discount: number;
  retained: number;
  paid: number;
}

export class RemittanceError extends Error {}

function required(value: string | undefined, label: string) {
  if (!value) throw new RemittanceError(`No se pudo identificar ${label} en el comprobante.`);
  return value;
}

function parseDate(value: string) {
  const parts = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(value);
  if (parts) {
    const iso = `${parts[3]}-${parts[2].padStart(2, '0')}-${parts[1].padStart(2, '0')}`;
    if (Number.isFinite(Date.parse(iso)) && new Date(iso).toISOString().slice(0, 10) === iso) return iso;
  }
  throw new RemittanceError('Hay una fecha que no se pudo validar en el PDF.');
}

function pesos(value: string) {
  if (!/^(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{2})?$/.test(value)) throw new RemittanceError('Importe no reconocido. Verifica los separadores y la moneda del comprobante.');
  const [whole, decimals = '00'] = value.replaceAll('.', '').split(',');
  const cents = Number(whole + decimals);
  if (!Number.isSafeInteger(cents)) throw new RemittanceError('Importe fuera del rango admitido.');
  return cents / 100;
}

function parseRow(text: string, ces: boolean): RemittanceLine {
  const parts = text.replace(/^Factura\s+\d+\s+/i, '').split(' ');
  const reference = parts[0].replace(/\.$/, '').toUpperCase();
  if (!/^INIM\d{1,12}$/.test(reference) || parts.length !== (ces ? 9 : 7) || (!ces && parts[2] !== 'COP')) {
    throw new RemittanceError('Hay una fila que no se pudo leer completa como factura INIM en pesos. No se consultarán datos parciales.');
  }
  const date = parseDate(parts[1]);
  if (ces) {
    const [gross, discount, income, vat, ica, cree, paid] = parts.slice(2).map(pesos);
    return { reference, date, gross, discount, paid, retained: roundCurrency(income + vat + ica + cree), breakdown: { income, vat, ica, cree } };
  }
  const [gross, retained, discount, paid] = parts.slice(3).map(pesos);
  return { reference, date, gross, discount, paid, retained, breakdown: null };
}

/** Solo acepta tablas completas y con las columnas conocidas. No rescata filas sueltas de un formato distinto. */
export function parseRemittance(pages: readonly string[][]): Remittance {
  const tables = pages.map(page => page.map(row => row.replace(/\s+/g, ' ').trim()).filter(Boolean));
  const text = tables.flat().join('\n');
  const ces = /^Comprobante de Pago$/im.test(text) && /^UNIVERSIDAD CES$/im.test(text);
  const aris = /^Aviso de remesa de pago$/im.test(text) && /^De pagador ARIS MINING SEGOVIA\b/im.test(text);
  if (ces === aris || !/INVERSIONES IMPRIMA\b/i.test(text)) {
    throw new RemittanceError('No se reconoce el comprobante. Usa un PDF con texto del CES o ARIS Mining Segovia dirigido a Imprima. Para otros formatos usa la consulta manual.');
  }
  const payer = ces ? 'UNIVERSIDAD CES' : 'ARIS MINING SEGOVIA';
  const nit = ces ? required(text.match(/^NIT ([\d.]+)\s*-\s*\d$/im)?.[1], 'el NIT del CES').replaceAll('.', '') : null;
  const voucher = required((ces ? /^No\. de Comprobante\n(\d+)$/im : /^Número de referencia de (\d+)$/im).exec(text)?.[1], 'el número de comprobante');
  const date = parseDate(required((ces ? /Fecha de Pago\n[^\n]+ (\d{2}\.\d{2}\.\d{4})$/im : /^Fecha de pago (\d{1,2}\/\d{1,2}\/\d{4})$/im).exec(text)?.[1], 'la fecha de pago'));
  const lines: RemittanceLine[] = [];
  const seen = new Set<string>();
  let totals: number[] | undefined;
  for (const normalized of tables) {
    const start = normalized.findIndex(row => ces ? /Descuento Renta IVA ICA CREE$/i.test(row) : /documento documento documento documento aplicado pagado$/i.test(row));
    if (start < 1 || totals || !(ces ? /Valor Rete .*Valor a Pagar$/i : /Importe retenido Descuento Importe$/i).test(normalized[start - 1])
      || normalized.slice(0, start).some(row => /\bINIM\d/i.test(row))) {
      throw new RemittanceError('Se encontró una página sin la tabla esperada. Revisa el formato y carga un solo comprobante.');
    }
    for (const row of normalized.slice(start + 1)) {
      if (totals) throw new RemittanceError('El PDF contiene información adicional después del total. Revisa el documento completo.');
      const totalLabel = ces ? /^Valor Total /i : /^Total /i;
      if (totalLabel.test(row)) {
        totals = row.replace(totalLabel, '').split(' ').map(pesos);
        continue;
      }
      const line = parseRow(row, ces);
      if (seen.has(line.reference)) throw new RemittanceError(`La factura ${line.reference} está repetida. Revisa el comprobante antes de continuar.`);
      seen.add(line.reference);
      lines.push(line);
    }
  }
  if (!lines.length || lines.length > PAYMENT_LOOKUP_LIMIT) throw new RemittanceError(`El comprobante debe tener entre 1 y ${PAYMENT_LOOKUP_LIMIT} facturas.`);
  const sum = (getValue: (line: RemittanceLine) => number) => roundCurrency(lines.reduce((n, line) => n + getValue(line), 0));
  const gross = sum(line => line.gross);
  const paid = sum(line => line.paid);
  const retained = sum(line => line.retained);
  const discount = sum(line => line.discount);
  const breakdown = ces ? {
    income: sum(line => line.breakdown!.income), vat: sum(line => line.breakdown!.vat),
    ica: sum(line => line.breakdown!.ica), cree: sum(line => line.breakdown!.cree),
  } : null;
  const expected = breakdown
    ? [gross, discount, breakdown.income, breakdown.vat, breakdown.ica, breakdown.cree, paid]
    : [retained, discount, paid];
  if (!totals || totals.length !== expected.length || totals.some((n, i) => n !== expected[i])
    || (!ces && (!/^Moneda de pago COP$/im.test(text) || pesos(required(text.match(/^Importe de pago ([\d.,]+)$/im)?.[1], 'el importe de pago')) !== paid))) {
    throw new RemittanceError('Los totales impresos no coinciden con las filas leídas o falta una página. No se consultarán importes parciales.');
  }
  return { payer, nit, voucher, date, lines, gross, discount, retained, paid, breakdown };
}
