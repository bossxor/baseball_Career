import { ScreenFrame, Button, isBusy } from '../ui.js';
import { isPlayScreen, stateText } from '../screen-states.js';
import type { ScreenState } from '../screen-states.js';
import { PROGRESS_LABELS } from '../model.js';
import type { CareerView, ProgressMode } from '../model.js';

export interface CareerProps {
  view: CareerView | null; state?: ScreenState; mode?: ProgressMode;
  onMode?: (mode: ProgressMode) => void; onAction?: (actionId: string, mode: ProgressMode) => void; onBack?: () => void; onReload?: () => void;
}
/** S03: current player/season is the scoreboard; actual choices come from nextActions. */
export function Career({ view, state = 'ready', mode, onMode, onAction, onBack, onReload }: CareerProps) {
  const busy = isBusy(state), conflict = state === 'conflict';
  const frame = { ...(onBack ? { onBack } : {}), ...(onReload ? { onReload } : {}) };
  if (!view) {
    return <ScreenFrame id="S03" state={state} {...frame}>
      {state === 'ready' || state === 'empty' ? <p className="empty">{stateText('S03', 'empty')}</p> : null}
      {state === 'error' && onReload ? <Button primary onClick={onReload}>다시 시도</Button> : null}
    </ScreenFrame>;
  }
  const current = mode ?? view.progress.mode;
  const modes = [...new Set<ProgressMode>([view.progress.mode, ...view.progress.alternatives])];
  return (
    <ScreenFrame id="S03" state={state} {...frame}>
      <section className="career-overview panel" aria-label="선수">
        <div className="career-overview__identity">
          <p className="eyebrow" lang="en">PLAYER CAREER</p>
          <h2>{view.protagonist.name}</h2>
          <p>{view.protagonist.kindLabel} · {view.protagonist.positionLabel} · {view.protagonist.ageLabel}</p>
        </div>
        <div className="career-overview__stage">
          <p className="eyebrow" lang="en">CURRENT SEASON</p>
          <h3>{view.stage.teamName}</h3>
          <dl className="career-stage-list records"><div><dt>리그</dt><dd>{view.stage.leagueLabel}</dd></div><div><dt>시즌</dt><dd>{view.stage.seasonLabel}</dd></div><div><dt>진행</dt><dd>{view.stage.phaseLabel}</dd></div></dl>
        </div>
      </section>
      {view.pendingEventTitle ? <p className="notice-card" role="status">처리할 사건이 있습니다: {view.pendingEventTitle}</p> : null}
      <div className="career-grid">
        <section className="career-action-panel panel" aria-label="진행 방식">
          <div className="section-heading"><div><p className="eyebrow" lang="en">ON DECK</p><h2>다음 플레이</h2></div></div>
          <fieldset><legend>진행 단위</legend>
            {modes.map(m => (
              <label key={m} className={current === m ? 'choice on' : 'choice'}>
                <input type="radio" name="progress-mode" value={m} checked={current === m} disabled={busy || conflict || !!view.pendingEventTitle} onChange={() => onMode?.(m)} />
                <span>{PROGRESS_LABELS[m]}</span>
              </label>
            ))}
          </fieldset>
          <div className="actions" role="group" aria-label="다음 행동">
            {view.nextActions.map(a => {
              // App handles open:Sxx as a read-only route change. A stale save
              // cannot execute a command/advance until its revision is reloaded.
              const readOnly = a.id.startsWith('open:') && isPlayScreen(a.id.slice(5));
              return <div key={a.id}>
                <Button primary={a.primary} busy={busy} disabled={!!a.disabledReason || (conflict && !readOnly)} describedBy={a.disabledReason ? `why-${a.id}` : undefined} onClick={() => onAction?.(a.id, current)}>{a.label}</Button>
                {a.disabledReason ? <p id={`why-${a.id}`} className="muted">{a.disabledReason}</p> : null}
              </div>;
            })}
          </div>
        </section>
        <section className="career-recent-panel panel" aria-label="최근 기록">
          <div className="section-heading"><div><p className="eyebrow" lang="en">SCORECARD</p><h2>최근 기록</h2></div></div>
          {view.recentRecords.length === 0 ? <p className="empty">{stateText('S03', 'empty')}</p> : (
            <dl className="career-stat-grid records">{view.recentRecords.map((r, i) => <div key={`${r.label}:${i}`}><dt>{r.label}</dt><dd>{r.value}</dd></div>)}</dl>
          )}
        </section>
      </div>
    </ScreenFrame>
  );
}
