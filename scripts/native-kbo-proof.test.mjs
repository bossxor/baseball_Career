import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,readFileSync,rmSync,rmdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gzipSync,gunzipSync} from 'node:zlib';
import {canonicalSha256 as hash} from '../packages/engine/src/canonical-seal.ts';
import {nativeSliceVerdict} from './m2-native-paths.mjs';
import {loadPitcherCheckpoint,savePitcherCheckpoint} from './m2-pitcher-checkpoint.mjs';
import {readNativeProof,nativeKboRuntimeManifest,p15ProofLink,verifyNativeReceiptChain,verifyWbcPrefix,nativeContinuationHash,nativeP11Observations} from './native-kbo-proof.mjs';

function fixture(){
 const p15=readNativeProof('docs/implementation/evidence/M2-20261126-P15-native-season.json.gz');
 const slice=p15.slices.find(s=>s.id==='P15-native-season-renewal-and-counter');
 const verdict=nativeSliceVerdict(slice,['ACCEPT_KBO_RENEWAL'],hash);assert.ok(verdict.ok);
 // Synthetic state tests proof linking only; it is never offered as native game evidence.
 const state={revision:slice.commandReceipts.at(-1).resultRevision+1,national:{returnedCompetitions:['wbc'],competitions:[{competitionId:'wbc',tournament:'WBC'}]}};
 const input={},receipts=[{command:'START_NEXT_KBO_SEASON',input,inputHash:hash(input),sourceHash:verdict.finalStateHash,
  sourceRevision:state.revision-1,resultRevision:state.revision,resultHash:hash(state)}];
 const sourceManifest=nativeKboRuntimeManifest();
 const wbc={scope:'NATIVE_KBO_YEAR_ROLLOVER_AND_SCHEDULE_PUBLICATION',linkage:{version:1,p15:p15ProofLink(p15,slice,verdict)},
  archivedFinalHash:verdict.finalStateHash,initialStateHash:verdict.finalStateHash,finalStateHash:hash(state),
  sourceManifest,sourceManifestHash:hash(sourceManifest),receipts,receiptsHash:hash(receipts),wbc:{selected:false}};
 return {p15,slice,verdict,state,wbc};
}
const verify=({wbc,p15,slice,verdict,state})=>verifyWbcPrefix(wbc,p15,slice,verdict,state,{requireFresh:true});

function p11State(){
 const state={world:{worldKey:'test'},protagonistKey:'pitcher',military:{status:'ATHLETE_ELIGIBLE'},national:{selections:[],competitions:[],benefits:[],returnedCompetitions:[]}};
 for(const [tournament,seasonKey,appeared,medal] of [['WBC','2034',false,null],['AG','2036',true,'GOLD']]){
  const selectionId=JSON.stringify(['national-selection','test',seasonKey,tournament]),competitionId=tournament+seasonKey;
  state.national.selections.push({selectionId,tournament,seasonKey,scores:[{playerKey:'pitcher',score:75,roleOVR:72,performanceIndex:60}],roster:{slots:[{playerKey:'pitcher',role:'RP'}]}});
  state.national.competitions.push({competitionId,tournament,seasonKey,registered:true,officialAppearance:appeared,finalRank:medal?1:10,medal,resultVersion:1,gameKeys:[competitionId+'-game']});
  state.national.returnedCompetitions.push(competitionId);
 }
 state.national.benefits.push({competitionId:'AG2036',benefitType:'ATHLETE_ELIGIBLE',resultVersion:1,appliedRevision:42});
 return state;
}

test('P11 reconstructs every observation from resumed state and reports later qualifying medal over failed WBC',()=>{
 const state=p11State(),observations=nativeP11Observations(state);
 assert.deepEqual(nativeP11Observations(JSON.parse(JSON.stringify(state))),observations);
 assert.equal(observations.tournaments.length,2);
 assert.equal(observations.tournaments[0].selected,true);
 assert.equal(observations.tournaments[0].proofComplete,false);
 assert.equal(observations.proofComplete,true);
 assert.equal(observations.result.tournament,'AG');
 assert.equal(observations.result.benefitReceipt.appliedRevision,42);
});

test('P11 selection and return alone never complete proof; each same-competition criterion is required',()=>{
 for(const mutate of [
  s=>{s.national.selections[1].roster.slots=[];},
  s=>{s.national.competitions[1].registered=false;},
  s=>{s.national.competitions[1].officialAppearance=false;},
  s=>{s.national.returnedCompetitions=['WBC2034'];},
  s=>{s.national.competitions[1].medal='SILVER';},
  s=>{s.national.benefits[0].competitionId='WBC2034';},
  s=>{s.national.benefits[0].benefitType='COMPLETED';},
  s=>{s.national.benefits[0].resultVersion=2;},
 ]){const state=p11State();mutate(state);assert.equal(nativeP11Observations(state).proofComplete,false);}
 const state=p11State();state.national.competitions.pop();state.national.selections.pop();
 assert.equal(nativeP11Observations(state).proofComplete,false);
});

test('actual archived P15 receipt chain permits its known idempotent repertoire refresh only',()=>{
 const {slice}=fixture(),refresh=slice.commandReceipts.find(row=>row.command==='REFRESH_REPERTOIRE_EVENTS');
 assert.equal(refresh.sourceRevision,refresh.resultRevision);
 assert.deepEqual(verifyNativeReceiptChain(slice.commandReceipts,hash(slice.initialFixture),slice.initialFixture.revision,
  {requireInputs:true,allowSameRevisionCommands:['REFRESH_REPERTOIRE_EVENTS']}),
  {resultHash:slice.finalStateHash,revision:slice.commandReceipts.at(-1).resultRevision});
 assert.throws(()=>verifyNativeReceiptChain([refresh],refresh.sourceHash,refresh.sourceRevision,{requireInputs:true}),/not advanced/);
});

test('fresh WBC proof binds its first receipt to the real committed P15 endpoint and current runtime',()=>{
 const f=fixture(),context=verify(f);
 assert.equal(context.prefixHash,hash(f.state));assert.equal(context.fresh,true);
 assert.notEqual(nativeContinuationHash('AG',context,f.p15),nativeContinuationHash('P11',context,f.p15));
 assert.deepEqual(verifyNativeReceiptChain(f.wbc.receipts,f.verdict.finalStateHash,f.state.revision-1,{requireInputs:true}),{resultHash:hash(f.state),revision:f.state.revision});
});

test('fresh WBC linking rejects a substituted P15 endpoint, broken revisions, inputs and final state',()=>{
 for(const mutate of [
  f=>{f.wbc.archivedFinalHash='0'.repeat(64);},
  f=>{f.wbc.linkage.p15.commandChainHash='0'.repeat(64);},
  f=>{f.wbc.receipts[0].sourceHash='0'.repeat(64);f.wbc.receiptsHash=hash(f.wbc.receipts);},
  f=>{f.wbc.receipts[0].sourceRevision--;f.wbc.receiptsHash=hash(f.wbc.receipts);},
  f=>{f.wbc.receipts[0].input.forged=true;f.wbc.receiptsHash=hash(f.wbc.receipts);},
  f=>{f.state.revision++;},
 ]){
  const f=fixture();mutate(f);assert.throws(()=>verify(f));
 }
});

test('fresh source linkage rejects omitted files, changed API/calendar bytes and legacy downgrade',()=>{
 for(const mutate of [
  f=>{f.wbc.sourceManifest.pop();f.wbc.sourceManifestHash=hash(f.wbc.sourceManifest);},
  f=>{f.wbc.sourceManifest.find(r=>r.file==='apps/api/src/career-pro-national-shell.ts').sha256='0'.repeat(64);f.wbc.sourceManifestHash=hash(f.wbc.sourceManifest);},
  f=>{delete f.wbc.linkage;},
 ]){const f=fixture();mutate(f);assert.throws(()=>verify(f));}
});

test('continuation expected source hash comes from verified WBC evidence instead of a checkpoint header',t=>{
 const f=fixture(),context=verify(f),sourceHash=nativeContinuationHash('P11',context,f.p15);
 const directory=mkdtempSync(join(tmpdir(),'kbo-proof-'));
 t.after(()=>{const target=join(directory,'resume.gz');rmSync(target,{force:true});rmdirSync(directory);});
 const path=join(directory,'resume.gz'),initial={revision:0},state={revision:1},input={};
 const rows=[{command:'proof-test',input,inputHash:hash(input),sourceHash:hash(initial),sourceRevision:0,resultRevision:1,resultHash:hash(state)}];
 savePitcherCheckpoint({path,sourceHash},'test',{state,rows},{phase:'test'});
 assert.ok(loadPitcherCheckpoint({path,sourceHash},'test',initial));
 const changed=JSON.parse(gunzipSync(readFileSync(path)));
 changed.header.sourceHash='forged-authority';changed.headerHash=hash(changed.header);
 writeFileSync(path,gzipSync(JSON.stringify(changed)));
 assert.throws(()=>loadPitcherCheckpoint({path,sourceHash},'test',initial),/manifest mismatch/);
});
