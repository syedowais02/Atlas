import test from 'node:test';
import assert from 'node:assert/strict';
import {parseGrantTerms} from './collector/grant-terms.mjs';

const now = new Date('2026-11-29T00:00Z');
const deURL = 'https://pycon.de/financial-aid/';
const cascadesURL = 'https://2027.pycascades.com/about/grants/';
test('GopherCon reads only scholarship status and flags unsupported travel guarantees',()=>{
  const policy='We offer scholarships for members of underrepresented groups who could not otherwise attend: the ticket, and depending on funding, travel and accommodation.';
  const pending='Applications for 2027 are announced on this page and in the newsletter.';
  const html='<h1>GopherCon Europe 2027</h1><p>Tickets open. Deadline 1 January 2027.</p><section id="diversity"><h2>Diversity scholarships</h2><p>'+policy+' '+pending+'</p></section>';
  const read=input=>parseGrantTerms(input,'https://www.gophercon.eu/').records[0];
  assert.equal(read(html).fields.baseStatus,'watch');
  assert.equal(read(html).fields.fundingTier,'ticket');
  assert.throws(()=>read(html.replace('depending on funding, ','')),/need review/);
  assert.throws(()=>read(html.replace('Europe 2027','Europe 2028')),/need review/);
  const open=html.replace(pending,'Scholarship applications are now open. <a href="https://example.org/form">Apply</a>');
  assert.equal(read(open).fields.baseStatus,'open');
});
const de = `<title>Financial Aid Programme — PyCon DE 2027</title><main>
  <h4>What We Offer</h4><ul><li>Europe Travel Grant: Up to 200€.</li>
  <li>Intercontinental Travel Grant: Up to 700€ in travel reimbursements, plus an on-site ticket and hotel accommodation.</li></ul>
  <p>We pre-book shared hotel rooms and can reimburse up to 160€ for your stay.</p>
  <h4>Who Should Apply</h4><p>Our programme is open to anyone who needs financial assistance.</p>
  <h4>How to Apply</h4><p><a href="https://example.org/grants">Financial Aid application form</a></p>
  <h4>Timeline</h4><ul><li>2026-10-21 – Grant applications open.</li>
  <li>2026-12-27 (23:59 CET) – Application deadline.</li></ul>
  <h4>Reimbursements</h4><ul><li>Travel – Reimbursements are issued after the conference once approved receipts are submitted.</li>
  <li>The maximum reimbursement per person is 200€/700€, depending on the grant type (plus up to 160€ if you arrange your own lodging).</li>
  <li>Support is reserved for registered, in-person attendees.</li></ul></main>`;
const cascades = `<title>Grants — PyCascades 2027</title><main>
  <h2>About our grants program</h2><p>Funding for in-person tickets. Anyone or anyone who would be financially burdened by attending PyCascades is welcome to apply.</p>
  <h2>Timeline</h2><p>Open Tickets &amp; Travel Grants Request: October 26, 2026</p>
  <h2>Apply</h2><p>The grants application period has now started.</p><p>Travel-Grants ONLY Application Form</p><ul><li><a href="https://example.org/travel">Form</a></li></ul>
  <h2>FAQ</h2><h3>Q: How much can I receive?</h3><p>A: We are disbursing a maximum fixed amount of up to $550 USD.</p>
  <h3>Q: What kind of costs are covered by the PyCascades Grant award?</h3>
  <p>The costs covered by the Grant award may include some or all of the below:</p>
  <ul><li>Airfare including baggage fees for travel to/from the conference.</li></ul>
  <p>Excluded:</p><ul><li>Lodging: hotels, hostels and other stays.</li></ul>
  <h3>Q: How and when will I receive my travel grant disbursement?</h3><p>Funds within 8 business days after the completion of the conference, reimbursement method is provided, and receipts are submitted.</p>
  <h3>Q: How do I receive my travel grant disbursement?</h3><p>Paid within 8 business days after the completion of the conference.</p></main>`;

test('PyCon DE updates the intercontinental amount, payment and exact application cutoff',()=>{
  const result = parseGrantTerms(de,deURL,now);
  const record = result.records[0];
  assert.equal(record.targetId,'pycon-de-2027-financial-aid-funding');
  assert.equal(record.fields.fundingTier,'partial');
  assert.match(record.fields.coverage,/€700/);
  assert.match(record.fields.gaps,/€160/);
  assert.equal(record.fields.deadlineAt,'2026-12-27T22:59:00.000Z');
  const raised = parseGrantTerms(de.replaceAll('700€','810€'),deURL,now);
  assert.equal(raised.policyDigest,result.policyDigest);
  assert.match(raised.records[0].fields.coverage,/€810/);
  assert.notEqual(parseGrantTerms(de.replace('Support is reserved','A new eligibility constraint. Support is reserved'),deURL,now).policyDigest,result.policyDigest);
  assert.equal(parseGrantTerms(de,deURL,new Date(record.fields.deadlineAt)).records[0].fields.baseStatus,'closed');
});
test('PyCon DE flags conflicting or conditional terms, an unrecognized timezone and edition rollover',()=>{
  for (const html of [de.replace('200€/700€','200€/900€'),de.replace('plus an on-site','possibly an on-site'),
    de.replace('23:59 CET','23:59 local'),de.replace('PyCon DE 2027','PyCon DE 2028')]) {
    assert.throws(()=>parseGrantTerms(html,deURL,now),/terms need review/);
  }
});
test('PyCascades reads the in-person cap and disbursement period and keeps exclusions out of coverage',()=>{
  const row = parseGrantTerms(cascades,cascadesURL,now).records[0];
  assert.equal(row.targetId,'pycascades-2027-grants-funding');
  assert.match(row.fields.coverage,/US\$550/);
  assert.doesNotMatch(row.fields.coverage,/lodging|accommodation/i);
  assert.equal(row.fields.deadline,null);
  assert.equal(row.fields.baseStatus,'open');
  assert.match(row.fields.payment,/8 business days/);
  const updated = cascades.replace('<h2>Apply','<ul><li>Application deadline: January 8, 2027</li></ul><h2>Apply');
  assert.equal(parseGrantTerms(updated,cascadesURL,now).records[0].fields.deadline,'2027-01-08');
  const closed = cascades.replace('has now started','has now closed');
  assert.equal(parseGrantTerms(closed,cascadesURL,now).records[0].fields.baseStatus,'closed');
});
test('PyCascades refuses conflicting reimbursement periods, lost travel forms and ambiguous amounts',()=>{
  const alternatives = [cascades.replace('Paid within 8','Paid within 14'),cascades.replace('Travel-Grants ONLY','Tickets-ONLY'),
    cascades.replace('up to $550 USD.', 'up to $550 USD for locals or $900 USD for others.')];
  for(const html of alternatives) assert.throws(()=>parseGrantTerms(html,cascadesURL,now),/terms need review/);
});
