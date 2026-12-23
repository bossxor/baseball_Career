import { useState } from 'react';
import type { ClubScreen } from '../model.js';
import { Button } from '../ui.js';

type Choice = { revision: number; down: string; up: string };
export function RosterExchange({ exchange, lines, disabled, onCommand }: {
  exchange: NonNullable<ClubScreen['rosterExchange']>; lines: ClubScreen['lines']; disabled: boolean;
  onCommand: (type: string, payload: Record<string, unknown>) => void;
}) {
  const [selection, setSelection] = useState<Choice | null>(null);
  const [submitted, setSubmitted] = useState<Choice | null>(null);
  const { eligible, gameRevision: revision } = exchange;
  const choice = selection?.revision === revision ? selection : { revision, down: '', up: '' };
  const { down, up } = choice;
  const candidates = (down && eligible[down]) || [];
  const byKey = new Map(lines.filter(line => line.playerKey).map(line => [line.playerKey!, line]));
  const accepted = submitted && revision === submitted.revision + 1 &&
    byKey.get(submitted.down)?.label === '2군' && byKey.get(submitted.up)?.label === '1군';
  return <details className="play-area-panel roster-exchange">
    <summary>1·2군 승강</summary>
    <div className="roster-exchange-fields">
    {accepted && <p role="status">승강을 저장했습니다. 1군 등록: {byKey.get(submitted.up)?.value}</p>}
    {exchange.locked ? <p className="muted">진행 중인 경기 또는 시즌 결산 중에는 명단을 바꿀 수 없습니다.</p>
      : !Object.keys(eligible).length ? <p className="muted">현재 교체할 수 있는 선수가 없습니다.</p>
      : <>
        <p className="muted">1군 {lines.filter(line => line.label === '1군').length}명을 유지하며 한 명씩 교체합니다. 내릴 선수를 고르면 필수 포지션과 인원 조건을 충족하는 후보만 표시됩니다.</p>
        <label>2군으로 내릴 선수
          <select disabled={disabled} value={down} onChange={e => setSelection({ revision, down: e.target.value, up: '' })}>
            <option value="">1군 선수 선택</option>
            {lines.filter(row => row.playerKey && eligible[row.playerKey]?.length).map(row =>
              <option key={row.playerKey} value={row.playerKey}>{row.value}</option>)}
          </select>
        </label>
        <label>1군으로 올릴 선수
          <select disabled={disabled || !down} value={up} onChange={e => setSelection({ revision, down, up: e.target.value })}>
            <option value="">2군 선수 선택</option>
            {candidates.map(key => <option key={key} value={key}>{byKey.get(key)?.value}</option>)}
          </select>
        </label>
        {down && up && candidates.includes(up) && <div className="roster-exchange-review">
          <p><strong>변경 내용 확인</strong></p>
          <p>2군 이동: {byKey.get(down)?.value}<br/>1군 등록: {byKey.get(up)?.value}</p>
          <p className="muted">내리는 선수가 저장된 라인업에 있다면 해당 라인업이 해제됩니다. 불펜에 등록된 선수라면 다음 경기 전에 불펜도 확인하세요.</p>
          <Button primary disabled={disabled} onClick={() => {
            setSubmitted(choice); onCommand('CLUB_FIRST_TEAM', { demote: down, promote: up, gameRevision: revision });
          }}>승강 확정</Button>
          <Button disabled={disabled} onClick={() => setSelection(null)}>변경 취소</Button>
        </div>}
      </>}
    </div>
  </details>;
}
