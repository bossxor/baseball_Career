import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestDb, seedAllowedSubject, seedSave } from '@playball/db';
import { createApp } from '../src/app.js';
import type { DecisionView, UiShellState } from '../src/ui-shell.js';
import { json } from './json.js';

const subject='decision-phase-test';
const auth={Authorization:`Bearer dev:${subject}`,'Content-Type':'application/json'};
const baseUI={
  day:21, phase:'draft' as const, pendingEvent:false, styleLeft:1, boostLeft:1,
  protagonist:{name:'합성선수',kind:'HITTER' as const,position:'CF',throws:'R',bats:'L',pitchForm:null,archetype:'BALANCED',focus:['CONTACT','POWER','DISCIPLINE','RUNNING']},
};
const state=(patch:Partial<NonNullable<UiShellState['ui']>>={})=>({schemaVersion:1,ui:{...baseUI,...patch}});
type Screen=DecisionView & { revision:string };

test('decision read and mutation share phase legality; bookmarked screens stay readable but disabled',async()=>{
  const {db,client}=await createTestDb();
  try{
    await seedAllowedSubject(db,subject);
    await seedSave(db,{id:'phase-draft',ownerId:subject,revision:6n,phase:'draft',state:state()});
    await seedSave(db,{id:'phase-event',ownerId:subject,revision:9n,phase:'season',state:state({phase:'season',day:3,pendingEvent:true})});
    await seedSave(db,{id:'phase-style-used',ownerId:subject,revision:2n,phase:'season',state:state({phase:'season',day:1,styleLeft:0})});
    const app=createApp({db,auth:{allowDevBearer:true}});
    async function screen(save:string,id:string):Promise<Screen>{
      const response=await app.request(`/api/saves/${save}/screens/${id}`,{headers:auth});
      assert.equal(response.status,200);return json<Screen>(response);
    }
    async function choose(save:string,commandId:string,expectedRevision:number,screenId:string,optionId:string){
      return app.request(`/api/saves/${save}/commands`,{method:'POST',headers:auth,body:JSON.stringify({commandId,expectedRevision,type:'UI_CHOOSE',payload:{screenId,optionId}})});
    }
    for(const id of ['S04','S28','S06','S22','S08']){
      const view=await screen('phase-draft',id);
      assert.equal(view.revision,'6');assert.ok(view.summary.length>0);
      assert.ok(view.options.length>0 && view.options.every(option=>!!option.disabledReason));
      assert.match(view.notice??'',/현재 진행 단계에서는 선택할 수 없습니다/);
    }
    const draft=await screen('phase-draft','S05');assert.ok(draft.options.some(option=>!option.disabledReason));
    const stub=await screen('phase-draft','S34');assert.deepEqual(stub.options.map(option=>option.id),['back']);assert.equal(stub.options[0]?.disabledReason,undefined);
    assert.equal((await choose('phase-draft','no-settlement',6,'S04','to-path')).status,400);
    assert.equal((await screen('phase-draft','S05')).revision,'6');
    assert.equal((await choose('phase-draft','accept-draft',6,'S05','accept')).status,200);
    const contract=await screen('phase-draft','S08');assert.equal(contract.revision,'7');assert.ok(contract.options.some(option=>!option.disabledReason));
    assert.ok((await screen('phase-draft','S05')).options.every(option=>!!option.disabledReason));
    assert.ok((await screen('phase-event','S06')).options.every(option=>!option.disabledReason));
    assert.ok((await screen('phase-event','S22')).options.every(option=>!!option.disabledReason));
    assert.equal((await choose('phase-event','no-style',9,'S22','keep')).status,400);
    assert.equal((await screen('phase-event','S06')).revision,'9');
    assert.equal((await choose('phase-event','event',9,'S06','opt-a')).status,200);
    assert.ok((await screen('phase-event','S22')).options.every(option=>!option.disabledReason));
    assert.equal((await screen('phase-style-used','S22')).options.length,0,'used chance retains existing empty behavior');
  }finally{await client.close();}
});
