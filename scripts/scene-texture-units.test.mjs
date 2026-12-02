import {test} from 'bun:test';
import assert from 'node:assert/strict';
import {SCENE_PASS_UNITS,SCENE_UNITS} from '../src/scripts/scene-texture-units.ts';

test('every scene pass uses distinct texture units within WebGL 16-unit minimum',()=>{
  for(const [pass,units] of Object.entries(SCENE_PASS_UNITS)){
    const seen=new Map();
    for(const [sampler,unit] of Object.entries(units)){
      assert.ok(Number.isInteger(unit)&&unit>=0&&unit<16,`${pass}.${sampler} out of range: ${unit}`);
      assert.equal(seen.has(unit),false,`${pass}: unit ${unit} shared by ${seen.get(unit)} and ${sampler}`);
      seen.set(unit,sampler);
    }
  }
  assert.equal(SCENE_UNITS.worldCloudLighting,SCENE_UNITS.auroraMap,'world cloud lighting reuses aurora slot while aurora is unbound');
  assert.notEqual(SCENE_UNITS.worldCloudLighting,SCENE_UNITS.terrainTileAtlas,'world cloud lighting must not collide with terrain tiles');
});
