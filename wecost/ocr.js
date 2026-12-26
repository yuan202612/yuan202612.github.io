(() => {
'use strict';
// WeCost v1.5 — shared RapidOCR client. One request at a time.
function createReportOcr(fetchImage = fetch) {
  const servers = [
    'https://29809-agrha3qbfgtn2o3usaj5wogd2q.instabox.tech',
    'https://bluefox7392-leijin.go.altare.global'
  ];
  let queue = Promise.resolve();
  async function request(image, mode, signal) {
    const encoded = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(image)?.[1];
    if (!encoded || encoded.length % 4) throw Error('请选择 PNG、JPG 或 WebP 图片');
    if (encoded.length * 3 / 4 - (encoded.match(/=+$/)?.[0].length || 0) > 12 * 1024 * 1024)
      throw Error('图片超过 12 MB，请裁剪后重试');
    if (!['fast', 'standard', 'accurate'].includes(mode)) throw Error('识别模式无效');
    const body = JSON.stringify({image, mode, preprocess:'auto'});
    const count = mode === 'accurate' ? 1 : servers.length;
    for (let i = 0; i < count; i++) {
      if (signal?.aborted) throw Error('已取消');
      const controller = new AbortController();
      const cancel = () => controller.abort();
      signal?.addEventListener('abort', cancel, {once:true});
      const timeout = setTimeout(cancel, mode === 'accurate' ? 60000 : 30000);
      try {
        const response = await fetchImage(servers[i] + '/api/ocr/raw', {
          method:'POST', headers:{'Content-Type':'application/json'},
          body, signal:controller.signal
        });
        if (!response.ok) {
          if (response.status >= 500 || [408,429].includes(response.status)) continue;
          throw Object.assign(Error('服务器拒绝图片 HTTP ' + response.status), {stop:true});
        }
        const data = await response.json();
        if (signal?.aborted) throw Error('已取消');
        if (data?.success !== true || typeof data.text !== 'string' || !Array.isArray(data.lines)) continue;
        if (!data.text.trim() && !data.lines.length) throw Object.assign(Error('未识别到文字，请框选清晰区域'), {stop:true});
        return {...data, server:i ? 'Altare' : 'InstaBox'};
      } catch (err) {
        if (signal?.aborted) throw Error('已取消');
        if (err.stop) throw err;
      } finally {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', cancel);
      }
    }
    throw Error(mode === 'accurate' ? '高精度复核不可用，请核对原图' : '识别服务暂不可用');
  }
  return (image, mode='standard', signal) => {
    const result = queue.then(() => request(image, mode, signal));
    queue = result.catch(() => {});
    return result;
  };
}

function parseCents(value) {
  let s = String(value ?? '').normalize('NFKC').trim().replace(/^[¥￥]\s*/, '').replace(/\s*元$/, '');
  if (/^\(.*\)$/.test(s)) s = '-' + s.slice(1,-1);
  if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(s)) return null;
  const [integer, fraction = ''] = s.replace(/,/g,'').replace(/^-/,'').split('.');
  const n = Number(integer + fraction.padEnd(2,'0'));
  return Number.isSafeInteger(n) ? (s.startsWith('-') ? -n : n) : null;
}
function lineBounds(line, index) {
  if (!Array.isArray(line?.box) || line.box.length !== 4 ||
      !line.box.every(p=>Array.isArray(p) && p.length===2 && p.every(Number.isFinite))) return null;
  const x = line.box.map(p=>p[0]), y = line.box.map(p=>p[1]);
  const left = Math.min(...x), top = Math.min(...y);
  const w = Math.max(...x)-left, h = Math.max(...y)-top;
  if (w<=0 || h<=0) return null;
  return {index, left, top, w, h, cx:left+w/2, cy:top+h/2,
          text:String(line.text || '').trim(), score:Number(line.score)||0};
}
function groupRows(lines) {
  const rows = [];
  for (const cell of lines.map(lineBounds).filter(Boolean).sort((a,b)=>a.cy-b.cy)) {
    let row = rows.at(-1);
    if (!row || cell.cy-row.cy > Math.min(row.h,cell.h)*0.54) {
      row = {cy:cell.cy, h:cell.h, cells:[]};
      rows.push(row);
    }
    row.cells.push(cell);
    row.cells.sort((a,b)=>a.cx-b.cx);
  }
  return rows.map(r=>r.cells);
}
function expenseRows(lines, items) {
  const clean = s => String(s).normalize('NFKC').replace(/[\s:：]/g,'');
  const rows = groupRows(lines);
  const header = rows.find(r=>r.some(c=>/^(合价|金额|总价)(\(?元\)?)?$/.test(clean(c.text))));
  const col = header?.find(c=>/^(合价|金额|总价)(\(?元\)?)?$/.test(clean(c.text)));
  const candidates = [];
  for (const cells of rows) {
    if (cells === header) continue;
    const alignedCell=col && cells.slice().sort((a,b)=>Math.abs(a.cx-col.cx)-Math.abs(b.cx-col.cx))[0];
    const hasColumn=alignedCell && Math.abs(alignedCell.cx-col.cx)<=Math.max(col.w,alignedCell.w)*0.7 && /\d/.test(alignedCell.text);
    const end = hasColumn ? alignedCell : cells.at(-1);
    const last = end.text.match(/(?:^|\s)([¥￥(（\-]?\d[\d,，]*(?:\.\d+)?[)）元]?)$/);
    const value = col && !hasColumn ? '' : last?.[1] || end.text;
    const name = cells.slice(0,cells.indexOf(end)).map(c=>c.text).join(' ') +
                 (last ? end.text.slice(0,last.index).trim() : '');
    const named = items.filter(it=>clean(it.name).length>=2 && cells.some(c=>clean(c.text)===clean(it.name)));
    const possible = named.length ? named : items.filter(it=>clean(it.name).length>=2 && clean(name).includes(clean(it.name)));
    const money = parseCents(value);
    if (!possible.length && (!/[\u4e00-\u9fff]/.test(name) || money===null)) continue;
    const matched = possible.length===1 ? possible[0] : null;
    const aligned = hasColumn && end.text===value;
    const note = !matched ? '请选费用项' : !named.length ? '请确认费用项' : money===null ? '金额格式待核对' :
                 !aligned ? '请确认合价列' : cells.some(c=>c.score<0.93) ? '置信度偏低' : '';
    candidates.push({cell:end, item:matched, value, label:name.trim() || end.text, note});
  }
  for (const row of candidates) {
    if (row.item && candidates.filter(r=>r.item===row.item).length>1) row.note='同名多行，请核对';
  }
  return candidates;
}


const request = createReportOcr();
const byId = id => document.getElementById(id);
const nlp = byId('nlpInput');
const dialog = document.createElement('dialog');
dialog.id = 'wcOcr';
dialog.setAttribute('aria-labelledby','ocrTitle');
dialog.innerHTML = '<section><header><strong id="ocrTitle"></strong><select id="ocrPages" aria-label="切换图片"></select><span class="ocrGrow"></span><button class="btn btn-sm" id="ocrClose">关闭</button></header>'+
  '<div class="ocrView"><div class="ocrShot"><img id="ocrImage" alt="原始截图"><span hidden id="ocrFocus"></span></div>'+
  '<div class="ocrPane"><small id="ocrAdvice"></small><canvas hidden id="ocrZoom"></canvas><div id="ocrLines"></div><textarea hidden id="ocrText" aria-label="识别文字"></textarea></div></div>'+
  '<footer><span id="ocrStatus" role="status"></span><button class="btn btn-sm" id="ocrAgain">重新识别</button><button class="btn btn-solid" id="ocrApply">填入条款</button></footer></section>';
document.body.append(dialog);
const image = byId('ocrImage'), zoom = byId('ocrZoom'), rect = byId('ocrFocus');
const lines = byId('ocrLines'), status = byId('ocrStatus'), editor = byId('ocrText');
const picker = byId('ocrPages'), apply = byId('ocrApply'), again = byId('ocrAgain');
const advice = byId('ocrAdvice');
let pages = [], session, audit = false, ready = false;
function make(tag,parent,cls,text) {
  const el = document.createElement(tag);
  if(cls) el.className=cls;
  if(text!==undefined) el.textContent=text;
  parent.append(el);
  return el;
}
function action(parent, label, handler, cls='btn btn-xs btn-soft') {
  const b=make('button',parent,cls,label);
  b.type='button';
  b.onclick=handler;
  return b;
}
function selectImage(page, cell) {
  picker.value=String(pages.indexOf(page));
  image.src=page.src;
  rect.hidden=zoom.hidden=true;
  if (!cell) return;
  const w=page.data.width || page.bitmap.naturalWidth;
  const h=page.data.height || page.bitmap.naturalHeight;
  const sx=page.bitmap.naturalWidth/w, sy=page.bitmap.naturalHeight/h;
  Object.assign(rect.style,{left:100*cell.left/w+'%', top:100*cell.top/h+'%',width:100*cell.w/w+'%',height:100*cell.h/h+'%'});
  const x=Math.max(0,cell.left*sx-5), y=Math.max(0,cell.top*sy-4);
  const cw=Math.min(cell.w*sx+10,page.bitmap.naturalWidth-x);
  const ch=Math.min(cell.h*sy+8,page.bitmap.naturalHeight-y);
  if (cw<=0 || ch<=0) return;
  const scale=Math.min(3,1600/cw,360/ch);
  zoom.width=Math.max(1,Math.round(cw*scale));
  zoom.height=Math.max(1,Math.round(ch*scale));
  zoom.getContext('2d').drawImage(page.bitmap,x,y,cw,ch,0,0,zoom.width,zoom.height);
  rect.hidden=zoom.hidden=false;
}
function showText() {
  editor.value=pages.map(p=>p.data.text.trim() || groupRows(p.data.lines).map(row=>row.map(c=>c.text).join(' ')).join('\n')).join('\n');
  editor.hidden=false;
  advice.textContent='校对文字后填入左侧预览。已输入的条款会保留，识别内容追加到末尾。';
  for (const page of pages) {
    for (const c of page.data.lines.map(lineBounds).filter(c=>c && c.score<0.93)) {
      action(lines,'核对 · '+c.text,()=>selectImage(page,c),'btn btn-xs btn-soft ocrWarn');
    }
  }
}
function showAudit() {
  const solved=solveSystem(state.items,state.summary);
  if(solved.singular) throw Error('请先检查工作台中的公式组合');
  const result=computeAudit(solved);
  const items=state.items.map(it=>({id:it.id,name:it.name,amount:result.amounts.get(it.id)}));
  advice.textContent='按当前试算合计 '+fmtMoney(result.inputDisp)+' 元核对。点击识别行查看原图，差额按截图减工作台计算。';
  const token=session;
  const records=[];
  function update() {
    const selected=records.map(r=>r.select.value).filter(Boolean);
    for(const rec of records){
      const item=items.find(i=>String(i.id)===rec.select.value);
      const cents=parseCents(rec.input.value);
      const expected=item && parseCents(fmtMoney(item.amount));
      const hint=!item?'请选择费用项':selected.filter(id=>id===rec.select.value).length>1?'费用项重复，请核对':cents===null?'金额格式待核对':expected===null?'无试算金额':rec.note;
      const diff=item && cents!==null && expected!==null ? cents-expected : null;
      rec.out.className=hint?'ocrWarn':diff?'ocrBad':'ocrOk';
      rec.out.textContent=(hint?hint+'  ':'')+(diff===null?'':'试算 '+fmtMoney(item.amount)+' 元 · 差额 '+(diff>0?'+':'')+fmtMoney(diff/100)+' 元');
    }
  }
  function add(page,row){
    const card=make('div',lines,'ocrRow');
    const focus=()=>{selectImage(page,row.cell);if(row.cell) zoom.scrollIntoView({block:'nearest'})};
    action(card,row.label || '手动核对',focus,'');
    const select=make('select',card);
    select.setAttribute('aria-label','匹配费用项');
    select.add(new Option('选择费用项',''));
    for(const item of items) select.add(new Option(item.name,String(item.id)));
    select.value=row.item?String(row.item.id):'';
    const input=make('input',card);
    input.setAttribute('aria-label','截图金额（元）');
    input.value=row.value;
    input.inputMode='decimal';
    const out=make('output',card);
    const rec={select,input,out,note:row.note};
    records.push(rec);
    input.onfocus=select.onfocus=()=>selectImage(page,row.cell);
    input.oninput=select.onchange=()=>{rec.note='';update()};
    if(row.cell){
      const review=action(card,'局部高精度复核',async()=>{
        focus();
        if(zoom.hidden) return;
        const crop=zoom.toDataURL('image/png');
        review.disabled=true;
        review.textContent='复核中…';
        try{
          const check=await request(crop,'accurate',token.signal);
          if(token!==session) return;
          const candidate=check.text.trim();
          const number=parseCents(candidate);
          review.textContent=number!==null && number===parseCents(input.value)?'两次识别一致':'复核结果 '+(candidate || '未读出')+' · 请对照原图';
          if(number===null || number!==parseCents(input.value)) rec.note='请人工核对';
          update();
        }catch(e){review.textContent=e.message}
        finally{review.disabled=false}
      },'');
    }
    action(card,'移除本行',()=>{records.splice(records.indexOf(rec),1);card.remove();update()},'');
  }
  for(const page of pages){
    const rows=expenseRows(page.data.lines,items);
    if(!rows.length)make('small',lines,'ocrWarn','图片 '+(pages.indexOf(page)+1)+' 未能定位金额列，请查看原图。');
    for(const row of rows)add(page,row);
  }
  if(!records.length) {
    make('small',lines,'ocrWarn','未匹配到费用行，可按原图手动核对。');
    editor.value=pages.map(p=>p.data.text).join('\n');editor.hidden=false;
  }
  const addRow=action(lines,'＋ 手动核对一项',()=>{
    add(pages[Number(picker.value)],{value:'',note:''});lines.append(addRow);update();
  });
  update();
}
function reset(){
  session?.abort();
  pages=[];session=null;ready=false;
  image.removeAttribute('src');
  lines.replaceChildren();picker.replaceChildren();
  zoom.width=0;editor.value='';editor.hidden=rect.hidden=zoom.hidden=true;
}
function readFile(file){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}
function openFiles(files, purpose){
  const selected=Array.from(files);
  if(!selected.length || dialog.open)return;
  if(selected.some(f=>!/^image\/(png|jpeg|webp)$/i.test(f.type) || f.size>12*1024*1024)){
    showToast('请选择不超过 12 MB 的 PNG、JPG 或 WebP 图片');return;
  }
  if(purpose && !state.items.length){showToast('请先设置费用项');return}
  reset();
  const token=session=new AbortController();
  audit=purpose;
  byId('ocrTitle').textContent=audit?'截图核对金额':'识别招标条款';
  advice.textContent='图片将发送到 InstaBox，服务不可用时会尝试 Altare。仅上传所选图片。';
  status.textContent='正在读取图片…';
  apply.hidden=false;apply.disabled=true;apply.textContent='开始识别';
  again.hidden=true;
  picker.hidden=selected.length===1;
  dialog.showModal();
  (async()=>{
    for(const file of selected){
      const src=await readFile(file),bitmap=new Image();
      bitmap.src=src;
      await bitmap.decode();
      if(session!==token)return;
      pages.push({src,bitmap});
      picker.add(new Option('图片 '+pages.length,String(pages.length-1)));
      if(pages.length===1)selectImage(pages[0]);
    }
    apply.disabled=false;
    status.textContent='已选 '+pages.length+' 张图片';
  })().catch(()=>{if(session===token) status.textContent='图片读取失败，请关闭后重新选择'});
}
async function recognize(){
  const token=session;
  if(ready&&!confirm('重新识别将替换本次校对结果。继续吗？'))return;
  ready=false;
  lines.replaceChildren();editor.hidden=rect.hidden=zoom.hidden=true;
  apply.disabled=true;again.hidden=true;
  try{
    for(const [i,page] of pages.entries()){
      status.textContent='正在识别 '+(i+1)+' / '+pages.length;
      selectImage(page);
      page.data=await request(page.src,'standard',token.signal);
      if(session!==token)return;
    }
    selectImage(pages[0]);
    if(audit)showAudit();else showText();
    status.textContent=pages.map(p=>[p.data.server,p.data.model,p.data.warnings?.length?String(p.data.warnings):''].filter(Boolean).join(' · ')).join(' / ');
    ready=true;
    apply.textContent=audit?'完成核对':'填入并预览';
    apply.disabled=false;
  }catch(e){
    if(session===token){status.textContent=e.message;apply.hidden=true}
  }finally{if(session===token)again.hidden=false}
}
picker.onchange=()=>selectImage(pages[Number(picker.value)]);
dialog.onclose=()=>{if(!dialog.open)reset()};
byId('ocrClose').onclick=()=>dialog.close();
again.onclick=()=>{apply.hidden=false;recognize()};
apply.onclick=()=>{
  if(!ready){recognize();return}
  if(!audit){
    if(!editor.value.trim()){status.textContent='请先核对识别内容';return}
    nlp.value=[nlp.value.trimEnd(),editor.value.trim()].filter(Boolean).join('\n');
    scheduleNlpPreview(true);
  }
  dialog.close();
};
function install(target, auditMode) {
  const bar=document.createElement('div');
  bar.className='ocrTools';
  const input=make('input',bar);
  input.hidden=true;input.type='file';input.multiple=true;input.accept='image/png,image/jpeg,image/webp';
  input.onchange=()=>{openFiles(input.files,auditMode);input.value=''};
  action(bar,auditMode?'截图验算':'选择图片',()=>input.click(),'btn btn-sm btn-accent-outline');
  make('small',bar,'','Ctrl+V 粘贴或拖入图片 · 预览后上传');
  if(auditMode) target.prepend(bar);else nlp.before(bar);
  target.addEventListener('paste',e=>{
    const files=Array.from(e.clipboardData?.files||[]).filter(f=>f.type.startsWith('image/'));
    if(!files.length || e.clipboardData.getData('text/plain').trim())return;
    e.preventDefault();e.stopPropagation();openFiles(files,auditMode);
  },true);
  target.addEventListener('dragover',e=>{
    if(Array.from(e.dataTransfer.types).includes('Files')){e.preventDefault();target.classList.add('ocrDrop')}
  });
  target.addEventListener('dragleave',()=>target.classList.remove('ocrDrop'));
  target.addEventListener('drop',e=>{
    target.classList.remove('ocrDrop');
    if(e.dataTransfer.files.length){e.preventDefault();openFiles(e.dataTransfer.files,auditMode)}
  });
}
const pasteButton = document.querySelector('#paneText .nlp-intro button');
pasteButton.textContent='粘贴文字或截图';
pasteButton.title='读取剪贴板，图片会先显示预览';
pasteButton.onclick=async()=>{
  if(!navigator.clipboard?.read)return pasteFromClipboardToNlp();
  try {
    const clips=await navigator.clipboard.read();
    for(const clip of clips){
      if(clip.types.includes('text/plain')){
        const raw=await (await clip.getType('text/plain')).text();
        if(raw.trim()){
          nlp.setRangeText(raw,nlp.selectionStart,nlp.selectionEnd,'end');
          scheduleNlpPreview(true);
          return;
        }
      }
      const type=clip.types.find(t=>['image/png','image/jpeg','image/webp'].includes(t));
      if(type){openFiles([await clip.getType(type)],false);return}
    }
    showToast('请先复制文字或截图');
  }catch(e){nlp.focus();showToast('请直接按 Ctrl+V 粘贴')}
};
install(byId('paneText'),false);
install(byId('rpaneAudit'),true);
byId('rpaneAudit').tabIndex=0;
document.addEventListener('paste',e=>{
  if(dialog.open || activeModule!=='formula' || !e.clipboardData?.files.length ||
     e.target.closest?.('input,textarea,[contenteditable],#paneText,#rpaneAudit,.modal-mask,.mp-modal') ||
     document.querySelector('.modal-mask.open,.mp-mask.open') || e.clipboardData.getData('text/plain').trim())return;
  const files=Array.from(e.clipboardData.files).filter(f=>f.type.startsWith('image/'));
  if(!files.length)return;
  e.preventDefault();
  const right=state.rightTab==='audit' && !state.showNlp;
  if(!right&&!state.showNlp)toggleNlpView();
  openFiles(files,right);
});

})();
