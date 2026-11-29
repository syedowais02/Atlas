import {load} from 'cheerio';
import {compact, englishDate, hash} from './adapters.mjs';

const headers = ['ICANN Meeting', 'ICANN Region', 'Meeting Dates', 'Opening of application round', 'Closing of application round'];
const knownRounds = {89:'icann89-fellowship-funding', 90:'icann90-fellowship-funding'};

function meetingDates(text) {
  const range = text.match(/^(\d{1,2})(?:\s+([a-z]+))?\s*[-–—]\s*(\d{1,2})\s+([a-z]+)\s+(20\d{2})$/i);
  if (!range) return null;
  const [, first, firstMonth, last, lastMonth, year] = range;
  const start = englishDate([first, firstMonth || lastMonth, year].join(' '));
  const end = englishDate([last, lastMonth, year].join(' '));
  return start && end && start <= end ? {start, end} : null;
}

function applicationDate(text) {
  const match = text.match(/^(\d{1,2} [a-z]+ 20\d{2})(?: at (\d{2}):(\d{2}) UTC)?$/i);
  if (!match) return null;
  const [, value, hours, minutes] = match;
  const date = englishDate(value);
  if (!date || (hours && (Number(hours)>23 || Number(minutes)>59))) return null;
  return {date, instant:hours ? date+'T'+hours+':'+minutes+':00.000Z' : null};
}

export function parseGrantDirectory(html, url, now = new Date()) {
  const $ = load(html);
  const table = $('table').filter((_, table) => {
    const names = $(table).find('tr').first().children().map((_,cell)=>compact($(cell).text())).get();
    return headers.every((name, i)=>names[i]===name);
  });
  if (table.length !== 1) throw Error('ICANN fellowship schedule layout not recognized.');
  const announcements = new Set();
  for (const paragraph of $('#status').closest('h3').nextUntil('h3','p')) {
    const open = compact($(paragraph).text()).match(/^The Fellowship application round for ICANN(\d+)\b[^.]*? is now open\b/i);
    if (open) announcements.add(open[1]);
  }

  const records = [], seen = new Set();
  const today = now.toISOString().slice(0,10);
  const scheduleRows = table.find('tr').slice(1);
  if (!scheduleRows.length) throw Error('ICANN fellowship schedule contains no identified rounds.');
  for (const row of scheduleRows) {
    const [meeting, , dates, opening, closing] = $(row).children('td').map((_,cell)=>compact($(cell).text())).get();
    if (/\b(?:virtual|online)\b/i.test(meeting || '')) continue;
    const edition = meeting?.match(/^ICANN(\d+)\s+(.+?)\s+in\s+(.+?)\s*\*?$/i);
    const range = meetingDates(dates || '');
    if (!edition || !range) throw Error('ICANN fellowship schedule contains an unrecognized meeting or date range.');
    if (range.end < today) continue;
    const [, number, type, place] = edition;
    if (seen.has(number)) throw Error('Conflicting ICANN fellowship rounds for meeting '+number+'.');
    seen.add(number);
    const opens = applicationDate(opening || '');
    const closes = applicationDate(closing || '');
    const closed = /^closed$/i.test(closing);
    if (!opens || (!closes && !closed) || (closes && opens.date > closes.date)) {
      throw Error('ICANN'+number+' fellowship schedule has an unsupported application window.');
    }
    const fields = {
      event:'ICANN'+number+' Fellowship', ...range, place,
      region:/\bIndia$/i.test(place)?'india':'international',
      opens:opens.date, baseStatus:'verify', status:'Check application on the organizer page'
    };
    if (closes) Object.assign(fields, {deadline:closes.date, deadlineAt:closes.instant, cutoff:closing});
    const expired = closes?.instant ? now.getTime() >= Date.parse(closes.instant) : closes?.date < today;
    const upcoming = opens.instant ? now.getTime() < Date.parse(opens.instant) : today < opens.date;
    if (closed || expired) Object.assign(fields, {baseStatus:'closed', status:'Applications closed'});
    else if (/policy forum/i.test(type)) Object.assign(fields, {baseStatus:'restricted', status:'ICANN Fellowship alumni only'});
    else if (upcoming) Object.assign(fields, {baseStatus:'watch', status:'Scheduled application opening'});
    else if (announcements.has(number)) Object.assign(fields, {baseStatus:'open', status:'Applications open'});
    const record = {grantKey:'icann-'+number+'-fellowship', url, authority:'funding-directory', fields};
    if (knownRounds[number]) record.targetId = knownRounds[number];
    records.push(record);
  }
  const terms = ['about','eligibility','requirements'].map(id=>
    compact($('#'+id).closest('h3').nextUntil('h3').text())
  );
  return {records, issues:[], digest:hash(JSON.stringify(records)), policyDigest:hash(terms.join('\n'))};
}
