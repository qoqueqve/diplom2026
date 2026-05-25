import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import api from '../api';
import {
  formatServiceDateForInput,
  formatSystemStatsBlock,
  type VehicleSystemStats,
} from '../utils/vehicleSystemStats';

export type ManagerVehicleRow = {
  id: number;
  plate_number: string;
  type: string;
  brand_model?: string | null;
  status: string;
};

type VehicleDetailsPayload = {
  vehicle: Record<string, unknown>;
  system_stats?: VehicleSystemStats;
};

type RegistryForm = {
  manual_odometer_km: string;
  manual_fuel_liters: string;
  last_service_at: string;
  last_service_note: string;
  admin_notes: string;
};

const emptyRegistry: RegistryForm = {
  manual_odometer_km: '',
  manual_fuel_liters: '',
  last_service_at: '',
  last_service_note: '',
  admin_notes: '',
};

function fmtNum(v: unknown, digits = 2): string {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('uk-UA', { maximumFractionDigits: digits });
}

function vehicleFieldRows(v: Record<string, unknown>): { label: string; value: string }[] {
  const cat = v.vehicle_category || v.type;
  return [
    { label: 'Держномер', value: String(v.plate_number ?? '—') },
    { label: 'Марка / модель', value: String(v.brand_model || '—') },
    { label: 'Категорія', value: String(cat ?? '—') },
    { label: 'Вантажопідйомність, кг', value: fmtNum(v.payload_kg ?? v.capacity_weight, 0) },
    { label: 'Маса порожнього, кг', value: fmtNum(v.empty_weight_kg, 0) },
    { label: 'Висота, м', value: fmtNum(v.height_m ?? v.height) },
    { label: 'Ширина, м', value: fmtNum(v.width_m ?? v.width) },
    { label: 'Довжина, м', value: fmtNum(v.length_m ?? v.length) },
    { label: "Об'єм двигуна, л", value: fmtNum(v.engine_volume) },
    { label: 'Паливо', value: String(v.fuel_type || '—') },
    { label: 'Витрата, л/100 км', value: fmtNum(v.avg_consumption_l_100km, 1) },
    { label: 'Бак, л', value: fmtNum(v.fuel_tank_liters, 0) },
    { label: 'Статус', value: String(v.status ?? '—') },
  ];
}

type ManagerVehiclesPanelProps = {
  vehicles: ManagerVehicleRow[];
  renderStatus: (status: string) => React.ReactNode;
  onVehicleUpdated?: () => void;
};

const ManagerVehiclesPanel: React.FC<ManagerVehiclesPanelProps> = ({
  vehicles,
  renderStatus,
  onVehicleUpdated,
}) => {
  const [detailsId, setDetailsId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<VehicleDetailsPayload | null>(null);
  const [registry, setRegistry] = useState<RegistryForm>({ ...emptyRegistry });

  const loadDetails = useCallback(async (id: number) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<VehicleDetailsPayload>(`/vehicles/${id}/details`);
      setDetails(res.data);
      const v = res.data.vehicle;
      setRegistry({
        manual_odometer_km:
          v.manual_odometer_km != null ? String(v.manual_odometer_km) : '',
        manual_fuel_liters:
          v.manual_fuel_liters != null ? String(v.manual_fuel_liters) : '',
        last_service_at: formatServiceDateForInput(v.last_service_at),
        last_service_note: String(v.last_service_note || ''),
        admin_notes: String(v.admin_notes || ''),
      });
    } catch {
      setError('Не вдалося завантажити дані транспорту');
      setDetails(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (detailsId == null) return;
    void loadDetails(detailsId);
  }, [detailsId, loadDetails]);

  const closeModal = useCallback(() => {
    setDetailsId(null);
    setDetails(null);
    setError(null);
    setRegistry({ ...emptyRegistry });
  }, []);

  useEffect(() => {
    if (detailsId == null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeModal();
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [detailsId, closeModal]);

  const saveRegistry = async () => {
    if (detailsId == null) return;
    setSaving(true);
    setError(null);
    try {
      await api.patch(`/vehicles/${detailsId}/registry`, {
        manual_odometer_km: registry.manual_odometer_km.trim() || null,
        manual_fuel_liters: registry.manual_fuel_liters.trim() || null,
        last_service_at: registry.last_service_at.trim() || null,
        last_service_note: registry.last_service_note.trim() || null,
        admin_notes: registry.admin_notes.trim() || null,
      });
      await loadDetails(detailsId);
      onVehicleUpdated?.();
    } catch {
      setError('Не вдалося зберегти');
    } finally {
      setSaving(false);
    }
  };

  const modal =
    detailsId != null
      ? createPortal(
          <div
            className="modal-overlay"
            role="presentation"
            onClick={(e) => {
              if (e.target === e.currentTarget) closeModal();
            }}
          >
            <div
              className="modal-panel modal-panel-wide vehicle-details-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="vehicle-details-title"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="modal-panel-header">
                <h2 id="vehicle-details-title">
                  {details?.vehicle?.plate_number
                    ? String(details.vehicle.plate_number)
                    : 'Транспорт'}
                  {details?.vehicle?.brand_model
                    ? ` · ${String(details.vehicle.brand_model)}`
                    : ''}
                </h2>
                <button
                  type="button"
                  className="modal-close-btn"
                  aria-label="Закрити"
                  onClick={closeModal}
                >
                  ×
                </button>
              </div>

              <div className="modal-panel-body">
                {loading && <p className="subtitle">Завантаження…</p>}
                {error && <div className="error-text">{error}</div>}

                {!loading && details && (
                  <>
                    <dl className="vehicle-details-grid">
                      {vehicleFieldRows(details.vehicle).map((row) => (
                        <React.Fragment key={row.label}>
                          <dt>{row.label}</dt>
                          <dd>{row.value}</dd>
                        </React.Fragment>
                      ))}
                    </dl>

                    {details.system_stats && (
                      <>
                        <h3 className="vehicle-details-section-title">
                          За системою (завершені маршрути)
                        </h3>
                        <dl className="vehicle-details-grid vehicle-details-grid--stats">
                          {formatSystemStatsBlock(details.system_stats).map((row) => (
                            <React.Fragment key={row.label}>
                              <dt>{row.label}</dt>
                              <dd>{row.value}</dd>
                            </React.Fragment>
                          ))}
                          {details.system_stats.last_route?.finished_at ? (
                            <>
                              <dt>Останній рейс</dt>
                              <dd>
                                {new Date(
                                  details.system_stats.last_route.finished_at
                                ).toLocaleDateString('ru-RU')}
                                {details.system_stats.last_route.distance_km != null
                                  ? ` · ${Math.round(details.system_stats.last_route.distance_km)} км`
                                  : ''}
                              </dd>
                            </>
                          ) : null}
                        </dl>
                      </>
                    )}

                    <h3 className="vehicle-details-section-title">Облік (вручну)</h3>
                    <div className="vehicle-registry-form">
                      <label>
                        Загальний пробіг (одометр), км
                        <input
                          type="text"
                          inputMode="decimal"
                          value={registry.manual_odometer_km}
                          onChange={(e) =>
                            setRegistry((p) => ({ ...p, manual_odometer_km: e.target.value }))
                          }
                          placeholder="Напр. 185420"
                        />
                      </label>
                      <label>
                        Паливо всього (облік), л
                        <input
                          type="text"
                          inputMode="decimal"
                          value={registry.manual_fuel_liters}
                          onChange={(e) =>
                            setRegistry((p) => ({ ...p, manual_fuel_liters: e.target.value }))
                          }
                          placeholder="Сумарно за весь час"
                        />
                      </label>
                      <label>
                        Дата останнього ТО
                        <input
                          type="date"
                          value={registry.last_service_at}
                          onChange={(e) =>
                            setRegistry((p) => ({ ...p, last_service_at: e.target.value }))
                          }
                        />
                      </label>
                      <label>
                        Опис ТО
                        <input
                          type="text"
                          value={registry.last_service_note}
                          onChange={(e) =>
                            setRegistry((p) => ({ ...p, last_service_note: e.target.value }))
                          }
                          placeholder="Напр. заміна масла, гальмівні колодки"
                        />
                      </label>
                      <label className="vehicle-registry-notes">
                        Нотатка
                        <textarea
                          rows={4}
                          value={registry.admin_notes}
                          onChange={(e) =>
                            setRegistry((p) => ({ ...p, admin_notes: e.target.value }))
                          }
                          placeholder="Коментар"
                        />
                      </label>
                    </div>
                  </>
                )}
              </div>

              <div className="modal-panel-footer">
                <button
                  type="button"
                  className="btn-primary"
                  disabled={saving || loading || !details}
                  onClick={() => void saveRegistry()}
                >
                  {saving ? 'Збереження…' : 'Зберегти'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <div className="fleet-vehicles-table-wrap">
        <table className="fleet-vehicles-table">
          <thead>
            <tr>
              <th>Номер</th>
              <th>Марка</th>
              <th>Тип</th>
              <th>Статус</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {vehicles.map((v) => (
              <tr key={v.id}>
                <td>{v.plate_number}</td>
                <td>{v.brand_model?.trim() || '—'}</td>
                <td>{v.type}</td>
                <td>{renderStatus(v.status)}</td>
                <td className="fleet-vehicles-actions">
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setDetailsId(v.id)}
                  >
                    Докладніше
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {modal}
    </>
  );
};

export default ManagerVehiclesPanel;
