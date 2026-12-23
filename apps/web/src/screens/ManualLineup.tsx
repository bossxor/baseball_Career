import { useLayoutEffect, useRef, useState } from 'react';
import { POSITION_LABELS } from '../creation.js';
import type { LineupEditorData, WebLineupDraft } from '../model.js';
import { Button } from '../ui.js';

interface Edit { revision:number; order:string[]; slots:Record<string,string>; starter:string }
function initial(data:LineupEditorData):Edit {
  const draft=data.draft;
  const slots=Object.fromEntries(data.positions.map(pos=>[pos,(pos==='DH'?draft?.dhKey:draft?.fielders[pos])??'']));
  const order:string[]=[];
  for(const key of draft?.battingOrder??[]) {
    const position=data.positions.find(pos=>slots[pos]===key && !order.includes(pos));
    if(position) order.push(position);
  }
  return {revision:data.gameRevision,slots,starter:draft?.startingPitcher??'',order:order.concat(data.positions.filter(pos=>!order.includes(pos)))};
}
const posName=(p:string)=>POSITION_LABELS[p]??p;
const same=(a:Edit,b:Edit)=>a.starter===b.starter && a.order.every((pos,i)=>pos===b.order[i] && a.slots[pos]===b.slots[pos]);

export function ManualLineup({data,disabled,onCommand,onRoster}:{
  data:LineupEditorData;disabled:boolean;onRoster:()=>void;onCommand:(type:string,payload:Record<string,unknown>)=>void;
}) {
  const [edit,setEdit]=useState<Edit|null>(null),[sent,setSent]=useState<Edit|null>(null);
  const notice=useRef<HTMLParagraphElement>(null), editorToggle=useRef<HTMLElement>(null);
  const pressed=useRef<Element|null>(null);
  const baseline=initial(data);
  const accepted=!!sent && sent.revision+1===data.gameRevision && data.saved && same(sent,baseline);
  useLayoutEffect(()=>{
    if(accepted && (document.activeElement===document.body || document.activeElement===pressed.current)) notice.current?.focus();
  },[accepted]);
  const current=edit?.revision===data.gameRevision?edit:baseline;
  const changed=!same(current,baseline),keys=current.order.map(pos=>current.slots[pos]);
  const names=new Map(data.names.map(player=>[player.key,player]));
  const name=(key:string)=>{
    const p=names.get(key);
    if(!p) return '등록되지 않은 선수';
    const peers=data.names.filter(other=>other.name===p.name && other.position===p.position).map(other=>other.key).sort();
    return peers.length>1?`${p.name} (동명이인 ${peers.indexOf(key)+1}/${peers.length})`:p.name;
  };
  const choice=(key:string)=>{const p=names.get(key);return p?`${name(key)} · ${posName(p.position)}${p.injured?' · 부상':''}`:'등록되지 않은 선수';};
  const errors=(pos:string)=>{
    const key=current.slots[pos];
    if(!key) return '선수를 선택하세요.';
    if(!data.options[pos]?.includes(key)) return '현재 이 포지션에 등록할 수 없습니다. 부상과 1군 등록을 확인하세요.';
    if(keys.filter(k=>k===key).length>1) return '같은 선수가 두 자리에 있습니다.';
    return '';
  };
  const starterError=!current.starter?'선발투수를 선택하세요.':!data.starters.includes(current.starter)?'출전 가능한 선발투수로 바꾸세요.':'';
  const valid=!starterError&&current.order.every(pos=>!errors(pos));
  const messages:string[]=[];
  if(current.starter!==baseline.starter) messages.push(`선발: ${name(current.starter)}`);
  for(const pos of current.order) {
    const index=current.order.indexOf(pos),was=baseline.order.indexOf(pos),key=current.slots[pos]!;
    if(baseline.slots[pos]!==key) messages.push(`${posName(pos)}: ${name(key)}`);
    if(was!==index) messages.push(`${posName(pos)} ${was+1}번 → ${index+1}번`);
  }
  const options=(list:readonly string[],selected:string)=><>
    <option value="">선수 선택</option>
    {selected&&!list.includes(selected)&&<option disabled value={selected}>{choice(selected)} · 선택 불가</option>}
    {list.map(k=><option key={k} value={k}>{choice(k)}</option>)}
  </>;
  const setOrder=(pos:string,to:number)=>{
    const order=[...current.order];order.splice(order.indexOf(pos),1);order.splice(to,0,pos);setEdit({...current,order});
  };
  const apply=()=>{
    if(!valid || disabled) return;
    const draft:WebLineupDraft={battingOrder:current.order.map(pos=>current.slots[pos]!),fielders:Object.fromEntries(data.positions.filter(pos=>pos!=='DH').map(pos=>[pos,current.slots[pos]!])),dhKey:current.slots.DH!,startingPitcher:current.starter};
    pressed.current=document.activeElement;setSent(current);onCommand('CLUB_LINEUP',{draft,gameRevision:data.gameRevision});
  };
  return <section className="play-area-panel lineup-editor" aria-labelledby="lineup-editor-title">
    <h2 id="lineup-editor-title">선발 라인업</h2>
    <p className="muted">{data.saved?'저장된 라인업':'아직 저장된 라인업이 없습니다.'}{!data.saved&&data.canAuto?' 자동 추천을 바탕으로 직접 편집할 수 있습니다.':''}</p>
    {!data.canAuto&&!data.saved&&<div><p>자동 추천을 만들 수 없습니다. 선수단에서 부상과 1군 등록을 확인하거나 직접 편집하세요.</p><Button disabled={disabled} onClick={onRoster}>선수단 확인</Button></div>}
    {accepted&&<p tabIndex={-1} ref={notice} role="status">라인업을 저장했습니다.</p>}
    <details><summary ref={editorToggle}>타순·수비·선발 직접 편집</summary>
      <fieldset disabled={disabled}><legend>타순과 수비</legend>
        <p className="muted">포지션마다 한 명씩 고르세요. 타순을 바꾸면 다른 선수의 순번이 함께 조정됩니다.</p>
        {current.order.map((pos,i)=>{
          const key=current.slots[pos]!,error=errors(pos);
          return <div className="lineup-row" key={pos}>
            <label>{posName(pos)} 타순<select value={i} onChange={e=>setOrder(pos,Number(e.target.value))}>
              {data.positions.map((_,n)=><option key={n} value={n}>{n+1}번</option>)}
            </select></label>
            <label>{posName(pos)} 선수<select value={key} aria-invalid={!!error} aria-describedby={error?`lineup-error-${pos}`:undefined} onChange={e=>setEdit({...current,slots:{...current.slots,[pos]:e.target.value}})}>
              {options(data.options[pos]??[],key)}
            </select></label>
            {error&&<p className="field-error" id={`lineup-error-${pos}`}>{error}</p>}
          </div>;
        })}
        <label>선발투수<select value={current.starter} aria-invalid={!!starterError} aria-describedby={starterError?'starter-error':undefined} onChange={e=>setEdit({...current,starter:e.target.value})}>{options(data.starters,current.starter)}</select></label>
        {starterError&&<p className="field-error" id="starter-error">{starterError}</p>}
      </fieldset>
      {changed&&<section aria-label="라인업 변경 요약"><h3>변경 내용</h3><ul>{messages.map(line=><li key={line}>{line}</li>)}</ul></section>}
      {!valid&&<p className="field-error" role="status">표시된 항목을 수정한 뒤 적용하세요.</p>}
      <div className="lineup-actions"><Button primary disabled={disabled||!valid||(!changed&&data.saved)} onClick={apply}>라인업 적용</Button>
        <Button disabled={disabled||!changed} onClick={()=>{setEdit(null);editorToggle.current?.focus();}}>편집 취소</Button></div>
    </details>
  </section>;
}
