import {hash,httpsURL} from './adapters.mjs';

export function canonicalURL(value) {
  const safe=httpsURL(value);if(!safe)return '';const u=new URL(safe);u.hostname=u.hostname.replace(/^www\./,'').replace(/^platform\.fossunited\.org$/,'fossunited.org');u.search='';u.pathname=u.pathname.replace(/\/+$/,'')||'/';return u.href;
}
const nameKey=value=>String(value||'').toLowerCase().replace(/\b20\d{2}\b/g,'').replace(/[^a-z0-9]/g,'');
const year=row=>row.start?.slice(0,4)||row.event?.match(/\b20\d{2}\b/)?.[0]||'';
const equivalentYear=(a,b)=>!year(a)||!year(b)||year(a)===year(b);
export function findMatch(rows,candidate,targetId) {
  if(targetId)return rows.find(r=>r.id===targetId);
  if(candidate.callKey)return rows.find(r=>r.callKey===candidate.callKey);
  const urls=[candidate.url,candidate.eventURL].filter(Boolean).map(canonicalURL);
  const eligible=r=>r.category==='talk'&&!r.callKey&&equivalentYear(r,candidate.fields);
  return rows.find(r=>eligible(r)&&[r.url,r.eventURL,r.extra].filter(Boolean).some(u=>urls.includes(canonicalURL(u)))) || rows.find(r=>eligible(r)&&nameKey(r.event)===nameKey(candidate.fields.event));
}
function newRow(candidate,source,at) {
  const f=Object.fromEntries(Object.entries(candidate.fields).filter(([key])=>['event','format','region',...autoFields].includes(key)));
  const identity=candidate.callKey||canonicalURL(candidate.eventURL||candidate.url)+'|'+year(f);
  const tags=candidate.topics||[];
  return {id:'auto-'+hash(identity).slice(0,18)+'-talk',category:'talk',origin:'automatic',event:f.event,url:candidate.url,eventURL:candidate.eventURL||candidate.url,extra:source.url,place:f.place||'Location not verified',start:null,end:null,deadline:null,deadlineAt:null,cutoff:'No verified CFP cutoff',opens:null,baseStatus:'verify',status:'Discovered automatically — verify with organizer',format:'Conference',recurring:false,region:f.region||(/India|Bengaluru|Bangalore|Mumbai|Chennai|Pune|Hyderabad|Vadodara/.test(f.place||'')?'india':/^Online$/.test(f.place||'')?'online':'international'),fundingTier:'unknown',funding:'Not verified',coverage:'No organizer travel or accommodation policy has been reviewed for this discovery.',gaps:'Do not treat a discovered event or free ticket as full travel funding.',match:'Suggested from directory tags: '+tags.join(', '),talkIds:topicMatches(tags.join(' ')+' '+f.event),sources:[candidate.url,candidate.eventURL,source.url].filter(Boolean),checked:at.slice(0,10),isNew:true,discoveredAt:at,action:'Read the organizer’s current CFP, eligibility and funding terms before preparing a submission.',...f};
}
function topicMatches(value) {
  const ids=[];
  if(/observability|otel|opentelemetry|sre|devops/i.test(value))ids.push('otel');
  if(/golang|\bgo\b|grpc|api|networking|sre/i.test(value))ids.push('retry');
  if(/cloud|kubernetes|devops|networking|sre/i.test(value))ids.push('scale');
  if(/golang|\bgo\b|grpc|stream/i.test(value))ids.push('stream');
  return ids;
}
const autoFields=['start','end','place','deadline','deadlineAt','cutoff','opens','baseStatus','status'];
const grantFields=['coverage','payment','eligibility','gaps','fundingTier'];
const publishedKeys=[...autoFields,...grantFields];

function discoveredGrant(candidate,source) {
  const at=source.lastSuccess || source.lastAttempt;
  return {
    id:candidate.targetId || 'auto-'+hash(source.id+'|'+candidate.grantKey).slice(0,18)+'-funding',
    grantKey:candidate.grantKey, grantSourceId:source.id, category:'funding', origin:'automatic',
    event:candidate.fields.event, url:candidate.url, sources:[candidate.url],
    place:'Location to be announced', region:candidate.fields.region || 'international', format:'Fellowship',
    fundingTier:'unknown', coverage:'Check the organizer for this round’s travel allowance and covered expenses.',
    cutoff:'Exact cutoff not published', baseStatus:'verify', status:'Check application', talkIds:[],
    checked:at.slice(0,10), discoveredAt:at
  };
}
export function composeData(curated,state,config,now=new Date()) {
  const rows=structuredClone(curated.opportunities);
  for(const previous of Object.values(state.catalog||{})){if(!previous.organizerDiscovered && !rows.some(r=>r.id===previous.id))rows.push(structuredClone(previous));}
  const baseline=state.published||publishedFields({opportunities:rows});
  const touched=new Set(),changes=[];
  for(const row of rows){row.sync={lastAttempt:null,lastSuccess:null,sources:[],issues:[],fieldUpdates:[]};}
  const sourceOrder=s=>s.kind==='directory'?0:s.kind!=='organizer'?1:
    /-index$/.test(s.adapter)?2:/-event$|-city$/.test(s.adapter)?3:s.adapter==='srecon-lightning'?5:4;
  const sources=Object.values(state.sources||{}).sort((a,b)=>sourceOrder(a)-sourceOrder(b));
  function track(row,source,issues=[]) {
    touched.add(row.id);const sync=row.sync;
    if(!sync.sources.some(s=>s.id===source.id))sync.sources.push({id:source.id,label:source.label,url:source.url,adapter:source.adapter,status:source.status,lastSuccess:source.lastSuccess,lastAttempt:source.lastAttempt,error:source.error||null});
    if(source.lastAttempt>(sync.lastAttempt||''))sync.lastAttempt=source.lastAttempt;
    if(source.lastSuccess>(sync.lastSuccess||''))sync.lastSuccess=source.lastSuccess;
    if(source.status==='error')sync.issues.push(`${source.label}: ${source.error}`);
    sync.issues.push(...issues);
    if(source.reviewRequired)sync.issues.push('The source page changed. Funding and eligibility notes need a manual recheck.');
    row.sources=[...new Set([...row.sources,source.url])];
  }
  for(const source of sources){
    for(const targetId of source.targetIds||[]){const row=rows.find(r=>r.id===targetId);if(row)track(row,source);}
    const seenGrants=new Set();
    for(const candidate of source.records||[]){
      const schedule=candidate.authority==='funding-directory' && source.adapter==='icann-fellowships';
      const official=source.kind==='organizer';
      const terms=candidate.authority==='funding-organizer' && ['grant-terms','cncf-grants','srecon-grants'].includes(source.adapter);
      let row;
      if(schedule || terms){
        row=rows.find(r=>r.category==='funding' && (r.id===candidate.targetId || (candidate.grantKey && r.grantKey===candidate.grantKey && r.grantSourceId===source.id)));
        if(!row){
          if(!(schedule || source.adapter==='srecon-grants') || !candidate.grantKey || !candidate.fields.event || !httpsURL(candidate.url))continue;
          row=discoveredGrant(candidate,source);
          if(official){row.organizerDiscovered=true;row.format='Attendee grant';}
        }
        seenGrants.add(row.id);
      }else{
        row=findMatch(rows,candidate,candidate.targetId);
        if(!row){
          if(!candidate.fields.event||!candidate.url)continue;
          row=newRow(candidate,source,source.lastSuccess||source.lastAttempt);
          if(official)row.organizerDiscovered=true;
        }
      }
      if(!row.sync){row.sync={lastAttempt:null,lastSuccess:null,sources:[],issues:[],fieldUpdates:[]};rows.push(row);}
      track(row,source,candidate.issues||[]);
      const fields=candidate.fields;
      if(candidate.authority==='organizer' || terms || schedule){
        if(!equivalentYear(row,fields)){row.sync.issues.push('The organizer page appears to describe a different edition. Previous event fields were retained.');continue;}
        if(official){
          if(candidate.callKey)row.callKey=candidate.callKey;
          if(candidate.eventURL)row.eventURL=candidate.eventURL;
          row.sources=[...new Set([...row.sources,candidate.url,candidate.eventURL,candidate.applicationURL].filter(Boolean))];
          row.url=candidate.url;
          if(candidate.topics?.length)row.organizerTopics=candidate.topics;
          if(candidate.fields.event)row.event=candidate.fields.event;
        }
        const keys=official ? [...publishedKeys,'region','recurring','format','eventMonth','period','action'] : terms ? publishedKeys : schedule ? [...autoFields,'region'] : autoFields;
        for(const key of keys){if(!(key in fields))continue;
          if(key==='fundingTier'&&!['unknown','ticket','partial','major','none'].includes(fields[key]))continue;
          // A weak inferred availability must not reopen a manually closed or restricted application.
          if(row.origin!=='automatic'&&['baseStatus','status'].includes(key)&&['closed','past','restricted','conditional'].includes(row.baseStatus)&&fields.baseStatus!=='closed'){
            if(fields.baseStatus==='open')row.sync.issues.push('The page now appears open, but this researched call was closed or restricted. Confirm the edition and eligibility before treating it as reopened.');
            continue;
          }
          const before=row[key],after=fields[key];
          if(JSON.stringify(before)!==JSON.stringify(after)){row[key]=after;row.sync.fieldUpdates.push({field:key,before:before??null,after,source:source.url,at:source.lastSuccess});}
        }
        row.sync.fieldsCheckedAt=source.lastSuccess;
        if(fields.baseStatus==='open' && source.status==='ok' && source.lastSuccess && !candidate.issues?.length){
          row.sync.openCheckedAt=source.lastSuccess;
          row.sync.openSource=source.url;
          row.sync.openRecheckAfter=new Date(Date.parse(source.lastSuccess)+Math.min(config.staleAfterHours,config.intervalHours*2)*3600000).toISOString();
        }
        if(terms || (official && 'fundingTier' in fields))row.sync.fundingTermsCheckedAt=source.lastSuccess;
        if(schedule)row.sync.fundingScheduleCheckedAt=source.lastSuccess;
      } else if(row.origin==='automatic') {
        // Structured directory dates can update directory-only records, never organizer-verified fields.
        if(!row.sync.fieldsCheckedAt)for(const key of ['start','end','place','region','deadline','deadlineAt','cutoff'])if(key in fields)row[key]=fields[key];
      } else {
        for(const key of ['start','end','deadline'])if(fields[key]&&row[key]&&fields[key]!==row[key])row.sync.issues.push(`Directory ${key} differs (${fields[key]}); retained the researched value (${row[key]}).`);
      }
      if(candidate.topics?.length&&row.origin==='automatic'){row.talkIds=[...new Set([...row.talkIds,...topicMatches(candidate.topics.join(' '))])];}
    }
    if(source.adapter==='icann-fellowships'){
      for(const row of rows){
        if(row.category!=='funding' || seenGrants.has(row.id) || !(row.grantSourceId===source.id || source.targetIds?.includes(row.id)))continue;
        track(row,source,['This fellowship round could not be confirmed in the latest schedule.']);
        row.sync.availabilityNeedsReview=true;
      }
    }
  }
  const staleMs=config.staleAfterHours*3600000;
  for(const row of rows){const s=row.sync;s.issues=[...new Set(s.issues)];
    const grantCheck=s.fundingTermsCheckedAt || s.fundingScheduleCheckedAt;
    if(grantCheck)s.fundingRecheckAfter=new Date(Date.parse(grantCheck)+staleMs).toISOString();
    if(!touched.has(row.id)){if(row.origin==='automatic')s.issues.push('Not seen in the latest source snapshots; retained for review.');s.status='untracked';}
    else if(s.sources.some(x=>x.status==='error'))s.status='error';
    else if(!s.lastSuccess||s.sources.some(x=>!x.lastSuccess||now.getTime()-Date.parse(x.lastSuccess)>staleMs))s.status='stale';
    else if(s.issues.length)s.status='review';else s.status='current';
    if(s.status==='review'&&row.baseStatus==='open')row.sync.availabilityNeedsReview=true;
    row.sources=[...new Set(row.sources)];
    for(const update of s.fieldUpdates){const previous=baseline[row.id];if(previous&&JSON.stringify(previous[update.field]??null)!==JSON.stringify(row[update.field]??null))changes.push({...update,before:previous[update.field]??null,after:row[update.field]??null,id:row.id,event:row.event});}
  }
  const statuses=Object.values(state.sources||{}).map(s=>({id:s.id,label:s.label,url:s.url,kind:s.kind,adapter:s.adapter,status:s.status,records:s.records?.length||0,lastAttempt:s.lastAttempt,lastSuccess:s.lastSuccess,error:s.error||null,reviewRequired:!!s.reviewRequired,issues:s.issues||[]}));
  return {...curated,mode:'automated',generatedAt:now.toISOString(),opportunities:rows,sync:{intervalHours:config.intervalHours,staleAfterHours:config.staleAfterHours,lastRun:state.lastRun||null,sources:statuses,changes:[...changes,...(state.changes||[])].filter((c,i,a)=>a.findIndex(x=>x.id===c.id&&x.field===c.field&&x.at===c.at)===i).slice(0,100),discoveryScope:'Go Wiki, confs.tech, DevOpsDays, FOSS United, ICANN fellowships, HasGeek, apidays, SREcon and C++Now. Organizer pages supply edition-specific calls and grant terms.'}};
}

export function publishedFields(data){return Object.fromEntries(data.opportunities.map(row=>[row.id,Object.fromEntries(publishedKeys.map(key=>[key,row[key]??null]))]));}
