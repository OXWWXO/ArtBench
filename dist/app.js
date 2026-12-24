import {createStore, makeProject, DIMENSIONS, LIMITS, uid} from "./store.js";

const $ = s => document.querySelector(s);
const main = $("#content"), dialog = $("#ab-dialog"), dialogInner = $("#ab-dialog-inner");
const nav = $("#ab-nav"), select = $("#ab-project"), toastNode = $("#ab-toast");
const tags = {
 overview:["实验总览","OVERVIEW","grid"],library:["素材库","LIBRARY","image"],
 blind:["盲评台","BLIND REVIEW","eye"],compare:["对照台","COMPARE","compare"],report:["评测报告","REPORT","bars"]
};
const paths = {
 grid:'<rect x="3" y="3" width="7" height="7" rx="1.4"/><rect x="14" y="3" width="7" height="7" rx="1.4"/><rect x="3" y="14" width="7" height="7" rx="1.4"/><rect x="14" y="14" width="7" height="7" rx="1.4"/>',
 image:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m4 17 5-5 4 3 3-6 4 6"/><circle cx="8" cy="9" r="1.25"/>',
 eye:'<path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="2.7"/>',
 compare:'<rect x="2.5" y="5" width="8" height="14" rx="1.5"/><rect x="13.5" y="5" width="8" height="14" rx="1.5"/><path d="M6.5 9v6m11-6v6"/>',
 bars:'<path d="M4 3v17h17M8 15v-4m5 4V6m5 9V9"/>',plus:'<path d="M12 5v14M5 12h14"/>',
 arrow:'<path d="M4 12h15m-6-6 6 6-6 6"/>',diag:'<path d="M5 19 18 6M7 6h11v11"/>',
 folder:'<path d="M3 7a2 2 0 0 1 2-2h5l2.5 2.5H19a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
 archive:'<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v11h14V9m-10 4h6"/>',
 switch:'<path d="M3 6h10m4 0h4M3 12h3m4 0h11M3 18h10m4 0h4"/><circle cx="15" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="15" cy="18" r="2"/>',
 x:'<path d="m6 6 12 12M18 6 6 18"/>', upload:'<path d="M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5"/>',
 download:'<path d="M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4"/>',trash:'<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
 lock:'<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3m-4 4v3"/>',
 check:'<path d="m4 12 5 5L20 6"/>', stack:'<path d="m3 8 9-5 9 5-9 5zm0 5 9 5 9-5m-18 5 9 5 9-5"/>'
};
function el(tag,cls,txt){const n=document.createElement(tag);if(cls)n.className=cls;if(txt!==undefined)n.textContent=txt;return n;}
function icon(key){const n=el("span","ab-icon");n.setAttribute("aria-hidden","true");n.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">'+paths[key]+'</svg>';return n;}
function button(label,cls,action,key){const b=el("button",cls||"btn");b.type="button";if(key)b.append(icon(key));b.append(document.createTextNode(label));b.addEventListener("click",action);return b;}
function guard(action){return async (...args)=>{try{return await action(...args);}catch(e){const message=e?.message || "操作失败，请重试";if(dialog.open){let msg=dialogInner.querySelector(".ab-modal-error");if(!msg){msg=el("p","ab-modal-error");msg.setAttribute("role","alert");dialogInner.append(msg);}msg.textContent=message;}else toast(message);}};}
function toast(text){clearTimeout(toast.timer);toastNode.textContent=String(text??"");toastNode.classList.add("ab-show");toast.timer=setTimeout(()=>toastNode.classList.remove("ab-show"),4200);}
function modal(title){if(dialog.open)dialog.close();dialogInner.replaceChildren();const header=el("div","ab-dhead"),h=el("h2","",title);h.id="ab-dialog-title";const close=button("","ab-icon-btn",()=>dialog.close(),"x");close.setAttribute("aria-label","关闭弹窗");header.append(h,close);dialogInner.append(header);dialog.showModal();return dialogInner;}
function modalText(s){return el("p","ab-help",s);}
dialog.addEventListener("click",e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();}});
document.querySelectorAll("[data-icon]").forEach(n=>n.replaceWith(icon(n.dataset.icon)));

let store,route="overview",ticket=0,cleanup=()=>{},mountNode=null,lastProject=null,lastList="",selectedNav=null;
const loaders={library:()=>import("./library.js"),blind:()=>import("./blind.js"),compare:()=>import("./compare.js"),report:()=>import("./report.js")};
const canon = v=>v==="import"?"library":Object.hasOwn(tags,v)?v:"overview";
const project=()=>{const s=store.get();return s.projects.find(p=>p.id===s.activeId);};
function navTo(name){const next=canon(name);if(location.hash!=="#"+next)location.hash=next;else if(route!==next)showRoute(next);}
function navLink(key){
 const [name,eng,ico]=tags[key],a=el("a","ab-navlink");a.href="#"+key;a.dataset.key=key;
 const label=el("span","ab-nav-name",name);a.append(icon(ico),label,el("small","",eng),el("i","ab-select-mark"));return a;
}
for(const key of Object.keys(tags))nav.append(navLink(key));
function getHash(){return canon(location.hash.slice(1));}
function projectForm(after=route==="overview"?"library":route){
 const wrap=modal("新建实验");wrap.append(modalText("一个实验对应一个创作任务。把同一组参考图、生成条件和候选作品放在一起比较。"));
 const form=el("form","ab-form"),label=el("label","","实验名称"),input=el("input");label.htmlFor=input.id="ab-new-title";input.placeholder="例如：飞羽 · 逆光全身构图";input.required=true;input.maxLength=LIMITS.title;input.autocomplete="off";
 const footer=el("div","ab-actions"),submit=el("button","btn ab-primary","创建实验");submit.type="submit";footer.append(button("取消","btn",()=>dialog.close()),submit);
 form.append(label,input,footer);wrap.append(form);input.focus();form.addEventListener("submit",guard(async e=>{
  e.preventDefault();const title=input.value.trim();if(!title){input.setCustomValidity("请输入实验名称");input.reportValidity();input.setCustomValidity("");return;}
  const p=makeProject(title);submit.disabled=true;
  try{await store.update(s=>{s.projects.push(p);s.activeId=p.id;});dialog.close();navTo(after);toast("实验已创建");}finally{submit.disabled=false;}
 }));
}
function exportBackup(){
 const data=store.exportJSON(),blob=new Blob([data],{type:"application/json"}),a=el("a");const url=URL.createObjectURL(blob);a.href=url;a.download="ArtBench-实验库-"+new Date().toISOString().slice(0,10)+".json";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);toast("已准备导出全库 JSON");
}
function confirmAction(title,info,label,action){
 const m=modal(title);m.append(modalText(info));const row=el("div","ab-actions"),go=button(label,"btn ab-danger",guard(async()=>{go.disabled=true;try{await action();dialog.close();}finally{go.disabled=false;}}));row.append(button("取消","btn",()=>dialog.close()),go);m.append(row);
}
function manage(){
 const m=modal("备份与管理"),state=store.get(),p=project();m.append(modalText("实验保存在此浏览器，不会自动跨设备同步。全库备份包含原始图片、提示词、模型名和评分。请妥善保管。"));
 const items=el("div","ab-tool-list");
 const tool=(title,sub,ic,click)=>{const b=el("button","ab-tool");b.type="button";const sp=el("span");sp.append(el("strong","",title),el("small","",sub));b.append(icon(ic),sp,icon("arrow"));b.addEventListener("click",guard(click));items.append(b);};
 tool("导出全库 JSON","导出全部 "+state.projects.length+" 个实验，包括原图","download",exportBackup);
 tool("从 JSON 恢复","替换当前实验库，导入前会再次确认","upload",()=>$("#ab-backup-file").click());
 if(p)tool("删除当前实验",p.title,"trash",()=>confirmAction("删除当前实验？","将删除「"+p.title+"」及其中全部作品和评分。其他实验不受影响；如需保留，请先导出备份。","删除实验",async()=>{await store.update(s=>{s.projects=s.projects.filter(x=>x.id!==p.id);if(s.activeId===p.id)s.activeId=s.projects[0]?.id??null;});toast("实验已删除");}));
 m.append(items);
}
$("#ab-backup-file").addEventListener("change",guard(async e=>{
 const file=e.target.files?.[0];e.target.value="";if(!file)return;if(file.size>240*1024*1024)throw new Error("备份过大，无法读取");
 confirmAction("替换整个实验库？","将使用「"+file.name+"」替换此浏览器中的全部实验。建议先导出备份。无效文件不会改变现有内容。","确认替换",async()=>{await store.importJSON(await file.text());await showRoute("overview");navTo("overview");toast("备份已恢复");});
}));
function updateShell(){
 const state=store.get(),anonymous=["blind","report","compare"].includes(route)&&!project()?.revealed,sig=JSON.stringify([anonymous,...state.projects.map(p=>[p.id,p.title])]);if(lastList!==sig){lastList=sig;const opts=state.projects.length?state.projects.map((p,i)=>new Option(anonymous?"实验 "+String(i+1).padStart(2,"0"):p.title,p.id)):[new Option("尚无实验","")];select.replaceChildren(...opts);}
 select.value=state.activeId||"";select.disabled=!state.projects.length;
 const msg=store.storageMessage;$("#ab-warning").hidden=!msg;$("#ab-warning").textContent=msg||"";
 $("#ab-storage").textContent=store.persistence==="memory"?"临时模式":"本机存储";document.body.classList.toggle("ab-temporary",store.persistence==="memory");
}
function startStage(key){if(project())navTo(key);else projectForm(key);}
function sectionHead(kicker,title,badge){const box=el("div","ab-section-head"),l=el("div");l.append(el("div","ab-kicker",kicker),el("h2","",title));box.append(l);if(badge)box.append(el("span","ab-chip",badge));return box;}
// Original, local calibration cards for the opt-in tour. No AI-generated material, requests or scores.
function demoCard(kind){
 const c=document.createElement("canvas");c.width=768;c.height=432;const g=c.getContext("2d");
 if(!g)throw new Error("此浏览器无法绘制示例图；仍可手动建实验并导入作品。");
 const ref=kind==="ref",alt=kind==="b";
 const pal=ref?["#354664","#9babb3","#f8ddad","#454f69","#32445b","#202d43"]:alt?["#7ca5b0","#f0ceb1","#f7e2bc","#a5ac9c","#718c85","#4c6876"]:["#192b50","#fb9676","#fff2c1","#99566a","#584c6c","#253958"];
 const grad=g.createLinearGradient(0,0,0,432);grad.addColorStop(0,pal[0]);grad.addColorStop(1,pal[1]);g.fillStyle=grad;g.fillRect(0,0,768,432);
 const disc=ref?[520,141,68]:alt?[306,208,127]:[518,126,76];g.fillStyle=pal[2];g.beginPath();g.arc(...disc,0,Math.PI*2);g.fill();
 function fill(poly,color){g.fillStyle=color;g.beginPath();poly.forEach(([x,y],i)=>i?g.lineTo(x,y):g.moveTo(x,y));g.closePath();g.fill();}
 for(let j=0;j<3;j++){
  const pts=[[0,432],[0,280+j*42]];for(let x=0;x<=784;x+=16){const h=236+j*49+40*Math.sin(x/123+j*1.6)+18*Math.sin(x/46+j*.7)+9*Math.cos(x/25+j*2);pts.push([x,h]);}pts.push([784,432]);fill(pts,pal[3+j]);
 }
 const x=alt?492:380,y=alt?193:176,sz=alt?1.5:1;
 g.save();g.translate(x,y);g.scale(sz,sz);g.rotate(alt?.16:-.06);
 g.strokeStyle=ref?"#d7ddc9":alt?"#d9ddd1":"#eab9a8";g.lineWidth=2;g.setLineDash([7,7]);g.beginPath();g.moveTo(-385,101);g.bezierCurveTo(-230,-4,-150,193,-53,32);g.stroke();g.setLineDash([]);
 fill([[-101,7],[119,-50],[-22,50]],ref?"#ffeed5":alt?"#ede8d4":"#fff8e5");
 fill([[119,-50],[-22,50],[-37,25]],ref?"#9facc0":alt?"#9db0b4":"#b0cbdc");
 fill([[119,-50],[-37,25],[-67,53]],ref?"#7588a3":alt?"#869ba4":"#6595b9");
 g.restore();return c.toDataURL("image/png");
}
async function openDemo(event){
 const b=event.currentTarget;b.disabled=true;
 try{
  const p=makeProject("教学示例 · 纸飞机越过暮色山谷");
  p.prompt="横版画面。保留纸飞机的折面轮廓，飞向右上方；日轮在右上，山脊压暗。比较两版的景别、轮廓光和冷暖层次。";
  p.notes="体验用素材：参考图和两张候选图均由本页程序绘制，不是 GPT Image 或 Nano Banana 的生成结果；两组来源标签均为虚构。所有评分由你填写。";
  p.refs=[{id:uid(),name:"构图参考 · 折纸航线",dataUrl:demoCard("ref")}];
  p.samples=["a","b"].map((key,i)=>({id:uid(),name:["教学样张 · 暮色","教学样张 · 薄雾"][i],model:["演示来源 A","演示来源 B"][i],prompt:p.prompt,notes:"程序绘制的示例素材，非真实模型输出。",dataUrl:demoCard(key)}));
  await store.update(s=>{s.projects.push(p);s.activeId=p.id;});navTo("blind");toast("已进入示例盲评。图片为程序绘制，不代表实际模型。");
 }finally{b.disabled=false;}
}
function createOverview(){
 const s=store.get(),p=project(),length=s.projects.length,wrap=el("div","ab-home");
 const hero=el("section","ab-hero");
 const copy=el("div","ab-hero-copy"),k=el("div","ab-kicker");k.append(el("i","ab-lit"),document.createTextNode("ARTBENCH  /  视觉实验室"));
 const h=el("h1","","先看作品，"),accent=el("span","","再看模型。");h.append(accent);
 const subtitle=el("p","","用同一份提示词和参考图，把不同模型的作品放在一起，匿名评分，再揭晓来源。");
 const actions=el("div","ab-hero-actions");actions.append(button(length?"新建实验":"创建第一个实验","btn ab-primary",()=>projectForm("library"),"plus"),length?button("恢复备份","ab-text-btn",()=>$("#ab-backup-file").click(),"archive"):button("体验示例","ab-text-btn",guard(openDemo),"eye"));copy.append(k,h,subtitle,actions);
 const proof=el("div","ab-proof");proof.append($("#ab-proof").content.cloneNode(true));
 hero.append(copy,proof);wrap.append(hero);
 const metrics=el("div","ab-metrics");const ct=s.projects.reduce((a,q)=>{a[0]+=q.samples.length;a[1]+=q.refs.length;a[2]+=q.samples.filter(x=>DIMENSIONS.every(d=>Number.isInteger(q.ratings[x.id]?.[d.id]))).length;return a;},[0,0,0]);
 for(const [num,title,tag,ico] of [[length,"实验项目","PROJECTS","folder"],[ct[0],"候选作品","CANDIDATES","image"],[ct[1],"参考图片","REFERENCES","stack"],[ct[2],"六项均已评分","FULLY SCORED","check"]]){
  const a=el("div","ab-metric"),head=el("div","ab-metric-head");head.append(icon(ico),el("span","",title));a.append(head,el("strong","",String(num)),el("small","",tag));metrics.append(a);
 }
 wrap.append(metrics);
 const flow=el("section","ab-workflow");flow.append(sectionHead("WORKFLOW  /  01","评测流程","四个步骤"));const cards=el("div","ab-steps");
 const flowSteps=[["library","准备素材","放入参考图、候选作品与提示词。"],["blind","匿名盲评","隐藏来源，只根据画面打分。"],["compare","细节对照","并排观察构图、用光与细节。"],["report","生成报告","汇总打分与笔记，导出结果。"]];
 for(const [i,[key,name,desc]] of flowSteps.entries()){
  const b=el("button","ab-step");b.type="button";b.addEventListener("click",()=>startStage(key));
  const top=el("span","ab-step-top");top.append(el("small","","0"+(i+1)),icon(tags[key][2]),icon("diag"));b.append(top,el("strong","",name),el("span","ab-step-desc",desc));cards.append(b);
 }
 flow.append(cards);wrap.append(flow);
 const shelf=el("section","ab-shelf");shelf.append(sectionHead("PROJECT INDEX  /  02","我的实验",String(length)+" 个实验"));
 if(!length){const em=el("div","ab-empty-index"),txt=el("div");txt.append(el("strong","","实验架还是空的"),el("p","","先建一个实验，再导入两张想比较的作品。"));em.append(icon("folder"),txt,button("新建实验","btn",()=>projectForm("library"),"plus"));shelf.append(em);}
 else {const list=el("div","ab-project-list");for(const q of [...s.projects].reverse()){const row=el("button","ab-project-row");row.type="button";row.append(icon("folder"));const text=el("span","ab-project-name");text.append(el("strong","",q.title),el("small","",q.samples.length+" 个作品 · "+q.refs.length+" 张参考图"));row.append(text);if(q.id===p?.id)row.append(el("small","ab-chip","当前"));row.append(icon("arrow"));row.addEventListener("click",guard(async()=>{if(q.id!==store.get().activeId)await store.update(st=>{st.activeId=q.id;});navTo("library");}));list.append(row);}shelf.append(list);}
 wrap.append(shelf);return wrap;
}
async function showRoute(name){
 const next=canon(name),seq=++ticket;try{cleanup?.();}catch(e){console.error(e);}cleanup=()=>{};route=next;updateShell();
 const node=el("div");node.className="ab-view ab-view-"+next;main.replaceChildren(node);mountNode=node;
 const title=tags[next][0];$("#ab-current").textContent=title;document.title=title+" · ArtBench";
 selectedNav?.removeAttribute("aria-current");selectedNav=nav.querySelector('[data-key="'+next+'"]');selectedNav?.setAttribute("aria-current","page");
 if(next==="overview"){node.append(createOverview());return;}
 if(!project()){node.append(sectionHead("ARTBENCH  /  "+tags[next][1],title));const empty=el("div","ab-no-project");empty.append(icon(tags[next][2]),el("h2","","先创建一个实验"),modalText("实验把同一创作任务的图片、提示词和评分放在一起。"),button("新建实验","btn ab-primary",()=>projectForm(next),"plus"));node.append(empty);return;}
 node.append(el("p","ab-help","正在打开"+title+"…"));
 try{
  const mod=await loaders[next]();if(seq!==ticket)return;node.replaceChildren();const cb=await mod.mount(node,{store,navigate:navTo,toast});
  if(seq===ticket)cleanup=typeof cb==="function"?cb:()=>{};else if(typeof cb==="function")cb();
 }catch(e){if(seq!==ticket)return;node.replaceChildren(el("h2","","无法打开"+title),modalText(e?.message||"未知错误"),button("重试","btn",()=>showRoute(next)));}
}
async function init(){
 store=await createStore();lastProject=store.get().activeId;
 select.addEventListener("change",guard(async()=>{try{const id=select.value;await store.update(s=>{s.activeId=id;});}catch(e){select.value=store.get().activeId||"";throw e;}}));
 $("#ab-add").addEventListener("click",()=>projectForm());$("#ab-tools").addEventListener("click",manage);
 updateShell();store.subscribe(()=>{
  updateShell();const id=store.get().activeId;
  if(lastProject!==id){lastProject=id;void showRoute(route);}
  else if(route==="overview"&&mountNode)mountNode.replaceChildren(createOverview());
 });
 window.addEventListener("hashchange",()=>{if(location.hash==="#content")return;void showRoute(getHash());});
 await showRoute(getHash());
}
init().catch(e=>{main.replaceChildren(el("h1","","工作空间未能启动"),modalText(e?.message||"请刷新页面重试"));});
