import fs from 'node:fs/promises';
import {parseGoWiki} from './go-wiki.mjs';
import {parseBangaloreNomination} from './adapters.mjs';
import {parseGrantDirectory} from './grant-discovery.mjs';
import {parseGrantTerms} from './grant-terms.mjs';
import {parseCncfGrants} from './cncf-grants.mjs';
import {collectOrganizers} from './organizer-pages.mjs';
import {directorySnapshot} from '../../dist/attendance.js';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {ADAPTER_VERSION,adapterFor,hash,httpsURL,parseConfsTech,parseDevopsdays,parseFossDirectory,parseSessionize,parsePretalx,parseFossEvent,parseMonitor,parseMadridCpp} from './adapters.mjs';
import {canonicalURL,composeData,publishedFields} from './merge.mjs';
import {createClient,parallelMap} from './http.mjs';

export const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const dataDir=process.env.SPEAKER_ATLAS_DATA_DIR;
export const STATE_PATH=path.join(dataDir || path.join(ROOT,'state'),'collector.json');
export const SNAPSHOT_PATH=path.join(dataDir || path.join(ROOT,'dist'),'data.json');
export async function readJSON(file,fallback) {try{return JSON.parse(await fs.readFile(file,'utf8'));}catch(error){if(error.code==='ENOENT')return fallback;throw new Error(`Cannot read ${path.basename(file)}: ${error.message}`);}}
export async function atomicJSON(file,value) {await fs.mkdir(path.dirname(file),{recursive:true});const temp=file+'.'+randomUUID()+'.tmp';try{await fs.writeFile(temp,JSON.stringify(value,null,2)+'\n');await fs.rename(temp,file);}finally{await fs.unlink(temp).catch(e=>{if(e.code!=='ENOENT')throw e;});}}
export async function readConfig() {
  const c=await readJSON(path.join(ROOT,'config/sources.json'),null);if(!c)throw new Error('Missing source configuration.');
  for(const [key,min,max] of [['intervalHours',0.25,168],['staleAfterHours',1,720],['requestTimeoutMs',1000,60000],['maxResponseBytes',1024,10485760],['concurrency',1,5],['perHostDelayMs',100,10000],['maxDetailSources',1,200],['maxNewDetailSources',0,50]])if(!Number.isFinite(c[key])||c[key]<min||c[key]>max)throw new Error(`Invalid ${key} in source configuration.`);
  return c;
}
async function lock() {
  const file=path.join(ROOT,'state/sync.lock');await fs.mkdir(path.dirname(file),{recursive:true});
  for(let attempt=0;attempt<2;attempt++){try{const fd=await fs.open(file,'wx');const owner={pid:process.pid,id:randomUUID()};await fd.writeFile(JSON.stringify(owner));await fd.close();return async()=>{const current=await readJSON(file,null);if(current?.id===owner.id)await fs.unlink(file);};}catch(error){if(error.code!=='EEXIST')throw error;const previous=await readJSON(file,null);let alive=true;if(previous?.pid){try{process.kill(previous.pid,0);}catch(e){if(e.code==='ESRCH')alive=false;}}if(alive)throw new Error('Another collector is already running.');await fs.unlink(file);}}
  throw new Error('Could not acquire collector lock.');
}
export async function refreshSource(descriptor,previous,get,at=new Date().toISOString()) {
  const base={...previous,...descriptor,lastAttempt:at,version:ADAPTER_VERSION,error:null};
  try {
    const sameParser=previous?.version===ADAPTER_VERSION && previous.adapter===descriptor.adapter;
    const dateSensitive=['icann-fellowships','grant-terms','cncf-grants'].includes(descriptor.adapter);
    const reuse=sameParser && previous.status==='ok' && !dateSensitive;
    const response=await get(descriptor.url,reuse?previous:{});
    if(response.notModified){if(!previous?.lastSuccess)throw new Error('Received 304 without a prior successful snapshot.');return {...base,status:'ok',lastSuccess:at};}
    let parsed;
    switch(descriptor.adapter){
      case 'icann-fellowships':parsed=parseGrantDirectory(response.body,descriptor.url,new Date(at));break;
      case 'grant-terms':parsed=parseGrantTerms(response.body,descriptor.url,new Date(at));break;
      case 'cncf-grants':parsed=parseCncfGrants(response.body,descriptor.url,new Date(at));break;
      case 'go-wiki':parsed=parseGoWiki(response.body,new Date(at));break;
      case 'confs-tech':parsed=parseConfsTech(response.body,descriptor.url,descriptor.topic,new Date(at));break;
      case 'devopsdays':parsed=parseDevopsdays(response.body,descriptor.url);break;
      case 'foss-directory':parsed=parseFossDirectory(response.body,descriptor.url);break;
      case 'sessionize':parsed=parseSessionize(response.body,descriptor.url);break;
      case 'foss-event':parsed=parseFossEvent(response.body,descriptor.url);break;
      case 'madrid-cpp':parsed=parseMadridCpp(response.body,descriptor.url);break;
      case 'bangalore-nomination':parsed=parseBangaloreNomination(response.body,descriptor.url);break;
      case 'pretalx':{
        // Public event metadata complements the CFP page; a missing API must not discard a readable CFP.
        const u=new URL(descriptor.url);const slug=u.pathname.split('/').filter(Boolean)[0];let metadata=null;
        try{const r=await get(u.origin+'/api/events/'+encodeURIComponent(slug)+'/');if(r.body)metadata=JSON.parse(r.body);}catch{}
        parsed=parsePretalx(response.body,descriptor.url,metadata);break;
      }
      default:parsed=parseMonitor(response.body,descriptor.url);
    }
    if(!Array.isArray(parsed.records))throw new Error('Parser did not return records.');
    const changed=!!previous?.digest&&previous.digest!==parsed.digest;
    const policyChanged=sameParser&&!!previous?.policyDigest&&previous.policyDigest!==parsed.policyDigest;
    const reviewRequired=!!previous?.reviewRequired||(descriptor.adapter==='monitor'&&changed)||policyChanged;
    return {...base,...parsed,records:parsed.records.map(r=>({...r,...(!r.targetId && descriptor.kind==='detail' && descriptor.targetIds?.length===1?{targetId:descriptor.targetIds[0]}:{})})),etag:response.etag||null,lastModified:response.lastModified||null,lastSuccess:at,status:'ok',reviewRequired,lastChanged:changed?at:previous?.lastChanged||null};
  } catch(error) {
    return {...base,status:'error',error:String(error.message).slice(0,260),records:previous?.records||[],lastSuccess:previous?.lastSuccess||null,issues:previous?.issues||[]};
  }
}
export function discoverySources(config,now) {
  const descriptors=[];const year=now.getUTCFullYear();
  const icann=config.discovery.icannFellowships;
  if(icann?.enabled)descriptors.push({id:'source-'+hash(canonicalURL(icann.url)).slice(0,16),label:'ICANN fellowship rounds',kind:'directory',adapter:'icann-fellowships',url:icann.url});
  if(config.discovery.goWiki?.enabled)descriptors.push({id:'go-wiki',label:'Go Wiki conferences',kind:'directory',adapter:'go-wiki',url:config.discovery.goWiki.url});
  if(config.discovery.confsTech?.enabled)for(const y of [year,year+1])for(const topic of config.discovery.confsTech.topics){if(!/^[a-z-]+$/.test(topic))throw new Error('Invalid directory topic.');descriptors.push({id:`confs-${y}-${topic}`,label:`confs.tech · ${topic} ${y}`,kind:'directory',adapter:'confs-tech',topic,url:`https://raw.githubusercontent.com/tech-conferences/conference-data/main/conferences/${y}/${topic}.json`});}
  if(config.discovery.devopsdays?.enabled)descriptors.push({id:'devopsdays-directory',label:'DevOpsDays upcoming events',kind:'directory',adapter:'devopsdays',url:config.discovery.devopsdays.url});
  if(config.discovery.fossUnited?.enabled)descriptors.push({id:'foss-directory',label:'FOSS United upcoming events',kind:'directory',adapter:'foss-directory',url:config.discovery.fossUnited.url});
  return descriptors;
}
function detailSources(curated,discovered,config,managed=new Set()) {
  const map=new Map();
  const directoryURL=config.discovery.icannFellowships?.enabled ? canonicalURL(config.discovery.icannFellowships.url) : null;
  const add=(row,isNew=false)=>{
    const parser=url=>{
      const adapter=adapterFor(url);
      return row.category!=='funding' && ['grant-terms','cncf-grants'].includes(adapter) ? 'monitor' : adapter;
    };
    const urls=[row.url,row.extra,...(row.sources||[])].filter(u=>httpsURL(u));
    const url=urls.find(u=>parser(u)!=='monitor')||row.url;
    if(!httpsURL(url))return;
    const adapter=parser(url);if((isNew||managed.has(row.id))&&adapter==='monitor')return;
    const normalized=canonicalURL(url);if(normalized===directoryURL)return;
    // GopherCon publishes its CFP news and its scholarship on the same homepage.
    const key=adapter==='grant-terms' && normalized==='https://gophercon.eu/' ? normalized+'|scholarship' : normalized;
    const existing=map.get(key);if(existing){existing.targetIds=[...new Set([...existing.targetIds,row.id])];return;}
    map.set(key,{id:'source-'+hash(key).slice(0,16),label:row.event,kind:'detail',adapter,url,targetIds:[row.id]});};
  for(const row of curated.opportunities)add(row);
  const knownCount=map.size;const known=[...map.values()].slice(0,config.maxDetailSources);const knownKeys=new Set(known.map(d=>canonicalURL(d.url)));map.clear();
  for(const row of discovered.opportunities.filter(r=>r.origin==='automatic'))add(row,true);
  const added=[...map.values()].filter(d=>!knownKeys.has(canonicalURL(d.url))).slice(0,config.maxNewDetailSources);
  return {descriptors:[...known,...added],deferred:knownCount-known.length+map.size-added.length};
}
export async function runCollection({onProgress=()=>{},now=new Date(),client,staticDir,store}={}) {
  const release=await lock();
  try {
    const config=await readConfig();const get=client||createClient(config);
    const saved=store?await store.readCheckpoint():null;
    const empty={schemaVersion:1,sources:{},catalog:{},changes:[]};
    const state=store?(saved?.checkpoint || empty):await readJSON(STATE_PATH,empty);
    if(!store && !state.published){const prior=await readJSON(SNAPSHOT_PATH,null);if(prior?.opportunities)state.published=publishedFields(prior);}
    const {buildCuratedData}=await import('../build-data.mjs');const curated=buildCuratedData();const startedAt=now.toISOString();
    state.lastRun={startedAt,finishedAt:null,status:'running',successful:0,failed:0};
    if(!store)await atomicJSON(STATE_PATH,state);
    let completed=0,total=0;const touched=[];
    const run=async descriptors=>{total+=descriptors.length;onProgress({completed,total});await parallelMap(descriptors,config.concurrency,async descriptor=>{const snapshot=await refreshSource(descriptor,state.sources[descriptor.id],get);state.sources[descriptor.id]=snapshot;touched.push(descriptor.id);completed++;onProgress({completed,total,source:descriptor.label,status:snapshot.status});});};
    const directories=discoverySources(config,now);
    for(const source of directories) {
      if(source.adapter==='icann-fellowships')source.targetIds=curated.opportunities.filter(row=>row.category==='funding'&&canonicalURL(row.url)===canonicalURL(source.url)).map(row=>row.id);
    }
    await run(directories);
    const organizers=await collectOrganizers(config.discovery.organizers||[],get,state.sources,config,new Date());
    for(const [id,source] of Object.entries(state.sources))if(source.kind==='organizer' && !organizers[id])delete state.sources[id];
    Object.assign(state.sources,organizers);
    touched.push(...Object.keys(organizers));
    completed+=Object.keys(organizers).length;total+=Object.keys(organizers).length;onProgress({completed,total});
    const discovered=composeData(curated,state,config,now);
    const managed=new Set(discovered.opportunities.filter(r=>r.sync.sources.some(s=>s.kind==='organizer' || s.id.startsWith('organizer-'))).map(r=>r.id));
    // Retire old generic monitors when a dedicated organizer adapter owns the row.
    for(const [id,s] of Object.entries(state.sources)){
      if(s.adapter==='monitor' && s.targetIds?.length && s.targetIds.every(key=>managed.has(key)))delete state.sources[id];
    }
    const details=detailSources(curated,discovered,config,managed);await run(details.descriptors);
    const finishedAt=new Date().toISOString();const failed=touched.filter(id=>state.sources[id].status==='error').length;
    state.lastRun={startedAt,finishedAt,status:failed===touched.length?'failed':failed?'partial':'succeeded',successful:touched.length-failed,failed,total:touched.length,deferred:details.deferred};
    const output=composeData(curated,state,config,new Date(finishedAt));state.catalog=Object.fromEntries(output.opportunities.filter(r=>r.origin==='automatic').map(r=>[r.id,r]));state.changes=output.sync.changes;state.published=publishedFields(output);
    // Preserve snapshots first; data.json is always swapped atomically for readers.
    const directory = directorySnapshot(output);
    const localFile=SNAPSHOT_PATH;
    if(store)await store.publish(saved?.version,state,directory);
    else {await atomicJSON(STATE_PATH,state);await atomicJSON(localFile,directory);}
    if(staticDir && state.lastRun.status!=='failed'){
      const publicFile=path.resolve(staticDir,'data.json');
      if(publicFile!==localFile)await atomicJSON(publicFile,directory);
    }
    return {...state.lastRun,opportunities:directory.opportunities.length,automatic:directory.opportunities.filter(r=>r.origin==='automatic').length,errors:touched.filter(id=>state.sources[id].status==='error').map(id=>({source:state.sources[id].label,error:state.sources[id].error}))};
  } finally {await release();}
}
