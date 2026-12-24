import test from 'node:test';
import assert from 'node:assert/strict';
import {checkBatch,rasterMime,applyImport,removeEntry,IMPORT_LIMITS} from '../dist/library.js';
import {makeProject,createStore} from '../dist/store.js';
const bytes=(...args)=>Uint8Array.from(args.flatMap(v=>typeof v==='string'?[...v].map(c=>c.charCodeAt(0)):v));
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/FjoAAAAASUVORK5CYII=';
const asset=id=>({id,name:id+'.png',dataUrl:png});
test('sniffs all 5 raster types from content rather than filenames',()=>{
  const valid=[['image/png',bytes(137,'PNG',13,10,26,10)],['image/gif',bytes('GIF87a')],['image/jpeg',bytes(255,216,255)],['image/webp',bytes('RIFF',0,0,0,0,'WEBP')],['image/avif',bytes(0,0,0,24,'ftypmif1',0,0,0,0,'miafavif')]];
  for(const [mime,b] of valid)assert.equal(rasterMime(b),mime);
  for(const notImage of [bytes('<svg/>'),bytes('<html>'),bytes('RIFF',0,0,0,0,'WAVE'),bytes(0,0,0,16,'ftypmif1',0,0,0,0,'avif')])assert.equal(rasterMime(notImage),'');
});
test('atomic batch limits: count, empty, individual size, total bytes and project capacity',()=>{
  const f={size:1,name:'正常.png'};
  assert.doesNotThrow(()=>checkBatch(Array(12).fill(f),'samples',0));
  for(const [files,k,n] of [[[],'refs',0],[Array(13).fill(f),'refs',0],[[{...f,size:0}],'refs',0],[[{...f,size:IMPORT_LIMITS.file+1}],'samples',0],[Array(2).fill({...f,size:20*1024*1024}),'refs',0],[[f],'refs',IMPORT_LIMITS.refs]])assert.throws(()=>checkBatch(files,k,n));
});
test('add and remove candidates reset blind order, preserve other scores, and keep original data',()=>{
  const p=makeProject('两种光影');applyImport(p,'samples',[asset('a'),asset('b')],'GPT Image');
  p.ratings={a:{detail:4},b:{detail:3}};p.blindOrder=['b','a'];p.revealed=true;
  applyImport(p,'samples',[asset('c')],'Nano Banana');
  assert.deepEqual(p.blindOrder,[]);assert.equal(p.revealed,false);assert.equal(p.samples[2].dataUrl,png);assert.equal(p.samples[2].model,'Nano Banana');assert.equal(p.ratings.b.detail,3);
  p.blindOrder=['c','a','b'];p.revealed=true;
  assert.equal(removeEntry(p,'samples','a'),true);assert.deepEqual(p.ratings,{b:{detail:3}});assert.deepEqual(p.blindOrder,[]);assert.equal(p.revealed,false);
});
test('reference-only operations do not disturb an existing blind round',()=>{
  const p=makeProject();applyImport(p,'samples',[asset('a'),asset('b')],'自定义');
  p.blindOrder=['b','a'];p.revealed=true;applyImport(p,'refs',[asset('r')]);removeEntry(p,'refs','r');
  assert.deepEqual(p.blindOrder,['b','a']);assert.equal(p.revealed,true);
  assert.equal(removeEntry(p,'samples','missing'),false);assert.throws(()=>applyImport(p,'samples',[asset('c')],'  '));assert.equal(p.samples.length,2);
});
test('imports survive real store validation and failure leaves committed data intact',async()=>{
  const st=await createStore(),p=makeProject('测试');await st.update(s=>{s.projects.push(p);s.activeId=p.id;});
  await st.update(s=>applyImport(s.projects[0],'samples',[asset('one')],'GPT Image'));
  await assert.rejects(()=>st.update(s=>applyImport(s.projects[0],'samples',[{...asset('two'),dataUrl:'https://outside.invalid/x.png'}],'Nano Banana')));
  assert.equal(st.get().projects[0].samples.length,1);assert.equal(st.get().projects[0].samples[0].dataUrl,png);
});
