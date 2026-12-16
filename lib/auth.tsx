import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, ApiError, setAuthToken, setOnUnauthorized } from './api';
import type { User } from './types';

interface AuthCtx {
  user: User | null;
  ready: boolean;
  isAdmin: boolean;
  login(email: string, password: string): Promise<void>;
  logout(): Promise<void>;
  setUser(u: User): void;
}

const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUserState] = useState<User | null>(null);
  const [ready, setReady] = useState(false);

  const clear = useCallback(async () => {
    setAuthToken(null);
    setUserState(null);
    await AsyncStorage.multiRemove(['auth.token', 'auth.user']);
  }, []);

  const setUser = useCallback((u: User) => {
    setUserState(u);
    AsyncStorage.setItem('auth.user', JSON.stringify(u)).catch(() => {});
  }, []);

  useEffect(() => {
    setOnUnauthorized(() => { clear(); });
    (async () => {
      try {
        const [tok, raw] = await Promise.all([
          AsyncStorage.getItem('auth.token'),
          AsyncStorage.getItem('auth.user'),
        ]);
        if (tok && raw) {
          setAuthToken(tok);
          setUserState(JSON.parse(raw));
          try {
            setUser(await api<User>('me'));
          } catch (e) {
            if (e instanceof ApiError && e.status === 401) await clear();
          }
        }
      } catch {
        await clear();
      } finally {
        setReady(true);
      }
    })();
  }, [clear, setUser]);

  const login = useCallback(async (email: string, password: string) => {
    const r = await api<{ token: string; user: User }>('login', { email, password });
    setAuthToken(r.token);
    await AsyncStorage.setItem('auth.token', r.token);
    setUser(r.user);
  }, [setUser]);

  const logout = useCallback(async () => {
    try { await api('logout'); } catch { /* token cleared locally regardless */ }
    await clear();
  }, [clear]);

  const value = useMemo(
    () => ({ user, ready, isAdmin: user?.role === 'admin', login, logout, setUser }),
    [user, ready, login, logout, setUser],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth outside AuthProvider');
  return c;
}
