import { ScreenFrame, Button, isBusy } from '../ui.js';
import { stateText } from '../screen-states.js';
import type { ScreenState } from '../screen-states.js';
import type { HomeData } from '../model.js';
import { artUrl } from '../art.js';

export interface HomeProps {
  data: HomeData | null; state?: ScreenState; showSaves?: boolean; logo?: string;
  onResume?: (saveId: string) => void; onSelect?: (saveId: string) => void; onToggleSaves?: () => void;
  onNew?: (mode: 'CAREER' | 'CLUB') => void; onSettings?: () => void; onReload?: () => void;
}
/** S01: make the confirmed save and the two starting modes unmistakably distinct.
 * Never turn an unavailable save list into a false empty state or invite a new game during recovery. */
export function Home({ data, state = 'ready', showSaves = false, logo, onResume, onSelect, onToggleSaves, onNew, onSettings, onReload }: HomeProps) {
  const busy = isBusy(state), empty = data?.saves.length === 0;
  const resumeSave = data?.saves.find(save => save.saveId === data.resume?.saveId);
  const resume = resumeSave ? data?.resume : null;
  const blockNew = !data || busy || state === 'error' || state === 'conflict';
  const listVisible = showSaves || !resume;
  // A confirmed empty save list has exactly one pair of primary entry actions,
  // in the hero so first-run mobile players do not have to scroll to discover them.
  const firstRun = empty && !!onNew;
  const heroResume = !!resume && !!resumeSave && !!onResume;
  const ModeGrid = firstRun ? 'div' : 'nav';
  return (
    <ScreenFrame id="S01" state={state} {...(onReload ? { onReload } : {})}>
      <section className={`home-hero${firstRun ? ' home-hero--first-run' : heroResume ? ' home-hero--returning' : ''}`} aria-labelledby="home-hero-title">
        <picture className="home-hero__media">
          <source media="(max-width: 767px)" srcSet={artUrl('home-hero-2026-v1-mobile.webp')} />
          <img className="home-hero__image" src={artUrl('home-hero-2026-v1.webp')} alt="" width="1440" height="810" fetchPriority="high" />
        </picture>
        <div className="home-hero__content">
          <p className="home-hero__eyebrow">{logo ? <img src={logo} alt="" width="40" height="40" /> : null}<span>선수 커리어 · 구단 운영</span></p>
          <h2 className="home-hero__title" id="home-hero-title">다시, 플레이볼</h2>
          <p className="home-hero__description">당신의 야구는, 다시 시작된다.</p>
          {firstRun ? <nav className="home-hero__actions" aria-label="모드">
            <Button primary disabled={blockNew} describedBy="home-career-mode-description" onClick={() => onNew?.('CAREER')}>새 커리어</Button>
            <Button disabled={blockNew} describedBy="home-club-mode-description" onClick={() => onNew?.('CLUB')}>새 구단</Button>
          </nav> : heroResume && resume && resumeSave ? <div className="home-hero__resume">
            <p id="home-hero-resume-context" className="home-hero__resume-label">최근 저장 · <strong>{resumeSave.title}</strong></p>
            <Button primary busy={busy} disabled={state === 'error'} describedBy="home-hero-resume-context" onClick={() => onResume?.(resume.saveId)}>이어하기</Button>
          </div> : null}
        </div>
      </section>
      {state === 'error' && onReload ? <section className="home-section" aria-label="저장 확인"><Button primary onClick={onReload}>저장 다시 확인</Button></section> : null}
      {data && (data.saves.length > 0 || (empty && state === 'ready')) ? (
        <section className="home-resume panel" aria-label={empty ? '시작' : '이어하기'}>
          <div className="section-heading"><div><p className="eyebrow" lang="en">MY SAVES</p><h2>{state === 'error' ? '최근 확인한 게임' : '나의 게임'}</h2></div>{data.archiveCount > 0 ? <p className="muted">보관한 선수 {data.archiveCount}명</p> : null}</div>
          {empty ? <p className="empty">{stateText('S01', 'empty')}</p> : (
            <>
              {resume && resumeSave ? <div className="home-resume__details">
                <div><p className="eyebrow">최근 저장</p><strong className="home-resume__name">{resumeSave.title}</strong><p className="muted">{resume.label} · {resumeSave.savedAtLabel}</p></div>
                {!heroResume ? <Button primary busy={busy} disabled={state === 'error' || !onResume} onClick={() => onResume?.(resume.saveId)}>이어하기</Button> : null}
              </div> : null}
              {resume && data.saves.length > 1 ? <button type="button" className="btn" aria-expanded={showSaves} disabled={busy || state === 'error'} onClick={onToggleSaves}>다른 게임 선택</button> : null}
              {listVisible ? (
                <ul className="save-list" aria-label="저장된 게임">
                  {data.saves.map(s => (
                    <li key={s.saveId}>
                      <button type="button" className="save-card" disabled={busy || state === 'error' || !onSelect} onClick={() => onSelect?.(s.saveId)}>
                        <strong>{s.title}</strong><span>{s.mode === 'CAREER' ? '커리어' : '구단'} · {s.seasonLabel} · {s.phaseLabel}</span><span className="muted">{s.savedAtLabel}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          )}
        </section>
      ) : null}
      {onNew ? <section className="home-section" aria-labelledby="home-modes-title">
        <div className="section-heading"><div><p className="eyebrow" lang="en">NEW GAME</p><h2 id="home-modes-title">새로운 시즌</h2></div></div>
        <ModeGrid {...(firstRun ? {} : { 'aria-label': '모드' })} className="home-mode-grid">
          <article className="home-mode-card home-mode-card--career">
            <p className="home-mode-card__tag" lang="en">PLAYER CAREER</p>
            <h3 className="home-mode-card__title">선수 커리어</h3>
            <p id="home-career-mode-description" className="home-mode-card__description">선수를 만들고, 고교 야구에서 진로와 성장 계획을 선택하세요.</p>
            {!firstRun ? <Button disabled={blockNew} describedBy="home-career-mode-description" onClick={() => onNew('CAREER')}>새 커리어</Button> : null}
          </article>
          <article className="home-mode-card home-mode-card--club">
            <p className="home-mode-card__tag" lang="en">CLUB MANAGEMENT</p>
            <h3 className="home-mode-card__title">구단 운영</h3>
            <p id="home-club-mode-description" className="home-mode-card__description">운영할 구단을 선택하고, 선수단과 라인업, 시즌 일정을 관리하세요.</p>
            {!firstRun ? <Button disabled={blockNew} describedBy="home-club-mode-description" onClick={() => onNew('CLUB')}>새 구단</Button> : null}
          </article>
        </ModeGrid>
      </section> : null}
      {onSettings ? <nav aria-label="관리" className="mode-nav"><Button disabled={busy || state === 'error' || state === 'conflict'} onClick={onSettings}>설정</Button></nav> : null}
    </ScreenFrame>
  );
}
