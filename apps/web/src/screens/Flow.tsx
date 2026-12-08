import { forwardRef, useEffect, useRef, useState, type ReactNode } from 'react';
import { Empty, Button, GameHeader, flowScene, isBusy } from '../ui.js';
import { Illustration } from '../assets/Illustration.js';
import { stateText } from '../screen-states.js';
import type { ScreenState } from '../screen-states.js';
import type { FlowCommand, FlowView, SeasonJobView } from '../model.js';
import { SeasonReview } from './SeasonReview.js';
import { RetirementSummary } from './RetirementSummary.js';

export interface FlowProps {
  view: FlowView | null; state?: ScreenState; seasonJob?: SeasonJobView | null; chronicle?: ReactNode;
  onCommand?: (command: FlowCommand) => void; onBack?: () => void; onReload?: () => void;
}
export function currentFlowCommand(commands: readonly FlowCommand[], selected: FlowCommand | null): FlowCommand | undefined {
  return selected ? commands.find(command => JSON.stringify(command) === JSON.stringify(selected)) : undefined;
}
/** 진로·재도전 흐름. Buttons are exactly the commands the server offered; a command with `confirm` needs a second, explicit tap. */
export function Flow({ view, state = 'ready', seasonJob, chronicle, onCommand, onBack, onReload }: FlowProps) {
  const [asking, setAsking] = useState<FlowCommand | null>(null), [signing, setSigning] = useState<FlowCommand | null>(null), [pressed, setPressed] = useState<string | null>(null);
  const busy = isBusy(state), banner = seasonJob || state === 'ready' || state === 'empty' ? null : stateText('S03', state);
  const focusCommands = view?.commands.filter(c => (['CAREER_SCHOOL_RESOLVE_FOCUS','CAREER_PRO_EVENT_ADVICE','CAREER_KBO_PLAY_RESOLVE_CAMP','CAREER_US_PLAY_RESOLVE_CAMP'].includes(c.type) && c.payload.command === 'CHOOSE_FOCUS' || c.type === 'CAREER_CHOICE_COLLEGE_FOCUS') && Array.isArray(c.payload.focus) && c.payload.focus.length === 4 && c.payload.focus.every(k => typeof k === 'string')) ?? [];
  const showFocusChoice=focusCommands.length===15||focusCommands.length===10&&focusCommands.every(c=>c.type==='CAREER_PRO_EVENT_ADVICE'&&Array.isArray(c.payload.focus)&&c.payload.focus.includes('COMMAND'));
  const focusKey = JSON.stringify(focusCommands);
  const pending = currentFlowCommand(view?.commands ?? [], asking), signCmd = currentFlowCommand(view?.commands ?? [], signing), confirmRef = useRef<HTMLElement>(null), signRef = useRef<HTMLElement>(null);
  // Move focus into the confirmation so keyboard and screen-reader users land on the question.
  useEffect(() => { if (pending) confirmRef.current?.focus(); }, [pending]);
  useEffect(() => { if (signCmd) signRef.current?.focus(); }, [signCmd]);
  useEffect(() => { if (asking && !pending) setAsking(null); if (signing && !signCmd) setSigning(null); }, [asking, pending, signing, signCmd]);
  return (
    <main className="screen game-flow" aria-labelledby="flow-title" aria-busy={busy && !seasonJob} data-screen="FLOW" data-state={state}>
      <GameHeader onBack={onBack} backLabel={seasonJob ? '홈으로' : '커리어로'} />
      {view?.title && /결산|은퇴|졸업|포스트시즌/.test(view.title) ? <Illustration name={flowScene(view.title)} /> : null}
      <h1 id="flow-title" className="screen-title">{seasonJob ? '시즌 진행 중' : view?.title ?? '진행'}</h1>
      {banner ? <p className={`banner banner-${state}`} role={state === 'error' || state === 'conflict' ? 'alert' : 'status'}>{banner}</p> : null}
      {state === 'conflict' && onReload ? <Button primary onClick={onReload}>최신 저장 불러오기</Button> : null}
      {state === 'error' && !view && onReload ? <Button primary onClick={onReload}>다시 불러오기</Button> : null}
      {seasonJob ? (
        <section className="panel season-scoreboard" aria-label="시즌 진행 상황">
          {seasonJob.progress.seasonKey ? <p>{seasonJob.progress.seasonKey} 시즌</p> : null}
          {seasonJob.progress.month !== undefined ? <p>{seasonJob.progress.month}월</p> : null}
          <p id="season-game-count">{seasonJob.progress.completedGames} / {seasonJob.progress.scheduledGames} 경기</p>
          <progress aria-labelledby="season-game-count" {...(seasonJob.progress.scheduledGames > 0
            ? { value: seasonJob.progress.completedGames, max: seasonJob.progress.scheduledGames } : {})} />
          <p>이 화면을 나가도 시즌은 계속 진행됩니다.</p>
        </section>
      ) : view ? (
        <>
          {view.seasonReview ? <SeasonReview review={view.seasonReview} /> : null}
          {view.retirementSummary ? <RetirementSummary summary={view.retirementSummary} /> : null}
          {view.lines.length ? (
            <section className="panel" aria-label="현재 상태">
              <dl className="flow-lines">{view.lines.map(l => <div key={`${l.label}:${l.value}`}><dt>{l.label}</dt><dd>{l.value}</dd></div>)}</dl>
            </section>
          ) : null}
          {view.notice ? <p className="notice-card" role="status">{view.notice}</p> : null}
          {signCmd?.sign ? (
            <SignCard ref={signRef} name={signCmd.sign.name} label={signCmd.label} busy={busy} onSign={() => { setSigning(null); onCommand?.(signCmd); }} onCancel={() => setSigning(null)} />
          ) : pending ? (
            <section ref={confirmRef} tabIndex={-1} className="confirm-card" role="alertdialog" aria-labelledby="flow-confirm" aria-describedby="flow-confirm">
              <Illustration name="warn" />
              <p id="flow-confirm"><strong>{pending.confirm}</strong></p>
              <div className="actions">
                <Button danger busy={busy} onClick={() => { setAsking(null); if (pending.sign) setSigning(pending); else onCommand?.(pending); }}>{pending.label}</Button>
                <Button onClick={() => setAsking(null)}>취소</Button>
              </div>
            </section>
          ) : (
            <div className="actions" role="group" aria-label="다음 행동">
              {showFocusChoice ? <FocusChoice key={focusKey} commands={focusCommands} busy={busy} onCommand={onCommand} /> : null}
              {view.commands.filter(c => !showFocusChoice || !focusCommands.includes(c)).map((c, i) => (
                <div key={c.id} className="cmd">
                  <Button primary={i === 0 && !c.confirm} busy={busy} describedBy={c.facts?.length ? `facts-${c.id}` : undefined} onClick={() => (c.confirm ? setAsking(structuredClone(c)) : c.sign ? setSigning(structuredClone(c)) : (setPressed(c.id), onCommand?.(c)))}>{busy && pressed === c.id ? '진행 중…' : c.label}</Button>
                  {c.facts?.length ? <dl id={`facts-${c.id}`} className="cmd-facts">{c.facts.map(f => <div key={f.label}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}</dl> : null}
                </div>
              ))}
              {view.commands.length === 0 ? <Empty>지금 선택할 수 있는 행동이 없습니다.</Empty> : null}
            </div>
          )}
          {!pending && !signCmd ? chronicle : null}
        </>
      ) : state === 'ready' ? <Empty>진행할 단계를 찾지 못했습니다. 커리어 화면으로 돌아가세요.</Empty> : null}
    </main>
  );
}

export function matchingFocusCommand(commands: readonly FlowCommand[], selected: readonly string[], allowPartial=false): FlowCommand | undefined {
  if ((allowPartial ? selected.length > 4 : selected.length !== 4) || new Set(selected).size !== selected.length) return undefined;
  return commands.find(c => {
    const focus=c.payload.focus;
    return Array.isArray(focus)&&focus.length===4&&focus.every(k=>typeof k==='string')&&selected.every(k=>focus.includes(k));
  });
}

function FocusChoice({ commands, busy, onCommand }: { commands: readonly FlowCommand[]; busy: boolean; onCommand?: ((command: FlowCommand) => void) | undefined }) {
  const [selected, setSelected] = useState<string[]>([]);
  const labels = new Map<string, string>();
  for (const command of commands) {
    const keys = command.payload.focus as string[], names = command.label.split(' · ');
    keys.forEach((key, i) => { if (names[i]) labels.set(key, names[i]!); });
  }
  const match = matchingFocusCommand(commands, selected);
  return <fieldset disabled={busy} className="panel">
    <legend>{commands.length===10?'제구를 포함해 집중 육성 능력 4개 선택':'집중 육성 능력 4개 선택'}</legend>
    <p aria-live="polite">{selected.length}/4개 선택</p>
    {[...labels].map(([key, label]) => <label key={key} style={{ display: 'block' }}>
      <input type="checkbox" checked={selected.includes(key)} disabled={!selected.includes(key) && !matchingFocusCommand(commands,[...selected,key],true)}
        onChange={() => setSelected(previous => previous.includes(key) ? previous.filter(k => k !== key) : [...previous, key])} /> {label}
    </label>)}
    <Button primary busy={busy} disabled={!match} onClick={() => { if (match) onCommand?.(match); }}>선택 완료</Button>
  </fieldset>;
}

/** Display-only signing step before a contract command: signing sends the unchanged command once; nothing is stored or added to the payload. */
const SignCard = forwardRef<HTMLElement, { name: string; label: string; busy: boolean; onSign: () => void; onCancel: () => void }>(function SignCard({ name, label, busy, onSign, onCancel }, ref) {
  const canvas = useRef<HTMLCanvasElement>(null), [drawn, setDrawn] = useState(false), last = useRef<{ x: number; y: number } | null>(null);
  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => { const r = e.currentTarget.getBoundingClientRect(); return { x: (e.clientX - r.left) * (e.currentTarget.width / r.width), y: (e.clientY - r.top) * (e.currentTarget.height / r.height) }; };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ctx = canvas.current?.getContext('2d'), p = pos(e); if (!last.current || !ctx) return;
    ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.strokeStyle = '#1b2430'; ctx.beginPath(); ctx.moveTo(last.current.x, last.current.y); ctx.lineTo(p.x, p.y); ctx.stroke(); last.current = p; setDrawn(true);
  };
  const clear = () => { const c = canvas.current; c?.getContext('2d')?.clearRect(0, 0, c.width, c.height); setDrawn(false); };
  return (
    <section ref={ref} tabIndex={-1} className="sign-card" aria-labelledby="sign-title">
      <p id="sign-title"><strong>{label}</strong> 전에 서명해 주세요. 서명은 확인용이며 기록되지 않습니다.</p>
      <Button primary busy={busy} onClick={onSign}>{name} 이름으로 서명</Button>
      <p className="muted">또는 손으로 서명 (선택)</p>
      <canvas ref={canvas} className="sign-pad" width={600} height={160} role="img" aria-label="손글씨 서명 영역"
        onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); last.current = pos(e); }} onPointerMove={move} onPointerUp={() => { last.current = null; }} onPointerCancel={() => { last.current = null; }} />
      <div className="actions">
        <Button busy={busy} disabled={!drawn} onClick={onSign}>손글씨로 서명</Button>
        <Button onClick={clear} disabled={!drawn}>지우기</Button>
        <Button onClick={onCancel}>취소</Button>
      </div>
    </section>
  );
});
