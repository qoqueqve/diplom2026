import React, { useEffect, useState } from 'react';
import { Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';
import { connectSocket } from './socket';
import api from './api';
import { normalizeRole } from './utils/normalizeRole';

export type User = {
  id: number;
  email: string;
  role: string;
};

export type AuthContextType = {
  user: User | null;
  token: string | null;
  login: (token: string, user: User) => void;
  logout: () => void;
};

export const AuthContext = React.createContext<AuthContextType | null>(null);

const App: React.FC = () => {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    const storedToken = localStorage.getItem('token');
    const storedUser = localStorage.getItem('user');
    if (!storedToken || !storedUser) return;

    let cancelled = false;

    const applySession = (nextToken: string, nextUser: User) => {
      if (cancelled) return;
      setToken(nextToken);
      setUser(nextUser);
      localStorage.setItem('token', nextToken);
      localStorage.setItem('user', JSON.stringify(nextUser));
      connectSocket(nextToken);
    };

    const parsed = JSON.parse(storedUser) as User;
    applySession(storedToken, { ...parsed, role: normalizeRole(parsed.role) });

    (async () => {
      try {
        const res = await api.get<{ user: User; token?: string | null }>('/auth/me');
        const u = { ...res.data.user, role: normalizeRole(res.data.user.role) };
        const token = res.data.token || storedToken;
        applySession(token, u);
      } catch {
        /* офлайн / backend не запущен — оставляем сохранённую сессию */
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const login = (newToken: string, newUser: User) => {
    const user = { ...newUser, role: normalizeRole(newUser.role) };
    setToken(newToken);
    setUser(user);
    localStorage.setItem('token', newToken);
    localStorage.setItem('user', JSON.stringify(user));
    connectSocket(newToken);
    navigate('/');
  };

  const logout = () => {
    setToken(null);
    setUser(null);
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    navigate('/login');
  };

  const authContextValue: AuthContextType = {
    user,
    token,
    login,
    logout,
  };

  return (
    <AuthContext.Provider value={authContextValue}>
      <Routes>
        <Route
          path="/login"
          element={user ? <Navigate to="/" replace /> : <LoginPage />}
        />
        <Route
          path="/"
          element={user ? <DashboardPage /> : <Navigate to="/login" replace />}
        />
      </Routes>
    </AuthContext.Provider>
  );
};

export default App;


