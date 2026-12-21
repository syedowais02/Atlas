import {browse, families, familyOf, formatOf, topics, topicsOf, isUpcoming, eventDate, locationOf, callState, callLabels, fundingNeedsReview} from './directory.js';
import {displayDate, dueLabel, deadlineICS, fundingLabels, todayIST} from './model.js';
import {observeUpdates} from './sync-ui.js';
import {directorySnapshot} from './attendance.js';

const el = id => document.getElementById(id);
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
function safeURL(value) {
  try { const url = new URL(value); return url.protocol === 'https:' ? escape(url.href) : ''; }
  catch { return ''; }
}
const option = (value, label) => '<option value="'+escape(value)+'">'+escape(label)+'</option>';
const progressKey = 'speaker-atlas-progress-v1';
let saved = {};
try {
  const prior = JSON.parse(localStorage.getItem(progressKey) || '{}');
  if (prior && typeof prior === 'object' && !Array.isArray(prior)) saved = prior;
} catch {}
let data, detailId, noticeTimer, limit = 24;
const stateKeys = ['family','region','month','topic','funding','award','sort','q'];
const views = {
  events: ['Conference directory','Find your next','conference.'],
  calls: ['Calls for speakers','Open speaker','calls.'],
  saved: ['Your shortlist','Saved','events.'],
  funding: ['Travel support','Funding &','grants.']
};
function readRoute() {
  const [hash, query] = location.hash.slice(1).split('?');
  const view = Object.hasOwn(views,hash) ? hash : 'events';
  const params = new URLSearchParams(query);
  const route = Object.fromEntries(stateKeys.map(key => [key, params.get(key) || '']));
  if (/^goph?er[ -]*con$/i.test(route.family)) route.family = 'gophercon';
  if (!Object.hasOwn(families,route.family)) route.family = '';
  if (hash === 'india') route.region = 'india';
  if (route.region === 'online') route.region = '';
  return {...route,view};
}
let state = readRoute();
function updateFilters(values) {
  Object.assign(state,values);
  const params = new URLSearchParams(stateKeys.filter(key => state[key]).map(key => [key,state[key]]));
  history.replaceState(null,'','#'+state.view+(params.size ? '?'+params : ''));
  limit = 24;
  render();
}
function notify(message) {
  el('notice').textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { el('notice').textContent = ''; },2400);
}
function persist() {
  try { localStorage.setItem(progressKey,JSON.stringify(saved)); return true; }
  catch { notify('Browser storage is unavailable. Changes last for this visit.'); return false; }
}
function saveButton(row) {
  const marked = Object.hasOwn(saved,row.id);
  return '<button type="button" class="save" data-save="'+escape(row.id)+'" aria-pressed="'+marked+'" aria-label="'+(marked?'Remove from saved':'Save event')+' · '+escape(row.event)+'" title="'+(marked?'Remove from saved':'Save event')+'">'+(marked?'✓':'+')+'</button>';
}
function statusLabel(row) {
  const status = callState(row);
  if (row.category === 'funding') return ({open:'Applications open',verify:'Check application',watch:'Applications pending'})[status] || callLabels[status];
  return callLabels[status] || 'Check speaker call';
}
function fundingSourceNote(row) {
  if (fundingNeedsReview(row)) return 'Check current terms with the organizer.';
  const terms=row.sync?.fundingTermsCheckedAt, schedule=row.sync?.fundingScheduleCheckedAt;
  const checked=terms || schedule;
  if (checked) return (terms?'Terms checked automatically':'Application dates checked automatically')+' · '+displayDate(todayIST(new Date(checked)),true);
  return row.checked ? 'Researched · '+displayDate(row.checked,true) : '';
}
function fundingLabel(row) {
  if (row.fundingTier==='full' && fundingNeedsReview(row)) return 'Full coverage needs confirmation';
  return fundingLabels[row.fundingTier] || 'Funding unverified';
}
function renderEvent(row) {
  const family = familyOf(row);
  const tags = topicsOf(row);
  const format = formatOf(row);
  const status = callState(row);
  const showFunding = state.view === 'funding' || row.category === 'funding';
  const awards = showFunding ? [] : data.opportunities.filter(grant=>grant.parentEventId===row.id && isUpcoming(grant) && !['expired','closed','past'].includes(callState(grant)));
  const fundingInfo = showFunding ? '<div class="award-info"><b>'+escape(fundingLabel(row))+'</b><p>'+escape(row.coverage)+'</p>'+(row.payment?'<small>'+escape(row.payment)+'</small>':'')+'<small>'+escape(fundingSourceNote(row))+'</small></div>' : '';
  const awardLinks = awards.map(grant=>'<button class="award-link" data-detail="'+escape(grant.id)+'">'+escape(grant.event)+' ↗</button>').join('');
  const speakerDate = status === 'watch' && row.opens ? 'Opens '+displayDate(row.opens,true)
    : row.deadline && ['open','verify','watch'].includes(status) ? (status==='open'?'Deadline ':'Last listed deadline ')+displayDate(row.deadline,true) : '';
  const familyLabel = family === 'other' || family === state.family ? '' : families[family]+' · ';
  return `<article class="event" data-group="${escape(family)}">
    <div class="card-top"><span class="subject">${escape(tags.slice(0,2).join(' · ') || 'Topic unconfirmed')}</span>${saveButton(row)}</div>
    <button class="event-title" data-detail="${escape(row.id)}">${escape(row.event)}</button>
    <div class="card-format">${escape(showFunding ? (row.category==='funding'?format:'Speaker support') : familyLabel + format)}</div>
    <div class="card-place">${escape(locationOf(row))}</div><div class="card-date">${escape(eventDate(row))}</div>
    ${fundingInfo}${awardLinks}
    <div class="availability"><span class="chip ${escape(status)}">${escape(statusLabel(row))}</span><small>${escape(speakerDate)}</small></div>
  </article>`;
}
function monthName(value) {
  return new Intl.DateTimeFormat('en-GB',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(value+'-01T12:00:00Z'));
}
const communities = [
  ['gophercon','Go','Go programming'],['cncf','⎈','Cloud native & Kubernetes'],
  ['apidays','{ }','API design & integration'],['devopsdays','∞','DevOps & delivery']
];
const primaryFamilies = communities.map(([key])=>key);
el('family-buttons').innerHTML = communities.map(([key,symbol,subject]) =>
  `<button class="community" data-family="${key}" aria-label="${families[key]}">
    <span class="community-mark" aria-hidden="true">${symbol}</span>
    <span><b>${families[key]}</b><small>${subject}</small></span><span class="amount" aria-hidden="true"></span></button>`).join('');
el('topic').insertAdjacentHTML('beforeend',topics.map(label=>option(label,label)).join(''));
el('funding').insertAdjacentHTML('beforeend',Object.entries(fundingLabels).map(([key,label])=>option(key,label)).join(''));
let lastAvailability='';
const availabilityKey=()=>todayIST()+'|'+data.opportunities.map(row=>callState(row)+'/'+fundingNeedsReview(row)).join('|');
function updateOpenDetail(){
  const selected=detailId && data.opportunities.find(row=>row.id===detailId);
  if(selected)detail(selected);
}
function updateClock(){
  if(!data)return;
  const next=availabilityKey();
  if(next===lastAvailability)return;
  lastAvailability=next;
  render();
  updateOpenDetail();
}
function acceptData(next) {
  data = directorySnapshot(next);
  lastAvailability=availabilityKey();
  const upcoming = browse(data.opportunities,{view:'events'});
  document.querySelectorAll('.community').forEach(button=>{
    button.querySelector('.amount').textContent = upcoming.filter(row=>familyOf(row)===button.dataset.family).length;
  });
  const listedFamilies = new Set(data.opportunities.map(familyOf));
  el('extra-families').innerHTML = option('','More communities') + Object.entries(families)
    .filter(([key]) => !primaryFamilies.includes(key) && listedFamilies.has(key))
    .map(([key,label]) => option(key,label)).join('');
  const months = [...new Set(data.opportunities.map(row => row.start?.slice(0,7) || row.eventMonth).filter(Boolean))].sort();
  el('month').innerHTML = option('','Any month')+months.map(month=>option(month,monthName(month))).join('');
  const updated = data.sync?.lastRun?.finishedAt || data.generatedAt || data.updated;
  el('freshness').textContent = updated ? 'Updated '+displayDate(new Date(Date.parse(updated)+19800000).toISOString().slice(0,10),true) : '';
  render();
  updateOpenDetail();
}
function familyContext() {
  const family = state.family;
  el('family-context').replaceChildren();
  if (!family || state.view==='funding') return;
  const all = data.opportunities.filter(row=>row.category==='talk' && familyOf(row)===family);
  const past = all.filter(row=>!isUpcoming(row) && (!state.region || row.region===state.region));
  if (!past.length) return;
  el('family-context').innerHTML = '<details><summary>Previous editions'+(state.region==='india'?' in India':'')+' ('+past.length+')</summary>'+
    past.map(row=>'<p><button class="link" data-detail="'+escape(row.id)+'">'+escape(row.event)+'</button> · '+escape(eventDate(row))+' · '+escape(locationOf(row))+'</p>').join('')+'</details>';
}
function render() {
  if (!data) return;
  const [subtitle, title, italic] = views[state.view];
  document.title = 'Speaker Atlas — '+subtitle;
  el('subtitle').textContent = subtitle;
  const family = families[state.family];
  document.body.dataset.family = state.family;
  document.body.dataset.view = state.view;
  el('title').textContent = family || ({events:'Conference atlas', calls:'Open speaker calls', saved:'Saved events', funding:'Scholarships & travel grants'})[state.view];
  el('subtitle').textContent = family ? ({events:'Conference community', calls:'Calls for speakers',saved:'Saved community',funding:'Travel support'})[state.view] : subtitle;
  const featuredCommunity = communities.find(([key])=>key===state.family);
  el('hero-caption').textContent = family ? (featuredCommunity?.[2] || family)+' · '+browse(data.opportunities,{view:'events',family:state.family}).length+' upcoming listings worldwide' :
    ({events:'Explore in-person conferences by subject and community.',calls:'Speaker calls recently confirmed on organizer pages.',saved:'Your shortlist of events and speaker calls.',funding:'Compare what each award covers, who can apply, and when it pays.'})[state.view];
  const fundingView = state.view === 'funding';
  el('communities').hidden = fundingView;
  el('award-types').hidden = !fundingView;
  document.querySelectorAll('[data-award]').forEach(button=>button.setAttribute('aria-pressed',button.dataset.award===state.award));
  el('search').placeholder = fundingView ? 'Search grants or conferences' : 'Search conferences or cities';
  el('search').setAttribute('aria-label',el('search').placeholder);
  el('sort').querySelector('[value="deadline"]').textContent = fundingView ? 'Application deadline' : 'Call deadline';
  el('all-communities').hidden = !family;
  document.querySelectorAll('[data-nav]').forEach(link => {
    if (link.dataset.nav === state.view) link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  });
  document.querySelectorAll('[data-family]').forEach(button => button.setAttribute('aria-pressed',button.dataset.family === state.family));
  const extra = state.family && !primaryFamilies.includes(state.family) ? state.family : '';
  el('extra-families').value = extra;
  el('extra-families').classList.toggle('active',Boolean(extra));
  el('backup').hidden = state.view !== 'saved';
  el('saved-count').textContent = data.opportunities.filter(row => Object.hasOwn(saved,row.id)).length;
  el('funding-field').hidden = state.view !== 'funding';
  for (const key of ['region','topic','month','funding']) el(key).value = state[key];
  el('search').value = state.q;
  const sort = state.sort || (fundingView || state.view === 'calls' ? 'deadline' : 'start');
  el('sort').value = sort;
  el('clear').hidden = !stateKeys.some(key => state[key]);
  familyContext();
  const matches = browse(data.opportunities,state,saved);
  const noun = state.view === 'calls' ? 'open call' : state.view === 'funding' ? 'funding opportunity' : 'event';
  const plural = noun.endsWith('opportunity') ? 'funding opportunities' : noun+'s';
  el('count').textContent = matches.length+' '+(matches.length===1?noun:plural);
  let group = '', markup = '';
  for (const row of matches.slice(0,limit)) {
    const month = (!row.recurring || row.start >= todayIST()) && row.start ? row.start.slice(0,7) : row.eventMonth || 'unknown';
    if (sort === 'start' && month !== group) {
      group = month;
      markup += '<h3 class="month-head">'+(month==='unknown'?'Dates to be announced':monthName(month))+'</h3>';
    }
    markup += renderEvent(row);
  }
  const hasFilters = !el('clear').hidden;
  const familyMatches = state.family ? browse(data.opportunities,{view:'events',family:state.family}) : [];
  if (!markup && fundingView && state.funding==='full') {
    markup = '<div class="empty"><h3>No all-cost awards confirmed</h3><p>None of the matching organizers has confirmed every expense for a trip from India.</p><button class="secondary" data-any-support>See other coverage levels</button></div>';
  } else if (!markup && familyMatches.length) {
    const label = state.view==='calls' ? 'No matching open speaker calls' : 'No matching upcoming editions';
    markup = '<div class="empty"><h3>'+label+'</h3><a class="secondary" href="#events?family='+encodeURIComponent(state.family)+'">See all '+escape(families[state.family])+' editions ('+familyMatches.length+')</a></div>';
  } else if (!markup && state.view==='calls') {
    markup='<div class="empty"><h3>No recently verified calls match</h3><p>Browse upcoming events to check a pending call with its organizer.</p><a class="secondary" href="#events">Browse events</a></div>';
  }
  el('results').innerHTML = markup || '<div class="empty"><h3>'+(!hasFilters && state.view==='saved'?'Your saved events will appear here':'No matches')+'</h3><p>'+(!hasFilters && state.view==='saved'?'Select + beside an event to save it.':'Try another community, location or topic.')+'</p>'+(hasFilters?'<button class="secondary" data-reset>Clear filters</button>':'<a class="secondary" href="#events">Browse events</a>')+'</div>';
  el('more').hidden = matches.length <= limit;
  el('more').textContent = 'Show '+Math.min(24,matches.length-limit)+' more';
}
function detail(row) {
  detailId = row.id;
  const status = callState(row);
  const grant = row.category === 'funding';
  const fact = (key,value) => '<div><dt>'+escape(key)+'</dt><dd>'+escape(value)+'</dd></div>';
  const tags = topicsOf(row);
  const family = familyOf(row);
  const deadline = row.deadline ? dueLabel(row) : '';
  const funding = fundingLabel(row);
  const verifiedAt=row.sync?.openCheckedAt;
  const checked=verifiedAt?new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'}).format(new Date(verifiedAt))+' IST':'';
  const related = [...new Set([row.url,row.eventURL,row.extra,...(row.sources || [])])].filter(link=>safeURL(link) && !/raw\.githubusercontent\.com/.test(link));
  const programs = {
    'apidays-paris-2026-talk': ['Conference program','https://portal.joinfost.io/embed/5e27c773-7fa8-4169-b6a7-93494701212a/program/5e27c773-7fa8-4169-b6a7-93494701212a']
  };
  const fosdem2027 = family === 'fosdem' && (row.start?.startsWith('2027') || row.event.includes('2027'));
  const program = programs[row.id] || (fosdem2027 ? ['Conference tracks','https://fosdem.org/2027/news/accepted-developer-rooms/'] : null);
  const programLink = program ? '<a class="secondary" rel="noopener noreferrer" target="_blank" href="'+safeURL(program[1])+'">'+escape(program[0])+' ↗</a>' : '';
  const sourceLinks = related.map(link=>'<li><a class="detail-link" href="'+safeURL(link)+'" rel="noopener noreferrer" target="_blank">'+escape(new URL(link).hostname+new URL(link).pathname.replace(/\/$/,''))+'</a></li>').join('');
  el('detail-body').innerHTML = '<p class="overline">'+escape(family==='other'?(grant?'Travel grant':row.format || 'Conference'):families[family])+'</p><h2 id="detail-title" class="detail-title">'+escape(row.event)+'</h2>'+
    (row.description?'<p class="details-note">'+escape(row.description)+'</p>':'')+
    (checked?'<p class="details-note">Organizer last confirmed open · '+escape(checked)+' · <a href="'+safeURL(row.sync.openSource)+'" rel="noopener noreferrer" target="_blank">Source</a></p>':
      !grant && row.checked?'<p class="details-note">Listing '+(row.origin==='automatic'?'discovered':'researched')+' · '+escape(displayDate(row.checked,true))+'</p>':'')+
    (!grant && ['error','stale','review'].includes(row.sync?.status)?'<p class="details-note">These details need a fresh organizer check.</p>':'')+
    '<dl class="facts">'+fact('Event date',eventDate(row))+fact('Location',locationOf(row))+fact(grant?'Applications':'Speaker call',statusLabel(row))+fact('Format',formatOf(row))+(row.opens && status==='watch'?fact('Call opens',displayDate(row.opens,true)):'')+(deadline?fact('Deadline',deadline):'')+(tags.length?fact('Topics',tags.join(', ')):'')+fact('Travel support',funding)+'</dl>'+
    '<div class="actions"><a class="primary" href="'+safeURL(row.url)+'" target="_blank" rel="noopener noreferrer">'+(status==='open'?(grant?'Application details':'Speaker call'):'Organizer page')+' ↗</a>'+programLink+saveButton(row)+(row.deadline && status==='open'?'<button class="secondary" id="calendar">Save deadline</button>':'')+'</div>'+
    data.opportunities.filter(award=>award.parentEventId===row.id && isUpcoming(award) && !['expired','closed','past'].includes(callState(award))).map(award=>'<button class="award-link" data-detail="'+escape(award.id)+'">'+escape(award.event)+' ↗</button>').join('')+
    (grant ? '<p class="details-note">'+escape(fundingSourceNote(row))+'</p>' : row.sync?.availabilityNeedsReview || (row.baseStatus==='open' && status==='verify') ? '<p class="details-note">Confirm the speaker call on the organizer’s page before applying.</p>':'')+
    (grant || row.eligibility || row.fundingTier!=='unknown'?'<details'+(grant || state.view==='funding'?' open':'')+'><summary>Funding & eligibility</summary><dl class="facts">'+fact('Covered',row.coverage)+fact('Who can apply',row.eligibility || (grant?'Check the organizer’s eligibility rules.':'Check the organizer’s speaker terms.'))+fact('Payment',row.payment || 'Payment timing unverified')+(row.gaps?fact('Limits',row.gaps):'')+'</dl></details>':'')+
    '<details><summary>Organizer links</summary><ul class="links">'+sourceLinks+'</ul></details>'+
    (saved[row.id]?'<details><summary>My notes</summary><label>Stage <select id="stage">'+['Saved','Drafting','Submitted','Accepted','Declined'].map(s=>option(s,s)).join('')+'</select></label><label>Notes<textarea id="note"></textarea></label></details>':'');
  if (saved[row.id]) {
    el('stage').value = saved[row.id].stage || 'Saved';
    el('note').value = saved[row.id].note || '';
    for (const [id,key] of [['stage','stage'],['note','note']]) el(id).addEventListener('input',()=>{
      saved[row.id][key]=el(id).value;persist();
    });
  }
  if (el('calendar')) el('calendar').onclick = () => download(row.id+'.ics',deadlineICS(row),'text/calendar');
  if (!el('detail').open) el('detail').showModal();
}
function download(name,content,type) {
  const link=document.createElement('a');
  const url=URL.createObjectURL(new Blob([content],{type}));
  link.href=url;link.download=name;link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function reset() { updateFilters(Object.fromEntries(stateKeys.map(key=>[key,'']))); }
el('backup').onclick = () => download('speaker-atlas-progress-'+todayIST()+'.json',
  JSON.stringify({schemaVersion:1,exported:new Date().toISOString(),progress:saved},null,2),'application/json');
el('export').onclick = () => {
  if (!data) return;
  const csvCell = value => {
    const raw = String(value ?? '');
    return '"'+(/^[=+@-]/.test(raw) ? "'" : '')+raw.replaceAll('"','""')+'"';
  };
  const columns = ['Event','Location','Start','End','Community','Speaking status','Deadline','Exact deadline UTC','Travel support','Organizer','Stage','Notes'];
  const items = browse(data.opportunities,state,saved).map(row=>[row.event,locationOf(row),row.start,row.end,families[familyOf(row)],statusLabel(row),row.deadline,row.deadlineAt,fundingLabel(row),row.url,saved[row.id]?.stage,saved[row.id]?.note]);
  download('speaker-atlas-'+state.view+'.csv',[columns,...items].map(line=>line.map(csvCell).join(',')).join('\r\n'),'text/csv;charset=utf-8');
};
el('clear').onclick = reset;
el('more').onclick = () => { limit += 24; render(); };
el('search').oninput = event => updateFilters({q:event.target.value});
for (const key of ['region','topic','month','funding','sort']) el(key).onchange = event => updateFilters({[key]:event.target.value});
function selectFamily(family) {
  const params = new URLSearchParams(stateKeys.filter(key=>key!=='family' && state[key]).map(key=>[key,state[key]]));
  if (family) params.set('family',family);
  location.hash = state.view+(params.size?'?'+params:'');
}
el('all-communities').onclick = () => selectFamily('');
el('extra-families').onchange = event => selectFamily(event.target.value);
el('close').onclick = () => el('detail').close();
el('detail').addEventListener('close',()=>{detailId=null;});
el('detail').addEventListener('click',event=>{
  if(event.target!==el('detail')) return;
  const box=el('detail').getBoundingClientRect();
  if(event.clientX<box.left || event.clientX>box.right || event.clientY<box.top || event.clientY>box.bottom) el('detail').close();
});
document.addEventListener('click',event => {
  const button = event.target.closest('button');
  if (!button || !data) return;
  if (button.hasAttribute('data-reset')) return reset();
  if (button.hasAttribute('data-any-support')) return updateFilters({funding:''});
  if (button.hasAttribute('data-award')) return updateFilters({award:button.dataset.award});
  if (button.hasAttribute('data-family')) return selectFamily(button.dataset.family);
  const row = data.opportunities.find(item => item.id === (button.dataset.detail || button.dataset.save));
  if (!row) return;
  if (button.dataset.detail) return detail(row);
  if (saved[row.id]) delete saved[row.id];
  else saved[row.id] = {stage:'Saved',note:'',updated:new Date().toISOString()};
  if (persist()) notify(saved[row.id]?'Event saved':'Removed from saved events');
  render();
  if (detailId===row.id) detail(row);
  const scope=detailId ? el('detail') : el('results');
  scope.querySelector('[data-save="'+CSS.escape(row.id)+'"]')?.focus({preventScroll:true});
});
window.addEventListener('hashchange',()=>{if(location.hash==='#directory')return;state=readRoute();limit=24;if(el('detail').open)el('detail').close();render();});
try {
  const response = await fetch('./data.json',{cache:'no-store'});
  if (!response.ok) throw Error('Unavailable');
  acceptData(await response.json());
} catch { el('count').textContent='Event data is unavailable';el('results').innerHTML='<p>Waiting for the collector. This page retries automatically.</p>'; }
observeUpdates(acceptData,()=>data,el('refresh'),updateClock);
