import { parseRemittance, RemittanceError } from './comprobante';

export const MAX_PDF_BYTES = 10 * 1024 * 1024;

export async function readRemittancePdf(file: Blob) {
  if (!file.size || file.size > MAX_PDF_BYTES) throw new RemittanceError('Selecciona un PDF de hasta 10 MB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!new TextDecoder().decode(bytes.subarray(0, 5)).startsWith('%PDF-')) throw new RemittanceError('El archivo no es un PDF válido.');
  const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs');
  if (typeof window !== 'undefined') {
    pdf.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString();
  }
  const task = pdf.getDocument({ data: bytes, isEvalSupported: false, disableFontFace: true, useSystemFonts: true, verbosity: 0 });
  try {
    const document = await task.promise;
    if (document.numPages > 20) throw new RemittanceError('El PDF excede el límite de 20 páginas.');
    const pages: string[][] = [];
    for (let i = 1; i <= document.numPages; i++) {
      const page = await document.getPage(i);
      const content = await page.getTextContent();
      const items = content.items.flatMap(item => 'str' in item && item.str.trim()
        ? [{ x: item.transform[4], y: item.transform[5], text: item.str.trim() }] : []);
      if (!items.length) throw new RemittanceError(`La página ${i} no tiene texto legible. Usa el PDF original, no una foto o escaneo.`);
      // En estos dos formatos el orden interno del PDF no siempre coincide con el de las columnas.
      const rows: (typeof items)[] = [];
      for (const item of items.sort((a, b) => b.y - a.y)) {
        const row = rows.at(-1);
        if (row && row[0].y - item.y <= 2.5) row.push(item);
        else rows.push([item]);
      }
      pages.push(rows.map(row => row.sort((a, b) => a.x - b.x).map(item => item.text).join(' ')));
      page.cleanup();
    }
    return parseRemittance(pages);
  } catch (error) {
    if (error instanceof RemittanceError) throw error;
    throw new RemittanceError('No se pudo leer el PDF. Comprueba que no esté dañado ni protegido por contraseña.');
  } finally {
    await task.destroy();
  }
}
