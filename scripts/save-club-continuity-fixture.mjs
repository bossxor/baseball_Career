import assert from 'node:assert/strict';
import { readFileSync,writeFileSync,renameSync } from 'node:fs';
import { gzipSync,gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { decodeClubLongCheckpoint,encodeClubLongCheckpoint,stepClubLongRun } from '../packages/engine/src/kbo-club-long-run.ts';
const out=process.argv[2],sha=b=>createHash('sha256').update(b).digest('hex');
const baseline=JSON.parse(readFileSync(out+'/baseline-summary.json'));
const meta=JSON.parse(readFileSync(out+'/midpoint-meta.json'));
const initial=gunzipSync(readFileSync(out+'/midpoint.json.gz'),{maxOutputLength:48*1048576});
assert.equal(sha(initial),meta.checkpointHash);
let cp=decodeClubLongCheckpoint(initial.toString()),n=0;
const start=performance.now();
while(cp.game.days.days.length<30){
 assert.ok(n<baseline.calls&&performance.now()-start<320000&&process.memoryUsage().heapUsed<768*1048576);
 cp=stepClubLongRun(cp,1); n++;
 if(n%10===0)console.log(JSON.stringify({n,days:cp.game.days.days.length,games:cp.gamesPlayed}));
}
const raw=Buffer.from(encodeClubLongCheckpoint(cp)); assert.equal(raw.length,baseline.summary.checkpointRawBytes);
assert.equal(sha(raw),baseline.summary.rawHash);
const gz=gzipSync(raw,{level:1});assert.ok(gz.length<16*1048576);
writeFileSync(out+'/final-fixture.json.gz.tmp',gz);renameSync(out+'/final-fixture.json.gz.tmp',out+'/final-fixture.json.gz');
console.log(JSON.stringify({success:true,n,rawBytes:raw.length,rawHash:sha(raw),gzipBytes:gz.length,gzipHash:sha(gz),elapsedMs:Math.round(performance.now()-start)}));
