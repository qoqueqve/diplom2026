import pathlib

p = pathlib.Path(__file__).resolve().parents[1] / "src/pages/DashboardPage.tsx"
lines = p.read_text(encoding="utf-8").splitlines()
chunk = "\n".join(lines[963:1441])
fixed = [line[12:] if line.startswith("            ") else line for line in chunk.splitlines()]
body = "\n".join(fixed)
body = body.replace(
    "initial_cargo_weight_kg: Number(initialCargoWeightKg || 0),",
    "initial_cargo_weight_kg: Number(initialCargoWeightKg || 0),\n"
    "                    name: routeDraftName.trim() || null,\n"
    "                    description: routeDraftDescription.trim() || null,",
)
body = body.replace(
    ".then((res) => {\n"
    "                    setCompanyRoutes((prev) => [res.data, ...prev]);\n"
    "                    setRouteOrderIds([]);\n"
    "                    setDraftRoutePoints([]);\n"
    "                    pushToast({ type: 'success', title: 'Маршрут создан' });",
    ".then(() => {\n"
    "                    onCreated();\n"
    "                    pushToast({ type: 'success', title: 'Заказ / маршрут создан' });",
)
name_fields = """      <label>
        Название заказа / маршрута
        <input
          type="text"
          value={routeDraftName}
          onChange={(e) => setRouteDraftName(e.target.value)}
          placeholder="Например: Доставка на склад №3"
        />
      </label>
      <label>
        Описание
        <textarea
          value={routeDraftDescription}
          onChange={(e) => setRouteDraftDescription(e.target.value)}
          placeholder="Комментарий для водителя и логиста"
          rows={3}
          style={{
            borderRadius: 12,
            border: '1px solid #4b5563',
            padding: '11px 14px',
            background: '#020617',
            color: '#e5e7eb',
            fontFamily: 'inherit',
            resize: 'vertical',
          }}
        />
      </label>
"""
body = name_fields + "\n" + body

header = pathlib.Path(__file__).resolve().parents[1] / "src/components/LogistRouteConstructor.tsx"
header.write_text(
    """import React from 'react';
import api from '../api';
import LogisticsRouteMap from './LogisticsRouteMap';

export type DraftRoutePoint = {
  order_id: number | null;
  address: string;
  lat: string;
  lng: string;
  action_type: 'LOAD' | 'UNLOAD' | 'MIXED' | 'PASS';
  cargo_delta_kg: string;
  planned_arrival_time: string;
};

type Vehicle = { id: number; plate_number: string };
type CompanyUser = { id: number; email: string; full_name: string | null };
type Order = { id: number; address: string; lat: number; lng: number };

type OptimizeRouteResponse = {
  optimized_points?: Array<{
    order_id?: number | null;
    address?: string;
    lat: number | string;
    lng: number | string;
    action_type?: string;
    cargo_delta_kg?: number | string;
    planned_arrival_time?: string | null;
  }>;
  source?: string;
  distance_m?: number | null;
  duration_s?: number | null;
  overview_polyline?: string | null;
  route_path?: Array<{ lat: number; lng: number }>;
};

export type LogistRouteConstructorProps = {
  routeDraftName: string;
  setRouteDraftName: (v: string) => void;
  routeDraftDescription: string;
  setRouteDraftDescription: (v: string) => void;
  companyVehicles: Vehicle[];
  companyDrivers: CompanyUser[];
  companyOrders: Order[];
  selectedVehicleId: number | '';
  setSelectedVehicleId: (v: number | '') => void;
  selectedDriverUserId: number | '';
  setSelectedDriverUserId: (v: number | '') => void;
  routeOrderIds: number[];
  setRouteOrderIds: (v: number[]) => void;
  plannedStartAt: string;
  setPlannedStartAt: (v: string) => void;
  initialCargoWeightKg: string;
  setInitialCargoWeightKg: (v: string) => void;
  draftRoutePoints: DraftRoutePoint[];
  setDraftRoutePoints: React.Dispatch<React.SetStateAction<DraftRoutePoint[]>>;
  logistMapClickAdd: boolean;
  setLogistMapClickAdd: (v: boolean) => void;
  newRoutePoint: DraftRoutePoint;
  setNewRoutePoint: React.Dispatch<React.SetStateAction<DraftRoutePoint>>;
  optimizeDraftLoading: boolean;
  setOptimizeDraftLoading: (v: boolean) => void;
  geocodeNewPointLoading: boolean;
  setGeocodeNewPointLoading: (v: boolean) => void;
  setDraftRoadPolyline: (v: string | null) => void;
  setDraftRoadPath: (v: Array<{ lat: number; lng: number }>) => void;
  directionsDelayMsRef: React.MutableRefObject<number>;
  lastDirectionsSignatureRef: React.MutableRefObject<string>;
  directionsRequestSeqRef: React.MutableRefObject<number>;
  directionsAbortRef: React.MutableRefObject<AbortController | null>;
  pushToast: (t: { type: 'success' | 'error' | 'info'; title: string; description?: string }) => void;
  onCreated: () => void;
};

const LogistRouteConstructor: React.FC<LogistRouteConstructorProps> = (props) => {
  const {
    routeDraftName,
    setRouteDraftName,
    routeDraftDescription,
    setRouteDraftDescription,
    companyVehicles,
    companyDrivers,
    companyOrders,
    selectedVehicleId,
    setSelectedVehicleId,
    selectedDriverUserId,
    setSelectedDriverUserId,
    routeOrderIds,
    setRouteOrderIds,
    plannedStartAt,
    setPlannedStartAt,
    initialCargoWeightKg,
    setInitialCargoWeightKg,
    draftRoutePoints,
    setDraftRoutePoints,
    logistMapClickAdd,
    setLogistMapClickAdd,
    newRoutePoint,
    setNewRoutePoint,
    optimizeDraftLoading,
    setOptimizeDraftLoading,
    geocodeNewPointLoading,
    setGeocodeNewPointLoading,
    setDraftRoadPolyline,
    setDraftRoadPath,
    directionsDelayMsRef,
    lastDirectionsSignatureRef,
    directionsRequestSeqRef,
    directionsAbortRef,
    pushToast,
    onCreated,
  } = props;

  return (
    <>
"""
    + body
    + """
    </>
  );
};

export default LogistRouteConstructor;
""",
    encoding="utf-8",
)
print("ok")
