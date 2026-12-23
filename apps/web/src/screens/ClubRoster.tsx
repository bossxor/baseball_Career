import { clubPlayerHash } from '../club.js';
import type { ClubScreen } from '../model.js';

export interface RosterFilter { tier: string; search: string }
export const allRoster: RosterFilter = { tier: '', search: '' };

export function ClubRoster({ saveId, lines, filter, onFilter, onPick }: {
  saveId: string; lines: ClubScreen['lines']; filter: RosterFilter;
  onFilter: (filter: RosterFilter) => void; onPick: (playerKey: string) => void;
}) {
  const search = filter.search.trim().toLocaleLowerCase('ko');
  const rows = lines.filter(line => (!filter.tier || line.label === filter.tier)
    && (!search || line.value.toLocaleLowerCase('ko').includes(search)));
  return <section className="club-roster play-area-panel" aria-labelledby="club-roster-label">
    <h2 id="club-roster-label">등록 선수</h2>
    <p className="muted">선수를 선택하면 능력치와 계약을 볼 수 있습니다.</p>
    <label className="roster-search">선수 검색
      <input type="search" placeholder="이름 또는 포지션" value={filter.search}
        onChange={event => onFilter({ ...filter, search: event.target.value })} />
    </label>
    <div className="roster-tiers" role="group" aria-label="선수단 구분">
      {['', ...new Set(lines.map(line => line.label))].map(tier =>
        <button key={tier} type="button" aria-pressed={filter.tier === tier} onClick={() => onFilter({ ...filter, tier })}>
          {tier || '전체'}
        </button>)}
    </div>
    <p className="muted" role="status">선수 {rows.length}명</p>
    {rows.length ? <ul aria-label="선수 목록">{rows.map((line, index) =>
      <li key={line.playerKey ?? index}>{line.playerKey
        ? <a href={clubPlayerHash(saveId, line.playerKey)} data-player-key={line.playerKey} onClick={() => onPick(line.playerKey!)}>
            <span className="roster-tier">{line.label}</span><span>{line.value}</span><span aria-hidden="true">›</span>
          </a>
        : <span className="roster-static">{line.label} · {line.value}</span>}</li>)}</ul>
      : <div><p>조건에 맞는 선수가 없습니다.</p>
        {(filter.search || filter.tier) && <button type="button" className="btn" onClick={() => onFilter(allRoster)}>검색 조건 지우기</button>}</div>}
  </section>;
}
