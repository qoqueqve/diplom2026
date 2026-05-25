export type FuelStationSuggestion = {
  name: string;
  lat: number;
  lng: number;
  vicinity?: string;
  place_id?: string;
  rating?: number | null;
};

export type SuggestedFuelStop = {
  stop_index: number;
  lat: number;
  lng: number;
  /** Точка на маршруте для маркера (не координаты POI Google) */
  route_lat?: number;
  route_lng?: number;
  km_from_start: number;
  fuel_used_since_start_l?: number;
  reason?: string;
  /** Сдвиг точки раньше по маршруту (м), если АЗС у «идеальной» точки не нашли */
  retreated_m?: number;
  km_since_last_stop?: number;
  /** Км от старта до расчётной точки без отката (для подсказки) */
  ideal_km_from_start?: number;
  recommended_stations?: FuelStationSuggestion[];
  primary_station?: FuelStationSuggestion | null;
  distance_to_station_m?: number | null;
  has_places_poi?: boolean;
};

export type FuelStopsPlan = {
  total_distance_m?: number;
  range_km?: number | null;
  range_m?: number | null;
  tank_liters?: number;
  tank_source?: 'vehicle' | 'request' | 'estimated';
  consumption_l_100km?: number;
  /** Литры «рабочего запаса» до рекомендуемой заправки (не дожимая бак до нуля) */
  usable_liters?: number | null;
  reserve_liters?: number | null;
  reserve_fraction?: number | null;
  /** id сетей АЗС, по которым искали заправки */
  allowed_fuel_brands?: string[];
  /** Участки маршрута, где подходящая АЗС не найдена */
  plan_warnings?: Array<{ ideal_km_from_start?: number; message: string }>;
  stops: SuggestedFuelStop[];
};
