import {load} from 'cheerio';
import {compact, englishDate, hash, httpsURL, parseSessionize, validDate} from './adapters.mjs';
import {parallelMap} from './http.mjs';

const pending = {baseStatus:'watch', status:'Event announced; speaker call unconfirmed'};
const dateOnly = 'Organizer deadline date. Exact cutoff time unverified.';
const rootCall = '/rootconf/call-for-submissions-platform-engineering-meet-ups/';
const systemsCall = '/bengalurusystemsmeetup/cfp/';
const txt = el => compact(el.text());
const monthNumber = name => 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').indexOf(name.slice(0,3).toLowerCase()) + 1;

function localLink(href, base, path) {
  if (!href) return null;
  const value = httpsURL(href, base);
  if (!value) return null;
  const link = new URL(value);
  return link.origin === new URL(base).origin && path.test(link.pathname) ? value : null;
}
function task(adapter, url, context = {}) { return {adapter, url, context}; }
function record(fields, url, options = {}) {
  return {authority:'organizer', fields, url, topics:[], issues:[], ...options};
}
function requireLayout(condition, message) { if (!condition) throw new Error(message); }

// Only calendar cards from the selected community can add detail requests.
// Calendar weeks include days on either side of the event; use the event's JSON-LD for dates.
function hasgeekIndex($, url, today) {
  const cards = $('a.card--upcoming[href]');
  requireLayout(cards.length || /no upcoming events/i.test(txt($('main'))), 'HasGeek calendar not recognized.');
  const children = [];
  const community = new URL(url).pathname.split('/')[1];
  for (const el of cards.toArray()) {
    const card = $(el);
    const link = localLink(card.attr('href'), url, /^\/(?:rootconf|bengalurusystemsmeetup)\/[\w-]+\/$/);
    if (!link || !new URL(link).pathname.startsWith('/'+community+'/')) continue;
    const path = new URL(link).pathname;
    if (path === rootCall || path === systemsCall) {
      children.push(task('hasgeek-series', link));
      continue;
    }
    const place = txt(card.find('.card__body__location'));
    if (!place || /\bonline\b|\bvirtual\b/i.test(place)) continue;
    const months = card.find('.calendar__month__name').toArray().map(e=>txt($(e)).match(/^([a-z]+)\s+(20\d\d)$/i)).filter(Boolean);
    if (!months.some(m => m[2]+'-'+String(monthNumber(m[1])).padStart(2,'0') >= today.slice(0,7))) continue;
    children.push(task('hasgeek-event', link));
  }
  return {children};
}
function hasgeekEvent($, url, today) {
  const meta = $('script[type="application/ld+json"]').toArray()
    .map(el=>JSON.parse($(el).text())).find(item=>item['@type']==='Event');
  requireLayout(meta && meta.name, 'HasGeek event metadata missing.');
  const place = meta.location;
  const start = validDate(meta.startDate?.slice(0,10)), end = validDate(meta.endDate?.slice(0,10)) || start;
  if (!start || end < today || /Cancelled|Postponed/.test(meta.eventStatus) || place?.['@type'] !== 'Place' || !/^(?:IN|India)$/i.test(place.address?.addressCountry)) return {};
  const root = new URL(url).pathname.startsWith('/rootconf/');
  const name = (root?'Rootconf':'Bengaluru Systems')+' · '+meta.name;
  const fields = {event:name, start, end, place:[place.name,place.address.addressLocality,'India'].filter(Boolean).join(', '), region:'india', ...pending};
  const options = {topics:root?['devops','sre']:['distributed systems'], eventURL:url};
  if (root && /platform engineering meet-?up/i.test(name)) options.callKey = 'rootconf-platform-'+start;
  const call = localLink($('a#submissions').attr('href'),url,/\/sub$/);
  const children = call ? [task('hasgeek-form',call,{fields,options})] : [];
  return {records:[record(fields,url,options)],children};
}
function hasgeekSeries($, url, today) {
  const path = new URL(url).pathname;
  const submit = localLink($('a#submissions').attr('href'),url,/\/sub$/);
  requireLayout(submit && new URL(submit).pathname === path+'sub', 'HasGeek submission page not linked.');
  const children = [];
  if (path === systemsCall && /in-person meet-?up/i.test(txt($('p')))) {
    const fields = {event:'Bengaluru Systems Meetup — in-person talks', place:'Bengaluru, India', region:'india',format:'Meetup',recurring:true,...pending};
    children.push(task('hasgeek-form',submit,{fields,options:{eventURL:url,callKey:'bengaluru-systems-rolling',topics:['distributed systems','stream','networking']}}));
  } else if (path === rootCall) {
    for (const el of $('li').toArray()) {
      const line = $(el);
      if (!/^.*\bDate\s*:/i.test(txt(line)) || !line.children('strong').length) continue;
      const list = line.parent();
      const start = englishDate(txt(line));
      const place = list.children('li').map((_,e)=>txt($(e))).get().find(s=>/Location\s*:/i.test(s))?.split(/Location\s*:/i).pop().trim();
      const cfp = list.children('li').filter((_,e)=>/\bCfP link/i.test(txt($(e)))).find('a').attr('href');
      if (!start || start < today || !place || !/Bangalore|Bengaluru/i.test(place) || localLink(cfp,url,/\/sub$/)!==submit) continue;
      const fields = {event:'Rootconf · Platform Engineering meetup',start,end:start,place:place+', India',region:'india',format:'Meetup',...pending};
      children.push(task('hasgeek-form',submit,{fields,options:{callKey:'rootconf-platform-'+start,eventURL:url,topics:['observability','sre']}}));
    }
  }
  return {children};
}
function hasgeekForm($, job) {
  const state = txt($('[data-cy="cfp-state"]').first());
  const href = localLink($('[data-cy="propose-a-session"]').attr('href'),job.url,/\/sub\/new$/);
  const open = href && new URL(href).pathname === new URL(job.url).pathname+'/new' && /^accepting submissions\b/i.test(state);
  const closed = /closed|no longer accepting/i.test(state);
  requireLayout(open || closed, 'HasGeek form availability could not be verified.');
  const fields = {...job.context.fields, baseStatus:open?'open':'closed', status:open?'HasGeek accepts submissions':'Submissions closed'};
  // A series-wide deadline does not belong to a single dated occurrence.
  const deadline = fields.recurring && englishDate(state);
  if (deadline) Object.assign(fields,{deadline,deadlineAt:null,cutoff:dateOnly});
  return {records:[record(fields,job.url,job.context.options)]};
}

function apidaysIndex($, url) {
  const cards = $('a.apidays---event[href]');
  requireLayout(cards.length, 'apidays event cards missing.');
  const children = [];
  for (const el of cards.toArray()) {
    const card = $(el), name = txt(card.find('.paragraph-23-event'));
    const link = localLink(card.attr('href'),url,/^\/events\/[\w-]+\/?$/);
    if (!link || !/^apidays\s/i.test(name)) continue;
    const year = txt(card.find('.apidays---home-event-date-wrap')).match(/20\d{2}/)?.[0];
    children.push(task('apidays-city',link,{name,year}));
  }
  return {children};
}
function apidaysCity($, job, today) {
  const heading = $('h1').first(), name = txt(heading);
  requireLayout(name.toLowerCase()===job.context.name.toLowerCase(), 'apidays city differs from calendar.');
  const hero = txt(heading.parent().find('.w-embed').first()).split(/\s*[•|]\s*/);
  const match = hero[0].match(/^(?:(\d{1,2})(?:\s*[-–—]\s*(\d{1,2}))?\s+)?([a-z]+)\s+(20\d{2})$/i);
  requireLayout(match && monthNumber(match[3]) && hero[1], 'apidays edition date or venue unconfirmed.');
  const [,first,last,month,year] = match;
  requireLayout(!job.context.year || year===job.context.year, 'Calendar and city page give different editions.');
  const eventMonth = year+'-'+String(monthNumber(month)).padStart(2,'0');
  if (eventMonth < today.slice(0,7) || /\b(?:online|virtual)\b/i.test(hero[1])) return {};
  const start = first ? englishDate(first+' '+month+' '+year):null, end = last ? englishDate(last+' '+month+' '+year):start;
  requireLayout(!first || (start && end && end >= start), 'Invalid apidays date range.');
  if (end && end < today) return {};
  const fields = {event:name+' '+year,region:/\bIndia\b/i.test(name)?'india':'international',place:hero[1],start,end,eventMonth,period:month+' '+year,...pending};
  const opts = {topics:['api'],eventURL:job.url};
  if (name==='apidays India' && year==='2027') opts.targetId='fost-india-apidays-evolution-talk';
  // City pages retain old edition links and a generic intake. Only follow an edition-specific portal.
  const children = [];
  for (const e of $('a[href]').toArray()) {
    const a=$(e), link=httpsURL(a.attr('href'),job.url);
    if (!link || !/apply to speak|call for speakers/i.test(txt(a))) continue;
    const u=new URL(link), slug=new URL(job.url).pathname.split('/').filter(Boolean).pop();
    if ((u.hostname==='sessionize.com' && u.pathname.replace(/\/$/,'')==='/apidays-'+slug+'-'+year) ||
        (u.hostname==='confengine.com' && u.pathname.replace(/\/$/,'')==='/conferences/apidays-'+slug+'-'+year))
      children.push(task('apidays-call',link,{fields,options:opts}));
  }
  return {records:[record(fields,job.url,opts)],children};
}

function parseApidaysCall(body,job) {
  const {fields,options}=job.context;
  if (new URL(job.url).hostname==='sessionize.com') {
    const parsed=parseSessionize(body,job.url).records[0];
    requireLayout(compact(parsed.fields.event).toLowerCase()===fields.event.toLowerCase(),'Sessionize edition mismatch.');
    return {records:[{...record({...fields,...parsed.fields},job.url,options),issues:parsed.issues}]};
  }
  const $=load(body);
  const title=txt($('h1').first())+' '+txt($('title'));
  requireLayout(title.toLowerCase().includes(fields.event.toLowerCase()),'ConfEngine edition mismatch.');
  const main=$('main').length ? $('main') : $('body');
  const closed=/call for (?:proposals|speakers) is (?:now )?closed/i.test(txt(main));
  const open=main.find('a[href]').toArray().some(el=>/^(?:submit|propose) (?:a |your )?(?:proposal|talk|session)$/i.test(txt($(el))) &&
    localLink($(el).attr('href'),job.url,/\/proposals?\/(?:new|create)\/?$/)?.startsWith(job.url.replace(/\/$/,'')+'/'));
  return {records:[record({...fields,baseStatus:closed?'closed':open?'open':'verify',
    status:closed?'ConfEngine call closed':open?'ConfEngine accepts proposals':'Confirm the edition’s call'},job.url,options)]};
}

function cppnowPortal($,url,today) {
  const edition=txt($('h1,h2').first()).match(/^(C\+\+Now (20\d\d))\s*[-–—]\s*Submissions Portal/i);
  const copy=txt($('body')), line=copy.match(/deadline for submissions is ([A-Za-z]+ \d{1,2},? 20\d\d)/i);
  const deadline=englishDate(line?.[1]||'');
  requireLayout(edition && deadline && deadline.slice(0,4)<=edition[2], 'C++Now portal edition or deadline missing.');
  const closed=/submissions (?:are|have been) (?:now )?closed/i.test(copy) || deadline<today;
  const open=/you can submit new proposals/i.test(copy) && $('a[href="/login"]').length;
  const fields={event:edition[1],deadline,deadlineAt:null,cutoff:dateOnly,baseStatus:closed?'closed':open?'open':'verify',
    status:closed?'C++Now submissions closed':open?'C++Now portal accepts proposals':'Confirm the C++Now submission form'};
  const children=[];
  for(const e of $('a[href]').toArray()){
    const link=httpsURL($(e).attr('href'),url);
    if(link && /^https:\/\/cppnow\.org\/announcements\/20\d\d\/\d\d\//.test(link) && link.endsWith('/'+edition[2]+'-call-for-submissions/'))
      children.push(task('cppnow-call',link));
  }
  return {records:[record(fields,url,{topics:['cpp'],eventURL:'https://cppnow.org/'})],children};
}
function cppnowCall($, url, today) {
  const year = txt($('h1')).match(/^(20\d\d) Call For Submissions$/i)?.[1];
  const article = $('article').first();
  requireLayout(year && url.includes('/'+year+'-call-for-submissions') && article.length, 'C++Now call edition unrecognized.');
  const copy = txt(article);
  const due = article.find('tr').filter((_,e)=>/^Proposal submissions due/i.test(txt($(e)))).first().children().last().text();
  const deadline = englishDate(compact(due)+(due.match(/20\d\d/)?'':' '+year));
  const range = copy.match(/to be held ([A-Za-z]+ \d{1,2})(?:st|nd|rd|th)?\s*[-–—]\s*([A-Za-z]+ \d{1,2})(?:st|nd|rd|th)?,?\s*(20\d\d),?\s+in ([^.]+)\./i);
  const start = range && englishDate(range[1]+' '+range[3]), end = range && englishDate(range[2]+' '+range[3]);
  requireLayout(deadline && start && end && range[3]===year && deadline<=start && end>=start, 'C++Now event or deadline dates unverified.');
  if (end < today) return {};
  const submit = article.find('a[href]').toArray().some(e=>httpsURL($(e).attr('href'),url)?.startsWith('https://speak.cppnow.org/') && /submit.*proposal/i.test(txt($(e))));
  const closed = /submissions (?:are|have been) (?:now )?closed/i.test(copy) || deadline<today;
  const open = submit && /call for submissions is (?:now )?open/i.test(copy);
  const fields = {event:'C++Now '+year,start,end,place:range[4],deadline,deadlineAt:null,cutoff:dateOnly,
    baseStatus:closed?'closed':open?'open':'verify',status:closed?'C++Now call closed':open?'C++Now accepts proposals':'Confirm the C++Now submission form'};
  if (/speakers are responsible for covering the costs of their own travel and lodging/i.test(copy))
    Object.assign(fields,{fundingTier:'none',coverage:'Regular speakers pay for their own travel and lodging.',gaps:'Student volunteer assistance is a separate program.'});
  return {records:[record(fields,url,{topics:['cpp'],eventURL:'https://cppnow.org/'})]};

}

function sreconIndex($, url, today) {
  const titles = $('tr .conference-title');
  requireLayout(titles.length, 'USENIX event table missing.');
  const records = [], children = [];
  for (const el of titles.toArray()) {
    const title=$(el), name=txt(title), tr=title.closest('tr');
    if (!/^SREcon\d{2}\b/.test(name)) continue;
    const range=txt(tr.find('.views-field-field-conference-date')).match(/^([a-z]+)\s+(\d+)(?:\s*[–—-]\s*(?:([a-z]+)\s+)?(\d+))?,\s*(20\d\d)$/i);
    if (!range) continue;
    const start=englishDate(range[2]+' '+range[1]+' '+range[5]), end=englishDate((range[4]||range[2])+' '+(range[3]||range[1])+' '+range[5]);
    const place=[txt(tr.find('.address')),txt(tr.find('.country'))].filter(Boolean).join(', ');
    if (!start || !end || end<today || !place || /online|virtual/i.test(place)) continue;
    const home=localLink(title.closest('a').attr('href'),url,/^\/conference\/srecon\d{2}[a-z]+\/?$/);
    const fields={event:name+' — regular talks',start,end,place, ...pending};
    const key=name.toLowerCase().replace(/[^a-z0-9]/g,'');
    const options={topics:['sre','observability'],callKey:key+'-regular', eventURL:home||url};
    if(name==='SREcon27 Americas') options.targetId='srecon27-americas-regular-talks-talk';
    records.push(record(fields,home||url,options));
    if (home) children.push(task('srecon-home',home,{name,key,fields,options}));
  }
  return {records,children};
}
function sreconHome($,job) {
  const ctx=job.context, children=[];
  requireLayout(txt($('h1').first()).includes(ctx.name), 'SREcon edition differs from calendar.');
  const root=new URL(job.url).pathname.replace(/\/$/,'')+'/';
  for (const el of $('a[href]').toArray()) {
    const link=localLink($(el).attr('href'),job.url,/^\/conference\/srecon\d{2}[a-z]+\/[\w-]+\/?$/);
    if (!link || !new URL(link).pathname.startsWith(root)) continue;
    const slug=new URL(link).pathname.slice(root.length).replace(/\/$/,'');
    if (slug==='call-for-participation') children.push(task('srecon-call',link,ctx));
    if (slug==='grants') children.push(task('srecon-grants',link,ctx));
    if (/lightning/.test(slug) && /call|submit/i.test(txt($(el)))) children.push(task('srecon-lightning',link,ctx));
  }
  return {children};
}
function sreconCall($,job,today) {
  const {name,key,fields,options}=job.context;
  requireLayout(txt($('h1').first()).includes(name), 'SREcon call edition differs from calendar.');
  const dedicated=job.adapter==='srecon-lightning';
  const records=[],children=[];
  if (!dedicated) {
    const line=$('li').toArray().map(el=>txt($(el))).find(s=>/^Talk proposals due:/i.test(s));
    const deadline=englishDate(line||'');
    if(deadline){
      const closed=deadline<today;
      records.push(record({...fields,deadline,cutoff:dateOnly,baseStatus:closed?'closed':'verify',status:closed?'Regular talk deadline passed':'Regular talk deadline published'},job.url,options));
    }
  }
  const header=$('h2,h3').filter((_,e)=>/^Lightning Talks$/i.test(txt($(e)))).first();
  const section=dedicated ? $('h1').first().closest('#content,main,article') : header.nextUntil('h2,h3');
  if (!section.length) return {records,children};
  const copy=txt(section);
  const opening=copy.match(/will open in ([A-Za-z]+ 20\d\d)/i)?.[1];
  const closed=/\b(?:submissions? (?:are|is) (?:now )?closed|call (?:is|has) (?:now |been )?closed)\b/i.test(copy);
  const anchors=section.find('a[href]').add(section.filter('a[href]'));
  const apply=anchors.toArray().find(e=>/submit (?:a |your )?(?:lightning talk|proposal)/i.test(txt($(e))) && httpsURL($(e).attr('href'),job.url));
  const open=!!apply && !opening && !closed;
  const due=copy.match(/(?:lightning talk (?:proposals|submissions) due|submissions close|deadline)\s*:\s*([^.;]{5,65})/i);
  const deadline=due?englishDate(due[1]):null;
  const state=closed?'closed':opening?'watch':open?'open':'verify';
  records.push(record({...fields,event:name+' — lightning talks',format:'Lightning talks',deadline,deadlineAt:null,cutoff:deadline?dateOnly:'Lightning talk deadline unconfirmed',
    baseStatus:state,status:opening?'Lightning talk call announced for '+opening:open?'Accepting lightning talks':closed?'Lightning talk call closed':'Check lightning talk call',
    action:opening?'Check for the lightning talk application in '+opening+'.':'Read the separate lightning talk application.'},
    job.url,{eventURL:options.eventURL,callKey:key+'-lightning',topics:options.topics}));
  if (!dedicated) for(const el of anchors.toArray()){
    const link=localLink($(el).attr('href'),job.url,/\/[\w-]*lightning[\w-]*\/?$/);
    if(link && new URL(link).pathname.startsWith(new URL(options.eventURL).pathname+'/')) children.push(task('srecon-lightning',link,job.context));
  }
  return {records,children};
}
function sreconGrants($,job,today) {
  const {name,key,fields}=job.context;
  requireLayout(txt($('h1').first()).includes(name+' Grant'), 'SREcon grant edition differs from calendar.');
  const label=$('h2,h3,p').toArray().map(e=>txt($(e))).find(s=>/^Grant applications due\b/i.test(s));
  const deadline=englishDate(label||'');
  const records=[];
  for(const type of ['Student','Professional']){
    const heading=$('h2,h3').filter((_,e)=>txt($(e))===type+' Grants').first();
    if(!heading.length) continue;
    const section=heading.nextUntil('h2,h3');
    const link=section.find('a[href]').toArray().map(e=>localLink($(e).attr('href'),job.url,/\/[\w-]+-grant-application\/?$/)).find(u=>u && new URL(u).pathname===new URL(job.url).pathname.replace(/grants\/?$/,type.toLowerCase()+'-grant-application'));
    const limited=/rarely cover complete travel costs/i.test(txt(section));
    const covers=/travel, accommodations?, and registration/i.test(txt(section));
    const closed=deadline && deadline<today;
    const grantKey=key+'-'+type.toLowerCase();
    const opts={authority:'funding-organizer',grantKey,applicationURL:link};
    if(type==='Student' && name==='SREcon27 Americas') opts.targetId='srecon27-usenix-student-grants-funding';
    records.push(record({event:name+' — '+type.toLowerCase()+' grant',start:fields.start,end:fields.end,place:fields.place,deadline,deadlineAt:null,cutoff:deadline?dateOnly:'Grant deadline unconfirmed',
      baseStatus:closed?'closed':link&&deadline?'open':'verify',status:closed?'Grant deadline passed':link&&deadline?'Organizer links the grant application':'Check grant application',
      fundingTier:limited && covers?'partial':'unknown',coverage:limited && covers?'Helps with travel, accommodation and registration. Awards rarely cover all travel costs.':'Amount and covered expenses unconfirmed.',
      eligibility:type==='Student' && /full-time students/i.test(txt(section))?'Full-time students':type+' grant; check application requirements.',
      gaps:'Full trip coverage unconfirmed.',action:'Check this edition’s grant terms and application.'},job.url,opts));
  }
  requireLayout(records.length, 'USENIX grant programs missing.');
  return {records};
}
export function parseOrganizer(body, job, today) {
  const $=load(body);
  const {url,adapter}=job;
  switch(adapter){
    case 'hasgeek-index': return hasgeekIndex($,url,today);
    case 'hasgeek-event': return hasgeekEvent($,url,today);
    case 'hasgeek-series': return hasgeekSeries($,url,today);
    case 'hasgeek-form': return hasgeekForm($,job);
    case 'apidays-index': return apidaysIndex($,url);
    case 'apidays-city': return apidaysCity($,job,today);
    case 'cppnow-portal': return cppnowPortal($,url,today);
    case 'cppnow-call': return cppnowCall($,url,today);
    case 'srecon-index': return sreconIndex($,url,today);
    case 'srecon-home': return sreconHome($,job);
    case 'srecon-call': case 'srecon-lightning': return sreconCall($,job,today);
    case 'srecon-grants': return sreconGrants($,job,today);
    default: throw new Error('Unknown organizer adapter '+adapter);
  }
}

// Only follow links extracted by the allowlisted adapters. One failed city or grant page
// has its own status; successful siblings still publish. Reparse every day for time-based rules.
export async function collectOrganizers(roots,get,previous,config,now) {
  const snapshots={}, seen=new Set(), today=now.toISOString().slice(0,10);
  const reads=new Map();
  let jobs=roots;
  while(jobs.length){
    const batch=[];
    for(const job of jobs){
      const id='organizer-'+hash([job.adapter,job.url,job.context?.options?.callKey||''].join('|')).slice(0,18);
      if(!seen.has(id)){seen.add(id);batch.push({...job,id});}
    }
    jobs=[];
    const next=await parallelMap(batch,config.concurrency,async job=>{
      const base={id:job.id,url:job.url,label:job.context?.name || job.context?.fields?.event || new URL(job.url).pathname+' · '+new URL(job.url).hostname,adapter:job.adapter,kind:'organizer',lastAttempt:now.toISOString(),error:null};
      try {
        if(!reads.has(job.url)) reads.set(job.url,get(job.url,{},'text/html,application/xhtml+xml;q=0.9'));
        const {body}=await reads.get(job.url);
        const parsed=job.adapter==='apidays-call'?parseApidaysCall(body,job):parseOrganizer(body,job,today);
        snapshots[job.id]={...base,status:'ok',lastSuccess:base.lastAttempt,records:parsed.records||[],issues:[]};
        return parsed.children||[];
      } catch(error){
        const old=previous[job.id];
        snapshots[job.id]={...base,status:'error',lastSuccess:old?.lastSuccess||null,records:old?.records||[],error:String(error.message).slice(0,260),issues:[]};
        return [];
      }
    });
    jobs=next.flat();
  }
  return snapshots;
}


