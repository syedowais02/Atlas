import test from 'node:test';
import assert from 'node:assert/strict';
import {parseGrantDirectory} from './collector/grant-discovery.mjs';

const url = 'https://www.icann.org/fellowshipprogram';
const now = new Date('2026-11-29T00:00:00Z');
const headings = ['ICANN Meeting','ICANN Region','Meeting Dates','Opening of application round','Closing of application round','Announcement of selected Fellows'];
const round = ['ICANN90 Annual General Meeting in Adelaide, Australia','Asia Pacific/Oceania','30 Oct–4 Nov 2027','22 March 2027 at 23:59 UTC','22 April 2027 at 23:59 UTC','28 June 2027 at 23:59 UTC'];
function schedule(rows, open = '') {
  return '<table><tr>'+headings.map(s=>'<th>'+s+'</th>').join('')+'</tr>'+
    rows.map(row=>'<tr>'+row.map(s=>'<td>'+s+'</td>').join('')+'</tr>').join('')+'</table>'+
    '<h3><a id="status"></a>Current Program Status</h3><p>'+open+'</p>';
}

test('discovers new numbered ICANN fellowships and preserves existing identities', () => {
  const rows = [
    round,
    ['ICANN89 Policy Forum in Vancouver, Canada *','North America','14–17 June 2027','5 November 2026 at 23:59 UTC','5 December 2026 at 23:59 UTC',''],
    ['ICANN91 Community Forum in Bengaluru, India','Asia','3–8 March 2028','21 July 2027','22 August 2027',''],
    ['ICANN71 Community Forum in London, UK','Europe','14–17 June 2021','4 April 2020','Closed',''],
    ['ICANN92 Virtual Policy Forum','', '14–17 June 2028','','','']
  ];
  const {records} = parseGrantDirectory(schedule(rows),url,now);
  assert.equal(records.length,3);
  const [current,alumni,newEdition] = records;
  assert.deepEqual([current.fields.start,current.fields.end,current.fields.deadlineAt],['2027-10-30','2027-11-04','2027-04-22T23:59:00.000Z']);
  assert.equal(current.targetId,'icann90-fellowship-funding');
  assert.equal(current.fields.baseStatus,'watch');
  assert.equal(alumni.fields.place,'Vancouver, Canada');
  assert.equal(alumni.fields.baseStatus,'restricted');
  assert.equal(newEdition.targetId,undefined);
  assert.equal(newEdition.grantKey,'icann-91-fellowship');
  assert.equal(newEdition.fields.region,'india');
  assert.equal(newEdition.fields.deadlineAt,null);
  assert.equal(newEdition.fields.fundingTier,undefined);
});

test('only an explicit matching organizer announcement marks an active window open', () => {
  const during = new Date('2027-03-25T10:00:00Z');
  const status = (announcement, at) => parseGrantDirectory(schedule([round],announcement),url,at).records[0].fields.baseStatus;
  assert.equal(status('The Fellowship application round for ICANN91 Community Forum is now open.',during),'verify');
  const match = 'The Fellowship application round for ICANN90 Annual General Meeting is now open.';
  assert.equal(status(match,during),'open');
  assert.equal(status(match,new Date('2027-04-22T23:59:00Z')),'closed');
  assert.equal(status(match,new Date('2027-03-22T12:00:00Z')),'watch');
  const closed = [...round]; closed[4] = 'Closed';
  assert.equal(parseGrantDirectory(schedule([closed],match),url,during).records[0].fields.baseStatus,'closed');
});

test('page and date layout changes fail visibly without producing unverified grants', () => {
  assert.throws(()=>parseGrantDirectory('<h1>Try again later</h1>',url,now),/layout/);
  const incomplete = [...round]; incomplete[4] = 'Applications subject to availability';
  assert.throws(()=>parseGrantDirectory(schedule([incomplete]),url,now),/application window/);
  assert.throws(()=>parseGrantDirectory(schedule([round,round]),url,now),/Conflicting/);
});

test('funding and eligibility policy changes are detected separately from schedule edits', () => {
  const about = '<h3><a id="about"></a>About</h3><p>Travel assistance is offered.</p><h3>Apply</h3>';
  const snapshot = statement=>parseGrantDirectory(statement+schedule([round]),url,now);
  const before = snapshot(about), after = snapshot(about.replace('offered','capped'));
  assert.equal(before.digest,after.digest);
  assert.notEqual(before.policyDigest,after.policyDigest);
});
