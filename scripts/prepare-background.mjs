import {readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {dirname,resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';

/** Writes the package's offline background set, assets/background, from the
 * committed manifest. It needs only those files, not the whole release;
 * `assets:prepare` makes a new manifest when the scene data changes. */
export async function prepareBackground(root) {
 const source=join(root,'public/media/earthlight'),destination=join(root,'assets/background');
 const manifest=JSON.parse(await readFile(join(root,'assets-manifest.json'),'utf8'));
 const files=new Map(manifest.files.map(file=>[file.path,file]));
 // Notices and documentation are maintained in Git, not in the release.
 const notices=manifest.files.map(file=>file.path).filter(path=>/\.(md|txt)$/.test(path));
 await rm(destination,{recursive:true,force:true});
 let total=0;
 for(const path of [...manifest.background,...notices]){
  const bytes=await readFile(join(source,path)).catch(error=>{
   if(error.code==='ENOENT')throw Error(`Missing background asset: ${path}. Run bun run assets first.`);
   throw error;
  });
  if(!notices.includes(path)){
   if(createHash('sha256').update(bytes).digest('hex')!==files.get(path)?.sha256)throw Error(`Background asset differs from the manifest: ${path}. Run bun run assets, or assets:prepare for a new release.`);
   total+=bytes.length;
  }
  await mkdir(dirname(join(destination,path)),{recursive:true});await writeFile(join(destination,path),bytes);
 }
 return total;
}

if(import.meta.main){
 const total=await prepareBackground(resolve(dirname(fileURLToPath(import.meta.url)),'..'));
 console.log(`Background package files: ${total} bytes.`);
}
