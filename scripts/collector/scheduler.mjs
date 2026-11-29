import {access} from 'node:fs/promises';
import {readConfig,readJSON,STATE_PATH,SNAPSHOT_PATH,runCollection} from './run.mjs';
export function createScheduler({collect=runCollection,intervalHours=24,automatic=true}={}) {
  let timer=null,inFlight=null,stopped=false;
  const runtime={enabled:true,mode:automatic?'timer':'external',running:false,intervalHours,nextRunAt:null,progress:null,lastError:null};
  function schedule(at){clearTimeout(timer);if(stopped || !automatic)return;runtime.nextRunAt=new Date(at).toISOString();timer=setTimeout(()=>{trigger().catch(()=>{});},Math.max(0,at-Date.now()));}
  async function trigger(){if(inFlight)return inFlight;runtime.running=true;runtime.lastError=null;runtime.nextRunAt=null;
    inFlight=(async()=>{try{return await collect({onProgress:p=>{runtime.progress=p;}});}catch(error){runtime.lastError=error.message;throw error;}finally{runtime.running=false;inFlight=null;runtime.progress=null;schedule(Date.now()+intervalHours*3600000);}})();return inFlight;
  }
  return {runtime,trigger,start(lastFinished){stopped=false;runtime.enabled=true;const next=lastFinished?Date.parse(lastFinished)+intervalHours*3600000:Date.now();schedule(Number.isFinite(next)?Math.max(Date.now(),next):Date.now());},stop(){stopped=true;runtime.enabled=false;runtime.nextRunAt=null;clearTimeout(timer);},get promise(){return inFlight;}};
}
export async function localScheduler({external=false,store=null}={}){
  const config=await readConfig();
  const scheduler=createScheduler({intervalHours:config.intervalHours,automatic:!external,collect:options=>runCollection({...options,store})});
  if(external)return scheduler;
  const state=await readJSON(STATE_PATH,{});
  const snapshotExists=await access(SNAPSHOT_PATH).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;});
  scheduler.start(snapshotExists && state.lastRun?.finishedAt);
  return scheduler;
}
