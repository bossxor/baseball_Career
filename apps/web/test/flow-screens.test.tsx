import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { Create } from '../src/screens/Create.js';
import { Flow, currentFlowCommand, matchingFocusCommand } from '../src/screens/Flow.js';
import { Career } from '../src/screens/Career.js';
import { emptyDraft, setKind, validateStep } from '../src/creation.js';
import { parseRoute } from '../src/App.js';
import type { FlowView, CareerView } from '../src/model.js';

test('create school step: 9 schools, 2 difficulties (no cheat), pitcher-only second pitch without the fastball, labelled errors', () => {
  const hitter = renderToStaticMarkup(<Create draft={setKind(emptyDraft(), 'HITTER')} step="SCHOOL" errors={validateStep(emptyDraft(), 'SCHOOL')} />);
  assert.equal((hitter.match(/name="school"/g) ?? []).length, 9);
  assert.equal((hitter.match(/name="difficulty"/g) ?? []).length, 2);
  assert.doesNotMatch(hitter, /SECRET|치트|name="secondary-pitch"/);
  assert.match(hitter, /<legend>학교<\/legend>/);
  assert.match(hitter, /id="schoolId-error"[^>]*role="alert">학교를 선택하세요/);
  const pitcher = renderToStaticMarkup(<Create draft={setKind(emptyDraft(), 'PITCHER')} step="SCHOOL" />);
  assert.equal((pitcher.match(/name="secondary-pitch"/g) ?? []).length, 6);
  assert.doesNotMatch(pitcher, /<span>포심<\/span>/, 'fastball is the base pitch, not a second pitch choice');
  assert.match(pitcher, /보조 구종/);
});

const flow: FlowView = {
  title: '졸업 진로 · KBO 지명', notice: null,
  lines: [{ label: '지명', value: '5라운드 두산 베어스' }],
  commands: [
    { id: 'draft-sign', label: '계약하고 입단', type: 'CAREER_KBO_ENTRY_DECIDE', payload: { careerRevision: 3 } },
    { id: 'draft-decline', label: '제안 거절', type: 'CAREER_KBO_ENTRY_DECIDE', payload: { careerRevision: 3 }, confirm: '거절하면 이 지명은 사라집니다. 거절할까요?' },
  ],
};

test('confirmation and signing reject a changed offer with the same action id', () => {
  const selected = {...flow.commands[0]!, sign:{name:'선수'}};
  assert.deepEqual(currentFlowCommand([{...selected}], selected), selected);
  assert.equal(currentFlowCommand([{...selected,payload:{careerRevision:4}}], selected), undefined);
  assert.equal(currentFlowCommand([{...selected,payload:{careerRevision:3,offerKey:'other'}}], selected), undefined);
  assert.equal(currentFlowCommand([], selected), undefined);
});

test('flow screen: only served commands become buttons; busy disables them; a missing view explains itself', () => {
  const html = renderToStaticMarkup(<Flow view={flow} onBack={() => {}} />);
  assert.match(html, /<h1[^>]*>졸업 진로 · KBO 지명<\/h1>/);
  assert.equal((html.match(/<button[^>]*class="btn/g) ?? []).length, 2);
  assert.match(html, /5라운드 두산 베어스/);
  const busy = renderToStaticMarkup(<Flow view={flow} state="saving" />);
  assert.match(busy, /aria-busy="true"/);
  assert.equal((busy.match(/class="btn[^"]*"[^>]*disabled=""/g) ?? []).length, 2);
  assert.match(renderToStaticMarkup(<Flow view={null} onBack={() => {}} />), /진행할 단계를 찾지 못했습니다/);
  assert.match(renderToStaticMarkup(<Flow view={{ ...flow, commands: [] }} />), /선택할 수 있는 행동이 없습니다/);
  assert.match(renderToStaticMarkup(<Flow view={flow} state="conflict" onReload={() => {}} />), /최신 저장 불러오기/);
});

test('flow route parses and career shows the server-provided flow link', () => {
  assert.deepEqual(parseRoute('#/flow/save%201'), { name: 'flow', saveId: 'save 1' });
  const view: CareerView = {
    saveId: 's', protagonist: { name: '가', kindLabel: '타자', positionLabel: '중견수', ageLabel: '18세' },
    stage: { leagueLabel: '고교', teamName: '청해솔고', seasonLabel: '2027 시즌', phaseLabel: '시즌 결산' },
    progress: { mode: 'NEXT_MAJOR_EVENT', alternatives: ['ONE_GAME', 'ONE_WEEK'] }, pendingEventTitle: null, recentRecords: [],
    nextActions: [{ id: 'open:FLOW', label: '다음 단계 진행', kind: 'OPEN_SCREEN', primary: true }],
  };
  const markup = renderToStaticMarkup(<Career view={view} />);
  assert.match(markup, /다음 단계 진행/);
  assert.doesNotMatch(markup, /연대기 JSON 받기/);
  const chronicle = <button>연대기 JSON 받기</button>;
  assert.match(renderToStaticMarkup(<Career view={view} chronicle={chronicle} />), /연대기 JSON 받기/);
  assert.match(renderToStaticMarkup(<Flow view={flow} chronicle={chronicle} />), /연대기 JSON 받기/);
});

test('a running season shows server-reported games and hides old decision commands', () => {
  const markup = renderToStaticMarkup(<Flow view={flow} state="saving" onBack={() => {}} chronicle={<button>연대기 JSON 받기</button>} seasonJob={{
    runId: 'season-run', status: 'RUNNING', stopReason: null,
    progress: { seasonKey: '2033', phase: 'SEASON_PROGRESS', completedGames: 81, scheduledGames: 216, month: 5 },
  }} />);
  assert.match(markup, /81 \/ 216 경기/);
  assert.match(markup, /5월/);
  assert.match(markup, /홈으로/);
  assert.match(markup, /<progress[^>]*value="81"[^>]*max="216"/);
  assert.doesNotMatch(markup, /계약하고 입단|연대기 JSON 받기/);
});

test('load failure offers a retry button on every frame that can reload; without a reload handler there is none', async () => {
  const { Home } = await import('../src/screens/Home.js');
  const withRetry = renderToStaticMarkup(<Home data={null} state="error" onReload={() => {}} />);
  assert.match(withRetry, /role="alert"/);
  assert.match(withRetry, /<button[^>]*>다시 시도<\/button>/);
  assert.doesNotMatch(renderToStaticMarkup(<Home data={null} state="error" />), /다시 시도/);
  assert.doesNotMatch(renderToStaticMarkup(<Home data={null} state="ready" onReload={() => {}} />), /다시 시도/);
});

test('safe-area and keyboard: viewport covers cutouts and shrinks for the keyboard; screen padding honours insets', async () => {
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8'), css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(html, /viewport-fit=cover/);
  assert.match(html, /interactive-widget=resizes-content/);
  for (const side of ['top', 'right', 'bottom', 'left']) assert.ok(css.includes(`env(safe-area-inset-${side}`), side);
});

test('flow screen: per-command facts render next to the button and are omitted when absent', () => {
  const withFacts: FlowView = { ...flow, commands: [{ ...flow.commands[0]!, facts: [{ label: '조기 드래프트 기회', value: '남은 1회' }] }, flow.commands[1]!] };
  const html = renderToStaticMarkup(<Flow view={withFacts} />);
  assert.match(html, /<dl id="facts-draft-sign" class="cmd-facts"><div><dt>조기 드래프트 기회<\/dt><dd>남은 1회<\/dd>/);
  assert.equal((html.match(/cmd-facts/g) ?? []).length, 1);
});

test('flow screen: a sign command shows no signature card until tapped, and the command stays unchanged', () => {
  const view: FlowView = { ...flow, commands: [{ ...flow.commands[0]!, sign: { name: '김현수' } }] };
  const html = renderToStaticMarkup(<Flow view={view} />);
  assert.doesNotMatch(html, /sign-card/);
  assert.match(html, /계약하고 입단/);
});


test('focus choice matches only a served four-ability command', () => {
  const command = { id: 'focus', label: '가 · 나 · 다 · 라', type: 'CAREER_CHOICE_COLLEGE_FOCUS', payload: { careerRevision: 2, focus: ['A', 'B', 'C', 'D'] } };
  assert.equal(matchingFocusCommand([command], ['D', 'C', 'B', 'A']), command);
  assert.equal(matchingFocusCommand([command], ['A', 'B', 'C', 'C']), undefined);
  assert.equal(matchingFocusCommand([command], ['A', 'B', 'C', 'E']), undefined);
});

test('KBO and US first camp group saved focus choices and keep their separate acknowledgement',()=>{
  const abilities=['VELOCITY','STUFF','COMMAND','COMPOSURE','STAMINA','PICKOFF'];
  for(const [type,ack] of [['CAREER_KBO_PLAY_RESOLVE_CAMP','KEEP_FOCUS'],['CAREER_US_PLAY_RESOLVE_CAMP','ACK_EVENT']]){
    const choices:FlowView['commands'][number][]=[];
    for(let a=0;a<abilities.length;a++)for(let b=a+1;b<abilities.length;b++){
      const focus=abilities.filter((_,index)=>index!==a&&index!==b);
      choices.push({id:'camp-focus-'+choices.length,type:type!,label:focus.join(' · '),payload:{careerRevision:5,eventKey:'camp',eventVersion:1,command:'CHOOSE_FOCUS',focus}});
    }
    const keep={id:'camp-keep',type:type!,label:'현재 계획 유지',payload:{careerRevision:5,eventKey:'camp',eventVersion:1,command:ack}};
    const view={...flow,title:'첫 캠프',commands:[...choices,keep]},html=renderToStaticMarkup(<Flow view={view}/>);
    assert.equal(choices.length,15);
    assert.equal((html.match(/type="checkbox"/g)??[]).length,6);
    assert.match(html,/<legend>집중 육성 능력 4개 선택<\/legend>/);
    assert.match(html,/<button[^>]*>현재 계획 유지<\/button>/);
    assert.equal((html.match(/class="btn/g)??[]).length,2);
    const offered=choices[0]!;
    assert.equal(matchingFocusCommand(choices,[...(offered.payload.focus as string[])].reverse()),offered);
    assert.equal(offered.type,type);
    assert.equal(offered.payload.eventVersion,1);
    const busy=renderToStaticMarkup(<Flow view={view} state="saving"/>);
    assert.match(busy,/<fieldset disabled=""/);
  }
});

test('E16 renders one accessible focus picker with server-completable selections and a separate keep button',()=>{
  const abilities=['VELOCITY','STUFF','COMPOSURE','STAMINA','PICKOFF'],names:Record<string,string>={COMMAND:'제구',VELOCITY:'구속',STUFF:'구위',COMPOSURE:'위기관리',STAMINA:'체력',PICKOFF:'견제'};
  const commands:FlowView['commands'][number][]=[];
  for(let a=0;a<abilities.length;a++)for(let b=a+1;b<abilities.length;b++)for(let c=b+1;c<abilities.length;c++){
    const focus=['COMMAND',abilities[a]!,abilities[b]!,abilities[c]!];
    commands.push({id:'focus-'+commands.length,type:'CAREER_PRO_EVENT_ADVICE',label:focus.map(key=>names[key]).join(' · '),payload:{careerRevision:9,eventKey:'e16',eventVersion:1,command:'CHOOSE_FOCUS',focus}});
  }
  const keep={id:'keep',type:'CAREER_PRO_EVENT_ADVICE',label:'현재 계획 유지',payload:{careerRevision:9,eventKey:'e16',eventVersion:1,command:'KEEP_FOCUS'}};
  const view={...flow,title:'구속보다 안정',commands:[...commands,keep]},html=renderToStaticMarkup(<Flow view={view}/>);
  assert.equal(commands.length,10);
  assert.equal((html.match(/type="checkbox"/g)??[]).length,6);
  assert.match(html,/<legend>제구를 포함해 집중 육성 능력 4개 선택<\/legend>/);
  assert.match(html,/aria-live="polite">0\/4개 선택/);
  assert.match(html,/<button[^>]*disabled=""[^>]*>선택 완료<\/button>/);
  assert.match(html,/<button[^>]*>현재 계획 유지<\/button>/);
  assert.equal((html.match(/class="btn/g)??[]).length,2);
  assert.ok(matchingFocusCommand(commands,['VELOCITY','STUFF','COMPOSURE'],true));
  assert.equal(matchingFocusCommand(commands,['VELOCITY','STUFF','COMPOSURE','STAMINA'],true),undefined);
  const match=matchingFocusCommand(commands,['VELOCITY','STUFF','COMPOSURE','COMMAND']);
  assert.equal(match,commands[0]);
  assert.equal(match?.payload.command,'CHOOSE_FOCUS');
  assert.equal(matchingFocusCommand(commands,['COMMAND','COMMAND'],true),undefined);
  const busy=renderToStaticMarkup(<Flow view={view} state="saving"/>);
  assert.match(busy,/<fieldset disabled=""/);
  const all=['COMMAND',...abilities];
  for(const type of ['CAREER_SCHOOL_RESOLVE_FOCUS','CAREER_CHOICE_COLLEGE_FOCUS']){
    const complete:FlowView['commands'][number][]=[];
    for(let a=0;a<all.length;a++)for(let b=a+1;b<all.length;b++){
      const focus=all.filter((_,index)=>index!==a&&index!==b);
      complete.push({id:'full-'+complete.length,type,label:focus.map(key=>names[key]).join(' · '),payload:{command:'CHOOSE_FOCUS',focus}});
    }
    const original=renderToStaticMarkup(<Flow view={{...flow,commands:complete}}/>);
    assert.equal(complete.length,15);
    assert.match(original,/<legend>집중 육성 능력 4개 선택<\/legend>/);
    assert.equal((original.match(/type="checkbox"/g)??[]).length,6);
  }
});
