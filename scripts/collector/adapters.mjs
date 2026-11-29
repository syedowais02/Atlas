import {load} from 'cheerio';
import {createHash} from 'node:crypto';
import {isRemoteLabel} from '../../dist/attendance.js';

export const ADAPTER_VERSION = 2;
export const compact = value => String(value ?? '').replace(/\s+/g, ' ').trim();
export const hash = value => createHash('sha256').update(value).digest('hex');
export function httpsURL(value, base) {
  try {const u = new URL(value, base); if(u.protocol !== 'https:' || u.username || u.password) return null; u.hash=''; return u.href;} catch {return null;}
}
export function validDate(value) {
  if(typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const n=Date.parse(value+'T00:00:00Z');
  return Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===value ? value : null;
}
const months = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
export function englishDate(value) {
  const text=compact(value).replace(/(\d)(st|nd|rd|th)\b/gi,'$1').replace(/\bof\b/gi,'').replace(/,/g,' ');
  const direct=text.match(/\b(\d{4}-\d{2}-\d{2})\b/); if(direct) return validDate(direct[1]);
  const m=text.match(/\b(\d{1,2})\s+([A-Za-z]+)\s+(20\d{2})\b/) || text.match(/\b([A-Za-z]+)\s+(\d{1,2})\s+(20\d{2})\b/)?.map((x,i,a)=>i===1?a[2]:i===2?a[1]:x);
  if(!m) return null; const month=months.indexOf(m[2].slice(0,3).toLowerCase())+1;
  return month ? validDate(`${m[3]}-${String(month).padStart(2,'0')}-${m[1].padStart(2,'0')}`) : null;
}
export function zonedTimestamp(date, time, zone) {
  if(!validDate(date)||!/^\d{2}:\d{2}$/.test(time))return null;
  try {
    const format=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
    const parts=value=>Object.fromEntries(format.formatToParts(new Date(value)).map(p=>[p.type,p.value]));
    const target=Date.parse(date+'T'+time+':00Z');let candidate=target;
    for(let i=0;i<4;i++){const p=parts(candidate);candidate=target-(Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`)-candidate);}
    const matches=value=>{const p=parts(value);return `${p.year}-${p.month}-${p.day}`===date&&`${p.hour}:${p.minute}`===time;};
    // Reject nonexistent and ambiguous local times instead of guessing across DST changes.
    if(!matches(candidate)||matches(candidate-3600000)||matches(candidate+3600000))return null;
    return new Date(candidate).toISOString();
  } catch {return null;}
}
function textOf($,selector='main') {
  let node=$(selector).first();if(!node.length)node=$('body');if(!node.length)node=$.root();
  node=node.clone();node.find('script,style,nav,footer,svg,noscript').remove();return compact(node.text());
}
function requirePage($,url) {
  const title=compact($('title').text());
  if(/just a moment|access denied|attention required|captcha|verify you are human/i.test(title))throw new Error('Source returned an access challenge; no extraction attempted.');
  if(!textOf($).length)throw new Error('Source has no readable page content.');
  if(!httpsURL(url))throw new Error('Expected an HTTPS source URL.');
}
function result($,records,issues=[]) {
  const policy=$('p,li').map((i,e)=>compact($(e).text())).get().filter(t=>/travel|accommodation|reimburse|scholarship|financial aid|visa|hotel|expenses/i.test(t)).join('\n');
  return {records,issues,digest:hash(textOf($)),policyDigest:hash(policy)};
}
function dateFieldsFromLabels($,root,label) {
  const el=$(root).find('.text-navy').filter((i,e)=>compact($(e).text()).toLowerCase().startsWith(label)).first();
  if(!el.length)return null;let node=el.parent();for(let n=0;n<3;n++,node=node.parent()){const h=node.children('h2').first();if(h.length)return {value:compact(h.text()),label:compact(el.text())};}return null;
}
export function parseSessionize(body,url) {
  const $=load(body);requirePage($,url);
  const event=compact($('#left-column .ibox-title h4').first().text());
  if(!event||!$('#right-column').length)throw new Error('Sessionize layout not recognized; previous values retained.');
  const start=englishDate(dateFieldsFromLabels($,'#left-column','event starts')?.value||'');
  const end=englishDate(dateFieldsFromLabels($,'#left-column','event ends')?.value||'');
  const place=dateFieldsFromLabels($,'#left-column','location')?.value;
  const closing=dateFieldsFromLabels($,'#right-column','call closes');
  const deadline=englishDate(closing?.value||'');
  const opens=englishDate(dateFieldsFromLabels($,'#right-column','call opens')?.value||'');
  const raw=$('#right-column [data-date]').first().attr('data-date')?.split('|');
  let deadlineAt=raw&&Number.isFinite(Date.parse(raw[0]))?new Date(raw[0]).toISOString():null;
  const issues=[];
  const right=textOf($,'#right-column');
  const bodyDeadlineMatches=[...right.matchAll(/(?:call for (?:speakers|papers)|cfp|submissions?)\s+(?:ends?|closes?)\s+(?:on\s+)?([^.!?]{1,95})/gi)];
  for(const m of bodyDeadlineMatches){const d=englishDate(m[1]);if(d&&deadline&&d!==deadline)issues.push(`Conflicting CFP dates: portal ${deadline}, description ${d}.`);}
  if(deadline&&start&&deadline>start)issues.push('The published CFP deadline is after the event starts.');
  if(deadlineAt&&raw?.[1]&&deadline){const offset=Number(raw[1]);if(!Number.isFinite(offset)||new Date(Date.parse(deadlineAt)+offset*60000).toISOString().slice(0,10)!==deadline){issues.push('The exact cutoff disagrees with the displayed deadline date.');deadlineAt=null;}}
  const closed=/Call for Speakers is closed|Submissions are no longer possible/i.test(textOf($))||/finished/i.test($('#right-column .ibox-title .badge').text());
  const open=/\bopen\b/i.test($('#right-column .ibox-title .badge').text());
  const fields={event,...(start?{start}:{}),...(end?{end}:{}),...(place?{place}:{}),...(opens?{opens}:{})};
  if(deadline&&!issues.length){fields.deadline=deadline;fields.deadlineAt=deadlineAt;const timezone=compact($('#right-column strong').filter((i,e)=>/UTC[+−-]/.test($(e).text())).first().text());fields.cutoff=`${closing?.label||'Published closing date'}${timezone?' · '+timezone:''}${deadlineAt?'':' · exact timestamp not verified'}`;}
  if(closed)Object.assign(fields,{baseStatus:'closed',status:'Closed on the organizer submission page'});
  else if(issues.length)Object.assign(fields,{baseStatus:'verify',status:'Verify — organizer deadline conflict'});
  else if(open)Object.assign(fields,{baseStatus:'open',status:'Open on the organizer submission page'});
  else issues.push('Current submission availability could not be extracted.');
  if(!closed&&!deadline)issues.push('No CFP closing date was found.');
  return result($,[{url,fields,authority:'organizer',issues}]);
}
export function parsePretalx(body,url,eventMetadata) {
  const $=load(body);requirePage($,url);const main=$('main').first();
  const event=compact($('h1').first().text());if(!main.length||!event)throw new Error('pretalx CFP layout not recognized.');
  const text=textOf($);const fields={event};const issues=[];
  const m=text.match(/Submissions close on\s+(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})\s*\(([^)]+)\)/i);
  if(m&&validDate(m[1])){const at=zonedTimestamp(m[1],m[2],m[3]);Object.assign(fields,{deadline:m[1],deadlineAt:at,cutoff:`${m[2]} ${m[3]} (organizer timezone)`});if(!at)issues.push('The organizer timezone or local cutoff is ambiguous.');}
  if(/(?:cfp|call for (?:papers|proposals|participation)|submissions?).{0,60}(?:is now closed|is closed|are closed|no longer possible)/i.test(text))Object.assign(fields,{baseStatus:'closed',status:'Closed on the organizer submission page'});
  else if(main.find('a[href$="/submit/"]').length)Object.assign(fields,{baseStatus:'open',status:'Submission form linked by the organizer'});
  else issues.push('Current submission availability could not be extracted.');
  if(!m&&fields.baseStatus!=='closed')issues.push('Exact CFP cutoff was not recognized.');
  if(eventMetadata){if(validDate(eventMetadata.date_from))fields.start=eventMetadata.date_from;if(validDate(eventMetadata.date_to))fields.end=eventMetadata.date_to;}
  return result($,[{url,fields,authority:'organizer',issues}]);
}
export function parseFossEvent(body,url) {
  const $=load(body);requirePage($,url);const title=compact($('h1').first().text());if(!title||!$('time[datetime]').length)throw new Error('FOSS United event layout not recognized.');
  const fields={event:title};const start=validDate($('time[datetime]').first().attr('datetime')?.slice(0,10));if(start)Object.assign(fields,{start,end:start});
  const deadline=englishDate($('.ev-cfp-deadline').first().text());
  if(deadline)Object.assign(fields,{deadline,deadlineAt:null,cutoff:'Organizer deadline date; exact time not published. India local date.'});
  const cfp=compact($('.ev-cfp-card').text()||$('.ev-cfp-deadline').parent().text());
  if(/closed/i.test(cfp))Object.assign(fields,{baseStatus:'closed',status:'CFP closed on organizer page'});
  else if(deadline)Object.assign(fields,{baseStatus:'verify',status:'Published CFP date — confirm submission availability'});
  return result($,[{url,fields,authority:'organizer',issues:deadline?[]:['CFP deadline or submission availability not found.']}]);
}
export function parseConfsTech(body,url,topic,now=new Date()) {
  const data=JSON.parse(body);if(!Array.isArray(data))throw new Error('Conference directory did not return an array.');
  const records=[];let invalid=0;const today=now.toISOString().slice(0,10);
  for(const item of data){const start=validDate(item.startDate),end=validDate(item.endDate),eventURL=httpsURL(item.url);if(!compact(item.name)||!start||!end||end<start||!eventURL){invalid++;continue;}if(end<today)continue;
    const cfpURL=httpsURL(item.cfpUrl),deadline=validDate(item.cfpEndDate);
    const city = compact(item.city);
    const remote = isRemoteLabel(city) || (item.online && (!city || /^(?:n\/a|tba|tbd|worldwide|-)$/i.test(city)));
    const place = remote ? 'Online' : [city,item.country].filter(Boolean).join(', ');
    const region = remote ? 'online' : item.country === 'India' ? 'india' : 'international';
    records.push({url:cfpURL||eventURL,eventURL,authority:'directory',topics:[topic],fields:{event:compact(item.name),start,end,place,region,...(deadline?{deadline,deadlineAt:null,cutoff:'Date from confs.tech; exact cutoff and organizer confirmation needed.'}:{}),baseStatus:'verify',status:'Discovered in a community directory — verify with organizer'},issues:[]});
  }
  if(data.length&&invalid===data.length)throw new Error('All directory entries failed schema validation; previous records retained.');
  return {records,issues:invalid?[`${invalid} invalid directory entries skipped.`]:[],digest:hash(body)};
}
export function parseDevopsdays(body,url) {
  const $=load(body);requirePage($,url);const records=[];let upcoming=false;
  $('h2,a.events-page-event').each((i,e)=>{const el=$(e);if(e.tagName==='h2'){upcoming=compact(el.text())==='Upcoming';return;}if(!upcoming)return;
    const eventURL=httpsURL(el.attr('href'),url);if(!eventURL)return;const text=compact(el.text());const city=text.includes(':')?text.split(':').slice(1).join(':').trim():text;
    const monthText=compact(el.closest('.events-page-col').find('h4').first().text());const year=monthText.match(/20\d{2}/)?.[0];const range=text.match(/^[A-Za-z]+\s+(\d{1,2})(?:\s*-\s*(\d{1,2}))?:/);const month=monthText.split(' ')[0];
    const start=year&&range?englishDate(`${range[1]} ${month} ${year}`):null;const end=year&&range?englishDate(`${range[2]||range[1]} ${month} ${year}`):null;
    records.push({url:eventURL,eventURL,authority:'directory',topics:['devops','sre'],fields:{event:'DevOpsDays '+city,place:city,...(start?{start,end}:{}),baseStatus:'watch',status:'Event listed by DevOpsDays — CFP not yet verified'},issues:[]});
  });
  if(!records.length&&!/Upcoming/.test(textOf($)))throw new Error('DevOpsDays upcoming-event layout not recognized.');
  return result($,records);
}
export function parseFossDirectory(body,url) {
  const $=load(body);requirePage($,url);const records=[];
  $('a.v3-event-card').each((i,e)=>{const el=$(e);const event=compact(el.find('.v3-event-card__title').text());const eventURL=httpsURL(el.attr('href'),url);if(!event||!eventURL)return;
    const start=englishDate(el.find('.v3-event-card__meta-date').text());const city=compact(el.find('.chapter-brand-block').text());
    records.push({url:eventURL,eventURL,authority:'directory',topics:['opensource'],fields:{event:'FOSS United · '+event,place:compact([city,'India'].join(', ')),region:'india',...(start?{start,end:start}:{}),format:'Meetup',baseStatus:'watch',status:'Event listed by FOSS United — check its CFP'},issues:[]});
  });
  if(!records.length)throw new Error('FOSS United upcoming-event cards not found; previous records retained.');
  return result($,records);
}
export function parseMonitor(body,url) {
  const $=load(body);requirePage($,url);return result($,[]);
}
export function parseBangaloreNomination(body,url) {
  const $=load(body);
  const title=compact($('title').text());
  if(!/software architects bangalore meetup.*19th december 2026/i.test(title))throw new Error('Speaker nomination edition could not be verified.');
  const closed=/no longer accepting responses/i.test(textOf($));
  const form=$('form[action*="/formResponse"]');
  if(!closed && (!form.length || !/title of your talk/i.test(form.text())))throw new Error('Speaker nomination form unavailable.');
  return result($,[{url,authority:'organizer',fields:{start:'2026-12-19',baseStatus:closed?'closed':'open',status:closed?'Organizer closed nominations':'Organizer nomination form is open'},issues:[]}]);
}
export function parseMadridCpp(body,url) {
  const page=load(body);
  const sectionId=new URL(url).pathname.split('/')[3];
  const scripts=page('script').map((_,el)=>page(el).text()).get();
  // The university embeds JSON in a JavaScript assignment, including the CFP's HTML.
  const assignment=scripts.map(script=>script.match(/^\s*var SYM\s*=\s*\$\.extend\(SYM\s*\|\|\s*\{\},\s*\{data:(\{[^\r\n]+\})\}\);/m)).find(Boolean);
  if(!assignment)throw new Error('University event metadata unavailable.');
  const event=JSON.parse(assignment[1]);
  const section=event.sections?.find(item=>item.id===sectionId && item.title==='Call for Talks');
  if(!section || !/^using std::cpp 20\d{2}$/.test(event.title))throw new Error('C++ call section unavailable.');
  const $=load(section.contents);
  $('s,del').remove();
  const label=$('.cft-stat-label').filter((_,el)=>compact($(el).text())==='Deadline');
  const deadline=englishDate(label.next('.cft-stat-val').text());
  const start=validDate(event.date_ini?.slice(0,10));
  const end=validDate(event.date_end?.slice(0,10));
  const call=textOf($);
  const closed=/submissions (?:are |have )?(?:now |been )?closed|call for talks is (?:now )?closed/i.test(call);
  const submit=$('a[href]').toArray().some(el=>compact($(el).text()).toLowerCase().includes('submit') && httpsURL($(el).attr('href'))?.startsWith('https://easychair.org/'));
  if(!deadline||!start||!end||deadline>start||(!submit&&!closed))throw new Error('Could not verify the university CFP dates and application details.');
  return result($,[{url,authority:'organizer',fields:{event:event.title,start,end,deadline,deadlineAt:null,
    cutoff:'Published deadline date. Exact cutoff unverified.',baseStatus:closed?'closed':'open',
    status:closed?'Closed on the university CFP page':'Open on the university CFP page'},issues:[]}]);
}
export function adapterFor(url) {
  const u=new URL(url);
  const path=u.pathname.replace(/\/$/,'');
  if(u.hostname==='docs.google.com' && path==='/forms/d/e/1FAIpQLSdeCD4ePJvBuWEg2HOAh9XhhgKQ9HJBXHw9Ns8avhpAXB4QKQ/viewform')return 'bangalore-nomination';
  if(u.hostname==='eventos.uc3m.es' && /^\/\d+\/section\/\d+\/using-std-cpp-20\d{2}\.html$/.test(path))return 'madrid-cpp';
  if(u.hostname==='pycon.de' && path==='/financial-aid')return 'grant-terms';
  if(u.hostname==='2027.pycascades.com' && path==='/about/grants')return 'grant-terms';
  if(['www.gophercon.eu','gophercon.eu'].includes(u.hostname) && !path)return 'grant-terms';
  if(u.hostname==='events.linuxfoundation.org' && path==='/kubecon-cloudnativecon-europe/attend/scholarships-travel-funding')return 'cncf-grants';
  if(u.hostname==='sessionize.com'&&/^\/[\w-]+\/?$/.test(u.pathname))return 'sessionize';
  if(/pretalx/.test(u.hostname)&&/\/cfp\/?$/.test(u.pathname))return 'pretalx';
  if(/(^|\.)fossunited\.org$/.test(u.hostname)&&/^\/c\//.test(u.pathname))return 'foss-event';
  return 'monitor';
}
