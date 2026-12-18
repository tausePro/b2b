'use client';

import PagosAplicados from '@/components/dashboards/PagosAplicados';
import { useAuth } from '@/contexts/AuthContext';
import { userHasAnyRole } from '@/lib/auth/roles';
import { PAYMENT_LOOKUP_ROLES } from '@/lib/gerencia/pagos';

export default function PagosClientesPage() {
  const { user } = useAuth();
  if (!user || !userHasAnyRole(user, PAYMENT_LOOKUP_ROLES)) return null;
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold text-foreground">Pagos de clientes</h1>
        <p className="mt-1 text-sm text-muted">Contabilidad / Administrativo · Consulta de movimientos registrados en Odoo.</p>
      </header>
      <PagosAplicados key={user.id} expanded />
    </div>
  );
}
