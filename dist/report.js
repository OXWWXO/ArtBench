import {jury} from './jury.js';
import { DIMENSIONS } from './store.js';

// Reports are projections, never raw project dumps. A blind report must not be
// able to reveal a model through filenames, notes, embedded images or metadata.
const dims = () => DIMENSIONS.map(({id,label}) => ({id,label}));
const str = x => typeof x === 'string' ? x : '';
const validScore = x => Number.isInteger(x) && x >= 1 && x <= 5;
const finiteMean = (sum, n) => n ? sum / n : null;
const fixed = x => x == null ? '—' : Number(x).toFixed(2);
const rubric = '六项等权（每项 1–5 分）。总分是六项均分，缺项不补零、不参加总排名；维度均分统计该项已有的所有评分。结果只描述本次人工主观评价，不代表模型整体能力。';
const blindNotice = '盲评未揭晓，不显示模型、文件名、缩略图或自由文本，以免暴露来源。';
const revealedNotice = '已揭晓，可查看来源、评语和本实验内的模型均值。';
export function blindLetter(index) {
  let n = index + 1, out = '';
  if (!Number.isSafeInteger(index)||index<0) return '—';
  while (n > 0) { n--; out = String.fromCharCode(65+n%26)+out; n = Math.floor(n/26); }
  return out;
}
function evidence(rows, dimensions) {
  return dimensions.map(d => {
    let sum = 0, n = 0;
    for (const r of rows) if (validScore(r.scores[d.id])) {sum += r.scores[d.id]; n++;}
    return {...d,n,mean:finiteMean(sum,n)};
  });
}
export function buildReport(project) {
  const p = project ?? {}, revealed = p.revealed === true, ds = dims();
  const samples = Array.isArray(p.samples) ? p.samples : [];
  const ids = new Map(samples.map(s => [s.id,s]));
  const assigned = Array.isArray(p.blindOrder) && p.blindOrder.length===ids.size && new Set(p.blindOrder).size===ids.size && p.blindOrder.every(id=>ids.has(id));
  const order = [...new Set([...(Array.isArray(p.blindOrder) ? p.blindOrder : []), ...ids.keys()])].filter(k => ids.has(k));
  const rows = order.map((id,i) => {
    const s=ids.get(id), r=p.ratings?.[id] || {}, scores=Object.fromEntries(ds.map(d=>[d.id,validScore(r[d.id])?r[d.id]:null]));
    const values=Object.values(scores).filter(validScore), n=values.length;
    const row={alias:blindLetter(i),n,scores,mean:n===ds.length ? finiteMean(values.reduce((a,b)=>a+b,0),n) : null,rank:null};
    if (revealed) Object.assign(row,{name:str(s.name),model:str(s.model).trim(),notes:str(r.notes),samplePrompt:str(s.prompt),sampleNotes:str(s.notes)});
    return row;
  });
  const ranked=rows.filter(r=>r.mean!==null).sort((a,b)=>b.mean-a.mean);
  for (let i=0;i<ranked.length;i++) ranked[i].rank=i && ranked[i-1].mean===ranked[i].mean ? ranked[i-1].rank : i+1;
  const report={type:'ArtBench evaluation',version:1,title:revealed ? (str(p.title)||'未命名实验') : '匿名评测报告',revealed,rubric,
    totals:{samples:rows.length,complete:ranked.length,partial:rows.filter(r=>r.n>0 && r.mean===null).length,untouched:rows.filter(r=>r.n===0).length},
    dimensions:evidence(rows,ds), rows:(revealed||assigned)?rows:[]};
  if (revealed) {
    report.prompt=str(p.prompt); report.notes=str(p.notes);
    const buckets=new Map();
    for(const row of rows) {if(!buckets.has(row.model)) buckets.set(row.model,[]); buckets.get(row.model).push(row);}
    report.models=[...buckets].map(([model,items])=>{
      const complete=items.filter(r=>r.mean!=null);
      return {model,samples:items.length,complete:complete.length,mean:finiteMean(complete.reduce((a,b)=>a+b.mean,0),complete.length),dimensions:evidence(items,ds)};
    });
  }
  return report;
}

const escaped = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Embedded reports support common raster formats only, not a remotely fetched URL
// or active SVG markup. base64 length and alphabet are checked as well.
export function safeImage(url) {
  if(typeof url!=='string' || url.length>32*1024*1024 || !/^data:image\/(png|jpeg|webp|gif|avif);base64,/i.test(url)) return '';
  const bits=url.slice(url.indexOf(',')+1);
  if (!bits.length || bits.length%4!==0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(bits)) return '';
  // Do not embed disguised text / SVG even behind an allowed declared MIME type.
  let head; try {head=atob(bits.slice(0,128));} catch {return '';}
  const mime=url.slice(11,url.indexOf(';')).toLowerCase();
  const ok=mime==='png'?head.startsWith('\x89PNG\r\n\x1a\n'):mime==='jpeg'?head.startsWith('\xff\xd8\xff'):
    mime==='gif'?/^GIF8[79]a/.test(head):mime==='webp'?head.startsWith('RIFF')&&head.slice(8,12)==='WEBP':
    head.slice(4,8)==='ftyp'&&(head.slice(8,12)==='avif'||head.slice(8,12)==='avis'||head.slice(16).match(/.{4}/gs)?.some(v=>v==='avif'||v==='avis'));
  return ok?url:'';
}
function imagesByAlias(project, report) {
  if(!report.revealed) return new Map();
  const samples=project?.samples||[], ids=new Map(samples.map(s=>[s.id,s]));
  const sorted=[...new Set([...(project?.blindOrder||[]),...ids.keys()])].filter(id=>ids.has(id));
  return new Map(sorted.map((id,i)=>[blindLetter(i),safeImage(ids.get(id)?.dataUrl)]));
}
const rowTitle = r => r.name || '作品 '+r.alias;
const rowState = r => r.mean!==null ? '完整' : (r.n ? '部分评分' : '未评分');
const byRank = list => [...list].sort((a,b)=>(a.rank??Infinity)-(b.rank??Infinity) || (b.n-a.n));
const csvField = val => {
  let s=String(val??'');
  // Neutralize spreadsheet formulas even behind whitespace/control characters.
  if (/^[\s\u0000-\u001f\ufeff]*[=+@-]/u.test(s) || /^[\t\r\n]/.test(s)) s="'"+s;
  return '"'+s.replace(/"/g,'""')+'"';
};
export function reportCSV(report) {
  const ds=report.dimensions, clear=report.revealed;
  const records=[['匿名代号',...(clear?['作品名称','模型']:[]),'状态','已评维度数',...ds.map(d=>d.label),'总均分','并列排名',...(clear?['评语']:[])]];
  for(const r of byRank(report.rows)) records.push([r.alias,...(clear?[r.name,r.model]:[]),rowState(r),r.n,...ds.map(d=>r.scores[d.id]),r.mean==null?'':fixed(r.mean),r.rank,...(clear?[r.notes]:[])]);
  return '\uFEFF'+records.map(s=>s.map(csvField).join(',')).join('\r\n')+'\r\n';
}
export const reportJSON = report => JSON.stringify(report,null,2);
const plainStyle = 'html{color-scheme:light}body{max-width:1000px;margin:40px auto;padding:0 22px;color:#172724;font:15px/1.65 system-ui,sans-serif}small,p{color:#435651}h1{font-size:2.5rem;line-height:1.15}h2{margin-top:2em}h3{margin-bottom:.3em}table{border-collapse:collapse;width:100%;font-size:14px}td,th{border-bottom:1px solid #cad7d2;padding:.5em .35em;text-align:left}article{padding:12px 0;border-bottom:1px solid #cad7d2;break-inside:avoid}img{max-width:160px;max-height:120px;object-fit:contain;float:right;margin:.4em}article::after{content:"";display:block;clear:both}.wrap{white-space:pre-wrap;overflow-wrap:anywhere}@media(max-width:650px){table{font-size:12px}td,th{padding:4px 2px}img{float:none}}@media print{body{margin:0;max-width:none}h2,h3{break-after:avoid}tr{break-inside:avoid}}';
function htmlRadar(ds) {
  const pt=(i,s)=>{const a=-Math.PI/2+i*2*Math.PI/ds.length;return [153+84*s*Math.cos(a),117+84*s*Math.sin(a)];};
  const points=s=>ds.map((d,i)=>pt(i,typeof s==='function'?s(d):s).map(n=>n.toFixed(2)).join(',')).join(' ');
  const rings=[1,2,3,4,5].map(j=>'<polygon fill="none" stroke="#cad8ce" points="'+points(j/5)+'"/>').join('');
  const axes=ds.map((d,i)=>{const [x,y]=pt(i,1),[tx,ty]=pt(i,1.2);return '<line x1="153" y1="117" x2="'+x+'" y2="'+y+'" stroke="#cad8ce"/><text x="'+tx+'" y="'+(ty+4)+'" text-anchor="'+(Math.abs(153-tx)<.1?'middle':(tx<153?'end':'start'))+'" font-size="11" fill="#40544b">'+escaped(d.label)+'</text>';}).join('');
  const shape=ds.every(d=>d.mean!=null)?'<polygon fill="#ceead4" fill-opacity=".72" stroke="#407b58" stroke-width="2" points="'+points(d=>d.mean/5)+'"/>':'';
  const dots=ds.map((d,i)=>{if(d.mean==null)return '';const [cx,cy]=pt(i,d.mean/5);return '<circle cx="'+cx+'" cy="'+cy+'" r="3" fill="#376f50"/>';}).join('');
  return '<svg viewBox="0 0 306 238" width="306" style="max-width:100%" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="六维均分雷达图">'+rings+axes+shape+dots+'</svg>';
}
function htmlEvidence(list) {
  return '<table><thead><tr><th>维度</th><th>均分 / 5</th><th>评分数 n</th></tr></thead><tbody>'+
    list.map(d=>'<tr><th scope="row">'+escaped(d.label)+'</th><td>'+fixed(d.mean)+'</td><td>'+d.n+'</td></tr>').join('')+'</tbody></table>';
}
export function reportHTML(report, imageMap = new Map()) {
  const {totals:t,revealed:clear}=report;
  const section=(name,content)=>'<h2>'+escaped(name)+'</h2>'+content;
  const txt=(label,v)=>v?'<p class="wrap"><b>'+escaped(label)+'：</b>'+escaped(v)+'</p>':'';
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; style-src &#39;unsafe-inline&#39;; img-src data:"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+escaped(report.title)+' · ArtBench</title><style>'+plainStyle+'</style></head><body>'+
  '<small>ARTBENCH / 人工盲评实验记录</small><h1>'+escaped(report.title)+'</h1><p>'+escaped(clear?revealedNotice:blindNotice)+'</p><p>'+escaped(rubric)+'</p><p>作品 '+t.samples+' · 完整 '+t.complete+' · 部分 '+t.partial+' · 未评 '+t.untouched+'</p>'+
  (clear?txt('共同提示词',report.prompt)+txt('实验备注',report.notes):'')+
  section('六维表现',htmlRadar(report.dimensions)+htmlEvidence(report.dimensions))+
  (clear?section('模型汇总',report.models.map(m=>'<h3>'+escaped(m.model||'未标注模型')+'</h3><p>完整作品均分 '+fixed(m.mean)+' / 5；纳入 '+m.complete+' / '+m.samples+' 份。</p>'+htmlEvidence(m.dimensions)).join('')||'<p>暂无作品。</p>'):'')+
  section('逐件评分',byRank(report.rows).map(r=>{
    const img=clear?safeImage(imageMap.get(r.alias)):'';
    return '<article>'+(img?'<img alt="作品预览" src="'+escaped(img)+'">':'')+'<h3>'+escaped(rowTitle(r))+'</h3><p>代号 '+escaped(r.alias)+(clear?' · '+escaped(r.model||'未标注模型'):'')+' · '+rowState(r)+'（'+r.n+'/6） · '+(r.rank?'排名 #'+r.rank+' · 总均分 '+fixed(r.mean):'不参与排名')+'</p><p>'+report.dimensions.map(d=>escaped(d.label)+' '+(r.scores[d.id]??'—')).join(' ｜ ')+'</p>'+(clear?txt('评语',r.notes)+txt('作品提示词',r.samplePrompt)+txt('作品备注',r.sampleNotes):'')+'</article>';
  }).join('')||(t.samples?'<p>进入盲评后分配匿名代号。</p>':'<p>暂无作品。</p>'))+'</body></html>';
}
// Constant filenames avoid including raw project names in downloads/history.
function download(body,type,ext) {
  const url=URL.createObjectURL(new Blob([body],{type}));
  const a=document.createElement('a'); a.href=url; a.download='ArtBench-report.'+ext;
  document.body.append(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url),10000);
}
function node(tag,cls,txt) {
  const n=document.createElement(tag); if(cls)n.className=cls; if(txt!=null)n.textContent=String(txt); return n;
}
function push(parent,...children){parent.append(...children);return parent;}
function action(label,fn,primary=false) {const b=node('button','abr-btn'+(primary?' abr-primary':''),label);b.type='button';b.addEventListener('click',fn);return b;}
function heading(kicker,title,caption) {return push(node('div','abr-heading'),node('div','abr-kicker',kicker),node('h3','',title),node('p','abr-muted',caption));}
function radar(dimensions) {
  const ns='http://www.w3.org/2000/svg',svg=(name,attrs)=>{const e=document.createElementNS(ns,name);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));return e;};
  const plot=svg('svg',{viewBox:'0 0 306 238',class:'abr-radar',role:'img','aria-label':'六维均分雷达图，刻度 0 到 5。缺失维度不画，完整数值见相邻条形图。'});
  const point=(i,unit)=>{const angle=-Math.PI/2 + i*Math.PI*2/dimensions.length;return [153+Math.cos(angle)*84*unit,117+Math.sin(angle)*84*unit];};
  const polygon=(ring,attrs)=>svg('polygon',{points:dimensions.map((d,i)=>point(i,ring).join(',')).join(' '),...attrs});
  for(let step=1;step<=5;step++) plot.append(polygon(step/5,{class:step===5?'abr-radar-outer':'abr-radar-grid'}));
  dimensions.forEach((dim,i)=>{
    const [x,y]=point(i,1),[tx,ty]=point(i,1.18),anchor=Math.abs(tx-153)<.1?'middle':(tx>153?'start':'end');
    plot.append(svg('line',{x1:153,y1:117,x2:x,y2:y,class:'abr-radar-grid'}));
    const label=svg('text',{x:tx,y:ty+4,'text-anchor':anchor,class:'abr-radar-label'});label.textContent=dim.label;plot.append(label);
  });
  if(dimensions.every(d=>d.mean!=null)) plot.append(svg('polygon',{points:dimensions.map((d,i)=>point(i,d.mean/5).join(',')).join(' '),class:'abr-radar-data'}));
  dimensions.forEach((dim,i)=>{if(dim.mean!=null){const [cx,cy]=point(i,dim.mean/5);plot.append(svg('circle',{cx,cy,r:3.5,class:'abr-radar-dot'}));}});
  return plot;
}
function chart(dimensions) {
  const box=node('div','abr-bars');
  dimensions.forEach(d=>{
    const line=node('div','abr-bar-row');
    const fill=node('i');fill.style.width=(d.mean==null?0:d.mean*20)+'%';
    const bar=push(node('span','abr-bar'),fill);bar.setAttribute('aria-hidden','true');
    push(line,node('span','abr-dim-name',d.label),bar,node('strong','abr-num',fixed(d.mean)),node('span','abr-n','n='+d.n));box.append(line);
  });
  return box;
}
async function smallPreviews(images) {
  // Re-encode small pixels rather than embedding original imports or their metadata.
  const thumbs=new Map();
  for(const [key,src] of images) {
    if(!src)continue;
    let timeout, img;
    try {
      img=new Image();
      const decoded=new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=reject;timeout=setTimeout(()=>reject(new Error('timeout')),3000);});
      img.src=src;await decoded;
      const w=img.naturalWidth,h=img.naturalHeight;if(!w||!h)continue;
      const ratio=Math.min(1,360/Math.max(w,h)),canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(w*ratio));canvas.height=Math.max(1,Math.round(h*ratio));
      const g=canvas.getContext('2d');if(!g)continue;g.drawImage(img,0,0,canvas.width,canvas.height);
      const small=canvas.toDataURL('image/webp',.75);if(safeImage(small))thumbs.set(key,small);
      canvas.width=canvas.height=1;
    }catch{/* Unreadable artwork is omitted, never substitute the private source. */}
    finally{clearTimeout(timeout);if(img){img.onload=img.onerror=null;img.removeAttribute('src');}}
  }
  return thumbs;
}
async function printReport(htmlFactory,notify) {
  const w=window.open('','_blank');
  if(!w){notify?.('打印窗口被拦截。可先导出 HTML，用浏览器打开后打印。');return;}
  w.opener=null;
  w.document.body.textContent='正在准备打印报告…';
  let html;try{html=await htmlFactory();}catch{w.close();notify?.('打印报告准备失败，请重试。');return;}
  if(w.closed)return;
  w.document.open();w.document.write(html);w.document.close();
  // Wait for inline artwork to decode before dispatching browser print.
  const ready=[...w.document.images].map(i=>typeof i.decode==='function'?i.decode().catch(()=>{}):Promise.resolve());
  Promise.all(ready).then(()=>{if(!w.closed) {w.focus();w.print();}});
}

export function mount(container,ctx) {
  let active=true;
  const redraw=()=>{if(active)render(container,ctx);};
  redraw();
  const unsubscribe=ctx.store.subscribe?.(redraw);
  return ()=>{active=false;unsubscribe?.();};
}
function render(container,ctx) {
  const state=ctx.store.get(), p=state.projects.find(p=>p.id===state.activeId);
  const root=node('section','artbench-report');container.replaceChildren(root);
  const nav=(k)=>()=>ctx.navigate(k);
  if(!p){push(root,heading('REPORT / 评测报告','还没有实验','先导入提示词和待评作品，再开始第一轮盲评。'),action('前往作品库',nav('library'),true));return;}
  const r=buildReport(p),t=r.totals,imgs=imagesByAlias(p,r);
  const header=node('header','abr-header');
  const headText=push(node('div'),node('span','abr-kicker','ARTBENCH  /  ANALYSIS'),node('h2','','评测报告'),node('p','abr-subtitle',r.revealed?r.title:'当前实验 · 匿名结果'));
  push(header,headText,node('span','abr-status',r.revealed?'已揭晓':'盲评中'));root.append(header);
  const metrics=node('div','abr-metrics');
  [['导入作品',t.samples],['完整评分',t.complete],['部分评分',t.partial],['尚未评分',t.untouched]].forEach(([k,v])=>metrics.append(push(node('div','abr-metric'),node('small','',k),node('b','',v))));
  root.append(metrics);
  const notice=push(node('div','abr-notice'),node('b','',r.revealed?'关于本报告':'匿名模式'),node('span','',r.revealed?rubric:blindNotice+' '+rubric)); root.append(notice);
  const panel=node('section','abr-panel');
  push(panel,heading('01 / PROFILE','六维表现','每条显示该维度的平均分，满分 5 分。n 表示实际评分的作品数。'),push(node('div','abr-profile'),radar(r.dimensions),chart(r.dimensions))); root.append(panel);
  const works=node('section','abr-panel');
  push(works,heading('02 / SAMPLES','作品评分','只有六项都评完的作品才进入排名。均分相同并列；展开可查看评分依据。'));
  if(!t.samples) push(works,node('p','abr-muted','还没有待评作品。'),action('去导入作品',nav('library'),true));
  if(t.samples&&!r.rows.length)works.append(node('p','abr-muted','首次进入盲评时会随机分配匿名代号。'));
  if(t.samples&&!t.complete) push(works,node('p','abr-muted','尚无完整评分，暂不生成排名。'),action('继续盲评',nav('blind'),true));
  for(const a of byRank(r.rows)){
    const d=node('details','abr-work');
    const g=node('summary');
    const score=a.mean==null?(a.n?'部分评分':'未评分'):fixed(a.mean)+' / 5';
    push(g,node('span','abr-rank',a.rank?'#'+a.rank:'—'),push(node('span','abr-name'),node('b','',rowTitle(a)),node('small','',r.revealed?(a.model||'未标注模型')+' · 代号 '+a.alias:'匿名作品')),push(node('span','abr-mean'),node('b','',score),node('small','',a.n+'/6 项')));
    d.append(g);
    const body=node('div','abr-detail');
    if(r.revealed&&imgs.get(a.alias)) {const pic=node('img','abr-thumb');pic.src=imgs.get(a.alias);pic.alt='作品预览';pic.loading='lazy';body.append(pic);}
    const chips=node('div','abr-scores');for(const dim of r.dimensions) chips.append(node('span','',dim.label+' '+(a.scores[dim.id]??'—')));body.append(chips);
    if(r.revealed) {if(a.notes)body.append(node('p','abr-text','评语：'+a.notes));if(a.samplePrompt)body.append(node('p','abr-text','作品提示词：'+a.samplePrompt));if(a.sampleNotes)body.append(node('p','abr-text','作品备注：'+a.sampleNotes));}
    d.append(body);works.append(d);
  }
  root.append(works);
  const models=node('section','abr-panel');
  models.append(heading('03 / GROUPS','模型汇总','整体均分只计完整作品；分维度均分可包含部分评分。各组样本数可能不同。'));
  if(!r.revealed)models.append(node('p','abr-muted','完成盲评并揭晓后，才会显示模型分组。'));
  else if(!r.models.length)models.append(node('p','abr-muted','暂无可汇总的作品。'));
  else r.models.forEach(m=>{
    const d=node('details','abr-model');
    const g=push(node('summary'),node('b','',m.model||'未标注模型'),node('span','abr-model-stat','完整 '+m.complete+' / '+m.samples+'　·　'+fixed(m.mean)+' / 5'));
    push(d,g,chart(m.dimensions));models.append(d);
  });
  root.append(models);
  if(r.revealed){
    const panel=node('section','abr-panel'), input=node('input'), area=node('div');
    input.type='file';input.multiple=true;input.accept='.json';
    panel.append(heading('PANEL / 多人评分','按任务汇总模型表现','选择全部已揭晓 JSON，每位评委每个任务一份。同标题与提示词归为一组，模型和作品名需一致。请自行去重。'),input,area);
    input.onchange=async()=>{
      area.replaceChildren();
      try{
        const files=[...input.files];
        if(files.length>40||files.reduce((n,f)=>n+f.size,0)>12000000)throw Error();
        const groups=jury(await Promise.all(files.map(async f=>JSON.parse(await f.text()))));
        for(const g of groups){
          area.append(node('h3','',g.task+' · '+g.judges+' 人 · 两两差 ≤1 分比例 '+(g.agreement==null?'—':(g.agreement*100).toFixed(1)+'%')));
          for(const row of g.rows){
            area.append(node('p','',row.model+' · 均分 '+fixed(row.mean)+' · 名次 95% 区间 '+(row.interval?.join('–')||'需多人')),
              radar(dims().map((d,i)=>({...d,mean:row.axes[i],n:g.judges}))));
          }
        }
        area.append(node('p','','按评委整组重采样 500 次，区间仅描述本批评委的不确定性。少量评委时不宜外推。'));
      }catch{area.textContent='请检查文件大小、揭晓状态、完整六项分数及同一任务的作品名称与模型。'}
    };
    root.append(panel);
  }
  const exp=node('section','abr-panel');exp.append(heading('04 / EXPORT','带走本次报告',r.revealed?'HTML 含作品预览；CSV 保存逐件评分，JSON 保存汇总、提示词与评语。分享前请检查内容。':'导出仅包含匿名代号及评分，不包含图像、模型名称、提示词或评语。'));
  const actions=node('div','abr-actions');
  let thumbs;
  const getHTML=async()=>reportHTML(r,await (thumbs??=smallPreviews(imgs)));
  const saveHTML=async e=>{const b=e.currentTarget;b.disabled=true;b.textContent='准备报告…';try{download(await getHTML(),'text/html;charset=utf-8','html');}catch{ctx.toast?.('无法导出 HTML，请重试。');}finally{b.disabled=false;b.textContent='下载 HTML';}};
  push(actions,action('下载 HTML',saveHTML,true),action('导出 CSV',()=>download(reportCSV(r),'text/csv;charset=utf-8','csv')),action('导出 JSON',()=>download(reportJSON(r),'application/json','json')),action('打印报告',()=>printReport(getHTML,ctx.toast)));push(exp,actions);root.append(exp);
}
