import { DIMENSIONS } from './store.js';

// The persisted order contains opaque IDs only. No derived alias, file name or model
// gets stored in the ratings; a rating always belongs to its original sample ID.
export function shuffle(values, rng = Math.random) {
  const items = [...values];
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.max(0, Math.floor(rng() * (i + 1))));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}
export function validOrder(order, samples) {
  const ids = new Set(samples.map(s => s.id));
  return Array.isArray(order) && order.length === samples.length &&
    new Set(order).size === samples.length && order.every(id => ids.has(id));
}
export function blindAlias(i) {
  if (!Number.isSafeInteger(i) || i < 0) return '—';
  let label = '';
  do { label = String.fromCharCode(65 + i % 26) + label; i = Math.floor(i / 26) - 1; } while (i >= 0);
  return label;
}
export const validScore = n => Number.isInteger(n) && n >= 1 && n <= 5;
export const scoredCount = r => DIMENSIONS.filter(({id}) => validScore(r?.[id])).length;
export const allScored = p => p.samples.length > 0 && p.samples.every(s => scoredCount(p.ratings?.[s.id]) === DIMENSIONS.length);
const getActive = store => { const s = store.get(); return s.projects.find(p => p.id === s.activeId); };
const imageSource = s => typeof s === 'string' && /^data:image\/(?:png|jpeg|jpg|webp|gif|avif|svg\+xml)(?:[,;])/i.test(s) ? s : '';
const el = (tag, cls, content) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (content != null) node.textContent = String(content);
  return node;
};
const button = (label, handler, cls = 'bl-btn') => {
  const b = el('button', cls, label); b.type = 'button'; b.addEventListener('click', handler); return b;
};
const add = (parent, ...children) => { parent.append(...children); return parent; };
const eyebrow = text => el('div','bl-eyebrow',text);
const hint = text => el('p','bl-muted',text);
const sessionKey = id => 'artbench.blind.cursor.' + id;
function getCursor(p) {
  try { const saved = sessionStorage.getItem(sessionKey(p.id)); const i = p.blindOrder.indexOf(saved); if (i >= 0) return i; } catch {}
  const incomplete = p.blindOrder.findIndex(id => scoredCount(p.ratings?.[id]) < DIMENSIONS.length);
  return Math.max(0, incomplete);
}

export function mount(container, {store, navigate, toast = () => {}}) {
  let alive = true, p = getActive(store), idx = 0;
  let refresh = () => {}, closeOverlay = () => {}, inFlight = null, failed = false, busy = false;
  let groups = new Map(), queued = new Map();
  const shell = el('section','ab-blind');
  container.replaceChildren(shell);
  function stateMessage(title, body, action, onAction) {
    const box = add(el('div','bl-empty'), eyebrow('ARTBENCH  /  BLIND REVIEW'), el('h2','',title), hint(body));
    if (action) box.append(button(action,onAction,'bl-btn bl-primary'));
    shell.replaceChildren(box);
  }
  async function changeProject(mutator) {
    const id = p.id;
    await store.update(draft => {
      const project = draft.projects.find(entry => entry.id === id);
      if (!project) throw new Error('该实验已不存在');
      mutator(project);
    });
  }
  // Merge rapid notes and score edits behind the currently executing storage
  // transaction. First input starts a write immediately; failures preserve dirty data.
  function flush() {
    if (inFlight) return inFlight;
    if (!queued.size) return Promise.resolve(!failed);
    failed = false;
    const run = async () => {
      while (queued.size) {
        const batch = queued; queued = new Map();
        try {
          await changeProject(project => {
            project.ratings ||= {};
            const allowed = new Set(project.samples.map(s => s.id));
            for (const [id, patch] of batch) {
              if (!allowed.has(id)) continue;
              project.ratings[id] = {...(project.ratings[id] || {}), ...patch};
            }
          });
        } catch {
          for (const [id, patch] of batch) queued.set(id,{...patch,...(queued.get(id) || {})});
          failed = true;
          if (alive) toast('评分没有保存成功。请留在此页，点击「重试保存」。');
          return false;
        }
      }
      return true;
    };
    inFlight = run().finally(() => { inFlight = null; if (alive) refresh(); });
    return inFlight;
  }
  function record(id, key, value) {
    if (p.revealed || busy) return;
    groups.set(id,{...(groups.get(id) || {}),[key]:value});
    queued.set(id,{...(queued.get(id) || {}),[key]:value});
    flush(); refresh();
  }
  const currentRating = id => groups.get(id) || {};
  const complete = () => p.samples.length > 0 && p.samples.every(s => scoredCount(currentRating(s.id)) === DIMENSIONS.length);
  function updateSnapshot(data) {
    p = data;
    groups = new Map(p.samples.map(s => [s.id,{...(p.ratings?.[s.id] || {})}]));
  }
  function clickTo(view) { return () => navigate(view); }
  function goto(i) {
    if (i < 0 || i >= p.blindOrder.length || busy) return;
    idx = i;
    try { sessionStorage.setItem(sessionKey(p.id), p.blindOrder[idx]); } catch {}
    render();
    shell.querySelector('.bl-image')?.focus({preventScroll:true});
  }
  // Dialog content is deliberately anonymous even for a reference image.
  function zoom(src, label) {
    closeOverlay();
    const overlay = el('dialog','bl-lightbox'); overlay.setAttribute('aria-label',label+'放大预览');
    const im = el('img'); im.src=src; im.alt=label; im.referrerPolicy='no-referrer';
    const abandon = button('关闭 ×', () => overlay.close()); abandon.autofocus=true;
    const finish = () => { overlay.remove(); closeOverlay=()=>{}; };
    overlay.addEventListener('close',finish,{once:true});
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.close(); });
    add(overlay,add(el('div','bl-modal-body'),add(el('div','bl-modal-head'),el('strong','',label),abandon),im));
    shell.append(overlay);
    if (typeof overlay.showModal === 'function') overlay.showModal();
    else {overlay.setAttribute('open',''); abandon.onclick=finish;}
    closeOverlay = () => {if (overlay.open && overlay.close) overlay.close(); overlay.remove();};
  }
  function frame(data, label, ref = false) {
    const src = imageSource(data);
    if (!src) return add(el('div',ref ? 'bl-thumb bl-missing' : 'bl-image bl-missing'),el('span','', '无法预览此图片'));
    const b = button('',() => zoom(src,label),ref ? 'bl-thumb' : 'bl-image');
    b.setAttribute('aria-label','放大' + label);
    const im = el('img'); im.alt=label; im.src=src; im.decoding='async'; im.referrerPolicy='no-referrer';
    im.addEventListener('error', () => { b.disabled=true; b.replaceChildren(el('span','bl-muted','图片无法解码，请在作品库重新导入')); });
    b.append(im);
    if (!ref) b.append(el('span','bl-zoom','⤢ 放大'));
    return b;
  }
  async function reveal() {
    if (!alive || busy || p.revealed || !complete()) return;
    busy=true; refresh();
    try {
      if (!(await flush())) return;
      await changeProject(project => {
        if (!validOrder(project.blindOrder,project.samples) || !allScored(project)) throw new Error('尚有作品未完成评分，请重新进入盲评。');
        project.revealed=true;
      });
      if (!alive) return;
      const latest = getActive(store);
      if (!latest || latest.id !== p.id) return;
      updateSnapshot(latest); render(); toast('已揭晓身份，评分已锁定');
    } catch (error) { if(alive) toast(error.message || '揭晓失败，请重试'); }
    finally {busy=false; if(alive)refresh();}
  }
  async function restart() {
    if (busy || !p.revealed || !window.confirm('重新盲评会清空本轮所有评分与评语，并重新随机排序。请先导出你需要保留的报告。确定重新开始？')) return;
    busy=true;refresh();
    try {
      await changeProject(project => {
        project.blindOrder=shuffle(project.samples.map(s=>s.id));
        project.ratings={};project.revealed=false;
      });
      if (!alive) return;
      const latest=getActive(store);if(!latest || latest.id!==p.id)return;
      updateSnapshot(latest); idx=0;
      try {sessionStorage.removeItem(sessionKey(p.id));} catch {}
      render(); toast('已清空本轮评分并重新排序');
    } catch {if(alive)toast('重新开始失败，原评分未改动');}
    finally {busy=false;if(alive)refresh();}
  }
  function render() {
    if(!alive)return;
    closeOverlay(); refresh=()=>{};
    const blind=!p.revealed, id=p.blindOrder[idx], candidate=p.samples.find(s=>s.id===id);
    if (!candidate) return stateMessage('还没有候选作品','先导入同一任务的生成结果，再匿名评分。','去作品库',clickTo('library'));
    const alias=blindAlias(idx), quantity=p.samples.length, max=DIMENSIONS.length;
    const head=el('header','bl-head');
    add(head,add(el('div'),eyebrow('02  /  BLIND REVIEW'),el('h1','','盲评工作台'),
      hint(blind ? '先看作品，再看模型。逐张按同一把尺子评分。' : '本轮已揭晓。匿名编号与原始评分保留，可前往报告查看完整对比。')));
    const status=el('strong','bl-progress-n'), bar=el('progress','bl-progress-bar');
    bar.max=quantity;bar.setAttribute('aria-label','已完成评分的作品数');
    head.append(add(el('div','bl-overall'),eyebrow('本轮进度'),status,bar));
    const strip=el('nav','bl-strip');strip.setAttribute('aria-label','匿名作品导航');
    const tabs=p.blindOrder.map((sid,i)=>{
      const tab=button(blindAlias(i),()=>goto(i),'bl-tab');if(i===idx)tab.setAttribute('aria-current','true');
      strip.append(tab);return tab;
    });
    const stage=el('section','bl-stage');
    add(stage,add(el('header','bl-stage-title'),add(el('div'),eyebrow('SPECIMEN  /  '+String(idx+1).padStart(2,'0')),el('h2','','作品 '+alias)),el('span','bl-badge',blind?'身份隐藏':'已揭晓')),frame(candidate.dataUrl,'作品 '+alias));
    const prev=button('← 上一张',()=>goto(idx-1)), next=button('下一张 →',()=>goto(idx+1));
    prev.disabled=idx===0; next.disabled=idx===quantity-1;
    add(stage,add(el('div','bl-stage-nav'),prev,el('span','bl-counter',(idx+1)+' / '+quantity),next));
    const info=el('section','bl-context');
    add(info,eyebrow('共同评测条件'),el('h3','','提示词与参考图'));
    const promptBody=el('p','bl-prompt',p.prompt || '未填写共同提示词');info.append(promptBody);
    if(p.refs?.length) {
      const gallery=el('div','bl-refs');
      p.refs.forEach((ref,i)=>gallery.append(frame(ref.dataUrl,'参考图 '+(i+1),true)));
      info.append(gallery);
    } else info.append(hint('没有参考图；如需核对角色身份，可先到作品库补充。'));
    const left=add(el('div','bl-left'),stage,info);
    const scorePanel=el('section','bl-score');scorePanel.setAttribute('aria-label','作品 '+alias+' 的评分');
    const itemProgress=el('span','bl-badge');
    add(scorePanel,add(el('header','bl-score-head'),add(el('div'),eyebrow('SCORECARD  /  '+alias),el('h2','',blind?'逐项评分':'本轮评分')),itemProgress),
      hint(blind?'每项 1–5 分：1 分明显不符，3 分基本达到，5 分充分达到。六项必填，评语选填。':'揭晓后评分锁定，以免模型身份影响判断。'));
    const rowList=[];
    for(const dim of DIMENSIONS) {
      const row=el('fieldset','bl-row'), title=el('legend','',dim.label);
      const desc=el('p','bl-desc',dim.description);
      const opts=el('div','bl-scale'), inputs=[];
      for(let v=1;v<=5;v++) {
        const lbl=el('label','bl-option'), r=el('input');
        r.type='radio';r.name='bl-score-'+dim.id;r.value=String(v);r.disabled=!blind;
        r.setAttribute('aria-label',dim.label+' '+v+' 分');
        r.addEventListener('change',()=>{if(r.checked)record(id,dim.id,v);});
        add(lbl,r,el('span','',v));opts.append(lbl);inputs.push(r);
      }
      rowList.push([dim.id,inputs]);add(row,title,desc,opts);scorePanel.append(row);
    }
    const notes=el('textarea','bl-notes');notes.rows=2;notes.maxLength=4000;notes.readOnly=!blind;
    notes.placeholder=blind?'例如：逆光压住了侧脸，但白翼耳饰仍然清楚。':'本次未记录评语';
    notes.value=currentRating(id).notes || '';
    notes.addEventListener('input',()=>record(id,'notes',notes.value));
    const saved=el('span','bl-save');saved.setAttribute('role','status');
    const retry=button('重试保存',()=>{flush();refresh();},'bl-link');
    add(scorePanel,add(el('label','bl-note-label'),el('span','','观察笔记 · 选填'),notes),add(el('div','bl-save-row'),saved,retry));
    const footer=el('section','bl-finish'), summary=el('p','bl-summary');
    const action=blind?button('揭晓模型身份',reveal,'bl-btn bl-primary'):button('查看对比报告 →',clickTo('report'),'bl-btn bl-primary');
    add(footer,add(el('div'),eyebrow(blind?'REVEAL  /  锁定并揭晓':'RESULT  /  揭晓结果'),summary),action);
    const map=el('ul','bl-identities');
    if(!blind) {
      for(const [i,sid] of p.blindOrder.entries()) {
        const s=p.samples.find(item=>item.id===sid);
        map.append(add(el('li'),el('b','',blindAlias(i)),el('strong','',s?.model || '未填模型'),el('span','bl-id-name',s?.name || '未命名作品')));
      }
      footer.append(map,button('重新盲评…',restart,'bl-link bl-reset'));
    }
    refresh=()=>{
      const n=p.samples.filter(s=>scoredCount(currentRating(s.id))===max).length, total=n===quantity;
      status.textContent=n+' / '+quantity+' 张已评完';bar.value=n;
      itemProgress.textContent=scoredCount(currentRating(id))+' / '+max+' 项';
      for(const [k,opts] of rowList) opts.forEach((r,i)=>{r.checked=currentRating(id)[k]===i+1;r.disabled=!blind||busy;});
      tabs.forEach((tab,i)=>{
        const done=scoredCount(currentRating(p.blindOrder[i]))===max;
        tab.classList.toggle('bl-done',done);
        tab.setAttribute('aria-label','作品 '+blindAlias(i)+(done?'，已完成评分':'，未完成评分'));
      });
      const st=failed?'保存失败':inFlight?'正在保存…':blind?'自动保存至此浏览器':'评分已锁定';
      if(saved.textContent!==st)saved.textContent=st;
      retry.hidden=!failed;notes.readOnly=!blind||busy;
      summary.textContent=blind?(total?'所有作品均已评完。揭晓后将显示模型与作品名，并锁定本轮评分。':'还需完成 '+(quantity-n)+' 张作品的六项评分，揭晓前不显示模型与文件名。'):'以下是本轮编号对应的模型与作品。';
      action.disabled=busy||(blind&&(!total||failed));
      prev.disabled=busy||idx===0;next.disabled=busy||idx===quantity-1;
    };
    const grid=add(el('div','bl-grid'),left,scorePanel);
    shell.replaceChildren(head,strip,grid,footer);
    refresh();
  }
  shell.addEventListener('keydown',e=>{
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey ||
        e.target.closest?.('input,textarea,select,dialog,[contenteditable="true"]')) return;
    if(e.key==='ArrowRight' || e.key==='ArrowLeft'){e.preventDefault();goto(idx+(e.key==='ArrowRight'?1:-1));}
  });
  async function start() {
    if(!p){stateMessage('尚未选择实验','到作品库新建实验，导入参考图和候选作品后即可开始盲评。','去作品库',clickTo('library'));return;}
    if(!p.samples.length){stateMessage('这个实验还没有候选作品','导入至少一张生成结果即可评分；对比模型时，建议使用相同提示词和参考图。','去导入作品',clickTo('library'));return;}
    if(!validOrder(p.blindOrder,p.samples) || (p.revealed && !allScored(p))) {
      stateMessage('正在准备盲评','正在为本轮分配匿名编号…');
      try {
        const pid=p.id;
        await changeProject(project=>{
          if(!validOrder(project.blindOrder,project.samples)){
            project.blindOrder=shuffle(project.samples.map(s=>s.id));project.revealed=false;
          }
          if(!allScored(project))project.revealed=false;
        });
        if(!alive)return;
        const latest=getActive(store);if(!latest||latest.id!==pid)return;
        p=latest;
      } catch {if(alive)stateMessage('还没能保存匿名顺序','为避免刷新后编号错位，需先保存本轮顺序。请重试。','重试',start);return;}
    }
    updateSnapshot(p);idx=getCursor(p);render();
  }
  void start();
  return () => {alive=false;closeOverlay();if(queued.size&&!failed)flush();};
}
