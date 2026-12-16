export const PAYMENT_LOOKUP_LIMIT = 100;
export const PAYMENT_LOOKUP_ROLES = ['cartera_pagos', 'direccion', 'super_admin'] as const;

/** Extraer en el navegador: datos bancarios y contactos del comprobante no viajan al API. */
export function invoiceReferences(text: string): string[] {
  return [...new Set(text.toUpperCase().match(/\bINIM\d{1,12}\b/g) ?? [])];
}

export interface InvoiceSettlement {
  reference: string;
  client: string;
  total: number;
  residual: number;
  applications: { journal: string; date: string; amount: number }[];
}

export interface SettlementReport {
  invoices: InvoiceSettlement[];
  unmatched: string[];
  journals: { name: string; amount: number; count: number }[];
}
