// Read-only comparison workspace. The same blind labels are used in every viewer.
export function blindCode(i) {
  if (!Number.isSafeInteger(i) || i < 0) return '—';
  let out = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
}
export function orderedSamples(project) {
  const samples = project?.samples || [];
  const byId = new Map(samples.map(s => [s.id, s]));
  const seen = new Set(), out = [];
  for (const id of [...(project?.blindOrder || []), ...byId.keys()]) {
    if (!seen.has(id) && byId.has(id)) {
      seen.add(id);
      out.push(byId.get(id));
    }
  }
  return out;
}
export function publicLabel(sample, index, revealed) {
  const code = blindCode(index);
  if (!revealed) return '作品 ' + code;
  const info = [sample?.model, sample?.name].filter(Boolean);
  return info.length ? code + ' · ' + info.join(' / ') : '作品 ' + code;
}
export function localImage(src) {
  if (typeof src !== 'string') return '';
  return /^data:image\/(?:png|jpe?g|webp|gif|avif);base64,/i.test(src.slice(0,80)) ? src : '';
}
export function selectPair(pair, side, index, count) {
  if ((side !== 0 && side !== 1) || !Number.isInteger(index) || index < 0 || index >= count) return pair.slice();
  const other = 1 - side, next = pair.slice();
  if (count > 1 && pair[other] === index) next[other] = pair[side];
  next[side] = index;
  return next;
}
const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
const div = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
};
function button(text, handler, cls = '', label) {
  const el = div('button', 'ab-cmp-btn ' + cls, text);
  el.type = 'button'; el.addEventListener('click', handler);
  if (label) { el.setAttribute('aria-label', label); el.title = label; }
  return el;
}
function heading(parent, kicker, title, level = 'h2') {
  const w = div('div', 'ab-cmp-heading');
  w.append(div('span', 'ab-cmp-kicker', kicker), div(level, '', title));
  parent.append(w);
}
function inspectImage(src, alt) {
  const el = div('img');
  el.alt = alt; el.decoding = 'async'; el.draggable = false;
  const safe = localImage(src);
  if (safe) el.src = safe;
  return el;
}
export function mount(container, ctx) {
  const data = ctx.store.get(), project = data.projects.find(x => x.id === data.activeId);
  const samples = orderedSamples(project), count = samples.length;
  const revealed = project?.revealed === true;
  const label = i => publicLabel(samples[i], i, revealed);
  let pair = [0, count > 1 ? 1 : 0], mode = 'split', zoom = 1, panX = 0, panY = 0, wipeAt = 50;
  let refIdx = -1, liveImages = [], range, rangeOut, zoomOut, minus, plus, reset, wipeLayer, seam, help;
  const root = div('section', 'ab-cmp');
  container.replaceChildren(root);
  const header = div('header', 'ab-cmp-header');
  heading(header, 'VISUAL INSPECTION   /   03', '作品对照台');
  const status = div('span', 'ab-cmp-status', revealed ? '已揭晓来源' : '匿名观察');
  header.append(status); root.append(header);
  if (!project || !count) {
    const empty = div('div', 'ab-cmp-empty');
    empty.append(div('h3', '', '还没有可对照的作品'), div('p', '', '导入同一提示词的两个生成结果，就能并排看构图，或叠在一起检查角色细节。'), button('去素材库', () => ctx.navigate('library'), 'ab-cmp-primary'));
    root.append(empty); return () => {};
  }
  const description = div('p', 'ab-cmp-intro', count > 1
    ? '并排看整体构图，叠图检查轮廓；放大后可拖动画面，两侧视野同步。'
    : '当前只有一张作品，可以放大查看；再导入一张就能开始对照。');
  root.append(description);
  const tool = div('div', 'ab-cmp-toolbar');
  const switcher = div('div', 'ab-cmp-switch');
  switcher.setAttribute('role','group'); switcher.setAttribute('aria-label','对照模式');
  const splitBtn = button('并排', () => changeMode('split')), wipeBtn = button('叠图滑杆', () => changeMode('wipe'));
  switcher.append(splitBtn, wipeBtn); wipeBtn.disabled = count < 2;
  const zoomGroup = div('div', 'ab-cmp-zoom');
  minus = button('−', () => setZoom(zoom - .25), '', '同步缩小');
  plus = button('＋', () => setZoom(zoom + .25), '', '同步放大');
  zoomOut = div('output', 'ab-cmp-zoomlevel','100%'); zoomOut.setAttribute('aria-label','同步缩放比例');
  reset = button('复位', resetView, '', '恢复原始视野');
  zoomGroup.append(minus, zoomOut, plus, reset); tool.append(switcher, zoomGroup); root.append(tool);
  const picks = div('div', 'ab-cmp-picks'); root.append(picks);
  const stage = div('div', 'ab-cmp-stage'); stage.tabIndex = 0;
  stage.setAttribute('role','group'); stage.setAttribute('aria-label','作品对照画布');
  root.append(stage);
  const lower = div('div', 'ab-cmp-lower'); root.append(lower);
  const promptPanel = div('div', 'ab-cmp-infos'); root.append(promptPanel);
  const references = div('section', 'ab-cmp-refs'); root.append(references);
  const footer = div('div','ab-cmp-footer');
  footer.append(button('返回素材库', () => ctx.navigate('library')), button(count < 2 ? '再导入一张' : revealed ? '查看评测报告' : '进入盲评', () => ctx.navigate(count < 2 ? 'library' : revealed ? 'report' : 'blind'), 'ab-cmp-primary'));
  root.append(footer);
  function resetView() { zoom = 1; panX = panY = 0; wipeAt = 50; applyView(); }
  function setZoom(n) {
    zoom = clamp(n,1,4); applyView();
  }
  function applyView() {
    const lim = (zoom-1)*50;
    panX = clamp(panX,-lim,lim); panY = clamp(panY,-lim,lim);
    for (const img of liveImages) img.style.transform = 'translate('+panX+'%, '+panY+'%) scale('+zoom+')';
    zoomOut.textContent = Math.round(zoom*100)+'%';
    minus.disabled = zoom <= 1; plus.disabled = zoom >= 4;
    if (wipeLayer) wipeLayer.style.clipPath = 'inset(0 '+(100-wipeAt)+'% 0 0)';
    if (seam) seam.style.left = wipeAt + '%';
    if (range) { range.value = String(wipeAt); range.setAttribute('aria-valuetext', '左图占 '+wipeAt+'%'); }
    if (rangeOut) rangeOut.textContent = wipeAt + '%';
    stage.classList.toggle('ab-cmp-pannable', zoom > 1);
  }
  function changeMode(next) {
    if (mode === next || (next === 'wipe' && count < 2)) return;
    mode = next; renderStage();
  }
  function drawSelector() {
    picks.replaceChildren();
    for(let side = 0; side < Math.min(count,2); side++) {
      const field = div('label','ab-cmp-selectbox');
      field.append(div('span', 'ab-cmp-selectlabel', side === 0 ? '左侧作品' : '右侧作品'));
      const select = div('select'); select.setAttribute('aria-label', side === 0 ? '左侧作品' : '右侧作品');
      samples.forEach((_,i) => {
        const option = div('option','', label(i)); option.value=String(i); select.append(option);
      });
      select.value = String(pair[side]);
      select.addEventListener('change',() => {
        pair = selectPair(pair,side,Number(select.value),count);
        // Keep select controls and keyboard focus intact after swapping sides.
        picks.querySelectorAll('select').forEach((sel,n) => { sel.value=String(pair[n]); });
        resetView(); renderStage(); drawPrompt();
      });
      field.append(select); picks.append(field);
    }
  }
  function renderStage() {
    liveImages = []; stage.replaceChildren(); lower.replaceChildren();
    range = rangeOut = seam = wipeLayer = null;
    stage.dataset.mode = mode; stage.dataset.count = count > 1 ? '2' : '1';
    splitBtn.setAttribute('aria-pressed',mode === 'split' ? 'true':'false');
    wipeBtn.setAttribute('aria-pressed',mode === 'wipe' ? 'true':'false');
    const panes = [];
    for(let side = 0; side < Math.min(count,2); side++) {
      const idx = pair[side], item = samples[idx], name = label(idx);
      const cell = div('div', 'ab-cmp-pane ab-cmp-side-'+side);
      const meta = div('div','ab-cmp-imagecap');
      const tag = div('span','ab-cmp-imagetag', blindCode(idx));
      tag.setAttribute('aria-hidden','true');
      const dim = div('span','ab-cmp-dim'); meta.append(tag, dim);
      const img = inspectImage(item.dataUrl, name);
      const fail = () => { img.hidden = true; dim.textContent = '无法预览'; };
      const loaded = () => { if(img.naturalWidth) dim.textContent = img.naturalWidth+' × '+img.naturalHeight; };
      img.addEventListener('load', loaded); img.addEventListener('error',fail);
      if (!img.getAttribute('src')) fail(); else if (img.complete) { if(img.naturalWidth) loaded(); else fail(); }
      liveImages.push(img); cell.append(img);
      if (mode === 'split') cell.append(meta);
      panes.push({ cell, meta, side });
    }
    if (mode === 'wipe') {
      stage.append(panes[1].cell, panes[0].cell); wipeLayer = panes[0].cell;
      // Captions are never clipped by the wipe mask.
      panes.forEach(({meta,side}) => { meta.classList.add('ab-cmp-overlaycap','ab-cmp-cap-'+side); stage.append(meta); });
      seam = div('div','ab-cmp-seam');
      seam.setAttribute('aria-hidden','true'); seam.append(div('span','','↔')); stage.append(seam);
      const ruler = div('label', 'ab-cmp-ruler'); ruler.append(div('span','','叠图分界'));
      range = div('input'); range.type='range'; range.min='0'; range.max='100'; range.step='1';
      range.setAttribute('aria-label','叠图分界位置');
      range.addEventListener('input', () => {wipeAt = Number(range.value); applyView();});
      rangeOut = div('output',''); ruler.append(range,rangeOut); lower.append(ruler);
    } else panes.forEach(({cell}) => stage.append(cell));
    help = div('p','ab-cmp-help',mode==='wipe' ? '拖动分界线或下方滑杆查看差异。聚焦滑杆后，方向键可微调。' : '画布快捷键：＋／− 缩放，方向键平移，0 复位。');
    lower.append(help); applyView();
  }
  if(count>1 && !revealed && project.blindOrder?.length===count){
    const key='artbench:duel:'+JSON.stringify([project.id,project.blindOrder]);
    const score=div('span','ab-cmp-help');
    const vote=value=>{
      try {
        const votes=JSON.parse(localStorage.getItem(key)||'[]');
        if(value==='undo')votes.pop();
        else if(value!==null)votes.push([...pair,value]);
        if(value!==null)localStorage.setItem(key,JSON.stringify(votes));
        const elo=samples.map(()=>1500);
        for(const [a,b,v] of votes){
          const delta=24*(v-1/(1+10**((elo[b]-elo[a])/400)));
          elo[a]+=delta;elo[b]-=delta;
        }
        score.textContent=votes.length+' 轮 · Elo  '+elo.map((v,i)=>label(i)+' '+Math.round(v)).join(' / ');
      }catch{score.textContent='本地投票存储不可用';}
    };
    const panel=div('section','ab-cmp-intro');
    panel.append(button('左侧更好',()=>vote(1)),button('平局',()=>vote(.5)),button('右侧更好',()=>vote(0)),button('撤销一票',()=>vote('undo')),score);
    root.append(panel);vote(null);
  }
  let drag = null;
  function beginDrag(e) {
    if (e.button !== 0 || drag) return;
    const isSeam = mode === 'wipe' && seam && (e.target === seam || seam.contains(e.target));
    if (!isSeam && zoom === 1) return;
    const rect = (mode === 'wipe' ? stage : (e.target.closest('.ab-cmp-pane') || stage)).getBoundingClientRect();
    drag = {id:e.pointerId,mode:isSeam?'wipe':'pan', x:e.clientX, y:e.clientY, px:panX,py:panY,rect};
    stage.setPointerCapture?.(e.pointerId); e.preventDefault();
  }
  stage.addEventListener('pointerdown',beginDrag);
  stage.addEventListener('pointermove',e => {
    if (!drag || e.pointerId !== drag.id) return;
    const r = drag.rect;
    if (drag.mode === 'wipe') wipeAt = clamp(Math.round((e.clientX-r.left)/Math.max(1,r.width)*100),0,100);
    else { panX = drag.px+(e.clientX-drag.x)*100/Math.max(1,r.width); panY = drag.py+(e.clientY-drag.y)*100/Math.max(1,r.height); }
    applyView();
  });
  for (const type of ['pointerup','lostpointercapture','pointercancel']) stage.addEventListener(type, e => {if(drag && drag.id===e.pointerId) drag=null;});
  stage.addEventListener('keydown',e => {
    if(e.altKey||e.metaKey||e.ctrlKey) return;
    switch (e.key) {
      case '+': case '=': setZoom(zoom+.25); break;
      case '-': setZoom(zoom-.25); break;
      case '0': resetView(); break;
      case 'ArrowLeft': if(zoom===1 && mode==='wipe') wipeAt=clamp(wipeAt-1,0,100); else panX+=4; break;
      case 'ArrowRight': if(zoom===1 && mode==='wipe') wipeAt=clamp(wipeAt+1,0,100); else panX-=4; break;
      case 'ArrowUp': if(zoom===1) return; panY+=4; break;
      case 'ArrowDown': if(zoom===1) return; panY-=4; break;
      default: return;
    }
    e.preventDefault(); applyView();
  });
  function drawPrompt() {
    promptPanel.replaceChildren();
    if (!revealed) {
      const assigned = project.blindOrder?.length === count;
      promptPanel.append(div('p','ab-cmp-anon', assigned
        ? '匿名模式不显示模型、文件名或作品备注。盲评揭晓后，可在这里核对提示词。'
        : '当前字母为临时编号，进入盲评后会随机排序。模型、文件名和备注仍然隐藏。')); return;
    }
    const d = div('details','ab-cmp-details'); d.append(div('summary','','提示词与创作记录'));
    if(project.prompt) { d.append(div('p','ab-cmp-kicker','共同提示词'),div('p','ab-cmp-prose',project.prompt)); }
    for(const i of pair.slice(0, Math.min(count,2))) {
      const item = samples[i]; d.append(div('h4','',label(i)));
      d.append(div('p','ab-cmp-prose',item.prompt || (project.prompt ? '使用共同提示词' : '未填写提示词')));
      if(item.notes) d.append(div('p','ab-cmp-prose','备注：'+item.notes));
    }
    promptPanel.append(d);
  }
  function drawRefs() {
    references.replaceChildren();
    const refs = project.refs || [];
    const title = div('div','ab-cmp-refhead'); heading(title,'REFERENCE STRIP','参考图', 'h3');
    title.append(div('span','ab-cmp-refcount',String(refs.length).padStart(2,'0')+' 张')); references.append(title);
    if (!refs.length) {
      references.append(div('p','ab-cmp-help','还没有参考图。可以在素材库里加入角色或光影参考。')); return;
    }
    const rail = div('div','ab-cmp-refrail'); references.append(rail);
    const preview = div('div','ab-cmp-refpreview'); references.append(preview);
    const refButtons = [];
    function showRef() {
      preview.replaceChildren(); preview.hidden = refIdx < 0;
      refButtons.forEach((b,i) => b.setAttribute('aria-expanded',String(i===refIdx)));
      if(refIdx < 0) return;
      const v=refs[refIdx], title='参考图 '+(refIdx+1);
      preview.append(inspectImage(v.dataUrl,title),button('收起参考图',() => {const i=refIdx; refIdx=-1; showRef(); refButtons[i].focus();}));
    }
    refs.forEach((ref,i) => {
      const refTitle = revealed && ref.name ? ref.name : '参考 '+String(i+1).padStart(2,'0');
      const b = button('',() => { refIdx = refIdx===i ? -1 : i; showRef(); },'ab-cmp-refbtn','展开或收起 '+refTitle);
      b.append(inspectImage(ref.dataUrl,'参考图 '+(i+1)), div('span','',refTitle)); rail.append(b); refButtons.push(b);
    });
    showRef();
  }
  drawSelector(); renderStage(); drawPrompt(); drawRefs();
  // Event listeners are scoped to owned nodes; no global keys, persistent timers, or uploads.
  return () => { drag = null; liveImages.length=0; };
}
