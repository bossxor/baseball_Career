import { useEffect, useRef, useState } from 'react';
import { Button, FieldError } from '../ui.js';

export interface LoginProps {
  busy?: boolean;
  error?: string | null;
  onSubmit?: (email: string, password: string) => void;
  onDev?: () => void;
}
/** Minimal gate when `VITE_API_BASE` is set. Dev bearer is supplied only by the local development shell. */
export function Login({ busy = false, error = null, onSubmit, onDev }: LoginProps) {
  const [email, setEmail] = useState(''), [password, setPassword] = useState('');
  const emailRef = useRef<HTMLInputElement>(null), passwordRef = useRef<HTMLInputElement>(null);
  const wasBusy = useRef(false);
  const errorId = error ? 'login-error' : undefined;
  // Disabled inputs can lose keyboard focus while the request is pending.
  // Restore the appropriate field only if focus was lost, not if the user moved it.
  useEffect(() => {
    if (wasBusy.current && !busy && error && document.activeElement === document.body) {
      (email.trim() ? passwordRef : emailRef).current?.focus();
    }
    wasBusy.current = busy;
  }, [busy, error, email]);
  return (
    <main className="screen" data-screen="LOGIN" aria-labelledby="login-title" aria-busy={busy}>
      <h1 id="login-title" className="screen-title">다시, 플레이볼</h1>
      <p className="lead"><span>계정으로 이어서 합니다.</span></p>
      <form className="panel" onSubmit={e => { e.preventDefault(); if (!busy && email.trim() && password) onSubmit?.(email.trim(), password); }} noValidate>
        <div className="field">
          <label htmlFor="login-email">이메일</label>
          <input ref={emailRef} id="login-email" type="email" autoComplete="username" value={email} disabled={busy}
            onChange={e => setEmail(e.target.value)} aria-describedby={errorId} />
        </div>
        <div className="field">
          <label htmlFor="login-password">비밀번호</label>
          <input ref={passwordRef} id="login-password" type="password" autoComplete="current-password" value={password} disabled={busy}
            onChange={e => setPassword(e.target.value)} aria-describedby={errorId} />
        </div>
        <FieldError id="login-error" message={error ?? undefined} />
        <Button type="submit" primary busy={busy} disabled={!onSubmit || !email.trim() || !password}>로그인</Button>
      </form>
      {onDev ? <Button busy={busy} onClick={onDev}>개발 토큰으로 계속</Button> : null}
    </main>
  );
}
