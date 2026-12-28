import CuadroEmpaques from '@/components/dashboards/CuadroEmpaques';
import GerenciaTabs from '@/components/dashboards/GerenciaTabs';

export default function GerenciaEmpaquesPage() {
  return (
    <div className="space-y-6">
      <GerenciaTabs />
      <CuadroEmpaques />
    </div>
  );
}
