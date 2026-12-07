import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {canonicalSha256 as hash} from '../packages/engine/src/canonical-seal.ts';
import {nativeSliceVerdict,PITCHER_CREATIONS} from './m2-native-paths.mjs';

export const nativeFileHash=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
export function readNativeProof(path){
 const bytes=readFileSync(path);
 return JSON.parse(path.endsWith('.gz')?gunzipSync(bytes):bytes.toString('utf8'));
}
const sourceFiles=(directory,pattern=/\.(ts|json)$/)=>readdirSync(directory,{withFileTypes:true}).flatMap(entry=>{
 const path=directory+'/'+entry.name;
 return entry.isDirectory()?sourceFiles(path,pattern):pattern.test(entry.name)?[path]:[];
});
const engineFiles=()=>['packages/engine/src','packages/rules/src'].flatMap(directory=>sourceFiles(directory)).sort();
export function nativeKboRuntimeManifest(){
 const files=[...engineFiles(),...sourceFiles('apps/api/src'),
  ...['packages/engine/dist','packages/rules/dist'].flatMap(directory=>sourceFiles(directory,/\.(js|json)$/)),
  'packages/engine/package.json','packages/rules/package.json',
  'scripts/native-kbo-proof.mjs','scripts/m2-pitcher-checkpoint.mjs','scripts/m2-native-pitcher.mjs',
  'scripts/m2-native-paths.mjs','scripts/verify-native-kbo-rollover.mjs','scripts/verify-native-kbo-ag.mjs',
  'scripts/verify-native-kbo-p11.mjs','scripts/p11-development-policy.mjs','package.json','package-lock.json'];
 return files.sort().map(file=>({file,sha256:nativeFileHash(file)}));
}

export function verifyNativeP15(proof,{allowChangedFiles=[],productionOnly=false}={}){
 assert.equal(proof.sourceDrift,null,'P15 source drift');
 assert.equal(hash(proof.sourceManifest),proof.sourceManifestHash,'P15 manifest changed');
 const production=proof.sourceManifest.filter(row=>/^packages\/(engine|rules)\/src\//.test(row.file));
 assert.deepEqual(production.map(row=>row.file).sort(),engineFiles(),'P15 engine file set changed');
 for(const row of productionOnly?production:proof.sourceManifest){
  if(!allowChangedFiles.includes(row.file))assert.equal(nativeFileHash(row.file),row.sha256,row.file);
 }
 const slice=proof.slices.find(row=>row.id==='P15-native-season-renewal-and-counter');
 assert.ok(slice,'P15 native slice missing');
 const creation=PITCHER_CREATIONS[slice.prefix.creation];
 assert.ok(creation,'P15 creation missing');
 assert.equal(hash(slice.initialFixture),hash(creation()),'P15 creation changed');
 const verdict=nativeSliceVerdict(slice,['START_KBO_SEASON','CLOSE_KBO_SEASON','OFFER_KBO_RENEWAL',
  'OPEN_CAREER_AGENT_EVENTS','REQUEST_SALARY_COUNTER','ACCEPT_KBO_RENEWAL'],hash);
 assert.ok(verdict.ok,verdict.problem);
 verifyNativeReceiptChain(slice.commandReceipts,hash(slice.initialFixture),slice.initialFixture.revision,{requireInputs:true,allowSameRevisionCommands:['REFRESH_REPERTOIRE_EVENTS']});
 return {slice,verdict};
}

export function verifyNativeReceiptChain(rows,initialHash,initialRevision,{requireInputs=false,allowSameRevisionCommands=[]}={}){
 assert.ok(Array.isArray(rows)&&rows.length,'Native receipts missing');
 let resultHash=initialHash,revision=initialRevision;
 for(const row of rows){
  assert.equal(row.sourceHash,resultHash,'Native receipt source changed');
  assert.equal(row.sourceRevision,revision,'Native receipt revision changed');
  assert.ok(Number.isSafeInteger(row.resultRevision)&&(row.resultRevision>revision||row.resultRevision===revision&&allowSameRevisionCommands.includes(row.command)),'Native receipt revision not advanced');
  assert.match(row.resultHash,/^[a-f0-9]{64}$/,'Native result hash invalid');
  if(requireInputs||Object.hasOwn(row,'input'))assert.equal(hash(row.input),row.inputHash,'Native receipt input changed');
  resultHash=row.resultHash;revision=row.resultRevision;
 }
 return {resultHash,revision};
}

export function p15ProofLink(proof,slice,verdict){
 return {sourceManifestHash:proof.sourceManifestHash,commandChainHash:verdict.commandChainHash,
  finalStateHash:verdict.finalStateHash,commands:verdict.commands,creation:slice.prefix.creation,
  initialFixtureHash:slice.initialFixtureHash};
}

/** Fresh WBC evidence starts at the verified P15 endpoint and seals all continuation code before any new command. */
export function verifyWbcPrefix(wbc,p15,slice,verdict,initial,{requireFresh=false}={}){
 assert.equal(wbc.scope,'NATIVE_KBO_YEAR_ROLLOVER_AND_SCHEDULE_PUBLICATION','Wrong WBC proof scope');
 assert.equal(wbc.archivedFinalHash,verdict.finalStateHash,'WBC is unrelated to P15');
 assert.equal(wbc.receipts?.[0]?.command,'START_NEXT_KBO_SEASON','WBC must start at the P15 rollover');
 const fresh=wbc.linkage?.version===1;
 if(requireFresh||wbc.linkage!==undefined)assert.ok(fresh,'Fresh WBC linkage required');
 if(fresh){
  assert.deepEqual(wbc.linkage.p15,p15ProofLink(p15,slice,verdict),'WBC P15 linkage changed');
  assert.equal(hash(wbc.sourceManifest),wbc.sourceManifestHash,'WBC source manifest changed');
  assert.deepEqual(wbc.sourceManifest,nativeKboRuntimeManifest(),'WBC continuation source changed');
  assert.equal(hash(wbc.receipts),wbc.receiptsHash,'WBC receipts changed');
  assert.equal(wbc.initialStateHash,verdict.finalStateHash,'WBC start state changed');
 }
 const last=verifyNativeReceiptChain(wbc.receipts,verdict.finalStateHash,slice.commandReceipts.at(-1).resultRevision,{requireInputs:fresh});
 assert.equal(hash(initial),last.resultHash,'WBC state changed');
 assert.equal(initial.revision,last.revision,'WBC state revision changed');
 if(fresh)assert.equal(wbc.finalStateHash,last.resultHash,'WBC final state changed');
 assert.ok(wbc.wbc,'WBC tournament was not completed');
 assert.ok(initial.national.returnedCompetitions.some(id=>initial.national.competitions.find(r=>r.competitionId===id)?.tournament==='WBC'),'WBC return missing');
 return {fresh,prefixHash:last.resultHash,runtimeManifest:nativeKboRuntimeManifest(),wbcProofHash:hash(wbc)};
}

export function nativeContinuationHash(kind,context,p15){
 if(context.fresh)return hash({version:1,kind,prefixHash:context.prefixHash,wbcProofHash:context.wbcProofHash,
  p15ManifestHash:p15.sourceManifestHash,runtimeManifestHash:hash(context.runtimeManifest)});
 return hash({prefixHash:context.prefixHash,engineSources:p15.sourceManifestHash,
  verifier:kind==='AG'?nativeFileHash('scripts/verify-native-kbo-ag.mjs'):'p11-driver-resumable',
  calendarBoundary:nativeFileHash('apps/api/src/career-pro-national-shell.ts'),eventResolver:nativeFileHash('scripts/m2-native-pitcher.mjs')});
}

/** Reconstruct reporting from the checkpoint's sealed national ledger, never from transient driver memory. */
export function nativeP11Observations(c){
 const national=c.national??{},competitions=national.competitions??[],benefits=national.benefits??[];
 const tournaments=(national.selections??[]).map(sel=>{
  const own=sel.scores.find(row=>row.playerKey===c.protagonistKey);
  const scores=sel.roster.slots.map(slot=>sel.scores.find(row=>row.playerKey===slot.playerKey)?.score).filter(Number.isFinite);
  const result=competitions.find(row=>sel.selectionId===JSON.stringify(['national-selection',c.world.worldKey,row.seasonKey,row.tournament]));
  const benefitReceipt=result&&benefits.find(row=>row.competitionId===result.competitionId&&row.benefitType==='ATHLETE_ELIGIBLE'&&row.resultVersion===result.resultVersion);
  const selected=sel.roster.slots.some(slot=>slot.playerKey===c.protagonistKey);
  const registered=result?.registered===true,appeared=result?.officialAppearance===true;
  const returned=!!result&&national.returnedCompetitions?.includes(result.competitionId)===true;
  const qualifyingMedal=!!result&&(result.tournament==='AG'&&result.medal==='GOLD'||result.tournament==='OLY'&&['GOLD','SILVER','BRONZE'].includes(result.medal));
  const benefit=!!benefitReceipt;
  return {selectionId:sel.selectionId,tournament:sel.tournament,season:sel.seasonKey,selected,
   score:own?.score??null,cutoff:scores.length?Math.min(...scores):null,ovr:own?.roleOVR??null,performanceIndex:own?.performanceIndex??null,
   competitionId:result?.competitionId??null,registered,appeared,returned,finalRank:result?.finalRank??null,
   medal:result?.medal??null,games:result?.gameKeys?.length??0,benefit,
   benefitReceipt:benefitReceipt??null,
   proofComplete:selected&&registered&&appeared&&returned&&qualifyingMedal&&benefit};
 });
 // Prefer the actual qualifying event to an earlier selected WBC or a no-appearance tournament.
 const result=tournaments.find(row=>row.proofComplete)??[...tournaments].reverse().find(row=>row.selected);
 return {tournaments,result:result?{...result,militaryStatus:c.military?.status??null}:null,
  proofComplete:tournaments.some(row=>row.proofComplete)};
}
