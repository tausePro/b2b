'use client';

import { useState } from 'react';
import { PERIOD_PRESETS, presetOf, presetRange, type PeriodPreset } from '@/lib/gerencia/periodos';
import { cn } from '@/lib/utils';

type Range = { from: string; to: string };
const input = 'mt-1 block min-h-11 rounded-xl border border-border bg-white px-3 text-sm';

/** Mes en curso, mes anterior, año a la fecha o fechas propias. Solo avisa al aplicar un rango válido. */
export default function SelectorPeriodo({ range, today, onChange }: { range: Range; today: string; onChange: (range: Range) => void }) {
  const [preset, setPreset] = useState<PeriodPreset>(() => presetOf(range, today));
  const [draft, setDraft] = useState(range);
  return (
    <div className="space-y-3">
      <div role="group" aria-label="Período" className="flex w-fit flex-wrap rounded-xl border border-border bg-white p-1">
        {PERIOD_PRESETS.map(option => (
          <button key={option.value} type="button" aria-pressed={preset === option.value}
            onClick={() => { setPreset(option.value); if (option.value === 'personalizado') setDraft(range); else onChange(presetRange(option.value, today)); }}
            className={cn('min-h-9 rounded-lg px-3 text-sm font-medium', preset === option.value ? 'bg-foreground text-white' : 'text-muted hover:text-foreground')}>
            {option.label}
          </button>
        ))}
      </div>
      {preset === 'personalizado' && (
        <form className="flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); if (draft.from && draft.to && draft.from <= draft.to) onChange(draft); }}>
          <label className="text-sm font-medium">Desde<input type="date" required value={draft.from} max={draft.to || today} onChange={event => setDraft({ ...draft, from: event.target.value })} className={input} /></label>
          <label className="text-sm font-medium">Hasta<input type="date" required value={draft.to} min={draft.from || undefined} max={today} onChange={event => setDraft({ ...draft, to: event.target.value })} className={input} /></label>
          <button type="submit" className="inline-flex min-h-11 items-center rounded-xl bg-foreground px-4 text-sm font-semibold text-white">Ver período</button>
          <span className="py-3 text-xs text-muted">Hasta 366 días.</span>
        </form>
      )}
    </div>
  );
}
