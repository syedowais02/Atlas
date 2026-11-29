import {load} from 'cheerio';
import {compact, englishDate, hash, httpsURL, validDate} from './adapters.mjs';

const programs = [
  {slug:'registration-scholarships', id:'kubecon-europe-dan-kohn-scholarship-funding', name:'KubeCon Europe 2027 — Dan Kohn scholarship', apply:/^apply for registration scholarship$/i},
  {slug:'travel-funding', id:'kubecon-cloudnativecon-europe-travel-fund-funding', name:'KubeCon + CloudNativeCon Europe 2027 travel fund', apply:/^apply for travel funding$/i}
];

function readDeadline($, section, eventStart) {
  const label = section.find('h5').filter((_, e) => /^application deadline$/i.test(compact($(e).text())));
  const text = compact(label.next('h5').text());
  const match = text.match(/^(\d{1,2} [a-z]+ 20\d{2}) at (\d{2}:\d{2}) (CEST|CET|UTC)$/i);
  const deadline = match && englishDate(match[1]);
  if (label.length !== 1 || !deadline || deadline > eventStart || Number(deadline.slice(0,4)) < 2026) return null;
  const [, , time, rawZone] = match;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const zone = rawZone.toUpperCase();
  const offset = {UTC:'Z',CET:'+01:00',CEST:'+02:00'}[zone];
  return {deadline, deadlineAt:new Date(deadline+'T'+time+':00'+offset).toISOString(), cutoff:time+' '+zone};
}

// Recognize the organizer's expense list item by item so that removed benefits disappear.
function readExpenses($, section) {
  const label = section.find('p').filter((_, e) => /travel fund assistance may only be used for:\s*$/i.test(compact($(e).text())));
  const list = label.next('ul');
  if (label.length !== 1 || list.length !== 1) return null;
  const expenses = [];
  for (const node of list.children('li')) {
    const text = compact($(node).text());
    const match = text.match(/^(.+?)(?:\s*\(up to ((?:€|£|US\$|USD |EUR |GBP )\d[\d,]*(?:\.\d{2})?)\))?\.?$/i);
    const item = match?.[1].toLowerCase();
    let description;
    if (item === 'economy airfare or train tickets') description = 'Economy airfare or rail';
    if (item === 'accommodation for the dates of the event plus one night prior to the event start date') description = 'Hotel for the event and the night before';
    if (item === 'accommodation for the dates of the event') description = 'Hotel for the event dates';
    if (item === 'ground transportation to/from the airport') description = 'Airport transfers';
    if (!description) return null;
    expenses.push({description, cap:match[2]});
  }
  if (!expenses.length) return null;
  const major = expenses.some(e=>e.description.startsWith('Economy')) && expenses.some(e=>e.description.startsWith('Hotel')) && !expenses.some(e=>e.cap);
  return {list, coverage:expenses.map(e => e.description+(e.cap?' (up to '+e.cap+')':'')).join(' · '), fundingTier:major?'major':'partial'};
}

function readTerms($, section, travel) {
  const text = compact(section.text());
  if (!travel) {
    if (!/recipients will receive a complimentary registration pass\./i.test(text) ||
        !/travel expenses are not covered under this registration scholarship\./i.test(text) ||
        !/active community members or maintainers who are not being assisted or sponsored/i.test(text) ||
        !/applicants should be from traditionally underrepresented and\/or marginalized groups/i.test(text)) return null;
    return {coverage:'Conference registration.', payment:'Complimentary pass.', fundingTier:'ticket',
      eligibility:'Active, unsponsored community members or maintainers from underrepresented groups who need assistance.',
      gaps:'Travel expenses require a separate application.'};
  }
  const expenses = readExpenses($, section);
  if (!expenses || !/active community members/i.test(text) || !/company that has the ability to fund your travel, we ask that you not apply/i.test(text) ||
      !/travel funding is a reimbursement program\. reimbursements are made after the event\./i.test(text) ||
      !/government-issued photo ID at check-in/i.test(text)) return null;
  return {coverage:expenses.coverage, fundingTier:expenses.fundingTier,
    payment:'Reimbursement after attendance. Bring government-issued photo ID to check in.',
    eligibility:'Active community members who need financial help and cannot obtain travel funding from their employer.',
    gaps:'Only the listed travel expenses qualify. Check the award before booking.'};
}

export function parseCncfGrants(html, url, now = new Date()) {
  const $ = load(html);
  const event = $('script[type="application/ld+json"]').toArray().flatMap(node => {
    try { return [JSON.parse($(node).text())]; } catch { return []; }
  }).find(data=>data?.['@type']==='Event' && data.name==='KubeCon + CloudNativeCon Europe');
  if (!event || !validDate(event.startDate) || !event.startDate.startsWith('2027-') ||
      !String(event.eventAttendanceMode).endsWith('/OfflineEventAttendanceMode')) throw Error('CNCF funding page no longer identifies the in-person Europe 2027 edition.');
  $('br').replaceWith(' ');
  const residualPolicy = [];
  const records = programs.map(program => {
    const section = $('[data-menu-slug="'+program.slug+'"]');
    const issues = [];
    const fields = {event:program.name, deadline:null, deadlineAt:null, cutoff:'Deadline unverified', baseStatus:'verify', status:'Check application'};
    const travel = program.slug === 'travel-funding';
    const deadline = section.length===1 && readDeadline($,section,event.startDate);
    const terms = section.length===1 && readTerms($,section,travel);
    if (deadline) Object.assign(fields,deadline);
    else issues.push('Application cutoff is missing, ambiguous or outside this edition.');
    if (terms) Object.assign(fields,terms);
    else {
      issues.push('Funding terms need organizer review.');
      Object.assign(fields,{coverage:'Check the current award terms with the organizer.', payment:'Payment terms unverified',
        eligibility:'Eligibility needs verification.', gaps:'The published conditions have changed or could not be read.', fundingTier:'unknown'});
    }
    const text = compact(section.text());
    const closed = /\bapplications? (?:are (?:now )?|now )?closed\b/i.test(text);
    const pending = /\bapplications? (?:are not (?:yet )?open|(?:will )?open (?:on|in)|open soon)\b/i.test(text);
    const apply = section.find('a[href]').toArray().some(node=>program.apply.test(compact($(node).text())) && httpsURL($(node).attr('href')));
    if (closed || (deadline && Date.parse(deadline.deadlineAt)<=now.getTime())) {
      fields.baseStatus='closed'; fields.status='Applications closed';
    } else if (!issues.length && pending) {
      fields.baseStatus='watch'; fields.status='Applications pending';
    } else if (!issues.length && apply) {
      fields.baseStatus='open'; fields.status='Applications open';
    } else if (!apply && !closed) issues.push('An active application link was not found.');

    // Track residual policy prose independently of dates, forms and the machine-read expense list.
    const policy = section.clone();
    if (travel && terms) readExpenses($,policy).list.remove();
    residualPolicy.push(policy.find('p, li').map((_,e)=>compact($(e).text()).toLowerCase()).get()
      .filter(value=>!value.startsWith('apply from your lf individual dashboard')).join('\n'));
    return {targetId:program.id, url, authority:'funding-organizer', fields, issues};
  });
  return {records, issues:records.flatMap(r=>r.issues.map(issue=>r.fields.event+' — '+issue)), digest:hash(JSON.stringify(records)), policyDigest:hash(residualPolicy.join('\n'))};
}
