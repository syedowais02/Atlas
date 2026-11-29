import fs from 'node:fs';
import {directorySnapshot} from '../dist/attendance.js';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {composeData} from './collector/merge.mjs';
import {readJSON,readConfig,atomicJSON,STATE_PATH,SNAPSHOT_PATH} from './collector/run.mjs';
const root = path.resolve(import.meta.dirname, '..');
const read = name => JSON.parse(fs.readFileSync(path.join(root, 'research', name), 'utf8'));
export function buildCuratedData() {
const original = read('research.json');
const india = read('india-apidays-update.json');
const fresh = read('nov26.json');
const grants = read('funding-nov29.json');
const input = {...original, ...india};
const slug = value => value.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const canonical = name => name.replace('Open Nexus India', 'OpenNexus India');
const rows = new Map();
for (const [collection, category] of [['watch','talk'],['talks','talk'],['india','talk'],['closed','talk'],['funding','funding']]) {
  for (const item of input[collection]) {
    const name = canonical(item.event);
    const actualCategory = /scholarship|fellowship|travel grants/i.test(name) ? 'funding' : category;
    const id = slug(name) + '-' + actualCategory;
    const prior = rows.get(id) || {};
    const checked = collection === 'india' || /apidays|SREcon/.test(name) ? '2026-11-20' : '2026-11-19';
    const next = {...prior, ...item, id, event:name, category:actualCategory, checked:prior.checked > checked ? prior.checked : checked};
    next.sources = [...new Set([...(prior.sources || []), item.url, item.extra].filter(x => x && /^https:\/\//.test(x)))];
    if (collection === 'watch' && !next.status) next.status = item.opens ? 'Opens ' + item.opens : 'Watch — call not verified';
    next.isIndia = prior.isIndia || collection === 'india' || /India|Bengaluru|Bangalore|Mumbai|Chennai|Pune|Hyderabad|Goa|Amravati|Lucknow|Vadodara/.test(item.place || name);
    rows.set(id, next);
  }
}
for (const batch of [fresh,read('cpp-nov29.json')]) {
  for (const item of batch.additions) {
    const id = slug(item.event) + '-' + item.category;
    rows.set(id, {...item, id, checked:batch.checked, isNew:true, sources:[item.url,item.extra].filter(Boolean), isIndia:/India/.test(item.place)});
  }
}
const gophercon = read('gophercon-nov29.json');
for (const grant of grants.additions) {
  const id = slug(grant.event) + '-funding';
  rows.set(id, {...grant, id, category:'funding', checked:grants.checked, isIndia:grant.place.endsWith(', India')});
}
for (const edition of gophercon.editions) {
  const id = slug(edition.event) + '-talk';
  const previous = rows.get(id) || {id, category:'talk',sources:[]};
  rows.set(id, {...previous,...edition,checked:gophercon.checked});
}
const majorNames = ['Heidelberg Laureate Forum 2027','KubeCon + CloudNativeCon Europe travel fund','ICANN90 Fellowship'];
const cappedNames = ['Open Repositories 2027 scholarship','PyCon DE 2027 financial aid','PyCascades 2027 grants','PASC27 student travel grants'];
function fundingTier(row) {
  if (majorNames.includes(row.event) || row.funding === 'Travel + hotel') return 'major';
  if (cappedNames.includes(row.event) || /Capped|Limited|Domestic only/i.test(row.funding || '') || row.event === '.NET Conf 2026 Amravati') return 'partial';
  if (/ticket|Free entry|Dan Kohn/i.test((row.funding || '') + row.event)) return 'ticket';
  if (/No travel needed/.test(row.funding || '')) return 'remote';
  if (row.funding === 'No travel or hotel') return 'none';
  return 'unknown';
}
function timestamp(date, text) {
  if (!date) return null;
  const time = text.match(/(?:^|\s)(\d{1,2}):(\d{2})/);
  const zones = {AEDT:11,ICT:7,IST:5.5,CEST:2,EET:2,CET:1,CST:-6,EST:-5,PST:-8,UTC:0};
  const zone = text.match(/\b(AEDT|ICT|IST|CEST|EET|CET|CST|EST|PST|UTC)\b/);
  if (!time || !zone) return null;
  return new Date(Date.parse(date + 'T00:00:00Z') + (Number(time[1])*60 + Number(time[2]) - zones[zone[1]]*60)*60000).toISOString();
}
function baseStatus(row) {
  const s = row.status.toLowerCase();
  if (/concluded/.test(s)) return 'past';
  if (/closed/.test(s)) return 'closed';
  if (/restricted|poor eligibility/.test(s)) return 'restricted';
  if (/conditional.*prerequisite/.test(s)) return 'conditional';
  if (/conflict|verify status|verify availability|verify —|slot unverified|general intake|organizer pitch|cutoff unverified|different topic|speaker interest|session proposals/.test(s)) return 'verify';
  if (/^open\b/.test(s)) return 'open';
  return 'watch';
}
const talks = [
  {id:'otel',short:'Collector reliability',title:'What Survives a Collector Restart? Testing OpenTelemetry for Data Loss',tags:['OpenTelemetry','Observability','Reliability'],note:'Build a repeatable restart experiment. Track which telemetry is retained or lost and explain the limits of your test.',stage:'Lab idea'},
  {id:'retry',short:'gRPC retries',title:'Your gRPC Call Succeeded. Why Did It Take Three Attempts?',tags:['gRPC','Go','APIs'],note:'Use a small service to make attempts, deadlines and observable outcomes clear. Submit measured findings, with a reproducible demo.',stage:'Lab idea'},
  {id:'scale',short:'gRPC load balancing',title:'We Added Pods. Why Didn’t Our gRPC Service Get Faster?',tags:['gRPC','Kubernetes','Networking'],note:'Measure request distribution and throughput as pods are added. Separate connection behavior from the scaling result.',stage:'Lab idea'},
  {id:'stream',short:'Slow consumers',title:'What Happens When a gRPC Stream’s Consumer Falls Behind?',tags:['gRPC','Go','Streaming'],note:'Compare consumer rates in a controlled streaming lab. Explain backpressure and report only behavior you actually measured.',stage:'Lab idea'},
  {id:'transport',short:'Transport research',title:'What Would a Pluggable Transport Change in gRPC-Go?',tags:['Go','HTTP/3','Architecture'],note:'An additional research direction from the November 18 notes, not a finished talk or an implemented contribution. Recheck proposal status and develop a concrete experiment first.',stage:'Research direction'}
];
const opportunities = [...rows.values()].map(row => {
  Object.assign(row, fresh.updates[row.event] || {});
  if (grants.updates[row.event]) Object.assign(row, grants.updates[row.event], {checked:grants.checked});
  row.status ||= 'Watch — details pending';
  row.cutoff ||= /23:59 IST/.test(row.action || '') ? '23:59 IST (UTC+05:30)' : 'Exact cutoff not published';
  row.deadlineAt = timestamp(row.deadline, row.cutoff);
  row.baseStatus = baseStatus(row);
  row.fundingTier = fundingTier(row);
  row.region = row.isIndia ? 'india' : /^Online$|^Online programme/.test(row.place || '') ? 'online' : 'international';
  row.format ||= row.region === 'online' ? 'Online' : /meetup|ongoing|Golang Bangalore|Cloud Native Bangalore/.test(row.event) ? 'Meetup' : 'Conference';
  row.match ||= row.category === 'funding' ? 'Attendance opportunity — check eligibility' : '';
  const match = row.match + ' ' + (row.category === 'talk' ? row.note || '' : '');
  row.talkIds = [];
  if (/OTel|OpenTelemetry|Collector|telemetry|observability/i.test(match)) row.talkIds.push('otel');
  if (/retr|resilien|reliability|Go\/gRPC|Go networking/i.test(match)) row.talkIds.push('retry');
  if (/balanc|scal|Kubernetes|pods/i.test(match)) row.talkIds.push('scale');
  if (/stream|slow consumer|backpressure/i.test(match)) row.talkIds.push('stream');
  row.coverage ||= row.details || (row.event === '.NET Conf 2026 Amravati' ? 'Hotel and pass covered; travel subject to budget.' : 'Travel and accommodation coverage has not been verified.');
  row.gaps ||= row.fundingTier === 'major' ? 'Major costs listed by the organizer do not establish an all-cost award. Confirm visa, insurance, all meals, local transport, caps and reimbursement terms.' : '';
  row.sources = [...new Set([...(row.sources || []), row.url, row.extra].filter(Boolean))];
  row.opens ||= row.event === 'PyCon US 2027 travel grants' ? '2026-12-08' : row.event === 'ICANN90 Fellowship' ? '2027-03-22' : null;
  row.recurring = /series|ongoing|Golang Bangalore|Cloud Native Bangalore/.test(row.format + row.event);
  if (/^SREday (Warsaw|London|Katowice)$/.test(row.event)) row.action = 'Check the organizer’s linked CFP for current availability and the exact cutoff.';
  return row;
});
const data = {schemaVersion:1,updated:grants.checked,timezone:'Asia/Kolkata',mode:'curated',opportunities,talks,changes:[
  'Added OSOD, Gophercamp, OCX, ContainerDays Warsaw, Code Europe AI and Azure User Group Vadodara.',
  'Added PASC27 and ISPASS student grant leads with their caps, eligibility and pending application status.',
  'Archived ContainerDays London after checking the official closed portal. Flagged Warsaw’s contradictory dates.',
  'Marked the Chennai CFP date and Lucknow event as passed. Flagged the Internet Society prerequisite.',
  'Rechecked apidays/FOST India: August 2027 remains provisional, with 2026 text still on the page.'
]};
return data;
}
export async function buildData() {
  const curated=buildCuratedData(),state=await readJSON(STATE_PATH,null);
  const data=directorySnapshot(state?composeData(curated,state,await readConfig()):curated);
  await atomicJSON(SNAPSHOT_PATH,data);
  return data;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const data=await buildData();
  console.log(JSON.stringify({opportunities:data.opportunities.length,mode:data.mode,india:data.opportunities.filter(x=>x.region==='india').length}));
}
