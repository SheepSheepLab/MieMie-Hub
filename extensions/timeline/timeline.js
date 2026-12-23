// 咩咩时间线切换器 — Tavern Helper 4.9.3
// Host integration and business data belong to this cooperative Extension.
const timelineParts = ['上','中上','中','中下','下'];
const ordinalDigits = new Map([...Array.from('零一二三四五六七八九',(digit,i)=>[digit,BigInt(i)]),['〇',0n],['两',2n]]);
const ordinalUnits = {十:10n,百:100n,千:1000n,万:10000n,亿:100000000n};
function timelineVolumeNumber(text) {
  if(/^\d+$/.test(text))return BigInt(text);
  let total=0n, group=0n, digit=null, previousSmall=10000n, previousLarge=null;
  for(const part of text) {
    if(ordinalDigits.has(part)){
      if(digit!==null&&digit!==0n)return null;
      digit=ordinalDigits.get(part);
      continue;
    }
    const unit=ordinalUnits[part];
    if(!unit)return null;
    if(unit>=10000n){
      const value=group+(digit??0n);
      if(!value||previousLarge!==null&&unit>=previousLarge)return null;
      total+=value*unit;group=0n;digit=null;previousSmall=10000n;previousLarge=unit;
      continue;
    }
    if(unit>=previousSmall||digit===0n||digit===null&&(unit!==10n||group))return null;
    group+=(digit??1n)*unit;digit=null;previousSmall=unit;
  }
  return total+group+(digit??0n);
}
function timelinePosition(comment) {
  const title=String(comment??'').normalize('NFKC').trim().replace(/\(\s*多选一\s*\)\s*$/u,'').trim()
    .replace(/\s*[-‐‑‒–—―−_:|/·・]+\s*/gu,'-').replace(/\s+/gu,' ');
  const prefix=title.match(/^时间线(?:-| |(?=第))(.+)$/u);
  if(!prefix)return null;
  const subject=prefix[1];
  const number=subject.match(/^(\d+)(?:-|$)/u);
  if(number)return {series:'number',ordinal:BigInt(number[1]),part:-1};
  const delimiter=subject.lastIndexOf('-');
  const part=timelineParts.indexOf(subject.slice(delimiter+1));
  const heading=part===-1?subject:subject.slice(0,Math.max(0,delimiter));
  const volume=heading.match(/^(.*?)第([零〇一二两三四五六七八九十百千万亿\d]+)卷$/u);
  if(volume){
    const ordinal=timelineVolumeNumber(volume[2]);
    if(!ordinal)return null;
    return {series:'volume:'+volume[1].replace(/[- ]+$/u,''),ordinal,part};
  }
  return part===-1?null:{series:'part:'+heading,ordinal:0n,part};
}
function hasCompleteTimelineContent(entry) {
  const text=String(entry.content??'');
  const [open,close,extra]=text.matchAll(/<\/?world_timeline\b[^>]*>/gi);
  return !!open&&!!close&&!extra&&/^<world_timeline\s*>$/i.test(open[0])&&/^<\/world_timeline\s*>$/i.test(close[0])
    &&!!text.slice(open.index+open[0].length,close.index).trim();
}
const timelineOrder=([left],[right])=>left===right?0:left<right?-1:1;
export function discoverTimelineContinuations(entries) {
  const series=new Map(), uidCounts=new Map(), links=[];
  for(const entry of entries) {
    if(!entry||typeof entry!=='object')continue;
    const id=entry.uid;uidCounts.set(id,(uidCounts.get(id)||0)+1);
    const position=timelinePosition(entry.comment);
    if(!position)continue;
    if(!series.has(position.series))series.set(position.series,new Map());
    const volumes=series.get(position.series);
    if(!volumes.has(position.ordinal))volumes.set(position.ordinal,new Map());
    const parts=volumes.get(position.ordinal);
    if(!parts.has(position.part))parts.set(position.part,[]);
    parts.get(position.part).push(entry);
  }
  function connect(source,target) {
    if(source?.length!==1||target?.length!==1)return;
    const [from]=source,[to]=target;
    if(!Number.isInteger(from.uid)||!Number.isInteger(to.uid)||from.uid===to.uid||uidCounts.get(from.uid)!==1||uidCounts.get(to.uid)!==1)return;
    if(hasCompleteTimelineContent(from)&&hasCompleteTimelineContent(to))links.push({from:from.uid,to:to.uid});
  }
  for(const volumes of series.values()) {
    let previous;
    for(const [ordinal,parts] of [...volumes].sort(timelineOrder)) {
      // A whole volume and its parts at the same position leave no unambiguous route.
      const ordered=parts.has(-1)&&parts.size>1?[]:[...parts].sort(timelineOrder).map(([,rows])=>rows);
      if(previous?.ordinal===ordinal-1n)connect(previous.last,ordered[0]);
      for(let index=1;index<ordered.length;index++)connect(ordered[index-1],ordered[index]);
      previous={ordinal,last:ordered.at(-1)};
    }
  }
  return links;
}
function cyclicTimelinePositions(next) {
  const done=new Set(), cycles=new Set();
  for(const start of next.keys()){
    const path=new Map();let current=start;
    while(current!==undefined&&!done.has(current)&&!path.has(current)){
      path.set(current,path.size);current=next.get(current);
    }
    const origin=path.get(current);
    for(const [position,index] of path){
      done.add(position);
      if(origin!==undefined&&index>=origin)cycles.add(position);
    }
  }
  return cycles;
}
export function mergeTimelineContinuations(existing,candidates) {
  const before=new Map(), changes=new Map();
  for(const edge of existing)if(!before.has(edge.from))before.set(edge.from,edge.to);
  for(const edge of candidates)if(before.get(edge.from)!==edge.to)changes.set(edge.from,edge);
  const projected=new Map(before);
  for(const {from,to} of changes.values())projected.set(from,to);
  let blocked=0;
  // Validate the proposed graph together: an outgoing link may itself be replaced.
  while(changes.size){
    const cycles=[...cyclicTimelinePositions(projected)].filter(from=>changes.has(from));
    if(!cycles.length)break;
    for(const from of cycles){
      changes.delete(from);blocked++;
      if(before.has(from))projected.set(from,before.get(from));else projected.delete(from);
    }
  }
  if(!changes.size)return {links:existing,added:0,replaced:0,blocked};
  const inserted=new Set(), links=[];
  for(const edge of existing){
    const replacement=changes.get(edge.from);
    if(!replacement)links.push(edge);
    else if(!inserted.has(edge.from)){links.push(replacement);inserted.add(edge.from);}
  }
  for(const [from,edge] of changes)if(!inserted.has(from))links.push(edge);
  return {links,added:changes.size-inserted.size,replaced:inserted.size,blocked};
}
export function createTimelineExtension(extensionAPI, resources) {
  let controller;
  return {
    activate() { controller = mountTimeline(extensionAPI, resources); },
    open(surfaceLease) { return controller.open(surfaceLease); },
    deactivate() { controller?.dispose(); },
  };
}
function mountTimeline(extensionAPI, resources) {
  'use strict';
  const host = window.parent, doc = host.document;
  const KEY = '__timelineSwitcherV1';
  if (host[KEY]) throw Error('独立时间线已运行，请停用旧时间线后再启用此扩展。');
  let surfaceLease=null;
  const currentSurface=lease=>!disposed&&!extensionAPI.signal.aborted&&lease===surfaceLease&&lease?.isCurrent()===true;
  let disposed = false, busy = false, epoch = 0, snapshot = null;
  const recheck=new Set();
  const root = doc.createElement('div'), view = doc.createElement('div');
  root.id = 'miemie-timeline-extension'; root.className = 'miemie-extension-surface';
  const style = doc.createElement('style'); style.textContent = resources.styles;
  root.appendChild(style); doc.documentElement.appendChild(root);
  extensionAPI.onCleanup(() => root.remove());
  view.innerHTML = `<section id="meeme-ts-panel" class="ts-panel" hidden aria-label="咩咩时间线切换器">
    <header class="mm-tool-heading">
      <div class="mm-tool-brand"><img data-tool-icon="timeline" alt="咩咩时间线" draggable="false"><div class="mm-tool-titles"><strong><span>咩咩时间线</span><wbr><span>切换器</span></strong><small data-timeline-card>请打开单人角色聊天</small></div></div>
      <div class="ts-heading-actions">
        <button type="button" data-naming-help aria-label="时间线命名说明" title="时间线命名说明" aria-controls="ts-naming-guide" aria-expanded="false"><span class="ts-info-disc"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="M12 6C9 4 6 4 2 4.8v14c4-.8 6-.8 10 1.2 4-2 6-2 10-1.2v-14C18 4 16 4 12 6v14"/></svg></span></button>
        <button type="button" data-refresh aria-label="刷新列表" title="刷新列表"><span>刷新列表</span></button>
      </div>
    </header>
    <div class="ts-content">
      <p class="ts-sr-only">切换会修改世界书；共用这本书的聊天也会受影响。旧聊天与记忆不会清空。</p>
      <div class="ts-status" role="status" aria-live="polite"></div>
      <div class="ts-status" data-event-error role="status"></div>
      <div class="ts-status ts-note" data-auto-status role="status" aria-live="polite"></div>
      <div data-list></div>
    </div>
    <div class="ts-guide-veil" aria-hidden="true" hidden></div>
    <section id="ts-naming-guide" class="ts-guide" hidden role="dialog" aria-modal="true" aria-labelledby="ts-guide-title">
      <div class="ts-guide-face" aria-hidden="true"></div>
      <div class="ts-guide-page">
        <header><h2 id="ts-guide-title" tabindex="-1">时间线命名说明</h2></header>
        <div class="ts-guide-content" tabindex="0" aria-label="命名说明正文">
          <section><h3>时间线条目命名规范</h3>
            <p>在同一本世界书里，以「时间线-」开头，按下面任一种方式命名。</p>
            <dl><dt>数字编号</dt><dd>时间线-01-初遇 → 时间线-02-启程</dd>
              <dt>分段</dt><dd>篇名相同，末尾按「上、中上、中、中下、下」排序。只有「上、下」也能接上。</dd>
              <dt>分卷</dt><dd>时间线-第一卷 → 时间线-第二卷。卷内也能分段，如「时间线-第二卷-上」「时间线-第二卷-下」。</dd></dl>
            <p>编号和卷号只接相邻的两篇，缺号不会跳过。</p>
          </section>
        </div>
      </div>
    </section>
    <footer class="ts-dock-wrap"><div class="ts-dock"><button type="button" class="mm-return">返回</button></div></footer>
  </section>`;
  root.appendChild(view);
  const panel = root.querySelector('.ts-panel'), status = root.querySelector('.ts-status'), list = root.querySelector('[data-list]');
  const linkFeedbackTimers=new Map();
  const scroller=panel.querySelector('.ts-content');
  const element=(tag,className,text)=>{
    const node=doc.createElement(tag);
    if(className)node.className=className;
    if(text)node.textContent=text;
    return node;
  };
  const context = () => host.SillyTavern.getContext();
  const cardLabel=root.querySelector('[data-timeline-card]');
  function paintTimelineCard(c=context()){
    const character=c.characters?.[c.characterId];
    const label=!c.groupId&&character?.avatar?'当前角色：'+(character.name||character.avatar):'请打开单人角色聊天';
    if(cardLabel.textContent!==label)cardLabel.textContent=label;
  }
  paintTimelineCard();
  function identity(c=context()) {
    if (c.groupId || c.characterId == null || !c.characters?.[c.characterId]) return null;
    const w = getCharWorldbookNames('current');
    const books = [...new Set([w.primary, ...(w.additional || [])].filter(Boolean))];
    const avatar = c.characters[c.characterId].avatar;
    return { key: JSON.stringify([c.characterId, avatar, c.chatId, books]), books, name:c.characters[c.characterId].name };
  }
  function identify(entries) {
    return {entries:entries.filter(e=>e&&timelineInfo(e).blocks.length>0),fallback:false};
  }
  function timelineInfo(entry) {
    const text=String(entry.content||'');
    const blocks=[...text.matchAll(/<world_timeline\s*>([\s\S]*?)<\/world_timeline\s*>/gi)].map(m=>m[1]).filter(b=>b.trim());
    return {blocks};
  }
  function chapters(data) {
    const rows=new Map();
    for(const [key,entry] of Object.entries(data.entries)){
      if(!entry||!timelineInfo(entry).blocks.length)continue;
      if(rows.has(entry.uid))throw Error('时间线条目编号重复，未切换。');
      rows.set(entry.uid,{key,entry});
    }
    return rows;
  }
  function switchPlan(data, uid, expected) {
    const previous=chapters(expected), current=chapters(data);
    const conflict=()=>{throw Error('世界书已被其他操作修改，当前篇章或目标条目已改变。');};
    const before=previous.get(uid), after=current.get(uid);
    if(!before||!after||before.key!==after.key||before.entry.comment!==after.entry.comment)conflict();
    // Only the selected chapter and the formerly active chapters are write targets.
    // An independent edit to a disabled chapter or an unknown field is not a conflict.
    const active=[...current].filter(([,row])=>!row.entry.disable);
    if(active.length===1&&active[0][0]===uid)return data;
    for(const [id,{entry,key}] of previous){
      if(entry.disable)continue;
      const now=current.get(id);
      if(!now||now.key!==key||now.entry.disable||now.entry.comment!==entry.comment)conflict();
    }
    for(const [id] of active)if(!previous.has(id)||previous.get(id).entry.disable)conflict();
    const entries=Array.isArray(data.entries)?data.entries.slice():{...data.entries};
    for(const [id,{entry,key}] of current) {
      const disable=id!==uid;
      if(Boolean(entry.disable)!==disable)entries[key]={...entry,disable};
    }
    return {...data,entries};
  }
  // The native cache is a clone. Reconcile local changes since opening with the latest
  // server copy only for a whole-book write. Never serialize three complete books.
  function mergeBookEdits(base,local,server){
    if(Object.is(local,base)||Object.is(local,server))return server;
    if(Object.is(base,server))return local;
    const record=v=>v!==null&&typeof v==='object';
    if([base,local,server].every(record)&&Array.isArray(base)===Array.isArray(local)&&Array.isArray(base)===Array.isArray(server)
        &&(!Array.isArray(base)||(base.length===local.length&&base.length===server.length))){
      let out=server;
      for(const key of new Set([...Object.keys(base),...Object.keys(local)])) {
        const field=obj=>Object.hasOwn(obj,key)?obj[key]:undefined;
        const next=mergeBookEdits(field(base),field(local),field(server));
        if(Object.is(next,field(server)))continue;
        if(out===server)out=Array.isArray(server)?server.slice():{...server};
        if(next===undefined)delete out[key];
        else Object.defineProperty(out,key,{value:next,writable:true,configurable:true,enumerable:true});
      }
      return out;
    }
    // Insertions, deletions and reordered arrays are indivisible unless one side is unchanged.
    if(equalBranch(base,local)||equalBranch(local,server))return server;
    if(equalBranch(base,server))return local;
    throw Error('世界书已被其他操作修改，编辑器和服务器同时改动了同一字段。');
  }
  function equalBranch(a,b) {
    if(Object.is(a,b))return true;
    if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
    const keys=Object.keys(a);
    return keys.length===Object.keys(b).length&&keys.every(key=>Object.hasOwn(b,key)&&equalBranch(a[key],b[key]));
  }
  // 只处理虚构日期元组，不调用 Date，不读取现实时间。
  function compareDate(a, b) {
    for (let i=0;i<5;i++) { if (a[i]!==b[i]) return a[i]<b[i] ? -1 : 1; }
    return 0;
  }
  function parseDatePart(text) {
    // Middle-dot suffixes carry season, period or location notes, not date components.
    const date=String(text).split(/[·・‧]/,1)[0].trim();
    const m=date.match(/^(?:大?[约約]\s*)?(?:(公元|西元)\s*(前)?\s*)?(\d{1,6})年(?:\s*(\d{1,2})月(?:\s*(\d{1,2})日(?:\s*[/／]?\s*(?:(\d{1,2})[:：](\d{2})|(\d{1,2})[时時](?:(\d{1,2})分)?))?)?)?$/);
    if (!m) throw Error('日期格式不明确，需要明确的年份，例如“公元前60年12月”或“西元490年3月15日 10:15”。');
    const [,era,before,year,monthPart,dayPart,clockHour,clockMinute,localHour,localMinute]=m;
    const y=Number(year),month=Number(monthPart??1),day=Number(dayPart??1);
    const hour=Number(clockHour??localHour??0),minute=Number(clockMinute??localMinute??0);
    const timed=clockHour!==undefined||localHour!==undefined;
    // Use an astronomical year for the existing Gregorian leap rule, but skip year zero in user-facing dates.
    const leapYear=before?1-y:y;
    const leap=leapYear%4===0&&(leapYear%100!==0||leapYear%400===0);
    const days=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31];
    if (y<1||month<1||month>12||day<1||day>days[month-1]||hour>23||minute>59) throw Error('日期或时刻无效，保持当前篇章。');
    const orderedYear=before?-y:y,lastMonth=monthPart===undefined?12:month;
    const value=[orderedYear,month,day,hour,minute];
    const end=timed?value:[orderedYear,lastMonth,dayPart===undefined?days[lastMonth-1]:day,23,59];
    const period=(era??'')+(before??'')+y+'年'+(monthPart===undefined?'':month+'月')+(dayPart===undefined?'':day+'日');
    return {value,end,period,timed};
  }
  function dateLabel(value) { return `${value[0]<0?'公元前':''}${Math.abs(value[0])}年${value[1]}月${value[2]}日 ${String(value[3]).padStart(2,'0')}:${String(value[4]).padStart(2,'0')}`; }
  function threshold(entry) {
    const blocks=timelineInfo(entry).blocks;
    if (blocks.length!==1) throw Error('需要唯一、完整的 world_timeline，无法自动确定交接时间。');
    const events=blocks[0].split(/\r?\n/).filter(line=>/^\s*(?:[-*•]\s*)?事件[^:：\n]*[:：]/.test(line));
    if (!events.length) throw Error('未找到明确的事件行，无法自动确定交接时间。');
    const line=events.at(-1);
    // 日期只能来自末事件标题紧随的括号；冒号后的叙事正文不参与解析。
    const m=line.match(/^\s*(?:[-*•]\s*)?事件[^:：\n]*[:：]\s*([^()（）]*?)\s*[（(]([^()（）]+)[）)](?:\s*[:：].*)?\s*$/);
    if (!m) throw Error('末事件行的日期括号不明确，保持当前篇章。');
    const sandbox=/沙盒模式/.test(m[1]);
    const segment=m[2].trim(),openEnded=sandbox&&segment.endsWith('∞');
    const range=sandbox?segment.replace(/\s*起?\s*(?:[-－−—–~～至到]\s*)?∞\s*$/,'').replace(/\s*起\s*$/,'').trim():segment;
    const parts=range.split(/\s*(?:[-－−—–~～]|至|到)\s*/);
    if (parts.length>(sandbox&&!openEnded?1:2)) throw Error('末事件日期范围不明确，保持当前篇章。');
    const date=parseDatePart(parts.at(-1));
    if (parts.length===2&&compareDate(parseDatePart(parts[0]).value,sandbox?date.value:date.end)>0) throw Error('末事件日期范围倒序，保持当前篇章。');
    if (sandbox) {
      // A final ∞ opens the sandbox at the last finite anchor, retaining the single-date rule.
      const value=[...date.value.slice(0,3),0,0];
      return {value,strict:false,label:dateLabel(value)+' 起（末事件：沙盒模式）'};
    }
    if (date.timed) return {value:date.value,strict:false,label:dateLabel(date.value)+' 起（末事件结束）'};
    return {value:date.end,strict:true,label:date.period+'过完后（末事件结束）'};
  }
  function wlogDate(text) {
    const raw=String(text||'');
    const blocks=[...raw.matchAll(/<wlog\b([^>]*)>[\s\S]*?<\/wlog\s*>/gi)];
    if (!blocks.length) throw Error('本次AI回复没有完整 wlog，保持当前篇章。');
    const dates=blocks.map(block=>{
      const attrs=[...block[1].matchAll(/(?:^|\s)time\s*=\s*(["'])(.*?)\1/gi)];
      if (attrs.length!==1) throw Error('wlog 的 time 属性缺失或不唯一，保持当前篇章。');
      const value=attrs[0][2].replace(/^\s*(?:🕒\s*)?(?:时间\s*[:：]\s*)?/,'').trim();
      // 只去掉明确的星期后缀，星期不用于判断剧情时间。
      return parseDatePart(value.replace(/\s*[/／]\s*星期[一二三四五六日天1-7]\s*$/,'')).value;
    });
    if (dates.some(d=>compareDate(d,dates[0])!==0)) throw Error('回复中多个 wlog 时间不一致，保持当前篇章。');
    return dates[0];
  }
  function linkCycle(links, from) {
    const seen=new Set();let current=from;
    while(current!==null&&current!==undefined) {
      if(seen.has(current)) return true;
      seen.add(current);current=links.find(link=>link.from===current)?.to;
    }
    return false;
  }

  async function api() {
    const existing = context();
    if (typeof existing.saveWorldInfo !== 'function' || typeof existing.loadWorldInfo !== 'function') throw Error('当前酒馆缺少所需世界书接口，未进行修改。');
    return existing;
  }
  async function read(name) {
    const response = await host.fetch('/api/worldinfo/get', {method:'POST',headers:context().getRequestHeaders(),body:JSON.stringify({name}),cache:'no-store'});
    if (!response.ok) throw Error('读取世界书失败（HTTP '+response.status+'）。');
    const data = await response.json();
    if (!data?.entries || typeof data.entries !== 'object') throw Error('世界书数据格式不正确。');
    return data;
  }
  function assertCurrent(key, token) {
    if (disposed || token !== epoch || identity()?.key !== key) throw Error('角色、聊天或绑定世界书已切换；已取消尚未提交的操作，请刷新。');
  }
  function controls() {
    syncIdentityWatch();
    if(busy)closePicker();
    root.querySelectorAll('[data-refresh],.ts-choice,.ts-route-trigger,.ts-mode-button,[data-auto-link]').forEach(b => {
      const unavailable=b.hasAttribute('data-unavailable')||b.classList.contains('ts-mode-button')&&!autoAvailable;
      b.toggleAttribute('data-save-lock',busy&&!unavailable);
      b.disabled=busy||unavailable;
    });
  }
  function writeStatus(node,message,quiet=false) {
    node.classList.toggle('ts-sr-only',quiet);
    node.textContent=message;
  }
  async function refresh(force=false) {
    const lease=surfaceLease;if(!currentSurface(lease))return;
    paintTimelineCard();
    if (busy || disposed) return;
    closePicker();cancelCharge();clearLinkFeedback();
    const token = ++epoch;
    snapshot = null; list.replaceChildren(); autoNote(''); writeStatus(status,'正在读取…');
    try {
      const id = identity();
      if (!id) { writeStatus(status,'请打开一个角色的单人聊天。群聊暂不支持。'); return; }
      const native=await api();if(!currentSurface(lease))return;
      const books = [];
      for (const name of id.books) {
        const localBase=await native.loadWorldInfo(name);
        if(!currentSurface(lease))return;assertCurrent(id.key,token);
        const data=force||recheck.has(name)?await read(name):localBase;
        if(!currentSurface(lease))return;assertCurrent(id.key,token);
        if(!data?.entries||typeof data.entries!=='object')throw Error('未能读取世界书「'+name+'」。');
        const found = identify(Object.values(data.entries));
        if (found.entries.length) books.push({name,data,localBase,...found});
      }
      if(!currentSurface(lease))return;assertCurrent(id.key, token);
      snapshot = {id,books};
      writeStatus(status,books.length?'':'当前角色绑定的世界书中没有识别到时间线。请确认已导入并绑定角色世界书，再刷新。');
      const saved=readBookSettings();
      const sections=doc.createDocumentFragment();
      for(const book of books)sections.append(renderBook(book,books.length>1,saved));
      list.append(sections);
      controls();
    } catch (error) { if (token === epoch && currentSurface(lease)) { snapshot=null; list.replaceChildren(); writeStatus(status,error.message); } }
  }
  async function writeBook(name,uid,expected,guard,localBase=expected,checkHandoff=null) {
    let submitted=false;
    const perform=async()=>{
      guard();
      const native=await api(), latest=await read(name);
      guard();
      const cached=await native.loadWorldInfo(name);
      guard();
      if(!cached?.entries)throw Error('无法取得当前编辑器的世界书，未提交修改。');
      const merged=mergeBookEdits(localBase,cached,latest);
      checkHandoff?.(merged);
      const updated=switchPlan(merged,uid,expected);
      if(updated===latest&&switchPlan(cached,uid,expected)===cached)return latest;
      guard();submitted=true;
      await native.saveWorldInfo(name,updated,true);
      // ST updates the cache before POST and emits WORLDINFO_UPDATED even for HTTP
      // errors. Verify only the switches: there is no per-entry GET or write receipt.
      const saved=await read(name), rows=chapters(saved);
      if(!rows.has(uid)||[...rows].some(([id,{entry}])=>!!entry.disable!==(id!==uid)))
        throw Error('服务器没有确认目标章节已启用。');
      recheck.delete(name);
      if(typeof native.reloadWorldInfoEditor==='function')native.reloadWorldInfoEditor(name);
      return saved;
    };
    try{
      if(host.navigator.locks?.request)return await host.navigator.locks.request('timeline-switcher:'+name,perform);
      return await perform();
    }catch(error){
      if(submitted)recheck.add(name);
      throw error;
    }
  }
  async function switchTo(name,uid) {
    if(busy||!snapshot||disposed)return;
    const selected=snapshot,token=epoch,shown=selected.books.find(b=>b.name===name);
    if(!shown||shown.entries.filter(entry=>!entry.disable).length===1&&shown.entries.some(entry=>entry.uid===uid&&!entry.disable))return;
    cancelGeneration('已采用手动选择；不会用历史回复覆盖，等待下一次完整AI回复。');
    busy=true;controls();writeStatus(status,'正在保存，请稍候…',true);
    try{
      const saved=await writeBook(name,uid,shown.data,()=>assertCurrent(selected.id.key,token),shown.localBase);
      const sameContext=!disposed&&snapshot===selected&&identity()?.key===selected.id.key;
      if(sameContext){
        paintConfirmedBook(shown,saved,uid);
        writeStatus(status,'已保存：'+shown.byUid.get(uid)?.comment,true);
      }else if(!disposed){
        busy=false;await refresh();
        if(!disposed)writeStatus(status,[status.textContent,'已保存到「'+name+'」。提交期间聊天已切换，列表已刷新。'].filter(Boolean).join('\n'));
      }
    }catch(error){
      if(!disposed&&snapshot===selected&&identity()?.key===selected.id.key){
        const message=(recheck.has(name)?'尚未确认保存结果：':'未提交修改：')+error.message;
        busy=false;
        await refresh(true);
        if(!disposed&&identity()?.key===selected.id.key)writeStatus(status,message);
      }
    }finally{busy=false;controls();}
  }
  const SETTINGS={type:'extension',extension_id:'timeline_switcher_v2'};
  let generation=null,finishTimer=null,autoAvailable=false,connectionNote='';
  const subscriptions=[];
  const autoStatus=root.querySelector('[data-auto-status]');
  function autoNote(message) {writeStatus(autoStatus,message);}
  function announceAuto(message) {writeStatus(autoStatus,message,true);}
  function setConnectionNote(message) {
    if(message||autoStatus.textContent===connectionNote)autoNote(message);
    connectionNote=message;
  }
  function settings() {
    if(typeof getVariables!=='function'||typeof replaceVariables!=='function') throw Error('缺少设置保存接口，自动模式不可用。');
    const saved=getVariables(SETTINGS);
    if(!saved||Object.keys(saved).length===0)return {version:1,books:[]};
    if(saved.version!==1||!Array.isArray(saved.books))throw Error('自动设置格式异常，已暂停自动模式。');
    return saved;
  }
  function bookSettings(saved,name) {
    const book=saved.books.find(b=>b.name===name);
    if(!book)return {name,auto:false,links:[]};
    if(typeof book.auto!=='boolean'||!Array.isArray(book.links)||book.links.some(l=>!Number.isInteger(l.from)||!Number.isInteger(l.to)))throw Error('该书自动设置格式异常，已暂停自动模式。');
    return book;
  }
  function readBookSettings() {
    try{return settings();}catch(error){autoNote(error.message);return null;}
  }
  function saveSettings(name, change, message='接续设置已保存；从下一次完整AI回复开始检查。') {
    const saved=settings(),book=bookSettings(saved,name),updated=change(book);
    if(updated===book)return book;
    const books=saved.books.filter(record=>record.name!==name);
    replaceVariables({...saved,books:[...books,updated]},SETTINGS);
    cancelGeneration(message);
    return updated;
  }
  function assertSettingsBook(book) {
    if(busy||!currentSurface(surfaceLease)||!snapshot?.books.includes(book)||snapshot.id.key!==identity()?.key)throw Error('当前正在操作或角色已切换，请刷新。');
  }
  function chapterName(entry) {
    return entry.comment||'未命名时间线 #'+entry.uid;
  }
  function renderBook(book,showName,saved) {
    book.byUid=new Map(book.entries.map(entry=>[entry.uid,entry]));
    book.rows=new Map();
    const section=element('section','ts-book'), track=element('div','ts-track');
    book.section=section;
    if(showName)section.append(element('h2','ts-book-name',book.name));
    book.warning=element('p','ts-book-warning');
    section.append(book.warning);
    let configuration=null;
    if(saved){
      try{configuration=bookSettings(saved,book.name);}catch(error){autoNote(error.message);}
    }
    section.append(renderMode(book,configuration),track);
    for(const entry of book.entries) {
      const row=element('article','ts-entry'), choice=element('button','ts-choice',chapterName(entry));
      const node=element('span','ts-node'), branch=element('span','ts-branch');
      node.setAttribute('aria-hidden','true');branch.setAttribute('aria-hidden','true');
      choice.type='button';choice.addEventListener('click',()=>switchTo(book.name,entry.uid));
      const route=element('div','ts-routing'), hint=element('p','ts-handoff');
      let handoff;
      try{handoff='交接时间：'+threshold(entry).label;}catch(error){handoff='暂不能自动接续：'+error.message;}
      row.append(node,branch,choice,hint,route);
      book.rows.set(entry.uid,{row,choice,hint,handoff,paintRoute:renderRoutePicker(book,entry,route,configuration!==null)});
      track.append(row);
    }
    paintBookActivity(book);
    if(configuration)paintRoutes(book,configuration);
    return section;
  }
  function paintBookActivity(book) {
    let active=0;
    for(const entry of book.entries){
      const selected=!entry.disable, controls=book.rows.get(entry.uid);
      if(selected)active++;
      controls.row.dataset.active=String(selected);
      controls.choice.setAttribute('aria-pressed',String(selected));
    }
    book.warning.hidden=active===1;
    book.warning.textContent=active===1?'':active+' 项启用，请选择一项。';
  }
  function paintConfirmedBook(book,saved,uid) {
    const entries=identify(Object.values(saved.entries)).entries;
    const activation=book.byUid.get(uid)?.disable===true;
    const redraw=entries.length!==book.entries.length||entries.some((entry,i)=>{
      const previous=book.entries[i];
      return previous?.uid!==entry.uid||previous.comment!==entry.comment||previous.content!==entry.content;
    });
    book.data=saved;book.localBase=saved;book.entries=entries;
    if(redraw){
      const previous=book.section;
      resetLinkBadge(previous.querySelector('[data-auto-link] .ts-tile-badge'));
      previous.replaceWith(renderBook(book,snapshot.books.length>1,readBookSettings()));
    }else{
      book.byUid=new Map(entries.map(entry=>[entry.uid,entry]));
      paintBookActivity(book);
    }
    if(activation&&!panel.hidden&&currentSurface(surfaceLease))chargeEntry(book.rows.get(uid)?.row);
  }
  function paintRoutes(book,config) {
    const next=new Map();
    for(const edge of config.links)if(!next.has(edge.from))next.set(edge.from,edge.to);
    const cycles=cyclicTimelinePositions(next);
    for(const [id,controls] of book.rows){
      const to=next.get(id),missing=to!==undefined&&!book.byUid.has(to);
      controls.paintRoute(to);
      controls.hint.textContent=controls.handoff+(missing?'；原接续条目已不存在，请重新选择。':'')+(cycles.has(id)?'；接续链有循环，自动切换已阻止。':'');
    }
  }
  function resetLinkBadge(badge){
    if(linkFeedbackTimers.has(badge)){
      host.clearTimeout(linkFeedbackTimers.get(badge));
      linkFeedbackTimers.delete(badge);
    }
    delete badge.dataset.result;
    badge.removeAttribute('data-mixed');
    badge.textContent='一键连接 ↗';
  }
  function clearLinkFeedback(){
    for(const badge of linkFeedbackTimers.keys())resetLinkBadge(badge);
  }
  function timelineTile(classes,title,caption){
    const button=element('button','ts-tile '+classes),top=element('span','ts-tile-top');
    const icon=element('span','ts-tile-icon'),badge=element('span','ts-tile-badge');
    const copy=element('span','ts-tile-copy'),name=element('strong','',title),sub=element('small','',caption);
    button.type='button';icon.setAttribute('aria-hidden','true');
    top.append(icon,badge);copy.append(name,sub);button.append(top,copy);
    return {button,badge,sub};
  }
  function renderMode(book,config) {
    const wrap=element('div','ts-mode');
    const mode=timelineTile('ts-mode-button','自动模式','');
    const link=timelineTile('ts-link-button','自动连接时间线','点击后自动连接符合命名规范的世界书');
    mode.button.setAttribute('aria-label',book.name+' 模式切换');
    link.button.dataset.autoLink='';link.button.setAttribute('aria-label',book.name+' 自动连接时间线');
    const announcement=element('span','ts-sr-only');announcement.setAttribute('role','status');link.button.append(announcement);
    for(const {button} of [mode,link])if(!config)button.dataset.unavailable='';
    const paint=state=>{
      const enabled=state?.auto===true;
      mode.button.setAttribute('aria-pressed',String(enabled));
      mode.badge.textContent=enabled?'已开启':'已关闭';
      mode.sub.textContent=enabled?'按已选接续自动推进 · 仅本书':'手动切换 · 接续关系保留';
    };
    paint(config);resetLinkBadge(link.badge);wrap.append(mode.button,link.button);
    mode.button.addEventListener('click',()=>{
      try{
        assertSettingsBook(book);
        if(!autoAvailable)throw Error('缺少完整生成事件接口，自动模式暂不可用。');
        const updated=saveSettings(book.name,current=>({...current,auto:!current.auto}));
        paint(updated);
        announceAuto(updated.auto?'已开启自动模式，等待下一次完整AI回复。':'已回到手动模式，接续关系已保留。');
      }catch(error){autoNote(error.message);}
    });
    link.button.addEventListener('click',()=>{
      resetLinkBadge(link.badge);
      try{
        assertSettingsBook(book);
        const planned=discoverTimelineContinuations(Object.values(book.data.entries));
        let result;
        const updated=saveSettings(book.name,current=>{
          result=mergeTimelineContinuations(current.links,planned);
          return result.added||result.replaced?{...current,links:result.links}:current;
        },'');
        const {added,replaced,blocked}=result;
        let label='未新增连接', spoken=label;
        if(added&&replaced)spoken='已新增 '+added+' 条，已替换 '+replaced+' 条连接';
        else if(added){label='新增 '+added+' 条';spoken='已新增 '+added+' 条连接';}
        else if(replaced){label='替换 '+replaced+' 条';spoken='已替换 '+replaced+' 条连接';}
        if(added||replaced){paintRoutes(book,updated);link.badge.dataset.result='success';}
        link.badge.toggleAttribute('data-mixed',Boolean(added&&replaced));
        if(added&&replaced)link.badge.replaceChildren(element('span','','新增 '+added),element('span','','替换 '+replaced));
        else link.badge.textContent=label;
        announcement.textContent=spoken+(blocked?'；'+blocked+' 条因会出现循环，未连接。':'');
        setConnectionNote(blocked?blocked+' 条接续会形成循环，已保留这些篇章原有设置。':'');
      }catch(error){
        link.badge.textContent='连接失败';
        announcement.textContent='连接失败：'+error.message;
        setConnectionNote(error.message);
      }
      linkFeedbackTimers.set(link.badge,host.setTimeout(()=>resetLinkBadge(link.badge),2200));
    });
    return wrap;
  }
  function cancelGeneration(message,report=announceAuto) {
    if(generation)generation.cancelled=true;
    generation=null;
    if(finishTimer!==null){clearTimeout(finishTimer);finishTimer=null;}
    syncIdentityWatch();
    if(message)report(message);
  }
  function messageKey(message,index) {return [index,message?.swipe_id??0,message?.mes??'',message?.gen_started??null,message?.gen_finished??null];}
  function autoSettings(config,books){return books.map(name=>bookSettings(config,name)).filter(b=>b.auto).map(({name,links})=>[name,links.map(({from,to})=>[from,to])]);}
  function streamFailed(run) {
    const stream=context().streamingProcessor;
    return !!(run.failed||(stream&&stream!==run.initialStream&&(stream.isStopped||stream.abortController?.signal?.aborted)));
  }
  function generationStart(type,options,dryRun) {
    cancelGeneration();
    if(disposed||busy||dryRun||!['normal','regenerate','continue','swipe','append','appendFinal'].includes(type??'normal'))return;
    try{
      const id=identity();if(!id)return;
      const config=settings();
      if(!id.books.some(name=>bookSettings(config,name).auto)){announceAuto('手动模式：本次回复不会自动切换。');return;}
      const chat=context().chat||[];
      generation={key:id.key,books:id.books,config:autoSettings(config,id.books),baseline:messageKey(chat[chat.length-1],chat.length-1),initialStream:context().streamingProcessor,failed:false,ended:false,candidate:null,cancelled:false,done:false};
      syncIdentityWatch(id.key);
      announceAuto('自动模式：等待本次AI回复完成…');
    }catch(error){autoNote(error.message);}
  }
  function received(index,type) {
    const run=generation;
    if(!run||run.cancelled||run.done||!['normal','regenerate','continue','swipe','append','appendFinal'].includes(type??'normal'))return;
    try {if(!Number.isInteger(index)||identity()?.key!==run.key)return;}catch(error){cancelGeneration(error.message,autoNote);return;}
    run.candidate=index;
    const stream=context().streamingProcessor;
    if(stream&&stream!==run.initialStream&&(stream.isStopped||stream.abortController?.signal?.aborted))run.failed=true;
    queueFinish(run);
  }
  function ended() {if(generation){generation.ended=true;queueFinish(generation);}}
  function queueFinish(run) {
    if(!run.ended||run.candidate===null||run.done||run.cancelled)return;
    if(finishTimer!==null)clearTimeout(finishTimer);
    // 流式路径可能先发结束事件、后发收信事件；下一任务再读取最终原始正文。
    finishTimer=setTimeout(()=>{finishTimer=null;finishGeneration(run).catch(error=>autoNote(error.message));},0);
  }
  function assertRun(run) {
    if(disposed||run.cancelled||generation!==run||identity()?.key!==run.key||!equalBranch(autoSettings(settings(),run.books),run.config))throw Error('自动检查已取消：角色、聊天或设置已改变。');
    const message=context().chat?.[run.candidate];
    if(run.fingerprint&&!equalBranch(messageKey(message,run.candidate),run.fingerprint))throw Error('AI消息已改变，取消本次自动检查。');
  }
  async function finishGeneration(run) {
    if(run.done||run.cancelled||generation!==run||disposed)return;
    run.done=true; // 同一次回复只消费一次；任何失败都不自动重试。
    if(busy){cancelGeneration('正在保存章节，本次不重复切换。',autoNote);return;}
    try{
      assertRun(run);
      if(streamFailed(run))throw Error('生成被停止或流式回复失败，本次不自动切换。');
      const chat=context().chat||[],message=chat[run.candidate];
      if(!message||message.is_user||message.is_system||run.candidate!==chat.length-1)throw Error('本次没有最新的完整AI消息，保持当前篇章。');
      run.fingerprint=messageKey(message,run.candidate);
      if(run.candidate<run.baseline[0]||equalBranch(run.baseline,run.fingerprint))throw Error('消息没有更新，不使用历史回复触发切换。');
      const now=wlogDate(message.mes),reports=[],issues=[];
      busy=true;controls();
      for(const name of run.books) {
        assertRun(run);
        const config=bookSettings(settings(),name);
        if(!config.auto)continue;
        const localBase=await (await api()).loadWorldInfo(name);assertRun(run);
        const data=recheck.has(name)?await read(name):localBase;assertRun(run);
        if(!data?.entries){issues.push(name+'：未能读取世界书，保持不变。');continue;}
        const entries=identify(Object.values(data.entries)).entries;
        const active=entries.filter(e=>!e.disable);
        if(active.length!==1){issues.push(name+'：时间线启用数量不是1，保持不变。');continue;}
        const current=active[0],targetId=config.links.find(l=>l.from===current.uid)?.to;
        if(targetId===undefined){issues.push(name+'：'+current.comment+' 未设置接续，保持不变。');continue;}
        if(linkCycle(config.links,current.uid)){issues.push(name+'：接续链有循环，保持不变。');continue;}
        const next=entries.find(e=>e.uid===targetId);
        if(!next||next.uid===current.uid){issues.push(name+'：接续条目失效，保持不变。');continue;}
        let handoff;
        try{handoff=threshold(current);}catch(error){issues.push(name+'：'+error.message);continue;}
        const cmp=compareDate(now,handoff.value);
        if(cmp<0||(cmp===0&&handoff.strict)){reports.push(name+'：当前 '+dateLabel(now)+'；等待 '+handoff.label);continue;}
        const saved=await writeBook(name,next.uid,data,()=>assertRun(run),localBase,latest=>{
          const row=chapters(latest).get(current.uid);
          if(!row||row.entry.disable)throw Error('当前篇章已切换，不重复推进。');
          const updated=threshold(row.entry), diff=compareDate(now,updated.value);
          if(diff<0||(diff===0&&updated.strict))throw Error('交接时间已更新，保持当前篇章。');
        });
        const shown=identity()?.key===run.key&&snapshot?.id.key===run.key?snapshot.books.find(book=>book.name===name):null;
        if(shown)paintConfirmedBook(shown,saved,next.uid);
        reports.push(name+'：已自动接续到 '+next.comment+'。每次回复最多接续一篇。');
      }
      if(issues.length)autoNote(issues.join('\n'));
      else announceAuto(reports.join('\n')||'当前绑定世界书未开启自动模式。');
    }catch(error){autoNote('未能确认本次自动切换：'+error.message);}
    finally{if(generation===run)generation=null;busy=false;controls();if(!disposed&&!panel.hidden&&snapshot?.id.key!==identity()?.key)await refresh();}
  }
  function installEvents() {
    try{
      const events=context().eventTypes;
      if(typeof eventOn!=='function'||!events?.GENERATION_STARTED||!events?.GENERATION_ENDED||!events?.MESSAGE_RECEIVED||!events?.GENERATION_STOPPED||!events?.CHAT_CHANGED)throw Error('缺少完整生成事件接口，自动模式暂不可用；手动切换仍可使用。');
      autoAvailable=true;
      subscriptions.push(eventOn(events.GENERATION_STARTED,generationStart),eventOn(events.MESSAGE_RECEIVED,received),eventOn(events.GENERATION_ENDED,ended),eventOn(events.GENERATION_STOPPED,()=>cancelGeneration('生成已停止，本次不自动切换。')),eventOn(events.CHAT_CHANGED,()=>{cancelGeneration('聊天已切换；等待新回复，不扫描历史消息。');if(!panel.hidden||busy)checkIdentity();}));
    }catch(error){writeStatus(root.querySelector('[data-event-error]'),error.message);}
  }

  // Extension-owned presentation. Hub supplies only the standard panel capability.
  let picker=null,pickerSerial=0;
  let activeCharge=null;
  const reducedMotion=host.matchMedia?.('(prefers-reduced-motion: reduce)');
  const CHARGE_W = 160, CHARGE_H = 60, CHARGE_DURATION = 780;
  const SETTLE_DURATION = 240;
  const CHARGE_COLORS = {
    start: [64, 42, 114],
    end:   [33, 24, 58],
    rim:   [176, 128, 255],
    core:  [248, 240, 255],
  };
  let chargeSeed = 19;

  function chargeSmoothstep(start, end, val) {
    const t = Math.max(0, Math.min(1, (val - start) / (end - start)));
    return t * t * (3 - 2 * t);
  }

  function createLeftBiasedErosionField(seed) {
    const hash = (x, y) => {
      const v = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
      return v - Math.floor(v);
    };
    const noise = (x, y) => {
      const ix = Math.floor(x), iy = Math.floor(y);
      const dx = chargeSmoothstep(0, 1, x - ix), dy = chargeSmoothstep(0, 1, y - iy);
      return (hash(ix, iy) * (1 - dx) + hash(ix + 1, iy) * dx) * (1 - dy) +
        (hash(ix, iy + 1) * (1 - dx) + hash(ix + 1, iy + 1) * dx) * dy;
    };
    const field = new Float32Array(CHARGE_W * CHARGE_H);
    let min = Infinity, max = -Infinity;
    for (let y = 0; y < CHARGE_H; y++) {
      for (let x = 0; x < CHARGE_W; x++) {
        const wx = x + noise(x * 0.05 + seed, y * 0.05) * 11;
        const wy = y + noise(x * 0.05, y * 0.05 + seed) * 11;
        const organic = noise(wx * 0.09, wy * 0.09) * 0.43 +
          noise(wx * 0.27, wy * 0.27) * 0.41 + noise(wx * 0.50, wy * 0.50) * 0.16;
        // The lit surface enters at the timeline node, halfway down the left edge.
        const nx = x / CHARGE_W;
        const ny = (y / CHARGE_H) - 0.5;
        const fromInlet = Math.hypot(nx * 1.1, ny * 0.52);
        const val = fromInlet * 0.76 + organic * 0.24;
        field[y * CHARGE_W + x] = val;
        if (val < min) min = val;
        if (val > max) max = val;
      }
    }
    const span = max - min || 1;
    for (let i = 0; i < field.length; i++) field[i] = (field[i] - min) / span;
    return field;
  }

  function makeChargeGradient() {
    const grad = new Float32Array(CHARGE_W * CHARGE_H * 3);
    for (let y = 0; y < CHARGE_H; y++) {
      for (let x = 0; x < CHARGE_W; x++) {
        const i = y * CHARGE_W + x;
        const nx = x / CHARGE_W;
        const ny = (y / CHARGE_H) - 0.5;
        const dDiag = (nx * 0.72 + (y / CHARGE_H) * 0.28);
        const inletGlow = Math.max(0, 1 - Math.hypot(nx * 2.1, ny * 1.6)) * 0.38;
        for (let c = 0; c < 3; c++) {
          const base = CHARGE_COLORS.start[c] + (CHARGE_COLORS.end[c] - CHARGE_COLORS.start[c]) * dDiag;
          grad[i * 3 + c] = Math.min(255, base + CHARGE_COLORS.rim[c] * inletGlow);
        }
      }
    }
    return grad;
  }
  let chargeGradient;
  function cancelCharge(){
    if(!activeCharge)return;
    const {frame,layer,row}=activeCharge;
    activeCharge=null;
    host.cancelAnimationFrame(frame);
    layer.remove();
    delete row.dataset.charging;
    delete row.dataset.chargeRim;
    row.style.removeProperty('--ts-settle');
  }

  function chargeEntry(row){
    if(!row||panel.inert||reducedMotion?.matches||!host.requestAnimationFrame)return;
    cancelCharge();
    const visible=scroller.getBoundingClientRect(),bounds=row.getBoundingClientRect();
    if(bounds.bottom<=visible.top||bounds.top>=visible.bottom||!row.clientHeight)return;

    const layer=element('span','ts-charge'),canvas=element('canvas','ts-charge-canvas');
    layer.setAttribute('aria-hidden','true');
    canvas.width=CHARGE_W;canvas.height=CHARGE_H;
    let ctx,buffer;
    try{
      ctx=canvas.getContext('2d');
      if(!ctx)return;
      buffer=ctx.createImageData(CHARGE_W,CHARGE_H);
    }catch(_){return;}
    const grad=chargeGradient??=makeChargeGradient();
    const noise=createLeftBiasedErosionField(chargeSeed+=13.7);
    const pixels=buffer.data;
    layer.append(canvas);row.append(layer);
    const charge=activeCharge={layer,row,frame:0};
    row.dataset.charging='';
    const startedAt=host.performance.now();
    let fullyPainted=false;

    function drawFrame(progress) {
      const step = progress < 0.14 ? (progress / 0.14) * 0.07 : 0.07 + ((progress - 0.14) / 0.86) * 0.93;
      // Finish just beyond the last cell, with the ridge still visible at the edge.
      const threshold = step * 1.18 - 0.08 - 0.095 * chargeSmoothstep(.72, 1, progress);
      const envelope = chargeSmoothstep(0, 0.08, progress);
      for (let i = 0; i < noise.length; i++) {
        const off = i * 4;
        const dist = noise[i] - threshold;
        const sq = dist * dist;
        const rim = envelope ? Math.exp(-sq / 0.0016) * envelope : 0;
        const lit = dist < 0 ? 1 : 0;
        if (!lit && rim <= 0.02) {
          pixels[off + 3] = 0;
          continue;
        }
        const core = envelope ? Math.exp(-sq / 0.00012) * envelope : 0;
        for (let c = 0; c < 3; c++) {
          pixels[off + c] = Math.min(255, grad[i * 3 + c] * lit + CHARGE_COLORS.rim[c] * rim * 1.18 + CHARGE_COLORS.core[c] * core);
        }
        pixels[off + 3] = Math.min(1, lit + rim * 0.94 + core) * 255;
      }
      ctx.putImageData(buffer, 0, 0);
    }

    function tick(now){
      if(activeCharge!==charge)return;
      if(!row.isConnected||row.dataset.active!=='true'||panel.hidden||panel.inert||!currentSurface(surfaceLease)){
        cancelCharge();return;
      }
      const elapsed=Math.max(0,now-startedAt);
      if(!fullyPainted){
        const progress=Math.min(1,elapsed/CHARGE_DURATION);
        row.toggleAttribute('data-charge-rim',progress>=.62);
        drawFrame(progress);
        fullyPainted=progress===1;
      }else{
        const settle=chargeSmoothstep(0,SETTLE_DURATION,elapsed-CHARGE_DURATION);
        if(settle===1){cancelCharge();return;}
        layer.style.opacity=String(1-settle);
        row.style.setProperty('--ts-settle',String(settle));
      }
      charge.frame=host.requestAnimationFrame(tick);
    }
    drawFrame(0);
    charge.frame=host.requestAnimationFrame(tick);
  }
  function clamp(value,min,max){return Math.max(min,Math.min(max,value));}
  function viewport(){return {width:host.innerWidth,height:host.innerHeight};}
  function closePicker(restoreFocus=false){if(!picker)return;const old=picker;picker=null;old.trigger.setAttribute('aria-expanded','false');old.popup.remove();if(restoreFocus&&old.trigger.isConnected)old.trigger.focus();}
  function renderRoutePicker(book,entry,routing,available){
    const trigger=element('button','ts-route-trigger'), label=element('span');
    trigger.type='button';trigger.dataset.routingTrigger='';
    if(!available)trigger.dataset.unavailable='';
    trigger.setAttribute('aria-haspopup','listbox');trigger.setAttribute('aria-expanded','false');
    trigger.append(label);routing.append(trigger);
    const accessible=chapterName(entry)+' 自动接续到';
    let selected;
    function sync(target){
      selected=target;
      const option=book.byUid.get(target);
      label.textContent=option?chapterName(option):'不自动切换';
      trigger.title=label.textContent;
      trigger.setAttribute('aria-label',accessible+'：'+label.textContent);
    }
    function select(to){
      try{
        assertSettingsBook(book);
        if(to!==undefined&&(!book.byUid.has(to)||to===entry.uid))throw Error('请选择本书的其他时间线。');
        const saved=saveSettings(book.name,current=>{
          if(current.links.find(edge=>edge.from===entry.uid)?.to===to)return current;
          const links=current.links.filter(edge=>edge.from!==entry.uid);
          if(to!==undefined)links.push({from:entry.uid,to});
          if(linkCycle(links,entry.uid))throw Error('这会形成循环接续，请改选另一篇或“不自动切换”。');
          return {...current,links};
        });
        paintRoutes(book,saved);
      }catch(error){autoNote(error.message);}
      closePicker(true);
    }
    function show(fromEnd=false){
      if(trigger.disabled||busy)return;
      if(picker?.trigger===trigger){closePicker(true);return;}
      closePicker();
      const popup=element('div','ts-picker'),buttons=[];
      popup.id='meeme-ts-picker-'+(++pickerSerial);
      popup.setAttribute('role','listbox');popup.setAttribute('aria-label',accessible);
      let selectedIndex=0;
      function appendOption(target,text){
        const b=element('button','',text);b.type='button';b.tabIndex=-1;b.setAttribute('role','option');
        b.setAttribute('aria-selected',String(target===selected));
        b.onclick=()=>select(target);
        if(target===selected)selectedIndex=buttons.length;
        popup.append(b);buttons.push(b);
      }
      appendOption(undefined,'不自动切换');
      for(const target of book.entries)if(target.uid!==entry.uid)appendOption(target.uid,chapterName(target));
      // Keep options above the panel in the same layer and outside the clipping box.
      popup.style.zIndex=String((Number(host.getComputedStyle(panel).zIndex)||0)+1);
      panel.parentElement.appendChild(popup);trigger.setAttribute('aria-expanded','true');trigger.setAttribute('aria-controls',popup.id);picker={popup,trigger};
      const rect=trigger.getBoundingClientRect(),v=viewport(),width=Math.min(Math.max(260,rect.width),v.width-16),spaceBelow=v.height-rect.bottom-12,spaceAbove=rect.top-12;
      const below=spaceBelow>=Math.min(240,spaceAbove),height=Math.max(1,Math.min(320,below?spaceBelow:spaceAbove));
      Object.assign(popup.style,{left:clamp(rect.left,8,Math.max(8,v.width-width-8))+'px',top:(below?rect.bottom+5:8)+'px',width:width+'px',maxHeight:height+'px'});
      if(!below)popup.style.top=Math.max(8,rect.top-popup.getBoundingClientRect().height-5)+'px';
      let index=fromEnd?buttons.length-1:selectedIndex;
      function focus(i){index=(i+buttons.length)%buttons.length;buttons[index]?.focus();}
      popup.addEventListener('keydown',event=>{if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();focus(event.key==='Home'?0:event.key==='End'?buttons.length-1:index+(event.key==='ArrowDown'?1:-1));}else if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closePicker(true);}else if(event.key==='Tab'){closePicker(true);}});
      buttons.forEach((button,i)=>button.addEventListener('focus',()=>{index=i;}));focus(index);
    }
    sync();
    trigger.addEventListener('click',()=>show());
    trigger.addEventListener('keydown',event=>{if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();show(event.key==='ArrowUp');}});
    return sync;
  }
  function open(lease){
    if(disposed||!lease?.isCurrent()||extensionAPI.signal.aborted)return false;
    surfaceLease=lease;
    refresh();
    return extensionAPI.showPanel(lease);
  }
  function outsidePointer(event){if(picker&&!picker.popup.contains(event.target)&&!picker.trigger.contains(event.target))closePicker();}
  function resized(){closePicker();cancelCharge();}
  function panelScrolled(){closePicker();}
  const helpButton=panel.querySelector('[data-naming-help]'),guide=panel.querySelector('.ts-guide');
  const guidePage=guide.querySelector('.ts-guide-page'),guideFace=guide.querySelector('.ts-guide-face');
  const mainHeader=panel.querySelector('.mm-tool-heading'),guideVeil=panel.querySelector('.ts-guide-veil');
  const dock=panel.querySelector('.ts-dock-wrap'),back=dock.querySelector('.mm-return');
  let guideMotion=null,guideClosing=false;
  function stopGuideMotion(){
    if(guideMotion){for(const animation of guideMotion)animation.cancel();guideMotion=null;}
  }
  function finishGuide(restoreFocus){
    stopGuideMotion();
    guideClosing=false;guide.hidden=true;guideVeil.hidden=true;
    panel.append(dock);
    guidePage.inert=false;mainHeader.inert=false;scroller.inert=false;
    helpButton.setAttribute('aria-expanded','false');
    if(restoreFocus)helpButton.focus({preventScroll:true});
  }
  // Adapted from MieMie Preset Manager dialog-motion.ts, Copyright (C) 2026 louisSSR, GPL-3.0-or-later.
  // Animate the shell from its trigger; text and controls always render at their native size.
  function animateGuide(opening){
    const start=guideMotion&&!opening?host.getComputedStyle(guideFace):null;
    const interruptedFace=start?{transform:start.transform,opacity:start.opacity,borderRadius:start.borderRadius}:null;
    const veilOpacity=start?host.getComputedStyle(guideVeil).opacity:1;
    const pageOpacity=start?host.getComputedStyle(guidePage).opacity:1;
    stopGuideMotion();
    const bounds=guide.getBoundingClientRect(),anchor=helpButton.querySelector('.ts-info-disc').getBoundingClientRect();
    if(reducedMotion?.matches||typeof guideFace.animate!=='function'||!bounds.width||!bounds.height||!anchor.width||!anchor.height){
      if(!opening)finishGuide(true);
      return;
    }
    const sx=anchor.width/bounds.width,sy=anchor.height/bounds.height;
    const x=anchor.left-bounds.left,y=anchor.top-bounds.top;
    const anchorFrame={transform:'translate3d('+x+'px,'+y+'px,0) scale('+sx+','+sy+')',borderRadius:'50%',opacity:opening ? .5 : 0};
    const fullFrame={transform:'translate3d(0,0,0) scale(1,1)',borderRadius:host.getComputedStyle(guide).borderRadius,opacity:1};
    const shell=guideFace.animate(opening?[anchorFrame,fullFrame]:[interruptedFace||fullFrame,anchorFrame],{
      duration:opening?360:240,easing:opening?'cubic-bezier(.16,1,.3,1)':'cubic-bezier(.4,0,.6,1)',fill:'both',
    });
    const content=guidePage.animate(opening?[{opacity:0},{opacity:1}]:[{opacity:pageOpacity},{opacity:0}],{
      duration:opening?140:90,delay:opening?180:0,easing:'ease-out',fill:'both',
    });
    const veil=guideVeil.animate(opening?[{opacity:0},{opacity:1}]:[{opacity:veilOpacity},{opacity:0}],{
      duration:opening?360:240,easing:'ease-out',fill:'both',
    });
    const animations=guideMotion=[shell,content,veil];
    void shell.finished.then(()=>{
      if(guideMotion!==animations)return;
      if(opening)stopGuideMotion();else finishGuide(true);
    },()=>{});
  }
  function closeGuide(){
    if(guide.hidden)return false;
    if(!guideClosing){
      guideClosing=true;guidePage.inert=true;
      panel.focus({preventScroll:true});
      animateGuide(false);
    }
    return true;
  }
  helpButton.onclick=()=>{
    if(!guide.hidden||about?.isOpen())return;
    closePicker();guide.hidden=false;guideVeil.hidden=false;guidePage.append(dock);
    guide.querySelector('.ts-guide-content').scrollTop=0;
    helpButton.setAttribute('aria-expanded','true');
    guide.querySelector('h2').focus({preventScroll:true});
    mainHeader.inert=true;scroller.inert=true;
    animateGuide(true);
  };
  function handleGuideTab(event){
    if(event.key!=='Tab'||guideClosing)return;
    const first=guide.querySelector('.ts-guide-content');
    if(event.shiftKey&&(doc.activeElement===first||doc.activeElement===guide.querySelector('h2'))){
      event.preventDefault();back.focus();
    }else if(!event.shiftKey&&doc.activeElement===back){
      event.preventDefault();first.focus();
    }
  }
  guide.addEventListener('keydown',handleGuideTab);
  const image=mainHeader.querySelector('[data-tool-icon]');
  image.src=resources.icon;
  const about=resources.mountAbout?.({
    panel, heading:mainHeader.querySelector('.mm-tool-titles strong'), image, beforeOpen:closePicker,
  });
  const backFromPage=()=>about?.back()||closeGuide();
  back.onclick=()=>backFromPage()||(currentSurface(surfaceLease)&&extensionAPI.closePanel(surfaceLease));
  panel.tabIndex=-1;
  doc.addEventListener('pointerdown',outsidePointer,true);host.addEventListener('resize',resized);panel.addEventListener('scroll',panelScrolled,true);
  reducedMotion?.addEventListener?.('change',cancelCharge);
  const presentationObserver=new host.MutationObserver(()=>{syncIdentityWatch();closePicker();if(panel.hidden||panel.inert){if(!guide.hidden)finishGuide(false);cancelCharge();clearLinkFeedback();}});
  presentationObserver.observe(panel,{attributes:true,attributeFilter:['hidden','inert','style']});
  function cleanupPresentation(){guide.removeEventListener('keydown',handleGuideTab);stopGuideMotion();closePicker();presentationObserver.disconnect();doc.removeEventListener('pointerdown',outsidePointer,true);host.removeEventListener('resize',resized);panel.removeEventListener('scroll',panelScrolled,true);reducedMotion?.removeEventListener?.('change',cancelCharge);cancelCharge();}

  root.querySelector('[data-refresh]').onclick=()=>refresh(true);
  let identityTimer=null,lastKey;
  function syncIdentityWatch(knownKey){
    if(disposed||(panel.hidden&&!busy&&!generation)){
      if(identityTimer!==null){clearInterval(identityTimer);identityTimer=null;}
    }else if(identityTimer===null){
      try{lastKey=knownKey??identity()?.key;}catch{lastKey=undefined;}
      // Open panels and pending writes must also catch hosts changing bindings silently.
      identityTimer=setInterval(checkIdentity,800);
    }
  }
  function checkIdentity(){
    try {
      const c=context();if(!panel.hidden)paintTimelineCard(c);
      const key=identity(c)?.key;
      if(key!==lastKey){
        lastKey=key;epoch++;closePicker();cancelCharge();
        cancelGeneration('角色或聊天已切换；等待新回复，不扫描历史消息。');
        snapshot=null;list.replaceChildren();if(!panel.hidden&&!busy)refresh();
      }
    }catch(error){snapshot=null;list.replaceChildren();writeStatus(status,error.message);}
  }
  function cleanup(){
    if(disposed)return;
    about?.dispose();
    disposed=true;surfaceLease=null;epoch++;cleanupPresentation();clearLinkFeedback();cancelGeneration();
    subscriptions.forEach(s=>s.stop());root.remove();
    extensionAPI.signal.removeEventListener('abort',cleanup);
    if(host[KEY]?.root===root)delete host[KEY];
  }
  extensionAPI.onCleanup(cleanup);
  extensionAPI.signal.addEventListener('abort',cleanup,{once:true});
  installEvents();
  extensionAPI.attachPanel(panel,{icon:resources.icon});
  extensionAPI.registerBackHandler(()=>{
    if(backFromPage())return true;
    if(!picker)return false;
    closePicker(true);
    return true;
  });
  const controller={open,root,closePicker,dispose:cleanup};
  host[KEY]=controller; // Compatibility bridge owned solely by the Extension.
  return controller;
}
