import { useLayoutEffect, useRef, useState } from 'react';
import { Button, isBusy } from '../ui.js';
import { SCREEN_TITLES, stateText } from '../screen-states.js';
import type { ScreenState } from '../screen-states.js';
import type { ClubAdvanceProgress, ClubScreen, ClubScreenId } from '../model.js';
import { CLUB_CHOICES } from '../club.js';
import { artUrl } from '../art.js';

/** This is a server-reported engine result, not a claim that an HTTP response closed a day. */
export function clubAdvanceMessage(progress: ClubAdvanceProgress): string {
  const reasons: Record<ClubAdvanceProgress['stopReason'], string> = {
    CHUNK_LIMIT: '경기 처리량 한도에 도달했습니다. 계속 진행하세요.',
    ENGINE_LIMIT: '경기 엔진의 안전 한도로 중지했습니다. 저장 상태를 확인하세요.',
    DAY_CLOSED: '해당 날짜의 진행을 마쳤습니다.',
    HEALTH_CHANGE: '선수 건강 상태 변화로 멈췄습니다. 선수단을 확인하세요.',
    SEASON_REVIEW: '시즌 결산을 확인하세요.',
    LINEUP_INVALID: '라인업을 확인한 뒤 진행하세요.',
    BULLPEN_INVALID: '불펜 구성을 확인한 뒤 진행하세요.',
    ROSTER_BLOCKED: '선수단 구성을 확인한 뒤 진행하세요.',
    CONTRACT_EXPIRED: '선수 계약 상태를 확인한 뒤 진행하세요.',
  };
  const nextDay = progress.nextWorldDay === null ? '' : ` · 다음 처리 날짜: ${progress.nextWorldDay}일`;
  return `직전 진행 완료한 날짜: ${progress.daysClosed}일 · ${reasons[progress.stopReason]}${nextDay}`;
}

export function ClubNew({ state = 'ready', onPick, onBack }: { state?: ScreenState; onPick: (clubId: string) => void; onBack: () => void }) {
  const busy = isBusy(state);
  const [attempted, setAttempted] = useState<string | null>(null);
  const retry = state === 'error' || state === 'conflict';
  return (
    <main className="screen" data-screen="S12" data-state={state} aria-labelledby="club-new-title" aria-busy={busy}>
      <header className="topbar"><button type="button" className="ghost" disabled={busy} onClick={onBack}>뒤로</button></header>
      <h1 className="screen-title" id="club-new-title">구단 만들기</h1>
      <section className="club-overview panel" aria-labelledby="club-choice-title">
        <div className="section-heading"><div><p className="eyebrow" lang="en">CLUB MANAGEMENT</p><h2 id="club-choice-title">운영할 구단 선택</h2></div></div>
        <p className="muted">구단을 고르면 해당 구단의 운영을 시작합니다.</p>
        {busy ? <p className="banner banner-saving" role="status">{stateText('S12', 'saving')}</p> : null}
        {retry ? <p className="banner banner-error" role="alert">생성 결과를 확인하지 못했습니다. 같은 구단을 눌러 다시 확인하세요.</p> : null}
        <nav aria-label="구단" className="club-choice-grid mode-nav">
          {CLUB_CHOICES.map(([id, name]) => <Button key={id} disabled={busy || (retry && !!attempted && attempted !== id)} onClick={() => { setAttempted(id); onPick(id); }}><span className="club-choice-code" aria-hidden="true">{id}</span> <span>{name}</span></Button>)}
        </nav>
      </section>
    </main>
  );
}

export function ClubView({
  view, state = 'ready', onOpen, onCommand, onBack, onReload, onSave,
}: {
  view: ClubScreen | null; state?: ScreenState;
  onOpen: (screenId: ClubScreenId) => void; onCommand: (type: string, payload: Record<string, unknown>) => void;
  onBack: () => void; onReload?: () => void; onSave?: () => void;
}) {
  const lastCommand = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const retry = lastCommand.current;
    if (state === 'error' && retry?.isConnected && document.activeElement === document.body) retry.focus();
    if (state === 'ready') lastCommand.current = null;
  }, [state]);
  const busy = isBusy(state), conflict = state === 'conflict';
  const screenId = view?.screenId ?? 'S13';
  const title = view ? (view.title === view.screenId ? SCREEN_TITLES[view.screenId] : view.title) : '구단';
  const lineupScreen = screenId === 'S15';
  return (
    <main className="screen" data-screen={screenId} data-state={state} aria-labelledby="club-view-title" aria-busy={busy}>
      <header className="topbar"><button type="button" className="ghost" onClick={onBack}>뒤로</button></header>
      <h1 className="screen-title" id="club-view-title">{title}</h1>
      {conflict ? <p className="banner banner-conflict" role="alert">{stateText(screenId, 'conflict')}</p> : null}
      {conflict && onReload ? <Button primary onClick={onReload}>최신 저장 불러오기</Button> : null}
      {state === 'error' && view ? <p className="banner banner-error" role="alert">작업 결과를 확인하지 못했습니다. 같은 버튼을 눌러 다시 확인하세요.</p> : null}
      {state === 'error' && !view ? (
        <div>
          <p className="banner banner-error" role="alert">구단 화면을 불러오지 못했습니다.</p>
          {onReload ? <Button onClick={onReload}>다시 시도</Button> : null}
        </div>
      ) : null}
      {view ? (
        <>
          {screenId === 'S13' ? <section className="club-hero" aria-labelledby="club-hero-title">
            <picture className="club-hero__media">
              <source media="(max-width: 767px)" srcSet={artUrl('club-frontoffice-2026-v1-mobile.webp')} />
              <img className="club-hero__image" src={artUrl('club-frontoffice-2026-v1.webp')} alt="" width="1440" height="810" />
            </picture>
            <div className="club-hero__content"><p className="eyebrow" lang="en">FRONT OFFICE</p><h2 id="club-hero-title">구단 운영실</h2><p>구단의 현재 상황과 다음 명령을 확인하세요.</p></div>
          </section> : null}
          <section className="club-overview panel" aria-label={lineupScreen ? '라인업 현황' : '구단 현황'}>
            <div className="section-heading"><div><p className="eyebrow" lang="en">{lineupScreen ? 'LINEUP REPORT' : 'CLUB REPORT'}</p><h2>{lineupScreen ? '라인업 현황' : '현재 현황'}</h2></div></div>
            <ul className="club-stat-grid" aria-label={lineupScreen ? '선발·타순·불펜' : '내용'}>
              {view.lines.map((line, i) => <li className="club-stat-card" key={`${line.label}:${i}`}><span>{line.label}</span> <strong>{line.value}</strong></li>)}
            </ul>
          </section>
          {view.advanceProgress ? <p className="notice-card" role="status">{clubAdvanceMessage(view.advanceProgress)}</p> : null}
          {view.advanceBlocked === 'ENGINE_LIMIT' && view.advanceProgress?.stopReason !== 'ENGINE_LIMIT' ? <p className="banner banner-error" role="alert">경기 엔진의 안전 한도로 중지했습니다. 저장 상태를 확인하세요.</p> : null}
          {view.commands.length > 0 ? <section className="panel club-command-panel" aria-label="다음 명령">
            <div className="section-heading"><div><p className="eyebrow" lang="en">NEXT PLAY</p><h2>다음 명령</h2></div></div>
            <nav aria-label="명령" className="club-command-grid mode-nav">
              {view.commands.map(command => <button type="button" className="btn primary" key={command.id} disabled={busy || conflict} onClick={event => { lastCommand.current = event.currentTarget; onCommand(command.type, command.payload); }}>{command.label}</button>)}
            </nav>
          </section> : null}
          {view.links.length > 0 ? <section className="panel club-nav-panel" aria-label="구단 메뉴">
            <div className="section-heading"><div><p className="eyebrow" lang="en">CLUB MENU</p><h2>운영 메뉴</h2></div></div>
            <nav aria-label="이동" className="club-nav-grid mode-nav">
              {onSave ? <Button disabled={busy} onClick={onSave}>저장</Button> : null}
              {view.links.map(link => <Button key={link.screenId} disabled={busy} onClick={() => onOpen(link.screenId)}>{link.label === link.screenId ? SCREEN_TITLES[link.screenId] : link.label}</Button>)}
            </nav>
          </section> : null}
        </>
      ) : null}
    </main>
  );
}
