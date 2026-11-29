import {parseArgs} from 'node:util';
import {runCollection} from './collector/run.mjs';

try {
  const {values}=parseArgs({options:{'static-dir':{type:'string'}}});
  const result=await runCollection({
    staticDir:values['static-dir'],
    onProgress({completed,total}) {
      if(completed && completed%10===0) console.log(`Checked ${completed}/${total} sources`);
    }
  });
  console.log(JSON.stringify(result,null,2));
  if(result.status==='failed')process.exitCode=1;
} catch(error) {
  console.error(error.message);
  process.exitCode=1;
}
