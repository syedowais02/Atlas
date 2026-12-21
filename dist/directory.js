import {statusOf, todayIST, displayDate, archived} from './model.js';

export const families = {
  cncf: 'CNCF', apidays: 'apidays', devopsdays: 'DevOpsDays', gophercon: 'GopherCon',
  foss: 'FOSS United', fosdem: 'FOSDEM', cppcon: 'CppCon', conf42: 'Conf42', sre: 'SREday',
  lf: 'Linux Foundation', other: 'Other communities'
};

export function familyOf(row) {
  const name = row.event;
  const links = [row.url, row.eventURL, row.extra].filter(Boolean).map(value => {
    try { return new URL(value); } catch { return null; }
  }).filter(Boolean);
  const cncfChapter = links.some(u => u.hostname === 'community.cncf.io' ||
    (u.hostname === 'ocgroups.dev' && u.pathname.startsWith('/cncf/')));
  const kubeconProgram = links.some(u => u.hostname === 'events.linuxfoundation.org' &&
    /^\/kubecon-cloudnativecon-[^/]+\/co-located-events\//.test(u.pathname));
  if (/^KCD\b|Kubernetes Community Days|\bKubeCon\b|\bCloudNativeCon\b/i.test(name) || cncfChapter || kubeconProgram) return 'cncf';
  if (/\bapidays\b|\bFOST India\b/i.test(name)) return 'apidays';
  if (/^devopsdays?\b/i.test(name) || links.some(u => u.hostname === 'devopsdays.org')) return 'devopsdays';
  if (/\bgopher\s*con(?:\b|au\b|uk\b|eu\b|india\b|sg\b)/i.test(name)) return 'gophercon';
  if (/^FOSS United|^IndiaFOSS\b/.test(name)) return 'foss';
  if (/^FOSDEM\b/.test(name)) return 'fosdem';
  if (/^CppCon\b/i.test(name)) return 'cppcon';
  if (/^Conf42\b/.test(name)) return 'conf42';
  if (/^SREday\b/i.test(name)) return 'sre';
  if (links.some(u => u.hostname === 'events.linuxfoundation.org')) return 'lf';
  return 'other';
}

const topicRules = [
  ['Security', /\bsecurity\b|^Nullcon/i],
  ['Backend & distributed systems', /^GopherCon Europe\b/i],
  ['Digital repositories', /^Open Repositories/i],
  ['Java & JVM', /\bjava\b|^devoxx|^jprime/i],
  ['.NET', /\.net\b|^basta!/i],
  ['Databases', /pgconf|postgres|opensearch|open search/i],
  ['Mobile development', /droidcon|android|\bios\b/i],
  ['Cloud infrastructure', /\baws\b|azure|cloud community|datacentre|data centre/i],
  ['Software development', /programmable|wearedevelopers|^NDC\b|devfest|^devsum|^GIDS\b/i],
  ['Cloud native', /cloud native|cloudnative|kube|^kcd\b|container|platform engineering/i],
  ['Go', /\bgo\b|golang|gopher/i],
  ['C++', /\bc\+\+|\b(?:cpp|cplusplus|cppcon|cppnow|cppnorth|cppindia(?:con)?)\b|\bACCU on Sea\b/i],
  ['Software architecture', /software architect(?:s|ure)\b/i],
  ['APIs', /\bapi|apidays|grpc/i],
  ['DevOps & SRE', /devops|sre|reliability|chaos engineering|continuous delivery/i],
  ['Observability', /observability|opentelemetry|grafana|monitoring/i],
  ['Open source', /open.?source|foss|fosdem|linux|open\s?nexus/i],
  ['Data & AI', /\bdata\b|\bai\b|artificial intelligence|machine learning|scipy/i],
  ['Python', /python|pycon|pycascades|scipy/i],
  ['Testing', /testing|testconf|test automation/i]
];
export const topics = topicRules.map(([label]) => label);
export function topicsOf(row) {
  const directoryTopics = (row.sync?.sources || [])
    .map(source => source.id.match(/^confs-\d{4}-([a-z]+)$/)?.[1]).filter(Boolean);
  const fromText = text => topicRules.filter(([,pattern]) => pattern.test(text)).map(([label])=>label);
  const named = fromText(row.event);
  const tags = [...new Set([...(named.length ? named : fromText(directoryTopics.join(' '))),...fromText((row.organizerTopics || []).join(' '))])];
  if(row.organizerTopics?.includes('distributed systems')) tags.push('Backend & distributed systems');
  if (directoryTopics.includes('cpp') && !tags.includes('C++')) tags.push('C++');
  if (familyOf(row) === 'gophercon') return ['Go',...tags.filter(tag=>tag!=='Go')];
  return tags;
}
export function formatOf(row) {
  if (row.category === 'funding') {
    if (/scholarship/i.test(row.event)) return 'Attendee scholarship';
    if (/fellowship/i.test(row.event)) return 'Fellowship';
    if (/grant|travel fund|financial aid/i.test(row.event)) return 'Attendee grant';
    return 'Attendance funding';
  }
  if (/devroom|main track|co-located CFP|regular talks/i.test(row.event)) return 'Conference track';
  if (/general speaker application/i.test(row.event)) return 'Speaker intake';
  if (/meetup|user group/i.test(row.event) || row.recurring) return 'Meetup';
  if (/community day|^KCD\b/i.test(row.event)) return 'Community conference';
  return row.format || 'Conference';
}
export function isUpcoming(row, now = new Date()) {
  if (row.baseStatus === 'past') return false;
  if (row.recurring) return true;
  const lastDay = row.end || row.start;
  if (lastDay) return lastDay >= todayIST(now);
  if (row.eventMonth) return row.eventMonth >= todayIST(now).slice(0,7);
  const edition = row.event.match(/\b(20\d{2})\b/)?.[1] ||
    row.eventURL?.match(/devopsdays\.org\/events\/(20\d{2})-/)?.[1];
  return !edition || edition >= todayIST(now).slice(0,4);
}
export function callState(row, now = new Date()) {
  const status = statusOf(row, now);
  if (status === 'open') {
    const checked=Date.parse(row.sync?.openCheckedAt), until=Date.parse(row.sync?.openRecheckAfter);
    if (row.sync?.status!=='current' || !(checked<=now.getTime() && now.getTime()<until)) return 'verify';
    // With a date alone, the form may already be closed once that day starts in UTC+14.
    if (row.deadline && !row.deadlineAt && now.getTime()>=Date.parse(row.deadline+'T00:00:00Z')-14*3600000) return 'verify';
  }
  return status;
}
export function fundingNeedsReview(row,now=new Date()) {
  if (row.fundingTier==='full' && (!row.sync?.fundingTermsCheckedAt || !row.sync?.fundingRecheckAfter)) return true;
  return ['error','stale','review'].includes(row.sync?.status) || now.getTime()>=Date.parse(row.sync?.fundingRecheckAfter);
}
export const callLabels = {
  open: 'Accepting talks', closed: 'Call closed', expired: 'Deadline passed',
  watch: 'Call pending', verify: 'Check speaker call', past: 'Past event',
  conditional: 'Conditions apply', restricted: 'Eligibility limited'
};
export function eventDate(row) {
  if (row.recurring && (!row.start || (row.end || row.start) < todayIST())) return 'Recurring meetup';
  if (!row.start) return row.period?.split(';')[0] || 'Date to be announced';
  const end = row.end;
  if (!end || end === row.start) return displayDate(row.start, true);
  if (row.start.slice(0,7) === end.slice(0,7)) return Number(row.start.slice(8)) + '–' + displayDate(end, true);
  return displayDate(row.start, row.start.slice(0,4) !== end.slice(0,4)) + ' – ' + displayDate(end, true);
}
export function locationOf(row) {
  const place = row.place?.trim();
  if (!place || /location (not verified|unverified)|^foss event grants/i.test(place)) return row.region === 'india' ? 'India' : 'Location to be announced';
  if (row.region === 'india' && !/india|online/i.test(place)) return place + ', India';
  return place;
}
const fold = text => text.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase()
  .replace(/\bc\+\+|\bcpp(?=now\b)|\bcpp\b|\bc plus plus\b/g,'cplusplus')
  .replace(/\bgoph?er[\s-]*con/g,'gophercon');
export function browse(rows, state, saved = {}, now = new Date()) {
  const words = fold(state.q || '').trim().split(/\s+/).filter(Boolean);
  const results = rows.filter(row => {
    const status = callState(row,now);
    if (state.view === 'saved') {
      if (!Object.hasOwn(saved,row.id)) return false;
    } else if (state.view === 'funding') {
      if (row.fundingViaId) return false;
      if (state.funding==='full' && fundingNeedsReview(row,now)) return false;
      if (archived.has(status) || (row.category !== 'funding' && !['full','major','partial'].includes(row.fundingTier))) return false;
      if (state.award === 'attendee' && row.category !== 'funding') return false;
      if (state.award === 'speaker' && row.category !== 'talk') return false;
    } else {
      if (row.category !== 'talk' || !isUpcoming(row,now)) return false;
      if (state.view === 'calls' && status !== 'open') return false;
    }
    const family = familyOf(row);
    if (state.family && state.family !== family) return false;
    if (state.region && state.region !== row.region) return false;
    if (state.month && state.month !== (row.start?.slice(0,7) || row.eventMonth)) return false;
    if (state.funding && state.funding !== row.fundingTier) return false;
    const tags = topicsOf(row);
    if (state.topic && !tags.includes(state.topic)) return false;
    if (!words.length) return true;
    const searchable = [row.event,locationOf(row),row.region,families[family],formatOf(row),...tags];
    if (state.view === 'funding') searchable.push(row.coverage,row.eligibility,row.payment,row.category==='funding'?'attendance scholarship grant':'speaker support');
    const text = fold(searchable.join(' '));
    return words.every(word => text.includes(word));
  });
  const key = state.sort || (['calls','funding'].includes(state.view) ? 'deadline' : 'start');
  return results.sort((a,b) => {
    if (key === 'name') return a.event.localeCompare(b.event);
    const date = row => key === 'deadline' ? (row.deadlineAt || row.deadline || '9999') :
      row.recurring && row.start < todayIST(now) ? '9999' : row.start || (row.eventMonth && row.eventMonth+'-99') || '9999';
    return date(a).localeCompare(date(b)) || a.event.localeCompare(b.event);
  });
}
