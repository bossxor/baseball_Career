import { useEffect, useRef } from 'react';
import { Button, ScreenFrame } from '../ui.js';

/** S21 describes only currently available functionality; preferences are not save decisions. */
export function Settings({ accountToolbar, onBack }: { accountToolbar: boolean; onBack: () => void }) {
  const info = useRef<HTMLElement>(null);
  useEffect(() => {
    // The Home settings button may have been below the fold. Keep the actual
    // account toolbar visible and give keyboard users a meaningful focus target.
    info.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, []);
  return <ScreenFrame id="S21" onBack={onBack}>
    <section className="panel" aria-label="설정 안내" tabIndex={-1} ref={info}>
      <h2>환경설정 준비 중</h2>
      <p>글자 크기, 모션, 소리 등 환경설정과 계정 삭제 기능은 아직 제공하지 않습니다.</p>
      {accountToolbar ? <p>로그아웃하려면 화면 상단의 계정 관리 메뉴를 이용하세요.</p> : null}
      <Button primary onClick={onBack}>홈으로 돌아가기</Button>
    </section>
  </ScreenFrame>;
}
