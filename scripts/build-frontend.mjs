import {cp, mkdir, readdir} from 'node:fs/promises';
const source = new URL('../dist/', import.meta.url);
const output = new URL('../web/', import.meta.url);
await mkdir(output, {recursive:true});
// Keep the checkout's research snapshot out of the Vercel output.
for (const name of await readdir(source)) {
  if (name !== 'data.json' && !name.endsWith('.tmp')) {
    await cp(new URL(name,source),new URL(name,output),{recursive:true});
  }
}
