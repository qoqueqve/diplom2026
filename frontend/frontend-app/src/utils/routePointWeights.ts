import type { DraftRoutePoint } from '../components/LogistRouteConstructor';

export const emptyDraftRoutePoint = (): DraftRoutePoint => ({
  order_id: null,
  address: '',
  lat: '',
  lng: '',
  action_type: 'PASS',
  cargo_delta_kg: '0',
  unload_kg: '',
  load_kg: '',
  planned_arrival_time: '',
});

function parseKg(value: string | undefined): number {
  if (value == null || value === '') return 0;
  const n = Number(String(value).trim().replace(/\s+/g, '').replace(',', '.'));
  return Number.isFinite(n) ? Math.abs(n) : 0;
}

/** Итоговое изменение веса на точке для API (погрузка − разгрузка). */
export function computeCargoDeltaKg(
  p: Pick<DraftRoutePoint, 'action_type' | 'unload_kg' | 'load_kg' | 'cargo_delta_kg'>
): number {
  const unload = parseKg(p.unload_kg);
  const load = parseKg(p.load_kg);
  switch (p.action_type) {
    case 'LOAD':
      return load > 0 ? load : Math.max(0, Number(p.cargo_delta_kg) || 0);
    case 'UNLOAD':
      return unload > 0 ? -unload : -Math.abs(Number(p.cargo_delta_kg) || 0);
    case 'MIXED':
      return load - unload;
    default:
      return 0;
  }
}

export function normalizeDraftRoutePoint(p: DraftRoutePoint): DraftRoutePoint {
  const unload_kg = p.unload_kg ?? '';
  const load_kg = p.load_kg ?? '';
  const withFields = { ...p, unload_kg, load_kg };
  const delta = computeCargoDeltaKg(withFields);

  let nextUnload = unload_kg;
  let nextLoad = load_kg;
  if (p.action_type === 'LOAD' && !nextLoad && delta > 0) nextLoad = String(delta);
  if (p.action_type === 'UNLOAD' && !nextUnload && delta < 0) nextUnload = String(-delta);
  if (p.action_type === 'PASS') {
    nextUnload = '';
    nextLoad = '';
  }

  return {
    ...withFields,
    unload_kg: nextUnload,
    load_kg: nextLoad,
    cargo_delta_kg: String(delta),
  };
}

export function applyRoutePointPatch(
  p: DraftRoutePoint,
  patch: Partial<DraftRoutePoint>
): DraftRoutePoint {
  let next: DraftRoutePoint = { ...p, ...patch };
  if (patch.action_type === 'PASS') {
    next.unload_kg = '';
    next.load_kg = '';
  } else if (patch.action_type === 'LOAD') {
    next.unload_kg = '';
  } else if (patch.action_type === 'UNLOAD') {
    next.load_kg = '';
  }
  return normalizeDraftRoutePoint(next);
}

export function formatPointWeightSummary(p: DraftRoutePoint): string | null {
  if (p.action_type === 'PASS') return null;
  const delta = computeCargoDeltaKg(p);
  const unload = parseKg(p.unload_kg);
  const load = parseKg(p.load_kg);

  if (p.action_type === 'MIXED') {
    return `Вивантажено ${unload} кг · Завантажено ${load} кг · на авто ${delta >= 0 ? '+' : ''}${delta} кг`;
  }
  if (p.action_type === 'LOAD') {
    return `Завантажено ${load || Math.abs(delta)} кг`;
  }
  return `Вивантажено ${unload || Math.abs(delta)} кг`;
}

export function draftPointFromApi(p: {
  order_id?: number | null;
  address?: string;
  lat: number | string;
  lng: number | string;
  action_type?: string;
  cargo_delta_kg?: number | string;
  planned_arrival_time?: string | null;
}): DraftRoutePoint {
  const action_type = (p.action_type as DraftRoutePoint['action_type']) || 'PASS';
  const delta = Number(p.cargo_delta_kg ?? 0);
  const base: DraftRoutePoint = {
    order_id: p.order_id ?? null,
    address: String(p.address ?? ''),
    lat: String(p.lat),
    lng: String(p.lng),
    action_type,
    cargo_delta_kg: String(delta),
    unload_kg: '',
    load_kg: '',
    planned_arrival_time: String(p.planned_arrival_time ?? ''),
  };
  if (action_type === 'LOAD' && delta > 0) base.load_kg = String(delta);
  if (action_type === 'UNLOAD' && delta < 0) base.unload_kg = String(-delta);
  return normalizeDraftRoutePoint(base);
}
