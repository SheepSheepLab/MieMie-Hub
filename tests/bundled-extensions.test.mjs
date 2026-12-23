import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, writeFile, mkdtemp, cp, rm, readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {JSDOM, VirtualConsole} from 'jsdom';
import {loadBundledExtensions} from '../src/bundled-extensions.js';
const run = promisify(execFile), project = new URL('../', import.meta.url);
const pkg = JSON.parse(await readFile(new URL('package.json', project)));
const full = JSON.parse(await readFile(new URL(`build/MieMie-Hub-${pkg.version}.json`, project)));
const tick = () => new Promise(resolve => setImmediate(resolve));
async function until(check) {
  for (let i=0;i<200;i++) {if (check()) return; await new Promise(r=>setTimeout(r,5));}
  assert.fail('fixture condition timed out');
}
async function fixture(t, artifact=full, hostAPI=true, preferences=null) {
  const errors=[], subscriptions=new Set(), timers=new Set();
  const vc=new VirtualConsole(); vc.on('jsdomError',e=>errors.push(String(e)));
  const dom=new JSDOM('<!doctype html><body></body>',{url:'http://127.0.0.1:8000',runScripts:'outside-only',virtualConsole:vc});
  const h=dom.window,d=h.document;
  const vars={version:1,books:[{name:'book',auto:false,links:[{from:1,to:2}]}]};
  const before=JSON.stringify(vars);
  const book={entries:{1:{uid:1,comment:'One',disable:false,content:'<world_timeline>事件一：结束（60年3月15日）：结束</world_timeline>'},2:{uid:2,comment:'Two',disable:true,content:'<world_timeline>事件一：结束（60年3月20日）：结束</world_timeline>'}}};
  const worlds=new Map([['book',book]]);
  let writes=0, reads=0, settingsWrites=0, settingsError, holdRead=null, frame;
  const ctx={characterId:0,characters:[{name:'Fixture',avatar:'fixture.png'}],chatId:'fixture-chat',chat:[],eventTypes:Object.fromEntries(['GENERATION_STARTED','MESSAGE_RECEIVED','GENERATION_ENDED','GENERATION_STOPPED','CHAT_CHANGED'].map(x=>[x,x])),
    getRequestHeaders:()=>({'Content-Type':'application/json'}),loadWorldInfo:async name=>holdRead?holdRead():structuredClone(worlds.get(name)),saveWorldInfo:async(name,data)=>{writes++;Object.assign(worlds.get(name),structuredClone(data));},reloadWorldInfoEditor(){}};
  if(hostAPI)h.SillyTavern={getContext:()=>ctx};
  h.localStorage.setItem('meeme_timeline_dock_v1',JSON.stringify({side:'right',ratio:.4}));
  h.localStorage.setItem('fixture-other-data','unchanged');
  if(preferences)h.localStorage.setItem('miemie_hub_extensions_v1',JSON.stringify(preferences));
  h.confirm=()=>true;
  h.fetch=async (url,options)=>{assert.equal(url,'/api/worldinfo/get');reads++;return {ok:true,json:async()=>holdRead?holdRead():structuredClone(worlds.get(JSON.parse(options.body).name))};};
  async function unmount(){if(!frame)return;const hub=h.__MieMieHub;frame.contentWindow.dispatchEvent(new frame.contentWindow.Event('pagehide'));await hub?.whenDisposed;frame.remove();frame=null;await tick();}
  async function mount(){
    frame=d.createElement('iframe');d.body.appendChild(frame);const w=frame.contentWindow;
    const si=w.setInterval.bind(w),ci=w.clearInterval.bind(w);
    w.setInterval=(...args)=>{const id=si(...args);timers.add(id);return id;};w.clearInterval=id=>{timers.delete(id);ci(id);};
    w.getCharWorldbookNames=()=>({primary:'book',additional:[...worlds.keys()].slice(1)});w.getVariables=()=>structuredClone(vars);
    w.replaceVariables=value=>{if(settingsError)throw settingsError;settingsWrites++;Object.assign(vars,structuredClone(value));};
    w.eventOn=(type,fn)=>{const item={type,fn};subscriptions.add(item);return{stop:()=>subscriptions.delete(item)};};
    w.fetch=async()=>{throw Error('fixture network unavailable');};
    w.eval(artifact.content);await h.__MieMieHub.ready;await tick();
  }
  t.after(async()=>{await unmount();dom.window.close();assert.deepEqual(errors,[]);});
  await mount();
  return{h,d,vars,book,worlds,ctx,before,subscriptions,timers,mount,unmount,get writes(){return writes;},get reads(){return reads;},get settingsWrites(){return settingsWrites;},rejectSettings(error){settingsError=error;},hold(fn){holdRead=fn;},async open(){await h.__MieMieHub.extensions.open('miemie.timeline');await until(()=>d.querySelectorAll('.ts-choice').length===2);}};
}

test('bundled Timeline uses civil eras and date precision in its real auto-handoff path',async t=>{
  const cases=[
    ['公元前年份顺序与月末','终战','公元前60年12月·冬·尼罗河','西元前61年12月31日 23:59','西元前59年1月1日',/公元前60年12月过完后/],
    ['纪年交界没有第零年','终战','西元前1年12月31日','公元前1年12月31日 23:59','公元1年1月1日',/西元前1年12月31日过完后/],
    ['约数和世纪注释保留年份精度','埃利亚','约公元前450年·公元前5世纪·埃利亚','公元前450年12月31日 23:59','西元前449年',/公元前450年过完后/],
    ['完整日期保留闰日与时分验证','终战','約西元2000年2月29日·地点','公元2000年2月29日 23:59','西元2000年3月1日',/西元2000年2月29日过完后/],
    ['无界沙盒在最后一个明确锚点起算','沙盒模式·远古欧洲','公元前60年 - 公元800年 - ∞','西元799年12月31日 23:59','约西元800年',/800年1月1日 00:00 起/],
    ['旧虚构纪年和时刻保持可用','结尾','60年3月15日 10:15','60年3月15日 10:14','60年3月15日／10:15／星期一',/60年3月15日 10:15 起/],
  ];
  for(const [name,title,range,before,after,hint] of cases) await t.test(name,async t=>{
    const f=await fixture(t);
    const content=`<world_timeline>
章节标题: 远古欧洲与圣痕之影
-事件A: 尼罗河的毒蛇与黄昏之战 (公元前60年12月·冬·尼罗河): 正文。
-事件B: 埃利亚 (约公元前450年·公元前5世纪·埃利亚): 正文。
-事件C: 须弥芥子 (约公元490年·公元5世纪末·不列颠荒原): 正文。
-事件D: 阿瓦隆 (约公元510年·公元6世纪·卡姆兰之战): 正文。
-事件E: 加洛林 (约公元778年8月15日·加洛林时期): 正文。
-事件F: 渡鸦 (约公元800年·维京时代): 正文。
-事件G: ${title} (${range}): 正文里的公元900年1月1日不参与解析。
</world_timeline>`;
    f.book.entries[1].content=content;
    f.vars.books[0].auto=true;
    await f.open();
    assert.match(f.d.querySelector('.ts-handoff').textContent,hint);
    const emit=(type,...args)=>{for(const sub of f.subscriptions)if(sub.type===type)sub.fn(...args);};
    const reply=time=>{
      emit('GENERATION_STARTED','normal',{},false);
      const index=f.ctx.chat.push({mes:`<wlog time="时间：${time}">日志</wlog>`})-1;
      emit('MESSAGE_RECEIVED',index,'normal');
      emit('GENERATION_ENDED');
    };
    const status=()=>f.d.querySelector('[data-auto-status]').textContent;
    reply('公元前0年1月1日');
    await until(()=>status().includes('无效'));
    assert.equal(f.writes,0);
    reply(before);
    await until(()=>status().includes('等待 '+f.d.querySelector('.ts-handoff').textContent.replace('交接时间：','')));
    assert.equal(f.writes,0);
    reply(after);
    await until(()=>status().includes('已自动接续到 Two'));
    assert.equal(f.writes,1);
    assert.equal(f.book.entries[1].content,content);
    assert.equal(f.book.entries[1].disable,true);
    assert.equal(f.book.entries[2].disable,false);
  });
});

// Standard scroll-driven CSS property names also appear in CSS.supports().
// Keep checking selector names, values, URLs, identifiers and app references.
function dependencyText(text){
  return text.replaceAll('meeme_timeline_dock_v1','legacy_position')
    .replace(/(?<=[{;'"])(?:animation-timeline|view-timeline(?:-inset)?)(?=:)/g,'css_property');
}
test('native CSS property names cannot disguise a dependency on Timeline',()=>{
  assert.doesNotMatch(dependencyText("CSS.supports('animation-timeline: view(block)'); .rail{view-timeline:--disc block;view-timeline-inset:0}"),/timeline/i);
  for(const text of ['.timeline{animation-timeline:--disc}', '.a{animation-timeline:--timeline}', 'url(extensions/timeline/icon.png)', "import 'miemie.timeline'", 'window.__timelineSwitcherV1']){
    assert.match(dependencyText(text),/timeline/i);
  }
});

test('Core and System Modules have no Timeline business or asset dependency',async()=>{
  for(const directory of ['src','assets'])for(const entry of await readdir(new URL(directory+'/',project),{recursive:true,withFileTypes:true})){
    if(!entry.isFile())continue;
    const file=path.join(entry.parentPath,entry.name);
    const text=await readFile(file,'utf8');
    // A legacy Hub dock-position storage key remains intentionally compatible.
    assert.doesNotMatch(dependencyText(text),/timeline|world_timeline|timeline_switcher_v2|__timelineSwitcherV1/i,file);
  }
  const timeline=await readFile(new URL('extensions/timeline/timeline.js',project),'utf8');
  assert.doesNotMatch(timeline,/hubShell|hubUI|extensionRuntime|from ['"].*src\//);
  assert.doesNotMatch(timeline,/__MieMieHub\.(?!open)/);
  assert.equal((await readdir(new URL('src/',project))).includes('timeline-builtin.js'),false);
});

test('bundled loader isolates invalid sources and uses the ordinary provide contract',async()=>{
  const called=[];
  const result=await loadBundledExtensions([{manifest:{id:'bad'}},{manifest:{id:'good'}}],m=>{
    called.push(m.id);if(m.id==='bad')throw Error('bad source');return{ok:true,ready:Promise.resolve('ready')};
  });
  assert.deepEqual(called,['bad','good']);assert.deepEqual(result.map(x=>x.status),['rejected','fulfilled']);
});

test('physical deletion of Timeline directory and declaration still builds and boots Core',async t=>{
  const copy=await mkdtemp(path.join(tmpdir(),'miemie-core-without-timeline-'));
  t.after(()=>rm(copy,{recursive:true,force:true}));
  for(const name of ['src','assets','tools','packaging','extensions','package.json','about','AUTHORS.md','BRAND.md','ASSETS-LICENSE.md','THIRD_PARTY_NOTICES.md','LICENSE'])await cp(new URL(name,project),path.join(copy,name),{recursive:true});
  await rm(path.join(copy,'extensions/timeline'),{recursive:true});
  const declarations=JSON.parse(await readFile(path.join(copy,'packaging/bundled-extensions.json'))).filter(x=>x.directory!=='extensions/timeline');
  await writeFile(path.join(copy,'packaging/bundled-extensions.json'),JSON.stringify(declarations));
  for(const selection of [null,'']){
    await run(process.execPath,[path.join(copy,'tools/build.mjs'),...(selection===null?[]:['--bundled='])],{env:{...process.env,MIEMIE_BUILD_MODE:'development',MIEMIE_DEFAULT_REGISTRY_URL:''}});
    const artifact=JSON.parse(await readFile(path.join(copy,`build/MieMie-Hub-${pkg.version}.json`)));
    assert.doesNotMatch(artifact.content,/createTimelineExtension|world_timeline|timeline_switcher_v2|__timelineSwitcherV1|miemie-timeline-extension/);
    assert.ok(!artifact.content.includes((await readFile(new URL('extensions/timeline/icon.png',project))).toString('base64')));
    const f=await fixture(t,artifact,false),runtime=f.h.__MieMieHub.extensions;
    assert.equal(runtime.get('miemie.timeline'),null);assert.equal(f.d.querySelector('.ts-panel'),null);
    assert.equal(f.subscriptions.size,0);assert.equal(f.timers.size,0);
    assert.equal(runtime.list().length,0);
    for(const id of ['extension-center','settings']){
      await f.h.__MieMieHub.open();f.d.querySelector(`[data-hub-app="${id}"]`).click();await tick();
      assert.equal(f.d.querySelector(`[data-hub-panel="${id}"]`).hidden,false);
      assert.equal(runtime.get(id),null,'System Module is not an Extension');
    }
    assert.equal(f.h.localStorage.getItem('fixture-other-data'),'unchanged');
    await f.unmount();assert.equal(f.d.querySelector('#miemie-hub-shell'),null);
    await f.mount();assert.equal(f.d.querySelectorAll('#miemie-hub-shell').length,1);
    await f.unmount();
  }
});

test('Timeline uses runtime lifecycle, closes pickers, preserves data and stays single-instance on reload',async t=>{
  const f=await fixture(t),runtime=()=>f.h.__MieMieHub.extensions;
  assert.equal(runtime().get('miemie.timeline').enabled,true);assert.equal(f.subscriptions.size,5);assert.equal(f.timers.size,0);
  await f.open();assert.equal(f.timers.size,1);f.d.querySelector('[data-routing-trigger]').click();assert.ok(f.d.querySelector('.ts-picker'));
  await f.h.__MieMieHub.open();await tick();assert.equal(f.d.querySelector('.ts-picker'),null);
  for(let i=0;i<3;i++){
    await runtime().disable('miemie.timeline');assert.equal(f.subscriptions.size,0);assert.equal(f.timers.size,0);
    assert.equal(f.d.querySelector('#miemie-timeline-extension'),null);assert.equal(f.h.__timelineSwitcherV1,undefined);
    assert.equal(f.d.querySelector('[data-hub-app="miemie.timeline"]'),null);
    await f.h.__MieMieHub.open();assert.ok(f.d.querySelector('[data-hub-app="settings"]'));
    await runtime().enable('miemie.timeline');assert.equal(f.subscriptions.size,5);assert.equal(f.timers.size,0);
    assert.equal(f.d.querySelectorAll('#miemie-timeline-extension').length,1);
  }
  await f.unmount();assert.equal(f.subscriptions.size,0);assert.equal(f.timers.size,0);
  await f.mount();assert.equal(f.subscriptions.size,5);assert.equal(f.d.querySelectorAll('[data-hub-app="miemie.timeline"]').length,1);
  assert.equal(JSON.stringify(f.vars),f.before);
});

test('open manual panel detects silent binding and identity edits, hidden idle releases its watch',async t=>{
  const f=await fixture(t);await f.open();
  const label=f.d.querySelector('[data-timeline-card]'),mutations=[];
  const observer=new f.h.MutationObserver(records=>mutations.push(...records));observer.observe(label,{childList:true});
  t.after(()=>observer.disconnect());
  const reads=f.reads;
  await new Promise(r=>setTimeout(r,850));
  assert.equal(mutations.length,0);assert.equal(f.reads,reads);
  f.ctx.characters[0].name='After';f.worlds.set('book2',structuredClone(f.book));
  await until(()=>label.textContent.includes('After')&&f.d.querySelectorAll('.ts-choice').length===4);
  assert.equal(mutations.length,1);
  f.ctx.groupId='group';for(const sub of f.subscriptions)if(sub.type==='CHAT_CHANGED')sub.fn();
  assert.equal(f.d.querySelectorAll('.ts-choice').length,0);assert.match(label.textContent,/请打开/);
  f.d.querySelector('.ts-dock .mm-return').click();
  await until(()=>f.d.querySelector('.ts-panel').hidden&&f.timers.size===0);
  f.ctx.groupId=null;f.worlds.delete('book2');await f.open();
  assert.equal(label.textContent,'当前角色：After');assert.equal(f.timers.size,1);
});

test('closed panel auto-advances once for late received event and releases its watch on success, error and stop',async t=>{
  const f=await fixture(t),emit=(type,...args)=>{for(const s of f.subscriptions)if(s.type===type)s.fn(...args);};
  f.vars.books[0].auto=true;
  const closed=()=>f.d.querySelector('.ts-panel').hidden;
  assert.ok(closed());assert.equal(f.timers.size,0);
  emit('GENERATION_STARTED','normal',{},false);assert.equal(f.timers.size,1);
  emit('GENERATION_ENDED');
  f.ctx.chat.push({mes:'<wlog time="时间：60年3月20日">日志</wlog>'});
  emit('MESSAGE_RECEIVED',0,'normal');
  await until(()=>f.writes===1&&f.timers.size===0);
  assert.ok(closed());assert.equal(f.book.entries[2].disable,false);
  emit('GENERATION_ENDED');emit('MESSAGE_RECEIVED',0,'normal');
  assert.equal(f.writes,1);assert.equal(f.timers.size,0);
  emit('GENERATION_STARTED','normal',{},false);
  f.ctx.chat.push({mes:'no calendar here'});emit('MESSAGE_RECEIVED',1,'normal');emit('GENERATION_ENDED');
  await until(()=>f.timers.size===0);assert.equal(f.writes,1);
  emit('GENERATION_STARTED','normal',{},false);emit('GENERATION_STOPPED');assert.equal(f.timers.size,0);
  emit('GENERATION_STARTED','normal',{},false);f.ctx.chatId='changed silently';
  await until(()=>f.timers.size===0);assert.equal(f.writes,1);
});

test('Timeline is a fixed Launcher tool, absent from installed management even with stale preferences',async t=>{
  const f=await fixture(t);
  async function installed(){await f.h.__MieMieHub.open();f.d.querySelector('[data-hub-app="extension-center"]').click();await tick();f.d.querySelector('[data-center-tab="installed"]').click();await tick();}
  await installed();
  assert.equal(f.d.querySelector('[data-extension-id="miemie.timeline"]'),null);
  for(const action of ['open','toggle','uninstall','check','update','register'])assert.equal(f.d.querySelector(`[data-action="miemie.timeline:${action}"]`),null);
  assert.equal(f.d.querySelectorAll('[data-extension-id]').length,0);
  assert.ok(f.d.querySelector('[data-hub-app="miemie.timeline"]'));
  // Developer lifecycle calls remain standard, but cannot establish a normal product removal preference.
  await f.h.__MieMieHub.extensions.disable('miemie.timeline');await f.unmount();await f.mount();
  assert.equal(f.h.__MieMieHub.extensions.get('miemie.timeline').enabled,true);assert.equal(f.subscriptions.size,5);
  await f.h.__MieMieHub.extensions.uninstall('miemie.timeline');await f.unmount();await f.mount();
  assert.equal(f.h.__MieMieHub.extensions.get('miemie.timeline').enabled,true);await installed();
  assert.equal(f.d.querySelector('[data-action="miemie.timeline:register"]'),null);
  assert.equal(f.d.querySelector('[data-extension-id="miemie.timeline"]'),null);
  assert.equal(f.subscriptions.size,5);assert.equal(JSON.stringify(f.vars),f.before);
});

test('Timeline ordinary save and mode feedback stays out of the layout while a worldbook conflict is visible',async t=>{
  const f=await fixture(t);await f.open();
  const status=f.d.querySelector('.ts-status'),note=f.d.querySelector('[data-auto-status]');
  f.d.querySelector('.ts-mode-button').click();
  assert.match(note.textContent,/已开启自动模式/);
  assert.ok(note.classList.contains('ts-sr-only'));
  const choices=f.d.querySelectorAll('.ts-choice');
  choices[1].click();
  assert.ok(status.classList.contains('ts-sr-only'));
  assert.match(status.textContent,/正在保存/);
  await until(()=>status.textContent.includes('已保存：'));
  assert.ok(status.classList.contains('ts-sr-only'));
  assert.equal(choices[1].getAttribute('aria-pressed'),'true');
  f.book.entries[1].comment='Edited elsewhere';
  choices[0].click();
  await until(()=>status.textContent.includes('世界书已被其他操作修改'));
  assert.equal(status.classList.contains('ts-sr-only'),false);
});

test('disabling Timeline during a pending worldbook read prevents a late write',async t=>{
  const f=await fixture(t);await f.open();let release;
  f.hold(()=>new Promise(resolve=>{release=resolve;}));
  f.d.querySelectorAll('.ts-choice')[1].click();await until(()=>release);
  await f.h.__MieMieHub.extensions.disable('miemie.timeline');release({entries:{}});await tick();
  assert.equal(f.writes,0);assert.equal(f.d.querySelector('#miemie-timeline-extension'),null);
  assert.equal(JSON.stringify(f.vars),f.before);
});

test('Timeline keeps the normal control brightness during a save while blocking duplicate writes',async t=>{
  const f=await fixture(t);await f.open();
  const buttons=[...f.d.querySelectorAll('.ts-panel button')];
  const opacity=b=>Number(f.h.getComputedStyle(b).opacity||1);
  const before=buttons.map(opacity);
  const choice=f.d.querySelectorAll('.ts-choice')[1];
  let release;
  f.hold(()=>new Promise(resolve=>{release=resolve;}));
  choice.click();await until(()=>release);
  const reads=f.reads;
  choice.click();await tick();
  assert.equal(f.reads,reads);
  assert.ok(choice.disabled);
  assert.deepEqual(buttons.map(opacity),before,'unrelated controls dimmed during the request');
  f.hold(null);release(structuredClone(f.book));
  await until(()=>!choice.disabled);
  assert.equal(f.writes,1);
  assert.deepEqual(buttons.map(opacity),before);
});

test('missing Timeline host APIs fail that Extension without blocking Core panels',async t=>{
  const f=await fixture(t,full,false);
  assert.equal(f.h.__MieMieHub.extensions.get('miemie.timeline').enabled,false);
  assert.equal(f.d.querySelector('#miemie-timeline-extension'),null);
  assert.equal(f.subscriptions.size,0);assert.equal(f.timers.size,0);
  await f.h.__MieMieHub.open();assert.ok(f.d.querySelector('[data-hub-app="settings"]'));
});


test('official distribution contains only its fixed Timeline bundle and no test probe',async t=>{
  const declarations=JSON.parse(await readFile(new URL('packaging/bundled-extensions.json',project)));
  assert.deepEqual(declarations.map(x=>[x.directory,x.policy]),[['extensions/timeline',{management:'hub'}]]);
  assert.deepEqual(await readdir(new URL('extensions/',project)),['timeline']);
  assert.doesNotMatch(full.content,/createRuntimeFixture|Runtime fixture|Fixture message|test\.runtime/);
  const f=await fixture(t);
  assert.deepEqual(Array.from(f.h.__MieMieHub.extensions.list(),x=>x.manifest.id),['miemie.timeline']);
  await f.h.__MieMieHub.open();
  assert.deepEqual(Array.from(f.d.querySelectorAll('[data-hub-app]'),x=>x.dataset.hubApp).sort(),['extension-center','miemie.timeline','settings']);
  await f.open();assert.equal(f.d.querySelectorAll('#miemie-timeline-extension').length,1);
});

test('preferences for absent sources never create phantom launchers or installed entries',async t=>{
  const preferences={version:1,extensions:{'test.removed':{registered:true,enabled:true},'test.disabled':{registered:true,enabled:false},'test.unregistered':{registered:false,enabled:false}}};
  const f=await fixture(t,full,true,preferences);
  for(let i=0;i<2;i++){
    assert.deepEqual(Array.from(f.h.__MieMieHub.extensions.list(),x=>x.manifest.id),['miemie.timeline']);
    await f.h.__MieMieHub.open();f.d.querySelector('[data-hub-app="extension-center"]').click();await tick();
    f.d.querySelector('[data-center-tab="installed"]').click();await tick();
    assert.equal(f.d.querySelectorAll('[data-extension-id]').length,0);
    for(const id of Object.keys(preferences.extensions)){
      assert.equal(f.d.querySelector(`[data-hub-app="${id}"]`),null);
      assert.deepEqual(JSON.parse(f.h.localStorage.getItem('miemie_hub_extensions_v1')).extensions[id],preferences.extensions[id]);
    }
    assert.equal(f.h.localStorage.getItem('fixture-other-data'),'unchanged');
    await f.unmount();await f.mount();
  }
});

test('Timeline identity comes from packaging; spoofed manifests and a reused bundled ID stay community',async t=>{
 const f=await fixture(t),runtime=f.h.__MieMieHub.extensions;
 const original=runtime.get('miemie.timeline');
 assert.equal(original.classification,'official');
 assert.equal(original.manifest.classification,undefined);
 original.classification='community';assert.equal(runtime.get('miemie.timeline').classification,'official');
 const fake={...original.manifest,id:'test.identity',author:'SheepSheep',official:true,classification:'official'};
 assert.equal(runtime.provide(fake,()=>({}),{classification:'official'}).ok,true);
 assert.equal(runtime.get(fake.id).classification,'community');
 await runtime.uninstall('miemie.timeline');
 assert.equal(runtime.register({...fake,id:'miemie.timeline'},()=>({}),{classification:'official'}).ok,true);
 assert.equal(runtime.get('miemie.timeline').classification,'community');
 assert.equal(runtime.list().find(x=>x.manifest.id===fake.id).classification,'community');
});

test('built Hub does not give ordinary or Timeline-impostor factories its trusted record',async t=>{
 const f=await fixture(t),runtime=f.h.__MieMieHub.extensions;
 const timeline=runtime.get('miemie.timeline');
 assert.equal(timeline.enabled,true);
 assert.equal(timeline.classification,'official');
 const maliciousFactory=function(){this.classification='official';return {};};
 const fake={...timeline.manifest,id:'test.factory-spoof',official:true,classification:'official'};
 const lease=runtime.provide(fake,maliciousFactory);
 assert.equal(lease.ok,true);
 assert.equal(runtime.get(fake.id).classification,'community');
 assert.equal((await lease.ready).ok,false);
 lease.classification='official';
 assert.equal(runtime.get(fake.id).classification,'community');
 assert.equal(runtime.get('miemie.timeline').classification,'official');
 await lease.release();assert.equal(runtime.get(fake.id),null);
 await runtime.uninstall('miemie.timeline');
 assert.equal(runtime.register({...fake,id:'miemie.timeline'},maliciousFactory).ok,true);
 assert.equal(runtime.get('miemie.timeline').classification,'community');
 assert.equal((await runtime.enable('miemie.timeline')).ok,false);
 assert.equal(runtime.get('miemie.timeline').classification,'community');
 await runtime.uninstall('miemie.timeline');
 await f.unmount();await f.mount();
 assert.equal(runtime.get('miemie.timeline'),null);
 assert.equal(f.h.__MieMieHub.extensions.get('miemie.timeline').classification,'official');
 assert.equal(f.h.__MieMieHub.extensions.get('miemie.timeline').enabled,true);
});

test('bundling alone is not official identity and packaging authority is bound to the exact factory',async()=>{
 const {bundledClassificationResolver}=await import('../src/bundled-extensions.js');
 const {createExtensionRuntime}=await import('../src/extension-runtime.js');
 const manifest={schemaVersion:1,apiVersion:2,id:'test.bundle',name:'Community bundle',version:'1.0.0',classification:'official',official:true};
 const factory=()=>({});
 for(const classification of [undefined,'community','official']){
  const resolver=bundledClassificationResolver([{manifest,factory,classification}]);
  const runtime=createExtensionRuntime({resolveClassification:resolver});
  await loadBundledExtensions([{manifest,factory}],(m,f)=>runtime.register(m,f));
  assert.equal(runtime.get(manifest.id).classification,classification==='official'?'official':'community');
  assert.equal(resolver({...manifest,id:'test.other'},factory),'community');
  assert.equal(resolver(manifest,()=>({})),'community');
  await runtime.dispose();
 }
});


test('Timeline route picker shares the lifted panel layer and remains selectable',async t=>{
  const f=await fixture(t);await f.open();
  const panel=f.d.querySelector('.ts-panel'),trigger=f.d.querySelector('[data-routing-trigger]');
  trigger.click();
  const popup=f.d.querySelector('.ts-picker');
  assert.equal(popup.parentElement,panel.parentElement,'picker must share the Surface panel stacking context');
  assert.ok(Number(f.h.getComputedStyle(popup).zIndex)>Number(f.h.getComputedStyle(panel).zIndex),'picker paints above the raised panel');
  assert.equal(panel.contains(popup),false,'floating options must not be clipped by panel scrolling');
  assert.equal(trigger.getAttribute('aria-expanded'),'true');
  popup.querySelector('[role=option]').click();
  assert.equal(f.vars.books[0].links.length,0);
  assert.equal(f.d.querySelector('.ts-picker'),null);
  assert.equal(trigger.getAttribute('aria-expanded'),'false');
  assert.equal(f.d.activeElement,trigger);
  assert.equal(f.writes,0,'editing route configuration must not switch the worldbook now');
});

test('Timeline picker keyboard, resize, scroll and Surface close release the floating layer',async t=>{
  const f=await fixture(t);await f.open();
  const panel=f.d.querySelector('.ts-panel'),trigger=f.d.querySelector('[data-routing-trigger]');
  const key=k=>f.d.activeElement.dispatchEvent(new f.h.KeyboardEvent('keydown',{key:k,bubbles:true,cancelable:true}));
  trigger.dispatchEvent(new f.h.KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}));
  key('Home');assert.equal(f.d.activeElement.textContent,'不自动切换');
  key('End');assert.equal(f.d.activeElement.textContent,'Two');
  key('Tab');assert.equal(f.d.querySelector('.ts-picker'),null);assert.equal(panel.hidden,false);assert.equal(f.d.activeElement,trigger);
  for(const [node,event] of [[f.h,'resize'],[panel,'scroll'],[f.d.body,'pointerdown']]){
    trigger.click();assert.ok(f.d.querySelector('.ts-picker'));node.dispatchEvent(new f.h.Event(event,{bubbles:true}));assert.equal(f.d.querySelector('.ts-picker'),null);
  }
  trigger.click();key('Escape');assert.equal(panel.hidden,false);assert.equal(f.d.querySelector('.ts-picker'),null);
  f.d.dispatchEvent(new f.h.KeyboardEvent('keyup',{key:'Escape',bubbles:true}));key('Escape');await until(()=>panel.hidden);
  assert.equal(f.d.querySelector('.ts-picker'),null);
  await f.open();f.d.querySelector('[data-routing-trigger]').click();panel.querySelector('.mm-return').click();await until(()=>panel.hidden);
  assert.equal(f.d.querySelector('.ts-picker'),null);
  await f.unmount();assert.equal(f.d.querySelector('.ts-picker'),null);
});


test('upward Timeline picker uses its rendered height, not its maximum height',async t=>{
  const f=await fixture(t);await f.open();
  const trigger=f.d.querySelector('[data-routing-trigger]');
  trigger.getBoundingClientRect=()=>({left:500,top:600,bottom:644,width:280,height:44});
  const original=f.h.HTMLElement.prototype.getBoundingClientRect;
  let renderedHeight=90;
  f.h.HTMLElement.prototype.getBoundingClientRect=function(){
    if(this.classList.contains('ts-picker'))return {height:renderedHeight};
    return original.call(this);
  };
  t.after(()=>{f.h.HTMLElement.prototype.getBoundingClientRect=original;});
  for(const height of [90,180,320]){
    renderedHeight=height;trigger.click();const popup=f.d.querySelector('.ts-picker');
    assert.equal(parseFloat(popup.style.top)+height,595,'bottom edge stays five pixels above its trigger');
    assert.equal(popup.style.maxHeight,'320px');
    trigger.click();
  }
});

test('downward Timeline picker stays attached to its trigger and respects narrow viewport bounds',async t=>{
  const f=await fixture(t);await f.open();
  Object.defineProperty(f.h,'innerWidth',{value:390,configurable:true});
  const trigger=f.d.querySelector('[data-routing-trigger]');
  trigger.getBoundingClientRect=()=>({left:300,top:100,bottom:144,width:170,height:44});
  trigger.click();const popup=f.d.querySelector('.ts-picker');
  assert.equal(popup.style.top,'149px');
  assert.ok(parseFloat(popup.style.left)>=8);
  assert.ok(parseFloat(popup.style.left)+parseFloat(popup.style.width)<=382);
});

test('API 2 Timeline close cancels an old refresh; immediate reopen owns the only allowed result',async t=>{
 const f=await fixture(t);await f.open();const panel=f.d.querySelector('.ts-panel'),pending=[];f.hold(()=>new Promise(r=>pending.push(r)));
 panel.querySelector('[data-refresh]').click();await until(()=>pending.length===1);panel.querySelector('.mm-return').click();await until(()=>panel.hidden);
 const closed=panel.outerHTML;pending.shift()({entries:{}});await tick();await tick();assert.equal(panel.outerHTML,closed);assert.equal(f.writes,0);
 await f.h.__MieMieHub.extensions.open('miemie.timeline');await until(()=>pending.length===1);pending.shift()({entries:{}});await until(()=>panel.textContent.includes('没有识别到时间线'));assert.equal(panel.hidden,false);
 assert.equal(f.h.__MieMieHub.extensions.get('miemie.timeline').manifest.apiVersion,2);assert.equal(f.h.__MieMieHub.extensions.get('miemie.timeline').manifest.version,pkg.version);assert.equal(f.writes,0);
});

test('Timeline bulk connection replaces matching sources in one write and leaves other books untouched',async t=>{
 const f=await fixture(t);
 const entry=(uid,comment,content=f.book.entries[1].content)=>({uid,comment,content,disable:uid!==1});
 f.book.entries={1:entry(1,'时间线-1-序章'),2:entry(2,'时间线-2-正文'),3:entry(3,'时间线-3-终章'),9:entry(9,'手动保留')};
 f.worlds.set('other',{entries:{1:entry(1,'时间线-上'),2:entry(2,'时间线-中','<world_timeline>'),3:entry(3,'时间线-下')}});
 f.vars.books=[{name:'book',auto:false,links:[{from:1,to:9},{from:9,to:3}]},{name:'other',auto:true,links:[{from:3,to:1}]}];
 f.vars.foreign='keep';
 await f.h.__MieMieHub.extensions.open('miemie.timeline');
 await until(()=>f.d.querySelectorAll('[data-auto-link]').length===2);
 const [first,second]=f.d.querySelectorAll('[data-auto-link]');
 const reads=f.reads;
 assert.equal(f.d.querySelectorAll('select,.ts-picker').length,0,'picker options are generated only while open');
 assert.equal(f.d.querySelectorAll('.ts-book-name').length,2);
 first.click();
 assert.equal(f.settingsWrites,1);assert.equal(f.reads,reads);assert.equal(f.writes,0);
 assert.deepEqual(f.vars.books.find(book=>book.name==='book'),{name:'book',auto:false,links:[{from:1,to:2},{from:9,to:3},{from:2,to:3}]});
 assert.deepEqual(f.vars.books.find(book=>book.name==='other'),{name:'other',auto:true,links:[{from:3,to:1}]});
 assert.equal(f.vars.foreign,'keep');
 const badge=first.querySelector('.ts-tile-badge');
 assert.equal(badge.dataset.result,'success');
 assert.deepEqual(Array.from(badge.children,part=>part.textContent),['新增 1','替换 1']);
 assert.match(first.querySelector('[role=status]').textContent,/已新增 1 条，已替换 1 条连接/);
 assert.match(f.d.querySelector('[data-routing-trigger]').textContent,/时间线-2-正文/);
 first.click();second.click();
 assert.equal(badge.textContent,'未新增连接');
 assert.equal(second.querySelector('.ts-tile-badge').textContent,'未新增连接');
 assert.equal(f.settingsWrites,1);
});

test('Timeline bulk action reports new, replaced, unchanged and failed saves from the actual current settings',async t=>{
 const f=await fixture(t);
 f.book.entries[1].comment='时间线-上';f.book.entries[2].comment='时间线-下';
 f.vars.books[0].links=[];
 await f.open();
 const button=f.d.querySelector('[data-auto-link]'), badge=button.querySelector('.ts-tile-badge');
 f.rejectSettings(Error('此设置未保存'));
 button.click();
 assert.equal(badge.textContent,'连接失败');assert.equal(f.settingsWrites,0);assert.equal(badge.dataset.result,undefined);
 assert.match(f.d.querySelector('[data-auto-status]').textContent,/此设置未保存/);
 f.rejectSettings(null);
 button.click();
 assert.equal(badge.textContent,'新增 1 条');assert.equal(f.settingsWrites,1);
 f.vars.books[0].links=[{from:1,to:900}];
 button.click();
 assert.equal(badge.textContent,'替换 1 条');assert.equal(f.settingsWrites,2);
 button.click();
 assert.equal(badge.textContent,'未新增连接');assert.equal(f.settingsWrites,2);
 assert.equal(f.writes,0);
});

test('Timeline updates the confirmed row without restarting the list or re-reading the book',async t=>{
 const f=await fixture(t);await f.open();
 const choices=f.d.querySelectorAll('.ts-choice'), all=[...choices];
 const before=f.reads;
 choices[0].click();await tick();
 assert.equal(f.reads,before,'clicking the active chapter is a no-op');
 choices[1].click();
 await until(()=>choices[1].getAttribute('aria-pressed')==='true');
 assert.equal(f.writes,1);
 assert.equal(f.reads-before,2,'saving keeps only the guarded server read and the save confirmation');
 assert.deepEqual([...f.d.querySelectorAll('.ts-choice')],all);
 assert.equal(choices[0].getAttribute('aria-pressed'),'false');
});

test('Timeline result badge restarts its display period on each click and releases it on close',async t=>{
 const f=await fixture(t);await f.open();
 const button=f.d.querySelector('[data-auto-link]'), badge=button.querySelector('.ts-tile-badge');
 const timers=new Map(),schedule=f.h.setTimeout.bind(f.h),cancel=f.h.clearTimeout.bind(f.h);
 f.h.setTimeout=(callback,delay,...args)=>{
   if(delay!==2200)return schedule(callback,delay,...args);
   const id=Symbol('link feedback');timers.set(id,callback);return id;
 };
 f.h.clearTimeout=id=>{if(!timers.delete(id))cancel(id);};
 assert.equal(badge.textContent,'一键连接 ↗');
 button.click();const [first]=timers.keys();assert.equal(timers.size,1);
 button.click();assert.equal(timers.size,1);assert.equal(timers.has(first),false);
 assert.equal(badge.textContent,'未新增连接');
 const [elapsed]=timers.values();elapsed();
 assert.equal(badge.textContent,'一键连接 ↗');assert.equal(timers.size,0);
 assert.equal(badge.hasAttribute('data-result'),false);
 button.click();f.d.querySelector('.ts-dock .mm-return').click();
 await until(()=>f.d.querySelector('.ts-panel').hidden&&timers.size===0);
 assert.equal(badge.textContent,'一键连接 ↗');assert.equal(f.settingsWrites,0);
});

test('Timeline charges from the left node, lights the rim late and releases the drawing layer',async t=>{
  const f=await fixture(t);
  await f.open();
  const row=f.d.querySelectorAll('.ts-entry')[1];
  row.getBoundingClientRect=()=>({top:20,bottom:120});
  Object.defineProperty(row,'clientHeight',{value:100});
  f.d.querySelector('.ts-content').getBoundingClientRect=()=>({top:0,bottom:600});
  const frames=new Map();
  let now=0,nextId=0,image=null,paintCount=0;
  f.h.performance.now=()=>now;
  f.h.requestAnimationFrame=fn=>{frames.set(++nextId,fn);return nextId;};
  f.h.cancelAnimationFrame=id=>frames.delete(id);
  f.h.HTMLCanvasElement.prototype.getContext=()=>({
    createImageData:(width,height)=>({width,height,data:new Uint8ClampedArray(width*height*4)}),
    putImageData:buffer=>{image=buffer;paintCount++;},
  });
  const probes=[44,56,68,80,92,104].map(x=>({x,times:new Array(44).fill(0)}));
  const edgePeaks=new Array(44).fill(0);
  function advance(end){
    while(now<end){
      now=Math.min(now+8,end);
      const pending=[...frames.values()];frames.clear();
      pending.forEach(fn=>fn(now));
      for(const {x,times} of probes)for(let y=0;y<times.length;y++){
        if(!times[y]&&opacityAt(x,y+8)>=128)times[y]=now;
      }
      for(let y=0;y<edgePeaks.length;y++){
        const i=((y+8)*image.width+image.width-1)*4;
        const rgba=image.data;
        const brightness=(rgba[i]*.2126+rgba[i+1]*.7152+rgba[i+2]*.0722)*rgba[i+3]/255;
        edgePeaks[y]=Math.max(edgePeaks[y],brightness);
      }
    }
  }
  function opacityAt(x,y){return image.data[(y*image.width+x)*4+3];}
  row.querySelector('.ts-choice').click();
  await until(()=>row.hasAttribute('data-charging'));
  assert.equal(row.getAttribute('data-active'),'true');
  await t.test('organic front stays coherent across the card',()=>{
    advance(256);
    let crossings=0;
    for(let y=0;y<image.height;y++){
      for(let x=1;x<image.width;x++){
        if((opacityAt(x-1,y)>=128)!==(opacityAt(x,y)>=128))crossings++;
      }
    }
    assert.ok(crossings/image.height<=3,'fine noise splits the front into too many islands');
  });
  advance(390);
  assert.equal(opacityAt(3,30),255);
  assert.equal(opacityAt(155,30),0);
  assert.equal(row.hasAttribute('data-charge-rim'),false);
  advance(520);
  assert.equal(row.hasAttribute('data-charge-rim'),true);
  await t.test('the bright ridge reaches the outermost column before the full card settles',()=>{
    advance(780);
    assert.ok(edgePeaks.every(peak=>peak>150),'the visible front disappeared before reaching the far edge');
    assert.equal(opacityAt(3,30),255);
    assert.equal(opacityAt(image.width-1,30),255);
    assert.ok(row.querySelector('.ts-charge canvas'),'full paint must be presented before settling');
  });
  await t.test('the detail on the front varies over short distances',()=>{
    // Normalised correlation measures spatial scale independently of the amplitude of the noise.
    let correlation=0,energy=0;
    for(const {times} of probes){
      assert.ok(times.every(time=>time>0));
      const mean=times.reduce((sum,time)=>sum+time,0)/times.length;
      for(let y=0;y<times.length-4;y++){
        const a=times[y]-mean,b=times[y+4]-mean;
        correlation+=a*b;energy+=(a*a+b*b)/2;
      }
    }
    assert.ok(correlation/energy<.39,`front varies in large patches (${correlation/energy})`);
  });
  await t.test('the complete paint eases out over the additional 240ms without redrawing the field',()=>{
    const layer=row.querySelector('.ts-charge');
    assert.ok(layer);
    const lastPaintCount=paintCount;
    advance(840);
    assert.ok(Number(layer.style.opacity)>.8,'the fade starts gently');
    advance(900);
    const alpha=Number(layer.style.opacity);
    assert.ok(alpha>.4&&alpha<.6,'the whole field is halfway into its final surface');
    advance(960);
    assert.ok(Number(layer.style.opacity)<.2,'the fade slows as it approaches the settled surface');
    advance(1019);
    assert.ok(Number(layer.style.opacity)<.001);
    assert.equal(layer.isConnected,true);
    assert.equal(paintCount,lastPaintCount);
  });
  advance(1020);
  assert.equal(row.querySelector('.ts-charge'),null);
  assert.equal(row.hasAttribute('data-charge-rim'),false);
  assert.equal(row.hasAttribute('data-charging'),false);
  assert.equal(frames.size,0);
  assert.equal(row.getAttribute('data-active'),'true');
});

test('Timeline About has its own identity, offline chapters, focus and Back without worldbook traffic',async t=>{
  const f=await fixture(t);
  await f.open();
  const panel=f.d.querySelector('.ts-panel'),list=panel.querySelector('.ts-content');
  const header=panel.querySelector('[data-mm-about-trigger]'),avatar=panel.querySelector('[data-tool-icon]');
  const layer=()=>panel.querySelector('[data-mm-about="timeline"]');
  const original=list.querySelector('.ts-choice'),readCount=f.reads;
  const manifest=f.h.__MieMieHub.extensions.get('miemie.timeline').manifest;
  assert.equal(manifest.version,pkg.version);
  assert.equal(header.getAttribute('aria-label'),manifest.name+' '+pkg.version+'，关于与许可');
  assert.equal(layer(),null);
  list.scrollTop=127;
  panel.querySelector('[data-routing-trigger]').click();
  assert.ok(f.d.querySelector('.ts-picker'));
  avatar.click();
  assert.equal(f.d.querySelector('.ts-picker'),null);
  const page=layer().shadowRoot,content=page.querySelector('.page');
  assert.equal(page.querySelector('h1').textContent,'关于与许可');
  assert.equal(page.querySelector('h2').textContent,manifest.name);
  assert.equal(page.querySelector('.version').textContent,pkg.version);
  assert.equal(page.querySelector('.hero img').src,avatar.src);
  assert.equal(page.querySelector('.details dd').textContent,manifest.author);
  assert.equal(page.querySelector('a.row').href,'https://github.com/SheepSheepLab/MieMie-Hub/tree/main/extensions/timeline');
  assert.equal(list.inert,true);
  assert.equal(header.getAttribute('aria-expanded'),'true');
  const license=await readFile(new URL('LICENSE',project),'utf8');
  for(const view of ['people','legal','brand','notice']){
    const source=page.querySelector('[data-show="'+view+'"]');
    content.scrollTop=91;
    source.click();
    assert.equal(page.querySelector('h1').textContent,source.textContent);
    assert.equal(content.scrollTop,0);
    if(view==='people'){
      assert.match(content.textContent,/SheepSheep/);
      assert.doesNotMatch(content.textContent,/louisSSR|开发扩展/);
    } else if(view==='legal')assert.equal(content.querySelector('pre').textContent,license);
    else if(view==='brand')assert.ok(content.textContent.includes('extensions/timeline/icon.png'));
    else {
      assert.match(content.textContent,/dialog-motion\.ts.*Copyright \(C\) 2026 louisSSR.*GPL-3\.0-or-later/);
      assert.doesNotMatch(content.textContent,/qrcode|Discord/);
    }
    if(view==='notice'){
      f.d.dispatchEvent(new f.h.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
      f.d.dispatchEvent(new f.h.KeyboardEvent('keyup',{key:'Escape',bubbles:true}));
    }else page.querySelector('.cap button').click();
    assert.equal(page.activeElement,source);
    assert.equal(content.scrollTop,91);
  }
  page.querySelector('.cap button').click();
  assert.equal(layer(),null);
  assert.equal(f.d.activeElement,header);
  assert.equal(header.getAttribute('aria-expanded'),'false');
  assert.equal(list.inert,false);
  assert.equal(panel.hidden,false);
  assert.equal(list.scrollTop,127);
  assert.equal(list.querySelector('.ts-choice'),original);
  header.click();
  assert.ok(layer());
  await f.h.__MieMieHub.extensions.disable('miemie.timeline');
  assert.equal(layer(),null);
  assert.equal(f.timers.size,0);
  assert.equal(f.reads,readCount);
  assert.equal(f.writes,0);
  assert.equal(f.settingsWrites,0);
  assert.equal(JSON.stringify(f.vars),f.before);
});

test('A new Hub package version reaches the runtime and both About pages without editing Timeline',async t=>{
  const copy=await mkdtemp(path.join(tmpdir(),'miemie-bundle-version-'));
  t.after(()=>rm(copy,{recursive:true,force:true}));
  for(const name of ['src','assets','tools','packaging','extensions','about','AUTHORS.md','BRAND.md','ASSETS-LICENSE.md','THIRD_PARTY_NOTICES.md','LICENSE']){
    await cp(new URL(name,project),path.join(copy,name),{recursive:true});
  }
  const version=pkg.version.replace(/\d+$/,n=>String(Number(n)+1));
  await writeFile(path.join(copy,'package.json'),JSON.stringify({...pkg,version}));
  const source=path.join(copy,'extensions/timeline/manifest.json');
  const before=await readFile(source,'utf8');
  await run(process.execPath,[path.join(copy,'tools/build.mjs')],{env:{...process.env,MIEMIE_BUILD_MODE:'development',MIEMIE_DEFAULT_REGISTRY_URL:''}});
  assert.equal(await readFile(source,'utf8'),before);
  const script=JSON.parse(await readFile(path.join(copy,'build','MieMie-Hub-'+version+'.json')));
  const f=await fixture(t,script);
  const extension=f.h.__MieMieHub.extensions.get('miemie.timeline');
  assert.equal(extension.manifest.version,version);
  assert.equal(extension.manifest.apiVersion,2);
  await f.open();
  f.d.querySelector('.ts-panel [data-mm-about-trigger]').click();
  const layer=f.d.querySelector('[data-mm-about="timeline"]');
  assert.equal(layer.shadowRoot.querySelector('.version').textContent,version);
  await f.h.__MieMieHub.open();
  await until(()=>!layer.isConnected);
  f.d.querySelector('[data-hub-app="settings"]').click();
  const panel=f.d.querySelector('[data-hub-panel="settings"]');
  await until(()=>!panel.hidden&&!panel.inert);
  panel.querySelector('[data-mm-about-trigger]').click();
  const hub=panel.querySelector('[data-mm-about="hub"]').shadowRoot;
  assert.equal(hub.querySelector('h2').textContent,'咩咩Hub');
  assert.equal(hub.querySelector('.version').textContent,version);
  hub.querySelector('[data-show="notice"]').click();
  assert.ok(hub.querySelector('.sources').textContent.includes(extension.manifest.name+' '+version));
  assert.ok(hub.querySelector('.sources').textContent.includes('qrcode-generator'));
  assert.equal(f.writes,0);
});

test('Timeline naming guide returns to the same list, position and trigger without worldbook traffic',async t=>{
  const f=await fixture(t);await f.open();
  const panel=f.d.querySelector('.ts-panel'),list=panel.querySelector('.ts-content');
  const trigger=panel.querySelector('[data-naming-help]'),original=list.querySelector('.ts-choice');
  assert.ok(trigger);
  const guide=f.d.getElementById(trigger.getAttribute('aria-controls'));
  list.scrollTop=127;const reads=f.reads;
  for(let round=0;round<2;round++){
    trigger.click();
    assert.equal(guide.hidden,false);
    assert.ok(guide.contains(panel.querySelector('.mm-return')));
    assert.equal(guide.getAttribute('role'),'dialog');
    assert.equal(f.d.activeElement,guide.querySelector('h2'));
    assert.equal(trigger.getAttribute('aria-expanded'),'true');
    const content=guide.querySelector('.ts-guide-content');
    assert.equal(content.children.length,1);
    assert.equal(content.querySelector('h3').textContent,'时间线条目命名规范');
    assert.deepEqual(Array.from(content.querySelectorAll('dt'),node=>node.textContent),['数字编号','分段','分卷']);
    panel.querySelector('.mm-return').click();
    assert.equal(guide.hidden,true);
    assert.ok(panel.querySelector(':scope > footer .mm-return'));
    assert.equal(panel.hidden,false);
    assert.equal(f.d.activeElement,trigger);
    assert.equal(list.querySelector('.ts-choice'),original);
    assert.equal(list.scrollTop,127);
  }
  assert.equal(f.reads,reads);assert.equal(f.settingsWrites,0);assert.equal(f.writes,0);
});

test('Timeline open uses the host cache, preserving independent remote and local edits on a whole-book save',async t=>{
 const f=await fixture(t);
 f.book.entries[99]={uid:99,disable:false,content:'ordinary '.repeat(250000),future:{a:'old',b:1,flags:[true,false]}};
 const cache=structuredClone(f.book);
 f.ctx.loadWorldInfo=async()=>structuredClone(cache);
 await f.open();assert.equal(f.reads,0);
 f.book.entries[99].future.a='remote'; f.book.entries[99].future.extra={new:'keep'};
 f.book.entries[1].extension={x:3};
 cache.entries[99].future.b=2;
 f.d.querySelectorAll('.ts-choice')[1].click();
 await until(()=>f.d.querySelector('.ts-status').textContent.startsWith('已保存：'));
 assert.equal(f.reads,2);assert.equal(f.writes,1);
 assert.deepEqual(f.book.entries[99].future,{a:'remote',b:2,flags:[true,false],extra:{new:'keep'}});
 assert.equal(f.book.entries[99].content.length,2250000);
 assert.equal(f.book.entries[1].extension.x,3);assert.equal(f.book.entries[2].disable,false);
});
test('Timeline preserves concurrent editor conflict and leaves normal refresh available',async t=>{
 const f=await fixture(t);f.book.entries[99]={uid:99,content:'before'};
 const cache=structuredClone(f.book);f.ctx.loadWorldInfo=async()=>structuredClone(cache);await f.open();
 cache.entries[99].content='local';f.book.entries[99].content='remote';
 f.d.querySelectorAll('.ts-choice')[1].click();
 await until(()=>f.d.querySelector('.ts-status').textContent.includes('同一字段'));
 assert.equal(f.book.entries[99].content,'remote');assert.equal(f.writes,0);
 assert.equal(f.d.querySelector('[data-refresh]').disabled,false);
});
test('Timeline save without an acknowledgement never locks the panel or blindly resends',async t=>{
 const f=await fixture(t), save=f.ctx.saveWorldInfo;let count=0;
 f.ctx.saveWorldInfo=async()=>{count++};await f.open();
 f.d.querySelectorAll('.ts-choice')[1].click();
 await until(()=>f.d.querySelector('.ts-status').textContent.includes('尚未确认'));
 assert.equal(count,1);assert.equal(f.d.querySelector('[data-refresh]').disabled,false);
 f.ctx.saveWorldInfo=save;f.d.querySelectorAll('.ts-choice')[1].click();await until(()=>f.writes===1);
 assert.equal(f.book.entries[2].disable,false);assert.equal(count,1);
});
test('Timeline automatic handoff never reads unrelated historic messages',async t=>{
 const f=await fixture(t);f.vars.books[0].auto=true;
 let historicalReads=0;f.ctx.chat=[{get mes(){historicalReads++;return 'old';}},{mes:'latest'}];
 const emit=(type,...args)=>[...f.subscriptions].filter(s=>s.type===type).forEach(s=>s.fn(...args));
 emit('GENERATION_STARTED','normal',{},false);
 f.ctx.chat.push({mes:'<wlog time="60年3月16日">ok</wlog>'});
 emit('MESSAGE_RECEIVED',2,'normal');emit('GENERATION_ENDED');
 await until(()=>f.writes===1);assert.equal(historicalReads,0);
});
