import {localScheduler} from './collector/scheduler.mjs';
const scheduler=await localScheduler();
console.log(`Collector enabled every ${scheduler.runtime.intervalHours} hours while this process runs. Next: ${scheduler.runtime.nextRunAt}`);
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,async()=>{scheduler.stop();await scheduler.promise?.catch(()=>{});process.exit(0);});
