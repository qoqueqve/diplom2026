import React from 'react';

export type CompanyVehicleRow = {
  id: number;
  plate_number: string;
  type: string;
  capacity_weight: string;
  payload_kg?: string | null;
  brand_model?: string | null;
  height?: string | null;
  height_m?: string | null;
  routing_vehicle_type?: string | null;
  empty_weight_kg?: string | null;
  avg_consumption_l_100km?: string | null;
  fuel_tank_liters?: string | null;
  engine_volume?: string | null;
  status: string;
};

type VehicleSuggestionMeta = {
  recommended?: boolean;
  reasons?: string[];
  score?: number;
};

type CompanyVehiclesTableProps = {
  vehicles: CompanyVehicleRow[];
  renderStatus: (status: string) => React.ReactNode;
  selectable?: boolean;
  selectedId?: number | '';
  onSelect?: (vehicle: CompanyVehicleRow) => void;
  onEdit?: (vehicle: CompanyVehicleRow) => void;
  suggestionByVehicleId?: Record<number, VehicleSuggestionMeta>;
};

const CompanyVehiclesTable: React.FC<CompanyVehiclesTableProps> = ({
  vehicles,
  renderStatus,
  selectable = false,
  selectedId,
  onSelect,
  onEdit,
  suggestionByVehicleId,
}) => {
  const showSuggestions = Boolean(suggestionByVehicleId && Object.keys(suggestionByVehicleId).length);
  return (
    <div className="modal-table-wrap">
      <table className={selectable ? 'vehicle-select-table' : undefined}>
        <thead>
          <tr>
            {showSuggestions ? <th /> : null}
            <th>Номер</th>
            <th>Марка/модель</th>
            <th>Тип</th>
            <th>ORS тип</th>
            <th>Г/п, кг</th>
            <th>Маса порожнього, кг</th>
            <th>Висота</th>
            <th>Об'єм двигуна</th>
            <th>Витрата, л/100</th>
            <th>Бак, л</th>
            <th>Статус</th>
            {onEdit ? <th /> : null}
          </tr>
        </thead>
        <tbody>
          {vehicles.map((v) => {
            const isSelected = selectable && selectedId === v.id;
            const sug = suggestionByVehicleId?.[v.id];
            const isRecommended = Boolean(sug?.recommended);
            return (
              <tr
                key={v.id}
                className={
                  selectable
                    ? `vehicle-select-row${isSelected ? ' vehicle-select-row--active' : ''}${isRecommended ? ' vehicle-select-row--recommended' : ''}`
                    : undefined
                }
                title={sug?.reasons?.length ? sug.reasons.join(' · ') : undefined}
                onClick={selectable && onSelect ? () => onSelect(v) : undefined}
                onKeyDown={
                  selectable && onSelect
                    ? (e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelect(v);
                        }
                      }
                    : undefined
                }
                tabIndex={selectable ? 0 : undefined}
                role={selectable ? 'button' : undefined}
                aria-pressed={selectable ? isSelected : undefined}
              >
                {showSuggestions ? (
                  <td className="vehicle-suggestion-cell">
                    {isRecommended ? (
                      <span className="vehicle-recommend-badge">Рекомендовано</span>
                    ) : (
                      '—'
                    )}
                  </td>
                ) : null}
                <td>{v.plate_number}</td>
                <td>{v.brand_model || '—'}</td>
                <td>{v.type}</td>
                <td>{v.routing_vehicle_type || 'goods'}</td>
                <td>{v.payload_kg ?? v.capacity_weight}</td>
                <td>{v.empty_weight_kg || '—'}</td>
                <td>{v.height_m ?? v.height ?? '—'}</td>
                <td>{v.engine_volume || '—'}</td>
                <td>{v.avg_consumption_l_100km || '—'}</td>
                <td>{v.fuel_tank_liters || '—'}</td>
                <td>{renderStatus(v.status)}</td>
                {onEdit ? (
                  <td>
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={(e) => {
                        e.stopPropagation();
                        onEdit(v);
                      }}
                    >
                      Змінити
                    </button>
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

export default CompanyVehiclesTable;
