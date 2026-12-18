-- Ejecutar manualmente en Supabase antes de asignar el rol.
-- Contabilidad / Administrativo: solo pagos de clientes, no Cartera.
-- Sustituye la propuesta inicial de 059. Si alguien ya uso el rol anterior,
-- el CHECK aborta la transaccion sin reasignar ni eliminar perfiles.
BEGIN;

ALTER TABLE public.usuarios DROP CONSTRAINT usuarios_rol_check;
ALTER TABLE public.usuarios ADD CONSTRAINT usuarios_rol_check
  CHECK (rol IN ('super_admin', 'comprador', 'aprobador', 'asesor', 'direccion', 'editor_contenido', 'compras', 'cartera', 'contabilidad'));

ALTER TABLE public.usuario_roles_extra DROP CONSTRAINT usuario_roles_extra_rol_valido;
ALTER TABLE public.usuario_roles_extra ADD CONSTRAINT usuario_roles_extra_rol_valido
  CHECK (rol IN ('super_admin', 'comprador', 'aprobador', 'asesor', 'direccion', 'editor_contenido', 'compras', 'cartera', 'contabilidad'));

COMMIT;
