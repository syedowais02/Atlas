import {randomUUID} from 'node:crypto';

export function supabaseStore(url,secret,fetcher=fetch) {
  if(!url && !secret)return null;
  if(!url || !secret)throw new Error('Set both SUPABASE_URL and SUPABASE_SECRET_KEY.');
  const origin=new URL(url);
  if(origin.protocol!=='https:' || origin.href!==origin.origin+'/')throw new Error('Use the HTTPS Supabase project origin.');
  const endpoint=new URL('/rest/v1/speaker_atlas_snapshot',origin);
  let cached=null;

  async function request(params,options={}) {
    const target=new URL(endpoint);
    target.search=new URLSearchParams(params);
    const response=await fetcher(target,{...options,redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{apikey:secret,...options.headers}});
    if(!response.ok)throw new Error('Supabase snapshot request failed (HTTP '+response.status+').');
    return response;
  }
  async function read(select) {
    const response=await request({id:'eq.1',select});
    const rows=await response.json();
    if(!Array.isArray(rows) || rows.length>1)throw new Error('Invalid Supabase snapshot response.');
    return rows[0] || null;
  }
  return {
    readCheckpoint:()=>read('version,checkpoint'),
    async lastRun(){return (await read('lastRun:directory->sync->lastRun'))?.lastRun || null;},
    async readDirectory(){
      const row=await read('version');
      if(!row)return null;
      if(cached?.version!==row.version)cached=await read('version,directory');
      return cached?.directory || null;
    },
    async publish(previousVersion,checkpoint,directory){
      const version=randomUUID();
      // A conditional update prevents an older overlapping process replacing a newer run.
      const params=previousVersion?{id:'eq.1',version:'eq.'+previousVersion,select:'version'}:{select:'version'};
      const response=await request(params,{method:previousVersion?'PATCH':'POST',
        headers:{'Content-Type':'application/json',Prefer:'return=representation'},
        body:JSON.stringify({id:1,version,checkpoint,directory})});
      const rows=await response.json();
      if(rows.length!==1 || rows[0].version!==version)throw new Error('Another refresh already published a newer snapshot.');
      cached={version,directory};
    }
  };
}
