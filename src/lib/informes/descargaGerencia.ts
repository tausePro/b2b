import type { OpenBalanceReport } from '@/lib/gerencia/cartera';
import type { FinancialReport } from '@/lib/gerencia/finanzas';

export const EXCEL_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// Un nuevo corte puede tener la misma cantidad de filas y otros importes.
export function exportControl(report: FinancialReport | OpenBalanceReport) {
  return JSON.stringify('filteredBalance' in report
    ? [report.asOfDate, report.pagination.total, report.filteredBalance, report[report.filters.side].balance]
    : [report.pagination.total, report.totals.lineCount, report.totals.netSales, report.totals.cost, report.totals.profit, report.totals.commission]);
}

export function excelResponse(file: Blob, name: string, report: FinancialReport | OpenBalanceReport) {
  return new Response(file.stream(), {
    headers: {
      'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
      'Content-Type': EXCEL_TYPE, 'Content-Disposition': `attachment; filename="${name}.xlsx"`,
      'X-Imprima-Control': exportControl(report),
    },
  });
}
