import { lastDayOfMonth, shiftMonth } from './resumen';

/** Atajos de período de Analítica (Odoo y plataforma): mes en curso, mes anterior, año a la fecha o fechas personalizadas. */
export type PeriodPreset = 'mes' | 'mes_anterior' | 'anio' | 'personalizado';

export const PERIOD_PRESETS: { value: PeriodPreset; label: string }[] = [
  { value: 'mes', label: 'Mes en curso' }, { value: 'mes_anterior', label: 'Mes anterior' }, { value: 'anio', label: 'Año a la fecha' }, { value: 'personalizado', label: 'Personalizado' },
];

export function presetRange(preset: Exclude<PeriodPreset, 'personalizado'>, today: string): { from: string; to: string } {
  const month = today.slice(0, 7);
  if (preset === 'mes') return { from: `${month}-01`, to: today };
  if (preset === 'anio') return { from: `${today.slice(0, 4)}-01-01`, to: today };
  const previous = shiftMonth(month, -1);
  return { from: `${previous}-01`, to: lastDayOfMonth(previous) };
}

/** Atajo que corresponde al rango, para abrir una línea de negocio con el período que se estaba viendo. */
export function presetOf(range: { from: string; to: string }, today: string): PeriodPreset {
  const match = PERIOD_PRESETS.find(({ value }) => {
    if (value === 'personalizado') return false;
    const preset = presetRange(value, today);
    return preset.from === range.from && preset.to === range.to;
  });
  return match?.value ?? 'personalizado';
}

/** Período `desde`/`hasta` de la dirección, si es válido. */
export function rangeFromQuery(params: { get(name: string): string | null }, today: string): { from: string; to: string } | undefined {
  const [from, to] = [params.get('desde') ?? '', params.get('hasta') ?? ''];
  return [from, to].every(date => /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date))) && from <= to && to <= today ? { from, to } : undefined;
}
