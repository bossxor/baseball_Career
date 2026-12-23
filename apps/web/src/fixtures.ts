import type { PlayballApi } from './api.js';
import type {
  CareerView, ChooseReceipt, ClubCreateRequest, ClubReadback, ClubScreen, ClubScreenId, CreationReceipt, CreationRequest, DecisionView, FlowView, HomeData, NextAction, PlayScreenId, ProgressMode, SaveSummary,
} from './model.js';
import { CLUB_CHOICES } from './club.js';
import { POSITION_LABELS } from './creation.js';
import { M5_IDS, PLAY_SCREEN_IDS, SCREEN_TITLES } from './screen-states.js';

type Phase = 'season' | 'settle' | 'path' | 'draft' | 'contract' | 'retired';
interface FixtureSave {
  summary: SaveSummary; request: CreationRequest; day: number; phase: Phase;
  pendingEvent: boolean; styleLeft: number; boostLeft: number; lastChoice?: string;
}

type Catalog = { summary: DecisionView['summary']; options: DecisionView['options']; notice?: string };

const m4Catalogs: Partial<Record<PlayScreenId, Catalog>> = {
  S04: {
    summary: [{ label: '타율', value: '.312' }, { label: '평가', value: '드래프트 후보' }],
    options: [{ id: 'to-path', label: '졸업 진로로', primary: true }],
  },
  S28: {
    summary: [{ label: '국내', value: '드래프트 참가' }, { label: '대학', value: '비교 가능' }],
    options: [
      { id: 'to-draft', label: '드래프트 참가', primary: true },
      { id: 'college', label: '대학 진학' },
      { id: 'us', label: '미국 제안 조회', disabledReason: '유효 미국 제안이 없습니다.' },
    ],
    notice: '조회만으로 진로가 고정되지 않습니다.',
  },
  S05: {
    summary: [{ label: '지명', value: 'KBO 3라운드 · 가상구단' }],
    options: [
      { id: 'accept', label: '수락', primary: true },
      { id: 'retry', label: '재도전' },
      { id: 'end', label: '종료' },
    ],
  },
  S06: {
    summary: [{ label: '사건', value: '선택이 필요한 사건' }],
    options: [
      { id: 'opt-a', label: '집중 훈련', primary: true },
      { id: 'opt-b', label: '휴식' },
    ],
  },
  S07: {
    summary: [{ label: '시즌', value: '고교 3학년' }, { label: '능력 변화', value: '접촉 +2' }],
    options: [{ id: 'next', label: '다음', primary: true }, { id: 'detail', label: '상세' }],
  },
  S08: {
    summary: [{ label: '제안', value: '연봉 4,500만 · 1년 · 육성' }],
    options: [
      { id: 'accept', label: '수락', primary: true },
      { id: 'reject', label: '거절' },
      { id: 'retire', label: '은퇴' },
    ],
  },
  S09: {
    summary: [{ label: '사유', value: '커리어 종료' }, { label: '보관', value: '준비됨' }],
    options: [{ id: 'archive', label: '보관함', primary: true }, { id: 'new', label: '새 게임' }],
  },
  S22: {
    summary: [{ label: '현재 유형', value: '균형' }, { label: '남은 변경', value: '1회' }],
    options: [
      { id: 'keep', label: '유지', primary: true },
      { id: 'power', label: '파워형' },
      { id: 'contact', label: '컨택형' },
    ],
  },
  S23: {
    summary: [{ label: '남은 강화', value: '1회' }, { label: '상한', value: '능력 +3' }],
    options: [
      { id: 'basic', label: '기본', primary: true },
      { id: 'challenge', label: '도전' },
      { id: 'rest', label: '휴식' },
      { id: 'skip', label: '건너뛰기' },
    ],
  },
};

const stub = (screenId: PlayScreenId): Catalog => {
  if (screenId === 'S20') {
    return {
      summary: [{ label: '화면', value: SCREEN_TITLES.S20 }, { label: '백업', value: '서버 소유 READY 파일' }],
      options: [
        { id: 'backup', label: '게임 백업 만들기', primary: true },
        { id: 'back', label: '돌아가기' },
      ],
      notice: '실제 백업·복원은 API /backups · /restores (M7). fixture는 안내만.',
    };
  }
  if (screenId === 'S45') {
    return {
      summary: [{ label: '화면', value: SCREEN_TITLES.S45 }, { label: '내보내기', value: '연대기 JSON' }],
      options: [
        { id: 'export-json', label: '연대기 기록 내려받기', primary: true },
        { id: 'back', label: '돌아가기' },
      ],
      notice: '게임 백업이 아님. API /exports/chronicle (M7). PNG 카드는 후속.',
    };
  }
  return {
    summary: [{ label: '화면', value: SCREEN_TITLES[screenId] }],
    options: [{ id: 'back', label: '돌아가기', primary: true }],
    notice: 'M5 셸 — 엔진·구단 연동 전 스텁',
  };
};

const catalog = (screenId: PlayScreenId): Catalog => m4Catalogs[screenId] ?? stub(screenId);

/** In-memory stand-in for the server (not persisted, no accounts). Same commandId → same result. */
export function createFixtureApi(): PlayballApi {
  const saves = new Map<string, FixtureSave>(), created = new Map<string, string>();
  const acted = new Map<string, CareerView>(), chosen = new Map<string, ChooseReceipt>();
  const clubs = new Map<string, { summary: SaveSummary; started: boolean; lineup: boolean }>();
  const clubCreated = new Map<string, string>(), clubCommands = new Map<string, string>();

  const view = (s: FixtureSave): CareerView => {
    const p = s.request, week = Math.floor(s.day / 7) + 1;
    const nextActions: NextAction[] = [];
    if (s.phase === 'retired') {
      nextActions.push({ id: 'open:S09', label: '은퇴 결과', kind: 'OPEN_SCREEN', primary: true });
    } else if (s.pendingEvent) {
      nextActions.push({ id: 'open:S06', label: '사건 확인', kind: 'EVENT', primary: true });
    } else if (s.phase === 'settle') {
      nextActions.push({ id: 'open:S04', label: '고교 결산', kind: 'OPEN_SCREEN', primary: true });
    } else if (s.phase === 'path') {
      nextActions.push({ id: 'open:S28', label: '졸업 진로', kind: 'OPEN_SCREEN', primary: true });
    } else if (s.phase === 'draft') {
      nextActions.push({ id: 'open:S05', label: '드래프트', kind: 'OPEN_SCREEN', primary: true });
    } else if (s.phase === 'contract') {
      nextActions.push({ id: 'open:S08', label: '계약 제안', kind: 'OPEN_SCREEN', primary: true });
      nextActions.push({ id: 'open:S07', label: '시즌 결산', kind: 'OPEN_SCREEN' });
    } else {
      nextActions.push({ id: 'advance', label: '진행', kind: 'ADVANCE', primary: true });
      if (s.styleLeft > 0) nextActions.push({ id: 'open:S22', label: '유형 변경', kind: 'PLAN' });
      if (s.boostLeft > 0) nextActions.push({ id: 'open:S23', label: '강화', kind: 'PLAN' });
      nextActions.push({ id: 'open:S10', label: '보관함', kind: 'OPEN_SCREEN' });
      nextActions.push({ id: 'open:S20', label: '저장', kind: 'OPEN_SCREEN' });
      nextActions.push({ id: 'open:S21', label: '설정', kind: 'OPEN_SCREEN' });
      nextActions.push({ id: 'records', label: '기록 보기', kind: 'RECORDS' });
    }
    return {
      saveId: s.summary.saveId,
      protagonist: { name: p.name, kindLabel: p.kind === 'HITTER' ? '타자' : '투수', positionLabel: POSITION_LABELS[p.position] ?? p.position, ageLabel: '18세' },
      stage: { leagueLabel: '고교', teamName: '가상고등학교', seasonLabel: '고교 3학년', phaseLabel: s.phase === 'season' ? `${week}주차` : s.phase },
      progress: { mode: 'NEXT_MAJOR_EVENT', alternatives: ['ONE_GAME', 'ONE_WEEK'] },
      pendingEventTitle: s.pendingEvent ? '선택이 필요한 사건' : null,
      recentRecords: s.day === 0 ? [] : [{ label: '진행한 날', value: `${s.day}일` }],
      nextActions,
    };
  };

  return {
    async home(): Promise<HomeData> {
      const list = [...saves.values()].map(s => s.summary).concat([...clubs.values()].map(s => s.summary));
      return { saves: list, archiveCount: 0, resume: list.length ? { saveId: list[0]!.saveId, label: list[0]!.phaseLabel } : null };
    },
    async career(saveId: string): Promise<CareerView> {
      const s = saves.get(saveId);
      if (!s) throw new Error('NOT_FOUND');
      return view(s);
    },
    async create(request: CreationRequest): Promise<CreationReceipt> {
      const prior = created.get(request.commandId);
      if (prior) return { saveId: prior };
      const saveId = `fixture-${saves.size + 1}`;
      saves.set(saveId, {
        summary: { saveId, mode: 'CAREER', title: request.name, seasonLabel: '고교 3학년', phaseLabel: '시작', savedAtLabel: '방금', revision: 1 },
        request, day: 0, phase: 'season', pendingEvent: false, styleLeft: 1, boostLeft: 1,
      });
      created.set(request.commandId, saveId);
      return { saveId };
    },
    async act(saveId: string, actionId: string, mode: ProgressMode, commandId: string): Promise<CareerView> {
      const s = saves.get(saveId);
      if (!s) throw new Error('NOT_FOUND');
      const prior = acted.get(commandId);
      if (prior) return prior;
      if (actionId === 'advance') {
        s.day += mode === 'ONE_GAME' ? 1 : mode === 'ONE_WEEK' ? 7 : 3;
        if (s.day >= 21) { s.phase = 'settle'; s.pendingEvent = false; }
        else if (s.day > 0 && s.day % 3 === 0) s.pendingEvent = true;
        s.summary = { ...s.summary, phaseLabel: `${Math.floor(s.day / 7) + 1}주차`, revision: s.summary.revision + 1 };
      }
      const out = view(s);
      acted.set(commandId, out);
      return out;
    },
    async flow(): Promise<FlowView | null> { return null; },
    async flowCommand(): Promise<FlowView | null> { return null; },
    async decision(saveId: string, screenId: PlayScreenId): Promise<DecisionView> {
      const s = saves.get(saveId);
      if (!s) throw new Error('NOT_FOUND');
      if (!PLAY_SCREEN_IDS.has(screenId)) throw new Error('NOT_FOUND');
      const base = catalog(screenId);
      let options = base.options;
      if (screenId === 'S22' && s.styleLeft <= 0) options = [];
      if (screenId === 'S23' && s.boostLeft <= 0) options = [];
      return { screenId, saveId, summary: base.summary, options, notice: base.notice ?? null };
    },
    async choose(saveId: string, screenId: PlayScreenId, optionId: string, commandId: string): Promise<ChooseReceipt> {
      const s = saves.get(saveId);
      if (!s) throw new Error('NOT_FOUND');
      const prior = chosen.get(commandId);
      if (prior) return prior;
      s.lastChoice = `${screenId}:${optionId}`;
      s.summary = { ...s.summary, revision: s.summary.revision + 1 };
      let next: ChooseReceipt['next'] = { kind: 'career' };
      if (screenId === 'S06') { s.pendingEvent = false; s.day += 1; }
      else if (screenId === 'S04' && optionId === 'to-path') { s.phase = 'path'; next = { kind: 'screen', screenId: 'S28' }; }
      else if (screenId === 'S28' && optionId === 'to-draft') { s.phase = 'draft'; next = { kind: 'screen', screenId: 'S05' }; }
      else if (screenId === 'S28' && optionId === 'college') { next = { kind: 'screen', screenId: 'S34' }; }
      else if (screenId === 'S28') { s.phase = 'season'; }
      else if (screenId === 'S05' && optionId === 'accept') { s.phase = 'contract'; }
      else if (screenId === 'S05' && optionId === 'end') { s.phase = 'retired'; next = { kind: 'screen', screenId: 'S09' }; }
      else if (screenId === 'S08' && optionId === 'retire') { s.phase = 'retired'; next = { kind: 'screen', screenId: 'S09' }; }
      else if (screenId === 'S08' && optionId === 'accept') { s.phase = 'season'; s.pendingEvent = false; }
      else if (screenId === 'S09' && optionId === 'archive') { next = { kind: 'screen', screenId: 'S10' }; }
      else if (screenId === 'S09' && optionId === 'new') next = { kind: 'home' };
      else if (screenId === 'S22') { s.styleLeft = Math.max(0, s.styleLeft - 1); }
      else if (screenId === 'S23') { s.boostLeft = Math.max(0, s.boostLeft - 1); }
      else if ((M5_IDS as readonly string[]).includes(screenId) && optionId === 'back') { next = { kind: 'career' }; }
      const receipt = { next };
      chosen.set(commandId, receipt);
      return receipt;
    },
    async createClub(request: ClubCreateRequest): Promise<CreationReceipt> {
      const prior = clubCreated.get(request.commandId);
      if (prior) return { saveId: prior };
      if (!CLUB_CHOICES.some(([id]) => id === request.clubId)) throw new Error('INVALID_KBO_CLUB_GAME');
      const saveId = `club-${clubs.size + 1}`;
      clubs.set(saveId, {
        summary: { saveId, mode: 'CLUB', title: request.clubId, seasonLabel: '2027', phaseLabel: 'PRESEASON_SETUP', savedAtLabel: '방금', revision: 1 },
        started: false, lineup: false,
      });
      clubCreated.set(request.commandId, saveId);
      return { saveId };
    },
    async club(saveId: string, screenId: ClubScreenId): Promise<ClubScreen> {
      const row = clubs.get(saveId);
      if (!row) throw new Error('NOT_FOUND');
      const name = CLUB_CHOICES.find(([id]) => id === row.summary.title)?.[1] ?? row.summary.title;
      return {
        screenId, title: screenId,
        lines: [{ label: '구단', value: `${name} · ${row.started ? '시즌' : '시즌 전'}${row.lineup ? ' · 라인업' : ''}` }],
        links: (['S13', 'S14', 'S15', 'S17', 'S18', 'S19'] as const).filter(id => id !== screenId).map(id => ({ screenId: id, label: id })),
        commands: screenId === 'S13' && !row.started ? [{ id: 'start', label: '시즌 시작', type: 'CLUB_START', payload: {} }]
          : screenId === 'S13' ? [{ id: 'day', label: '1일 진행', type: 'CLUB_ADVANCE', payload: { maxDays: 1 } }]
          : screenId === 'S15' ? [{ id: 'auto', label: '자동 편성', type: 'CLUB_LINEUP', payload: { auto: true } }] : [],
      };
    },
    async clubCommand(saveId: string, commandId: string, type: string, payload: Record<string, unknown>, readback?: ClubReadback): Promise<ClubScreen> {
      const receiptKey = JSON.stringify([saveId, commandId]), intent = JSON.stringify([type, payload]);
      const prior = clubCommands.get(receiptKey);
      if (prior !== undefined) {
        if (prior !== intent) throw new Error('COMMAND_ID_REUSED');
        return this.club(saveId, readback?.screenId ?? 'S13', readback?.query);
      }
      const row = clubs.get(saveId);
      if (!row) throw new Error('NOT_FOUND');
      if (type === 'CLUB_START') row.started = true;
      if (type === 'CLUB_LINEUP' && payload.auto === true) row.lineup = true;
      if (type === 'CLUB_LINEUP' && payload.clear === true) row.lineup = false;
      if (type === 'CLUB_ADVANCE' && !row.started) throw new Error('INVALID_CLUB_PHASE');
      row.summary = { ...row.summary, revision: row.summary.revision + 1, phaseLabel: row.started ? 'SEASON_PROGRESS' : row.summary.phaseLabel };
      clubCommands.set(receiptKey, intent);
      return this.club(saveId, readback?.screenId ?? 'S13', readback?.query);
    },
  };
}
