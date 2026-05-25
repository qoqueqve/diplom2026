import type { DraftRoutePoint } from '../components/LogistRouteConstructor';

export type StoredRouteOrderDraft = {
  version: 1;
  updatedAt: string;
  routeDraftName: string;
  routeDraftDescription: string;
  routeMaxCargoKg?: string;
  selectedVehicleId: number | '';
  selectedDriverUserId: number | '';
  routeOrderIds: number[];
  plannedStartAt: string;
  draftRoutePoints: DraftRoutePoint[];
  logistMapClickAdd: boolean;
  /** Устарело: вес задаётся на точках маршрута */
  initialCargoWeightKg?: string;
};

const storageKey = (companyId: number) => `logist_route_order_draft_v1_${companyId}`;

export function loadRouteOrderDraft(companyId: number): StoredRouteOrderDraft | null {
  try {
    const raw = localStorage.getItem(storageKey(companyId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredRouteOrderDraft;
    if (parsed?.version !== 1) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveRouteOrderDraft(companyId: number, draft: StoredRouteOrderDraft): void {
  localStorage.setItem(storageKey(companyId), JSON.stringify(draft));
}

export function clearRouteOrderDraft(companyId: number): void {
  localStorage.removeItem(storageKey(companyId));
}

export function buildRouteOrderDraftSnapshot(state: {
  routeDraftName: string;
  routeDraftDescription: string;
  routeMaxCargoKg: string;
  selectedVehicleId: number | '';
  selectedDriverUserId: number | '';
  routeOrderIds: number[];
  plannedStartAt: string;
  draftRoutePoints: DraftRoutePoint[];
  logistMapClickAdd: boolean;
}): StoredRouteOrderDraft {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    routeDraftName: state.routeDraftName,
    routeDraftDescription: state.routeDraftDescription,
    routeMaxCargoKg: state.routeMaxCargoKg,
    selectedVehicleId: state.selectedVehicleId,
    selectedDriverUserId: state.selectedDriverUserId,
    routeOrderIds: state.routeOrderIds,
    plannedStartAt: state.plannedStartAt,
    draftRoutePoints: state.draftRoutePoints,
    logistMapClickAdd: state.logistMapClickAdd,
  };
}

export function isRouteOrderDraftDirty(state: {
  routeDraftName: string;
  routeDraftDescription: string;
  routeMaxCargoKg: string;
  selectedVehicleId: number | '';
  selectedDriverUserId: number | '';
  routeOrderIds: number[];
  plannedStartAt: string;
  draftRoutePoints: DraftRoutePoint[];
}): boolean {
  return !!(
    state.routeDraftName.trim() ||
    state.routeDraftDescription.trim() ||
    state.routeMaxCargoKg.trim() ||
    state.selectedVehicleId ||
    state.selectedDriverUserId ||
    state.routeOrderIds.length > 0 ||
    state.plannedStartAt ||
    state.draftRoutePoints.length > 0
  );
}
