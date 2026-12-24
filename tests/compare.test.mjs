import test from 'node:test';
import assert from 'node:assert/strict';
import { blindCode, localImage, orderedSamples, publicLabel, selectPair } from '../dist/compare.js';
test('blind ordering preserves IDs and appends unmatched samples exactly once', () => {
  const a={id:'a'}, b={id:'b'}, c={id:'c'}, samples=[a,b,c], blindOrder=['missing','b','b','a'];
  assert.deepEqual(orderedSamples({samples,blindOrder}), [b,a,c]);
  assert.deepEqual(orderedSamples({samples,blindOrder:[]}),samples);
  assert.deepEqual(samples,[a,b,c]); assert.deepEqual(blindOrder,['missing','b','b','a']);
});
test('hidden labels never interpolate model names, filenames, or metadata', () => {
  const test={model:'Secret Brand',name:'unsafe<name>',notes:'notes',prompt:'prompt'};
  assert.equal(publicLabel(test,2,false),'作品 C');
  assert.equal(publicLabel(test,2,true),'C · Secret Brand / unsafe<name>');
  assert.equal(publicLabel({},27,true),'作品 AB'); assert.equal(blindCode(25),'Z'); assert.equal(blindCode(26),'AA');
});
test('source gate only accepts raster data payloads; no network or active SVG', () => {
  const raster='data:image/webp;base64,Zm9v'; assert.equal(localImage(raster),raster);
  for(const s of ['https://example.test/p.png','//example.test/p','javascript:alert(1)','data:image/svg+xml;base64,PHN2Zw==','data:text/html;base64,SGV5','pic.png','',null]) assert.equal(localImage(s),'');
});
test('changing either selection cannot accidentally compare a work with itself', () => {
  const original=[1,2]; assert.deepEqual(selectPair(original,0,2,3),[2,1]);
  assert.deepEqual(selectPair(original,1,0,3),[1,0]); assert.deepEqual(selectPair(original,0,3,3),[1,2]);
  assert.deepEqual(original,[1,2]);
});

// Tiny no-network DOM harness; exercises mount/event wiring without browser dependencies.
// It deliberately does not emulate image decoding, layout, focus or pointer capture.
import { mount } from '../dist/compare.js';
class FixtureNode {
  constructor(tag) {
    this.tag=tag;this.children=[];this.attrs={};this.listeners={};this.dataset={};this.style={};this.textContent='';
    this.classList={add:(...xs)=>{this.className=((this.className||'')+' '+xs.join(' ')).trim();},toggle:()=>{}};
  }
  append(...children){this.children.push(...children);}
  replaceChildren(...children){this.children=[...children];}
  setAttribute(k,v){this.attrs[k]=String(v);}
  getAttribute(k){return k==='src'?this.src:this.attrs[k];}
  addEventListener(k,f){(this.listeners[k]??=[]).push(f);}
  fire(k){(this.listeners[k]||[]).forEach(f=>f({target:this}));}
  all(pred){return [this,...this.children.flatMap(x=>x.all(()=>true))].filter(pred);}
  querySelectorAll(tag){return this.all(x=>x.tag===tag);}
}
test('anonymous inspector mount and controls wire selection, wipe, zoom, reference and navigation',t=>{
  const saved=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:tag=>new FixtureNode(tag)}});
  t.after(()=>{if(saved)Object.defineProperty(globalThis,'document',saved);else delete globalThis.document;});
  const root=new FixtureNode('main');const dataUrl='data:image/png;base64,Zg==';
  const project={id:'project',prompt:'SECRET shared prompt',samples:[{id:'a',name:'SECRET file A',model:'SECRET model A',prompt:'SECRET prompt A',dataUrl},{id:'b',name:'SECRET file B',dataUrl}],refs:[{name:'SECRET ref',dataUrl}],blindOrder:['b','a'],revealed:false};
  let nav; const ctx={store:{get:()=>({activeId:'project',projects:[project]})},navigate:key=>{nav=key;}};
  mount(root,ctx);
  const text=()=>root.all(()=>true).map(n=>[n.textContent,n.alt,n.title,...Object.values(n.attrs)].join(' ')).join('\n');
  const get=n=>root.all(x=>x.tag==='button'&&x.textContent===n)[0];
  assert(!text().includes('SECRET'));assert.equal(root.all(x=>x.tag==='select').length,2);
  const sels=root.querySelectorAll('select');sels[0].value='1';sels[0].fire('change');assert.equal(sels[1].value,'0');
  root.all(n=>n.attrs['aria-label']==='同步放大')[0].fire('click');
  for(const img of root.all(n=>n.tag==='img'&&n.alt.startsWith('作品')))assert.match(img.style.transform,/scale\(1\.25\)/);
  get('叠图滑杆').fire('click');const slider=root.all(n=>n.type==='range')[0];slider.value='22';slider.fire('input');
  assert.equal(root.all(n=>n.style.clipPath)[0].style.clipPath,'inset(0 78% 0 0)');
  root.all(n=>n.attrs['aria-label']==='展开或收起 参考 01')[0].fire('click');
  assert(root.all(n=>n.className==='ab-cmp-refpreview'&&n.hidden===false).length===1);
  get('进入盲评').fire('click');assert.equal(nav,'blind');
  project.revealed=true;mount(root,ctx);assert(text().includes('SECRET model A'));assert(text().includes('SECRET prompt A'));
  get('查看评测报告').fire('click');assert.equal(nav,'report');
  project.samples.pop();mount(root,ctx);assert.equal(get('叠图滑杆').disabled,true);
  project.samples.pop();mount(root,ctx);get('去素材库').fire('click');assert.equal(nav,'library');
});
