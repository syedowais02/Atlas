import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCuratedData} from './build-data.mjs';
import {browse,topicsOf} from '../dist/directory.js';
import {parseMadridCpp} from './collector/adapters.mjs';
import {statusOf,filteredRows,deadlineICS} from '../dist/model.js';
const data=buildCuratedData();
const now=new Date('2026-11-25T19:15:00Z');
const find=name=>data.opportunities.find(r=>r.event===name);
test('C++ search includes the same upcoming conferences as the topic filter and keeps pending calls separate',()=>{
  const now=new Date('2026-11-29T12:00:00Z');
  const names=filters=>browse(data.opportunities,{view:'events',...filters},{},now).map(row=>row.event);
  const conferences=names({topic:'C++'});
  for(const name of ['CppCon 2027','using std::cpp 2027','C++Now 2027','ACCU on Sea 2027'])assert.ok(conferences.includes(name));
  for(const q of ['cpp','C++','cplusplus'])assert.deepEqual(names({q}),conferences);
  assert.deepEqual(names({view:'calls',topic:'C++'}),[],'Research alone cannot confirm an open call');
  assert.deepEqual(names({family:'cppcon'}),['CppCon 2027']);
  assert.ok(names({topic:'Software architecture',region:'india'}).includes('Software Architects Bangalore — December meetup'));
  assert.ok(topicsOf({event:'Security Conference',sync:{sources:[{id:'confs-2027-cpp'}]}}).includes('C++'));
});
test('Madrid accepts only the current deadline in its call section and respects an explicit closure',()=>{
  const url='https://eventos.uc3m.es/156032/section/67733/using-std-cpp-2027.html';
  function parse(contents) {
    const event={title:'using std::cpp 2027',date_ini:'2027-03-08 09:00:00',date_end:'2027-03-10 19:00:00',sections:[{id:'67733',title:'Call for Talks',contents}]};
    const html='<script>var SYM = $.extend(SYM || {}, {data:'+JSON.stringify(event)+'});</script>';
    return parseMadridCpp(html,url).records[0].fields;
  }
  const deadline='<div class="cft-stat-label">Deadline</div><div class="cft-stat-val"><s>November 30, 2026</s> December 08, 2026</div>';
  const open=parse(deadline+'<a href="https://easychair.org/conferences/?conf=usingstdcpp2027">Submit Your Talk</a>');
  assert.equal(open.deadline,'2026-12-08');
  assert.equal(open.baseStatus,'open');
  assert.equal(parse(deadline+'<p>Submissions are now closed.</p>').baseStatus,'closed');
  assert.throws(()=>parse(deadline));
});
test('exact CET midnight cutoff stays open until its UTC instant',()=>{const r=find('FOSDEM — Go devroom');assert.equal(r.deadlineAt,'2026-11-30T23:00:00.000Z');assert.equal(statusOf(r,new Date('2026-11-30T22:59:59Z')),'open');assert.equal(statusOf(r,new Date('2026-11-30T23:00:00Z')),'expired');});
test('passed and restricted opportunities leave the active view',()=>{const active=filteredRows(data.opportunities,{view:'explore'},{},now);for(const name of ['FOSS United Chennai — November meetup','ContainerDays / AI Context London 2027','Internet Society Fellowship 2027','ICANN89 fellowship'])assert.ok(!active.some(r=>r.event===name),name);assert.equal(statusOf(find('FOSS United Lucknow — November meetup'),now),'past');});
test('planned openings need verification when their date arrives',()=>{const r=find('Cloud Native Rejekts EU');assert.equal(statusOf(r,now),'watch');assert.equal(statusOf(r,new Date('2026-12-08T00:00:00Z')),'verify');});
test('India and all-cost filters do not overstate eligibility or funding',()=>{const india=filteredRows(data.opportunities,{view:'india'},{},now);assert.ok(india.length>10);assert.ok(india.every(r=>r.region==='india'));assert.equal(filteredRows(data.opportunities,{view:'funding',funding:'full'},{},now).length,0);assert.ok(filteredRows(data.opportunities,{view:'funding'},{},now).some(r=>r.event==='Code Europe AI 2027'));});
test('unknown timezone waits for all possible timezones; no invented precise timestamp',()=>{const row={baseStatus:'open',deadline:'2026-12-06'};assert.equal(statusOf(row,new Date('2026-12-07T00:30:00Z')),'open');assert.equal(statusOf(row,new Date('2026-12-07T12:00:00Z')),'expired');const ics=deadlineICS(find('Open Community Experience (OCX) 2027'),now);assert.match(ics,/DTSTART;VALUE=DATE:20261206/);assert.match(ics,/time and timezone are unverified/);});
test('exact deadline exports UTC and folds lines without losing content',()=>{const r=find('Gophercamp 2027'),ics=deadlineICS(r,now);assert.match(ics,/DTSTART:20270228T225900Z/);for(const line of ics.split('\r\n'))assert.ok(new TextEncoder().encode(line).length<=75);assert.match(ics.replace(/\r\n /g,''),/https:\/\/sessionize.com\/gophercamp27/);});
test('every record has safe sources, stable unique IDs and dated provenance',()=>{assert.equal(new Set(data.opportunities.map(x=>x.id)).size,data.opportunities.length);for(const r of data.opportunities){assert.match(r.checked,/^\d{4}-\d{2}-\d{2}$/);assert.equal(new Date(r.checked).toISOString().slice(0,10),r.checked);assert.ok(r.sources.length);for(const url of r.sources)assert.equal(new URL(url).protocol,'https:');for(const id of r.talkIds)assert.ok(data.talks.some(t=>t.id===id));}assert.equal(data.opportunities.filter(r=>r.event==='KCD Pune').length,1);assert.equal(data.opportunities.filter(r=>r.event==='OpenNexus India').length,1);});
test('a saved closed opportunity remains accessible in the shortlist',()=>{const row=find('ContainerDays / AI Context London 2027');const visible=filteredRows(data.opportunities,{view:'saved'},{[row.id]:{stage:'Submitted'}},now);assert.equal(visible.length,1);assert.equal(visible[0].id,row.id);});
