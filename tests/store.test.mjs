import {test} from "node:test";
import assert from "node:assert/strict";
import {createStore,DIMENSIONS,uid,makeProject,validateState,LIMITS} from "../dist/store.js";

const png="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jO6sAAAAASUVORK5CYII=";
const sample=(id="a")=>({id,name:"sample.png",dataUrl:png,model:"Model A",prompt:"云",notes:""});
function fixture(){
  const p=makeProject("AB");p.refs=[{id:"ref1",name:"ref.png",dataUrl:png}];p.samples=[sample(),sample("b")];p.blindOrder=["b","a"];p.ratings.a={composition:5,color:3,notes:"可再加强"};
  return {version:1,activeId:p.id,projects:[p]};
}
test("blank store, explicit temporary mode and six stable dimensions",async()=>{
  const s=await createStore();
  assert.deepEqual(s.get(),{version:1,projects:[],activeId:null});
  if(!globalThis.indexedDB){assert.equal(s.persistence,"memory");assert.match(s.storageMessage,/导出/);}
  assert.deepEqual(DIMENSIONS.map(d=>d.id),["composition","lighting","color","character","detail","prompt"]);
  assert.equal(new Set(Array.from({length:256},uid)).size,256);
  assert.equal(makeProject("  ").title,"未命名实验");
});
test("portable schema roundtrips all original raster data, blind state, and partial ratings",async()=>{
  const s=await createStore(), src=fixture();
  await s.importJSON(JSON.stringify(src));
  assert.deepEqual(s.get(),src);assert.deepEqual(JSON.parse(s.exportJSON()),src);
  const copy=validateState(src);copy.projects[0].samples[0].name="change";
  assert.notEqual(src.projects[0].samples[0].name,"change");
});
test("unsafe inputs leave working state unmodified",async()=>{
  const s=await createStore(),src=fixture();await s.importJSON(JSON.stringify(src));const before=s.get();
  const cases=[
    v=>v.version=2, v=>v.activeId="missing", v=>v.projects.push(v.projects[0]),
    v=>v.projects[0].samples[0].id="prototype", v=>v.projects[0].id="__proto__",
    v=>v.projects[0].samples[0].id="ref1", v=>v.projects[0].samples[1].id="a",
    v=>v.projects[0].ratings.c={}, v=>v.projects[0].ratings.a.extra=3,
    v=>v.projects[0].ratings.a.color=6, v=>v.projects[0].ratings.a.detail=3.5,
    v=>v.projects[0].ratings.a.color=null, v=>v.projects[0].ratings.a.prompt="3",
    v=>v.projects[0].revealed=1, v=>v.projects[0].blindOrder=["b","b"],
    v=>v.projects[0].blindOrder=["missing"], v=>v.projects[0].title=" ",
    v=>v.projects[0].prompt="x".repeat(LIMITS.prompt+1),v=>v.projects[0].createdAt="bad date",
    v=>v.projects[0].samples[0].dataUrl="https://example.invalid/a.png",
    v=>v.projects[0].samples[0].dataUrl="data:image/svg+xml;base64,PHN2Zy8+",
    v=>v.projects[0].samples[0].dataUrl="data:image/png;base64,PHN2Zy8+",
    v=>v.projects[0].samples[0].dataUrl=png.replace("PNG","NO").slice(0,-1),
    v=>v.projects[0].samples[0].dataUrl=png.slice(0,-8)+"$XXXXXXX",
    v=>v.projects[0].samples.push(...Array.from({length:LIMITS.samples},(_,i)=>sample("n"+i))),
    v=>Object.defineProperty(v.projects[0],"__proto__",{value:{leak:"no"},enumerable:true}),
  ];
  for(const change of cases){
    const bad=structuredClone(src);change(bad);
    await assert.rejects(s.importJSON(JSON.stringify(bad)));assert.equal(s.get(),before);
  }
  await assert.rejects(s.importJSON("{"));await assert.rejects(s.importJSON("null"));
  assert.equal(s.get(),before);assert.equal(Object.prototype.leak,undefined);
});
test("allow only known image types and plausible signatures",()=>{
  const raster=(type,data)=>"data:image/"+type+";base64,"+Buffer.from(data,"latin1").toString("base64");
  const validHeaders=[["jpeg","\xff\xd8\xff\xe0"],["gif","GIF89a"],["webp","RIFF0000WEBP"],["avif","\x00\x00\x00\x18ftypmif1\0\0\0\0avifmif1"]];
  for(const [type,data] of validHeaders){const s=fixture();s.projects[0].samples[0].dataUrl=raster(type,data);assert.doesNotThrow(()=>validateState(s));}
  const s=fixture();s.projects[0].samples[0].dataUrl=raster("jpeg","GIF89a");assert.throws(()=>validateState(s));
});
test("image size caps apply even for duplicated URLs in a backup",()=>{
  const small=fixture();small.projects[0].samples[0].dataUrl="data:image/png;base64,"+"A".repeat(Math.ceil((LIMITS.imageBytes+90)/3)*4);
  assert.throws(()=>validateState(small),/20 MiB/);
  const largeImage=Buffer.alloc(2**20);Buffer.from("89504e470d0a1a0a","hex").copy(largeImage);
  const url="data:image/png;base64,"+largeImage.toString("base64");
  const s=fixture();s.projects[0].samples=Array.from({length:129},(_,i)=>({...sample("p"+i),dataUrl:url}));
  assert.throws(()=>validateState(s),/128 MiB/);
});
test("serialized concurrent updates see previous committed edits; rollback does not poison queue",async()=>{
  const s=await createStore();await s.importJSON(JSON.stringify(fixture()));
  const events=[];const off=s.subscribe(state=>events.push(state.projects[0].notes));
  const a=s.update(st=>{st.projects[0].notes+="A";});
  const b=s.update(st=>{st.projects[0].notes+="B";throw Error("rollback");});
  const c=s.update(st=>{st.projects[0].notes+="C";});
  const results=await Promise.allSettled([a,b,c]);assert.deepEqual(results.map(r=>r.status),["fulfilled","rejected","fulfilled"]);
  assert.deepEqual(events,["A","AC"]);off();
  await s.update(st=>{st.projects[0].notes+="D";});assert.equal(s.get().projects[0].notes,"ACD");assert.equal(events.length,2);
});
test("rejected async mutator, stale draft and external snapshots cannot mutate saved data",async()=>{
  const s=await createStore();await s.importJSON(JSON.stringify(fixture()));
  const before=s.get();await assert.rejects(s.update(async d=>{d.projects[0].title="oops";}));
  assert.equal(s.get(),before);assert.throws(()=>{before.projects[0].ratings.a.color=1;},TypeError);
  let draft;await s.update(d=>{draft=d;d.projects[0].title="new";});
  draft.projects[0].title="oops";assert.equal(s.get().projects[0].title,"new");
  const at=s.get();await assert.rejects(s.update(d=>{d.projects[0].samples=[];}));assert.equal(s.get(),at);
  await s.reset();assert.equal(s.get().projects.length,0);assert.equal(s.get().activeId,null);
});
