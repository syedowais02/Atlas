import assert from 'node:assert/strict';
import {browse} from '../dist/directory.js';
const paths = ['/','/app.js','/model.js','/directory.js','/sync-ui.js','/style.css','/data.json','/api/status'];
const responses = await Promise.all(paths.map(async path => {
  const response = await fetch('http://127.0.0.1:4187'+path);
  assert.equal(response.status,200,path);
  return response.text();
}));
const html = responses[0];
const ids = [...html.matchAll(/id="([^"]+)"/g)].map(match=>match[1]);
assert.equal(new Set(ids).size,ids.length);
const data = JSON.parse(responses[paths.indexOf('/data.json')]);
const status = JSON.parse(responses[paths.indexOf('/api/status')]);
assert.equal(status.runtime.enabled,true);
console.log(JSON.stringify({assets:paths.length,events:browse(data.opportunities,{view:'events'}).length,openCalls:browse(data.opportunities,{view:'calls'}).length,cncfIndia:browse(data.opportunities,{view:'events',family:'cncf',region:'india'}).map(row=>row.event)}));
