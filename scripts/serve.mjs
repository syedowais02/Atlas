import http from 'node:http';
import {createHash,timingSafeEqual} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {localScheduler} from './collector/scheduler.mjs';
import {readJSON,STATE_PATH,SNAPSHOT_PATH} from './collector/run.mjs';
import {supabaseStore} from './collector/supabase.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../dist');
const mime={'.html':'text/html','.js':'text/javascript','.json':'application/json','.css':'text/css','.svg':'image/svg+xml','.jpg':'image/jpeg'};
const hosted=process.env.RENDER==='true';
const store=supabaseStore(process.env.SUPABASE_URL,process.env.SUPABASE_SECRET_KEY);
const token=process.env.ATLAS_REFRESH_TOKEN;
if(store && !token)throw new Error('Set ATLAS_REFRESH_TOKEN for externally scheduled database refreshes.');
if(hosted && !store && !process.env.SPEAKER_ATLAS_DATA_DIR)throw new Error('Configure Supabase or set SPEAKER_ATLAS_DATA_DIR to a persistent Render disk.');
const digest=value=>createHash('sha256').update(value).digest();
const authorization=token?digest('Bearer '+token):null;
const host=hosted && process.env.SPEAKER_ATLAS_LOOPBACK_ONLY!=='true'?'0.0.0.0':'127.0.0.1';
const port=Number((hosted && process.env.PORT)||process.env.SPEAKER_ATLAS_PORT||4187);
if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('Invalid SPEAKER_ATLAS_PORT.');
const scheduler=process.argv.includes('--no-sync')?null:await localScheduler({external:!!token,store});
function json(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));}
function refresh(res){
  if(!scheduler){json(res,409,{error:'Collector disabled'});return;}
  const alreadyRunning=scheduler.runtime.running;
  scheduler.trigger().catch(error=>console.error('Collector:',error.message));
  json(res,202,{started:!alreadyRunning,running:true,statusUrl:'/api/status'});
}
const server=http.createServer(async(req,res)=>{
  try {
    const url=new URL(req.url,'http://127.0.0.1:'+port);
    if(url.pathname==='/health'){
      if(!['GET','HEAD'].includes(req.method)){json(res,405,{error:'GET or HEAD required'});return;}
      json(res,200,{status:'ok'});return;
    }
    if(url.pathname==='/api/refresh'){
      if(req.method!=='POST'){json(res,405,{error:'POST required'});return;}
      if(!authorization){json(res,403,{error:'External refresh is disabled'});return;}
      if(!timingSafeEqual(authorization,digest(req.headers.authorization || ''))){
        res.setHeader('WWW-Authenticate','Bearer');json(res,401,{error:'Invalid refresh token'});return;
      }
      refresh(res);return;
    }
    if(url.pathname==='/api/status'){
      if(req.method!=='GET'){json(res,405,{error:'GET required'});return;}
      const lastRun=store?await store.lastRun():(await readJSON(STATE_PATH,{})).lastRun;
      json(res,200,{runtime:{...scheduler?.runtime,enabled:!!scheduler,manualRefresh:!!scheduler && !hosted && !token},lastRun:lastRun||null});return;
    }
    if(url.pathname==='/api/sync'){
      if(hosted || token){json(res,403,{error:'Local manual refresh disabled.'});return;}
      if(req.method!=='POST'){json(res,405,{error:'POST required'});return;}
      const allowed=new Set(['127.0.0.1:'+port,'localhost:'+port]);
      if(!allowed.has(req.headers.host)||req.headers.origin&&!['http://127.0.0.1:'+port,'http://localhost:'+port].includes(req.headers.origin)||req.headers['sec-fetch-site']==='cross-site'){json(res,403,{error:'Local same-origin request required'});return;}
      refresh(res);return;
    }
    if(!['GET','HEAD'].includes(req.method)){json(res,405,{error:'Method not allowed'});return;}
    if(url.pathname==='/data.json' || url.pathname==='/api/events'){
      if(store){
        const directory=await store.readDirectory();
        if(!directory){res.setHeader('Retry-After','60');json(res,503,{error:'The first collection is pending.'});return;}
        json(res,200,directory);return;
      }
      let bytes;
      try{bytes=await fs.readFile(SNAPSHOT_PATH);}catch(error){
        if(error.code!=='ENOENT')throw error;
        res.setHeader('Retry-After','60');json(res,503,{error:'The first collection is pending.'});return;
      }
      res.writeHead(200,{'Content-Type':mime['.json']+'; charset=utf-8','Cache-Control':'no-store'});
      res.end(req.method==='HEAD'?undefined:bytes);return;
    }
    const file=path.resolve(root,'.'+decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname));
    if(!file.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}
    let bytes;try{bytes=await fs.readFile(file);}catch(error){if(['ENOENT','EISDIR'].includes(error.code)){res.writeHead(404);res.end('Not found');return;}throw error;}
    res.writeHead(200,{'Content-Type':(mime[path.extname(file)]||'application/octet-stream')+'; charset=utf-8','Cache-Control':path.extname(file)==='.json'?'no-store':'no-cache'});res.end(req.method==='HEAD'?undefined:bytes);
  } catch(error){json(res,500,{error:'Could not serve the local request.'});console.error(error.message);}
});
server.on('error',error=>{scheduler?.stop();console.error(error.message);process.exitCode=1;});
server.listen(port,host,()=>{console.log('Listening on '+host+':'+port);if(scheduler)console.log(scheduler.runtime.mode==='external'?'Waiting for authenticated refresh requests.':`Source checks every ${scheduler.runtime.intervalHours} hours. Next: ${scheduler.runtime.nextRunAt}`);});
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,async()=>{scheduler?.stop();server.close();await scheduler?.promise?.catch(()=>{});process.exit(0);});
