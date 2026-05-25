import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { GoogleMap, Marker, Polyline, useJsApiLoader } from '@react-google-maps/api';

import type { MapRoadSegment } from '../utils/routeSegmentColors';



export type MapRoutePoint = {

  lat: number;

  lng: number;

  order: number;

};



export type MapReferenceOrder = {

  id: number;

  lat: number;

  lng: number;

  address: string;

};



export type MapFuelStop = {
  lat: number;
  lng: number;
  label: string;
  title?: string;
  /** route = точка на линии ORS; places_poi = справочная АЗС з Google (не для навигации) */
  kind?: 'route' | 'places_poi';
};

export type { MapRoadSegment };

type LogisticsRouteMapProps = {
  routePoints: MapRoutePoint[];
  referenceOrders?: MapReferenceOrder[];
  /** Одна линия (Google-превью). При roadSegments не рисуется. */
  roadPath?: Array<{ lat: number; lng: number }>;
  /** ORS: отдельный цвет на каждый участок между точками. */
  roadSegments?: MapRoadSegment[];
  roadPathLoading?: boolean;
  fuelStops?: MapFuelStop[];
  clickToAdd: boolean;
  onMapClick: (lat: number, lng: number) => void;
};



const containerStyle: React.CSSProperties = {

  width: '100%',

  height: 420,

  borderRadius: 12,

  overflow: 'hidden',

  border: '1px solid rgba(148, 163, 184, 0.35)',

};



const LogisticsRouteMap: React.FC<LogisticsRouteMapProps> = ({

  routePoints,

  referenceOrders = [],

  roadPath = [],
  roadSegments = [],
  roadPathLoading = false,
  fuelStops = [],
  clickToAdd,
  onMapClick,
}) => {

  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;



  const { isLoaded } = useJsApiLoader({

    id: 'google-map-script',

    googleMapsApiKey: apiKey || '',

  });



  const center = useMemo(() => {

    if (routePoints.length > 0) {

      return { lat: routePoints[0].lat, lng: routePoints[0].lng };

    }

    if (referenceOrders.length > 0) {

      return { lat: referenceOrders[0].lat, lng: referenceOrders[0].lng };

    }

    return { lat: 50.4501, lng: 30.5234 };

  }, [routePoints, referenceOrders]);

  const centerSignature = useMemo(() => `${center.lat.toFixed(6)},${center.lng.toFixed(6)}`, [center.lat, center.lng]);

  const [mapCenter, setMapCenter] = useState(center);

  const userMovedMapRef = useRef(false);



  const routePointsSignature = useMemo(

    () => routePoints.map((p) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`).join('|'),

    [routePoints]

  );



  const polylinePath = useMemo(() => {

    if (!Array.isArray(roadPath) || roadPath.length < 2) return [];

    return roadPath.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));

  }, [roadPath]);



  const validSegments = useMemo(
    () =>
      (roadSegments || []).filter(
        (s) => Array.isArray(s.path) && s.path.length >= 2 && s.color
      ),
    [roadSegments]
  );

  const useSegmentLines = validSegments.length > 0;
  const mayDrawRoad =
    routePoints.length >= 2 && (useSegmentLines || polylinePath.length >= 2);

  const polylineKey = useMemo(
    () => `${routePointsSignature}::${polylinePath.length}::seg${validSegments.length}`,
    [routePointsSignature, polylinePath.length, validSegments.length]
  );



  useEffect(() => {

    if (!userMovedMapRef.current) {

      setMapCenter((prev) => {

        if (prev.lat === center.lat && prev.lng === center.lng) return prev;

        return center;

      });

    }

  }, [centerSignature, center]);



  const handleClick = useCallback(

    (e: google.maps.MapMouseEvent) => {

      if (!clickToAdd || !e.latLng) return;

      onMapClick(e.latLng.lat(), e.latLng.lng());

    },

    [clickToAdd, onMapClick]

  );



  if (!apiKey) {

    return (

      <div className="empty-state" style={{ marginTop: 8 }}>

        Установіть VITE_GOOGLE_MAPS_API_KEY у .env, щоб відобразити карту.

      </div>

    );

  }



  if (!isLoaded) {

    return <div className="subtitle">Завантаження карти...</div>;

  }



  return (

    <div style={{ marginTop: 12 }}>

      <GoogleMap

        mapContainerStyle={containerStyle}

        center={mapCenter}

        zoom={routePoints.length > 0 || referenceOrders.length > 0 ? 9 : 5}

        onClick={handleClick}

        onDragStart={() => {

          userMovedMapRef.current = true;

        }}

        options={{

          streetViewControl: false,

          mapTypeControl: true,

          fullscreenControl: true,

          draggableCursor: clickToAdd ? 'crosshair' : undefined,

        }}

      >

        {referenceOrders.map((o) => (

          <Marker

            key={`ref-${o.id}`}

            position={{ lat: o.lat, lng: o.lng }}

            title={o.address}

            opacity={0.45}

            label={{ text: `З${o.id}`, color: '#94a3b8', fontSize: '10px' }}

          />

        ))}

        {routePoints.map((p) => (

          <Marker

            key={`rp-${p.order}-${p.lat}-${p.lng}`}

            position={{ lat: p.lat, lng: p.lng }}

            label={{ text: String(p.order), color: '#0f172a', fontWeight: 'bold' }}

            title={`Точка ${p.order}`}

          />

        ))}

        {fuelStops.map((f, i) => {
          const isRoute = f.kind !== 'places_poi';
          return (
            <Marker
              key={`fuel-${f.kind ?? 'route'}-${i}-${f.lat}-${f.lng}`}
              position={{ lat: f.lat, lng: f.lng }}
              label={
                isRoute
                  ? { text: f.label, color: '#14532d', fontWeight: 'bold', fontSize: '11px' }
                  : { text: '⛽', color: '#0f172a', fontWeight: 'bold', fontSize: '16px' }
              }
              title={f.title || (isRoute ? 'Заправка на маршруті' : 'АЗС у Google Places')}
              zIndex={isRoute ? 200 : 50}
              icon={
                typeof google !== 'undefined' && google.maps
                  ? isRoute
                    ? {
                        path: google.maps.SymbolPath.CIRCLE,
                        scale: 12,
                        fillColor: '#f97316',
                        fillOpacity: 1,
                        strokeColor: '#9a3412',
                        strokeWeight: 3,
                      }
                    : {
                        path: google.maps.SymbolPath.CIRCLE,
                        scale: 7,
                        fillColor: '#94a3b8',
                        fillOpacity: 0.85,
                        strokeColor: '#475569',
                        strokeWeight: 1,
                      }
                  : {
                      path: google.maps.SymbolPath.CIRCLE,
                      scale: 9,
                      fillColor: '#f8fafc',
                      fillOpacity: 1,
                      strokeColor: '#475569',
                      strokeWeight: 1.5,
                    }
              }
            />
          );
        })}

        {mayDrawRoad && useSegmentLines
          ? validSegments.map((seg, i) => (
              <Polyline
                key={`${polylineKey}-seg-${seg.segment_index ?? i}`}
                path={seg.path}
                options={{
                  strokeColor: seg.color,
                  strokeOpacity: 0.95,
                  strokeWeight: 5,
                  geodesic: false,
                  zIndex: 10 + i,
                }}
              />
            ))
          : null}
        {mayDrawRoad && !useSegmentLines ? (
          <Polyline
            key={polylineKey}
            path={polylinePath}
            options={{
              strokeColor: '#2563eb',
              strokeOpacity: 0.95,
              strokeWeight: 5,
              geodesic: false,
            }}
          />
        ) : null}

      </GoogleMap>

      {roadPathLoading && (
        <p className="subtitle" style={{ marginTop: 8 }}>
          Оновлюємо шлях дорогами...
        </p>
      )}

      {useSegmentLines && !roadPathLoading ? (
        <div
          className="subtitle"
          style={{ marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: '10px 14px', alignItems: 'center' }}
        >
          <span>Ділянки ORS:</span>
          {validSegments.map((s, i) => (
            <span
              key={`leg-${s.segment_index ?? i}`}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <span
                style={{
                  width: 28,
                  height: 4,
                  borderRadius: 2,
                  background: s.color,
                  display: 'inline-block',
                }}
              />
              {s.from_order ?? i + 1}→{s.to_order ?? i + 2}
            </span>
          ))}
        </div>
      ) : null}

      {clickToAdd && (

        <p className="subtitle" style={{ marginTop: 8 }}>

          Клік по карті додає нову точку в кінець маршруту (порядок можна змінити списком нижче).

        </p>

      )}

    </div>

  );

};



export default React.memo(LogisticsRouteMap);

