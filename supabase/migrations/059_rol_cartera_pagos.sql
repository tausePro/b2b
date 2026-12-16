-- Ejecutar manualmente en Supabase antes de asignar el rol.
-- Solo habilita el nuevo valor. No cambia usuarios, permisos de Cartera ni
-- politicas de pedidos: la consulta de cobros se autoriza en la API de Odoo.
BEGIN;

ALTER TABLE public.usuarios DROP CONSTRAINT usuarios_rol_check;
ALTER TABLE public.usuarios ADD CONSTRAINT usuarios_rol_check
  CHECK (rol IN ('super_admin', 'comprador', 'aprobador', 'asesor', 'direccion', 'editor_contenido', 'compras', 'cartera', 'cartera_pagos'));

ALTER TABLE public.usuario_roles_extra DROP CONSTRAINT usuario_roles_extra_rol_valido;
ALTER TABLE public.usuario_roles_extra ADD CONSTRAINT usuario_roles_extra_rol_valido
  CHECK (rol IN ('super_admin', 'comprador', 'aprobador', 'asesor', 'direccion', 'editor_contenido', 'compras', 'cartera', 'cartera_pagos'));

COMMIT;
