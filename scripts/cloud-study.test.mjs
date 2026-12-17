import {test} from 'bun:test';
import assert from 'node:assert/strict';
import {withoutCloudStudy} from '../src/scripts/cloud-study.ts';

const base='https://earthlight.maxvyshniakov.com/';
test('the public address drops every cloud study and keeps the rest of the scene',()=>{
  for(const study of ['photo','modis','global','plates'])
    assert.equal(withoutCloudStudy(`${base}?cloudStudy=${study}`).href,base);
  assert.equal(withoutCloudStudy(`${base}?studyView=day`).href,base);
  const url=withoutCloudStudy(`${base}?cloudStudy=global&cloudStudyView=quality&epoch=2026-09-22T11%3A20%3A00Z&lens=2.9&motion=0#hud`);
  assert.deepEqual([...url.searchParams],[['epoch','2026-09-22T11:20:00Z'],['lens','2.9'],['motion','0']]);
  assert.equal(url.hash,'#hud');
});
test('an address without a study is left alone',()=>{
  assert.equal(withoutCloudStudy(base),null);
  assert.equal(withoutCloudStudy(`${base}?t=45&cloudShape=texture&clouds=balanced`),null);
});
