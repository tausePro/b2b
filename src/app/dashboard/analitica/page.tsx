'use client';

import { useState } from 'react';
import AnaliticaPlataforma from '@/components/dashboards/AnaliticaPlataforma';
import RendimientoAsesoras from '@/components/dashboards/RendimientoAsesoras';
import { cn } from '@/lib/utils';

type Tab = 'asesoras' | 'plataforma';
const TABS: { value: Tab; label: string }[] = [
  { value: 'asesoras', label: 'Rendimiento de asesoras (Odoo)' },
  { value: 'plataforma', label: 'Plataforma B2B' },
];

/** Analítica de ventas: Odoo (rendimiento de las asesoras) separado de la plataforma (pedidos del portal). */
export default function AnaliticaPage() {
  const [tab, setTab] = useState<Tab>('asesoras');
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Analítica de Ventas</h1>
        <p className="mt-1 text-sm text-muted">Las cifras de Odoo (ventas facturadas) y las de la plataforma (pedidos del portal) se muestran por separado.</p>
      </div>
      <div role="tablist" aria-label="Fuente de la analítica" className="flex flex-wrap gap-2 border-b border-border">
        {TABS.map((option) => (
          <button key={option.value} type="button" role="tab" aria-selected={tab === option.value} onClick={() => setTab(option.value)}
            className={cn('-mb-px min-h-11 border-b-2 px-4 text-sm font-medium', tab === option.value ? 'border-primary text-foreground' : 'border-transparent text-muted hover:text-foreground')}>
            {option.label}
          </button>
        ))}
      </div>
      <div role="tabpanel">{tab === 'asesoras' ? <RendimientoAsesoras /> : <AnaliticaPlataforma />}</div>
    </div>
  );
}
