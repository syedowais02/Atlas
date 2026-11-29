import assert from 'node:assert/strict';
import {readJSON,STATE_PATH,SNAPSHOT_PATH} from './collector/run.mjs';
import {validDate} from './collector/adapters.mjs';
import {isOnlineOnly} from '../dist/attendance.js';
import {filteredRows} from '../dist/model.js';
const data=await readJSON(SNAPSHOT_PATH,null);
assert.ok(data?.opportunities?.length,'Nonempty event collection');
const ids=new Set();
for(const row of data.opportunities){
  assert.equal(isOnlineOnly(row),false,'Online-only listing in directory: '+row.event);
  assert.ok(row.id&&!ids.has(row.id),'Unique ID: '+row.id);ids.add(row.id);
  assert.ok(row.event&&row.url&&Array.isArray(row.sources)&&Array.isArray(row.talkIds),row.id+' has required display fields');
  for(const key of ['start','end','deadline','checked'])if(row[key])assert.equal(validDate(row[key]),row[key],row.id+' '+key);
  if(row.deadlineAt)assert.ok(Number.isFinite(Date.parse(row.deadlineAt)),row.id+' valid cutoff');
  if(row.origin==='automatic')assert.equal(row.fundingTier,'unknown','Automatic discovery must not grant funding');
}
const state=await readJSON(STATE_PATH,{});
console.log(JSON.stringify({lastRun:state.lastRun,total:ids.size,automatic:data.opportunities.filter(r=>r.origin==='automatic').length,active:filteredRows(data.opportunities,{view:'explore'}).length,indiaActive:filteredRows(data.opportunities,{view:'india'}).length,errors:Object.values(state.sources||{}).filter(s=>s.status==='error').map(s=>({source:s.label,error:s.error})),adapters:Object.values(state.sources||{}).reduce((out,s)=>(out[s.adapter]=(out[s.adapter]||0)+1,out),{})},null,2));
