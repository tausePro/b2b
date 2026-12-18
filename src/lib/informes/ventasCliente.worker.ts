import type { CustomerProductsReport } from '@/lib/gerencia/productosCliente';
import { buildSalesExcel } from './ventasClienteExcel';
import { buildSalesPdf } from './ventasClientePdf';

export type SalesExport = { report: CustomerProductsReport; format: 'pdf' | 'xlsx'; includeHistory: boolean };

// Los informes grandes se preparan fuera del hilo de la interfaz, sin reenviar datos del cliente.
self.onmessage = async ({ data }: MessageEvent<SalesExport>) => {
  try {
    // Turbopack inicia el worker desde una URL blob:, sin base para rutas relativas.
    const response = await fetch(new URL('/logo-imprima-horizontal.png', self.location.origin));
    if (!response.ok) throw new Error('No se pudo leer el logo.');
    const logo = await response.arrayBuffer();
    const file = data.format === 'xlsx'
      ? await buildSalesExcel(data.report, logo)
      : buildSalesPdf(data.report, logo, data.includeHistory);
    self.postMessage(file);
  } catch {
    self.postMessage(null);
  }
};
