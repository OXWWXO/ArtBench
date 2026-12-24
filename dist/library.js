// ArtBench · local image curation. Only user-selected raster files enter the library.
import {uid, makeProject, LIMITS} from './store.js';

const MiB = 1024 * 1024;
export const IMPORT_LIMITS = Object.freeze({file: LIMITS.imageBytes, batch: 32 * MiB, count: 12, refs: LIMITS.refs, samples: LIMITS.samples});
const MIMES = ['image/png','image/jpeg','image/webp','image/gif','image/avif'];
const MODELS = ['GPT Image','Nano Banana'];
const short = (str, n=160) => String(str ?? '').trim().slice(0,n);
const byId = (state,id) => state.projects.find(p=>p.id === id);

function extMatch(bytes, text, start=0){
  return [...text].every((c,i)=>bytes[start+i] === c.charCodeAt(0));
}
export function rasterMime(bytes){
  if(bytes.length >= 8 && [137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v)) return 'image/png';
  if(bytes[0]===255 && bytes[1]===216 && bytes[2]===255) return 'image/jpeg';
  if(extMatch(bytes,'GIF87a') || extMatch(bytes,'GIF89a')) return 'image/gif';
  if(extMatch(bytes,'RIFF') && extMatch(bytes,'WEBP',8)) return 'image/webp';
  if(extMatch(bytes,'ftyp',4)){
    // Restrict matching to major brand and compatible brands within the ftyp box.
    const size=bytes[0]*16777216+bytes[1]*65536+bytes[2]*256+bytes[3];
    for(let i=8;i+4<=Math.min(size,bytes.length);i+=4){
      if(i!==12 && (extMatch(bytes,'avif',i) || extMatch(bytes,'avis',i))) return 'image/avif';
    }
  }
  return '';
}
export function checkBatch(files,kind,existing=0){
  if(!files.length) throw Error('没有选择图片。');
  if(!['refs','samples'].includes(kind)) throw Error('未知的素材类型。');
  if(files.length>IMPORT_LIMITS.count) throw Error('每次最多导入 12 张，请分批添加。');
  if(existing+files.length>IMPORT_LIMITS[kind]) throw Error('每个实验最多保存 '+IMPORT_LIMITS[kind]+' 张'+(kind==='refs'?'参考图':'候选作品')+'。');
  for(const f of files){
    if(!Number.isFinite(f.size)||f.size<=0||f.size>IMPORT_LIMITS.file) throw Error('「'+short(f.name,65)+'」为空或超过 20 MiB。');
  }
  if(files.reduce((sum,f)=>sum+f.size,0)>IMPORT_LIMITS.batch) throw Error('这批图片超过 32 MiB，请分批添加。');
}
export async function imageEntry(file){
  const head = new Uint8Array(await file.slice(0,256).arrayBuffer());
  const mime = rasterMime(head);
  if (!mime) throw Error('「'+short(file.name,65)+'」不是支持的图片（PNG / JPEG / WebP / GIF / AVIF）。');
  const blob=file.slice(0,file.size,mime);
  const dataUrl=await new Promise((resolve,reject)=>{
    const r=new FileReader();
    r.onload=()=>resolve(r.result);
    r.onerror=()=>reject(Error('读取「'+short(file.name,65)+'」失败，请重新选择。'));
    r.onabort=()=>reject(Error('图片读取已中断。'));
    r.readAsDataURL(blob);
  });
  // Verify decodability but retain the original file bytes, including transparency and animation.
  if(typeof Image!=='undefined'){
    await new Promise((resolve,reject)=>{
      const im=new Image();
      im.onload=()=>resolve(); im.onerror=()=>reject(Error('「'+short(file.name,65)+'」无法解码，可能已损坏或浏览器不支持。'));
      im.src=dataUrl;
    });
  }
  return {id:uid(),name:short(file.name,LIMITS.name)||'未命名图片',dataUrl};
}
export function applyImport(project,kind,entries,model){
  if(kind!=='refs'&&kind!=='samples') throw Error('未知的素材类型。');
  if(!entries.length)return;
  if(project[kind].length+entries.length>IMPORT_LIMITS[kind]) throw Error('实验素材数量已达上限。');
  if(kind==='samples'){
    const label=short(model,LIMITS.model);
    if(!label) throw Error('请先填写模型名称。');
    project.samples.push(...entries.map(a=>({...a,name:short(a.name,LIMITS.name),model:label,prompt:'',notes:''})));
    project.blindOrder=[]; project.revealed=false;
  }else project.refs.push(...entries);
}
export function removeEntry(project,kind,id){
  if(kind!=='refs'&&kind!=='samples')throw Error('未知的素材类型。');
  const idx=project[kind].findIndex(a=>a.id===id);
  if(idx<0)return false;
  project[kind].splice(idx,1);
  if(kind==='samples'){
    if(project.ratings)delete project.ratings[id];
    project.blindOrder=[];project.revealed=false;
  }
  return true;
}

function el(tag,cls,content){
  const n=document.createElement(tag); if(cls)n.className=cls;
  if(content!==undefined)n.textContent=content; return n;
}
function button(label,cls,fn){
  const b=el('button',cls,label);b.type='button';if(fn)b.addEventListener('click',fn);return b;
}
function field(name,input,help){
  const w=el('label','abl-field'),title=el('span','abl-label',name); w.append(title,input);
  if(help)w.append(el('small','abl-hint',help));return w;
}
function input(value='',placeholder='',maxLength=160,area=false){
  const i=el(area?'textarea':'input','abl-input');if(!area)i.type='text';
  i.value=value||'';i.maxLength=maxLength;i.placeholder=placeholder;if(area)i.rows=3;
  return i;
}
function modelChoice(initial){
  const select=el('select','abl-input abl-select');
  [...MODELS,'自定义模型'].forEach((m,i)=>{
    const o=el('option','',m);o.value=i===2?'custom':m;select.append(o);
  });
  const known=MODELS.includes(initial);
  select.value=known?initial:'custom';
  const name=input(known?'':initial,'输入模型名称',LIMITS.model);
  function sync(){name.hidden=select.value!=='custom';name.required=!name.hidden;}
  sync();select.addEventListener('change',()=>{sync();if(!name.hidden)name.focus();});
  const wrap=el('div','abl-model-fields');
  wrap.append(field('生成模型',select),field('自定义模型名称',name));
  const customField=wrap.lastElementChild;customField.hidden=name.hidden;
  select.addEventListener('change',()=>customField.hidden=name.hidden);
  return {element:wrap,get:()=>select.value==='custom'?short(name.value,LIMITS.model):select.value};
}
function kicker(text){return el('div','abl-kicker',text);}
function sectionHeader(num,title,sub,count){
  const head=el('div','abl-sec-head'),left=el('div'),line=el('div','abl-head-line');
  line.append(el('span','abl-index',num),el('h3','',title));
  left.append(line,el('p','abl-sec-copy',sub));head.append(left);
  if(count!==undefined)head.append(el('span','abl-count',String(count).padStart(2,'0')+' 张'));
  return head;
}
function thumb(asset,isResult){
  const img=el('img','abl-thumb');img.loading='lazy';img.decoding='async';img.alt=(isResult?'候选作品：':'参考图：')+asset.name;
  // Restored projects must not turn untrusted URLs into external image requests.
  if(typeof asset.dataUrl==='string' && /^data:image\/(?:png|jpeg|webp|gif|avif);/i.test(asset.dataUrl))img.src=asset.dataUrl;
  return img;
}
function confirmRemove(label,doRemove){
  const box=el('div','abl-removal');
  const remove=button('移除','abl-link abl-remove',()=>{main.hidden=true;verify.hidden=false;ok.focus();});
  remove.setAttribute('aria-label','移除'+label);
  const main=el('span');main.append(remove);
  const verify=el('span','abl-confirm'),ok=button('确认移除','abl-link abl-danger',async()=>{ok.disabled=true;try{await doRemove();}finally{ok.disabled=false;}}),
  back=button('取消','abl-link',()=>{verify.hidden=true;main.hidden=false;remove.focus();});
  verify.hidden=true;verify.append(ok,back);box.append(main,verify);return box;
}

export function mount(container,ctx){
  let disposed=false, busy=false, currentProjectId=null;
  const {store,toast=()=>{}}=ctx;
  const status=el('div','abl-live');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  const root=el('section','ab-library');container.replaceChildren(root);
  const drafts=new Map(), modelDrafts=new Map();
  let latestMessage='',isError=false;
  function report(message,error=false){
    latestMessage=message;isError=error;status.textContent=message;
    status.classList.toggle('is-error',error);status.hidden=!message;
    if(!disposed)toast(message);
  }
  function statusReset(){latestMessage='';isError=false;status.textContent='';status.hidden=true;}
  function pUpdate(id,fn){
    return store.update(state=>{const p=byId(state,id);if(!p)throw Error('实验已不存在。');fn(p);});
  }
  async function commit(id,fn,msg,render=true){
    try{await pUpdate(id,fn);if(!disposed){report(msg);if(render)paint();}return true;}
    catch(e){if(!disposed)report(e.message||'保存失败，请检查浏览器存储空间。',true);return false;}
  }
  async function createNew(){
    try{
      const p=makeProject('未命名实验');
      await store.update(s=>{s.projects.push(p);s.activeId=p.id;});
      if(!disposed){report('已创建实验。');paint();}
    }catch(e){if(!disposed)report(e.message||'无法创建实验。',true);}
  }
  function meta(p){
    const card=el('section','abl-paper abl-meta');
    card.append(sectionHeader('01','实验说明','用同一份创作要求对比作品。已有评分不会因调整公共提示词或参考图而重置。'));
    const form=el('form','abl-form'),d=drafts.get('meta:'+p.id)||p;
    const title=input(d.title,'例如：飞羽 · 夜航邮局',LIMITS.title);
    title.required=true;
    const prompt=input(d.prompt,'粘贴本轮共同使用的提示词，例如：横幅远景、强逆光、画面保留深色阴影……',LIMITS.prompt,true);
    const notes=input(d.notes,'例如：角色必须保留羽翼耳饰；重点留意大头照和均匀补光。',LIMITS.notes,true);
    function track(){drafts.set('meta:'+p.id,{title:title.value,prompt:prompt.value,notes:notes.value});save.disabled=false;stamp.textContent='有未保存的更改';}
    const save=el('button','abl-btn abl-outline','保存说明');save.type='submit';save.disabled=!drafts.has('meta:'+p.id);
    const stamp=el('span','abl-saved',save.disabled?'已保存':'有未保存的更改');
    const foot=el('div','abl-form-foot');foot.append(stamp,save);
    const pair=el('div','abl-fields-two');pair.append(field('公共提示词',prompt),field('实验备注',notes));
    form.addEventListener('input',track);
    form.addEventListener('submit',async e=>{
      e.preventDefault();if(!title.value.trim()){title.setCustomValidity('请填写实验名称');title.reportValidity();title.setCustomValidity('');return;}
      const patch={title:short(title.value,LIMITS.title),prompt:short(prompt.value,LIMITS.prompt),notes:short(notes.value,LIMITS.notes)};
      save.disabled=true;
      if(await commit(p.id,pr=>Object.assign(pr,patch),'实验说明已保存。',false)){drafts.delete('meta:'+p.id);stamp.textContent='已保存';}
      else save.disabled=false;
    });
    form.append(field('实验名称',title),pair,foot);card.append(form);return card;
  }

  function uploadPanel(p,kind){
    const result=kind==='samples',title=result?'候选作品':'参考图',items=p[kind],section=el('section','abl-paper');
    section.append(sectionHeader(result?'03':'02',title,result?'按生成模型分批导入。增减作品会重新打乱匿名顺序，保留其他作品的已有评分。':'放入角色原画、光影或构图参考。它们是评测依据，不参与打分。',items.length));
    let model;
    if(result){
      model=modelChoice(modelDrafts.get(p.id)??'GPT Image');
      model.element.addEventListener('input',()=>modelDrafts.set(p.id,model.get()));section.append(model.element);
    }
    const picker=el('input','abl-file');picker.type='file';picker.accept=MIMES.join(',');picker.multiple=true;picker.tabIndex=-1;picker.setAttribute('aria-label','选择'+title+'文件');
    const drop=button('','abl-drop',()=>{if(!busy)picker.click();});
    const plus=el('span','abl-drop-icon','+');plus.setAttribute('aria-hidden','true');
    const words=el('span','abl-drop-copy');words.append(el('strong','',result?'添加候选作品':'添加参考图'),el('small','','点击选择，或拖放多张图片'));
    drop.append(plus,words);drop.setAttribute('aria-label','选择或拖入'+title);
    const help=el('div','abl-format','PNG / JPG / WebP / GIF / AVIF · 单张 ≤ 20 MiB · 每批 ≤ 12 张 / 32 MiB');
    async function acceptFiles(incoming){
      if(busy)return;
      const files=Array.from(incoming||[]);if(!files.length)return;
      const label=result?model.get():'';
      if(result&&!label){report('请先填写这一批作品的模型名称。',true);return;}
      busy=true;drop.disabled=true;statusReset();
      try{
        const now=byId(store.get(),p.id);if(!now)throw Error('实验已不存在。');
        checkBatch(files,kind,now[kind].length);
        const batch=[];
        for(let n=0;n<files.length;n++){
          words.replaceChildren(el('strong','','正在读取 '+(n+1)+' / '+files.length),el('small','','完成后一次保存，不会压缩原图'));
          batch.push(await imageEntry(files[n]));
        }
        await pUpdate(p.id,pr=>applyImport(pr,kind,batch,label));
        if(!disposed)report('已添加 '+batch.length+' 张'+title+'。');
      }catch(e){if(!disposed)report(e.message||'导入失败；这批图片未保存。',true);}
      finally{busy=false;picker.value='';if(!disposed)paint();}
    }
    picker.addEventListener('change',()=>acceptFiles(picker.files));
    let depth=0;
    drop.addEventListener('dragenter',e=>{e.preventDefault();depth++;drop.classList.add('is-over');});
    drop.addEventListener('dragover',e=>{e.preventDefault();if(e.dataTransfer)e.dataTransfer.dropEffect='copy';});
    drop.addEventListener('dragleave',e=>{e.preventDefault();if(--depth<=0){depth=0;drop.classList.remove('is-over');}});
    drop.addEventListener('drop',e=>{e.preventDefault();depth=0;drop.classList.remove('is-over');acceptFiles(e.dataTransfer?.files);});
    section.append(picker,drop,help);
    if(items.length){
      const grid=el('div',result?'abl-samples':'abl-refs');
      for(const a of items)grid.append(result?sampleCard(p,a):referenceCard(p,a));
      section.append(grid);
    }
    return section;
  }
  function deleteItem(p,a,kind){return async()=>{
    await commit(p.id,pr=>removeEntry(pr,kind,a.id),kind==='samples'?'已移除作品及其评分。':'参考图已移除。');
    drafts.delete(a.id);
  };}
  function referenceCard(p,a){
    const figure=el('figure','abl-ref'),caption=el('figcaption');
    const name=el('span','abl-ref-name',a.name);name.title=a.name;
    caption.append(name,confirmRemove(a.name,deleteItem(p,a,'refs')));
    figure.append(thumb(a,false),caption);return figure;
  }
  function sampleCard(p,a){
    const article=el('article','abl-sample'),visual=el('div','abl-sample-img');visual.append(thumb(a,true));
    const body=el('div','abl-sample-body'),label=el('span','abl-badge',a.model||'未标注模型');
    const title=el('h4','abl-sample-name',a.name);title.title=a.name;body.append(label,title);
    const details=el('details','abl-details'),summary=el('summary','','编辑作品信息');details.append(summary);
    const d=drafts.get(a.id)||a;
    if(drafts.has(a.id))details.open=true;
    const form=el('form','abl-form abl-mini');
    const name=input(d.name,'作品名称',LIMITS.name);name.required=true;
    const model=modelChoice(d.model??'GPT Image'),prompt=input(d.prompt,'留空则使用公共提示词',LIMITS.prompt,true),notes=input(d.notes,'例如：第 2 次生成，降低背景曝光',LIMITS.notes,true);
    form.addEventListener('input',()=>{drafts.set(a.id,{name:name.value,model:model.get(),prompt:prompt.value,notes:notes.value});});
    const save=el('button','abl-btn abl-outline','保存作品信息');save.type='submit';
    form.addEventListener('submit',async e=>{
      e.preventDefault();
      const label=model.get(),n=short(name.value,LIMITS.name);if(!n||!label){report('请填写作品名称和生成模型。',true);return;}
      const patch={name:n,model:label,prompt:short(prompt.value,LIMITS.prompt),notes:short(notes.value,LIMITS.notes)};
      save.disabled=true;
      if(await commit(p.id,pr=>{const sample=pr.samples.find(s=>s.id===a.id);if(!sample)throw Error('该作品已不存在。');if(sample.model!==patch.model||sample.prompt!==patch.prompt){delete pr.ratings[a.id];pr.blindOrder=[];pr.revealed=false;}Object.assign(sample,patch);},'作品信息已保存。',false)){
        drafts.delete(a.id);if(!disposed)paint();
      }else save.disabled=false;
    });
    form.append(field('作品名称',name),model.element,field('单张提示词',prompt,'修改本图模型或提示词会清除本图旧评分，其他作品不受影响。'),field('生成备注',notes),save);details.append(form);
    body.append(details,confirmRemove(a.name,deleteItem(p,a,'samples')));article.append(visual,body);return article;
  }
  function paint(){
    if(disposed)return;
    const state=store.get(),p=byId(state,state.activeId);
    if(p?.id!==currentProjectId){statusReset();currentProjectId=p?.id??null;}
    status.textContent=latestMessage;status.classList.toggle('is-error',isError);status.hidden=!latestMessage;
    const head=el('header','abl-mast');head.append(kicker('ASSET LIBRARY  /  资料库'),el('h2','','实验素材'),el('p','','把参考图、提示词和两边的生成结果放到一起，再进入匿名盲评。'));
    root.replaceChildren(head,status);
    if(!p){
      const empty=el('div','abl-paper abl-empty');empty.append(el('h3','','还没有选中的实验'),el('p','','先建一个实验来收集本轮的提示词和作品。'),button('新建实验','abl-btn abl-primary',createNew));root.append(empty);return;
    }
    root.append(meta(p),uploadPanel(p,'refs'),uploadPanel(p,'samples'));
  }
  paint();
  return ()=>{disposed=true;drafts.clear();modelDrafts.clear();};
}
