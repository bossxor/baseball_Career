const KEY = 'playball.jwt';

/** Development bearer identities must never be restored into a deployed client. */
export function readToken(allowDev = false): string | null {
  try {
    const token = sessionStorage.getItem(KEY);
    if (token?.startsWith('dev:') && !allowDev) { sessionStorage.removeItem(KEY); return null; }
    return token;
  } catch { return null; }
}
export function writeToken(token: string): void {
  try { sessionStorage.setItem(KEY, token); } catch { /* ignore */ }
}
export function clearToken(): void {
  try { sessionStorage.removeItem(KEY); } catch { /* ignore */ }
}

/** Object identity (not token string) distinguishes a new login from any retired one. */
export type ClientAuthSession = { token: string; controller: AbortController };
export type ActiveAuthSession = { current: ClientAuthSession | null };
export function createClientSession(token: string): ClientAuthSession {
  return { token, controller: new AbortController() };
}
export function activateClientSession(active: ActiveAuthSession, token: string): ClientAuthSession {
  const previous = active.current;
  const session = createClientSession(token);
  active.current = session;
  previous?.controller.abort();
  writeToken(token);
  return session;
}
/** Clear local auth synchronously and only for the still-active owner/session. */
export function retireClientSession(active: ActiveAuthSession, expected: ClientAuthSession): boolean {
  if (active.current !== expected) return false;
  active.current = null;
  expected.controller.abort();
  clearToken();
  return true;
}


type LogoutNavigation = { history: Pick<History, 'replaceState'>; location: Pick<Location, 'replace'> };
/** Explicit logout drops the current owner's route. Expiration (401) may retain it for re-login. */
export function retireVoluntaryClientSession(active: ActiveAuthSession, expected: ClientAuthSession, navigation: LogoutNavigation = window): boolean {
  if (!retireClientSession(active, expected)) return false;
  // Replace the current entry rather than pushing the private route into browser history.
  try { navigation.history.replaceState(null, '', '#/'); }
  catch {
    // Even if a host does not support history replacement, local auth stays retired.
    try { navigation.location.replace('#/'); } catch { /* inactive browser document */ }
  }
  return true;
}

function secureAuthBase(value: string): string {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('INVALID_AUTH_BASE'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.href.includes('?') || url.href.includes('#')) throw new Error('INVALID_AUTH_BASE');
  return url.href.replace(/\/+$/, '');
}

/** Neon Managed Auth email sign-in → JWT (`/token`). */
export async function signInForJwt(input: {
  authBaseUrl: string; email: string; password: string; origin?: string;
}): Promise<string> {
  const origin = input.origin ?? location.origin;
  // The managed auth service must receive credentials only over HTTPS,
  // never follow a redirect carrying a submitted password to another URL.
  const base = secureAuthBase(input.authBaseUrl);
  const signIn = await fetch(`${base}/sign-in/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ email: input.email, password: input.password }),
    credentials: 'include',
    redirect: 'error',
  });
  if (!signIn.ok) throw new Error('LOGIN_FAILED');
  const tokenRes = await fetch(`${base}/token`, {
    headers: { Origin: origin },
    credentials: 'include',
    redirect: 'error',
  });
  if (!tokenRes.ok) throw new Error('TOKEN_FAILED');
  const json = await tokenRes.json() as { token?: string };
  if (typeof json.token !== 'string' || !json.token || json.token.startsWith('dev:')) throw new Error('TOKEN_MISSING');
  return json.token;
}

/** End the managed cookie session, bounded even when the provider is offline.
 * Local auth must already have been retired; this cannot guarantee JWT revocation.
 */
export async function signOutManagedSession(input: { authBaseUrl: string; origin?: string }): Promise<void> {
  const base = secureAuthBase(input.authBaseUrl);
  const origin = input.origin ?? location.origin;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5_000);
  try {
    const response = await fetch(`${base}/sign-out`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: '{}',
      credentials: 'include',
      redirect: 'error',
      signal: controller.signal,
    });
    if (!response.ok) throw new Error('SIGN_OUT_FAILED');
  } finally {
    clearTimeout(timeout);
  }
}
