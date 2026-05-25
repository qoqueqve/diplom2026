export type VehicleSystemStats = {
  completed_routes: number;
  distance_km: number;
  fuel_liters: number;
  last_route: {
    id: number;
    finished_at: string;
    distance_km: number | null;
    name: string | null;
  } | null;
};

export function formatSystemStatsBlock(stats: VehicleSystemStats): { label: string; value: string }[] {
  return [
    {
      label: 'Завершених маршрутів',
      value: String(stats.completed_routes),
    },
    {
      label: 'Пройдено за маршрутами (ORS), км',
      value: Math.round(stats.distance_km).toLocaleString('uk-UA'),
    },
    {
      label: 'Паливо (розрахунок), л',
      value: Math.round(stats.fuel_liters).toLocaleString('uk-UA'),
    },
  ];
}

export function formatServiceDateForInput(isoOrDate: unknown): string {
  if (!isoOrDate) return '';
  const s = String(isoOrDate);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}
