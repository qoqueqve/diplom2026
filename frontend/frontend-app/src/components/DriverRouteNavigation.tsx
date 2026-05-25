import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GoogleMap, Marker, Polyline, useJsApiLoader } from '@react-google-maps/api';
import type { MapRoadSegment } from '../utils/routeSegmentColors';
import { mergeSegmentPaths, ROUTE_SEGMENT_COLORS } from '../utils/routeSegmentColors';
import type { FuelStopsPlan } from '../utils/fuelStops';
import { fuelPlanPoiMarkers } from '../utils/fuelMapMarkers';
import {
  completedSegmentCountFromPoints,
  haversineM,
  snapToPolyline,
  trimPathFromPosition,
  type LatLng,
} from '../utils/geo';
import {
  checkGeolocationAvailability,
  geolocationErrorMessage,
} from '../utils/geolocation';

export type DriverNavPoint = {
  id: number;
  sequence_index: number;
  lat: number;
  lng: number;
  address?: string | null;
  status?: string;
};

type DriverRouteNavigationProps = {
  routeId: number;
  routeStatus: string;
  points: DriverNavPoint[];
  segments: MapRoadSegment[];
  geometryLoading?: boolean;
  geometryError?: string | null;
  fuelStopsPlan?: FuelStopsPlan | null;
  onStartRoute: () => Promise<void>;
  onCompleteRoute: () => Promise<void>;
};

const mapStyle: React.CSSProperties = {
  width: '100%',
  height: 480,
  borderRadius: 12,
  overflow: 'hidden',
  border: '1px solid rgba(148, 163, 184, 0.35)',
};

const ARRIVAL_RADIUS_BASE_M = 55;
const GPS_MAX_ACCURACY_WARN_M = 120;
const GPS_LOW_ACCURACY_M = 250;
const GPS_MAX_PAN_DISTANCE_M = 8000;
const GPS_INACCURATE_MSG =
  'Геолокація неточна — орієнтуйтесь за лінією маршруту та точками на карті.';
const PAN_MIN_INTERVAL_MS = 2500;
const PAN_MIN_MOVE_M = 15;

function distanceToRouteM(path: LatLng[], pos: LatLng): number {
  if (path.length < 2) return Infinity;
  const snap = snapToPolyline(path, pos, 500_000);
  return snap.distanceToRouteM;
}

const DriverRouteNavigation: React.FC<DriverRouteNavigationProps> = ({
  routeId,
  routeStatus,
  points,
  segments,
  geometryLoading = false,
  geometryError = null,
  fuelStopsPlan = null,
  onStartRoute,
  onCompleteRoute,
}) => {
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;
  const { isLoaded } = useJsApiLoader({
    id: 'google-map-script',
    googleMapsApiKey: apiKey || '',
  });

  const [navigating, setNavigating] = useState(false);
  const [driverPos, setDriverPos] = useState<LatLng | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [gpsAccuracyM, setGpsAccuracyM] = useState<number | null>(null);
  const routePathRef = useRef<LatLng[]>([]);
  const [startLoading, setStartLoading] = useState(false);
  const [completeLoading, setCompleteLoading] = useState(false);
  const watchIdRef = useRef<number | null>(null);
  const mapRef = useRef<google.maps.Map | null>(null);
  const userPannedRef = useRef(false);
  const lastPanAtRef = useRef(0);
  const lastPanPosRef = useRef<LatLng | null>(null);
  const lastGpsFixRef = useRef<LatLng | null>(null);

  const sortedPoints = useMemo(
    () =>
      [...points]
        .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
        .sort((a, b) => a.sequence_index - b.sequence_index),
    [points]
  );

  const fuelMarkers = useMemo(() => fuelPlanPoiMarkers(fuelStopsPlan), [fuelStopsPlan]);

  const statusCompleted = useMemo(
    () => completedSegmentCountFromPoints(sortedPoints),
    [sortedPoints]
  );

  const [gpsCompleted, setGpsCompleted] = useState(0);

  const mapSegments = useMemo(() => {
    const fromOrs = segments
      .map((s, i) => {
        const path = (s.path || [])
          .map((p) => ({ lat: Number(p.lat), lng: Number(p.lng) }))
          .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
        if (path.length < 2) return null;
        return {
          ...s,
          segment_index: s.segment_index ?? i + 1,
          color: s.color || ROUTE_SEGMENT_COLORS[i % ROUTE_SEGMENT_COLORS.length],
          path,
        };
      })
      .filter(Boolean) as MapRoadSegment[];
    if (fromOrs.length > 0) return fromOrs;
    if (sortedPoints.length >= 2) {
      return [
        {
          segment_index: 1,
          color: ROUTE_SEGMENT_COLORS[0],
          path: sortedPoints.map((p) => ({ lat: p.lat, lng: p.lng })),
        },
      ];
    }
    return [];
  }, [segments, sortedPoints]);

  const fullRoutePath = useMemo(() => mergeSegmentPaths(mapSegments), [mapSegments]);
  routePathRef.current = fullRoutePath;

  const previewCenter = useMemo(() => {
    if (sortedPoints.length > 0) {
      return { lat: sortedPoints[0].lat, lng: sortedPoints[0].lng };
    }
    if (fullRoutePath.length > 0) {
      return { lat: fullRoutePath[0].lat, lng: fullRoutePath[0].lng };
    }
    return { lat: 50.4501, lng: 30.5234 };
  }, [sortedPoints, fullRoutePath]);

  useEffect(() => {
    setGpsCompleted(0);
    setNavigating(false);
    setDriverPos(null);
    setGpsAccuracyM(null);
    setGpsError(null);
    userPannedRef.current = false;
    lastPanAtRef.current = 0;
    lastPanPosRef.current = null;
    lastGpsFixRef.current = null;
    if (watchIdRef.current != null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  }, [routeId]);

  const gpsReliable = gpsAccuracyM == null || gpsAccuracyM <= GPS_LOW_ACCURACY_M;

  const hiddenLineSegments = useMemo(() => {
    if (!navigating || !driverPos || !gpsReliable) return 0;
    return gpsCompleted;
  }, [navigating, driverPos, gpsReliable, gpsCompleted]);

  const markerDoneThrough = useMemo(
    () => Math.max(statusCompleted, navigating && gpsReliable ? gpsCompleted : 0),
    [statusCompleted, gpsCompleted, navigating, gpsReliable]
  );

  const fitRouteInView = useCallback(() => {
    const map = mapRef.current;
    if (!map || typeof google === 'undefined') return;
    const bounds = new google.maps.LatLngBounds();
    let has = false;
    for (const p of sortedPoints) {
      bounds.extend({ lat: p.lat, lng: p.lng });
      has = true;
    }
    for (const seg of mapSegments) {
      for (const pt of seg.path || []) {
        if (Number.isFinite(pt.lat) && Number.isFinite(pt.lng)) {
          bounds.extend(pt);
          has = true;
        }
      }
    }
    for (const f of fuelMarkers) {
      if (Number.isFinite(f.lat) && Number.isFinite(f.lng)) {
        bounds.extend({ lat: f.lat, lng: f.lng });
        has = true;
      }
    }
    if (has) {
      map.fitBounds(bounds, { top: 48, right: 48, bottom: 48, left: 48 });
    }
  }, [sortedPoints, mapSegments, fuelMarkers]);

  const applyGpsPosition = useCallback((lat: number, lng: number, accuracyM: number | null) => {
    setGpsAccuracyM(accuracyM);
    let next: LatLng = { lat, lng };
    const path = routePathRef.current;
    const lowAccuracy = accuracyM != null && accuracyM > GPS_LOW_ACCURACY_M;
    if (path.length >= 2 && !lowAccuracy) {
      const snapMax = Math.max(35, Math.min(110, (accuracyM ?? 45) * 1.25));
      const snap = snapToPolyline(path, next, snapMax);
      next = snap.position;
    }
    const prev = lastGpsFixRef.current;
    if (prev && haversineM(prev, next) < 3) return;
    lastGpsFixRef.current = next;
    setDriverPos(next);
  }, []);

  useEffect(() => {
    if (!navigating || !driverPos || sortedPoints.length < 2) return;
    if (!gpsReliable) return;
    let maxReached = statusCompleted;
    const arrivalRadius = ARRIVAL_RADIUS_BASE_M;
    for (let i = 1; i < sortedPoints.length; i += 1) {
      const p = sortedPoints[i];
      if (haversineM(driverPos, { lat: p.lat, lng: p.lng }) <= arrivalRadius) {
        maxReached = Math.max(maxReached, i);
      }
    }
    setGpsCompleted((prev) => (maxReached > prev ? maxReached : prev));
  }, [navigating, driverPos, sortedPoints, statusCompleted, gpsReliable]);

  const visibleSegments = useMemo(() => {
    if (!mapSegments.length) return [];
    const remaining = mapSegments.slice(hiddenLineSegments);
    const toDraw = remaining.length > 0 ? remaining : mapSegments;
    const mayTrim =
      navigating &&
      driverPos &&
      gpsReliable &&
      fullRoutePath.length >= 2 &&
      distanceToRouteM(fullRoutePath, driverPos) <= GPS_MAX_PAN_DISTANCE_M;
    if (!mayTrim) return toDraw;
    return toDraw.map((seg, idx) => {
      if (idx === 0 && seg.path.length >= 2) {
        const trimmed = trimPathFromPosition(seg.path, driverPos!);
        return { ...seg, path: trimmed.length >= 2 ? trimmed : seg.path };
      }
      return seg;
    });
  }, [mapSegments, hiddenLineSegments, navigating, driverPos, gpsReliable, fullRoutePath]);

  useEffect(() => {
    if (!isLoaded || !mapRef.current || mapSegments.length === 0) return;
    const t = window.setTimeout(() => fitRouteInView(), 100);
    return () => window.clearTimeout(t);
  }, [isLoaded, mapSegments, fitRouteInView, routeId, visibleSegments.length]);

  const tryPanToDriver = useCallback((pos: LatLng, accuracyM: number | null) => {
    const map = mapRef.current;
    if (!map || userPannedRef.current) return;
    const path = routePathRef.current;
    if (path.length >= 2) {
      const dist = distanceToRouteM(path, pos);
      const lowAccuracy = accuracyM != null && accuracyM > GPS_LOW_ACCURACY_M;
      if (lowAccuracy || dist > GPS_MAX_PAN_DISTANCE_M) return;
    }
    map.panTo(pos);
    const z = map.getZoom();
    if (z == null || z < 12) map.setZoom(14);
  }, []);

  const centerOnDriver = useCallback(() => {
    const map = mapRef.current;
    if (!map || !driverPos) return;
    userPannedRef.current = false;
    map.panTo(driverPos);
    const z = map.getZoom();
    if (z == null || z < 14) map.setZoom(15);
  }, [driverPos]);

  useEffect(() => {
    if (!navigating || !driverPos || userPannedRef.current || !mapRef.current) return;
    if (!gpsReliable) return;
    const path = routePathRef.current;
    if (path.length >= 2 && distanceToRouteM(path, driverPos) > GPS_MAX_PAN_DISTANCE_M) return;
    const now = Date.now();
    const last = lastPanPosRef.current;
    const moved = last ? haversineM(last, driverPos) : PAN_MIN_MOVE_M + 1;
    if (now - lastPanAtRef.current < PAN_MIN_INTERVAL_MS && moved < PAN_MIN_MOVE_M) return;
    lastPanAtRef.current = now;
    lastPanPosRef.current = driverPos;
    mapRef.current.panTo(driverPos);
  }, [driverPos, navigating, gpsReliable]);

  const stopWatch = useCallback(() => {
    if (watchIdRef.current != null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  }, []);

  const startGpsTracking = useCallback(() => {
    if (watchIdRef.current != null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    const geoCheck = checkGeolocationAvailability();
    if (!geoCheck.ok) {
      setGpsError(`${geoCheck.message} Маршрут на карті відображається без GPS.`);
      return;
    }
    const geoOpts: PositionOptions = {
      enableHighAccuracy: true,
      maximumAge: 15_000,
      timeout: 20_000,
    };
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        applyGpsPosition(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
        tryPanToDriver(
          { lat: pos.coords.latitude, lng: pos.coords.longitude },
          pos.coords.accuracy
        );
      },
      (err) => {
        setGpsError(
          `${geolocationErrorMessage(err)} Маршрут на карті доступний — слідуйте лінії та точкам.`
        );
      },
      geoOpts
    );
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        applyGpsPosition(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
      },
      () => {},
      geoOpts
    );
  }, [applyGpsPosition, tryPanToDriver]);

  const startNavigation = useCallback(async () => {
    setStartLoading(true);
    setGpsError(null);
    try {
      await onStartRoute();
      setNavigating(true);
      userPannedRef.current = false;
      setGpsCompleted(0);
      window.setTimeout(() => fitRouteInView(), 120);
      startGpsTracking();
    } catch (err: unknown) {
      setNavigating(false);
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        'Не вдалося розпочати маршрут на сервері';
      setGpsError(msg);
    } finally {
      setStartLoading(false);
    }
  }, [onStartRoute, fitRouteInView, startGpsTracking]);

  const stopNavigation = useCallback(() => {
    setNavigating(false);
    setDriverPos(null);
    setGpsAccuracyM(null);
    stopWatch();
    window.setTimeout(() => fitRouteInView(), 80);
  }, [stopWatch, fitRouteInView]);

  useEffect(() => () => stopWatch(), [stopWatch]);

  const gpsInaccurate =
    navigating &&
    driverPos != null &&
    gpsAccuracyM != null &&
    gpsAccuracyM > GPS_MAX_ACCURACY_WARN_M;

  const nextPoint = sortedPoints[markerDoneThrough + 1] ?? null;
  const hasGeometry = mapSegments.length > 0;

  if (!apiKey) {
    return (
      <div className="empty-state" style={{ marginBottom: 12 }}>
        Установіть VITE_GOOGLE_MAPS_API_KEY для карти водія.
      </div>
    );
  }

  return (
    <div style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 10, alignItems: 'center' }}>
        {!navigating ? (
          <button
            type="button"
            disabled={startLoading || !hasGeometry || geometryLoading || routeStatus === 'COMPLETED'}
            onClick={() => void startNavigation()}
          >
            {startLoading ? 'Запуск…' : 'Розпочати маршрут'}
          </button>
        ) : (
          <button type="button" className="btn-secondary" onClick={stopNavigation}>
            Зупинити навігацію
          </button>
        )}
        {navigating ? (
          <button
            type="button"
            className="btn-ghost"
            disabled={!driverPos}
            onClick={centerOnDriver}
          >
            Центр на мене
          </button>
        ) : null}
        <button
          type="button"
          className="btn-secondary"
          disabled={completeLoading || routeStatus === 'COMPLETED'}
          onClick={() => {
            setCompleteLoading(true);
            void onCompleteRoute()
              .catch(() => {})
              .finally(() => setCompleteLoading(false));
          }}
        >
          {completeLoading ? 'Завершення…' : 'Завершив маршрут'}
        </button>
      </div>

      {geometryLoading ? <p className="subtitle">Завантаження маршруту ORS…</p> : null}
      {geometryError ? (
        <p className="subtitle" style={{ color: '#dc2626' }}>
          {geometryError}
        </p>
      ) : null}
      {!hasGeometry && !geometryLoading ? (
        <p className="subtitle">
          Немає геометрії ORS. Логіст має зберегти маршрут із побудованим ORS-шляхом.
        </p>
      ) : null}
      {sortedPoints.length === 0 && !geometryLoading ? (
        <p className="subtitle" style={{ color: '#dc2626' }}>
          Немає точок з координатами. Логіст має перезберегти маршрут.
        </p>
      ) : sortedPoints.length > 0 ? (
        <p className="subtitle" style={{ marginBottom: 6 }}>
          Точок: {sortedPoints.length}
          {fuelMarkers.length > 0 ? ` · заправок: ${fuelStopsPlan?.stops?.length ?? 0}` : ''}
        </p>
      ) : null}

      {navigating && nextPoint ? (
        <p className="subtitle" style={{ marginBottom: 8 }}>
          Наступна точка: <strong>{nextPoint.sequence_index}</strong>
          {nextPoint.address ? ` · ${nextPoint.address}` : ''}
          {driverPos
            ? ` · ~${Math.round(haversineM(driverPos, { lat: nextPoint.lat, lng: nextPoint.lng }) / 1000)} км`
            : ''}
        </p>
      ) : null}

      {gpsInaccurate ? (
        <p className="subtitle" style={{ color: '#ca8a04', marginBottom: 8 }}>
          {GPS_INACCURATE_MSG}
        </p>
      ) : null}
      {gpsError ? (
        <p className="subtitle" style={{ color: '#ca8a04', marginBottom: 8 }}>
          {gpsError}
        </p>
      ) : null}

      {!isLoaded ? (
        <p className="subtitle">Завантаження карти…</p>
      ) : (
        <GoogleMap
          key={`driver-map-${routeId}`}
          mapContainerStyle={mapStyle}
          defaultCenter={previewCenter}
          defaultZoom={sortedPoints.length > 0 ? 10 : 6}
          options={{
            streetViewControl: false,
            mapTypeControl: true,
            fullscreenControl: true,
            gestureHandling: 'greedy',
          }}
          onLoad={(map) => {
            mapRef.current = map;
            fitRouteInView();
          }}
          onDragStart={() => {
            userPannedRef.current = true;
          }}
        >
          {sortedPoints.map((p, idx) => {
            const done = idx > 0 && idx <= markerDoneThrough;
            return (
              <Marker
                key={`dp-${p.id}`}
                position={{ lat: p.lat, lng: p.lng }}
                optimized={false}
                zIndex={300 + p.sequence_index}
                label={{
                  text: String(p.sequence_index),
                  color: done ? '#94a3b8' : '#0f172a',
                  fontWeight: 'bold',
                  fontSize: '13px',
                }}
                opacity={done ? 0.55 : 1}
                title={p.address || `Точка ${p.sequence_index}`}
              />
            );
          })}

          {fuelMarkers.map((f, i) => (
            <Marker
              key={`fuel-drv-${f.kind ?? 'x'}-${i}-${f.lat}`}
              position={{ lat: f.lat, lng: f.lng }}
              optimized={false}
              zIndex={f.kind === 'places_poi' ? 180 : 220}
              label={{
                text: f.label,
                color: f.kind === 'places_poi' ? '#0f172a' : '#14532d',
                fontWeight: 'bold',
                fontSize: f.kind === 'places_poi' ? '11px' : '12px',
              }}
              title={f.title}
            />
          ))}

          {navigating && driverPos ? (
            <Marker
              position={driverPos}
              title="Ви тут"
              zIndex={1000}
              icon={
                typeof google !== 'undefined' && google.maps
                  ? {
                      path: google.maps.SymbolPath.FORWARD_CLOSED_ARROW,
                      scale: 6,
                      fillColor: '#2563eb',
                      fillOpacity: 1,
                      strokeColor: '#1e3a8a',
                      strokeWeight: 2,
                      rotation: 0,
                    }
                  : undefined
              }
            />
          ) : null}

          {visibleSegments.map((seg, i) => (
            <Polyline
              key={`nav-seg-${routeId}-${seg.segment_index ?? i}-${seg.path.length}`}
              path={seg.path}
              options={{
                strokeColor: seg.color || ROUTE_SEGMENT_COLORS[i % ROUTE_SEGMENT_COLORS.length],
                strokeOpacity: 1,
                strokeWeight: navigating ? 7 : 6,
                zIndex: 50 + i,
                geodesic: true,
              }}
            />
          ))}
        </GoogleMap>
      )}

      {hasGeometry && mapSegments.length > 0 ? (
        <p className="subtitle" style={{ marginTop: 8 }}>
          Лінія: {visibleSegments.length} з {mapSegments.length} ділянок
          {segments.length > 0 ? ' (ORS)' : ' (за точками)'}
        </p>
      ) : null}
    </div>
  );
};

export default DriverRouteNavigation;
