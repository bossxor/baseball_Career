import * as engine from '@playball/engine';
import {ABILITY_LABELS,abilityKeys,HITTER_TYPES,PITCHER_TYPES} from '@playball/rules';
import {teamProgress} from './span-budget.js';
import type {FlowCommand,FlowScreen} from './career-flow-screen.js';
import {majorContractView,usOffseasonGrowthReady} from './career-us-play-shell.js';
import {proRestAdviceFlow} from './career-pro-events-shell.js';

/** US road play loop. Commands are the existing owned CAREER_US_PLAY_* ones; availability is decided by engine previews/readiness, never by the client. */
export const isUs=(c:object):c is engine.UsCareer=>'protagonistOrganizationId' in c;
const LABELS:Record<string,string>={ACK_EVENT:'확인하고 계속',OPEN_STYLE:'스타일 변경 열기',OPEN_TRAINING:'훈련 창 열기',DEFER_TRAINING:'나중에 하기',FORFEIT_TRAINING:'이번 시즌 훈련 포기',CONFIRM_PROMOTION:'승격 수락',DEFER_PROMOTION:'현재 레벨에서 다음 평가 기다리기',CONFIRM_CALLUP:'메이저리그 합류',CONFIRM_DEMOTION:'하위 레벨에서 다시 도전',OPEN_TRAITS:'특성 확인'};
const UNSUPPORTED='이 단계는 아직 웹에서 지원하지 않습니다. 저장은 그대로 유지됩니다.';
const BLOCKERS:Record<string,string>={SEASON_NOT_IN_REVIEW:'시즌 결산 전',POSTSEASON_NOT_COMPLETE:'포스트시즌 미완료',OPEN_EVENT:'확인할 사건',GROWTH_NOT_FINALIZED:'성장 정산 전',TRAINING_DECISION_REQUIRED:'연간 훈련 결정',PITCH_LEARNING_NOT_SETTLED:'구종 습득 정산',MILITARY_PLAN_REQUIRED:'병역 계획',MILITARY_SERVICE_ACTIVE:'병역 복무 중',MILITARY_RETURN_REQUIRED:'복귀 확인',MAX_AGE_REACHED:'최대 나이',CONTRACT_DECISION_REQUIRED:'계약 결정'};

export function usFlow(c:engine.UsCareer):FlowScreen{
 const p=c.world.players[c.protagonistKey]!,phase=c.phaseContext,lines:{label:string;value:string}[]=[{label:'선수',value:`${p.name} · ${p.age}세`},{label:'시즌',value:c.world.seasonKey},{label:'레벨',value:c.registration.level}];
 const cmd=(id:string,label:string,type:string,payload:Record<string,unknown>={},confirm?:string):FlowCommand=>({id,label,type:'CAREER_US_PLAY_'+type,payload:{careerRevision:c.revision,...payload},...(confirm?{confirm}:{})});
 const out=(title:string,commands:FlowCommand[],notice:string|null=null):FlowScreen=>({screenId:'CAREER_FLOW',title,lines,commands,notice,careerRevision:c.revision});
 const military=(id:string,label:string,name:string,payload:Record<string,unknown>={},confirm?:string):FlowCommand=>({id,label,type:'CAREER_US_MILITARY_'+name,payload:{careerRevision:c.revision,...payload},...(confirm?{confirm}:{})});
 const returnHome:FlowCommand={
  id:'return-request',label:'국내 복귀 준비',type:'CAREER_US_RETURN_REQUEST',
  payload:{careerRevision:c.revision},confirm:'국내 복귀 준비를 시작할까요?',
 };
 const service=c.military.service;
 if(phase.phase==='ARCHIVED')return out('은퇴 기록',[]);
 if(service?.version===2&&(c.military.status==='FROZEN_SERVICE'||c.military.status==='TERMINATED_SERVICE'||c.military.status==='COMPLETED'&&c.contract.status!=='ACTIVE')){
  const v=engine.usMilitaryServiceView(c),commands:FlowCommand[]=[];
  lines.push({label:'복무 구간',value:`${v.completedBlocks}/${v.scheduledBlocks}`});
  if(v.cursor)lines.push({label:'진행 날짜',value:`${v.cursor.seasonKey} · ${v.cursor.worldDay}일`});
  if(v.status==='FROZEN_SERVICE'||v.status==='TERMINATED_SERVICE'){
   if(v.completedBlocks===v.scheduledBlocks)commands.push(military('service-complete','복무 완료','COMPLETE'));
   else if(phase.phase==='SEASON_REVIEW')commands.push(military('service-year','다음 복무 시즌 시작','START_YEAR'));
   else if(phase.phase==='SEASON_PROGRESS')commands.push(military('service-advance','복무 진행','ADVANCE',{maxDays:7}));
  }else if(phase.phase==='SEASON_PROGRESS'&&phase.pendingGame&&(v.returnOffer?.status==='OPEN'||v.returnOption?.status==='OPEN')){
   commands.push(military('service-wait','진행 중인 날짜 마감','ADVANCE',{maxDays:1}));
  }else if(v.returnOffer?.status==='OPEN'){
   const o=v.returnOffer;lines.push({label:'복귀 제안',value:`${o.organizationId} · ${o.level} · ${o.years}년 · 연봉 $${o.annualSalaryUsd.toLocaleString('en-US')}`});
   if(v.cursor)lines.push({label:'제안 남은 일수',value:String(Math.max(0,o.expiresWorldDay-v.cursor.worldDay))});
   commands.push({...military('service-offer-accept','새 계약 수락','ACCEPT_OFFER',{offerKey:o.offerKey},'이 계약을 수락할까요?'),sign:{name:p.name}},military('service-offer-decline','새 계약 거절','DECLINE_OFFER',{offerKey:o.offerKey},'이 제안을 거절할까요?'),military('service-wait','시간 진행','ADVANCE',{maxDays:1}));
  }else if(v.returnOption?.status==='OPEN'){
   if(v.cursor)lines.push({label:'복귀 남은 일수',value:String(Math.max(0,v.returnOption.expiresWorldDay-v.cursor.worldDay))});
   commands.push(military('service-return','복귀 확정','CONFIRM_RETURN',{},'원소속 복귀를 확정할까요?'),military('service-decline','복귀 거절','DECLINE_RETURN',{},'복귀 옵션을 거절할까요?'),military('service-wait','시간 진행','ADVANCE',{maxDays:1}));
  }
  if(engine.canRequestUsDischargeAmateurReturn(c))commands.push(returnHome);
  if(engine.isUsMilitaryDischargeWithoutContract(c))commands.push({
   id:'retire-request',label:'은퇴 절차 시작',type:'CAREER_PRO_RETIRE_REQUEST',
   payload:{careerRevision:c.revision},confirm:'은퇴 확인 단계로 이동할까요?',
  });
  return out(v.status==='COMPLETED'?'미국 복무 완료':'미국 병역 복무',commands,commands.length?null:'현재 가능한 복귀 명령이 없습니다.');
 }
 const training=():FlowCommand[]=>{
  const commands:FlowCommand[]=[],choices:engine.TrainingChoice[]=[...abilityKeys(p.kind).map(ability=>({type:'GUARANTEED' as const,ability})),{type:'CONDITIONING'}];
  for(const choice of choices){let ok:boolean;try{ok=engine.previewUsTraining(c,choice).eligible;}catch{ok=false;}
   if(ok)commands.push(cmd('train-'+(choice.type==='GUARANTEED'?choice.ability:'conditioning'),choice.type==='GUARANTEED'?`훈련: ${ABILITY_LABELS[choice.ability as keyof typeof ABILITY_LABELS]} 안정 성장 (피로 +5)`:'훈련: 컨디션 회복 (피로 최대 -20)','TRAIN',{choice}));}
  return commands;
 };
 if(phase.phase==='PRESEASON_SETUP'){
  let notices:ReturnType<typeof engine.unreadUsFirstCampNotices>;try{notices=engine.unreadUsFirstCampNotices(c);}catch{notices=[];}
  if(notices.length)return out('첫 캠프',notices.flatMap(n=>{
   const payload={eventKey:n.eventKey,eventVersion:n.eventVersion},commands:FlowCommand[]=[];
   if(n.offeredCommands.includes('ACK_EVENT'))commands.push(cmd('camp-ack','현재 육성 계획 유지','RESOLVE_CAMP',{...payload,command:'ACK_EVENT'}));
   if(n.offeredCommands.includes('CHOOSE_FOCUS')){
    const keys=abilityKeys(p.kind);
    for(let first=0;first<keys.length;first++)for(let second=first+1;second<keys.length;second++){
     const focus=keys.filter((_,index)=>index!==first&&index!==second);
     commands.push(cmd('camp-focus-'+focus.join('-'),focus.map(key=>ABILITY_LABELS[key]).join(' · '),'RESOLVE_CAMP',{...payload,command:'CHOOSE_FOCUS',focus}));
    }
   }
   return commands;
  }));
  if(!c.preseasonPlan)return out('시즌 준비',[cmd('preseason','시즌 계획 확정','CONFIRM_PRESEASON')]);
  if(!c.seasonSchedule)return out('시즌 준비',[cmd('schedule','일정 확정','PUBLISH_SCHEDULE')]);
  return out('시즌 준비',[cmd('start','정규시즌 시작','START')]);
 }
 if(phase.phase==='SEASON_PROGRESS'){
  if(c.season){const g=teamProgress(c.seasonSchedule?.leagues[c.registration.level]??[],c.registration.clubId,c.records.games);lines.push({label:'정규시즌',value:`${g.done}/${g.total}경기 · ${c.season.days.length}일 경과`});}
  const pendingOption=engine.pendingUsMinorOptionReview(c);
  if(pendingOption){
   lines.push({label:'마이너 옵션',value:'3시즌 모두 사용'},{label:'현재 소속',value:'메이저리그 · 계약 유지'});
   return out('마이너 재배치 동의 여부',[
    cmd('option-stay','마이너 재배치에 동의','OPTION_CHOICE',{reviewKey:pendingOption.receiptKey,choice:'STAY'},'동의하고 이번 재배치 제안을 확인할까요?'),
    cmd('option-fa','재배치 거부 · FA 의사 표시','OPTION_CHOICE',{reviewKey:pendingOption.receiptKey,choice:'FA'},'재배치를 거부하고 FA 의사를 기록할까요?')
   ],'옵션을 모두 써서 구단이 동의 없이 마이너로 보낼 수 없습니다. FA 의사 표시만으로 현재 계약이 종료되거나 새 계약이 체결되지는 않습니다.');
  }
  const lastReview=c.season?.levelReviews?.at(-1);
  if(lastReview?.outcome==='NO_SLOT'&&lastReview.reason){
   const reasons:Record<string,string>={PROTECTED_40_FULL:'구단의 40인 보호 명단이 가득 찼습니다.',NO_COMPATIBLE_SLOT:'포지션이 맞는 교체 선수가 없습니다.',CONTRACT_BUDGET:'구단의 잔여 예산이 메이저 계약에 부족합니다.',OPTION_FA_ELECTED:'재배치 거부 · FA 의사를 기록했습니다. 현재 계약과 소속은 유지됩니다.'};
   if(reasons[lastReview.reason])lines.push({label:'최근 레벨 평가',value:reasons[lastReview.reason]!});
  }
  const styles:FlowCommand[]=[];
  if(!phase.pendingGame&&!c.styleUsedWindows.includes(JSON.stringify([c.world.seasonKey,'MID']))){
   const types:Record<string,{label:string}>=p.kind==='HITTER'?HITTER_TYPES:PITCHER_TYPES;
   for(const [archetype,type] of Object.entries(types)){
    if(archetype===p.archetype)continue;
    try{engine.changeUsMidseasonArchetype(c,c.revision,archetype);}catch{break;}
    styles.push(cmd('mid-style-'+archetype,type.label+'으로 변경','CHANGE_STYLE',{archetype},'이번 시즌 중반 스타일 변경 기회를 사용할까요?'));
   }
  }
  return out('미국 정규시즌',[...proRestAdviceFlow(c,lines),...(phase.pendingGame?[]:training()),...styles,cmd('adv-season','이번 시즌 끝까지','ADVANCE_SPAN',{span:'SEASON'}),cmd('adv-month','다음 달까지','ADVANCE_SPAN',{span:'MONTH'}),cmd('adv-1','하루 진행','ADVANCE',{maxDays:1})]);
 }
 if(phase.phase==='EVENT_DECISION'){
  const e=c.events.find(x=>x.eventKey===phase.eventKey&&x.status==='OPEN');
  const choices=(allowed:string[])=>e!.offeredChoices.filter(x=>allowed.includes(x)).map(command=>cmd(command.toLowerCase(),LABELS[command]??command,
   e!.definitionId==='E84'?'RESOLVE_HIDDEN':['E41','E43'].includes(e!.definitionId)?'RESOLVE_WINDOW':'RESOLVE_LEVEL',{eventKey:e!.eventKey,eventVersion:e!.version,command},command==='FORFEIT_TRAINING'?'올해 훈련 기회가 사라집니다. 포기할까요?':undefined));
  if(e&&phase.resume.phase==='SEASON_PROGRESS'){
   if(e.definitionId==='E43')return out('연간 훈련 창',choices(['OPEN_TRAINING','DEFER_TRAINING','FORFEIT_TRAINING']));
   if(e.definitionId==='E41')return out('시즌 중반 점검',choices(['OPEN_STYLE','ACK_EVENT']));
   if(e.definitionId==='E59'||e.definitionId==='E60'||e.definitionId==='E61'){
    const review=c.season?.levelReviews?.at(-1);
    if(review?.to)lines.push({label:'이동할 레벨',value:`${c.registration.level} → ${review.to}`});
    if(e.definitionId==='E59')return out('마이너리그 승격 제안',choices(['CONFIRM_PROMOTION','DEFER_PROMOTION']));
    if(e.definitionId==='E60')return out('메이저리그 콜업',choices(['CONFIRM_CALLUP']),'합류하면 메이저리그 명단에 등록됩니다. 첫 출장은 실제로 경기에 나설 때 기록됩니다.');
    // Show the rights in place: this read must never resolve E61 or silently move the player.
    if(e.offeredChoices.includes('OPEN_RIGHTS')){
     lines.push({label:'현재 계약',value:c.contract.type==='US_MAJOR'?'메이저리그 계약':'마이너리그 계약'},
      {label:'계약 연봉',value:`$${c.contract.annualSalaryUsd.toLocaleString('en-US')}`},
      {label:'사용한 마이너 옵션',value:`${Math.min(3,c.season?.options?.[c.protagonistKey]?.used??0)} / 3시즌`});
    }
    return out('하위 레벨 재배치',choices(['CONFIRM_DEMOTION']),'소속 레벨만 바뀝니다. 현재 계약과 지급된 급여는 유지됩니다.');
   }
   if(e.definitionId==='E84')return out('특성 알림',choices(['OPEN_TRAITS']));
  }
  return out('미국 단계',[],UNSUPPORTED);
 }
 if(phase.phase==='POSTSEASON_PROGRESS')return out('포스트시즌',[cmd('post-advance','포스트시즌 진행','ADVANCE_POSTSEASON')]);
 if(phase.phase==='SEASON_REVIEW'){
  const t=engine.usYearTransitionReadiness(c);
  if(usOffseasonGrowthReady(t))return out('시즌 성장 정산',[cmd('season-growth','이번 시즌 성장 정산','SETTLE_GROWTH')],'정규시즌과 포스트시즌 기록을 바탕으로 이번 시즌의 성장을 확정합니다.');
  if(p.age===45&&t.blockers.includes('MAX_AGE_REACHED')&&engine.usOffseasonRetirementReady(c,t.blockers))return out('마지막 시즌 결산',[{
   id:'retire-age-limit',label:'커리어 마무리 · 기록 보관',type:'CAREER_PRO_RETIRE_MAX_AGE',payload:{careerRevision:c.revision},
   confirm:'45세 시즌이 끝났습니다. 커리어를 마무리하고 기록을 보관할까요?',
  }],'다음 시즌으로 넘어가지 않습니다. 이번 시즌까지의 출장 기록과 수입은 보관됩니다.');
  let preview:ReturnType<typeof engine.usMilitaryPlanPreview>|undefined;try{preview=engine.usMilitaryPlanPreview(c);}catch{preview=undefined;}
  const planCommands=preview?.choices.map(choice=>military('military-'+choice.toLowerCase(),choice==='FREEZE'?'계약 동결 후 복무':'계약 종료 후 복무','PLAN',{choice},'이 병역 계획을 확정할까요?'))??[];
  if(t.ready)return out('시즌 종료',[...planCommands,cmd('next-minor-year','다음 시즌 시작','NEXT_MINOR_YEAR')],`다음 시즌: ${t.targetSeasonKey}`);
  const returnCommands:FlowCommand[]=[];
  if(c.contract.type==='US_MINOR'&&!c.kboTransfer&&t.remainingMinorControlSeasons===0){
   let eligible:boolean;try{engine.openUsAmateurReturn(c,c.revision);eligible=true;}catch{eligible=false;}
   if(eligible)returnCommands.push(returnHome);
  }
  if(t.blockers.includes('MILITARY_PLAN_REQUIRED')&&preview){
   lines.push({label:'병역 기한',value:`${preview.deadlineAge}세 · 다음 시즌 ${preview.nextAge}세`});
   return out('병역 계획',[...returnCommands,...planCommands]);
  }
  if(t.blockers.every(b=>b==='CONTRACT_DECISION_REQUIRED'||b==='OPEN_EVENT'||(c.contract.type==='US_MINOR'&&!!c.minorMarket&&b==='MILITARY_PLAN_REQUIRED'))){
   const sign=(command:FlowCommand):FlowCommand=>({...command,confirm:'이 계약을 확정할까요?',sign:{name:p.name}});
   if(c.contract.type==='US_MINOR'){
    if(c.minorMarket){
     const market=engine.usMinorMarketView(c);
     const commands:FlowCommand[]=t.blockers.includes('MILITARY_PLAN_REQUIRED')?[]:market.offers.map((o,i)=>({...sign(cmd('minor-'+i,
      `${o.organizationName} · ${o.years}년 · 연봉 $${o.annualSalaryUsd.toLocaleString('en-US')}`,
      'ACCEPT_MINOR_OFFER',{offerKey:o.offerKey})),facts:[
       {label:'대표팀 차출',value:o.nationalReleaseAllowed?'허용':'불허'},
       {label:'병역 복귀 옵션',value:o.militaryReturnOption?'있음':'없음'},
      ]}));
     if(!market.offers.length)commands.push({id:'retire-request',label:'은퇴 절차 시작',type:'CAREER_PRO_RETIRE_REQUEST',payload:{careerRevision:c.revision},confirm:'은퇴 확인 단계로 이동할까요?'});
     return out('마이너 계약 제안',[...returnCommands,...planCommands,...commands],market.offers.length?null:'현재 계약 제안이 없습니다.');
    }
    if(t.blockers.length===1)return out('계약 만료',[...returnCommands,...planCommands,cmd('minor-market','계약 제안 확인','OPEN_MINOR_MARKET')]);
   }else{
    const quote=majorContractView(c,t);
    if(quote?.kind==='RENEWAL'){
     lines.push({label:'계약',value:`${quote.years}년 · 연봉 $${quote.annualSalaryUsd.toLocaleString('en-US')}`});
     const commands=quote.funded?[sign(cmd('major-renew','계약 수락','NEXT_MAJOR_YEAR',
      'counterOfferKey' in quote?{counterOfferKey:quote.counterOfferKey}:{}))]:[];
     return out('메이저 재계약',[...planCommands,...commands],quote.funded?null:'계약 예산이 부족하여 진행할 수 없습니다.');
    }
    if(quote?.kind==='FREE_AGENCY'){
     if(!c.majorFaWindow)return out('FA 자격',[...planCommands,cmd('major-market','FA 제안 확인','OPEN_MAJOR_FA_WINDOW')]);
     const commands:FlowCommand[]=quote.offers.map((o,i)=>({...sign(cmd('major-fa-'+i,
      `${o.organizationId} · ${o.years}년 · 연봉 $${o.annualSalaryUsd.toLocaleString('en-US')}`,
      'ACCEPT_MAJOR_FA',{offerKey:o.offerKey,...('counterOfferKey' in o?{counterOfferKey:o.counterOfferKey}:{})})),facts:[
       {label:'대표팀 차출',value:o.nationalReleaseAllowed?'허용':'불허'},
       {label:'병역 복귀 옵션',value:o.militaryReturnOption?'있음':'없음'},
      ]}));
     if(!commands.length)commands.push({
      id:'retire-request',label:'은퇴 절차 시작',type:'CAREER_PRO_RETIRE_REQUEST',
      payload:{careerRevision:c.revision},confirm:'은퇴 확인 단계로 이동할까요?',
     });
     return out('메이저 FA 제안',[...planCommands,...commands],quote.offers.length?null:'현재 계약 제안이 없습니다.');
    }
   }
  }
  const commands:FlowCommand[]=[...returnCommands];
  if(t.blockers.includes('POSTSEASON_NOT_COMPLETE'))commands.push(c.world.conferenceRegistry?cmd('post-start','포스트시즌 시작','START_POSTSEASON'):cmd('leagues','리그 편성 확인','CONFIGURE_LEAGUES'));
  if(t.blockers.includes('TRAINING_DECISION_REQUIRED')){let ok:boolean;try{ok=engine.previewUsTraining(c,{type:'SKIP'}).eligible;}catch{ok=false;}
   if(ok)commands.push(cmd('train-skip','이번 시즌 훈련 건너뛰기','TRAIN',{choice:{type:'SKIP'}},'이번 시즌 훈련 기회가 사라집니다. 건너뛸까요?'));}
  return out('시즌 결산',commands,commands.length?null:`남은 조건: ${t.blockers.map(b=>BLOCKERS[b]??b).join(', ')}. ${UNSUPPORTED}`);
 }
 return out('미국 단계',[],UNSUPPORTED);
}

/** Home for a US career: the flow screen is the play loop. */
export function usCareerHome(saveId:string,state:object){
 const c=(state as {career:engine.UsCareer}).career,p=c.world.players[c.protagonistKey]!;
 return {saveId,protagonist:{name:p.name,kindLabel:p.kind==='PITCHER'?'투수':'타자',positionLabel:p.position,ageLabel:p.age+'세'},stage:{leagueLabel:'미국',teamName:c.protagonistOrganizationId,seasonLabel:c.world.seasonKey+' 시즌',phaseLabel:c.registration.level},progress:{mode:'NEXT_MAJOR_EVENT' as const,alternatives:['ONE_GAME','ONE_WEEK'] as const},
  nextActions:[{id:'open:FLOW',label:'다음 단계 진행',kind:'OPEN_SCREEN' as const,primary:true}],pendingEventTitle:null,recentRecords:[]};
}
