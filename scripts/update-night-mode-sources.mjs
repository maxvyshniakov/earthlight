// Refresh scripts/fixtures/night-mode-sources.json after deliberate shader
// changes have been GPU- and visually-verified (see scripts/night-mode.test.mjs).
import {createHash} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {NIGHT_MODES} from '../src/scripts/physical-night.ts';
import {sceneShadersFor,vertexSource} from '../src/scripts/scene-shader.ts';
import {temporalShadersFor} from '../src/scripts/cloud-temporal.ts';
import {CatalogStars} from '../src/scripts/catalog-stars.ts';
import {CameraFinish} from '../src/scripts/camera-finish.ts';
import {MoonSurface} from '../src/scripts/moon-surface.ts';
import {CloudLightingAtlas} from '../src/scripts/cloud-lighting.ts';
import {OceanField} from '../src/scripts/ocean-prototype.ts';

const sha=source=>createHash('sha256').update(source).digest('hex');
const output={};
for(const mode of NIGHT_MODES){
  const all={};
  const batch=prefix=>({add:(name,vertex,fragment)=>{all[`${prefix}${name}:vertex`]=vertex;all[`${prefix}${name}:fragment`]=fragment;return name;}});
  const scene=sceneShadersFor(mode);
  all['scene.vertexSource']=vertexSource;
  for(const key of ['fragmentSource','sourceTransmissionFragment','volumeFragment','halfCloudFragment','halfCloudVolumeFragment'])all[`scene.${key}`]=scene[key];
  const temporal=temporalShadersFor(mode);
  for(const key of ['temporalCloudMain','temporalResolveFragment','temporalCompositeShader'])all[`temporal.${key}`]=temporal[key];
  CatalogStars.prepare(batch(''),mode);
  CameraFinish.prepare(batch(''),mode);
  for(const state of [false,true])for(const lod of [false,true])MoonSurface.prepare(batch(`moon ${state} ${lod} `),state,lod,mode);
  CloudLightingAtlas.prepare(batch(''),'',mode);
  for(const kind of ['field','regions','advected'])OceanField.prepare(batch(`ocean ${kind} `),kind,mode);
  output[mode]=Object.fromEntries(Object.keys(all).sort().map(key=>[key,sha(all[key])]));
}
const target=new URL('./fixtures/night-mode-sources.json',import.meta.url);
writeFileSync(target,JSON.stringify(output,null,2)+'\n');
console.log('Updated',target.pathname);
