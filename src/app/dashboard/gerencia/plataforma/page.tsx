import AnaliticaPlataforma from '@/components/dashboards/AnaliticaPlataforma';
import GerenciaTabs from '@/components/dashboards/GerenciaTabs';

export default function GerenciaPlataformaPage() {
  return (
    <div className="space-y-6">
      <GerenciaTabs />
      <h1 className="sr-only">Gerencia · Plataforma B2B</h1>
      <AnaliticaPlataforma />
    </div>
  );
}
