-- Migración 060: mes desde el que rige el 0,1 % de la comisión de Compras (Andrés Muñoz).
-- Ejecutar manualmente en Supabase. Solo crea una tabla; no modifica filas ni liquidaciones existentes.
-- Cada elección agrega una fila y vale la más reciente, para conservar quién la hizo y cuándo.
-- Sin filas, el 0,1 % aplica a todos los meses. Solo el service role (API) lee y escribe.

BEGIN;

CREATE TABLE IF NOT EXISTS public.comision_compras_vigencias (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  desde DATE NOT NULL CHECK (EXTRACT(DAY FROM desde) = 1),
  registrado_por UUID REFERENCES public.usuarios(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.comision_compras_vigencias ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.comision_compras_vigencias FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.comision_compras_vigencias TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
