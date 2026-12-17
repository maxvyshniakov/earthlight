import {test} from 'bun:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {TEST_ASSETS,ciAssets} from './asset-sets.mjs';
import {downloadAsset} from './fetch-assets.mjs';

const manifest=JSON.parse(readFileSync(new URL('../assets-manifest.json',import.meta.url)));
test('CI takes the test and background files, not the release',()=>{
  const paths=ciAssets(manifest).map(file=>file.path);
  for(const path of [...TEST_ASSETS,...manifest.background])assert.ok(paths.includes(path),path);
  assert.equal(new Set(paths).size,paths.length);
  assert.ok(paths.length<manifest.files.length/20,`${paths.length} files`);
  assert.throws(()=>ciAssets({files:[],background:[]}),/Not in the asset manifest/);
});

const body=new TextEncoder().encode('tile'),file={path:'day-tiles/1.avif',bytes:body.length,sha256:createHash('sha256').update(body).digest('hex')};
function host(...answers){
  const urls=[];
  return {urls,options:{wait:async()=>{},request:async url=>{
    urls.push(url);const answer=answers.shift();
    if(answer instanceof Error)throw answer;
    return answer;
  }}};
}
test('a stalled, failing or truncated download is retried',async()=>{
  const {urls,options}=host(new DOMException('The operation timed out.','TimeoutError'),new Response('',{status:503}),new Response(body));
  assert.deepEqual(await downloadAsset('v1',file,options),body);
  assert.deepEqual(new Set(urls),new Set(['https://media.maxvyshniakov.com/earthlight/v1/day-tiles/1.avif']));
  assert.equal(urls.length,3);
  const short=host(new Response('ti'),new Response(body));
  assert.deepEqual(await downloadAsset('v1',file,short.options),body);
});
test('a download gives up after three attempts, and at once when the file is not published',async()=>{
  const stalled=host(...Array.from({length:4},()=>new Error('stalled')));
  await assert.rejects(downloadAsset('v1',file,stalled.options),/day-tiles\/1\.avif failed 3 times: stalled/);
  assert.equal(stalled.urls.length,3);
  const missing=host(new Response('',{status:404}));
  await assert.rejects(downloadAsset('v1',file,missing.options),/Asset unavailable \(404\)/);
  assert.equal(missing.urls.length,1);
});
