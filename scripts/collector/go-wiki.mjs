import {load} from 'cheerio';
import {compact,hash,httpsURL,validDate} from './adapters.mjs';

export function parseGoWiki(html, now) {
  const $ = load(html);
  const section = $('h2#upcoming').nextUntil('h2');
  const table = section.filter('table').add(section.find('table')).first();
  const headings = table.find('th').map((_,cell)=>compact($(cell).text())).get();
  if (headings.slice(0,5).join('|') !== 'Name|Date|Location|Website|CFP') throw Error('Unexpected Go Wiki conference table.');
  const records = [], issues = [];
  const today = now.toISOString().slice(0,10);
  for (const tr of table.find('tbody tr')) {
    const cells = $(tr).find('td');
    const event = compact(cells.eq(0).text()), place = compact(cells.eq(2).text());
    const date = compact(cells.eq(1).text()).match(/^(\d{4}-\d{2}-\d{2})(?:-(\d{2}))?$/);
    const start = date && validDate(date[1]);
    const end = start && (date[2] ? validDate(start.slice(0,8)+date[2]) : start);
    const eventURL = httpsURL(cells.eq(3).find('a').attr('href'));
    if (!event || !eventURL || !start || !end || end < start) {
      issues.push('Skipped an incomplete entry: '+event);
      continue;
    }
    if (end < today) continue;
    const url = httpsURL(cells.eq(4).find('a').attr('href')) || eventURL;
    records.push({url,eventURL,authority:'directory',topics:['golang'],
      fields:{event,place,start,end,baseStatus:'verify',status:'Check speaker call'},issues:[]});
  }
  if (!records.length && issues.length) throw Error('No usable upcoming Go Wiki entries. Previous records retained.');
  return {records,issues,digest:hash(html)};
}
