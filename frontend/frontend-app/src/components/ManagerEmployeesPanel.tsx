import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import api from '../api';
import { formatDriverWorkloadLabel, type DriverWorkload } from '../utils/assignmentSuggestions';
import { formatLicenseCategories, LICENSE_OPTIONS, type LicenseCategoryId } from '../utils/licenseCategories';

export type EmployeeUser = {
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

type DriverProfileResponse = {
  user_id: number;
  driver_id: number | null;
  email: string;
  full_name: string | null;
  is_blocked: boolean;
  phone: string | null;
  license_categories: string[];
  experience_years: number | null;
};

type ManagerEmployeesPanelProps = {
  logists: EmployeeUser[];
  drivers: EmployeeUser[];
  onUpdated?: () => void;
};

const ManagerEmployeesPanel: React.FC<ManagerEmployeesPanelProps> = ({
  logists,
  drivers,
  onUpdated,
}) => {
  const [editDriverId, setEditDriverId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [profile, setProfile] = useState<DriverProfileResponse | null>(null);
  const [selectedLicenses, setSelectedLicenses] = useState<LicenseCategoryId[]>([]);
  const [experienceYears, setExperienceYears] = useState('');
  const [phone, setPhone] = useState('');
  const [workloadHint, setWorkloadHint] = useState<string | null>(null);

  const loadProfile = useCallback(async (userId: number) => {
    setLoading(true);
    setError(null);
    setWorkloadHint(null);
    try {
      const [profRes, suggRes] = await Promise.all([
        api.get<DriverProfileResponse>(`/company-users/drivers/${userId}/profile`),
        api
          .get<{ drivers: DriverWorkload[] }>('/assignment/suggestions', { params: { days: 7 } })
          .catch(() => ({ data: { drivers: [] } })),
      ]);
      const p = profRes.data;
      setProfile(p);
      setSelectedLicenses((p.license_categories || []) as LicenseCategoryId[]);
      setExperienceYears(p.experience_years != null ? String(p.experience_years) : '');
      setPhone(p.phone || '');
      const w = suggRes.data.drivers?.find((d) => d.user_id === userId);
      if (w) {
        setWorkloadHint(formatDriverWorkloadLabel(w));
      }
    } catch {
      setError('Не вдалося завантажити профіль водія');
      setProfile(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (editDriverId == null) return;
    void loadProfile(editDriverId);
  }, [editDriverId, loadProfile]);

  const closeModal = () => {
    setEditDriverId(null);
    setProfile(null);
    setError(null);
  };

  useEffect(() => {
    if (editDriverId == null) return;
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
  }, [editDriverId]);

  const toggleLicense = (id: LicenseCategoryId) => {
    setSelectedLicenses((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const saveProfile = async () => {
    if (editDriverId == null) return;
    setSaving(true);
    setError(null);
    try {
      await api.patch(`/company-users/drivers/${editDriverId}/profile`, {
        license_categories: selectedLicenses,
        experience_years: experienceYears.trim() === '' ? null : Number(experienceYears),
        phone: phone.trim() || null,
      });
      onUpdated?.();
      closeModal();
    } catch (err: unknown) {
      const msg =
        err && typeof err === 'object' && 'response' in err
          ? (err as { response?: { data?: { message?: string } } }).response?.data?.message
          : null;
      setError(msg || 'Не вдалося зберегти');
    } finally {
      setSaving(false);
    }
  };

  const allEmployees = [
    ...logists.map((u) => ({ ...u, roleLabel: 'Логіст' })),
    ...drivers.map((u) => ({ ...u, roleLabel: 'Водій' })),
  ];

  const modal =
    editDriverId != null
      ? createPortal(
          <div
            className="modal-overlay"
            role="presentation"
            onClick={(e) => {
              if (e.target === e.currentTarget) closeModal();
            }}
          >
            <div
              className="modal-panel modal-panel-wide"
              role="dialog"
              aria-modal="true"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="modal-panel-header">
                <h2>{profile?.full_name || profile?.email || 'Водій'}</h2>
                <button type="button" className="modal-close-btn" aria-label="Закрити" onClick={closeModal}>
                  ×
                </button>
              </div>
              <div className="modal-panel-body">
                {loading && <p className="subtitle">Завантаження…</p>}
                {error && <div className="error-text">{error}</div>}
                {!loading && profile && (
                  <>
                    <p className="subtitle">{profile.email}</p>
                    {workloadHint && (
                      <p className="subtitle">Навантаження: {workloadHint}</p>
                    )}
                    <h3 className="vehicle-details-section-title">Категорії прав</h3>
                    <div className="license-checkboxes">
                      {LICENSE_OPTIONS.map((opt) => (
                        <label key={opt.id} className="license-checkbox-label">
                          <input
                            type="checkbox"
                            checked={selectedLicenses.includes(opt.id)}
                            onChange={() => toggleLicense(opt.id)}
                          />
                          {opt.label}
                        </label>
                      ))}
                    </div>
                    <label style={{ display: 'block', marginTop: 12 }}>
                      Стаж керування, років
                      <input
                        type="number"
                        min={0}
                        max={60}
                        value={experienceYears}
                        onChange={(e) => setExperienceYears(e.target.value)}
                        placeholder="Напр. 8"
                      />
                    </label>
                    <label style={{ display: 'block', marginTop: 8 }}>
                      Телефон
                      <input
                        type="tel"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="Необов'язково"
                      />
                    </label>
                  </>
                )}
              </div>
              <div className="modal-panel-footer">
                <button
                  type="button"
                  className="btn-primary"
                  disabled={saving || loading || !profile}
                  onClick={() => void saveProfile()}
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
      {allEmployees.length === 0 ? (
        <p className="subtitle">У компанії поки немає логістів і водіїв.</p>
      ) : (
        <div className="fleet-vehicles-table-wrap">
          <table className="fleet-vehicles-table">
            <thead>
              <tr>
                <th>Ім'я</th>
                <th>Email</th>
                <th>Роль</th>
                <th>Права / стаж</th>
                <th>Статус</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {allEmployees.map((u) => (
                <tr key={`${u.role}-${u.id}`}>
                  <td>{u.full_name?.trim() || '—'}</td>
                  <td>{u.email}</td>
                  <td>{u.roleLabel}</td>
                  <td>
                    {u.role === 'DRIVER' ? (
                      <>
                        {formatLicenseCategories(u.license_categories)}
                        {u.experience_years != null ? ` · ${u.experience_years} років` : ''}
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>{u.is_blocked ? 'Заблоковано' : 'Активний'}</td>
                  <td className="fleet-vehicles-actions">
                    {u.role === 'DRIVER' ? (
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => setEditDriverId(u.id)}
                      >
                        Змінити
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {modal}
    </>
  );
};

export default ManagerEmployeesPanel;
