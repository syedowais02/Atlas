import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {parseSessionize,parsePretalx,parseConfsTech,parseFossDirectory,parseDevopsdays,zonedTimestamp,englishDate,ADAPTER_VERSION} from './collector/adapters.mjs';
import {composeData,publishedFields} from './collector/merge.mjs';
import {refreshSource,atomicJSON} from './collector/run.mjs';
import {createClient} from './collector/http.mjs';
import {createScheduler} from './collector/scheduler.mjs';
import {directorySnapshot} from '../dist/attendance.js';
import {parseGoWiki} from './collector/go-wiki.mjs';
import {callState} from '../dist/directory.js';

test('Go Wiki keeps current and upcoming entries from the upcoming table', () => {
  const row = (name,date) => '<tr><td>'+name+'</td><td>'+date+'</td><td>Sydney</td><td><a href="https://example.org">Site</a></td><td><a href="https://example.org/cfp">CFP</a></td></tr>';
  const table = rows => '<table><thead><tr>'+['Name','Date','Location','Website','CFP'].map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+rows+'</tbody></table>';
  const html = '<h2 id="upcoming">Upcoming</h2>'+table(row('Old','2026-11-20')+row('GopherConAU','2027-11-10-12'))+'<h2>History</h2>'+table(row('Archive','2028-01-01'));
  const {records} = parseGoWiki(html,new Date('2026-11-29'));
  assert.deepEqual(records.map(r=>[r.fields.event,r.fields.end,r.fields.baseStatus]),[['GopherConAU','2027-11-12','verify']]);
  assert.throws(()=>parseGoWiki('<h2>Calendar moved</h2>',new Date()),/Unexpected Go Wiki/);
});

test('the public snapshot excludes online-only listings and keeps on-site editions with streaming', () => {
  const common = {startDate:'2027-05-03',endDate:'2027-05-04',url:'https://example.org',online:true};
  const input = [{...common,name:'Online edition',city:'',country:'India'},
    {...common,name:'London edition',city:'London',country:'UK'}];
  const parsed = parseConfsTech(JSON.stringify(input),common.url,'devops',new Date('2026-11-29'));
  const rows = parsed.records.map(record=>record.fields);
  rows.push({event:'Community stream',region:'india',place:'Online'});
  rows.push({event:'Warsaw meeting',region:'international',place:'Warsaw, Poland / online'});
  const visible = directorySnapshot({opportunities:rows}).opportunities;
  assert.deepEqual(visible.map(row=>row.event),['London edition','Warsaw meeting']);
  assert.equal(visible[0].place,'London, UK');
});

const at='2026-11-26T02:00:00.000Z',config={staleAfterHours:48,intervalHours:6};
test('an unchanged second refresh does not create another field-change entry',()=>{
  const candidate={url:'https://sessionize.com/example-2027/',authority:'organizer',fields:{event:'Go Example 2027',deadline:'2027-03-01'}};
  const first=composeData(seed(),{sources:{a:source([candidate])}},config,new Date(at));
  const second=composeData(seed(),{sources:{a:source([candidate],{lastSuccess:'2026-11-26T08:00:00.000Z'})},published:publishedFields(first),changes:first.sync.changes},config,new Date(at));
  assert.equal(first.sync.changes.length,1);assert.deepEqual(second.sync.changes,first.sync.changes);
});
test('a reused organizer URL cannot overwrite a different event edition',()=>{
  const candidate={targetId:'known-talk',url:'https://sessionize.com/example-2027/',authority:'organizer',fields:{event:'Go Example 2028',start:'2028-04-22',deadline:'2028-01-01'}};
  const result=composeData(seed(),{sources:{a:source([candidate])}},config,new Date(at));
  assert.equal(result.opportunities[0].start,'2027-04-22');assert.equal(result.opportunities[0].sync.status,'review');
});
test('unexpected incoming fields cannot change funding or application identity',()=>{
  const candidate={url:'https://new.test/',authority:'directory',fields:{event:'New event',start:'2027-04-22',fundingTier:'full',coverage:'Everything',id:'injected',category:'funding'}};
  const result=composeData({opportunities:[]},{sources:{a:source([candidate],{kind:'directory',targetIds:[]})}},config,new Date(at)).opportunities[0];
  assert.equal(result.fundingTier,'unknown');assert.equal(result.category,'talk');assert.notEqual(result.id,'injected');
});
const sessionHTML=(body='')=>`<html><title>Demo CFP</title><body><div id="left-column"><div class="ibox-title"><h4>Go Example 2027</h4></div><div><div class="text-navy">event starts</div><h2>22 Apr 2027</h2></div><div><div class="text-navy">event ends</div><h2>23 Apr 2027</h2></div><div><div class="text-navy">location</div><h2>Brno, Czechia</h2></div></div><div id="right-column"><div class="ibox-title"><span class="badge">open, 3 months left</span></div><div><div><span class="text-navy">Call closes at 11:59 PM</span></div><h2>28 Feb 2027</h2></div><strong>Central Europe (UTC+01:00)</strong><strong data-date="Sun, 28 Feb 2027 22:59:00 GMT|60"></strong>${body}</div></body></html>`;
const seed=()=>({updated:'2026-11-26',talks:[],changes:[],opportunities:[{id:'known-talk',event:'Go Example',category:'talk',url:'https://sessionize.com/example-2027/',extra:'',start:'2027-04-22',end:'2027-04-23',deadline:'2027-02-28',deadlineAt:'2027-02-28T22:59:00.000Z',baseStatus:'open',status:'Open',place:'Brno',checked:'2026-11-20',sources:['https://sessionize.com/example-2027/'],talkIds:['retry'],fundingTier:'major',coverage:'Previously reviewed travel and hotel',gaps:'Visa unknown'}]});
function source(records,extra={}){return {id:'source-1',label:'Example',kind:'detail',adapter:'sessionize',url:'https://sessionize.com/example-2027/',targetIds:['known-talk'],lastAttempt:at,lastSuccess:at,status:'ok',records,...extra};}
test('only explicit organizer confirmation qualifies, and an open call ages out on the device',()=>{
  const now=new Date(at);
  const record={authority:'organizer',targetId:'known-talk',url:'https://sessionize.com/example-2027/',fields:{baseStatus:'open'}};
  const build=s=>composeData(seed(),{sources:{one:s}},config,now).opportunities[0];
  const row=build(source([record]));
  assert.equal(callState(row,now),'open');
  assert.equal(callState(row,new Date(now.getTime()+12*3600000)),'verify');
  assert.equal(callState(build(source([],{adapter:'monitor'})),now),'verify');
  assert.equal(callState(build(source([{...record,fields:{deadline:'2027-02-28'}}])),now),'verify');
  assert.equal(callState(build(source([record],{status:'error'})),now),'verify');
  assert.equal(callState({...row,deadline:'2026-11-26',deadlineAt:null},now),'verify');
});
test('Sessionize extracts an explicit UTC cutoff instead of guessing timezone',()=>{const r=parseSessionize(sessionHTML(),'https://sessionize.com/example-2027/').records[0];assert.equal(r.fields.deadlineAt,'2027-02-28T22:59:00.000Z');assert.equal(r.fields.start,'2027-04-22');assert.equal(r.fields.baseStatus,'open');assert.deepEqual(r.issues,[]);});
test('conflicting organizer dates do not overwrite an existing deadline',()=>{const parsed=parseSessionize(sessionHTML('<p>The Call for Speakers ends on 15th of February 2027 at 11:59 PM CET.</p>'),'https://sessionize.com/example-2027/');assert.ok(parsed.records[0].issues.length);assert.equal(parsed.records[0].fields.deadline,undefined);const output=composeData(seed(),{sources:{a:source(parsed.records)}},config,new Date(at));assert.equal(output.opportunities[0].deadline,'2027-02-28');assert.equal(output.opportunities[0].baseStatus,'verify');assert.equal(output.opportunities[0].sync.status,'review');});
test('pretalx respects the event timezone including daylight saving',()=>{const html='<html><title>CFP</title><h1>Example 2027</h1><main>Submissions close on 2027-06-01 23:59 (Europe/Berlin)<a href="/example/submit/">Submit a proposal</a></main></html>';const row=parsePretalx(html,'https://pretalx.com/example/cfp').records[0];assert.equal(row.fields.deadlineAt,'2027-06-01T21:59:00.000Z');assert.equal(zonedTimestamp('2027-03-28','02:30','Europe/Berlin'),null);assert.equal(zonedTimestamp('2027-10-31','02:30','Europe/Berlin'),null);});
test('English dates accept organizer formats but reject invalid dates',()=>{assert.equal(englishDate('15th of December 2026'),'2026-12-15');assert.equal(englishDate('January 11, 2027'),'2027-01-11');assert.equal(englishDate('31 February 2027'),null);});
test('directory discovery only imports valid future entries and never infers funding',()=>{const input=[{name:'Go Example 2027',url:'https://example.org',startDate:'2027-04-22',endDate:'2027-04-23',city:'Bengaluru',country:'India',cfpEndDate:'2027-01-01',funding:'full'},{name:'Past',url:'https://past.test',startDate:'2025-01-01',endDate:'2025-01-02'}];const parsed=parseConfsTech(JSON.stringify(input),'https://directory.test/golang.json','golang',new Date(at));assert.equal(parsed.records.length,1);assert.equal(parsed.records[0].fields.region,'india');assert.equal(parsed.records[0].fields.fundingTier,undefined);const output=composeData({opportunities:[]},{sources:{a:source(parsed.records,{kind:'directory',targetIds:[]})}},config,new Date(at));assert.equal(output.opportunities[0].fundingTier,'unknown');});
test('FOSS and DevOpsDays discovery ignores past-event sections',()=>{const foss=parseFossDirectory('<html><title>FOSS</title><a class="v3-event-card" href="/c/pune/dec-26"><div class="v3-event-card__title">December meet</div><span class="chapter-brand-block">Pune</span><span class="v3-event-card__meta-date">12 Dec 2026 10:00 AM</span></a></html>','https://fossunited.org/events');assert.equal(foss.records[0].fields.start,'2026-12-12');const devops=parseDevopsdays('<html><title>Events</title><h2>Upcoming</h2><div class="events-page-col"><h4>April 2027</h4><a class="events-page-event" href="/events/2027-example">Apr 14 - 15: Example</a></div><h2>Past</h2><a class="events-page-event" href="/events/2020-old">Old</a></html>','https://devopsdays.org/events/');assert.equal(devops.records.length,1);assert.equal(devops.records[0].fields.end,'2027-04-15');});
test('directory duplicate keeps the curated ID, funding and organizer date',()=>{const c=seed();const candidate={url:c.opportunities[0].url,eventURL:'https://conference.test',authority:'directory',topics:['golang'],fields:{event:'Go Example 2027',start:'2027-04-22',end:'2027-04-23',deadline:'2027-03-01',baseStatus:'verify'}};const output=composeData(c,{sources:{a:source([candidate],{kind:'directory',targetIds:[]})}},config,new Date(at));assert.equal(output.opportunities.length,1);assert.equal(output.opportunities[0].id,'known-talk');assert.equal(output.opportunities[0].deadline,'2027-02-28');assert.equal(output.opportunities[0].fundingTier,'major');assert.ok(output.opportunities[0].sync.issues.some(x=>x.includes('differs')));});
test('page monitor records a change without changing reviewed funding or eligibility',()=>{const c=seed();const output=composeData(c,{sources:{a:source([],{adapter:'monitor',reviewRequired:true})}},config,new Date(at));assert.equal(output.opportunities[0].fundingTier,'major');assert.equal(output.opportunities[0].checked,'2026-11-20');assert.equal(output.opportunities[0].sync.status,'review');});
test('network and parser failures retain last good fields and success timestamp',async()=>{const previous=source([{url:'https://sessionize.com/example-2027/',fields:{deadline:'2027-02-28'},authority:'organizer'}],{version:ADAPTER_VERSION});const descriptor={id:'source-1',url:previous.url,label:'Example',adapter:'sessionize',kind:'detail'};for(const get of [async()=>{throw new Error('Timeout');},async()=>({body:'<html><title>Changed layout</title><body>No known CFP fields</body></html>'})]){const out=await refreshSource(descriptor,previous,get,'2026-11-27T00:00:00Z');assert.equal(out.status,'error');assert.equal(out.lastSuccess,at);assert.deepEqual(out.records,previous.records);}});
test('304 refreshes successful check time while preserving the parsed snapshot',async()=>{const previous=source([{fields:{deadline:'2027-02-28'}}],{version:ADAPTER_VERSION,etag:'abc'});const out=await refreshSource({id:'source-1',url:previous.url,adapter:'sessionize'},previous,async()=>({notModified:true}),'2026-11-27T00:00:00Z');assert.deepEqual(out.records,previous.records);assert.equal(out.lastSuccess,'2026-11-27T00:00:00Z');assert.equal(out.status,'ok');});
test('staleness depends on last success, not the latest failed attempt',()=>{const output=composeData(seed(),{sources:{a:source([],{adapter:'monitor',lastSuccess:'2026-11-20T00:00:00Z'})}},config,new Date(at));assert.equal(output.opportunities[0].sync.status,'stale');});
test('scheduler coalesces concurrent manual triggers and only schedules the next run once',async()=>{let calls=0,release;const scheduler=createScheduler({intervalHours:6,collect:()=>{calls++;return new Promise(resolve=>{release=resolve;});}});const a=scheduler.trigger(),b=scheduler.trigger();assert.equal(calls,1);assert.equal(scheduler.runtime.running,true);release({status:'succeeded'});await Promise.all([a,b]);assert.equal(scheduler.runtime.running,false);assert.ok(scheduler.runtime.nextRunAt);scheduler.stop();assert.equal(scheduler.runtime.enabled,false);});
test('atomic publishing produces a complete JSON file with no temporary residue',async()=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'speaker-atlas-test-'));const file=path.join(dir,'data.json');try{await atomicJSON(file,{rows:[1,2,3]});assert.deepEqual(JSON.parse(await fs.readFile(file,'utf8')),{rows:[1,2,3]});assert.deepEqual(await fs.readdir(dir),['data.json']);}finally{await fs.unlink(file).catch(()=>{});await fs.rmdir(dir);}});
test('HTTP reader enforces a response-size limit',async()=>{const client=createClient({perHostDelayMs:0,requestTimeoutMs:1000,maxResponseBytes:8},async()=>new Response('this response is too long',{status:200}));await assert.rejects(client('https://example.test'),/response-size limit/);});
