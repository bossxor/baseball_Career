import { StrictMode, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import logo from '../../../docs/design/assets/brand/logo-mark.svg';
import { App } from './App.js';
import { activateClientSession, createClientSession, readToken, retireClientSession, retireVoluntaryClientSession, signInForJwt, signOutManagedSession } from './auth-session.js';
import { createHttpApi } from './http.js';
import { resolveClientApiBase } from './client-api-base.js';
import { Login } from './screens/Login.js';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing application root');

const apiConfig = resolveClientApiBase(import.meta.env.VITE_API_BASE, { origin: location.origin, dev: import.meta.env.DEV });
const apiBase = apiConfig.kind === 'api' ? apiConfig.baseUrl : undefined;
const authBase = import.meta.env.VITE_AUTH_BASE as string | undefined;
// A development bearer can be used only from the Vite development server
// without a managed auth service; it is never baked into a production bundle.
const devToken = import.meta.env.DEV && !authBase ? import.meta.env.VITE_DEV_TOKEN ?? 'dev:local-web' : null;

function Root() {
  const [session, setSession] = useState(() => {
    const token = apiBase ? readToken(devToken !== null) : null;
    return token ? createClientSession(token) : null;
  });
  const activeSession = useRef(session);
  const loginPending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const api = useMemo(() => {
    if (!apiBase || !session) return undefined;
    return createHttpApi({ baseUrl: apiBase, allowLocalHttp: import.meta.env.DEV, getToken: () => session.token, signal: session.controller.signal, onUnauthorized: () => {
      // Object identity also covers a re-login that receives the same JWT text.
      if (!retireClientSession(activeSession, session)) return;
      setSession(null); setError('로그인 세션이 만료되었습니다. 다시 로그인하세요.');
    } });
  }, [session]);
  const acceptToken = (jwt: string) => { setSession(activateClientSession(activeSession, jwt)); setError(null); };
  const logout = () => {
    const previous = activeSession.current;
    if (!previous || !retireVoluntaryClientSession(activeSession, previous)) return;
    setSession(null); setError(null);
    if (authBase && !previous.token.startsWith('dev:')) {
      // Unmount private views immediately; briefly block new sign-ins while ending the
      // old provider cookie, so a delayed sign-out cannot clear a newer login's cookie.
      loginPending.current = true; setBusy(true);
      void signOutManagedSession({ authBaseUrl: authBase })
        .catch(() => setError('이 기기에서 로그아웃했습니다. 인증 서비스의 로그아웃은 확인하지 못했습니다.'))
        .finally(() => { loginPending.current = false; setBusy(false); });
    }
  };

  if (apiConfig.kind === 'invalid') {
    return <main className="screen" data-screen="CONFIG_ERROR" aria-labelledby="config-error-title">
      <h1 id="config-error-title" className="screen-title">연결 설정 오류</h1>
      <p className="banner banner-error" role="alert">API 서버 주소가 올바르지 않습니다. 운영 HTTPS 주소 설정을 확인하세요.</p>
    </main>;
  }

  if (apiBase && !session) {
    return (
      <Login
        busy={busy}
        error={error ?? (!authBase && !devToken ? '로그인 서비스 설정을 확인하세요.' : null)}
        {...(devToken ? { onDev: () => { if (!loginPending.current) acceptToken(devToken); } } : {})}
        {...(authBase
          ? {
              onSubmit: (email: string, password: string) => {
                if (loginPending.current) return;
                loginPending.current = true;
                setBusy(true); setError(null);
                void signInForJwt({ authBaseUrl: authBase, email, password })
                  .then(acceptToken)
                  .catch(() => setError('로그인에 실패했습니다. 이메일과 비밀번호를 확인하세요.'))
                  .finally(() => { loginPending.current = false; setBusy(false); });
              },
            }
          : {})}
      />
    );
  }

  return <>
    {!api && <aside aria-label="체험 모드 안내" style={{ margin: 0, padding: '12px 16px', background: '#fff1c2', color: '#382800', textAlign: 'center' }}>
      <strong>체험 모드</strong> · 진행 상황은 이 화면을 열어 둔 동안만 유지됩니다. 새로고침하거나 창을 닫으면 초기화됩니다.
    </aside>}
    {api && <nav className="session-toolbar" aria-label="계정 관리" style={{ maxWidth: 1200, margin: 'auto', padding: '8px 16px 0', display: 'flex', justifyContent: 'flex-end' }}>
      <button type="button" className="ghost" onClick={logout}>로그아웃</button>
    </nav>}
    <App logo={logo} accountToolbar={!!api} {...(api ? { api } : {})} />
  </>;
}

createRoot(root).render(<StrictMode><Root /></StrictMode>);
