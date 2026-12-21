import test from 'node:test';
import assert from 'node:assert/strict';
import {parseOrganizer} from './collector/organizer-pages.mjs';
import {browse, eventDate} from '../dist/directory.js';

test('a month-only India edition survives month filtering without borrowing last year’s CFP',()=>{
  const url='https://www.apidays.global/events/india';
  const html='<h1>apidays India</h1><div class="w-embed">August 2027 • Bengaluru, India</div><a href="https://confengine.com/conferences/apidays-india-2026">Apply to speak</a>';
  const result=parseOrganizer(html,{adapter:'apidays-city',url,context:{name:'apidays India',year:'2027'}},'2026-12-21');
  const row={...result.records[0].fields,category:'talk',url};
  assert.equal(eventDate(row),'August 2027');
  assert.equal(row.start,null);
  assert.equal(row.baseStatus,'watch');
  assert.equal(result.children.length,0);
  assert.equal(browse([row],{view:'events',month:'2027-08'}, {},new Date('2026-12-21')).length,1);
});

test('the C++Now submission portal closes an edition after its published deadline',()=>{
  const job={adapter:'cppnow-portal',url:'https://speak.cppnow.org/'};
  const html='<h1>C++Now 2027 - Submissions Portal</h1><p>You can submit new proposals. The deadline for submissions is February 1, 2027.</p><a href="/login">Log in</a>';
  assert.equal(parseOrganizer(html,job,'2026-12-21').records[0].fields.baseStatus,'open');
  assert.equal(parseOrganizer(html,job,'2027-02-03').records[0].fields.baseStatus,'closed');
});
