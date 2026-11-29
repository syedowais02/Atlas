export const statusLabels = {open:'Open at last check',verify:'Verify details',watch:'Watch for opening',closed:'Closed',past:'Event passed',restricted:'Eligibility restriction',conditional:'Prerequisite required',expired:'Deadline passed'};
export const fundingLabels = {major:'Travel + hotel support',partial:'Partial / capped support',ticket:'Entry only verified',remote:'No travel needed',none:'Self-funded travel',unknown:'Funding unverified',full:'All costs confirmed'};
export const archived = new Set(['closed','past','restricted','conditional','expired']);
export function todayIST(now = new Date()) { return new Date(now.getTime()+19800000).toISOString().slice(0,10); }
export function statusOf(row, now = new Date()) {
  if (['closed','past','restricted','conditional'].includes(row.baseStatus)) return row.baseStatus;
  if (!row.recurring && row.end && row.end < todayIST(now)) return 'past';
  if (row.deadlineAt && now.getTime() >= Date.parse(row.deadlineAt)) return 'expired';
  // Unknown-zone dates expire only after the latest possible end of that date (UTC−12).
  if (!row.deadlineAt && row.deadline && now.getTime() >= Date.parse(row.deadline+'T00:00:00Z')+36*3600000) return 'expired';
  if (row.opens && row.opens > todayIST(now)) return 'watch';
  if (row.sync?.availabilityNeedsReview) return 'verify';
  // A planned opening does not verify that the organizer actually opened the form.
  if (row.opens && row.baseStatus === 'watch' && row.opens <= todayIST(now)) return 'verify';
  return row.baseStatus;
}
export function displayDate(date, year = false) {
  return date ? new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',...(year?{year:'numeric'}:{}),timeZone:'UTC'}).format(new Date(date+'T12:00:00Z')) : 'Date to be confirmed';
}
export function dueLabel(row, now = new Date()) {
  if (!row.deadline) return /December 2026/.test(row.cutoff) ? 'December · exact cutoff TBA' : 'No verified deadline';
  if (row.deadlineAt) return new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Kolkata'}).format(new Date(row.deadlineAt))+' IST';
  return displayDate(row.deadline)+' · time unverified';
}
export function filteredRows(rows, state, saved = {}, now = new Date()) {
  const q = (state.q || '').trim().toLowerCase();
  return rows.filter(row => {
    const status = statusOf(row,now), isArchive = archived.has(status);
    if (state.view === 'archive' ? !isArchive : state.view !== 'saved' && isArchive) return false;
    if (state.view === 'india' && row.region !== 'india') return false;
    if (state.view === 'funding' && row.category !== 'funding' && !['major','partial'].includes(row.fundingTier)) return false;
    if (state.view === 'saved' && !saved[row.id]) return false;
    if (state.region && state.region !== row.region) return false;
    if (state.kind && state.kind !== row.category) return false;
    if (state.funding && state.funding !== row.fundingTier) return false;
    if (state.talk && !row.talkIds.includes(state.talk)) return false;
    if (state.status && state.status !== status) return false;
    if (state.onlyNew && !row.isNew) return false;
    if (q && ![row.event,row.place,row.match,row.action,row.details,row.eligibility,row.funding,row.format].filter(Boolean).join(' ').toLowerCase().includes(q)) return false;
    return true;
  }).sort((a,b) => {
    if (state.sort === 'name') return a.event.localeCompare(b.event);
    if (state.sort === 'event') return (a.start||'9999').localeCompare(b.start||'9999');
    if (state.sort === 'updated') return b.checked.localeCompare(a.checked) || a.event.localeCompare(b.event);
    return (a.deadlineAt || (a.deadline ? a.deadline+'T23:59:00Z' : '9999')).localeCompare(b.deadlineAt || (b.deadline ? b.deadline+'T23:59:00Z' : '9999')) || a.event.localeCompare(b.event);
  });
}
export function deadlineICS(row, now = new Date()) {
  if (!row.deadline) return null;
  const esc = s => String(s).replace(/\\/g,'\\\\').replace(/\n/g,'\\n').replace(/,/g,'\\,').replace(/;/g,'\\;');
  const compact = d => new Date(d).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');
  const when = row.deadlineAt ? ['DTSTART:'+compact(row.deadlineAt),'DTEND:'+compact(Date.parse(row.deadlineAt)+60000)] : ['DTSTART;VALUE=DATE:'+row.deadline.replace(/-/g,''),'DTEND;VALUE=DATE:'+new Date(Date.parse(row.deadline)+86400000).toISOString().slice(0,10).replace(/-/g,'')];
  const lines = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Speaker Atlas//Deadline//EN','CALSCALE:GREGORIAN','BEGIN:VEVENT','UID:'+row.id+'-deadline@speaker-atlas','DTSTAMP:'+compact(now),...when,'SUMMARY:'+esc('CFP / application deadline: '+row.event),'DESCRIPTION:'+esc(row.cutoff+'\n'+(row.deadlineAt?'Exact published cutoff, converted to UTC.':'Day-only reminder: the exact time and timezone are unverified. Submit early.')+'\n'+row.url),'URL:'+row.url,'END:VEVENT','END:VCALENDAR'];
  // Fold by UTF-8 octets to preserve non-ASCII event names in calendar clients.
  const encoder = new TextEncoder();
  return lines.map(line => {const chunks=[];let part='';for(const char of line){if(encoder.encode(part+char).length>73){chunks.push(part);part=' '+char;}else part+=char;}chunks.push(part);return chunks.join('\r\n');}).join('\r\n')+'\r\n';
}
