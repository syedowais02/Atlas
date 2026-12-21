import {setTimeout as delay} from 'node:timers/promises';
import {httpsURL} from './adapters.mjs';

export function createClient(config,fetcher=fetch) {
  const hostTails=new Map();
  async function pace(url) {
    const host=new URL(url).host,prior=hostTails.get(host)||Promise.resolve();
    let release;const gate=new Promise(resolve=>{release=resolve;});hostTails.set(host,gate);
    await prior;await delay(config.perHostDelayMs);release();
  }
  return async function get(url,previous={},accept='application/json,text/html;q=0.9,*/*;q=0.5') {
    if(!httpsURL(url))throw new Error('Only public HTTPS source URLs are supported.');
    for(let attempt=0;attempt<2;attempt++){
      await pace(url);let response;
      try {
        response=await fetcher(url,{headers:{'User-Agent':'SpeakerAtlas/1.0 (conference CFP research)','Accept':accept,'Accept-Language':'en',...(previous.etag?{'If-None-Match':previous.etag}:{}),...(previous.lastModified?{'If-Modified-Since':previous.lastModified}:{})},signal:AbortSignal.timeout(config.requestTimeoutMs)});
        if(!httpsURL(response.url||url))throw new Error('Source redirected away from HTTPS.');
        if(response.status===304)return {notModified:true,etag:previous.etag,lastModified:previous.lastModified};
        if((response.status===429||response.status>=500)&&attempt===0){const seconds=Number(response.headers.get('retry-after'));await response.body?.cancel();if(seconds>30)throw new Error('Source requested a later retry; deferred until the next run.');await delay(Number.isFinite(seconds)&&seconds>0?seconds*1000:1000);continue;}
        if(!response.ok)throw new Error(`HTTP ${response.status}; previous data retained.`);
        const contentLength=Number(response.headers.get('content-length'));if(contentLength>config.maxResponseBytes){await response.body?.cancel();throw new Error('Source exceeds the response-size limit.');}
        const reader=response.body.getReader();let size=0;const chunks=[];
        try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>config.maxResponseBytes){await reader.cancel();throw new Error('Source exceeds the response-size limit.');}chunks.push(value);}}finally{reader.releaseLock();}
        return {body:Buffer.concat(chunks).toString('utf8'),etag:response.headers.get('etag'),lastModified:response.headers.get('last-modified')};
      } catch(error) {
        if(attempt===0&&['TimeoutError','TypeError'].includes(error.name)){await delay(1000);continue;}
        throw error;
      }
    }
    throw new Error('Source request failed after retry.');
  };
}

export async function parallelMap(items,limit,work) {
  let next=0;const results=new Array(items.length);
  await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{while(next<items.length){const index=next++;results[index]=await work(items[index],index);}}));
  return results;
}
