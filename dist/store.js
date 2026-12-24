// ArtBench v1 — no network calls, remote images, API keys or runtime dependencies.
export const DIMENSIONS = Object.freeze([
  {id:"composition", label:"构图", description:"景别、主体占比和视线引导是否符合预期？"},
  {id:"lighting", label:"光影", description:"明暗层次、主光源与高光是否有表现力？"},
  {id:"color", label:"色彩", description:"配色、冷暖和点睛色是否有效？"},
  {id:"character", label:"角色一致性", description:"与参考图的五官、服饰及标志物是否一致？"},
  {id:"detail", label:"细节", description:"结构、边缘、材质和局部是否经得起细看？"},
  {id:"prompt", label:"提示词遵循", description:"主体、动作、背景及限制条件是否落实？"}
].map(d => Object.freeze(d)));
export const LIMITS = Object.freeze({
  imageBytes:20*1024*1024, totalImageBytes:128*1024*1024, backupChars:200*1024*1024,
  projects:200, samples:200, refs:40, title:240, name:512, model:240, prompt:32768, notes:16384
});
const dimensions = DIMENSIONS.map(d=>d.id);
const emptyState = () => ({version:1,activeId:null,projects:[]});
export function uid() {
  return globalThis.crypto?.randomUUID?.() || ('a' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2));
}
export function makeProject(title="未命名实验") {
  return {id:uid(),title:String(title).trim() || "未命名实验",prompt:"",notes:"",createdAt:new Date().toISOString(),refs:[],samples:[],ratings:{},blindOrder:[],revealed:false};
}

function reject(msg) { throw new Error(msg); }
function obj(x, msg) {
  if (!x || typeof x !== "object" || Array.isArray(x) || ![null,Object.prototype].includes(Object.getPrototypeOf(x))) reject(msg);
  return x;
}
function str(x, max, field, required=false) {
  if (typeof x !== "string" || x.length > max || (required && !x.trim())) reject(field+"无效或超过长度限制（"+max+" 字符）");
  return x;
}
function id(x, field="标识") {
  if (typeof x !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(x) || x in Object.prototype || x === "prototype") reject(field+"无效");
  return x;
}
function array(x, max, field) {
  if (!Array.isArray(x) || x.length > max || Object.keys(x).length !== x.length) reject(field+"不是有效列表或超出上限（"+max+" 项）");
  return x;
}
const own = (o,k)=>Object.prototype.hasOwnProperty.call(o,k);
function checkKeys(o, allowed, field) {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) reject(field+"含未知字段："+k.slice(0,40));
}
function unique(set, key, field) {
  if (set.has(key)) reject(field+"标识重复");
  set.add(key);
}
function prefixBytes(payload) {
  // Read only enough bytes to spot a raster signature; do not decode the whole image.
  return atob(payload.slice(0,128));
}
function isRaster(type, h) {
  switch(type){
    case "png":return h.startsWith("\x89PNG\r\n\x1a\n");
    case "jpeg":return h.startsWith("\xff\xd8\xff");
    case "gif":return h.startsWith("GIF87a") || h.startsWith("GIF89a");
    case "webp":return h.startsWith("RIFF") && h.slice(8,12)==="WEBP";
    case "avif":
      if (h.slice(4,8)!=="ftyp") return false;
      { const boxLen=((h.charCodeAt(0)*256+h.charCodeAt(1))*256+h.charCodeAt(2))*256+h.charCodeAt(3);
        const brands=[h.slice(8,12)];
        for(let i=16;i+4<=Math.min(h.length,boxLen||h.length);i+=4) brands.push(h.slice(i,i+4));
        return brands.includes("avif")||brands.includes("avis"); }
    default:return false;
  }
}
function inspectImage(url) {
  if (typeof url !== "string" || url.length > 64 + Math.ceil(LIMITS.imageBytes/3)*4) reject("图片缺失或超过单张 20 MiB 限制");
  const match = /^data:image\/(png|jpeg|webp|gif|avif);base64,/.exec(url);
  if (!match) reject("仅支持内嵌 PNG、JPEG、WebP、GIF、AVIF；不接受 SVG、远程链接或 HTML");
  const payload=url.slice(match[0].length);
  const b=payload.length, pad=payload.endsWith("==")?2:payload.endsWith("=")?1:0;
  const bytes=(b/4)*3-pad;
  if (!b || b%4 || bytes<=0 || bytes>LIMITS.imageBytes || /[^A-Za-z0-9+/]/.test(payload.slice(0,b-pad))) reject("图片 Base64 内容无效或过大");
  let head;
  try { head=prefixBytes(payload); } catch { reject("图片 Base64 内容无效"); }
  if (!isRaster(match[1], head)) reject("图片文件头与声明的图片格式不符");
  return bytes;
}

// Rebuild, do not merge untrusted objects into the working state. A store instance caches
// validation results only for images still in the current snapshot, not for removed media.
function normalize(value, oldCache=new Map()) {
  const root=obj(value,"不是 ArtBench 备份对象");
  checkKeys(root,["version","activeId","projects"],"备份");
  if (root.version!==1) reject("不支持的备份版本，仅支持 ArtBench v1");
  const pids=new Set(), cache=new Map(); let bytes=0, textChars=0;
  const list=array(root.projects,LIMITS.projects,"实验");
  const projects=list.map((raw)=>{
    const p=obj(raw,"实验格式错误"); checkKeys(p,["id","title","prompt","notes","createdAt","refs","samples","ratings","blindOrder","revealed"],"实验");
    const pid=id(p.id,"实验标识"); unique(pids,pid,"实验");
    const title=str(p.title,LIMITS.title,"实验标题",true), prompt=str(p.prompt??"",LIMITS.prompt,"实验提示词"),notes=str(p.notes??"",LIMITS.notes,"实验备注");
    const date=p.createdAt;
    if (!((typeof date==="string" && date.length<=40 && /^\d{4}-\d{2}-\d{2}T/.test(date) && Number.isFinite(Date.parse(date))) || (Number.isSafeInteger(date) && date>=0 && date<=8640000000000000))) reject("实验创建日期无效");
    const ids=new Set(),sids=new Set(); textChars+=title.length+prompt.length+notes.length;
    function media(raw,sample) {
      const m=obj(raw,"图片记录格式错误");
      checkKeys(m,sample?["id","name","dataUrl","model","prompt","notes"]:["id","name","dataUrl"],"图片");
      const mid=id(m.id,"图片标识"); unique(ids,mid,"图片");
      const name=str(m.name,LIMITS.name,"图片名称"); textChars+=name.length;
      const url=m.dataUrl;
      const n=cache.get(url)??oldCache.get(url)??inspectImage(url);
      cache.set(url,n); bytes+=n;
      if(bytes>LIMITS.totalImageBytes) reject("全库图像超过 128 MiB；请先导出备份并精简实验");
      if (!sample) return {id:mid,name,dataUrl:url};
      sids.add(mid);
      const model=str(m.model??"",LIMITS.model,"模型名称"),pr=str(m.prompt??"",LIMITS.prompt,"样本提示词"),no=str(m.notes??"",LIMITS.notes,"样本备注");
      textChars+=model.length+pr.length+no.length;
      return {id:mid,name,model,prompt:pr,notes:no,dataUrl:url};
    }
    const refs=array(p.refs,LIMITS.refs,"参考图").map(m=>media(m,false));
    const samples=array(p.samples,LIMITS.samples,"作品").map(m=>media(m,true));
    const rr=obj(p.ratings,"评分格式错误"),ratings={};
    for(const [key,rawRating] of Object.entries(rr)) {
      if(!sids.has(key))reject("评分指向不存在的作品");
      const rating=obj(rawRating,"单项评分格式错误"),r={};
      checkKeys(rating,[...dimensions,"notes"],"评分");
      for(const dim of dimensions) if(own(rating,dim)){
        const score=rating[dim];
        if(!Number.isInteger(score)||score<1||score>5)reject("每个评分必须是 1 到 5 的整数；未评分请留空");
        r[dim]=score;
      }
      if(own(rating,"notes")){r.notes=str(rating.notes,LIMITS.notes,"评分备注");textChars+=r.notes.length;}
      ratings[key]=r;
    }
    const seen=new Set();
    const blindOrder=array(p.blindOrder,LIMITS.samples,"盲评顺序").map(key=>{
      if(!sids.has(key))reject("盲评顺序含不存在的作品");
      unique(seen,key,"盲评顺序");return key;
    });
    if(typeof p.revealed!=="boolean")reject("揭晓状态无效");
    if(textChars>8*1024*1024)reject("全库文字总量超过 8 Mi 字符");
    return {id:pid,title,prompt,notes,createdAt:date,refs,samples,ratings,blindOrder,revealed:p.revealed};
  });
  if(projects.length ? !pids.has(root.activeId) : root.activeId!==null)reject("当前实验无效；有实验时必须选定一个，无实验时应为 null");
  return {state:{version:1,activeId:root.activeId,projects},cache};
}
export function validateState(raw){return normalize(raw).state;}
function deepFreeze(v) {
  if (!v || typeof v!=="object" || Object.isFrozen(v)) return v;
  for (const o of Object.values(v)) deepFreeze(o);
  return Object.freeze(v);
}
function mutableCopy(s){
  // Strings (including large raster data URLs) are immutable: share them between snapshots.
  return {...s,projects:s.projects.map(p=>({...p,refs:p.refs.map(x=>({...x})),samples:p.samples.map(x=>({...x})),ratings:Object.fromEntries(Object.entries(p.ratings).map(([k,r])=>[k,{...r}])),blindOrder:[...p.blindOrder]}))};
}

const BUCKET="workspace", KEY="v1", REV="v1.revision";
function connect(factory){
  return new Promise((resolve,reject)=>{
    const req=factory.open("artbench-local",1); let canceled=false;
    req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(BUCKET))req.result.createObjectStore(BUCKET);};
    req.onsuccess=()=>{if(canceled)req.result.close();else resolve(req.result);};
    req.onerror=()=>reject(req.error || new Error("无法打开本地数据库"));
    req.onblocked=()=>{canceled=true;reject(new Error("另一标签页占用了数据库；请关闭后刷新"));};
  });
}
function readDisk(db) {
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(BUCKET,"readonly"); const req=tx.objectStore(BUCKET).get(KEY);
    tx.oncomplete=()=>resolve(req.result);
    tx.onabort=()=>reject(tx.error||new Error("读取浏览器数据库失败"));
    tx.onerror=()=>{};
  });
}
function writeDisk(db,state,revision){
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(BUCKET,"readwrite"), bucket=tx.objectStore(BUCKET), get=bucket.get(REV);
    let fail=null;
    get.onsuccess=()=>{
      const rec=get.result;
      if ((rec??0)!==revision){
        fail=new Error("另一个标签页已修改此实验库。为防止覆盖，请刷新后重试。");
        tx.abort();return;
      }
      try{bucket.put({revision:revision+1,state},KEY);bucket.put(revision+1,REV);}catch(e){fail=e;tx.abort();}
    };
    tx.oncomplete=()=>resolve();
    tx.onabort=()=>reject(fail || tx.error || new Error("浏览器没有保存此更改"));
    tx.onerror=()=>{};
  });
}

export async function createStore(){
  let db=null, revision=0, state=emptyState(), cache=new Map(), msg="", stale=false;
  const listeners=new Set(); let tail=Promise.resolve();
  function emit(){for(const fn of [...listeners]){try{fn(state);}catch(e){console.error("ArtBench subscriber:",e);}}}
  try{
    if(!globalThis.indexedDB)throw new Error("浏览器未提供 IndexedDB");
    db=await connect(globalThis.indexedDB);
    db.onversionchange=()=>{stale=true;db.close();msg="数据库版本已改变。请刷新页面再编辑。";emit();};
    const rec=await readDisk(db);
    if(rec!==undefined){
      if(!rec || !Number.isSafeInteger(rec.revision) || rec.revision<1)reject("已有存档结构异常");
      const loaded=normalize(rec.state);state=loaded.state;cache=loaded.cache;revision=rec.revision;
    }
  } catch(e) {
    try{db?.close();}catch{}
    db=null;msg="临时模式：之前的存档未被改动，本次更改不会保存在浏览器；离开前请导出 JSON。原因："+(e?.message||"本地存储不可用");
  }
  state=deepFreeze(state);
  function queued(fn){const p=tail.then(fn);tail=p.then(()=>{},()=>{});return p;}
  async function commit(raw) {
    if(stale)reject(msg);
    const next=normalize(raw,cache);deepFreeze(next.state);
    if(db){
      try{await writeDisk(db,next.state,revision);}
      catch(e){
        if(e?.name==="QuotaExceededError")throw new Error("浏览器存储空间已满，本次更改未保存。请导出备份，或使用更小的图片。");
        throw e;
      }
      revision++;
    }
    state=next.state;cache=next.cache;emit();return state;
  }
  return {
    get:()=>state,
    get persistence(){return db?"indexeddb":"memory";},
    get storageMessage(){return msg;},
    subscribe(fn){if(typeof fn!=="function")throw new TypeError("监听器必须是函数");listeners.add(fn);return ()=>listeners.delete(fn);},
    update(mutator){return queued(async()=>{
      if(typeof mutator!=="function")reject("更改必须是同步函数");
      const draft=mutableCopy(state), result=mutator(draft);
      if(result && typeof result.then==="function"){Promise.resolve(result).catch(()=>{});reject("更改必须同步完成；请先读取图片，再写入实验");}
      return commit(draft);
    });},
    exportJSON:()=>JSON.stringify(state),
    importJSON(text){return queued(()=>{
      if(typeof text!=="string"||text.length>LIMITS.backupChars)reject("备份无效或超过 200 Mi 字符");
      let parsed;
      try { parsed=JSON.parse(text); } catch { reject("文件不是有效 JSON，未改动现有实验"); }
      return commit(parsed);
    });},
    reset:()=>queued(()=>commit(emptyState()))
  };
}
