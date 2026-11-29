import assert from 'node:assert/strict';
import test from 'node:test';
import {createScheduler} from './collector/scheduler.mjs';
import {supabaseStore} from './collector/supabase.mjs';

test('external refresh waits for a request and leaves the next trigger to cron',async()=>{
  let finish,calls=0;
  const scheduler=createScheduler({automatic:false,collect:()=>{calls++;return new Promise(resolve=>{finish=resolve;});}});
  scheduler.start();
  assert.equal(calls,0);
  assert.equal(scheduler.runtime.nextRunAt,null);
  const first=scheduler.trigger(),second=scheduler.trigger();
  assert.equal(calls,1);
  finish({status:'succeeded'});
  await Promise.all([first,second]);
  assert.equal(scheduler.runtime.intervalHours,24);
  assert.equal(scheduler.runtime.nextRunAt,null);
  scheduler.stop();
});

test('database mode keeps the published state and directory in one version',async()=>{
  let current=null,reads=0;
  const api=async(url,options)=>{
    assert.equal(options.headers.apikey,'test-key');
    assert.equal(options.redirect,'error');
    const params=url.searchParams;
    if(options.method==='POST' || options.method==='PATCH'){
      if(options.method==='POST' && current)return Response.json({}, {status:409});
      if(options.method==='PATCH' && params.get('version')!=='eq.'+current?.version)return Response.json([]);
      current=JSON.parse(options.body);
      return Response.json([{version:current.version}]);
    }
    if(!current)return Response.json([]);
    const select=params.get('select');
    if(select==='version,directory')reads++;
    return Response.json([Object.fromEntries(select.split(',').map(field=>[field,current[field]]))]);
  };
  const connect=()=>supabaseStore('https://atlas.example','test-key',api);
  const writer=connect(),reader=connect();
  assert.equal(await reader.readDirectory(),null);
  await writer.publish(null,{sources:{a:1}},{edition:1});
  const saved=await reader.readCheckpoint();
  assert.deepEqual(saved.checkpoint,{sources:{a:1}});
  for(let i=0;i<2;i++)assert.deepEqual(await reader.readDirectory(),{edition:1});
  assert.equal(reads,1);
  await writer.publish(saved.version,{sources:{a:2}},{edition:2});
  await assert.rejects(reader.publish(saved.version,{sources:{}},{edition:0}),/newer snapshot/);
  await assert.rejects(reader.publish(null,{sources:{}},{edition:0}),/HTTP 409/);
  assert.deepEqual(await reader.readDirectory(),{edition:2});
  assert.equal(reads,2);
});
