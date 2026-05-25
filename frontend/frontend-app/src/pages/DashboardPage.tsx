import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import api from '../api';
import { AuthContext } from '../App';
import MapView from '../components/MapView';
import CompanyVehiclesTable from '../components/CompanyVehiclesTable';
import LogistRouteConstructor, { type DraftRoutePoint } from '../components/LogistRouteConstructor';
import { draftPointFromApi, normalizeDraftRoutePoint } from '../utils/routePointWeights';
import { estimateFuelLiters, type DraftRoutePreview } from '../utils/routePreview';
import type { FuelStopsPlan } from '../utils/fuelStops';
import { DEFAULT_FUEL_BRAND_IDS } from '../utils/fuelBrands';
import { countValidDraftPoints } from '../utils/draftRouteGeometry';
import { mergeSegmentPaths, type MapRoadSegment } from '../utils/routeSegmentColors';
import UnsavedRouteDraftDialog from '../components/UnsavedRouteDraftDialog';
import {
  buildRouteOrderDraftSnapshot,
  clearRouteOrderDraft,
  isRouteOrderDraftDirty,
  loadRouteOrderDraft,
  saveRouteOrderDraft,
  type StoredRouteOrderDraft,
} from '../utils/routeOrderDraftStorage';
import { getSocket } from '../socket';
import DriverRouteNavigation from '../components/DriverRouteNavigation';
import ManagerVehiclesPanel from '../components/ManagerVehiclesPanel';
import ManagerEmployeesPanel from '../components/ManagerEmployeesPanel';
import { normalizeRole } from '../utils/normalizeRole';
import { normalizeRouteSegments, pathToSingleSegment } from '../utils/normalizeRouteSegments';

type Vehicle = {
  id: number;
  plate_number: string;
  type: string;
  capacity_weight: string;
  payload_kg?: string | null;
  brand_model?: string | null;
  height?: string | null;
  height_m?: string | null;
  width?: string | null;
  width_m?: string | null;
  length?: string | null;
  length_m?: string | null;
  engine_volume?: string | null;
  empty_weight_kg?: string | null;
  vehicle_category?: string | null;
  routing_vehicle_type?: string | null;
  fuel_type?: string | null;
  avg_consumption_l_100km?: string | null;
  fuel_tank_liters?: string | null;
  status: string;
};

type Order = {
  id: number;
  company_id?: number | null;
  address: string;
  lat: number;
  lng: number;
  weight: string;
  status: string;
  assigned_route_id?: number | null;
};

type Company = {
  id: number;
  name: string;
  created_at: string;
  owner_user_id?: number | null;
  manager_name?: string;
  manager_email?: string;
};
type CompanyUser = {
  id: number;
  email: string;
  full_name: string | null;
  role: 'LOGIST' | 'DRIVER';
  is_blocked: boolean;
  block_reason: string | null;
  driver_id?: number | null;
  license_categories?: string[];
  experience_years?: number | null;
  phone?: string | null;
};

type RouteAnalytics = {
  id: number;
  distanceKm: string | null;
  plannedTimeMin: number | null;
  actualTimeMin: number | null;
  plannedFuelLiters: string | null;
  actualFuelLiters: string | null;
  fuelPrice: string | null;
  plannedFuelCost: number | null;
  actualFuelCost: number | null;
  cargoWeight: string | null;
};

type RouteLog = {
  id: number;
  route_id: number;
  action: string;
  description: string | null;
  created_at: string;
  full_name: string | null;
  email: string | null;
};

type DriverRoute = {
  id: number;
  status: string;
  total_distance: string | null;
  total_time: number | null;
  created_at: string;
  started_at?: string | null;
  finished_at?: string | null;
  plate_number: string | null;
};

type RoutePoint = {
  id: number;
  route_id: number;
  order_id: number | null;
  sequence_index: number;
  lat?: number;
  lng?: number;
  address: string | null;
  actual_arrival_time: string | null;
  order_status: string | null;
  action_type?: 'LOAD' | 'UNLOAD' | 'MIXED' | 'PASS';
  cargo_delta_kg?: string | number | null;
  cargo_weight_after_kg_planned?: string | number | null;
  cargo_weight_after_kg_actual?: string | number | null;
  status?: 'PLANNED' | 'ARRIVED' | 'DONE' | 'SKIPPED' | string;
};

type MembershipRequest = {
  id: number;
  company_id: number;
  company_name: string;
  requested_role: 'LOGIST' | 'DRIVER';
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  manager_comment?: string | null;
  created_at: string;
  decided_at?: string | null;
};

type CompanyAnalyticsSummary = {
  company_id: number | null;
  routes_by_status: Record<string, number>;
  orders_by_status: Record<string, number>;
  vehicles_total: number;
  drivers_total: number;
};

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
  google_configured?: boolean;
  overview_polyline?: string | null;
  route_path?: Array<{ lat: number; lng: number }>;
};

type ManagerJoinRequest = {
  id: number;
  company_id: number;
  company_name: string;
  user_id: number;
  user_email: string;
  user_full_name: string | null;
  requested_role: 'LOGIST' | 'DRIVER';
  status: 'PENDING';
  created_at: string;
};

type SupportTicket = {
  id: number;
  subject: string;
  message: string;
  status: string;
  admin_reply: string | null;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  company_name?: string;
  manager_name?: string;
  manager_email?: string;
};

const vehicleCategoryOptions = [
  { value: 'TRACTOR_4X2', label: 'Тягач 4x2' },
  { value: 'TRACTOR_6X2', label: 'Тягач 6x2' },
  { value: 'TRACTOR_6X4', label: 'Тягач 6x4' },
  { value: 'RIGID_TRUCK', label: 'Вантажівка (жорстка рама)' },
  { value: 'VAN', label: 'Вантажний фургон' },
  { value: 'OTHER', label: 'Інше' },
];

const emptyNewVehicleForm = {
  plate_number: '',
  type: 'VAN',
  brand_model: '',
  capacity_weight: '',
  empty_weight_kg: '',
  height: '',
  width: '',
  length: '',
  engine_volume: '',
  fuel_type: 'diesel',
  avg_consumption_l_100km: '',
  fuel_tank_liters: '',
  status: 'AVAILABLE',
};

const emptyOrderForm = {
  address: '',
  lat: '',
  lng: '',
  weight: '',
  status: 'NEW',
};

function toDatetimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function vehicleToForm(v: Vehicle) {
  return {
    plate_number: v.plate_number || '',
    type: v.type || 'VAN',
    brand_model: v.brand_model || '',
    capacity_weight: String(v.payload_kg ?? v.capacity_weight ?? ''),
    empty_weight_kg: v.empty_weight_kg != null ? String(v.empty_weight_kg) : '',
    height: v.height_m != null ? String(v.height_m) : v.height != null ? String(v.height) : '',
    width: v.width_m != null ? String(v.width_m) : '',
    length: v.length_m != null ? String(v.length_m) : '',
    engine_volume: v.engine_volume != null ? String(v.engine_volume) : '',
    fuel_type: v.fuel_type || 'diesel',
    avg_consumption_l_100km:
      v.avg_consumption_l_100km != null ? String(v.avg_consumption_l_100km) : '',
    fuel_tank_liters: v.fuel_tank_liters != null ? String(v.fuel_tank_liters) : '',
    status: v.status || 'AVAILABLE',
  };
}

const DashboardPage: React.FC = () => {
  const auth = useContext(AuthContext);
  const [toasts, setToasts] = useState<
    { id: string; type: 'success' | 'error' | 'info'; title: string; description?: string }[]
  >([]);

  const pushToast = useCallback((t: { type: 'success' | 'error' | 'info'; title: string; description?: string }) => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((prev) => [...prev, { id, ...t }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((x) => x.id !== id));
    }, 4000);
  }, []);

  const leaveAdminCompanyView = useCallback(async () => {
    try {
      await api.post('/companies/admin/leave');
    } catch {
      /* ignore */
    }
    setPendingEnterCompanyId(null);
    setImpersonatedCompany(null);
    setSelectedCompanyId(null);
    setManagerCompany(null);
    setManagerCompanies([]);
  }, []);

  const enterAdminCompanyView = useCallback(
    async (companyId: number) => {
      const cid = Number(companyId);
      let company =
        companiesRef.current.find((c) => Number(c.id) === cid) ?? null;
      if (!company) {
        try {
          const res = await api.get<Company[]>('/companies');
          company = res.data.find((c) => Number(c.id) === cid) ?? null;
        } catch {
          company = null;
        }
      }
      if (!company) {
        pushToast({
          type: 'error',
          title: 'Компанію не знайдено',
          description: 'Оновіть сторінку та спробуйте знову',
        });
        return false;
      }
      try {
        await api.post('/companies/admin/enter', { companyId: cid });
      } catch (err: unknown) {
        const msg =
          (err as { response?: { data?: { message?: string } } })?.response?.data
            ?.message || 'Не вдалося увійти в компанію';
        pushToast({ type: 'error', title: 'Помилка входу', description: msg });
        return false;
      }
      setPendingEnterCompanyId(null);
      setImpersonatedCompany(company);
      setManagerCompany(company);
      setManagerCompanies([company]);
      setSelectedCompanyId(cid);
      return true;
    },
    [pushToast]
  );

  const statusBadge = (status: string) => {
    const s = String(status || '').toUpperCase();
    if (s === 'MANAGER_OK') {
      return (
        <span className="badge badge-success">
          <span className="badge-dot" />
          Менеджера призначено
        </span>
      );
    }
    if (s === 'MANAGER_MISSING') {
      return (
        <span className="badge badge-danger">
          <span className="badge-dot" />
          Немає менеджера
        </span>
      );
    }
    if (['APPROVED', 'DELIVERED', 'COMPLETED', 'AVAILABLE'].includes(s)) {
      return (
        <span className="badge badge-success">
          <span className="badge-dot" />
          {status}
        </span>
      );
    }
    if (['PENDING', 'ASSIGNED', 'IN_PROGRESS', 'PLANNED'].includes(s)) {
      return (
        <span className="badge badge-warning">
          <span className="badge-dot" />
          {status}
        </span>
      );
    }
    if (['REJECTED', 'CANCELLED', 'BLOCKED'].includes(s)) {
      return (
        <span className="badge badge-danger">
          <span className="badge-dot" />
          {status}
        </span>
      );
    }
    return (
      <span className="badge badge-neutral">
        <span className="badge-dot" />
        {status || '—'}
      </span>
    );
  };
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [companyLogists, setCompanyLogists] = useState<CompanyUser[]>([]);
  const [companyDrivers, setCompanyDrivers] = useState<CompanyUser[]>([]);
  const [companyVehicles, setCompanyVehicles] = useState<Vehicle[]>([]);
  const [companyOrders, setCompanyOrders] = useState<Order[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [companySearch, setCompanySearch] = useState('');
  const [managerCompany, setManagerCompany] = useState<Company | null>(null);
  const [managerCompanies, setManagerCompanies] = useState<Company[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState<number | null>(null);
  const [showManagerCreateForm, setShowManagerCreateForm] = useState(false);
  const [managerCompanyName, setManagerCompanyName] = useState('');
  const [managerCompanyPassword, setManagerCompanyPassword] = useState('');
  const [managerError, setManagerError] = useState<string | null>(null);
  const [accessRequest, setAccessRequest] = useState<{ companyId: number; adminId: number } | null>(
    null
  );
  const [impersonatedCompany, setImpersonatedCompany] = useState<Company | null>(null);
  /** Ожидание подтверждения менеджера (HTTP polling) */
  const [pendingEnterCompanyId, setPendingEnterCompanyId] = useState<number | null>(null);
  const companiesRef = useRef<Company[]>([]);
  const [companyRoutes, setCompanyRoutes] = useState<
    {
      id: number;
      name?: string | null;
      description?: string | null;
      status: string;
      total_distance: string | null;
      total_time: number | null;
      created_at: string;
      plate_number: string | null;
      driver_name: string | null;
    }[]
  >([]);
  const [selectedRouteId, setSelectedRouteId] = useState<number | null>(null);
  const [routeAnalytics, setRouteAnalytics] = useState<RouteAnalytics | null>(null);
  const [routeLogs, setRouteLogs] = useState<RouteLog[]>([]);
  const [managerTickets, setManagerTickets] = useState<SupportTicket[]>([]);
  const [adminTickets, setAdminTickets] = useState<SupportTicket[]>([]);
  const [newTicketSubject, setNewTicketSubject] = useState('');
  const [newTicketMessage, setNewTicketMessage] = useState('');
  const [activeTab, setActiveTab] = useState<'transport' | 'routes' | 'users' | 'support'>(
    'transport'
  );
  const [newVehicleForm, setNewVehicleForm] = useState({ ...emptyNewVehicleForm });
  const [logistModal, setLogistModal] = useState<'vehicles' | 'orders' | null>(null);
  const [logistModalView, setLogistModalView] = useState<'list' | 'add' | 'editOrder'>('list');
  const [editingVehicleId, setEditingVehicleId] = useState<number | null>(null);
  const [editingRouteId, setEditingRouteId] = useState<number | null>(null);
  const [editingOrderId, setEditingOrderId] = useState<number | null>(null);
  const [orderForm, setOrderForm] = useState({ ...emptyOrderForm });
  const [pendingOrdersNav, setPendingOrdersNav] = useState<'closeModal' | 'goToList' | null>(null);
  const [storedRouteDraft, setStoredRouteDraft] = useState<StoredRouteOrderDraft | null>(null);
  const [routeDraftName, setRouteDraftName] = useState('');
  const [routeDraftDescription, setRouteDraftDescription] = useState('');
  const [routeMaxCargoKg, setRouteMaxCargoKg] = useState('');
  const [selectedVehicleId, setSelectedVehicleId] = useState<number | ''>('');
  const [selectedDriverUserId, setSelectedDriverUserId] = useState<number | ''>('');
  const [routeOrderIds, setRouteOrderIds] = useState<number[]>([]);
  const [plannedStartAt, setPlannedStartAt] = useState('');
  const [draftRoutePoints, setDraftRoutePoints] = useState<DraftRoutePoint[]>([]);
  const [logistMapClickAdd, setLogistMapClickAdd] = useState(true);
  const [driverRoutes, setDriverRoutes] = useState<DriverRoute[]>([]);
  const [selectedDriverRouteId, setSelectedDriverRouteId] = useState<number | null>(null);
  const [driverRoutePoints, setDriverRoutePoints] = useState<RoutePoint[]>([]);
  const [driverRouteSegments, setDriverRouteSegments] = useState<MapRoadSegment[]>([]);
  const [driverGeometryLoading, setDriverGeometryLoading] = useState(false);
  const [driverGeometryError, setDriverGeometryError] = useState<string | null>(null);
  const [driverFuelStopsPlan, setDriverFuelStopsPlan] = useState<FuelStopsPlan | null>(null);
  const [myCompany, setMyCompany] = useState<Company | null>(null);
  const [membershipRequests, setMembershipRequests] = useState<MembershipRequest[]>([]);
  const [managerJoinRequests, setManagerJoinRequests] = useState<ManagerJoinRequest[]>([]);
  const [joinCompanyName, setJoinCompanyName] = useState('');
  const [joinCompanyPassword, setJoinCompanyPassword] = useState('');
  const [joinRequestError, setJoinRequestError] = useState<string | null>(null);
  const [companyAnalytics, setCompanyAnalytics] = useState<CompanyAnalyticsSummary | null>(null);
  const [optimizeDraftLoading, setOptimizeDraftLoading] = useState(false);
  const [draftRoadPolyline, setDraftRoadPolyline] = useState<string | null>(null);
  const [draftRoadPreviewLoading, setDraftRoadPreviewLoading] = useState(false);
  const [draftRoadPath, setDraftRoadPath] = useState<Array<{ lat: number; lng: number }>>([]);
  const [draftRoadSegmentPaths, setDraftRoadSegmentPaths] = useState<MapRoadSegment[]>([]);
  const [draftRoutePreview, setDraftRoutePreview] = useState<DraftRoutePreview | null>(null);
  const [fuelStopsPlan, setFuelStopsPlan] = useState<FuelStopsPlan | null>(null);
  const [fuelStopsLoading, setFuelStopsLoading] = useState(false);
  const [selectedFuelBrandIds, setSelectedFuelBrandIds] = useState<string[]>(() => [
    ...DEFAULT_FUEL_BRAND_IDS,
  ]);
  const fuelStopsAbortRef = useRef<AbortController | null>(null);
  const lastDirectionsSignatureRef = useRef<string>('');
  const directionsRequestSeqRef = useRef(0);
  const directionsDelayMsRef = useRef(450);
  const directionsAbortRef = useRef<AbortController | null>(null);
  /** После ORS не перезаписывать линию автоматическим Google Directions. */
  const draftGeometryFromOrsRef = useRef(false);
  const draftRoutePointsRef = useRef(draftRoutePoints);
  draftRoutePointsRef.current = draftRoutePoints;

  const lockDraftGeometryFromOrs = React.useCallback(() => {
    draftGeometryFromOrsRef.current = true;
  }, []);

  /** Сразу при «Построить ORS»: убрать Google-линию и запретить превью Directions. */
  const prepareDraftGeometryForOrs = React.useCallback(() => {
    draftGeometryFromOrsRef.current = true;
    directionsRequestSeqRef.current += 1;
    if (directionsAbortRef.current) {
      directionsAbortRef.current.abort();
      directionsAbortRef.current = null;
    }
    const pts = draftRoutePointsRef.current
      .map((p) => ({ lat: Number(p.lat), lng: Number(p.lng) }))
      .filter((p) => !Number.isNaN(p.lat) && !Number.isNaN(p.lng));
    if (pts.length >= 2) {
      lastDirectionsSignatureRef.current = pts
        .map((p) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`)
        .join('|');
    }
    setDraftRoadPolyline(null);
    setDraftRoadPath([]);
    setDraftRoadSegmentPaths([]);
    setDraftRoadPreviewLoading(false);
  }, []);

  const releaseDraftGeometryFromOrs = React.useCallback(() => {
    draftGeometryFromOrsRef.current = false;
    lastDirectionsSignatureRef.current = '';
  }, []);

  const clearRouteMapGeometry = React.useCallback(() => {
    draftGeometryFromOrsRef.current = false;
    directionsRequestSeqRef.current += 1;
    lastDirectionsSignatureRef.current = '';
    directionsDelayMsRef.current = 450;
    if (directionsAbortRef.current) {
      directionsAbortRef.current.abort();
      directionsAbortRef.current = null;
    }
    if (fuelStopsAbortRef.current) {
      fuelStopsAbortRef.current.abort();
      fuelStopsAbortRef.current = null;
    }
    setDraftRoadPolyline(null);
    setDraftRoadPath([]);
    setDraftRoadSegmentPaths([]);
    setDraftRoutePreview(null);
    setFuelStopsPlan(null);
    setDraftRoadPreviewLoading(false);
    setFuelStopsLoading(false);
  }, []);

  useEffect(() => {
    const loadData = async () => {
      const role = normalizeRole(auth?.user?.role);
      try {
        if (role === 'ADMIN' && !impersonatedCompany) {
          const [vehiclesRes, ordersRes, companiesRes, ticketsRes] = await Promise.all([
            api.get<Vehicle[]>('/vehicles').catch(() => ({ data: [] as Vehicle[] })),
            api.get<Order[]>('/orders').catch(() => ({ data: [] as Order[] })),
            api.get<Company[]>('/companies').catch(() => ({ data: [] as Company[] })),
            api.get<SupportTicket[]>('/support/tickets').catch(() => ({ data: [] as SupportTicket[] })),
          ]);
          setVehicles(vehiclesRes.data);
          setOrders(ordersRes.data);
          setCompanies(companiesRes.data);
          companiesRef.current = companiesRes.data;
          setAdminTickets(ticketsRes.data);
        }

        if (role === 'MANAGER') {
          const companiesRes = await api.get<Company[]>('/companies/mine').catch(() => ({ data: [] }));
          const list = Array.isArray(companiesRes.data) ? companiesRes.data : [];
          setManagerCompanies(list);
          if (list.length === 0) {
            setManagerCompany(null);
            setSelectedCompanyId(null);
          }
        } else if (role === 'ADMIN' && impersonatedCompany) {
          setManagerCompanies([impersonatedCompany]);
          setManagerCompany(impersonatedCompany);
          setSelectedCompanyId(impersonatedCompany.id);
        }

        if (role === 'MANAGER' || (role === 'ADMIN' && impersonatedCompany)) {
          const [companyVehiclesRes, companyRoutesRes, usersRes, ticketsRes, companyOrdersRes, joinRes, analyticsRes] =
            await Promise.all([
              api.get<Vehicle[]>('/vehicles/company/mine').catch(() => ({ data: [] })),
              api
                .get<
                  {
                    id: number;
                    status: string;
                    total_distance: string | null;
                    total_time: number | null;
                    created_at: string;
                    plate_number: string | null;
                    driver_name: string | null;
                  }[]
                >('/routes/company/mine')
                .catch(() => ({ data: [] })),
              api
                .get<{ logist: CompanyUser[]; driver: CompanyUser[] }>('/company-users/mine')
                .catch(() => ({ data: { logist: [], driver: [] } })),
              api.get<SupportTicket[]>('/support/tickets/mine').catch(() => ({ data: [] })),
              api.get<Order[]>('/orders/company/mine').catch(() => ({ data: [] })),
              api.get<ManagerJoinRequest[]>('/companies/join-requests/manager').catch(() => ({ data: [] })),
              api.get<CompanyAnalyticsSummary>('/analytics/company/mine').catch(() => ({ data: null })),
            ]);
          setCompanyVehicles(companyVehiclesRes.data || []);
          setCompanyRoutes(companyRoutesRes.data || []);
          setCompanyLogists(usersRes.data?.logist || []);
          setCompanyDrivers(usersRes.data?.driver || []);
          setManagerTickets(ticketsRes.data || []);
          setCompanyOrders(companyOrdersRes.data || []);
          setManagerJoinRequests(joinRes.data || []);
          setCompanyAnalytics(analyticsRes.data ?? null);
        }

        if (role === 'LOGIST' || role === 'DRIVER') {
          const [myCompanyRes, reqRes] = await Promise.all([
            api.get<Company | null>('/companies/my-company').catch(() => ({ data: null })),
            api.get<MembershipRequest[]>('/companies/join-requests/mine').catch(() => ({ data: [] })),
          ]);
          setMyCompany(myCompanyRes.data || null);
          setMembershipRequests(reqRes.data || []);
        }

        if (role === 'LOGIST') {
          const [companyVehiclesRes, companyRoutesRes, usersRes, companyOrdersRes, analyticsRes] = await Promise.all([
            api.get<Vehicle[]>('/vehicles/company/mine').catch(() => ({ data: [] })),
            api.get<{ id: number; status: string; total_distance: string | null; total_time: number | null; created_at: string; plate_number: string | null; driver_name: string | null }[]>('/routes/company/mine').catch(() => ({ data: [] })),
            api.get<{ logist: CompanyUser[]; driver: CompanyUser[] }>('/company-users/mine').catch(() => ({ data: { logist: [], driver: [] } })),
            api.get<Order[]>('/orders/company/mine').catch(() => ({ data: [] })),
            api.get<CompanyAnalyticsSummary>('/analytics/company/mine').catch(() => ({ data: null })),
          ]);
          setCompanyVehicles(companyVehiclesRes.data || []);
          setCompanyRoutes(companyRoutesRes.data || []);
          setCompanyLogists(usersRes.data?.logist || []);
          setCompanyDrivers(usersRes.data?.driver || []);
          setCompanyOrders(companyOrdersRes.data || []);
          setCompanyAnalytics(analyticsRes.data ?? null);
        }

        if (role === 'DRIVER') {
          const [routesRes, companyVehiclesRes] = await Promise.all([
            api.get<DriverRoute[]>('/routes/driver/mine').catch(() => ({ data: [] })),
            api.get<Vehicle[]>('/vehicles/company/mine').catch(() => ({ data: [] })),
          ]);
          setDriverRoutes(routesRes.data || []);
          setCompanyVehicles(companyVehiclesRes.data || []);
        }
      } catch (err) {
        console.error('Load data error', err);
      }
    };

    loadData();
    const poll = window.setInterval(loadData, 10000);
    return () => window.clearInterval(poll);
  }, [auth?.user?.role, impersonatedCompany?.id]);

  const loadDriverRouteGeometry = React.useCallback(async (routeId: number, tryRebuild = false) => {
    setDriverGeometryLoading(true);
    setDriverGeometryError(null);
    try {
      if (tryRebuild) {
        try {
          await api.post(`/routes/${routeId}/geometry/rebuild`);
        } catch (rebuildErr: unknown) {
          const msg =
            (rebuildErr as { response?: { data?: { message?: string } } })?.response?.data
              ?.message || 'Не вдалося перебудувати ORS';
          setDriverGeometryError(msg);
        }
      }

      const res = await api.get<{
        route_segment_paths?: MapRoadSegment[];
        route_path?: Array<{ lat: number; lng: number }>;
        geometry_ok?: boolean;
        geometry_source?: string | null;
        route_points?: RoutePoint[];
        fuel_stops_plan?: FuelStopsPlan | null;
        fuel_stops_source?: string;
      }>(`/routes/${routeId}/geometry`);

      let segs = normalizeRouteSegments(res.data.route_segment_paths);
      if (segs.length === 0 && Array.isArray(res.data.route_path) && res.data.route_path.length >= 2) {
        segs = pathToSingleSegment(res.data.route_path, res.data.geometry_source || 'route_path');
      }

      if (Array.isArray(res.data.route_points) && res.data.route_points.length > 0) {
        setDriverRoutePoints(res.data.route_points);
      }
      setDriverFuelStopsPlan(res.data.fuel_stops_plan ?? null);

      setDriverRouteSegments(segs);
      if (segs.length === 0) {
        setDriverGeometryError(
          'Немає лінії маршруту. Потрібні щонайменше 2 точки та ключ ORS на сервері. Натисніть «Оновити лінію».'
        );
      } else if (res.data.geometry_source === 'waypoints') {
        setDriverGeometryError(
          'Показано лінію за точками (ORS недоступний). Логіст може перезберегти маршрут з ORS.'
        );
      } else {
        setDriverGeometryError(null);
      }
    } catch {
      setDriverRouteSegments([]);
      setDriverGeometryError('Не вдалося завантажити геометрію маршруту');
    } finally {
      setDriverGeometryLoading(false);
    }
  }, []);

  const selectDriverRoute = React.useCallback(
    (routeId: number) => {
      setSelectedDriverRouteId(routeId);
      setDriverFuelStopsPlan(null);
      api.get<RoutePoint[]>(`/routes/${routeId}/points`).then((res) => {
        setDriverRoutePoints(res.data);
      });
      void loadDriverRouteGeometry(routeId);
    },
    [loadDriverRouteGeometry]
  );

  const driverNavPoints = useMemo(
    () =>
      driverRoutePoints
        .filter((p) => p.lat != null && p.lng != null)
        .map((p) => ({
          id: p.id,
          sequence_index: p.sequence_index,
          lat: Number(p.lat),
          lng: Number(p.lng),
          address: p.address,
          status: p.status,
        })),
    [driverRoutePoints]
  );

  // Подписка менеджера на запросы доступа
  useEffect(() => {
    if (auth.user?.role !== 'MANAGER') return;
    const socket = getSocket();
    if (!socket) return;

    const handler = (payload: { companyId: number; adminId: number }) => {
      setAccessRequest(payload);
    };

    socket.on('access_request', handler);
    return () => {
      socket.off('access_request', handler);
    };
  }, [auth.user]);

  useEffect(() => {
    companiesRef.current = companies;
  }, [companies]);

  // Подписка админа на ответы менеджера (socket)
  useEffect(() => {
    if (auth.user?.role !== 'ADMIN') return;
    const socket = getSocket();
    if (!socket) return;

    const handler = async (payload: { companyId: number; approved: boolean }) => {
      const cid = Number(payload.companyId);
      if (!payload.approved) {
        setPendingEnterCompanyId(null);
        pushToast({
          type: 'error',
          title: 'Доступ відхилено',
          description: 'Менеджер відхилив запит на вхід у компанію',
        });
        return;
      }
      const ok = await enterAdminCompanyView(cid);
      if (ok) {
        const name =
          companiesRef.current.find((c) => Number(c.id) === cid)?.name ?? 'компанія';
        pushToast({
          type: 'success',
          title: 'Доступ дозволено',
          description: `Відкрито «${name}»`,
        });
      }
    };

    socket.on('access_response', handler);
    return () => {
      socket.off('access_response', handler);
    };
  }, [auth.user, enterAdminCompanyView, pushToast]);

  // Резерв: polling, если socket-событие не дошло до админа
  useEffect(() => {
    if (
      auth.user?.role !== 'ADMIN' ||
      pendingEnterCompanyId == null ||
      impersonatedCompany != null
    ) {
      return;
    }

    const cid = pendingEnterCompanyId;
    const poll = async () => {
      try {
        const res = await api.get<{
          approved: boolean;
          denied: boolean;
          companyId: number | null;
        }>('/companies/admin-access/status');
        if (res.data.denied) {
          setPendingEnterCompanyId(null);
          pushToast({
            type: 'error',
            title: 'Доступ відхилено',
            description: 'Менеджер відхилив запит',
          });
          return;
        }
        if (res.data.approved && Number(res.data.companyId) === cid) {
          const ok = await enterAdminCompanyView(cid);
          if (ok) {
            const name =
              companiesRef.current.find((c) => Number(c.id) === cid)?.name ?? 'компанія';
            pushToast({
              type: 'success',
              title: 'Доступ дозволено',
              description: `Відкрито «${name}»`,
            });
          }
        }
      } catch (err: unknown) {
        const status = (err as { response?: { status?: number } })?.response?.status;
        if (status === 403 || status === 401) {
          setPendingEnterCompanyId(null);
          pushToast({
            type: 'error',
            title: 'Немає доступу',
            description:
              'Увійдіть під обліковим записом адміністратора (Вийти → вхід з email адміна).',
          });
        }
      }
    };

    void poll();
    const timer = window.setInterval(poll, 1500);
    return () => window.clearInterval(timer);
  }, [
    auth.user?.role,
    pendingEnterCompanyId,
    impersonatedCompany,
    enterAdminCompanyView,
    pushToast,
  ]);

  // Жёсткая синхронизация: нет ≥2 точек — линии на карте быть не должно (даже если пришёл поздний ответ API).
  const draftRoadSegmentPathsRef = useRef(draftRoadSegmentPaths);
  draftRoadSegmentPathsRef.current = draftRoadSegmentPaths;

  useEffect(() => {
    if (auth?.user?.role !== 'LOGIST') return;
    if (countValidDraftPoints(draftRoutePoints) < 2) {
      clearRouteMapGeometry();
      return;
    }
    if (draftGeometryFromOrsRef.current) {
      draftGeometryFromOrsRef.current = false;
      setDraftRoadSegmentPaths([]);
      setDraftRoadPath([]);
      setDraftRoadPolyline(null);
      lastDirectionsSignatureRef.current = '';
    }
  }, [auth?.user?.role, draftRoutePoints, clearRouteMapGeometry]);

  useEffect(() => {
    if (auth?.user?.role !== 'LOGIST') return;
    if (draftGeometryFromOrsRef.current) return;
    if (draftRoadSegmentPathsRef.current.length > 0) return;
    // Гасим предыдущий HTTP-запрос directions, чтобы старый ответ не перерисовал удалённые точки.
    if (directionsAbortRef.current) {
      directionsAbortRef.current.abort();
      directionsAbortRef.current = null;
    }
    // Любое изменение точек инвалидирует все предыдущие in-flight ответы directions.
    directionsRequestSeqRef.current += 1;
    const effectSeq = directionsRequestSeqRef.current;
    const pts = draftRoutePoints
      .map((p) => ({ lat: Number(p.lat), lng: Number(p.lng) }))
      .filter((p) => !Number.isNaN(p.lat) && !Number.isNaN(p.lng));
    if (pts.length < 2 || pts.length > 25) {
      clearRouteMapGeometry();
      return;
    }
    const signature = pts.map((p) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`).join('|');
    if (signature === lastDirectionsSignatureRef.current) {
      return;
    }
    // Важно: сразу чистим предыдущую геометрию, чтобы удалённые точки
    // мгновенно исчезали с карты, а не ждали ответ Directions.
    setDraftRoadPolyline(null);
    setDraftRoadPath([]);
    setDraftRoadPreviewLoading(true);
    const delayMs = directionsDelayMsRef.current;
    directionsDelayMsRef.current = 450;
    const timer = window.setTimeout(() => {
      if (draftGeometryFromOrsRef.current) return;
      const origin = pts[0];
      const dest = pts[pts.length - 1];
      const middle = pts.slice(1, -1);
      const currentSignature = signature;
      const requestSeq = effectSeq;
      const controller = new AbortController();
      directionsAbortRef.current = controller;
      api
        .get<{
          overview_polyline: string | null;
          route_path?: Array<{ lat: number; lng: number }>;
          distance_m?: number;
          duration_s?: number;
        }>('/maps/directions', {
          params: {
            origin_lat: origin.lat,
            origin_lng: origin.lng,
            dest_lat: dest.lat,
            dest_lng: dest.lng,
            waypoints: middle.map((p) => `${p.lat},${p.lng}`).join('|'),
            traffic: 0,
          },
          signal: controller.signal,
        })
        .then((res) => {
          if (draftGeometryFromOrsRef.current) return;
          if (requestSeq !== directionsRequestSeqRef.current) return;
          const livePts = draftRoutePointsRef.current
            .map((p) => ({ lat: Number(p.lat), lng: Number(p.lng) }))
            .filter((p) => !Number.isNaN(p.lat) && !Number.isNaN(p.lng));
          if (livePts.length < 2) return;

          lastDirectionsSignatureRef.current = currentSignature;
          const nextPolyline = res.data.overview_polyline || null;
          const nextPath = res.data.route_path || [];
          if (nextPath.length < 2) return;

          const dm = res.data.distance_m ?? null;
          const ds = res.data.duration_s ?? null;
          const veh =
            typeof selectedVehicleId === 'number'
              ? companyVehicles.find((v) => v.id === selectedVehicleId)
              : undefined;
          if (dm != null) {
            setDraftRoutePreview({
              distance_m: dm,
              duration_s: ds,
              fuel_liters_estimated: estimateFuelLiters(dm, veh?.avg_consumption_l_100km),
              source: 'google_preview',
            });
          }
          setDraftRoadSegmentPaths([]);
          setDraftRoadPolyline(nextPolyline);
          setDraftRoadPath(nextPath);
        })
        .catch((err: unknown) => {
          if ((err as { code?: string })?.code === 'ERR_CANCELED') return;
          clearRouteMapGeometry();
        })
        .finally(() => {
          if (directionsAbortRef.current === controller) {
            directionsAbortRef.current = null;
          }
          if (requestSeq === directionsRequestSeqRef.current) {
            setDraftRoadPreviewLoading(false);
          }
        });
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
      if (directionsAbortRef.current) {
        directionsAbortRef.current.abort();
        directionsAbortRef.current = null;
      }
      setDraftRoadPreviewLoading(false);
    };
  }, [auth?.user?.role, draftRoutePoints, selectedVehicleId, companyVehicles, clearRouteMapGeometry]);

  useEffect(() => {
    if (auth?.user?.role !== 'LOGIST') return;
    const pathForFuel =
      draftRoadPath.length >= 2
        ? draftRoadPath
        : draftRoadSegmentPaths.length > 0
          ? mergeSegmentPaths(draftRoadSegmentPaths)
          : [];
    if (countValidDraftPoints(draftRoutePoints) < 2 || pathForFuel.length < 2) {
      setFuelStopsPlan(null);
      setFuelStopsLoading(false);
      return;
    }
    const veh =
      typeof selectedVehicleId === 'number'
        ? companyVehicles.find((v) => v.id === selectedVehicleId)
        : undefined;
    const cons = veh?.avg_consumption_l_100km;
    if (!cons || Number(cons) <= 0) {
      setFuelStopsPlan(null);
      return;
    }
    if (selectedFuelBrandIds.length === 0) {
      setFuelStopsPlan(null);
      setFuelStopsLoading(false);
      return;
    }

    const timer = window.setTimeout(() => {
      if (fuelStopsAbortRef.current) {
        fuelStopsAbortRef.current.abort();
      }
      const controller = new AbortController();
      fuelStopsAbortRef.current = controller;
      setFuelStopsLoading(true);
      api
        .post<FuelStopsPlan>(
          '/maps/fuel-stops',
          {
            ...(draftRoadPolyline
              ? { overview_polyline: draftRoadPolyline }
              : { route_path: pathForFuel }),
            consumption_l_100km: Number(cons),
            vehicle_type: veh?.type,
            routing_vehicle_type: veh?.routing_vehicle_type,
            fuel_tank_liters: veh?.fuel_tank_liters ? Number(veh.fuel_tank_liters) : undefined,
            allowed_fuel_brands: selectedFuelBrandIds,
          },
          { signal: controller.signal }
        )
        .then((res) => setFuelStopsPlan(res.data))
        .catch((err: { code?: string }) => {
          if (err?.code !== 'ERR_CANCELED') setFuelStopsPlan(null);
        })
        .finally(() => {
          if (fuelStopsAbortRef.current === controller) {
            fuelStopsAbortRef.current = null;
            setFuelStopsLoading(false);
          }
        });
    }, 700);

    return () => {
      window.clearTimeout(timer);
      if (fuelStopsAbortRef.current) {
        fuelStopsAbortRef.current.abort();
        fuelStopsAbortRef.current = null;
      }
    };
  }, [
    auth?.user?.role,
    draftRoadPath,
    draftRoadSegmentPaths,
    draftRoadPolyline,
    draftRoutePoints,
    selectedVehicleId,
    companyVehicles,
    selectedFuelBrandIds,
  ]);

  const resetLogistRouteDraft = () => {
    setEditingRouteId(null);
    setRouteDraftName('');
    setRouteDraftDescription('');
    setSelectedVehicleId('');
    setSelectedDriverUserId('');
    setRouteOrderIds([]);
    setPlannedStartAt('');
    setDraftRoutePoints([]);
    setLogistMapClickAdd(true);
    clearRouteMapGeometry();
  };

  const refreshCompanyOrders = () => {
    api
      .get<Order[]>('/orders/company/mine')
      .then((res) => setCompanyOrders(res.data || []))
      .catch(() => {});
  };

  const refreshCompanyRoutes = () => {
    api
      .get<typeof companyRoutes>('/routes/company/mine')
      .then((res) => setCompanyRoutes(res.data || []))
      .catch(() => {});
  };

  const openEditVehicle = (v: Vehicle) => {
    setEditingVehicleId(v.id);
    setNewVehicleForm(vehicleToForm(v));
    setLogistModalView('add');
  };

  const openEditOrder = (o: Order) => {
    setEditingOrderId(o.id);
    setOrderForm({
      address: o.address || '',
      lat: String(o.lat),
      lng: String(o.lng),
      weight: String(o.weight),
      status: o.status || 'NEW',
    });
    setLogistModalView('editOrder');
  };

  const loadRouteForEdit = (routeId: number) => {
    api
      .get<{
        route: {
          name?: string | null;
          description?: string | null;
          status: string;
          vehicle_id: number;
          driver_user_id?: number | null;
          planned_start_at?: string | null;
        };
        points: Array<{
          order_id?: number | null;
          lat: number | string;
          lng: number | string;
          action_type?: string;
          cargo_delta_kg?: number;
          planned_arrival_time?: string | null;
          address?: string;
        }>;
      }>(`/routes/company/mine/${routeId}`)
      .then((res) => {
        const { route, points } = res.data;
        if (route.status !== 'PLANNED') {
          pushToast({
            type: 'error',
            title: 'Редагування недоступне',
            description: 'Можна змінювати лише маршрути в статусі PLANNED.',
          });
          return;
        }
        setEditingRouteId(routeId);
        setRouteDraftName(route.name?.trim() || '');
        setRouteDraftDescription(route.description?.trim() || '');
        setSelectedVehicleId(route.vehicle_id);
        setSelectedDriverUserId(route.driver_user_id ?? '');
        setPlannedStartAt(toDatetimeLocalValue(route.planned_start_at));
        setRouteOrderIds([]);
        setDraftRoutePoints(
          points.map((p) =>
            draftPointFromApi({
              order_id: p.order_id,
              address: p.address,
              lat: p.lat,
              lng: p.lng,
              action_type: p.action_type,
              cargo_delta_kg: p.cargo_delta_kg,
              planned_arrival_time: p.planned_arrival_time,
            })
          )
        );
        setLogistMapClickAdd(true);
        clearRouteMapGeometry();
        setLogistModalView('add');
      })
      .catch((err: { response?: { data?: { message?: string } } }) => {
        pushToast({
          type: 'error',
          title: err.response?.data?.message || 'Не вдалося завантажити маршрут',
        });
      });
  };

  const getRouteFormState = () => ({
    routeDraftName,
    routeDraftDescription,
    routeMaxCargoKg,
    selectedVehicleId,
    selectedDriverUserId,
    routeOrderIds,
    plannedStartAt,
    draftRoutePoints,
    logistMapClickAdd,
  });

  const refreshStoredRouteDraft = () => {
    if (!myCompany?.id) {
      setStoredRouteDraft(null);
      return;
    }
    setStoredRouteDraft(loadRouteOrderDraft(myCompany.id));
  };

  const applyStoredRouteDraft = (draft: StoredRouteOrderDraft) => {
    setRouteDraftName(draft.routeDraftName);
    setRouteDraftDescription(draft.routeDraftDescription);
    setRouteMaxCargoKg(draft.routeMaxCargoKg ?? '');
    setSelectedVehicleId(draft.selectedVehicleId);
    setSelectedDriverUserId(draft.selectedDriverUserId);
    setRouteOrderIds(draft.routeOrderIds);
    setPlannedStartAt(draft.plannedStartAt);
    setDraftRoutePoints(draft.draftRoutePoints.map(normalizeDraftRoutePoint));
    setLogistMapClickAdd(draft.logistMapClickAdd ?? true);
    clearRouteMapGeometry();
    directionsDelayMsRef.current = 450;
  };

  const executeOrdersNav = (action: 'closeModal' | 'goToList') => {
    if (action === 'closeModal') {
      setLogistModal(null);
      setLogistModalView('list');
    } else {
      setLogistModalView('list');
    }
    setEditingOrderId(null);
    setOrderForm({ ...emptyOrderForm });
    resetLogistRouteDraft();
    setPendingOrdersNav(null);
  };

  const requestOrdersNav = (action: 'closeModal' | 'goToList') => {
    if (logistModalView === 'add' && isRouteOrderDraftDirty(getRouteFormState())) {
      setPendingOrdersNav(action);
      return;
    }
    executeOrdersNav(action);
  };

  const handleSaveRouteDraftAndNav = () => {
    if (!myCompany?.id) {
      pushToast({ type: 'error', title: "Немає прив'язки до компанії" });
      setPendingOrdersNav(null);
      return;
    }
    const snapshot = buildRouteOrderDraftSnapshot(getRouteFormState());
    saveRouteOrderDraft(myCompany.id, snapshot);
    setStoredRouteDraft(snapshot);
    pushToast({ type: 'success', title: 'Чернетку збережено' });
    const action = pendingOrdersNav;
    if (action) executeOrdersNav(action);
    else setPendingOrdersNav(null);
  };

  useEffect(() => {
    if (logistModal === 'orders' && myCompany?.id) {
      refreshStoredRouteDraft();
    }
  }, [logistModal, myCompany?.id]);

  if (!auth) return null;

  const companyJoinCard = (
    <section className="card" style={{ gridColumn: '1 / -1', maxWidth: 520 }}>
      <h2>Вхід у компанію</h2>
      <p className="subtitle">
        Введіть назву та пароль компанії. Менеджеру буде надіслано запит на приєднання.
      </p>
      <form
        className="auth-form"
        onSubmit={(e) => {
          e.preventDefault();
          setJoinRequestError(null);
          api
            .post('/companies/join-request', {
              companyName: joinCompanyName,
              password: joinCompanyPassword,
            })
            .then((res) => {
              setMembershipRequests((prev) => [res.data, ...prev]);
              setJoinCompanyName('');
              setJoinCompanyPassword('');
            })
            .catch((err: unknown) => {
              setJoinRequestError(
                (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
                  'Не вдалося надіслати заявку'
              );
            });
        }}
      >
        <label>
          Назва компанії
          <input value={joinCompanyName} onChange={(e) => setJoinCompanyName(e.target.value)} required />
        </label>
        <label>
          Пароль компанії
          <input
            type="password"
            value={joinCompanyPassword}
            onChange={(e) => setJoinCompanyPassword(e.target.value)}
            required
          />
        </label>
        {joinRequestError && <div className="error-text">{joinRequestError}</div>}
        <button type="submit">Надіслати запит менеджеру</button>
      </form>

      <h3 style={{ marginTop: 18 }}>Мої заявки</h3>
      {membershipRequests.length === 0 ? (
        <div className="empty-state">Заявок поки немає.</div>
      ) : (
        <ul style={{ listStyle: 'none', padding: 0 }}>
          {membershipRequests.map((r) => (
            <li key={r.id} style={{ marginBottom: 8 }}>
              <strong>{r.company_name}</strong> · {r.requested_role} · {statusBadge(r.status)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  const toastUi = (
    <div className="toast-stack" aria-live="polite" aria-atomic="true">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.type}`}>
          <div className="toast-title">{t.title}</div>
          {t.description && <div className="toast-desc">{t.description}</div>}
        </div>
      ))}
    </div>
  );

  // ADMIN: панель компаний (без режима «вошёл в компанию»)
  if (auth.user?.role === 'ADMIN' && !impersonatedCompany) {
    const filteredCompanies = companies.filter((c) =>
      c.name.toLowerCase().includes(companySearch.toLowerCase())
    );
    const companiesWithManager = companies.filter((c) => !!c.owner_user_id).length;

    return (
      <div className="app-container admin-page">
        <header className="admin-header">
          <div className="admin-header-title">LCP</div>
          <div className="admin-header-actions">
            <span className="admin-header-user-email">{auth.user.email}</span>
            <button type="button" className="admin-logout-btn" onClick={auth.logout}>
              Вийти
            </button>
          </div>
        </header>

        <main className="admin-main">
          <div className="admin-main-inner">
            <section className="admin-kpi-grid">
              <div className="card admin-kpi-card">
                <div className="subtitle">Усього компаній</div>
                <div className="admin-kpi-value">{companies.length}</div>
              </div>
              <div className="card admin-kpi-card">
                <div className="subtitle">Із призначеним менеджером</div>
                <div className="admin-kpi-value">{companiesWithManager}</div>
              </div>
              <div className="card admin-kpi-card">
                <div className="subtitle">Відкритих тікетів</div>
                <div className="admin-kpi-value">{adminTickets.filter((t) => t.status !== 'CLOSED').length}</div>
              </div>
            </section>

            <div className="admin-main-header">
              <div>
                <h2>Компанії</h2>
              </div>
            </div>

            <div className="admin-search">
              <input
                type="text"
                placeholder="Пошук компанії за назвою..."
                value={companySearch}
                onChange={(e) => setCompanySearch(e.target.value)}
              />
            </div>

            <div className="admin-companies-list">
              {filteredCompanies.length === 0 ? (
                <div className="empty-state">За вашим фільтром компанії не знайдено.</div>
              ) : (
                filteredCompanies.map((company) => (
                  <div key={company.id} className="admin-company-card">
                    <div className="admin-company-head">
                      <div className="admin-company-name">{company.name}</div>
                      {company.owner_user_id ? statusBadge('MANAGER_OK') : statusBadge('MANAGER_MISSING')}
                    </div>
                    <div className="admin-company-meta">
                      Менеджер: {company.manager_name || '—'} ({company.manager_email || '—'}) ·
                      Створено: {new Date(company.created_at).toLocaleDateString()}
                    </div>
                    <button
                      className="btn-secondary"
                      type="button"
                      style={{ marginTop: 8, alignSelf: 'flex-start' }}
                      onClick={async () => {
                        if (!company.owner_user_id) {
                          pushToast({
                            type: 'error',
                            title: 'Не можна увійти',
                            description: 'У компанії не призначено менеджера',
                          });
                          return;
                        }
                        const cid = Number(company.id);
                        const mid = Number(company.owner_user_id);
                        setPendingEnterCompanyId(cid);
                        try {
                          await api.post('/companies/admin-access/request', {
                            companyId: cid,
                          });
                        } catch (err: unknown) {
                          setPendingEnterCompanyId(null);
                          const msg =
                            (err as { response?: { data?: { message?: string } } })?.response
                              ?.data?.message || 'Не вдалося надіслати запит';
                          pushToast({ type: 'error', title: 'Помилка', description: msg });
                          return;
                        }
                        const socket = getSocket();
                        if (socket) {
                          socket.emit('admin_enter_request', {
                            companyId: cid,
                            managerUserId: mid,
                          });
                        }
                        pushToast({
                          type: 'info',
                          title: 'Запит надіслано',
                          description:
                            'Очікуємо підтвердження менеджера. Вікно оновиться автоматично.',
                        });
                      }}
                    >
                      Увійти як менеджер
                    </button>
                  </div>
                ))
              )}
            </div>

            <section className="card" style={{ marginTop: 24 }}>
              <h2>Тікети підтримки</h2>
              {adminTickets.length === 0 ? (
                <div className="empty-state">Поки немає звернень від менеджерів.</div>
              ) : (
                <div className="tickets-list">
                  {adminTickets.map((t) => (
                    <div key={t.id} className="ticket-card">
                      <div className="ticket-header">
                        <span className="ticket-status">{statusBadge(t.status)}</span>
                        <span className="ticket-company">
                          {t.company_name || 'Без компанії'} ·{' '}
                          {t.manager_name || '—'} ({t.manager_email || '—'})
                        </span>
                      </div>
                      <h3 className="ticket-subject">{t.subject}</h3>
                      <p className="ticket-message">{t.message}</p>
                      {t.admin_reply && (
                        <div className="ticket-reply">
                          <strong>Відповідь адміністратора:</strong>
                          <div>{t.admin_reply}</div>
                        </div>
                      )}
                      <div className="ticket-footer">
                        <span className="ticket-date">
                          Створено: {new Date(t.created_at).toLocaleString()}
                        </span>
                        <div className="ticket-actions">
                          <button
                            className="btn-secondary"
                            type="button"
                            onClick={() => {
                              const reply = window.prompt('Відповідь на тікет:', t.admin_reply || '');
                              if (!reply) return;
                              api
                                .post<SupportTicket>(`/support/tickets/${t.id}/reply`, { reply })
                                .then((res) => {
                                  setAdminTickets((prev) =>
                                    prev.map((x) => (x.id === t.id ? res.data : x))
                                  );
                                });
                            }}
                          >
                            Відповісти
                          </button>
                          {t.status !== 'CLOSED' && (
                            <button
                              className="btn-danger"
                              type="button"
                              onClick={() => {
                                api
                                  .post<SupportTicket>(`/support/tickets/${t.id}/close`)
                                  .then((res) => {
                                    setAdminTickets((prev) =>
                                      prev.map((x) => (x.id === t.id ? res.data : x))
                                    );
                                  });
                              }}
                            >
                              Закрити
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </main>
        {toastUi}
      </div>
    );
  }

  if (auth.user?.role === 'LOGIST') {
    if (!myCompany) {
      return (
        <div className="app-container">
          <header className="top-bar">
            <div>
              <h1>Панель логіста</h1>
              <p className="subtitle">{auth.user?.email}</p>
            </div>
            <button onClick={auth.logout}>Вийти</button>
          </header>
          <main className="dashboard">
            {companyJoinCard}
          </main>
          {toastUi}
        </div>
      );
    }

    return (
      <div className="app-container">
        <header className="top-bar">
          <div>
            <h1>Панель логіста</h1>
            <p className="subtitle">
              {auth.user?.email} · Компанія: {myCompany.name}
            </p>
          </div>
          <button onClick={auth.logout}>Вийти</button>
        </header>
        <main className="dashboard">
          {companyAnalytics && companyAnalytics.company_id != null && (
            <section className="card" style={{ gridColumn: '1 / -1' }}>
              <h2>Зведення по компанії</h2>
              <p className="subtitle" style={{ marginBottom: 8 }}>
                Транспорт: {companyAnalytics.vehicles_total} · Водії: {companyAnalytics.drivers_total}
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
                <div>
                  <strong>Маршрути</strong>
                  <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                    {Object.entries(companyAnalytics.routes_by_status).map(([st, n]) => (
                      <li key={st}>
                        {st}: {n}
                      </li>
                    ))}
                    {Object.keys(companyAnalytics.routes_by_status).length === 0 && (
                      <li className="subtitle">немає даних</li>
                    )}
                  </ul>
                </div>
                <div>
                  <strong>Замовлення</strong>
                  <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                    {Object.entries(companyAnalytics.orders_by_status).map(([st, n]) => (
                      <li key={st}>
                        {st}: {n}
                      </li>
                    ))}
                    {Object.keys(companyAnalytics.orders_by_status).length === 0 && (
                      <li className="subtitle">немає даних</li>
                    )}
                  </ul>
                </div>
              </div>
            </section>
          )}

          <div className="logist-quick-actions" style={{ gridColumn: '1 / -1' }}>
            <button
              type="button"
              className="logist-quick-btn"
              onClick={() => {
                setLogistModalView('list');
                setLogistModal('vehicles');
              }}
            >
              Транспорт компанії
            </button>
            <button
              type="button"
              className="logist-quick-btn"
              onClick={() => {
                setLogistModalView('list');
                setLogistModal('orders');
              }}
            >
              Замовлення компанії
            </button>
          </div>

        </main>

        {logistModal === 'vehicles' && (
          <div
            className="modal-overlay"
            role="presentation"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setLogistModal(null);
                setLogistModalView('list');
              }
            }}
          >
            <div className="modal-panel" role="dialog" aria-modal="true" aria-labelledby="logist-vehicles-title">
              <div className="modal-panel-header">
                <h2 id="logist-vehicles-title">
                  {logistModalView === 'list'
                    ? 'Транспорт компанії'
                    : editingVehicleId
                      ? 'Редагувати транспорт'
                      : 'Додати транспорт'}
                </h2>
                <button
                  type="button"
                  className="modal-close-btn"
                  aria-label="Закрити"
                  onClick={() => {
                    setLogistModal(null);
                    setLogistModalView('list');
                  }}
                >
                  ×
                </button>
              </div>
              <div className="modal-panel-body">
                {logistModalView === 'list' ? (
                  <>
                    <div className="modal-panel-actions">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingVehicleId(null);
                          setNewVehicleForm({ ...emptyNewVehicleForm });
                          setLogistModalView('add');
                        }}
                      >
                        Додати транспорт
                      </button>
                    </div>
                    {companyVehicles.length === 0 ? (
                      <p className="empty-state">Транспорт поки не додано.</p>
                    ) : (
                      <CompanyVehiclesTable
                        vehicles={companyVehicles}
                        renderStatus={statusBadge}
                        onEdit={(v) => openEditVehicle(v as Vehicle)}
                      />
                    )}
                  </>
                ) : (
                  <>
                    <div className="modal-panel-actions">
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() => {
                          setEditingVehicleId(null);
                          setNewVehicleForm({ ...emptyNewVehicleForm });
                          setLogistModalView('list');
                        }}
                      >
                        ← До списку транспорту
                      </button>
                    </div>
                    <form
                      className="auth-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const payload = {
                          ...newVehicleForm,
                          plate_number: newVehicleForm.plate_number.trim(),
                          vehicle_category: newVehicleForm.type,
                          type: newVehicleForm.type,
                        };
                        const req = editingVehicleId
                          ? api.put(`/vehicles/company/mine/${editingVehicleId}`, payload)
                          : api.post('/vehicles/company/mine', payload);
                        req
                          .then((res) => {
                            if (editingVehicleId) {
                              setCompanyVehicles((prev) =>
                                prev.map((x) => (x.id === editingVehicleId ? res.data : x))
                              );
                              pushToast({ type: 'success', title: 'Транспорт оновлено' });
                            } else {
                              setCompanyVehicles((prev) => [res.data, ...prev]);
                              pushToast({ type: 'success', title: 'Транспорт додано' });
                            }
                            setEditingVehicleId(null);
                            setNewVehicleForm({ ...emptyNewVehicleForm });
                            setLogistModalView('list');
                          })
                          .catch((err: { response?: { data?: { message?: string }; status?: number } }) => {
                            pushToast({
                              type: 'error',
                              title:
                                err.response?.data?.message ||
                                (editingVehicleId
                                  ? 'Не вдалося оновити транспорт'
                                  : 'Не вдалося додати транспорт'),
                            });
                          });
                      }}
                    >
                      <input placeholder="Номер" value={newVehicleForm.plate_number} onChange={(e) => setNewVehicleForm((p) => ({ ...p, plate_number: e.target.value }))} required />
                      <input placeholder="Марка / модель" value={newVehicleForm.brand_model} onChange={(e) => setNewVehicleForm((p) => ({ ...p, brand_model: e.target.value }))} />
                      <select value={newVehicleForm.type} onChange={(e) => setNewVehicleForm((p) => ({ ...p, type: e.target.value }))} required>
                        {vehicleCategoryOptions.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                      <input placeholder="Г/п, кг" value={newVehicleForm.capacity_weight} onChange={(e) => setNewVehicleForm((p) => ({ ...p, capacity_weight: e.target.value }))} required />
                      <input placeholder="Маса порожнього, кг" value={newVehicleForm.empty_weight_kg} onChange={(e) => setNewVehicleForm((p) => ({ ...p, empty_weight_kg: e.target.value }))} />
                      <input placeholder="Висота, м" value={newVehicleForm.height} onChange={(e) => setNewVehicleForm((p) => ({ ...p, height: e.target.value }))} />
                      <input placeholder="Ширина, м" value={newVehicleForm.width} onChange={(e) => setNewVehicleForm((p) => ({ ...p, width: e.target.value }))} />
                      <input placeholder="Довжина, м" value={newVehicleForm.length} onChange={(e) => setNewVehicleForm((p) => ({ ...p, length: e.target.value }))} />
                      <input placeholder="Об'єм двигуна, л" value={newVehicleForm.engine_volume} onChange={(e) => setNewVehicleForm((p) => ({ ...p, engine_volume: e.target.value }))} />
                      <select value={newVehicleForm.fuel_type} onChange={(e) => setNewVehicleForm((p) => ({ ...p, fuel_type: e.target.value }))}>
                        <option value="diesel">diesel</option>
                        <option value="petrol">petrol</option>
                        <option value="lpg">lpg</option>
                        <option value="cng">cng</option>
                        <option value="electric">electric</option>
                      </select>
                      <input placeholder="Середня витрата, л/100км" value={newVehicleForm.avg_consumption_l_100km} onChange={(e) => setNewVehicleForm((p) => ({ ...p, avg_consumption_l_100km: e.target.value }))} />
                      <input placeholder="Об'єм паливного бака, л" value={newVehicleForm.fuel_tank_liters} onChange={(e) => setNewVehicleForm((p) => ({ ...p, fuel_tank_liters: e.target.value }))} />
                      <select
                        value={newVehicleForm.status}
                        onChange={(e) => setNewVehicleForm((p) => ({ ...p, status: e.target.value }))}
                      >
                        <option value="AVAILABLE">AVAILABLE</option>
                        <option value="ON_ROUTE">ON_ROUTE</option>
                        <option value="MAINTENANCE">MAINTENANCE</option>
                      </select>
                      <button type="submit">{editingVehicleId ? 'Зберегти' : 'Додати'}</button>
                    </form>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {logistModal === 'orders' && (
          <div
            className="modal-overlay"
            role="presentation"
            onClick={(e) => {
              if (e.target === e.currentTarget) requestOrdersNav('closeModal');
            }}
          >
            <div
              className={`modal-panel${logistModalView === 'add' ? ' modal-panel-wide' : ''}`}
              role="dialog"
              aria-modal="true"
              aria-labelledby="logist-orders-title"
            >
              <div className="modal-panel-header">
                <h2 id="logist-orders-title">
                  {logistModalView === 'list'
                    ? 'Замовлення компанії'
                    : logistModalView === 'editOrder'
                      ? 'Редагувати доставку'
                      : editingRouteId
                        ? 'Редагувати маршрут'
                        : 'Створити замовлення'}
                </h2>
                <button
                  type="button"
                  className="modal-close-btn"
                  aria-label="Закрити"
                  onClick={() => requestOrdersNav('closeModal')}
                >
                  ×
                </button>
              </div>
              <div className="modal-panel-body">
                {logistModalView === 'list' ? (
                  <>
                    {storedRouteDraft && (
                      <div className="route-draft-banner">
                        <p className="route-draft-banner-title">
                          Чернетка: {storedRouteDraft.routeDraftName.trim() || 'Без назви'}
                        </p>
                        <p className="subtitle" style={{ margin: 0 }}>
                          Збережено{' '}
                          {new Date(storedRouteDraft.updatedAt).toLocaleString('uk-UA', {
                            dateStyle: 'short',
                            timeStyle: 'short',
                          })}
                          {storedRouteDraft.draftRoutePoints.length > 0
                            ? ` · точок: ${storedRouteDraft.draftRoutePoints.length}`
                            : ''}
                        </p>
                        <div className="route-draft-banner-actions">
                          <button
                            type="button"
                            onClick={() => {
                              applyStoredRouteDraft(storedRouteDraft);
                              setLogistModalView('add');
                            }}
                          >
                            Продовжити чернетку
                          </button>
                          <button
                            type="button"
                            className="btn-ghost"
                            onClick={() => {
                              if (myCompany?.id) clearRouteOrderDraft(myCompany.id);
                              setStoredRouteDraft(null);
                              pushToast({ type: 'info', title: 'Чернетку видалено' });
                            }}
                          >
                            Видалити чернетку
                          </button>
                        </div>
                      </div>
                    )}
                    <div className="modal-panel-actions">
                      <button
                        type="button"
                        onClick={() => {
                          resetLogistRouteDraft();
                          setLogistModalView('add');
                        }}
                      >
                        Створити замовлення
                      </button>
                    </div>
                    <h3 style={{ marginTop: 16, marginBottom: 8, fontSize: '1rem' }}>Точки доставки</h3>
                    {companyOrders.length === 0 ? (
                      <p className="subtitle">Немає окремих точок доставки.</p>
                    ) : (
                      <ul className="modal-orders-list">
                        {companyOrders.map((o) => (
                          <li key={o.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                            <span>
                              <strong>#{o.id}</strong> {o.address} · {o.weight} кг · {statusBadge(o.status)}
                            </span>
                            <button type="button" className="btn-ghost" onClick={() => openEditOrder(o)}>
                              Змінити
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <h3 style={{ marginTop: 20, marginBottom: 8, fontSize: '1rem' }}>Маршрути</h3>
                    {companyRoutes.length === 0 ? (
                      <p className="subtitle">Маршрутів поки немає.</p>
                    ) : (
                      <ul className="modal-orders-list">
                        {companyRoutes.map((r) => (
                          <li key={r.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                            <span>
                              <strong>{r.name?.trim() || `#${r.id}`}</strong>
                              {' · '}
                              {statusBadge(r.status)}
                              {' · '}
                              {r.plate_number || '—'}
                              {' · '}
                              {r.driver_name || '—'}
                              {r.description?.trim() ? (
                                <span className="subtitle" style={{ display: 'block', marginTop: 4 }}>
                                  {r.description}
                                </span>
                              ) : null}
                            </span>
                            {r.status === 'PLANNED' ? (
                              <button type="button" className="btn-ghost" onClick={() => loadRouteForEdit(r.id)}>
                                Змінити
                              </button>
                            ) : (
                              <span className="subtitle">—</span>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                ) : logistModalView === 'editOrder' ? (
                  <>
                    <div className="modal-panel-actions">
                      <button type="button" className="btn-ghost" onClick={() => requestOrdersNav('goToList')}>
                        ← До списку
                      </button>
                    </div>
                    <form
                      className="auth-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const lat = Number(orderForm.lat);
                        const lng = Number(orderForm.lng);
                        const weight = Number(orderForm.weight);
                        if (!orderForm.address.trim() || Number.isNaN(lat) || Number.isNaN(lng) || Number.isNaN(weight)) {
                          pushToast({ type: 'error', title: 'Заповніть адресу, координати та вагу' });
                          return;
                        }
                        const payload = {
                          address: orderForm.address.trim(),
                          lat,
                          lng,
                          weight,
                          status: orderForm.status,
                        };
                        const savingId = editingOrderId;
                        const req = savingId
                          ? api.put(`/orders/company/mine/${savingId}`, payload)
                          : api.post('/orders/company/mine', payload);
                        req
                          .then(() => {
                            refreshCompanyOrders();
                            setEditingOrderId(null);
                            setOrderForm({ ...emptyOrderForm });
                            setLogistModalView('list');
                            pushToast({
                              type: 'success',
                              title: savingId ? 'Доставку оновлено' : 'Доставку додано',
                            });
                          })
                          .catch((err: { response?: { data?: { message?: string } } }) => {
                            pushToast({
                              type: 'error',
                              title: err.response?.data?.message || 'Не вдалося зберегти',
                            });
                          });
                      }}
                    >
                      <input
                        placeholder="Адреса"
                        value={orderForm.address}
                        onChange={(e) => setOrderForm((p) => ({ ...p, address: e.target.value }))}
                        required
                      />
                      <input
                        placeholder="Широта"
                        value={orderForm.lat}
                        onChange={(e) => setOrderForm((p) => ({ ...p, lat: e.target.value }))}
                        required
                      />
                      <input
                        placeholder="Довгота"
                        value={orderForm.lng}
                        onChange={(e) => setOrderForm((p) => ({ ...p, lng: e.target.value }))}
                        required
                      />
                      <input
                        placeholder="Вага, кг"
                        value={orderForm.weight}
                        onChange={(e) => setOrderForm((p) => ({ ...p, weight: e.target.value }))}
                        required
                      />
                      <select
                        value={orderForm.status}
                        onChange={(e) => setOrderForm((p) => ({ ...p, status: e.target.value }))}
                      >
                        <option value="NEW">NEW</option>
                        <option value="ASSIGNED">ASSIGNED</option>
                        <option value="IN_PROGRESS">IN_PROGRESS</option>
                        <option value="DELIVERED">DELIVERED</option>
                        <option value="CANCELLED">CANCELLED</option>
                      </select>
                      <button type="submit">{editingOrderId ? 'Зберегти' : 'Додати'}</button>
                    </form>
                  </>
                ) : (
                  <>
                    <div className="modal-panel-actions">
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() => requestOrdersNav('goToList')}
                      >
                        ← До списку замовлень
                      </button>
                    </div>
                    <LogistRouteConstructor
                      routeDraftName={routeDraftName}
                      setRouteDraftName={setRouteDraftName}
                      routeDraftDescription={routeDraftDescription}
                      setRouteDraftDescription={setRouteDraftDescription}
                      routeMaxCargoKg={routeMaxCargoKg}
                      setRouteMaxCargoKg={setRouteMaxCargoKg}
                      companyVehicles={companyVehicles}
                      renderStatusBadge={statusBadge}
                      companyDrivers={companyDrivers}
                      companyOrders={companyOrders}
                      selectedVehicleId={selectedVehicleId}
                      setSelectedVehicleId={setSelectedVehicleId}
                      selectedDriverUserId={selectedDriverUserId}
                      setSelectedDriverUserId={setSelectedDriverUserId}
                      routeOrderIds={routeOrderIds}
                      setRouteOrderIds={setRouteOrderIds}
                      plannedStartAt={plannedStartAt}
                      setPlannedStartAt={setPlannedStartAt}
                      draftRoutePoints={draftRoutePoints}
                      setDraftRoutePoints={setDraftRoutePoints}
                      logistMapClickAdd={logistMapClickAdd}
                      setLogistMapClickAdd={setLogistMapClickAdd}
                      optimizeDraftLoading={optimizeDraftLoading}
                      setOptimizeDraftLoading={setOptimizeDraftLoading}
                      draftRoadPath={draftRoadPath}
                      draftRoadPreviewLoading={draftRoadPreviewLoading}
                      draftRoutePreview={draftRoutePreview}
                      setDraftRoutePreview={setDraftRoutePreview}
                      fuelStopsPlan={fuelStopsPlan}
                      fuelStopsLoading={fuelStopsLoading}
                      selectedFuelBrandIds={selectedFuelBrandIds}
                      setSelectedFuelBrandIds={setSelectedFuelBrandIds}
                      draftRoadSegmentPaths={draftRoadSegmentPaths}
                      setDraftRoadPolyline={setDraftRoadPolyline}
                      setDraftRoadPath={setDraftRoadPath}
                      setDraftRoadSegmentPaths={setDraftRoadSegmentPaths}
                      directionsDelayMsRef={directionsDelayMsRef}
                      lastDirectionsSignatureRef={lastDirectionsSignatureRef}
                      directionsRequestSeqRef={directionsRequestSeqRef}
                      directionsAbortRef={directionsAbortRef}
                      onClearRouteGeometry={clearRouteMapGeometry}
                      onPrepareOrsRoute={prepareDraftGeometryForOrs}
                      onOrsRouteApplied={lockDraftGeometryFromOrs}
                      onOrsRouteFailed={releaseDraftGeometryFromOrs}
                      editingRouteId={editingRouteId}
                      pushToast={pushToast}
                      onCreated={() => {
                        refreshCompanyRoutes();
                        refreshCompanyOrders();
                        if (myCompany?.id) clearRouteOrderDraft(myCompany.id);
                        setStoredRouteDraft(null);
                        resetLogistRouteDraft();
                        setLogistModalView('list');
                      }}
                    />
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {pendingOrdersNav && (
          <UnsavedRouteDraftDialog
            onContinueEditing={() => setPendingOrdersNav(null)}
            onDiscard={() => {
              const action = pendingOrdersNav;
              if (action) executeOrdersNav(action);
            }}
            onSaveDraft={handleSaveRouteDraftAndNav}
          />
        )}

        {toastUi}
      </div>
    );
  }

  if (auth.user?.role === 'DRIVER') {
    if (!myCompany) {
      return (
        <div className="app-container">
          <header className="top-bar">
            <div>
              <h1>Панель водія</h1>
              <p className="subtitle">{auth.user?.email}</p>
            </div>
            <button onClick={auth.logout}>Вийти</button>
          </header>
          <main className="dashboard">
            {companyJoinCard}
          </main>
          {toastUi}
        </div>
      );
    }

    return (
      <div className="app-container">
        <header className="top-bar">
          <div>
            <h1>Панель водія</h1>
            <p className="subtitle">
              {auth.user?.email} · Компанія: {myCompany.name}
            </p>
          </div>
          <button onClick={auth.logout}>Вийти</button>
        </header>
        <main className="dashboard">
          <section className="card">
            <h2>Мої маршрути</h2>
            <ul style={{ listStyle: 'none', padding: 0 }}>
              {driverRoutes.map((r) => (
                <li key={r.id} style={{ marginBottom: 8 }}>
                  <button
                    className="btn-ghost"
                    type="button"
                    onClick={() => selectDriverRoute(r.id)}
                  >
                    <strong>#{r.id}</strong> · {statusBadge(r.status)} · {r.plate_number || '—'}
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <section className="card">
            <h2>Навігація за маршрутом</h2>
            {!selectedDriverRouteId ? (
              <div className="empty-state">Оберіть маршрут ліворуч.</div>
            ) : (
              <DriverRouteNavigation
                routeId={selectedDriverRouteId}
                routeStatus={
                  driverRoutes.find((r) => r.id === selectedDriverRouteId)?.status || 'PLANNED'
                }
                points={driverNavPoints}
                segments={driverRouteSegments}
                geometryLoading={driverGeometryLoading}
                geometryError={driverGeometryError}
                fuelStopsPlan={driverFuelStopsPlan}
                onStartRoute={async () => {
                  try {
                    await api.post(`/routes/${selectedDriverRouteId}/status`, {
                      status: 'IN_PROGRESS',
                    });
                    setDriverRoutes((prev) =>
                      prev.map((r) =>
                        r.id === selectedDriverRouteId ? { ...r, status: 'IN_PROGRESS' } : r
                      )
                    );
                    pushToast({
                      type: 'success',
                      title: 'Маршрут розпочато',
                      description: 'Слідуйте кольоровій лінії на карті',
                    });
                  } catch (err: unknown) {
                    const msg =
                      (err as { response?: { data?: { message?: string } } })?.response?.data
                        ?.message || 'Не вдалося розпочати маршрут';
                    pushToast({ type: 'error', title: msg });
                    throw err;
                  }
                }}
                onCompleteRoute={async () => {
                  try {
                    await api.post(`/routes/${selectedDriverRouteId}/status`, {
                      status: 'COMPLETED',
                    });
                    setDriverRoutes((prev) =>
                      prev.map((r) =>
                        r.id === selectedDriverRouteId ? { ...r, status: 'COMPLETED' } : r
                      )
                    );
                    pushToast({ type: 'success', title: 'Маршрут завершено' });
                  } catch {
                    pushToast({ type: 'error', title: 'Не вдалося завершити маршрут' });
                    throw new Error('complete failed');
                  }
                }}
              />
            )}
          </section>
        </main>
        {toastUi}
      </div>
    );
  }

  // MANAGER или админ в режиме просмотра компании
  if (auth.user?.role === 'MANAGER' || (auth.user?.role === 'ADMIN' && impersonatedCompany)) {
    const selectedCompany = selectedCompanyId
      ? managerCompanies.find((c) => c.id === selectedCompanyId)
      : null;
    const pendingJoinRequests = selectedCompanyId
      ? managerJoinRequests.filter((r) => r.company_id === selectedCompanyId)
      : managerJoinRequests;

    const accessCompany =
      accessRequest &&
      (managerCompanies.find((c) => c.id === accessRequest.companyId) || managerCompany);

    const accessRequestSection =
      accessRequest && accessCompany ? (
        <section className="card" style={{ gridColumn: '1 / -1', marginTop: 16 }}>
          <h3>Запит від адміністратора</h3>
          <p className="subtitle">
            Адміністратор хоче увійти в компанію «{accessCompany.name}».
          </p>
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button
              type="button"
              onClick={async () => {
                if (!accessRequest) return;
                const adminId = Number(accessRequest.adminId);
                const companyId = Number(accessRequest.companyId);
                try {
                  await api.post('/companies/admin-access/decision', {
                    adminId,
                    companyId,
                    approved: true,
                  });
                } catch (err: unknown) {
                  const msg =
                    (err as { response?: { data?: { message?: string } } })?.response?.data
                      ?.message || 'Не вдалося підтвердити';
                  pushToast({ type: 'error', title: 'Помилка', description: msg });
                  return;
                }
                const socket = getSocket();
                if (socket) {
                  socket.emit('manager_decision', {
                    adminId,
                    companyId,
                    approved: true,
                  });
                }
                setAccessRequest(null);
                pushToast({ type: 'success', title: 'Доступ адміністратору дозволено' });
              }}
            >
              Дозволити
            </button>
            <button
              type="button"
              onClick={async () => {
                if (!accessRequest) return;
                const adminId = Number(accessRequest.adminId);
                const companyId = Number(accessRequest.companyId);
                try {
                  await api.post('/companies/admin-access/decision', {
                    adminId,
                    companyId,
                    approved: false,
                  });
                } catch {
                  /* ignore */
                }
                const socket = getSocket();
                if (socket) {
                  socket.emit('manager_decision', {
                    adminId,
                    companyId,
                    approved: false,
                  });
                }
                setAccessRequest(null);
              }}
            >
              Відхилити
            </button>
          </div>
        </section>
      ) : null;

    if (managerCompanies.length > 0 && !selectedCompany && !showManagerCreateForm) {
      return (
        <div className="app-container">
          <header className="top-bar">
            <div>
              <h1>Мої компанії</h1>
              <p className="subtitle">
                {auth.user?.email} · Менеджер
              </p>
            </div>
            <button onClick={auth.logout}>Вийти</button>
          </header>
          <main className="dashboard" style={{ gridTemplateColumns: '1fr', maxWidth: 720 }}>
            <section className="card" style={{ gridColumn: '1 / -1' }}>
              <h2>Створені компанії</h2>
              <p className="subtitle" style={{ marginBottom: 16 }}>
                Оберіть компанію для входу в панель керування або створіть нову.
              </p>
              <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                {managerCompanies.map((c) => (
                  <li
                    key={c.id}
                    style={{
                      padding: '14px 16px',
                      marginBottom: 10,
                      background: 'rgba(30, 41, 59, 0.8)',
                      borderRadius: 12,
                      border: '1px solid rgba(71, 85, 105, 0.6)',
                      cursor: 'pointer',
                    }}
                    onClick={() => {
                      setSelectedCompanyId(c.id);
                      setManagerCompany(c);
                      api.post('/companies/select', { companyId: c.id }).catch(() => {});
                    }}
                  >
                    <strong>{c.name}</strong>
                    <span className="subtitle" style={{ display: 'block', marginTop: 4 }}>
                      Створено {new Date(c.created_at).toLocaleDateString()}
                    </span>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                style={{ marginTop: 16 }}
                onClick={() => setShowManagerCreateForm(true)}
              >
                Створити компанію
              </button>
            </section>
            <section className="card" style={{ gridColumn: '1 / -1' }}>
              <h2>Заявки на вступ співробітників</h2>
              {pendingJoinRequests.length === 0 ? (
                <p className="subtitle">Нових заявок немає.</p>
              ) : (
                <ul style={{ listStyle: 'none', padding: 0 }}>
                  {pendingJoinRequests.map((r) => (
                    <li key={r.id} style={{ marginBottom: 12, display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                      <div>
                        <strong>{r.user_full_name || r.user_email}</strong> · {r.requested_role} · {r.company_name}
                      </div>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button
                          type="button"
                          onClick={() => {
                            api.post(`/companies/join-requests/${r.id}/decision`, { approve: true }).then(() => {
                              setManagerJoinRequests((prev) => prev.filter((x) => x.id !== r.id));
                            });
                          }}
                        >
                          Схвалити
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            api.post(`/companies/join-requests/${r.id}/decision`, { approve: false }).then(() => {
                              setManagerJoinRequests((prev) => prev.filter((x) => x.id !== r.id));
                            });
                          }}
                        >
                          Відхилити
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            {accessRequestSection}
          </main>
          {toastUi}
        </div>
      );
    }

    if (showManagerCreateForm) {
      return (
        <div className="app-container">
          <header className="top-bar">
            <div>
              <h1>Створення компанії</h1>
              <p className="subtitle">{auth.user?.email}</p>
            </div>
            <button onClick={auth.logout}>Вийти</button>
          </header>
          <main className="dashboard">
            <section className="card" style={{ gridColumn: '1 / -1', maxWidth: 480 }}>
              <h2>Нова компанія</h2>
              <p className="subtitle">
                Назва та пароль для підключення логістів і водіїв.
              </p>
              <form
                className="auth-form"
                style={{ marginTop: 12 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  setManagerError(null);
                  api
                    .post<Company>('/companies', {
                      name: managerCompanyName,
                      password: managerCompanyPassword,
                    })
                    .then((res) => {
                      setManagerCompanies((prev) => [res.data, ...prev]);
                      setManagerCompany(res.data);
                      setSelectedCompanyId(res.data.id);
                      setManagerCompanyName('');
                      setManagerCompanyPassword('');
                      setShowManagerCreateForm(false);
                      api.post('/companies/select', { companyId: res.data.id }).catch(() => {});
                    })
                    .catch((err: unknown) => {
                      setManagerError((err as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Помилка створення компанії');
                    });
                }}
              >
                <label>
                  Назва компанії
                  <input
                    type="text"
                    value={managerCompanyName}
                    onChange={(e) => setManagerCompanyName(e.target.value)}
                    required
                  />
                </label>
                <label>
                  Пароль доступу до компанії
                  <input
                    type="password"
                    value={managerCompanyPassword}
                    onChange={(e) => setManagerCompanyPassword(e.target.value)}
                    required
                  />
                </label>
                {managerError && <div className="error-text">{managerError}</div>}
                <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                  <button type="submit">Створити компанію</button>
                  <button type="button" onClick={() => setShowManagerCreateForm(false)}>
                    Скасувати
                  </button>
                </div>
              </form>
            </section>
            {accessRequestSection}
          </main>
          {toastUi}
        </div>
      );
    }

    if (managerCompany && selectedCompany) {
      return (
        <div className="app-container">
          <header className="top-bar">
            <div>
              <h1>{auth.user?.role === 'ADMIN' ? 'Компанія (адміністратор)' : 'Компанія менеджера'}</h1>
              <p className="subtitle">
                {auth.user?.role === 'ADMIN'
                  ? `${auth.user?.email} · перегляд як менеджер · ${managerCompany.name}`
                  : `${auth.user?.email} · ${managerCompany.name}`}
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                onClick={() => {
                  if (auth.user?.role === 'ADMIN') {
                    void leaveAdminCompanyView();
                  } else {
                    setSelectedCompanyId(null);
                    setManagerCompany(null);
                  }
                }}
              >
                {auth.user?.role === 'ADMIN' ? 'До панелі адміністратора' : 'До списку компаній'}
              </button>
              <button onClick={auth.logout}>Вийти</button>
            </div>
          </header>

          <main className="dashboard" style={{ gridTemplateColumns: '1fr' }}>
            <section className="card">
              <h2>{managerCompany.name}</h2>
              <p className="subtitle">
                Компанію створено {new Date(managerCompany.created_at).toLocaleDateString()}.
              </p>
              {companyAnalytics && companyAnalytics.company_id != null && (
                <p className="subtitle" style={{ marginTop: 8 }}>
                  Зведення: транспорт {companyAnalytics.vehicles_total}, водії {companyAnalytics.drivers_total}
                  {Object.keys(companyAnalytics.routes_by_status).length > 0 && (
                    <>
                      {' '}
                      · маршрути:{' '}
                      {Object.entries(companyAnalytics.routes_by_status)
                        .map(([k, v]) => `${k} ${v}`)
                        .join(', ')}
                    </>
                  )}
                </p>
              )}

              <div className="manager-tabs">
                <button
                  className={activeTab === 'transport' ? 'tab tab-active' : 'tab'}
                  onClick={() => setActiveTab('transport')}
                >
                  Транспорт
                </button>
                <button
                  className={activeTab === 'routes' ? 'tab tab-active' : 'tab'}
                  onClick={() => setActiveTab('routes')}
                >
                  Маршрути
                </button>
                <button
                  className={activeTab === 'users' ? 'tab tab-active' : 'tab'}
                  onClick={() => setActiveTab('users')}
                >
                  Співробітники
                </button>
                <button
                  className={activeTab === 'support' ? 'tab tab-active' : 'tab'}
                  onClick={() => setActiveTab('support')}
                >
                  Підтримка
                </button>
              </div>

              {activeTab === 'transport' && (
                <div className="tab-body">
                  {companyVehicles.length === 0 ? (
                    <p className="subtitle">У компанії поки немає транспорту.</p>
                  ) : (
                    <ManagerVehiclesPanel
                      vehicles={companyVehicles}
                      renderStatus={statusBadge}
                      onVehicleUpdated={() => {
                        api
                          .get<Vehicle[]>('/vehicles/company/mine')
                          .then((res) => setCompanyVehicles(res.data || []))
                          .catch(() => {});
                      }}
                    />
                  )}
                </div>
              )}

              {activeTab === 'routes' && (
                <div className="tab-body">
                  {companyRoutes.length === 0 ? (
                    <p className="subtitle">У компанії поки немає маршрутів.</p>
                  ) : (
                    <table>
                      <thead>
                        <tr>
                          <th>ID</th>
                          <th>Статус</th>
                          <th>Транспорт</th>
                          <th>Водій</th>
                          <th>Відстань, км</th>
                          <th>Час, хв</th>
                          <th>Створено</th>
                        </tr>
                      </thead>
                      <tbody>
                        {companyRoutes.map((r) => (
                          <tr key={r.id}>
                            <td>{r.id}</td>
                            <td>{statusBadge(r.status)}</td>
                            <td>{r.plate_number || '—'}</td>
                            <td>{r.driver_name?.trim() || '—'}</td>
                            <td>{r.total_distance ?? '—'}</td>
                            <td>{r.total_time ?? '—'}</td>
                            <td>{new Date(r.created_at).toLocaleDateString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}

              {activeTab === 'users' && (
                <div className="tab-body">
                  <ManagerEmployeesPanel
                    logists={companyLogists}
                    drivers={companyDrivers}
                    onUpdated={() => {
                      api
                        .get<{ logist: CompanyUser[]; driver: CompanyUser[] }>('/company-users/mine')
                        .then((res) => {
                          setCompanyLogists(res.data?.logist || []);
                          setCompanyDrivers(res.data?.driver || []);
                        })
                        .catch(() => {});
                    }}
                  />
                </div>
              )}

              {activeTab === 'support' && (
                <div className="tab-body">
                  <h3>Створити звернення</h3>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!newTicketSubject || !newTicketMessage) return;
                      api
                        .post<SupportTicket>('/support/tickets', {
                          subject: newTicketSubject,
                          message: newTicketMessage,
                        })
                        .then((res) => {
                          setManagerTickets((prev) => [res.data, ...prev]);
                          setNewTicketSubject('');
                          setNewTicketMessage('');
                        });
                    }}
                    style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 24 }}
                  >
                    <input
                      type="text"
                      placeholder="Тема звернення"
                      value={newTicketSubject}
                      onChange={(e) => setNewTicketSubject(e.target.value)}
                      required
                    />
                    <textarea
                      placeholder="Опишіть проблему або питання"
                      value={newTicketMessage}
                      onChange={(e) => setNewTicketMessage(e.target.value)}
                      rows={4}
                      required
                    />
                    <button type="submit">Надіслати в підтримку</button>
                  </form>

                  <h3>Мої звернення</h3>
                  {managerTickets.length === 0 ? (
                    <p className="subtitle">Ви ще не створювали тікети в підтримку.</p>
                  ) : (
                    <div className="tickets-list">
                      {managerTickets.map((t) => (
                        <div key={t.id} className="ticket-card">
                          <div className="ticket-header">
                            <span className="ticket-status">{t.status}</span>
                            <span className="ticket-date">
                              {new Date(t.created_at).toLocaleString()}
                            </span>
                          </div>
                          <h3 className="ticket-subject">{t.subject}</h3>
                          <p className="ticket-message">{t.message}</p>
                          {t.admin_reply && (
                            <div className="ticket-reply">
                              <strong>Відповідь адміністратора:</strong>
                              <div>{t.admin_reply}</div>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>

            <section className="card">
              <h2>Заявки на вступ співробітників</h2>
              {pendingJoinRequests.length === 0 ? (
                <p className="subtitle">Нових заявок немає.</p>
              ) : (
                <ul style={{ listStyle: 'none', padding: 0 }}>
                  {pendingJoinRequests.map((r) => (
                    <li key={r.id} style={{ marginBottom: 12, display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                      <div>
                        <strong>{r.user_full_name || r.user_email}</strong> · {r.requested_role}
                      </div>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button
                          type="button"
                          onClick={() => {
                            api.post(`/companies/join-requests/${r.id}/decision`, { approve: true }).then(() => {
                              setManagerJoinRequests((prev) => prev.filter((x) => x.id !== r.id));
                            });
                          }}
                        >
                          Схвалити
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            api.post(`/companies/join-requests/${r.id}/decision`, { approve: false }).then(() => {
                              setManagerJoinRequests((prev) => prev.filter((x) => x.id !== r.id));
                            });
                          }}
                        >
                          Відхилити
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {accessRequestSection}
          </main>
          {toastUi}
        </div>
      );
    }

    // Нет ни одной компании — только форма создания
    return (
      <div className="app-container">
        <header className="top-bar">
          <div>
            <h1>Компанія менеджера</h1>
            <p className="subtitle">
              Користувач: {auth.user?.email} ({auth.user?.role})
            </p>
          </div>
          <button onClick={auth.logout}>Вийти</button>
        </header>
        <main className="dashboard">
          <section className="card" style={{ gridColumn: '1 / -1', maxWidth: 480 }}>
            <h2>Створення компанії</h2>
            <p className="subtitle">
              Введіть назву компанії та пароль для підключення логістів і водіїв.
            </p>
            <form
              className="auth-form"
              style={{ marginTop: 12 }}
              onSubmit={(e) => {
                e.preventDefault();
                setManagerError(null);
                api
                  .post<Company>('/companies', {
                    name: managerCompanyName,
                    password: managerCompanyPassword,
                  })
                  .then((res) => {
                    setManagerCompanies((prev) => [res.data, ...prev]);
                    setManagerCompany(res.data);
                    setSelectedCompanyId(res.data.id);
                    setManagerCompanyName('');
                    setManagerCompanyPassword('');
                    api.post('/companies/select', { companyId: res.data.id }).catch(() => {});
                  })
                  .catch((err: unknown) => {
                    setManagerError((err as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Помилка створення компанії');
                  });
              }}
            >
              <label>
                Назва компанії
                <input
                  type="text"
                  value={managerCompanyName}
                  onChange={(e) => setManagerCompanyName(e.target.value)}
                  required
                />
              </label>
              <label>
                Пароль доступу до компанії
                <input
                  type="password"
                  value={managerCompanyPassword}
                  onChange={(e) => setManagerCompanyPassword(e.target.value)}
                  required
                />
              </label>
              {managerError && <div className="error-text">{managerError}</div>}
              <button type="submit">Створити компанію</button>
            </form>
          </section>
          {accessRequestSection}
        </main>
        {toastUi}
      </div>
    );
  }

  // Остальные роли: текущий дашборд
  return (
    <div className="app-container">
      <header className="top-bar">
        <div>
          <h1>Логістична панель</h1>
          <p className="subtitle">
            Користувач: {auth.user?.email} ({auth.user?.role})
          </p>
        </div>
        <button onClick={auth.logout}>Вийти</button>
      </header>

      <main className="dashboard">
        <section className="card">
          <h2>Транспорт</h2>
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Номер</th>
                <th>Марка</th>
                <th>Тип</th>
                <th>Статус</th>
              </tr>
            </thead>
            <tbody>
              {vehicles.map((v) => (
                <tr key={v.id}>
                  <td>{v.id}</td>
                  <td>{v.plate_number}</td>
                  <td>{v.brand_model?.trim() || '—'}</td>
                  <td>{v.type}</td>
                  <td>{statusBadge(v.status)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="card">
          <h2>Замовлення</h2>
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Адреса</th>
                <th>Вага</th>
                <th>Статус</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id}>
                  <td>{o.id}</td>
                  <td>{o.address}</td>
                  <td>{o.weight}</td>
                  <td>{o.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ marginTop: 16 }}>
            <MapView orders={orders} />
          </div>
        </section>
      </main>
    </div>
  );
};

export default DashboardPage;
