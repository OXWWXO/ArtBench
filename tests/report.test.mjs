import test from 'node:test';
import assert from 'node:assert/strict';
import {DIMENSIONS} from '../dist/store.js';
import {mount,blindLetter,buildReport,reportCSV,reportHTML,reportJSON,safeImage} from '../dist/report.js';
const all=(x)=>Object.fromEntries(DIMENSIONS.map(d=>[d.id,x]));
const samples=['s1','s2','s3','s4','s5'].map((id,i)=>({id,name:'SecretFile'+i+'.png',model:(i===4?'SecondModel':'SecretModel'),prompt:'SecretPrompt',notes:'SecretSampleNote',dataUrl:''}));
const project=()=>({title:'SecretTitle',prompt:'SecretPrompt',notes:'SecretProjectNote',refs:[{id:'r',name:'SecretRef'}],samples,
  blindOrder:['s2','s4','s3','s1','s5'],ratings:{s1:all(5),s2:{...all(5),notes:'SecretRatingNote'},s3:all(3),s4:{composition:1},s5:{}},revealed:false});
test('letter labels agree with A/B blind order beyond Z',()=>{
 assert.deepEqual([0,1,25,26,27,51,52,701,702,-1].map(blindLetter),['A','B','Z','AA','AB','AZ','BA','ZZ','AAA','—']);
});
test('competition ties, missing values, dimension denominators, model denominators',()=>{
 const p=project(); p.revealed=true;
 const r=buildReport(p);
 assert.deepEqual(r.totals,{samples:5,complete:3,partial:1,untouched:1});
 assert.deepEqual(r.rows.map(x=>[x.alias,x.rank,x.mean]),[['A',1,5],['B',null,null],['C',3,3],['D',1,5],['E',null,null]]);
 assert.deepEqual(r.dimensions.map(d=>[d.id,d.n,d.mean]),DIMENSIONS.map(d=>[d.id,d.id==='composition'?4:3,d.id==='composition'?3.5:13/3]));
 assert.equal(r.models.length,2);
 assert.deepEqual(r.models.map(x=>[x.model,x.samples,x.complete,x.mean]),[['SecretModel',4,3,13/3],['SecondModel',1,0,null]]);
 assert.equal(r.models[1].dimensions[0].mean,null); assert.equal(r.models[1].dimensions[0].n,0);
 assert.equal(r.rows[0].notes,'SecretRatingNote');
});
test('all browser report formats preserve anonymity and IDs are absent',()=>{
 const r=buildReport(project());
 assert.ok(!('models' in r));
 for(const text of [reportJSON(r),reportCSV(r),reportHTML(r,new Map([['A','data:image/png;base64,AAAA']]))]) {
    assert.doesNotMatch(text,/Secret|SecondModel|data:image\/|s[1-5](?![\w\d])/i);
 }
});
test('pre-session export does not map source order to aliases; malformed scores never act as zero',()=>{
 const p=project();p.blindOrder=[];
 assert.deepEqual(buildReport(p).rows,[]);
 p.blindOrder=p.samples.map(s=>s.id);p.ratings={s1:{composition:0,lighting:7,detail:3.5,color:'3',character:4,prompt:null}};
 const r=buildReport(p); assert.equal(r.rows[0].mean,null); assert.equal(r.rows[0].n,1); assert.equal(r.dimensions.find(x=>x.id==='character').n,1);
 assert.equal(r.dimensions.find(x=>x.id==='lighting').mean,null);assert.deepEqual(buildReport(null).rows,[]);
});
test('HTML report escapes inputs and only embeds a checked local raster',()=>{
 const p=project();p.revealed=true;p.title='<img src=x onerror=alert(1)>';p.ratings.s2.notes='<script>bad()</script>';
 const r=buildReport(p);
 const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j9pAAAAAASUVORK5CYII=';
 const html=reportHTML(r,new Map([['A',png],['C','https://invalid.example/tracker']]));
 assert.match(html,/&lt;img src=x/);assert.match(html,/&lt;script&gt;bad\(\)/);assert.match(html,/Content-Security-Policy/);
 assert.match(html,/src="data:image\/png/); assert.doesNotMatch(html,/<script|https:\/\/invalid/);
 for(const bad of ['javascript:x','data:image/svg+xml;base64,AAAA','data:image/png;base64,AAAA','data:image/png;base64,iV B','file:///secret']) assert.equal(safeImage(bad),'');
 assert.equal(safeImage(png),png);
});
test('CSV protects formula-like values behind whitespace, escapes quotes, empty score cells',()=>{
 const p=project();p.revealed=true;p.samples=p.samples.map(s=>({...s}));
 p.samples[1].name='   =HYPERLINK("x")';p.samples[1].model='@hello';p.ratings.s2.notes='first,"ok"\nsecond';
 const csv=reportCSV(buildReport(p));
 assert.ok(csv.startsWith('\ufeff'));assert.ok(csv.includes('"\'   =HYPERLINK(""x"")"'));assert.ok(csv.includes('"\'@hello"'));
 assert.ok(csv.includes('"first,""ok""\nsecond"'));assert.ok(csv.includes('"部分评分","1","1","","","","","","","",""'));
});

test('mount: no experiment, blind UI, partial-only radar points and revealed groups',()=>{
 // Pure DOM adapter: integration with actual browser downloads/print is tested separately.
 class Element {
  constructor(tag){this.tag=tag;this.className='';this.textContent='';this.attrs={};this.style={};this.children=[];this.events={};}
  append(...kids){this.children.push(...kids);}
  replaceChildren(...kids){this.children=[...kids];}
  addEventListener(k,v){this.events[k]=v;}
  setAttribute(k,v){this.attrs[k]=String(v);}
  flat(){return [this,...this.children.flatMap(n=>n.flat())];}
 }
 const prior=globalThis.document;
 try {
  globalThis.document={createElement:t=>new Element(t),createElementNS:(_ns,t)=>new Element(t)};
  const container=new Element('div');let goto='';
  const show=p=>mount(container,{store:{get:()=>({activeId:'project',projects:p?[{...p,id:'project'}]:[]})},navigate:k=>{goto=k;}});
  show(null);container.flat().find(n=>n.tag==='button').events.click();assert.equal(goto,'library');
  const p=project();p.ratings={s1:{lighting:5}};show(p);
  const flat=container.flat();assert.ok(!flat.some(x=>x.textContent.includes('Secret')));
  assert.equal(flat.filter(x=>x.attrs.class==='abr-radar-dot').length,1);
  assert.equal(flat.filter(x=>x.attrs.class==='abr-radar-data').length,0);
  flat.find(x=>x.textContent==='继续盲评').events.click();assert.equal(goto,'blind');
  p.revealed=true;p.ratings.s1=all(5);show(p);
  const open=container.flat();assert.ok(open.some(x=>x.textContent==='SecretModel'));
  assert.ok(open.some(x=>x.attrs.class==='abr-radar-data'));assert.equal(open.filter(x=>x.attrs.class==='abr-radar-dot').length,6);
 } finally {if(prior===undefined)delete globalThis.document;else globalThis.document=prior;}
});
