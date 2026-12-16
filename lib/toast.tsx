import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { Snackbar } from 'react-native-paper';

import { ApiError } from './api';
import { useT, type StrKey } from './i18n';

type Kind = 'info' | 'error' | 'success';
const Ctx = createContext<{ show(msg: string, kind?: Kind): void; showError(e: unknown): void }>({
  show: () => {},
  showError: () => {},
});
const COLORS: Record<Kind, string | undefined> = { info: undefined, error: '#B91C1C', success: '#0F766E' };

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const { t: tr } = useT();
  const [t, setT] = useState<{ msg: string; kind: Kind } | null>(null);
  const show = useCallback((msg: string, kind: Kind = 'info') => setT({ msg, kind }), []);
  const showError = useCallback((e: unknown) => {
    let msg: string;
    if (e instanceof ApiError) {
      const known: Record<string, StrKey> = {
        'Invalid credentials': 'errors.invalidCredentials',
        'Vehicle already parked': 'errors.alreadyParked',
        'Parking already checked out': 'errors.alreadyCheckedOut',
        'No debt': 'errors.noDebt',
        'Parking already completed': 'errors.alreadyCheckedOut',
        'Account disabled': 'errors.accountDisabled',
      };
      if (known[e.message]) msg = tr(known[e.message]);
      else if (e.status === 0) msg = tr('errors.network');
      else if (e.status >= 500) msg = tr('errors.server');
      else if (e.status === 423) msg = tr('errors.locked');
      else if (e.status === 403) msg = tr('errors.forbidden');
      else msg = e.message;
    } else msg = e instanceof Error ? e.message : typeof e === 'string' ? e : tr('errors.generic');
    setT({ msg, kind: 'error' });
  }, [tr]);
  const value = useMemo(() => ({ show, showError }), [show, showError]);
  return (
    <Ctx.Provider value={value}>
      {children}
      <Snackbar
        visible={!!t}
        onDismiss={() => setT(null)}
        duration={4000}
        style={t ? { backgroundColor: COLORS[t.kind] } : undefined}
        action={{ label: tr('common.close'), onPress: () => setT(null) }}>
        {t?.msg ?? ''}
      </Snackbar>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);
