import React, { useEffect, useMemo, useState } from 'react';
import api from '../api';
import CompanyVehiclesTable, { type CompanyVehicleRow } from './CompanyVehiclesTable';
import LogisticsRouteMap from './LogisticsRouteMap';
import {
  applyRoutePointPatch,
  computeCargoDeltaKg,
  draftPointFromApi,
  emptyDraftRoutePoint,
  formatPointWeightSummary,
  normalizeDraftRoutePoint,
} from '../utils/routePointWeights';
import { formatRoutePreview, type DraftRoutePreview } from '../utils/routePreview';
import type { FuelStopsPlan } from '../utils/fuelStops';
import { DEFAULT_FUEL_BRAND_IDS, FUEL_BRAND_OPTIONS } from '../utils/fuelBrands';
import { countValidDraftPoints } from '../utils/draftRouteGeometry';
import {
  buildPointsJsonForSuggestions,
  formatDriverWorkloadLabel,
  type AssignmentSuggestionsResponse,
  type VehicleSuggestion,
} from '../utils/assignmentSuggestions';
import { decodePolyline } from '../utils/polyline';
import type { MapRoadSegment } from '../utils/routeSegmentColors';
import type { MapFuelStop } from './LogisticsRouteMap';

export type DraftRoutePoint = {
  order_id: number | null;
  address: string;
  lat: string;
  lng: string;
  action_type: 'LOAD' | 'UNLOAD' | 'MIXED' | 'PASS';
  /** Сколько выгрузили на точке, кг (положительное число) */
  unload_kg: string;
  /** Сколько погрузили на точке, кг (положительное число) */
  load_kg: string;
  /** Итог Δ для API: погрузка − разгрузка */
  cargo_delta_kg: string;
  planned_arrival_time: string;
};

type CompanyUser = { id: number; email: string; full_name: string | null };
type Order = { id: number; address: string; lat: number; lng: number; weight?: string | number };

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
  route_segment_paths?: MapRoadSegment[];
  route_path_point_count?: number;
  geometry_ok?: boolean;
  ors_error?: { message?: string; status?: number; code?: string } | null;
  routing_mode?: string;
  google_used?: boolean;
  ors_base_url?: string;
  fuel_liters_estimated?: number | null;
  driver_breaks?: DraftRoutePreview['driver_breaks'];
  driving_regime?: 'UA' | 'EU';
};

export type LogistRouteConstructorProps = {
  routeDraftName: string;
  setRouteDraftName: (v: string) => void;
  routeDraftDescription: string;
  setRouteDraftDescription: (v: string) => void;
  routeMaxCargoKg: string;
  setRouteMaxCargoKg: (v: string) => void;
  companyVehicles: CompanyVehicleRow[];
  renderStatusBadge: (status: string) => React.ReactNode;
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
  draftRoutePoints: DraftRoutePoint[];
  setDraftRoutePoints: React.Dispatch<React.SetStateAction<DraftRoutePoint[]>>;
  logistMapClickAdd: boolean;
  setLogistMapClickAdd: (v: boolean) => void;
  optimizeDraftLoading: boolean;
  setOptimizeDraftLoading: (v: boolean) => void;
  draftRoadPath: Array<{ lat: number; lng: number }>;
  draftRoadSegmentPaths: MapRoadSegment[];
  draftRoadPreviewLoading: boolean;
  draftRoutePreview: DraftRoutePreview | null;
  setDraftRoutePreview: (v: DraftRoutePreview | null) => void;
  fuelStopsPlan: FuelStopsPlan | null;
  fuelStopsLoading: boolean;
  selectedFuelBrandIds: string[];
  setSelectedFuelBrandIds: React.Dispatch<React.SetStateAction<string[]>>;
  setDraftRoadPolyline: (v: string | null) => void;
  setDraftRoadPath: (v: Array<{ lat: number; lng: number }>) => void;
  setDraftRoadSegmentPaths: (v: MapRoadSegment[]) => void;
  directionsDelayMsRef: React.MutableRefObject<number>;
  lastDirectionsSignatureRef: React.MutableRefObject<string>;
  directionsRequestSeqRef: React.MutableRefObject<number>;
  directionsAbortRef: React.MutableRefObject<AbortController | null>;
  onClearRouteGeometry: () => void;
  /** Сразу убрать Google-линию и заблокировать /maps/directions. */
  onPrepareOrsRoute: () => void;
  onOrsRouteApplied: () => void;
  /** При ошибке ORS — снова разрешить Google-превью при смене точек. */
  onOrsRouteFailed: () => void;
  editingRouteId: number | null;
  pushToast: (t: { type: 'success' | 'error' | 'info'; title: string; description?: string }) => void;
  onCreated: () => void;
};

const LogistRouteConstructor: React.FC<LogistRouteConstructorProps> = (props) => {
  const {
    routeDraftName,
    setRouteDraftName,
    routeDraftDescription,
    setRouteDraftDescription,
    routeMaxCargoKg,
    setRouteMaxCargoKg,
    companyVehicles,
    renderStatusBadge,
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
    draftRoutePoints,
    setDraftRoutePoints,
    logistMapClickAdd,
    setLogistMapClickAdd,
    optimizeDraftLoading,
    setOptimizeDraftLoading,
    draftRoadPath,
    draftRoadSegmentPaths,
    draftRoadPreviewLoading,
    draftRoutePreview,
    setDraftRoutePreview,
    fuelStopsPlan,
    fuelStopsLoading,
    selectedFuelBrandIds,
    setSelectedFuelBrandIds,
    setDraftRoadPolyline,
    setDraftRoadPath,
    setDraftRoadSegmentPaths,
    directionsDelayMsRef,
    lastDirectionsSignatureRef,
    directionsRequestSeqRef,
    directionsAbortRef,
    onClearRouteGeometry,
    onPrepareOrsRoute,
    onOrsRouteApplied,
    onOrsRouteFailed,
    editingRouteId,
    pushToast,
    onCreated,
  } = props;

  const [vehiclePickerOpen, setVehiclePickerOpen] = useState(false);
  const [drivingRegime, setDrivingRegime] = useState<'UA' | 'EU'>('UA');
  const [assignmentHints, setAssignmentHints] = useState<AssignmentSuggestionsResponse | null>(
    null
  );
  const autoPickDoneRef = React.useRef(false);

  useEffect(() => {
    autoPickDoneRef.current = false;
  }, [editingRouteId]);

  const clearRoadPreview = () => {
    directionsDelayMsRef.current = 0;
    onClearRouteGeometry();
  };

  useEffect(() => {
    if (countValidDraftPoints(draftRoutePoints) < 2) {
      onClearRouteGeometry();
    }
  }, [draftRoutePoints, onClearRouteGeometry]);

  const applyOptimizePreview = (res: OptimizeRouteResponse) => {
    setDraftRoutePreview({
      distance_m: res.distance_m ?? null,
      duration_s: res.duration_s ?? null,
      fuel_liters_estimated: res.fuel_liters_estimated ?? null,
      driver_breaks: res.driver_breaks ?? null,
      driving_regime: res.driving_regime ?? drivingRegime,
      source: res.source,
    });
  };

  const updateRoutePoint = (idx: number, patch: Partial<DraftRoutePoint>) => {
    setDraftRoutePoints((prev) =>
      prev.map((p, i) => (i === idx ? applyRoutePointPatch(p, patch) : p))
    );
  };

  const selectedVehicle =
    typeof selectedVehicleId === 'number'
      ? companyVehicles.find((v) => v.id === selectedVehicleId) ?? null
      : null;

  const plannedDistanceKm = useMemo(() => {
    const m = draftRoutePreview?.distance_m;
    if (m == null || !Number.isFinite(m)) return null;
    return Math.round((m / 1000) * 10) / 10;
  }, [draftRoutePreview?.distance_m]);

  useEffect(() => {
    if (companyVehicles.length === 0) {
      setAssignmentHints(null);
      return;
    }
    const orderIds = routeOrderIds.join(',');
    const pointsJson = JSON.stringify(buildPointsJsonForSuggestions(draftRoutePoints));
    const maxCargo = routeMaxCargoKg.trim().replace(/\s+/g, '').replace(',', '.');
    const maxCargoNum = maxCargo ? Number(maxCargo) : NaN;
    let cancelled = false;
    const t = window.setTimeout(() => {
      void api
        .get<AssignmentSuggestionsResponse>('/assignment/suggestions', {
          params: {
            order_ids: orderIds || undefined,
            points_json: pointsJson,
            max_cargo_kg: Number.isFinite(maxCargoNum) && maxCargoNum > 0 ? maxCargoNum : undefined,
            planned_distance_km: plannedDistanceKm ?? undefined,
            vehicle_id:
              typeof selectedVehicleId === 'number' ? selectedVehicleId : undefined,
            days: 7,
          },
        })
        .then((res) => {
          if (!cancelled) setAssignmentHints(res.data);
        })
        .catch(() => {
          if (!cancelled) setAssignmentHints(null);
        });
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [routeOrderIds, draftRoutePoints, routeMaxCargoKg, plannedDistanceKm, selectedVehicleId, companyVehicles.length]);

  const canSuggestAssignment = assignmentHints?.can_suggest_assignment === true;

  const vehicleSuggestionMap = useMemo(() => {
    const map: Record<number, VehicleSuggestion> = {};
    for (const s of assignmentHints?.vehicles ?? []) {
      map[s.vehicle_id] = s;
    }
    return map;
  }, [assignmentHints?.vehicles]);

  const driverWorkloadMap = useMemo(() => {
    const map: Record<number, AssignmentSuggestionsResponse['drivers'][0]> = {};
    for (const d of assignmentHints?.drivers ?? []) {
      map[d.user_id] = d;
    }
    return map;
  }, [assignmentHints?.drivers]);

  const sortedVehiclesForPicker = useMemo(() => {
    const list = [...companyVehicles];
    list.sort((a, b) => {
      const ra = vehicleSuggestionMap[a.id]?.rank ?? 9999;
      const rb = vehicleSuggestionMap[b.id]?.rank ?? 9999;
      return ra - rb;
    });
    return list;
  }, [companyVehicles, vehicleSuggestionMap]);

  const sortedDrivers = useMemo(() => {
    const ineligibleIds = new Set((assignmentHints?.drivers_ineligible ?? []).map((d) => d.user_id));
    const list = [...companyDrivers];
    list.sort((a, b) => {
      const wa = driverWorkloadMap[a.id];
      const wb = driverWorkloadMap[b.id];
      if (wa && wb) return (wa.rank ?? 9999) - (wb.rank ?? 9999);
      if (wa && !wb) return -1;
      if (!wa && wb) return 1;
      if (ineligibleIds.has(a.id) && !ineligibleIds.has(b.id)) return 1;
      if (!ineligibleIds.has(a.id) && ineligibleIds.has(b.id)) return -1;
      return 0;
    });
    return list;
  }, [companyDrivers, driverWorkloadMap, assignmentHints?.drivers_ineligible]);

  const topRecommendedVehicleId = canSuggestAssignment
    ? assignmentHints?.vehicles?.find((v) => v.recommended)?.vehicle_id
    : undefined;
  const topRecommendedDriverId = canSuggestAssignment
    ? assignmentHints?.drivers?.find((d) => d.recommended && d.license_ok !== false)?.user_id
    : undefined;

  useEffect(() => {
    if (!assignmentHints || !selectedVehicleId || !selectedDriverUserId) return;
    const ineligible = assignmentHints.drivers_ineligible?.some((d) => d.user_id === selectedDriverUserId);
    if (ineligible) {
      setSelectedDriverUserId('');
    }
  }, [assignmentHints, selectedVehicleId, selectedDriverUserId, setSelectedDriverUserId]);

  useEffect(() => {
    if (editingRouteId != null || autoPickDoneRef.current) return;
    if (!assignmentHints || !canSuggestAssignment) return;
    if (!selectedVehicleId && topRecommendedVehicleId) {
      setSelectedVehicleId(topRecommendedVehicleId);
    }
    if (!selectedDriverUserId && topRecommendedDriverId) {
      setSelectedDriverUserId(topRecommendedDriverId);
    }
    if (topRecommendedVehicleId || topRecommendedDriverId) {
      autoPickDoneRef.current = true;
    }
  }, [
    assignmentHints,
    canSuggestAssignment,
    editingRouteId,
    selectedVehicleId,
    selectedDriverUserId,
    topRecommendedVehicleId,
    topRecommendedDriverId,
    setSelectedVehicleId,
    setSelectedDriverUserId,
  ]);

  const recommendedVehicleLabel = useMemo(() => {
    if (selectedVehicle || !topRecommendedVehicleId) return null;
    const v = companyVehicles.find((x) => x.id === topRecommendedVehicleId);
    if (!v) return null;
    return `${v.plate_number}${v.brand_model ? ` · ${v.brand_model}` : ''}`;
  }, [selectedVehicle, topRecommendedVehicleId, companyVehicles]);

  const hasRoadGeometry =
    draftRoadPath.length >= 2 || draftRoadSegmentPaths.length > 0;

  const mapFuelStops = useMemo((): MapFuelStop[] => {
    if (!fuelStopsPlan?.stops?.length) return [];
    return fuelStopsPlan.stops.map((s) => {
      const lat = Number(s.route_lat ?? s.lat);
      const lng = Number(s.route_lng ?? s.lng);
      const station = s.primary_station;
      const distKm =
        s.distance_to_station_m != null
          ? (s.distance_to_station_m / 1000).toFixed(1)
          : null;
      const stationPart = station?.name
        ? distKm
          ? ` · в Places: ${station.name} (~${distKm} км від точки на трасі)`
          : ` · в Places: ${station.name}`
        : ' · у Google Places поруч немає АЗС — орієнтир: точка на лінії маршруту';
      return {
        lat,
        lng,
        label: `⛽${s.stop_index}`,
        title: `~${s.km_from_start} км · заправка на маршруті${stationPart}`,
        kind: 'route' as const,
      };
    });
  }, [fuelStopsPlan]);

  const mapFuelStationPoi = useMemo((): MapFuelStop[] => {
    if (!fuelStopsPlan?.stops?.length) return [];
    const out: MapFuelStop[] = [];
    for (const s of fuelStopsPlan.stops) {
      const st = s.primary_station;
      if (!st) continue;
      const routeLat = Number(s.route_lat ?? s.lat);
      const routeLng = Number(s.route_lng ?? s.lng);
      const stLat = Number(st.lat);
      const stLng = Number(st.lng);
      if (Number.isNaN(stLat) || Number.isNaN(stLng)) continue;
      const distM = s.distance_to_station_m ?? 0;
      if (distM < 80) continue;
      out.push({
        lat: stLat,
        lng: stLng,
        label: 'АЗС',
        title: `${st.name || 'АЗС'}${st.vicinity ? ` · ${st.vicinity}` : ''} (маркер Google Places, ~${(distM / 1000).toFixed(1)} км від точки на трасі)`,
        kind: 'places_poi',
      });
    }
    return out;
  }, [fuelStopsPlan]);

  const mapFuelMarkers = useMemo((): MapFuelStop[] => {
    // Показываем только фактические найденные АЗС з Places (без оранжевых технических точек на линии).
    return mapFuelStationPoi;
  }, [mapFuelStationPoi]);

  return (
    <div className="logist-route-constructor">
      <form
        className="auth-form"
        onSubmit={(e) => {
          e.preventDefault();
          const pointsPayload =
            draftRoutePoints.length > 0
              ? draftRoutePoints.map((p) => ({
                  order_id: p.order_id,
                  lat: Number(p.lat),
                  lng: Number(p.lng),
                  action_type: p.action_type,
                  cargo_delta_kg: computeCargoDeltaKg(p),
                  planned_arrival_time: p.planned_arrival_time || null,
                }))
              : [];
          if (pointsPayload.length === 0 && routeOrderIds.length === 0) {
            pushToast({
              type: 'error',
              title: 'Додайте точки на карті або оберіть замовлення для маршруту',
            });
            return;
          }
          if (pointsPayload.some((p) => Number.isNaN(p.lat) || Number.isNaN(p.lng))) {
            pushToast({ type: 'error', title: 'У точок маршруту мають бути коректні координати' });
            return;
          }
          if (!selectedVehicleId) {
            pushToast({ type: 'error', title: 'Оберіть транспорт' });
            return;
          }
          if (!selectedDriverUserId) {
            pushToast({ type: 'error', title: 'Оберіть водія' });
            return;
          }
          const payload = {
            vehicle_id: selectedVehicleId,
            driver_user_id: selectedDriverUserId,
            order_ids: routeOrderIds,
            points: pointsPayload,
            planned_start_at: plannedStartAt || null,
            initial_cargo_weight_kg: 0,
            name: routeDraftName.trim() || null,
            description: routeDraftDescription.trim() || null,
            fuel_stops_plan: fuelStopsPlan
              ? { ...fuelStopsPlan, allowed_fuel_brands: selectedFuelBrandIds }
              : null,
          };
          const saveReq = editingRouteId
            ? api.put(`/routes/company/mine/${editingRouteId}`, payload)
            : api.post('/routes/company/mine', payload);
          saveReq
            .then(() => {
              onCreated();
              pushToast({
                type: 'success',
                title: editingRouteId ? 'Маршрут оновлено' : 'Маршрут створено',
              });
            })
            .catch((err: { response?: { data?: { message?: string } } }) => {
              pushToast({
                type: 'error',
                title:
                  err.response?.data?.message ||
                  (editingRouteId ? 'Не вдалося оновити маршрут' : 'Не вдалося створити маршрут'),
              });
            });
        }}
      >
        <label>
          Назва замовлення
          <input
            type="text"
            value={routeDraftName}
            onChange={(e) => setRouteDraftName(e.target.value)}
            placeholder="Наприклад: Доставка на склад №3"
            maxLength={255}
          />
        </label>
        <label>
          Опис
          <textarea
            value={routeDraftDescription}
            onChange={(e) => setRouteDraftDescription(e.target.value)}
            placeholder="Коментар для водія (необов'язково)"
            rows={3}
          />
        </label>
        <label>
          Максимальна вага на маршруті, кг
          <input
            type="text"
            inputMode="decimal"
            value={routeMaxCargoKg}
            onChange={(e) => setRouteMaxCargoKg(e.target.value)}
            placeholder="Напр. 12000 — для підбору транспорту та водія"
          />
        </label>
        {!canSuggestAssignment ? (
          <p className="subtitle" style={{ marginTop: 4, color: '#ca8a04' }}>
            Вкажіть макс. вагу, оберіть замовлення або точки з вантажем — тоді з’являться рекомендації.
          </p>
        ) : null}

        <h3 className="logist-route-section-title">Призначити маршрут</h3>
        <label>
          Транспорт
          <button
            type="button"
            className={`vehicle-picker-trigger${selectedVehicle ? '' : ' vehicle-picker-trigger--empty'}`}
            onClick={() => setVehiclePickerOpen(true)}
          >
            {selectedVehicle
              ? `${selectedVehicle.plate_number} · ${selectedVehicle.brand_model || selectedVehicle.type}`
              : recommendedVehicleLabel
                ? `Рекомендовано: ${recommendedVehicleLabel}`
                : 'Натисніть, щоб обрати транспорт'}
          </button>
          {canSuggestAssignment && assignmentHints ? (
            <span className="subtitle" style={{ display: 'block', marginTop: 4 }}>
              Урахований вантаж: {Math.round(assignmentHints.required_cargo_kg).toLocaleString('uk-UA')} кг
              (макс. з поля, замовлень і точок) — зверху підходящий транспорт
            </span>
          ) : null}
        </label>

        {vehiclePickerOpen && (
          <div
            className="modal-overlay modal-overlay-nested"
            role="presentation"
            onClick={(e) => {
              if (e.target === e.currentTarget) setVehiclePickerOpen(false);
            }}
          >
            <div className="modal-panel modal-panel-wide" role="dialog" aria-modal="true" aria-labelledby="vehicle-picker-title">
              <div className="modal-panel-header">
                <h2 id="vehicle-picker-title">Вибір транспорту</h2>
                <button
                  type="button"
                  className="modal-close-btn"
                  aria-label="Закрити"
                  onClick={() => setVehiclePickerOpen(false)}
                >
                  ×
                </button>
              </div>
              <div className="modal-panel-body">
                <p className="subtitle" style={{ marginTop: 0, marginBottom: 12 }}>
                  Зверху — рекомендований транспорт (вантажопідйомність, ТО, останній рейс). Натисніть
                  на рядок, щоб призначити.
                </p>
                {companyVehicles.length === 0 ? (
                  <p className="empty-state">Транспорт поки не додано.</p>
                ) : (
                  <CompanyVehiclesTable
                    vehicles={sortedVehiclesForPicker}
                    renderStatus={renderStatusBadge}
                    selectable
                    selectedId={selectedVehicleId}
                    suggestionByVehicleId={vehicleSuggestionMap}
                    onSelect={(v) => {
                      setSelectedVehicleId(v.id);
                      setVehiclePickerOpen(false);
                    }}
                  />
                )}
              </div>
            </div>
          </div>
        )}

        <div style={{ marginTop: 12, marginBottom: 8 }}>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 8,
              marginBottom: 8,
            }}
          >
            <strong style={{ fontSize: '0.95rem' }}>Мережі АЗС для заправки</strong>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => setSelectedFuelBrandIds([...DEFAULT_FUEL_BRAND_IDS])}
            >
              Усі
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => setSelectedFuelBrandIds([])}
            >
              Зняти всі
            </button>
            <span className="subtitle">Обрано: {selectedFuelBrandIds.length}</span>
          </div>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '6px 14px',
              maxHeight: 120,
              overflowY: 'auto',
              padding: '8px 10px',
              borderRadius: 8,
              border: '1px solid rgba(148, 163, 184, 0.35)',
            }}
          >
            {FUEL_BRAND_OPTIONS.map((brand) => {
              const checked = selectedFuelBrandIds.includes(brand.id);
              return (
                <label
                  key={brand.id}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: '0.88rem',
                    cursor: 'pointer',
                    userSelect: 'none',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => {
                      setSelectedFuelBrandIds((prev) =>
                        checked ? prev.filter((id) => id !== brand.id) : [...prev, brand.id]
                      );
                    }}
                  />
                  {brand.label}
                </label>
              );
            })}
          </div>
          {selectedFuelBrandIds.length === 0 ? (
            <p className="subtitle" style={{ color: '#ca8a04', marginTop: 6 }}>
              Оберіть хоча б одну мережу — інакше заправки на маршруті не розраховуються.
            </p>
          ) : (
            <p className="subtitle" style={{ marginTop: 6 }}>
              Пошук лише біля траси (Google Places, type=gas_station) за назвою обраних мереж.
            </p>
          )}
        </div>

  <label>
    Водій
    <select value={selectedDriverUserId} onChange={(e) => setSelectedDriverUserId(e.target.value ? Number(e.target.value) : '')} required>
      <option value="">Оберіть</option>
      {sortedDrivers.map((d) => {
        const w = driverWorkloadMap[d.id];
        const ineligible = assignmentHints?.drivers_ineligible?.some((x) => x.user_id === d.id);
        const suffix = w ? ` · ${formatDriverWorkloadLabel(w)}` : '';
        const exp = w?.experience_years != null ? ` · стаж ${w.experience_years} років` : '';
        const lic = w?.license_categories?.length ? ` · ${w.license_categories.join('+')}` : '';
        const rec = w?.recommended ? ' ★ рекомендовано' : '';
        const noLic = ineligible ? ' ⚠ немає потрібних прав' : '';
        const overload = w?.overloaded_week ? ' ⚠ перевантаження за тиждень' : '';
        return (
          <option
            key={d.id}
            value={d.id}
            disabled={Boolean(
              (ineligible && selectedVehicleId) || (w?.overloaded_week && canSuggestAssignment)
            )}
          >
            {d.full_name || d.email}
            {lic}
            {exp}
            {suffix}
            {rec}
            {noLic}
            {overload}
          </option>
        );
      })}
    </select>
    {assignmentHints?.required_license_label && selectedVehicleId ? (
      <span className="subtitle" style={{ display: 'block', marginTop: 4 }}>
        Для обраного транспорту потрібна категорія: {assignmentHints.required_license_label}
      </span>
    ) : null}
  </label>
  <label>
    Замовлення для маршруту
    <select
      multiple
      value={routeOrderIds.map(String)}
      onChange={(e) => {
        const values = Array.from(e.target.selectedOptions).map((x) => Number(x.value));
        setRouteOrderIds(values);
      }}
    >
      {companyOrders.map((o) => (
        <option key={o.id} value={o.id}>#{o.id} {o.address}</option>
      ))}
    </select>
  </label>
  <label>
    Дата/час старту
    <input
      type="datetime-local"
      value={plannedStartAt}
      onChange={(e) => setPlannedStartAt(e.target.value)}
    />
  </label>
        <button type="submit">{editingRouteId ? 'Зберегти маршрут' : 'Створити маршрут'}</button>
      </form>

      <h3 className="logist-route-section-title" style={{ marginTop: 20 }}>
        Карта маршруту
      </h3>
<p className="subtitle" style={{ marginBottom: 8 }}>
  Сірі мітки — замовлення компанії, нумеровані — точки маршруту. Синя лінія — попередній перегляд дорогами
  (оновлюється при зміні точок). Для HGV з урахуванням маси на ділянках оберіть транспорт і натисніть
  «Побудувати маршрут (ORS)» — потрібен <code>OPENROUTESERVICE_API_KEY</code> на backend. Кнопка «Створити маршрут»
  зберігає замовлення в систему й перераховує сегменти ORS на сервері.
</p>
{draftRoutePoints.length >= 2 && (
  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12, alignItems: 'center' }}>
    <label className="subtitle" style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0 }}>
      Правила відпочинку:
      <select
        value={drivingRegime}
        onChange={(e) => setDrivingRegime(e.target.value as 'UA' | 'EU')}
      >
        <option value="UA">Україна (до 10 год)</option>
        <option value="EU">ЄС (4,5 год + 45 хв)</option>
      </select>
    </label>
    <button
      type="button"
      className="btn-secondary"
      disabled={optimizeDraftLoading}
      onClick={() => {
        const pts = draftRoutePoints.filter(
          (p) =>
            p.lat &&
            p.lng &&
            !Number.isNaN(Number(p.lat)) &&
            !Number.isNaN(Number(p.lng))
        );
        if (pts.length < 2) {
          pushToast({ type: 'error', title: 'Потрібні щонайменше 2 точки з координатами' });
          return;
        }
        if (typeof selectedVehicleId !== 'number' || !selectedVehicleId) {
          pushToast({
            type: 'error',
            title: 'Оберіть транспорт',
            description: 'ORS будує маршрут HGV лише для обраного ТЗ у формі.',
          });
          return;
        }
        onPrepareOrsRoute();
        setOptimizeDraftLoading(true);
        const orsPayload =
          typeof selectedVehicleId === 'number' && selectedVehicleId
            ? {
                vehicle_id: selectedVehicleId,
                initial_cargo_weight_kg: 0,
                use_ors: true,
                use_google: false,
                use_traffic: false,
              }
            : { use_ors: false, use_google: true, use_traffic: false };
        api
          .post<OptimizeRouteResponse>('/routes/company/mine/optimize', {
            points: pts.map((p) => ({
              order_id: p.order_id,
              address: p.address,
              lat: Number(p.lat),
              lng: Number(p.lng),
              action_type: p.action_type,
              cargo_delta_kg: computeCargoDeltaKg(p),
              planned_arrival_time: p.planned_arrival_time || null,
            })),
            start_index: 0,
            reorder: false,
            driving_regime: drivingRegime,
            ...orsPayload,
          })
          .then((res) => {
            applyOptimizePreview(res.data);
            const segments = (res.data.route_segment_paths || []).filter(
              (s) => Array.isArray(s.path) && s.path.length >= 2
            );
            const pathFromPolyline = res.data.overview_polyline
              ? decodePolyline(res.data.overview_polyline)
              : [];
            const geometryOk =
              segments.length > 0 ||
              res.data.geometry_ok === true ||
              pathFromPolyline.length >= 2;
            const pointCount =
              segments.length > 0
                ? segments.reduce((n, s) => n + s.path.length, 0)
                : res.data.route_path_point_count ?? pathFromPolyline.length;
            if (pts.length >= 2 && geometryOk) {
              const src = res.data.source ?? res.data.routing_mode ?? '—';
              const isOrs =
                String(src).includes('ors') || res.data.routing_mode === 'ors';
              if (segments.length > 0) {
                setDraftRoadSegmentPaths(segments);
                setDraftRoadPath([]);
                setDraftRoadPolyline(null);
              } else {
                setDraftRoadSegmentPaths([]);
                setDraftRoadPath(pathFromPolyline.length >= 2 ? pathFromPolyline : res.data.route_path || []);
                setDraftRoadPolyline(res.data.overview_polyline || null);
              }
              if (isOrs) {
                onOrsRouteApplied();
              }
              pushToast({
                type: 'success',
                title: isOrs ? `Маршрут ORS (${src})` : `Маршрут: ${src} (не ORS)`,
                description:
                  (formatRoutePreview({
                    distance_m: res.data.distance_m,
                    duration_s: res.data.duration_s,
                    fuel_liters_estimated: res.data.fuel_liters_estimated,
                    source: src,
                  }) ?? '') + ` · точок: ${pointCount}`,
              });
            } else {
              onOrsRouteFailed();
              onClearRouteGeometry();
              const orsErr = res.data.ors_error;
              const orsHint = orsErr?.message
                ? `ORS: ${orsErr.message}${orsErr.status ? ` (${orsErr.status})` : ''}`
                : res.data.routing_mode === 'haversine'
                  ? 'ORS не спрацював, Google не дав polyline. Перевірте ключ ORS на openrouteservice.org (Tokens → Directions).'
                  : `geometry_ok=${String(res.data.geometry_ok)} · точок: ${pointCount}`;
              pushToast({
                type: 'error',
                title: 'Немає геометрії дороги',
                description: orsHint,
              });
            }
          })
          .catch((err: {
            response?: {
              status?: number;
              data?: {
                message?: string;
                ors_error?: { message?: string; status?: number };
                ors_base_url?: string;
              };
            };
          }) => {
            onOrsRouteFailed();
            setDraftRoadPolyline(null);
            setDraftRoadPath([]);
            setDraftRoadSegmentPaths([]);
            const d = err.response?.data;
            const orsPart = d?.ors_error?.message
              ? ` ${d.ors_error.message}${d.ors_error.status ? ` (${d.ors_error.status})` : ''}`
              : '';
            const isNoRoute = d?.code === 'ORS_NO_ROUTE';
            pushToast({
              type: 'error',
              title: d?.message || 'Оптимізація не вдалася',
              description: isNoRoute
                ? 'Між точками немає допустимого шляху для HGV із заданою вагою. Перевірте габарити ТЗ або порядок точок.' + orsPart
                : orsPart || d?.ors_base_url || '',
            });
          })
          .finally(() => setOptimizeDraftLoading(false));
      }}
    >
      {optimizeDraftLoading ? 'Рахуємо…' : 'Побудувати маршрут (ORS)'}
    </button>
    <p className="subtitle" style={{ margin: '6px 0 0', fontSize: '0.85rem' }}>
      ORS будує шлях дорогами для обраного ТЗ (маса, габарити). Порядок точок не змінюється.
    </p>
  </div>
)}
<label style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8, cursor: 'pointer' }}>
  <input
    type="checkbox"
    checked={logistMapClickAdd}
    onChange={(e) => setLogistMapClickAdd(e.target.checked)}
  />
  <span>Додавати точки кліком по карті</span>
</label>
<LogisticsRouteMap
  roadPath={draftRoadSegmentPaths.length > 0 ? [] : draftRoadPath}
  roadSegments={draftRoadSegmentPaths}
  roadPathLoading={draftRoadPreviewLoading || optimizeDraftLoading}
          fuelStops={mapFuelMarkers}
  routePoints={draftRoutePoints
    .map((p, i) => ({
      lat: Number(p.lat),
      lng: Number(p.lng),
      order: i + 1,
    }))
    .filter((p) => !Number.isNaN(p.lat) && !Number.isNaN(p.lng))}
  referenceOrders={companyOrders.map((o) => ({
    id: o.id,
    lat: Number(o.lat),
    lng: Number(o.lng),
    address: o.address,
  }))}
  clickToAdd={logistMapClickAdd}
  onMapClick={(lat, lng) => {
    clearRoadPreview();
    setDraftRoutePoints((prev) => [
      ...prev,
      normalizeDraftRoutePoint({
        ...emptyDraftRoutePoint(),
        lat: lat.toFixed(5),
        lng: lng.toFixed(5),
      }),
    ]);
    pushToast({ type: 'success', title: 'Точку додано з карти' });
  }}
/>

      {(draftRoutePreview && formatRoutePreview(draftRoutePreview)) ||
      fuelStopsLoading ||
      (fuelStopsPlan?.stops?.length ?? 0) > 0 ||
      (selectedVehicle && !selectedVehicle.avg_consumption_l_100km && hasRoadGeometry) ? (
        <div className="route-preview-summary" style={{ marginTop: 12 }}>
          <strong>Попередній перегляд маршруту</strong>
          {draftRoutePreview && formatRoutePreview(draftRoutePreview) ? (
            <p className="subtitle" style={{ margin: '6px 0 0' }}>
              {formatRoutePreview(draftRoutePreview)}
            </p>
          ) : null}
          {draftRoutePreview?.driver_breaks?.breaks?.length ? (
            <ul className="route-preview-breaks">
              {draftRoutePreview.driver_breaks.breaks.map((b, i) => (
                <li key={`${b.type}-${i}`}>
                  {b.type === 'mandatory_break'
                    ? `Перерва ${b.duration_minutes} хв після ~${b.after_drive_minutes} хв керування`
                    : b.message || 'Рекомендовано добовий відпочинок'}
                </li>
              ))}
            </ul>
          ) : null}
          {fuelStopsLoading ? (
            <p className="subtitle" style={{ margin: '8px 0 0' }}>
              Шукаємо заправки вздовж маршруту…
            </p>
          ) : null}
          {fuelStopsPlan?.stops?.length ? (
            <div style={{ marginTop: 10 }}>
              <strong style={{ fontSize: '0.9rem' }}>Заправки (Google Places)</strong>
              {fuelStopsPlan.range_km != null ? (
                <span className="subtitle" style={{ marginLeft: 8 }}>
                  запас ходу ~{fuelStopsPlan.range_km} км
                  {fuelStopsPlan.tank_liters != null ? ` (бак ${fuelStopsPlan.tank_liters} л` : ''}
                  {fuelStopsPlan.tank_source === 'estimated' ? ', оцінка — вкажіть бак у ТЗ' : ''}
                  {fuelStopsPlan.tank_liters != null ? ')' : ''}
                </span>
              ) : null}
              {fuelStopsPlan.usable_liters != null && fuelStopsPlan.reserve_liters != null ? (
                <span className="subtitle" style={{ display: 'block', marginTop: 6, maxWidth: 640 }}>
                  Критерій заправки: з повного бака витрачено ~{fuelStopsPlan.usable_liters} л (у баку
                  залишається орієнтир не нижче ~{fuelStopsPlan.reserve_liters} л). Точку зсувають по маршруту,
                  доки не знайдеться АЗС обраних мереж біля траси.
                </span>
              ) : null}
              {fuelStopsPlan.plan_warnings?.length ? (
                <ul className="route-preview-breaks" style={{ marginTop: 8 }}>
                  {fuelStopsPlan.plan_warnings.map((w, i) => (
                    <li key={`fuel-warn-${i}`} style={{ color: '#ca8a04' }}>
                      {w.message}
                    </li>
                  ))}
                </ul>
              ) : null}
              <ul className="route-preview-breaks">
                {fuelStopsPlan.stops.map((s) => (
                  <li key={s.stop_index}>
                    ~{s.km_from_start} км —
                    {s.primary_station?.name ? (
                      <>
                        {' '}
                        <strong>{s.primary_station.name}</strong>
                        {s.distance_to_station_m != null
                          ? ` (~${(s.distance_to_station_m / 1000).toFixed(1)} км від траси)`
                          : ''}
                      </>
                    ) : (
                      ' АЗС не знайдено'
                    )}
                    {s.primary_station?.vicinity ? ` (${s.primary_station.vicinity})` : ''}
                    {s.retreated_m != null && s.retreated_m > 0 ? (
                      <> · зсув ~{(s.retreated_m / 1000).toFixed(0)} км раніше по маршруту</>
                    ) : null}
                    {s.reason ? ` — ${s.reason}` : ''}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {!fuelStopsLoading &&
          selectedVehicle &&
          !selectedVehicle.avg_consumption_l_100km &&
          hasRoadGeometry ? (
            <p className="subtitle" style={{ margin: '8px 0 0' }}>
              Вкажіть середню витрату (л/100 км) у транспорту — тоді з’являться рекомендовані заправки.
            </p>
          ) : null}
          {!fuelStopsLoading &&
          selectedVehicle &&
          selectedVehicle.avg_consumption_l_100km &&
          !selectedVehicle.fuel_tank_liters &&
          hasRoadGeometry ? (
            <p className="subtitle" style={{ margin: '8px 0 0' }}>
              Вкажіть об'єм паливного бака (л) у транспорту — зараз для заправок використовується оцінка за типом ТЗ.
            </p>
          ) : null}
        </div>
      ) : null}

      <h3 className="logist-route-section-title" style={{ marginTop: 16 }}>
        Точки маршруту
      </h3>
      <p className="subtitle" style={{ marginTop: 0, marginBottom: 12 }}>
        Точки ставляться кліком по карті. Для кожної вкажіть, що робить машина: транзит, завантаження (+кг) або
        розвантаження (−кг).
      </p>
      {draftRoutePoints.length === 0 ? (
        <p className="empty-state" style={{ marginBottom: 0 }}>
          Увімкніть «Додавати точки кліком по карті» й позначте точки на карті.
        </p>
      ) : (
        <div className="route-points-editor">
          {draftRoutePoints.map((p, idx) => (
            <article key={`${idx}-${p.lat}-${p.lng}`} className="route-point-card">
              <div className="route-point-card-head">
                <div>
                  <strong>Точка {idx + 1}</strong>
                  <div className="subtitle" style={{ marginTop: 4 }}>
                    {p.address?.trim() || `${p.lat}, ${p.lng}`}
                  </div>
                </div>
                <div className="route-point-card-tools">
                  <button
                    className="btn-ghost"
                    type="button"
                    disabled={idx === 0}
                    title="Вище"
                    onClick={() => {
                      clearRoadPreview();
                      setDraftRoutePoints((prev) => {
                        if (idx === 0) return prev;
                        const next = [...prev];
                        [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                        return next;
                      });
                    }}
                  >
                    ↑
                  </button>
                  <button
                    className="btn-ghost"
                    type="button"
                    disabled={idx === draftRoutePoints.length - 1}
                    title="Нище"
                    onClick={() => {
                      clearRoadPreview();
                      setDraftRoutePoints((prev) => {
                        if (idx >= prev.length - 1) return prev;
                        const next = [...prev];
                        [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
                        return next;
                      });
                    }}
                  >
                    ↓
                  </button>
                  <button
                    className="btn-ghost"
                    type="button"
                    title="Видалити точку"
                    onClick={() => {
                      clearRoadPreview();
                      setDraftRoutePoints((prev) => prev.filter((_, i) => i !== idx));
                    }}
                  >
                    Видалити
                  </button>
                </div>
              </div>
              <div className="route-point-card-fields auth-form" style={{ marginTop: 0, gap: 12 }}>
                <label>
                  Дія на точці
                  <select
                    value={p.action_type}
                    onChange={(e) =>
                      updateRoutePoint(idx, {
                        action_type: e.target.value as DraftRoutePoint['action_type'],
                      })
                    }
                  >
                    <option value="PASS">Транзит (без зміни ваги)</option>
                    <option value="LOAD">Лише завантаження</option>
                    <option value="UNLOAD">Лише розвантаження</option>
                    <option value="MIXED">Завантаження й розвантаження</option>
                  </select>
                </label>
                {p.action_type === 'MIXED' ? (
                  <div className="route-point-weight-pair">
                    <label>
                      Вивантажено, кг
                      <input
                        type="number"
                        min={0}
                        value={p.unload_kg ?? ''}
                        placeholder="1000"
                        onChange={(e) => updateRoutePoint(idx, { unload_kg: e.target.value })}
                      />
                    </label>
                    <label>
                      Завантажено, кг
                      <input
                        type="number"
                        min={0}
                        value={p.load_kg ?? ''}
                        placeholder="1500"
                        onChange={(e) => updateRoutePoint(idx, { load_kg: e.target.value })}
                      />
                    </label>
                  </div>
                ) : null}
                {p.action_type === 'LOAD' ? (
                  <label>
                    Завантажено, кг
                    <input
                      type="number"
                      min={0}
                      value={p.load_kg ?? ''}
                      placeholder="1500"
                      onChange={(e) => updateRoutePoint(idx, { load_kg: e.target.value })}
                    />
                  </label>
                ) : null}
                {p.action_type === 'UNLOAD' ? (
                  <label>
                    Вивантажено, кг
                    <input
                      type="number"
                      min={0}
                      value={p.unload_kg ?? ''}
                      placeholder="1000"
                      onChange={(e) => updateRoutePoint(idx, { unload_kg: e.target.value })}
                    />
                  </label>
                ) : null}
                {companyOrders.length > 0 ? (
                  <label>
                    Замовлення на точці (необов'язково)
                    <select
                      value={p.order_id ?? ''}
                      onChange={(e) =>
                        updateRoutePoint(idx, {
                          order_id: e.target.value ? Number(e.target.value) : null,
                        })
                      }
                    >
                      <option value="">Без замовлення</option>
                      {companyOrders.map((o) => (
                        <option key={o.id} value={o.id}>
                          #{o.id} {o.address}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </div>
              {formatPointWeightSummary(p) ? (
                <p className="subtitle" style={{ margin: '8px 0 0' }}>
                  {formatPointWeightSummary(p)}
                </p>
              ) : null}
            </article>
          ))}
        </div>
      )}
    </div>
  );
};

export default LogistRouteConstructor;
