import assert from 'node:assert/strict';
import test from 'node:test';
import {parseCncfGrants} from './collector/cncf-grants.mjs';

const url = 'https://events.linuxfoundation.org/kubecon-cloudnativecon-europe/attend/scholarships-travel-funding/';
const now = new Date('2026-11-29T11:00:00Z');
const registration = '<p>Active community members or maintainers who are not being assisted or sponsored.</p><p>Applicants should be from traditionally underrepresented and/or marginalized groups.</p><p>Recipients will receive a complimentary registration pass.</p><p>Travel expenses are not covered under this Registration Scholarship.</p>';
const travel = '<p>Active community members. If you work for a company that has the ability to fund your travel, we ask that you not apply.</p><p>Travel fund assistance may only be used for:</p><ul><li>Economy airfare or train tickets</li><li>Accommodation for the dates of the event</li></ul><p>Travel funding is a reimbursement program. Reimbursements are made after the event. Bring government-issued photo ID at check-in.</p>';

function section(slug, terms, deadline, link) {
  return '<section data-menu-slug="'+slug+'">'+terms+'<h5>Application Deadline</h5><h5>'+deadline+'<br>At 23:59 CET</h5><h5>Notifications by</h5><h5>15 March 2027</h5><a href="https://example.org/apply">'+link+'</a></section>';
}
function page() {
  const event = {'@type':'Event',name:'KubeCon + CloudNativeCon Europe',startDate:'2027-03-15',eventAttendanceMode:'https://schema.org/OfflineEventAttendanceMode'};
  return '<script type="application/ld+json">'+JSON.stringify(event)+'</script>'+
    section('registration-scholarships',registration,'5 February 2027','Apply for Registration scholarship')+
    section('travel-funding',travel,'18 January 2027','Apply for Travel Funding');
}
const parse = html => parseCncfGrants(html,url,now);

test('CNCF registration and travel awards keep separate benefits, deadlines and program IDs', () => {
  const {records:[ticket,grant], issues}=parse(page());
  assert.deepEqual(issues,[]);
  assert.notEqual(ticket.targetId,grant.targetId);
  assert.equal(ticket.fields.fundingTier,'ticket');
  assert.equal(grant.fields.fundingTier,'major');
  assert.equal(ticket.fields.deadlineAt,'2027-02-05T22:59:00.000Z');
  assert.equal(grant.fields.deadlineAt,'2027-01-18T22:59:00.000Z');
  assert.match(grant.fields.payment,/after attendance/);
  assert.equal(grant.fields.baseStatus,'open');
});

test('changed caps and dates publish and other policy changes trigger a new policy digest', () => {
  const initial=parse(page());
  const changed=parse(page().replace('Economy airfare or train tickets','Economy airfare or train tickets (up to €600)').replace('18 January','12 January'));
  const grant=changed.records[1].fields;
  assert.match(grant.coverage,/€600/);
  assert.equal(grant.fundingTier,'partial');
  assert.equal(grant.deadline,'2027-01-12');
  assert.equal(changed.policyDigest,initial.policyDigest);
  assert.notEqual(parse(page().replace('Bring government-issued','A new local-residency restriction applies. Bring government-issued')).policyDigest,initial.policyDigest);
});

test('missing coverage, ambiguous dates and unrecognized payment terms each require review', () => {
  for (const html of [page().replace('<li>Economy airfare or train tickets</li>','<li>Flights only if explicitly pre-approved</li>'),
    page().replace('made after the event','made subject to unpublished conditions'),page().replace('18 January','31 February')]) {
    const {records:[ticket,grant]}=parse(html);
    assert.equal(ticket.fields.baseStatus,'open');
    assert.equal(grant.fields.baseStatus,'verify');
    assert.ok(grant.issues.length);
  }
  const missing=parse(page().replace('data-menu-slug="travel-funding"','data-menu-slug="moved"')).records[1];
  assert.equal(missing.fields.fundingTier,'unknown');
  assert.equal(missing.fields.deadline,null);
});

test('explicit closing, future opening and edition rollover cannot show active 2027 awards', () => {
  for (const [text,expected] of [['Applications are closed','closed'],['Applications are not yet open','watch']]) {
    assert.equal(parse(page().replace('Bring government-issued',text+'. Bring government-issued')).records[1].fields.baseStatus,expected);
  }
  assert.equal(parseCncfGrants(page(),url,new Date('2027-01-19')).records[1].fields.baseStatus,'closed');
  assert.throws(()=>parse(page().replace('2027-03-15','2028-03-15')),/edition/);
});
