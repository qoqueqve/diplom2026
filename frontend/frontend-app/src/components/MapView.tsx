import React from 'react';
import { GoogleMap, Marker, useJsApiLoader } from '@react-google-maps/api';

type OrderOnMap = {
  id: number;
  address: string;
  lat: number;
  lng: number;
};

type MapViewProps = {
  orders: OrderOnMap[];
};

const containerStyle: React.CSSProperties = {
  width: '100%',
  height: '360px',
  borderRadius: 12,
  overflow: 'hidden',
};

const MapView: React.FC<MapViewProps> = ({ orders }) => {
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;

  const { isLoaded } = useJsApiLoader({
    id: 'google-map-script',
    googleMapsApiKey: apiKey || '',
  });

  if (!apiKey) {
    return <div>Установіть VITE_GOOGLE_MAPS_API_KEY у .env, щоб відобразити карту.</div>;
  }

  if (!isLoaded) {
    return <div>Завантаження карти...</div>;
  }

  const hasOrders = orders.length > 0;
  const center = hasOrders
    ? { lat: orders[0].lat, lng: orders[0].lng }
    : { lat: 50.4501, lng: 30.5234 }; // Київ за замовчуванням

  return (
    <GoogleMap mapContainerStyle={containerStyle} center={center} zoom={hasOrders ? 10 : 5}>
      {orders.map((o) => (
        <Marker key={o.id} position={{ lat: o.lat, lng: o.lng }} title={o.address} />
      ))}
    </GoogleMap>
  );
};

export default React.memo(MapView);


