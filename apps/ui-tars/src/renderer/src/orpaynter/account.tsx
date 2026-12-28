import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useLocation } from 'react-router';
import { trackScreen } from './analytics';
import { ApiError, callApi, messageOf, supabase, type Me } from './client';

type Stage = 'loading' | 'signed_out' | 'needs_code' | 'ready';

interface AccountState {
  stage: Stage;
  me: Me | null;
  /** They have confirmed an authenticator code in this session. */
  verified: boolean;
  error: string | null;
  refresh: () => Promise<Me | null>;
}

const AccountContext = createContext<AccountState | null>(null);

export function AccountProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Omit<AccountState, 'refresh'>>({
    stage: 'loading',
    me: null,
    verified: false,
    error: null,
  });
  const { pathname } = useLocation();
  useEffect(() => trackScreen(pathname), [pathname]);

  const refresh = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) {
      setState({ stage: 'signed_out', me: null, verified: false, error: null });
      return null;
    }
    const level = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    const verified = level.data?.currentLevel === 'aal2';
    if (!verified && level.data?.nextLevel === 'aal2') {
      setState({ stage: 'needs_code', me: null, verified, error: null });
      return null;
    }
    try {
      const me = await callApi('me');
      setState({ stage: 'ready', me, verified, error: null });
      return me;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'signed_out') {
        await supabase.auth.signOut({ scope: 'local' });
        return null;
      }
      setState((old) => ({
        stage: 'ready',
        me: old.me,
        verified,
        error: messageOf(error),
      }));
      return null;
    }
  }, []);

  useEffect(() => {
    // Supabase calls inside this callback would deadlock, so refresh runs after it.
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event !== 'TOKEN_REFRESHED') setTimeout(refresh, 0);
    });
    return () => data.subscription.unsubscribe();
  }, [refresh]);

  const value = useMemo(() => ({ ...state, refresh }), [state, refresh]);
  return (
    <AccountContext.Provider value={value}>{children}</AccountContext.Provider>
  );
}

export function useAccount(): AccountState {
  const value = useContext(AccountContext);
  if (!value) throw new Error('useAccount needs AccountProvider');
  return value;
}
