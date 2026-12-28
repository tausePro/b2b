'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import CuadroEmpaques from '@/components/dashboards/CuadroEmpaques';
import { getBogotaCalendarDate } from '@/lib/comisiones/bonoPlataforma';
import { rangeFromQuery } from '@/lib/gerencia/periodos';

// Abre con el período que se estaba viendo en el resumen ejecutivo.
function ConPeriodo() {
  const params = useSearchParams();
  return <CuadroEmpaques key={params.toString()} initialRange={rangeFromQuery(params, getBogotaCalendarDate())} />;
}

export default function GerenciaEmpaquesPage() {
  return <Suspense fallback={null}><ConPeriodo /></Suspense>;
}
