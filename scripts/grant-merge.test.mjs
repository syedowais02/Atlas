import test from 'node:test';
import assert from 'node:assert/strict';
import {composeData,publishedFields} from './collector/merge.mjs';
import {browse,callState,fundingNeedsReview} from '../dist/directory.js';

const now=new Date('2026-11-29T00:00:00Z');
const config={intervalHours:6,staleAfterHours:48};
const url='https://example.org/programs';
const snapshot={id:'funding-source',url,lastAttempt:now.toISOString(),lastSuccess:now.toISOString(),status:'ok'};
test('new fellowships with a shared URL keep distinct identities across refresh and removal',()=>{
  const source={...snapshot,kind:'directory',adapter:'icann-fellowships',records:[91,92].map(n=>({
    url,grantKey:'icann-'+n+'-fellowship',authority:'funding-directory',
    fields:{event:'ICANN'+n+' Fellowship',baseStatus:'open',fundingTier:'full',start:'2027-10-01'}
  }))};
  const seed={opportunities:[]};
  const initial=composeData(seed,{sources:{x:source}},config,now).opportunities;
  assert.equal(new Set(initial.map(r=>r.id)).size,2);
  assert.ok(initial.every(r=>r.category==='funding' && r.fundingTier==='unknown'));
  const catalog=Object.fromEntries(initial.map(row=>[row.id,row]));
  const next=composeData(seed,{catalog,sources:{x:{...source,records:source.records.slice(1)}}},config,now);
  assert.deepEqual(next.opportunities.map(r=>r.id),initial.map(r=>r.id));
  assert.equal(callState(next.opportunities[0],now),'verify');
  assert.equal(callState(next.opportunities[1],now),'open');
});

test('updated grant terms reach the original funding card; stale terms are flagged and retries do not add changes',()=>{
  const seed={opportunities:[{id:'grant',event:'Grant 2027',category:'funding',baseStatus:'open',fundingTier:'partial',coverage:'Old cap',url,sources:[url]}]};
  const record={targetId:'grant',url,authority:'funding-organizer',fields:{event:'Grant 2027',coverage:'New cap',payment:'After attendance',fundingTier:'partial'}};
  const source={...snapshot,kind:'detail',adapter:'grant-terms',targetIds:['grant'],records:[record]};
  const data=composeData(seed,{sources:{x:source}},config,now);
  const [row]=browse(data.opportunities,{view:'funding'}, {},now);
  assert.equal(row.coverage,'New cap');
  assert.equal(row.sync.fundingTermsCheckedAt,snapshot.lastSuccess);
  assert.ok(data.sync.changes.some(c=>c.field==='coverage'));
  const again=composeData(seed,{sources:{x:source},published:publishedFields(data),changes:data.sync.changes},config,now);
  assert.deepEqual(again.sync.changes,data.sync.changes);
  assert.ok(fundingNeedsReview(row,new Date('2026-12-03')));
  assert.equal(callState(row,new Date('2026-12-03')),'verify');
  const failed=composeData(seed,{sources:{x:{...source,status:'error',error:'Changed layout'}}},config,now).opportunities[0];
  assert.equal(failed.coverage,'New cap');
  assert.equal(callState(failed,now),'verify');
});
