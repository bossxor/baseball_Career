import { ScreenFrame, Button, isBusy } from '../ui.js';
import { stateText } from '../screen-states.js';
import type { ScreenState } from '../screen-states.js';
import type { DecisionView, PlayScreenId } from '../model.js';

export interface DecisionProps {
  view: DecisionView | null; screenId: PlayScreenId; state?: ScreenState;
  selectedId?: string | null;
  onSelect?: (optionId: string) => void;
  onConfirm?: () => void;
  onBack?: () => void;
  onReload?: () => void;
}
/** Summary and available options remain separate; a stale or disabled option cannot be confirmed. */
export function Decision({ view, screenId, state = 'ready', selectedId = null, onSelect, onConfirm, onBack, onReload }: DecisionProps) {
  const busy = isBusy(state), conflict = state === 'conflict';
  const frame = { ...(onBack ? { onBack } : {}), ...(onReload ? { onReload } : {}) };
  if (!view || view.options.length === 0) {
    return (
      <ScreenFrame id={screenId} state={state === 'ready' ? 'empty' : state} {...frame}>
        {state === 'ready' || state === 'empty' ? <p className="empty">{stateText(screenId, 'empty')}</p> : null}
        {state === 'error' && onReload ? <Button primary onClick={onReload}>다시 시도</Button> : null}
        {onBack ? <Button onClick={onBack}>돌아가기</Button> : null}
      </ScreenFrame>
    );
  }
  const selected = view.options.find(o => o.id === selectedId && !o.disabledReason);
  return (
    <ScreenFrame id={screenId} state={state} {...frame}>
      {view.notice ? <p className="notice-card" role="status">{view.notice}</p> : null}
      <div className="decision-grid">
        <section className="decision-summary panel" aria-label="요약">
          <div className="section-heading"><div><p className="eyebrow" lang="en">GAME REPORT</p><h2>현재 상황</h2></div></div>
          {view.summary.length === 0 ? <p className="empty">{stateText(screenId, 'empty')}</p> : (
            <dl className="records">{view.summary.map((r, i) => <div key={`${r.label}:${i}`}><dt>{r.label}</dt><dd>{r.value}</dd></div>)}</dl>
          )}
        </section>
        <section className="decision-options panel" aria-label="선택지">
          <div className="section-heading"><div><p className="eyebrow" lang="en">YOUR CALL</p><h2>나의 선택</h2></div></div>
          <fieldset><legend>선택</legend>
            {view.options.map(o => (
              <div key={o.id}>
                <label className={selectedId === o.id ? 'choice on' : 'choice'}>
                  <input type="radio" name={`${screenId}-opt`} value={o.id} checked={selectedId === o.id}
                    disabled={busy || conflict || !!o.disabledReason} aria-describedby={o.disabledReason ? `why-${o.id}` : undefined}
                    onChange={() => onSelect?.(o.id)} />
                  <span>{o.label}</span>
                </label>
                {o.disabledReason ? <p id={`why-${o.id}`} className="muted">{o.disabledReason}</p> : null}
              </div>
            ))}
          </fieldset>
          <div className="actions">
            <Button primary busy={busy} disabled={!selected || conflict} onClick={onConfirm}>확정</Button>
          </div>
        </section>
      </div>
    </ScreenFrame>
  );
}
