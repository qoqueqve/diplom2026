import React, { useContext, useState } from 'react';
import api from '../api';
import { AuthContext } from '../App';
import { LICENSE_OPTIONS, type LicenseCategoryId } from '../utils/licenseCategories';

const LoginPage: React.FC = () => {
  const auth = useContext(AuthContext);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<'ADMIN' | 'LOGIST' | 'DRIVER' | 'MANAGER'>('ADMIN');
  const [driverLicenses, setDriverLicenses] = useState<LicenseCategoryId[]>([]);
  const [driverExperienceYears, setDriverExperienceYears] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [isRegister, setIsRegister] = useState(false);
  const [isRoleOpen, setIsRoleOpen] = useState(false);

  if (!auth) return null;

  const toggleLicense = (id: LicenseCategoryId) => {
    setDriverLicenses((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    try {
      if (isRegister) {
        const payload: Record<string, unknown> = {
          email,
          password,
          role,
          full_name: fullName,
        };
        if (role === 'DRIVER') {
          payload.license_categories = driverLicenses;
          payload.experience_years =
            driverExperienceYears.trim() === '' ? null : Number(driverExperienceYears);
        }
        await api.post('/auth/register', payload);
        setSuccess('Користувача зареєстровано. Тепер увійдіть під цими даними.');
        setIsRegister(false);
        setPassword('');
        setDriverLicenses([]);
        setDriverExperienceYears('');
      } else {
        const response = await api.post('/auth/login', { email, password });
        auth.login(response.data.token, response.data.user);
      }
    } catch (err: unknown) {
      const msg =
        err && typeof err === 'object' && 'response' in err
          ? (err as { response?: { data?: { message?: string } } }).response?.data?.message
          : null;
      setError(msg || (isRegister ? 'Помилка реєстрації' : 'Помилка входу'));
    }
  };

  return (
    <div className="app-container">
      <div className="auth-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}>
          <button
            type="button"
            style={{
              flex: 1,
              marginRight: 6,
              opacity: isRegister ? 0.6 : 1,
            }}
            onClick={() => setIsRegister(false)}
          >
            Вхід
          </button>
          <button
            type="button"
            style={{
              flex: 1,
              marginLeft: 6,
              opacity: isRegister ? 1 : 0.6,
            }}
            onClick={() => setIsRegister(true)}
          >
            Реєстрація
          </button>
        </div>

        <h1>{isRegister ? 'Реєстрація' : 'Вхід'}</h1>
        <form onSubmit={handleSubmit} className="auth-form">
          <label>
            Email
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </label>
          <label>
            Пароль
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>

          {isRegister && (
            <>
              <label>
                Нік / повне ім'я
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                />
              </label>
              <label>
                Роль
                <div
                  className="custom-select"
                  onClick={() => setIsRoleOpen((prev) => !prev)}
                >
                  <span>
                    {role === 'ADMIN' && 'Адміністратор'}
                    {role === 'LOGIST' && 'Логіст'}
                    {role === 'DRIVER' && 'Водій'}
                    {role === 'MANAGER' && 'Менеджер'}
                  </span>
                  <span className="custom-select-arrow">▾</span>
                  {isRoleOpen && (
                    <div className="custom-select-menu">
                      <div
                        className="custom-select-option"
                        onClick={() => {
                          setRole('ADMIN');
                          setIsRoleOpen(false);
                        }}
                      >
                        Адміністратор
                      </div>
                      <div
                        className="custom-select-option"
                        onClick={() => {
                          setRole('LOGIST');
                          setIsRoleOpen(false);
                        }}
                      >
                        Логіст
                      </div>
                      <div
                        className="custom-select-option"
                        onClick={() => {
                          setRole('DRIVER');
                          setIsRoleOpen(false);
                        }}
                      >
                        Водій
                      </div>
                      <div
                        className="custom-select-option"
                        onClick={() => {
                          setRole('MANAGER');
                          setIsRoleOpen(false);
                        }}
                      >
                        Менеджер
                      </div>
                    </div>
                  )}
                </div>
              </label>

              {role === 'DRIVER' && (
                <>
                  <div>
                    <strong style={{ fontSize: '0.9rem' }}>Категорії прав</strong>
                    <div className="license-checkboxes" style={{ marginTop: 8 }}>
                      {LICENSE_OPTIONS.map((opt) => (
                        <label key={opt.id} className="license-checkbox-label">
                          <input
                            type="checkbox"
                            checked={driverLicenses.includes(opt.id)}
                            onChange={() => toggleLicense(opt.id)}
                          />
                          {opt.label}
                        </label>
                      ))}
                    </div>
                  </div>
                  <label>
                    Стаж керування, років
                    <input
                      type="number"
                      min={0}
                      max={60}
                      value={driverExperienceYears}
                      onChange={(e) => setDriverExperienceYears(e.target.value)}
                      placeholder="Необов'язково"
                    />
                  </label>
                </>
              )}
            </>
          )}

          {error && <div className="error-text">{error}</div>}
          {success && (
            <div
              style={{
                color: '#bbf7d0',
                background: 'rgba(22, 163, 74, 0.3)',
                borderRadius: 8,
                padding: 8,
                fontSize: '0.85rem',
              }}
            >
              {success}
            </div>
          )}

          <button type="submit">{isRegister ? 'Зареєструватися' : 'Увійти'}</button>
        </form>
      </div>
    </div>
  );
};

export default LoginPage;
