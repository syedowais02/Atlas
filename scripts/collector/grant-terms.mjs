import {load} from 'cheerio';
import {compact, englishDate, hash, httpsURL, validDate} from './adapters.mjs';

const pyconDE = 'https://pycon.de/financial-aid/';
const pycascades = 'https://2027.pycascades.com/about/grants/';
const text = element => compact(element.text());

function requireTerm(condition, field) {
  if (!condition) throw new Error('Grant terms need review: '+field+'.');
}

function section($, heading, label) {
  const header = $('main '+heading).filter((_, el)=>text($(el))===label);
  requireTerm(header.length===1,label);
  return header.nextUntil('h1,h2,h3,h4');
}

function lines($, nodes) {
  return nodes.map((_, node)=>text($(node))).get();
}

function dateLine(entries, pattern, required = true) {
  const matching = entries.filter(line=>pattern.test(line));
  if (!required && !matching.length) return null;
  requireTerm(matching.length===1 && englishDate(matching[0]), 'application timeline');
  return matching[0];
}

function available(fields, now, closed, formReady) {
  if (closed || (fields.deadlineAt && Date.parse(fields.deadlineAt)<=now.getTime())) {
    return {baseStatus:'closed',status:'Applications closed'};
  }
  if (fields.opens && fields.opens>now.toISOString().slice(0,10)) return {baseStatus:'watch',status:'Applications scheduled'};
  requireTerm(formReady,'application availability');
  return {baseStatus:'open',status:'Applications open on the organizer page'};
}

function readPyconDE($, now) {
  requireTerm(text($('title'))==='Financial Aid Programme — PyCon DE 2027','PyCon DE edition');
  const offer = section($,'h4','What We Offer');
  const options = lines($,offer.find('li')).filter(s=>/^Intercontinental Travel Grant\b/i.test(s));
  const cap = options[0]?.match(/^Intercontinental Travel Grant:\s*Up to (\d+)€ in travel reimbursements, plus an on-site ticket and hotel accommodation\.?$/i)?.[1];
  requireTerm(options.length===1 && cap && Number(cap)>0,'intercontinental allowance and included expenses');
  const hotel = lines($,offer.filter('p')).find(s=>s.includes('pre-book shared hotel rooms'));
  const ownHotel = hotel?.match(/reimburse up to (\d+)€ for your stay\./)?.[1];
  requireTerm(ownHotel,'shared hotel and alternative lodging');
  const refunds = lines($,section($,'h4','Reimbursements').find('li'));
  const limits = refunds.filter(s=>s.startsWith('The maximum reimbursement per person')).map(s=>s.match(/is \d+€\/(\d+)€, depending on the grant type \(plus up to (\d+)€ if you arrange your own lodging\)/));
  requireTerm(limits.length===1 && limits[0]?.[1]===cap && limits[0][2]===ownHotel,'conflicting or unknown reimbursement caps');
  requireTerm(refunds.some(s=>/^Travel [–-] Reimbursements are issued after the conference once approved receipts are submitted\./.test(s)),'travel reimbursement timing');
  const eligibility = text(section($,'h4','Who Should Apply'));
  requireTerm(eligibility.includes('open to anyone who needs financial assistance.') && refunds.some(s=>s.includes('reserved for registered, in-person attendees')),'financial need and in-person eligibility');
  const timeline = lines($,section($,'h4','Timeline').find('li'));
  const opens = englishDate(dateLine(timeline,/grant applications open/i));
  const deadlineLine = dateLine(timeline,/application[s]? deadline|applications? close/i);
  const match = deadlineLine.match(/^(\d{4}-\d{2}-\d{2}) \(([01]\d|2[0-3]):([0-5]\d) (CET|CEST)\)\s*[–-]\s*Application deadline\.?$/i);
  requireTerm(match && validDate(match[1]) && match[1]>=opens,'closing date and time zone');
  const [,deadline,hour,minute,zone] = match;
  const offset = zone.toUpperCase()==='CET'?'01':'02';
  const deadlineAt = new Date(deadline+'T'+hour+':'+minute+':00+'+offset+':00').toISOString();
  const apply = section($,'h4','How to Apply');
  const form = apply.find('a').filter((_,a)=>/financial aid application form/i.test(text($(a))) && httpsURL($(a).attr('href')));
  const dates = {opens,deadline,deadlineAt,cutoff:hour+':'+minute+' '+zone};
  const closed = /(?:applications?|financial aid application form) (?:are |is |have |has )?(?:now )?closed/i.test(text($('main')));
  requireTerm(closed || !/applications? (?:are |is )?(?:paused|suspended|on hold)/i.test(text($('main'))),'application availability');
  const limitsNote = refunds.some(s=>/Masterclasses day.+is not covered/i.test(s)) ? ' Masterclasses are excluded.' : '';
  return {targetId:'pycon-de-2027-financial-aid-funding', fields:{
    event:'PyCon DE 2027 financial aid',fundingTier:'partial',...dates,...available(dates,now,closed,form.length===1),
    coverage:'Intercontinental travel up to €'+cap+', conference admission and a shared hotel room.',
    payment:'Hotel booked for you. Travel reimbursed after the event against approved receipts.',
    eligibility:'For registered in-person attendees who need financial assistance.',
    gaps:'If you arrange your own lodging, hotel reimbursement is capped at €'+ownHotel+'.'+limitsNote
  }};
}

function readPyCascades($, now) {
  requireTerm(text($('title'))==='Grants — PyCascades 2027','PyCascades edition');
  const about = text(section($,'h2','About our grants program'));
  requireTerm(about.includes('anyone who would be financially burdened by attending PyCascades is welcome to apply') && about.includes('for in-person tickets'),'in-person grant eligibility');
  const allowance = section($,'h3','Q: How much can I receive?');
  const cap = text(allowance).match(/^A: We are disbursing a maximum fixed amount of up to \$(\d+) USD\.?$/i)?.[1];
  requireTerm(cap && Number(cap)>0,'maximum award in US dollars');
  const expenses = section($,'h3','Q: What kind of costs are covered by the PyCascades Grant award?');
  const listed = expenses.filter('p').filter((_,el)=>/costs covered by the Grant award may include some or all of the below:$/i.test(text($(el))));
  const costRows = lines($,listed.next('ul').find('li'));
  const supported = [[/^Airfare including baggage fees for travel to\/from the conference\./i,'airfare'],[/^Lodging: hotels,/i,'accommodation'],[/^Transit receipts: taxi, bus, train,/i,'ground transport'],[/^Food \(Per Diem\): covers food/i,'meal allowances']];
  const costs = supported.filter(([pattern])=>costRows.some(s=>pattern.test(s))).map(([,label])=>label);
  requireTerm(costs.length>0,'eligible expenses');
  const payment = section($,'h3','Q: How and when will I receive my travel grant disbursement?');
  const days = text(payment).match(/within (\d+) business days after the completion of the conference, reimbursement method is provided, and receipts are submitted\./i)?.[1];
  const repeated = section($,'h3','Q: How do I receive my travel grant disbursement?');
  requireTerm(days && text(repeated).includes('within '+days+' business days after the completion of the conference'),'reimbursement timing');
  const schedule = section($,'h2','Timeline');
  const timeline = lines($,schedule.filter('p,li').add(schedule.find('li')));
  const opens = englishDate(dateLine(timeline,/open tickets & travel grants request/i));
  const deadlineLine = dateLine(timeline,/deadline|clos(?:e|es|ing)/i,false);
  const deadline = deadlineLine && englishDate(deadlineLine);
  requireTerm(!deadlineLine || (deadline>=opens && !/\d:\d|\b(?:am|pm|midnight|noon)\b/i.test(deadlineLine)),'closing date or time zone');
  const dates = {opens,deadline,deadlineAt:null,cutoff:deadline?'Exact closing time unconfirmed':'No published application deadline'};
  const apply = section($,'h2','Apply');
  const label = apply.filter('p').filter((_,el)=>/^Travel[- ]Grants ONLY Application Form$/i.test(text($(el))));
  const form = label.next('ul').find('a').filter((_,el)=>httpsURL($(el).attr('href')));
  const closed = /(?:grants? application period|applications?) (?:are |is |have |has )?(?:now )?(?:ended|closed)/i.test(text($('main')));
  const announced = /grants application period has now started/i.test(text(apply)) && !/paused|suspended|on hold/i.test(text(apply));
  return {targetId:'pycascades-2027-grants-funding',fields:{
    event:'PyCascades 2027 grants',fundingTier:'partial',...dates,...available(dates,now,closed,announced && form.length===1),
    coverage:'Up to US$'+cap+' in total. Eligible expenses include '+costs.join(', ')+'.',
    eligibility:'Attendees who need financial assistance to participate in person.',
    payment:'Reimbursed within '+days+' business days after attendance, receipt submission and payment details.',
    gaps:'The organizer determines each award within the published cap.'
  }};
}

function readGopherCon($,url) {
  const section=$('section#diversity');
  requireTerm(text($('h1'))==='GopherCon Europe 2027' && section.length===1 && text(section.find('h2'))==='Diversity scholarships','GopherCon Europe edition and scholarship section');
  const terms=text(section);
  const offer='the ticket, and depending on funding, travel and accommodation.';
  requireTerm(terms.includes('members of underrepresented groups who could not otherwise attend: '+offer),'GopherCon scholarship benefits');
  const pending='Applications for 2027 are announced on this page and in the newsletter.';
  const application=section.find('a[href]').filter((_,a)=>/apply|application/i.test(text($(a))) && httpsURL($(a).attr('href'),url));
  const open=/\bscholarship applications (?:for 2027 )?are (?:now )?open\b/i.test(terms) && application.length===1;
  const closed=/\bscholarship applications (?:for 2027 )?are (?:now )?closed\b/i.test(terms);
  requireTerm(Number(terms.includes(pending))+Number(open)+Number(closed)===1,'GopherCon scholarship application status');
  const baseStatus=closed?'closed':open?'open':'watch';
  const fields={event:'GopherCon Europe 2027 diversity scholarship',baseStatus,
    status:closed?'Applications closed':open?'Applications open':'Applications pending',
    fundingTier:'ticket',coverage:'Conference admission. Travel and lodging depend on available sponsorship.',
    eligibility:'Members of underrepresented groups who need assistance to attend.',
    payment:'Travel payment terms unverified.',gaps:'The organizer has not guaranteed a travel award.'};
  const policy=terms.replace(pending,'').replace(/scholarship applications (?:for 2027 )?are (?:now )?(?:open|closed)\.?/ig,'');
  return {records:[{targetId:'gophercon-europe-diversity-scholarship-funding',authority:'funding-organizer',url,fields,issues:[]}],issues:[],digest:hash(terms),policyDigest:hash(compact(policy))};
}

export function parseGrantTerms(html,url,now=new Date()) {
  const $ = load(html);
  const source = httpsURL(url)?.replace(/\/?$/,'/');
  if(source==='https://www.gophercon.eu/' || source==='https://gophercon.eu/')return readGopherCon($,source);
  requireTerm(source===pyconDE || source===pycascades,'unsupported funding URL');
  const {targetId,fields} = source===pyconDE ? readPyconDE($,now) : readPyCascades($,now);
  const main = text($('main'));
  // Keep surrounding policy language under review while re-reading supported numeric fields.
  let policy = main.replaceAll(fields.opens,'[opening]').replaceAll(fields.deadline || '[unpublished]','[deadline]');
  if (source===pyconDE) {
    policy = policy.replace(/\d+€(?= in travel reimbursements, plus an on-site ticket)/g,'[travel cap]')
      .replace(/(\d+€\/)\d+€/g,'$1[travel cap]').replace(/(up to )\d+€(?= for your stay| if you arrange your own lodging)/g,'$1[lodging cap]')
      .replace(/\([0-2]\d:[0-5]\d CES?T\)/g,'[time]');
  } else {
    policy = policy.replace(/(maximum fixed amount of up to )\$\d+ USD/g,'$1[cap]').replace(/within \d+ business days after the completion/g,'within [interval] after the completion');
  }
  return {records:[{targetId,authority:'funding-organizer',url:source,fields,issues:[]}],issues:[],digest:hash(main),policyDigest:hash(policy)};
}
