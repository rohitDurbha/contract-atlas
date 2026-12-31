import { useQuery } from '@tanstack/react-query';
import { queryClient } from './prefetch';
import { clearSourceRequests } from './sourceRequests';

// Who is signed in, as far as the page needs to know: whether accounts are on
// and whether this browser holds a session. The session itself lives in an
// HttpOnly cookie that scripts on the page cannot read.
export interface AuthState { enabled: boolean; signedIn: boolean; admin?: boolean }
export const authQuery = {
  queryKey: ['auth'],
  queryFn: async (): Promise<AuthState> => {
    const r = await fetch('/api/auth/me', { credentials: 'same-origin' });
    return r.ok ? r.json() : { enabled: false, signedIn: false };
  },
  staleTime: 5 * 60_000,
  // Coming back to the tab asks again, so a session that ended elsewhere is
  // noticed straight away.
  refetchOnWindowFocus: 'always',
} as const;

// When the session ends in any way (signing out in another tab, the cookie
// running out, the account being deleted), everything fetched while signed in
// is dropped from this page at once, so no roles stay behind on screen.
let wasSignedIn = false;
queryClient.getQueryCache().subscribe(event => {
  if (event.type !== 'updated' || event.query.queryKey[0] !== 'auth') return;
  const state = event.query.state.data as AuthState | undefined;
  if (!state) return;
  if (wasSignedIn && state.enabled && !state.signedIn) {
    queryClient.removeQueries({ predicate: q => q.queryKey[0] !== 'auth' });
    clearSourceRequests();
  }
  wasSignedIn = state.signedIn;
});

export function useAuth() {
  const q = useQuery(authQuery);
  const locked = !!q.data?.enabled && !q.data.signedIn;
  return { ready: q.isSuccess, enabled: !!q.data?.enabled, signedIn: !!q.data?.signedIn, admin: !!q.data?.admin, locked };
}

export async function authPost<T = Record<string, unknown>>(path: string, body: Record<string, unknown> = {}): Promise<T> {
  const r = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({})) as T & { error?: string };
  if (!r.ok) throw new Error(data.error || `The site answered HTTP ${r.status}.`);
  return data;
}

/** After signing in or out, everything cached is fetched again for the new state. */
export async function refreshAfterAuth() {
  queryClient.removeQueries({ predicate: q => q.queryKey[0] !== 'auth' });
  await queryClient.invalidateQueries({ queryKey: ['auth'] });
}

export async function signOut() {
  await authPost('/api/auth/logout').catch(() => undefined);
  clearSourceRequests();
  await refreshAfterAuth();
}

/** Counts one visit per browser tab session. Nothing about the visitor is sent. */
export function countVisit() {
  try {
    if (sessionStorage.getItem('nautilus-visit')) return;
    sessionStorage.setItem('nautilus-visit', '1');
  } catch { /* storage off: count anyway */ }
  void fetch('/api/visit', { method: 'POST', keepalive: true, credentials: 'omit' }).catch(() => undefined);
}
