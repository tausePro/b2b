-- Migración 058: citas realizadas, cliente nuevo (primera factura en Odoo) y metas mensuales de leads.
-- Ejecutar manualmente en Supabase. Solo agrega columnas, una tabla y un trigger; no modifica filas existentes.
-- cita_at: fecha de la cita realizada con el prospecto (la marca la asesora).
-- odoo_partner_id / odoo_partner_nombre: cliente de Odoo vinculado al lead.
-- primera_factura / primera_factura_at: primera factura publicada del cliente en Odoo.
-- cliente_existente: esa primera factura es anterior a la llegada del lead (ya era cliente; no cuenta como cliente nuevo).
-- Cliente nuevo = primera_factura_at con cliente_existente en false; cuenta en el mes de esa factura.
-- metas_leads: meta mensual de citas y clientes nuevos por asesora; la carga Dirección. Solo el service role (API) lee y escribe.

BEGIN;

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS cita_at DATE,
  ADD COLUMN IF NOT EXISTS odoo_partner_id BIGINT CHECK (odoo_partner_id IS NULL OR odoo_partner_id > 0),
  ADD COLUMN IF NOT EXISTS odoo_partner_nombre TEXT CHECK (odoo_partner_nombre IS NULL OR char_length(odoo_partner_nombre) <= 300),
  ADD COLUMN IF NOT EXISTS primera_factura TEXT CHECK (primera_factura IS NULL OR char_length(primera_factura) <= 100),
  ADD COLUMN IF NOT EXISTS primera_factura_at DATE,
  ADD COLUMN IF NOT EXISTS cliente_existente BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS odoo_revisado_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_leads_cita_at ON public.leads(cita_at) WHERE cita_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_leads_primera_factura_at ON public.leads(primera_factura_at) WHERE primera_factura_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_leads_odoo_partner ON public.leads(odoo_partner_id) WHERE odoo_partner_id IS NOT NULL;

-- El formulario público inserta leads; estos campos solo los escribe el portal (service role).
CREATE OR REPLACE FUNCTION public.leads_campos_internos_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    NEW.cita_at := NULL;
    NEW.odoo_partner_id := NULL;
    NEW.odoo_partner_nombre := NULL;
    NEW.primera_factura := NULL;
    NEW.primera_factura_at := NULL;
    NEW.cliente_existente := false;
    NEW.odoo_revisado_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_leads_campos_internos_insert ON public.leads;
CREATE TRIGGER trigger_leads_campos_internos_insert
  BEFORE INSERT ON public.leads
  FOR EACH ROW
  EXECUTE FUNCTION public.leads_campos_internos_insert();

CREATE TABLE IF NOT EXISTS public.metas_leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  asesor_id UUID NOT NULL REFERENCES public.usuarios(id) ON DELETE CASCADE,
  mes DATE NOT NULL CHECK (EXTRACT(DAY FROM mes) = 1),
  citas SMALLINT CHECK (citas IS NULL OR citas BETWEEN 1 AND 999),
  clientes_nuevos SMALLINT CHECK (clientes_nuevos IS NULL OR clientes_nuevos BETWEEN 1 AND 999),
  actualizado_por UUID REFERENCES public.usuarios(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (asesor_id, mes),
  CHECK (citas IS NOT NULL OR clientes_nuevos IS NOT NULL)
);

ALTER TABLE public.metas_leads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.metas_leads FROM anon, authenticated;

COMMIT;
