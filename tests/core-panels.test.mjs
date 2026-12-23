import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM, VirtualConsole} from 'jsdom';
import {createRuntimeFixture} from './fixtures/runtime-extension.js';
import {createBackFixture} from './fixtures/back-extension.js';

const read = name => readFile(new URL('../' + name, import.meta.url), 'utf8');
const pkg = JSON.parse(await read('package.json'));
const artifact = JSON.parse(await read('build/咩咩Hub-' + pkg.version + '.json'));
const registryBase = JSON.parse(artifact.content.split('\n').find(line => line.startsWith('const HUB_DEFAULT_REGISTRY_URL=')).slice('const HUB_DEFAULT_REGISTRY_URL='.length, -1));
const settle = () => new Promise(resolve => setImmediate(resolve));

// Execute the complete built Hub in a disposable helper-like iframe. There is
// no character selected, no Polisher artifact, and no real network access.
async function fixture(t, releaseFetch = async () => ({ok: true, json: async () => [{tag_name: 'v' + pkg.version, draft: false, prerelease: true}]}), pendingInstall = false) {
  const errors = [], requests = [], releaseRequests = [], listeners = [], subscriptions = new Set();
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => errors.push(error.message));
  virtualConsole.on('error', (...args) => errors.push(args.map(String).join(' ')));
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'https://hub-test.invalid/', runScripts: 'outside-only', virtualConsole,
  });
  const host = dom.window, doc = host.document;
  host.SillyTavern = {getContext: () => ({
    characterId: null, characters: [], chat: [],
    eventTypes: Object.fromEntries(['GENERATION_STARTED', 'GENERATION_ENDED', 'MESSAGE_RECEIVED', 'GENERATION_STOPPED', 'CHAT_CHANGED'].map(name => [name, name])),
  })};
  host.visualViewport = Object.assign(new host.EventTarget(), {width: 1024, height: 768, offsetLeft: 0, offsetTop: 0});
  function blockNetwork(scope) {
    const block = kind => {requests.push(kind); throw Error('Unexpected network request: ' + kind);};
    scope.fetch = async () => block('fetch');
    scope.XMLHttpRequest.prototype.send = () => block('XMLHttpRequest');
    scope.navigator.sendBeacon = () => block('sendBeacon');
    scope.WebSocket = class {constructor() {block('WebSocket');}};
    scope.EventSource = class {constructor() {block('EventSource');}};
  }
  blockNetwork(host);
  const types = new Set(['click', 'keydown', 'keyup', 'blur', 'pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture', 'resize', 'scroll', 'orientationchange']);
  const eventPrototype = host.EventTarget.prototype;
  const add = eventPrototype.addEventListener, remove = eventPrototype.removeEventListener;
  const capture = options => typeof options === 'boolean' ? options : !!options?.capture;
  eventPrototype.addEventListener = function(type, fn, options) {
    if (types.has(type) && !listeners.some(x => x.target === this && x.type === type && x.fn === fn && x.capture === capture(options))) {
      listeners.push({target: this, type, fn, capture: capture(options)});
    }
    return add.call(this, type, fn, options);
  };
  eventPrototype.removeEventListener = function(type, fn, options) {
    const index = listeners.findIndex(x => x.target === this && x.type === type && x.fn === fn && x.capture === capture(options));
    if (index >= 0) listeners.splice(index, 1);
    return remove.call(this, type, fn, options);
  };
  let frame, installSignal;
  if(pendingInstall){
    host.localStorage.setItem('miemie_registry_url_v1','https://registry.example');
    Object.defineProperty(doc,'hidden',{value:false});
  }
  function unmount() {
    if (!frame) return;
    frame.contentWindow.dispatchEvent(new frame.contentWindow.Event('pagehide'));
    frame.remove(); frame = null;
  }
  async function mount() {
    frame = doc.createElement('iframe'); doc.body.appendChild(frame);
    const scope = frame.contentWindow;
    blockNetwork(scope);
    Object.assign(scope, {TextDecoder, TextEncoder});
    scope.fetch = (url, init) => {
      if(pendingInstall&&url.startsWith('https://registry.example/api/catalog'))return Promise.resolve(Response.json({items:[{id:'pending-fixture',name:'Fixture',sourceType:'github',sourceUrl:'https://github.com/DevelopmentFixture/Example',github:{repositoryDescription:'【简介】\n'+('正文。'.repeat(300)),compatibility:'installable',manifest:{id:'fixture.example'}}}],hasMore:false}));
      if(pendingInstall&&url==='https://api.github.com/repos/DevelopmentFixture/Example'){installSignal=init.signal;return new Promise(()=>{});}
      if (registryBase && url === registryBase + '/api/catalog?page=1&pageSize=12&q=&source=') return Promise.resolve(Response.json({items:[],hasMore:false}));
      const github = '/repos/SheepSheepLab/MieMie-Hub/releases?per_page=100&page=1';
      if (registryBase && url === registryBase + '/api/github' + github)
        return Promise.resolve({ok: false, status: 403, url, json() {throw Error('unused');}});
      assert.equal(url, 'https://api.github.com' + github);
      releaseRequests.push({url, init}); return releaseFetch(url, init);
    };
    scope.getCharWorldbookNames = () => ({primary: '', additional: []});
    scope.getVariables = () => ({});
    scope.eventOn = (type, fn) => {
      const subscription = {type, fn}; subscriptions.add(subscription);
      return {stop() {subscriptions.delete(subscription);}};
    };
    scope.eval(artifact.content);
    await host.__MieMieHub.ready; await settle();
  }
  t.after(() => {
    unmount(); dom.window.close();
    assert.deepEqual(errors, [], 'uncaught DOM errors');
    assert.deepEqual(requests, [], 'unexpected network activity');
  });
  await mount();
  const query = selector => doc.querySelector(selector);
  async function click(selector) {
    const element = query(selector);
    assert.ok(element && !element.disabled, selector);
    element.click(); await settle();
  }
  async function launch(id) {
    await host.__MieMieHub.open(); await click('[data-hub-app="' + id + '"]');
  }
  return {host, doc, query, click, launch, listeners, subscriptions, requests, releaseRequests, unmount, mount, getInstallSignal:()=>installSignal};
}

test('Core system launchers coexist with existing entries without registering Extensions', async t => {
  const f = await fixture(t);
  await f.click('.ts-orb');
  assert.equal(f.query('#meeme-combined-menu').dataset.open, 'true');
  for (const [id, label] of [['miemie.timeline', '时间线切换器'], ['extension-center', '扩展中心'], ['settings', '设置']]) {
    assert.equal(f.doc.querySelectorAll('[data-hub-app="' + id + '"]').length, 1);
    assert.equal(f.query('[data-hub-app="' + id + '"]').getAttribute('aria-label'), label);
  }
  assert.deepEqual(Array.from(f.host.__MieMieHub.extensions.list(), item => item.manifest.id), ['miemie.timeline']);
  await f.click('[data-hub-app="extension-center"]');
  const panel = f.query('[data-hub-panel="extension-center"]');
  assert.equal(panel.hidden, false); assert.equal(panel.inert, false);
  assert.equal(f.query('[data-hub-app="extensions"]'), null);
  for (const tab of ['discover', 'installed', 'mine']) assert.ok(f.query('[data-center-tab="' + tab + '"]'));
  assert.match(panel.textContent, registryBase ? /没有符合条件的上架项目/ : /在线扩展服务暂未开放/);
  await f.click('[data-center-tab="installed"]');
  assert.equal(f.doc.querySelectorAll('[data-extension-id]').length, 0);
});

test('settings uses the actual package and built Core version, with an honest initial status', async t => {
  const f = await fixture(t);
  await f.launch('settings');
  assert.equal(f.query('[data-hub-panel="settings"]').hidden, false);
  assert.equal(f.query('[data-hub-version]').textContent, pkg.version);
  assert.equal(f.query('.mm-hub-release-copy strong').textContent, '咩咩Hub');
  assert.equal(f.query('[data-hub-version]').textContent, f.host.__MieMieHub.version);
  assert.equal(artifact.name, '咩咩Hub ' + pkg.version);
  assert.equal(f.query('[data-hub-update-status]').dataset.hubUpdateStatus, 'unchecked');
  assert.equal(f.query('[data-hub-update-status]').textContent, '尚未检查');
  assert.equal(f.doc.querySelectorAll('.mm-notice-root').length,1);
  assert.equal(f.doc.querySelectorAll('[data-mm-notification-styles]').length,1);
  assert.equal(f.query('[data-hub-latest-version]').parentElement.hidden, true);
  assert.equal(f.releaseRequests.length, 0);
});

const settingsBack='[data-hub-panel="settings"] .mm-return';
const sidebarSwitch='[data-hub-orb-sidebar]';
const diveSwitch='[data-hub-orb-tucked]';
const orbAppearance=f=>JSON.parse(f.host.localStorage.getItem('miemie_hub_orb_v1'));

test('settings applies size on its original schedule and saves Dive on explicit Back',async t=>{
  const f=await fixture(t);await f.launch('settings');
  const size=f.query('[data-hub-orb-size]'),mode=f.query(diveSwitch),preview=f.query('.mm-dock-preview');
  assert.equal(size.value,'100');assert.equal(size.min,'75');assert.equal(size.max,'125');
  assert.equal(size.style.getPropertyValue('--mm-dock-range'),'50%');
  assert.equal(f.query('.mm-dock-size-stops').textContent,'75%100%125%');
  assert.equal(mode.getAttribute('role'),'switch');assert.equal(mode.checked,false);
  size.value='75';size.dispatchEvent(new f.host.Event('input',{bubbles:true}));
  assert.equal(size.getAttribute('aria-valuetext'),'75%');assert.equal(orbAppearance(f),null);
  mode.click();
  size.dispatchEvent(new f.host.Event('change',{bubbles:true}));
  assert.deepEqual(orbAppearance(f),{sizeBase:51.2,size:75,tucked:false});
  assert.equal(f.query('.ts-orb').hasAttribute('data-dock-tucked'),false);
  assert.equal(preview.hasAttribute('data-tucked'),true);
  await f.click(settingsBack);
  assert.deepEqual(orbAppearance(f),{sizeBase:51.2,size:75,tucked:true});
  const hub=f.host.__MieMieHub;f.unmount();await hub.whenDisposed;await f.mount();await f.launch('settings');
  assert.equal(f.query('[data-hub-orb-size]').value,'75');assert.equal(f.query(diveSwitch).checked,true);
});

test('exclusive modes preview in place and Escape, no-op Back and reload discard the draft',async t=>{
  const f=await fixture(t);await f.launch('settings');
  const panel=f.query('[data-hub-panel="settings"]'),body=panel.querySelector('.mm-hub-body');
  const preview=panel.querySelector('.mm-dock-preview');
  const sidebar=f.query(sidebarSwitch),dive=f.query(diveSwitch);
  body.scrollTop=23;sidebar.focus();
  await f.click(sidebarSwitch);
  assert.equal(panel.hidden,false);
  assert.equal(f.doc.activeElement,sidebar);
  assert.equal(body.scrollTop,23);
  assert.equal(preview.dataset.mode,'sidebar');
  assert.equal(f.query('#mm-hub-sidebar-dock').hidden,true);
  assert.equal(orbAppearance(f),null);
  await f.click(diveSwitch);
  assert.equal(sidebar.checked,false);assert.equal(dive.checked,true);
  escape(f);await settle();
  assert.equal(orbAppearance(f),null);
  assert.equal(f.doc.activeElement,f.query('[data-hub-app="settings"]'));
  await f.click('[data-hub-app="settings"]');
  assert.equal(dive.checked,false);assert.equal(sidebar.checked,false);
  await f.click(sidebarSwitch);await f.click(sidebarSwitch);await f.click(settingsBack);
  assert.equal(orbAppearance(f),null);
  assert.equal(f.doc.activeElement,f.query('[data-hub-app="settings"]'));
  await f.click('[data-hub-app="settings"]');await f.click(sidebarSwitch);
  const hub=f.host.__MieMieHub;f.unmount();await hub.whenDisposed;await f.mount();await f.launch('settings');
  assert.equal(f.query(sidebarSwitch).checked,false);assert.equal(f.query(diveSwitch).checked,false);
});

test('sidebar Back commits the chosen mode and restores its closed entrance on reload',async t=>{
  const f=await fixture(t);await f.launch('settings');
  await f.click(diveSwitch);
  await f.click(sidebarSwitch);
  assert.deepEqual(orbAppearance(f),null);
  await f.click(settingsBack);
  const handle=()=>f.query('[data-hub-sidebar-handle]');
  assert.deepEqual(orbAppearance(f),{sizeBase:51.2,size:100,tucked:false,sidebar:true});
  assert.equal(f.query(diveSwitch).checked,false);
  assert.equal(f.query('.ts-orb').hidden,true);
  assert.equal(f.query('#mm-hub-sidebar').hidden,true);
  assert.equal(f.doc.activeElement,handle());
  const hub=f.host.__MieMieHub;f.unmount();await hub.whenDisposed;await f.mount();
  assert.equal(handle().closest('[hidden]'),null);
  assert.equal(f.query('#mm-hub-sidebar').hidden,true);
  await f.click('[data-hub-sidebar-handle]');await f.click('#mm-hub-sidebar [data-hub-app="settings"]');
  await f.click(diveSwitch);
  assert.deepEqual(orbAppearance(f),{sizeBase:51.2,size:100,tucked:false,sidebar:true});
  await f.click(settingsBack);
  assert.deepEqual(orbAppearance(f),{sizeBase:51.2,size:100,tucked:true});
  assert.equal(f.query('.ts-orb').hidden,false);
  assert.equal(f.query('#mm-hub-sidebar-dock').hidden,true);
});

test('undoing a mode trial restores the previous candidate once, in both directions',async t=>{
  const f=await fixture(t);await f.launch('settings');
  const mode=()=>f.query('.mm-dock-preview').dataset.mode;
  await f.click(diveSwitch);await f.click(settingsBack);
  await f.launch('settings');
  await f.click(sidebarSwitch);assert.equal(mode(),'sidebar');
  await f.click(sidebarSwitch);assert.equal(mode(),'dive');
  assert.deepEqual(orbAppearance(f),{sizeBase:51.2,size:100,tucked:true});
  await f.click(diveSwitch);assert.equal(mode(),'hive');
  await f.click(sidebarSwitch);await f.click(settingsBack);
  await f.click('[data-hub-sidebar-handle]');
  await f.click('#mm-hub-sidebar [data-hub-app="settings"]');
  await f.click(diveSwitch);assert.equal(mode(),'dive');
  await f.click(diveSwitch);assert.equal(mode(),'sidebar');
  assert.deepEqual(orbAppearance(f),{sizeBase:51.2,size:100,tucked:false,sidebar:true});
  await f.click(sidebarSwitch);assert.equal(mode(),'hive');
});

test('the closed sidebar marker follows the available viewport independently of the saved orb position',async t=>{
  const f=await fixture(t), key='meeme_timeline_dock_v1';
  f.host.localStorage.setItem('miemie_hub_orb_v1',JSON.stringify({size:100,sidebar:true}));
  const boot=async ratio=>{
    f.host.localStorage.setItem(key,JSON.stringify({side:'left',ratio}));
    const hub=f.host.__MieMieHub;f.unmount();await hub.whenDisposed;await f.mount();
    const handle=f.query('[data-hub-sidebar-handle]');
    return {marker:[handle.style.top,handle.style.height],orb:f.query('.ts-orb').style.top};
  };
  const above=await boot(.12), below=await boot(.88);
  assert.notEqual(below.orb,above.orb);
  assert.deepEqual(above.marker,['336px','96px']);
  assert.deepEqual(below.marker,above.marker);
  const v=f.host.visualViewport;
  Object.assign(v,{width:320,height:36});
  v.dispatchEvent(new f.host.Event('resize'));
  const handle=f.query('[data-hub-sidebar-handle]');
  assert.deepEqual([handle.style.top,handle.style.height],['0px','36px']);
  assert.deepEqual(JSON.parse(f.host.localStorage.getItem(key)),{side:'left',ratio:.88});
});

test('the sidebar handle, mark and fitted apps share the viewport center regardless of composer height',async t=>{
  const f=await fixture(t), v=f.host.visualViewport;
  const header=f.doc.createElement('div'), composer=f.doc.createElement('div');
  header.id='top-bar';composer.id='form_sheld';f.doc.body.append(header,composer);
  let inputHeight=40, reads=0;
  header.getBoundingClientRect=()=>({top:0,height:42,bottom:42});
  composer.getBoundingClientRect=()=>{
    reads++;
    return {top:v.offsetTop+v.height-inputHeight,height:inputHeight,bottom:v.offsetTop+v.height};
  };
  const hub=f.host.__MieMieHub;f.unmount();await hub.whenDisposed;
  f.host.localStorage.setItem('miemie_hub_orb_v1',JSON.stringify({size:100,sidebar:true}));
  await f.mount();
  const dock=f.query('#mm-hub-sidebar-dock'),handle=f.query('[data-hub-sidebar-handle]');
  const rail=f.query('#mm-hub-sidebar'),scroll=f.query('.mm-sidebar-scroll'),apps=f.query('.mm-sidebar-apps');
  const y=node=>parseFloat(node.style.top),h=node=>parseFloat(node.style.height);
  f.query('#miemie-hub-shell').getBoundingClientRect=()=>({left:-4,top:-9});
  scroll.getBoundingClientRect=()=>({top:y(dock)-9+y(rail),height:h(rail)});
  apps.getBoundingClientRect=()=>({height:190});
  for(const [width,height,offsetTop] of [[1346,760,0],[390,755,19],[812,336,12]]){
    Object.assign(v,{width,height,offsetTop});
    for(inputHeight of [40,290,498,40]){
      v.dispatchEvent(new f.host.Event('resize'));
      const center=offsetTop+height/2;
      assert.equal(y(dock)-9+h(dock)/2,center);
      assert.equal(y(dock)-9+y(handle)+h(handle)/2,center);
      assert.ok(Math.abs(scroll.getBoundingClientRect().top+parseFloat(apps.style.marginBlockStart)+95-center)<=.5);
    }
    await f.click('[data-hub-sidebar-handle]');
  }
  assert.equal(reads,0,'typing does not trigger composer measurements');
});

test('hovering the native composer at the right edge does not open the sidebar',async t=>{
  const f=await fixture(t);
  await f.launch('settings');await f.click(sidebarSwitch);await f.click(settingsBack);
  const form=f.doc.createElement('form');form.id='send_form';
  const input=f.doc.createElement('textarea');form.append(input);f.doc.body.append(form);
  const handle=f.query('[data-hub-sidebar-handle]');
  const move=target=>{
    const e=new f.host.MouseEvent('pointermove',{bubbles:true,clientX:1022,clientY:725});
    Object.defineProperty(e,'pointerType',{value:'mouse'});target.dispatchEvent(e);
  };
  move(f.doc.body);move(input);
  await new Promise(resolve=>setTimeout(resolve,180));
  assert.equal(handle.getAttribute('aria-expanded'),'false');
  move(f.doc.body);
  await new Promise(resolve=>setTimeout(resolve,180));
  assert.equal(handle.getAttribute('aria-expanded'),'true');
});

test('the sidebar mark travels with the rail while the handle stays available in place',async t=>{
  const f=await fixture(t);
  await f.launch('settings');await f.click(sidebarSwitch);await f.click(settingsBack);
  const handle=f.query('[data-hub-sidebar-handle]'), rail=f.query('#mm-hub-sidebar');
  const mark=f.query('.mm-sidebar-mark');
  assert.ok(mark,'the sidebar has a presentation-only travelling mark');
  const travel=mark.parentElement;
  assert.equal(rail.parentElement,travel);
  assert.equal(handle.parentElement,travel.parentElement);
  assert.equal(mark.getAttribute('aria-hidden'),'true');
  const handleBox=[handle.style.top,handle.style.height];
  const motion=animationProbe(f,true);

  handle.click();await settle();
  const open=motion.calls.find(call=>call.el===travel), fade=motion.calls.find(call=>call.el===mark);
  assert.deepEqual(Array.from(fade.frames,keyframe=>keyframe.opacity),[.72,0]);
  assert.equal(fade.options.duration,open.options.duration);
  assert.equal(fade.options.easing,open.options.easing);
  assert.equal(handle.getAttribute('aria-expanded'),'true');
  assert.deepEqual([handle.style.top,handle.style.height],handleBox);
  await motion.finish();

  handle.click();await settle();
  const close=motion.calls.findLast(call=>call.el===travel), returnMark=motion.calls.findLast(call=>call.el===mark);
  assert.deepEqual(close.frames.map(keyframe=>keyframe.transform),open.frames.map(keyframe=>keyframe.transform).reverse());
  assert.deepEqual(Array.from(returnMark.frames,keyframe=>keyframe.opacity),[0,.72]);
  assert.equal(returnMark.options.duration,close.options.duration);
  assert.equal(handle.getAttribute('aria-expanded'),'false');
  assert.deepEqual([handle.style.top,handle.style.height],handleBox);
  await motion.finish();
  assert.equal(rail.hidden,true);
});

test('watch system symbols are shared while authored glyphs and images keep priority',async t=>{
  const f=await fixture(t);
  const glyph='♫', art='https://example.com/author-icon.png';
  for(const [id,icon,image] of [['test.watch.fallback'],['test.watch.glyph',glyph],['test.watch.art',glyph,art]]){
    const manifest={id,name:id,version:'1.0.0',schemaVersion:1,apiVersion:2,contributes:{launcher:{title:id,...(icon?{icon}:{})}}};
    await f.host.__MieMieHub.extensions.provide(manifest,api=>({
      activate(){if(image){const panel=f.doc.createElement('section');f.doc.body.append(panel);api.attachPanel(panel,{icon:image});}},open(){},
    })).ready;
  }
  const item=(id,side=false)=>f.query((side?'#mm-hub-sidebar':'#meeme-combined-menu')+' [data-hub-app="'+id+'"]');
  const sources=['settings','extension-center','test.watch.fallback'].map(id=>item(id).querySelector('img')?.src);
  assert.equal(new Set(sources).size,3);assert.ok(sources.every(src=>src.startsWith('data:image/svg+xml;base64,')));
  assert.equal(item('test.watch.glyph').querySelector('span').textContent,glyph);
  const asset=item('test.watch.art').querySelector('img');assert.equal(asset.src,art);
  asset.dispatchEvent(new f.host.Event('error'));
  assert.equal(item('test.watch.art').querySelector('span').textContent,glyph);
  await f.launch('settings');await f.click(sidebarSwitch);await f.click(settingsBack);await f.click('[data-hub-sidebar-handle]');
  assert.deepEqual(['settings','extension-center','test.watch.fallback'].map(id=>item(id,true).querySelector('img')?.src),sources);
});

test('right sidebar opens the normal narrow Surface bounds and covers the selected source until return',async t=>{
  const f=await fixture(t),probe=createBackFixture(f.doc,{layers:0});
  await f.host.__MieMieHub.extensions.provide(probe.manifest,probe.factory).ready;
  await f.launch('settings');await f.click(sidebarSwitch);await f.click(settingsBack);
  f.host.visualViewport.width=320;f.host.visualViewport.dispatchEvent(new f.host.Event('resize'));
  await f.click('[data-hub-sidebar-handle]');
  const rail=f.query('#mm-hub-sidebar'),origin=rail.querySelector('[data-hub-app="'+probe.manifest.id+'"]');
  origin.getBoundingClientRect=()=>({left:250,top:255,width:64,height:64,right:314,bottom:319});
  origin.click();await settle();
  assert.deepEqual([probe.panel.style.left,probe.panel.style.width],['12px','296px']);
  assert.ok(f.query('#miemie-hub-shell').hasAttribute('data-sidebar-cover'));
  assert.equal(rail.querySelector('[data-sidebar-selected]'),origin);assert.equal(rail.inert,true);
  assert.equal(origin.style.visibility,'');assert.equal(rail.hidden,false);
  assert.equal(f.query('[data-hub-sidebar-close]'),null);
  escape(f);await settle();assert.equal(rail.querySelector('[data-sidebar-selected]'),null);
  assert.equal(f.query('#miemie-hub-shell').hasAttribute('data-sidebar-cover'),false);
  assert.equal(f.doc.activeElement,origin);
});

test('right sidebar follows the existing floating-ball size setting and keeps the same source after a change',async t=>{
  const f=await fixture(t);
  await f.launch('settings');await f.click(sidebarSwitch);await f.click(settingsBack);
  await f.click('[data-hub-sidebar-handle]');
  const dock=f.query('#mm-hub-sidebar-dock'),orb=f.query('.ts-orb');
  const origin=f.query('#mm-hub-sidebar [data-hub-app="settings"]');
  const discSize=()=>dock.style.getPropertyValue('--mm-sidebar-disc-size');
  assert.equal(discSize(),'51.2px');
  for(const [value,pixels] of [[75,'38.4px'],[100,'51.2px'],[125,'64px']]){
    await f.click('#mm-hub-sidebar [data-hub-app="settings"]');
    const size=f.query('[data-hub-orb-size]');
    size.value=String(value);size.dispatchEvent(new f.host.Event('input',{bubbles:true}));
    size.dispatchEvent(new f.host.Event('change',{bubbles:true}));
    assert.equal(size.style.getPropertyValue('--mm-dock-range'),(value-75)*2+'%');
    assert.equal(discSize(),pixels);
    assert.equal(discSize(),orb.style.width);
    await f.click(settingsBack);
    assert.equal(f.doc.activeElement,origin);
    assert.equal(orbAppearance(f).size,value);
  }
});

test('Extension Center keeps its honeycomb width and uses the shared cap from a sidebar origin',async t=>{
  const f=await fixture(t);
  const viewport=f.host.visualViewport;
  viewport.width=1280;
  viewport.dispatchEvent(new f.host.Event('resize'));
  const panel=f.query('[data-hub-panel="extension-center"]');
  const frame=()=>[panel.style.left,panel.style.width,panel.style.height];
  await f.launch('extension-center');
  assert.deepEqual(frame(),['180px','920px','736px']);
  await f.click('[data-hub-panel="extension-center"] .mm-return');

  await f.launch('settings');
  await f.click(sidebarSwitch);await f.click(settingsBack);
  await f.click('[data-hub-sidebar-handle]');
  const selector='#mm-hub-sidebar [data-hub-app="extension-center"]';
  const origin=f.query(selector);
  origin.getBoundingClientRect=()=>viewport.width===320
    ? {left:250,top:255,width:64,height:64,right:314,bottom:319}
    : {left:1202,top:255,width:64,height:64,right:1266,bottom:319};
  await f.click(selector);
  assert.deepEqual(frame(),['590px','600px','736px']);

  viewport.width=320;
  viewport.dispatchEvent(new f.host.Event('resize'));
  assert.deepEqual(frame(),['12px','296px','736px']);
  await f.click('[data-hub-panel="extension-center"] .mm-return');
  assert.equal(f.doc.activeElement,origin);
});

test('Extension Center uses the sidebar-mode cap when a failed app launch opens it without an origin',async t=>{
  const f=await fixture(t);
  f.host.visualViewport.width=1280;
  f.host.visualViewport.dispatchEvent(new f.host.Event('resize'));
  const id='test.sidebar-width.failed';
  const registration=f.host.__MieMieHub.extensions.provide({
    schemaVersion:1,apiVersion:2,id,name:'Failed launch fixture',version:'1.0.0',
    contributes:{launcher:{title:'Failed launch fixture'}},
  },()=>({open(){throw Error('Fixture could not open');}}));
  await registration.ready;
  await f.launch('settings');
  await f.click(sidebarSwitch);await f.click(settingsBack);
  await f.click('[data-hub-sidebar-handle]');
  await f.click('#mm-hub-sidebar [data-hub-app="'+id+'"]');

  const panel=f.query('[data-hub-panel="extension-center"]');
  assert.equal(panel.hidden,false);
  assert.equal(f.query('#miemie-hub-shell').hasAttribute('data-surface-origin'),false);
  assert.deepEqual([panel.style.left,panel.style.width,panel.style.height],['340px','600px','736px']);
});

test('right sidebar placements compensate a displaced fixed origin without changing the host scroll',async t=>{
  const f=await fixture(t),probe=createBackFixture(f.doc,{layers:0});
  await f.host.__MieMieHub.extensions.provide(probe.manifest,probe.factory).ready;
  await f.launch('settings');await f.click(sidebarSwitch);await f.click(settingsBack);
  f.host.visualViewport.width=320;f.host.visualViewport.dispatchEvent(new f.host.Event('resize'));
  const shell=f.query('#miemie-hub-shell'), dock=f.query('#mm-hub-sidebar-dock');
  shell.getBoundingClientRect=()=>({left:-9,top:0});
  f.host.dispatchEvent(new f.host.Event('scroll'));
  assert.equal(dock.style.getPropertyValue('--mm-sidebar-width'),'72px');
  assert.equal(parseFloat(dock.style.left)+shell.getBoundingClientRect().left+72,320);
  await f.click('[data-hub-sidebar-handle]');
  const origin=f.query('#mm-hub-sidebar [data-hub-app="'+probe.manifest.id+'"]');
  origin.getBoundingClientRect=()=>({left:250,top:255,width:64,height:64,right:314,bottom:319});
  origin.click();await settle();
  assert.deepEqual([probe.panel.style.left,probe.panel.style.width],['21px','296px']);
  assert.equal(shell.getBoundingClientRect().left,-9);
  escape(f);await settle();assert.equal(f.doc.activeElement,origin);
});

test('right sidebar shares the API2 catalog and returns from draft layers to the actual sidebar opener',async t=>{
  const f=await fixture(t), probe=createBackFixture(f.doc,{layers:1});
  await f.host.__MieMieHub.extensions.provide(probe.manifest,probe.factory).ready;
  const appIds=selector=>[...f.doc.querySelectorAll(selector+' [data-hub-app]')].map(button=>button.dataset.hubApp);
  const catalog=appIds('#meeme-combined-menu');
  await f.launch('settings');await f.click(sidebarSwitch);await f.click(settingsBack);
  await f.click('[data-hub-sidebar-handle]');
  assert.deepEqual(appIds('#mm-hub-sidebar'),catalog);
  assert.equal(f.query('#miemie-hub-shell').hasAttribute('data-hub-foreground'),false);
  assert.equal(f.query('.mm-notice-root').hasAttribute('inert'),false);
  const selector='#mm-hub-sidebar [data-hub-app="'+probe.manifest.id+'"]';
  const origin=f.query(selector);origin.focus();await f.click(selector);
  assert.equal(f.query('#meeme-combined-menu').hidden,true);
  assert.equal(f.doc.activeElement,probe.panel);
  assert.equal(f.query('#miemie-hub-shell').dataset.hubForeground,'true');
  escape(f,{target:probe.panel});await settle();
  assert.equal(probe.remaining,0);assert.equal(probe.panel.hidden,false);
  escape(f,{target:probe.panel});await settle();
  assert.equal(probe.panel.hidden,true);assert.equal(f.doc.activeElement,origin);
  await f.click('[data-hub-sidebar-handle]');
  assert.equal(f.query('#mm-hub-sidebar').hidden,true);
  assert.equal(f.doc.activeElement,f.query('[data-hub-sidebar-handle]'));
});

test('sidebar discs begin returning while the Surface is still closing and only then regain input',async t=>{
  const f=await fixture(t);
  await f.launch('settings');await f.click(sidebarSwitch);await f.click(settingsBack);
  await f.click('[data-hub-sidebar-handle]');
  const rail=f.query('#mm-hub-sidebar'), source=rail.querySelector('[data-hub-app="settings"]');
  const other=rail.querySelector('[data-hub-app="extension-center"]');
  const panel=f.query('[data-hub-panel="settings"]');
  const origin={left:960,top:256,width:44,height:44,right:1004,bottom:300};
  source.getBoundingClientRect=()=>origin;
  source.click();await settle();
  assert.equal(f.host.getComputedStyle(other).opacity,'0.34');
  assert.equal(rail.querySelector('[data-sidebar-selected]'),source);
  const flight=animationProbe(f,true);
  await f.click(settingsBack);
  assert.equal(panel.dataset.surfaceState,'closing');
  assert.equal(panel.hidden,false);
  assert.equal(rail.inert,true);
  assert.equal(rail.querySelector('[data-sidebar-selected]'),source);
  assert.equal(f.host.getComputedStyle(other).opacity,'1');
  assert.equal(f.host.getComputedStyle(other).pointerEvents,'none');
  assert.notEqual(f.doc.activeElement,source);
  await flight.finish();
  assert.equal(panel.hidden,true);
  assert.equal(rail.inert,false);
  assert.equal(rail.querySelector('[data-sidebar-selected]'),null);
  assert.equal(f.doc.activeElement,source);
});

test('right sidebar drops a revoked in-flight opener without taking focus from the latest control',async t=>{
  const f=await fixture(t), app=await surfaceProbe(f,'test.sidebar.revoke');
  await f.launch('settings');await f.click(sidebarSwitch);await f.click(settingsBack);await f.click('[data-hub-sidebar-handle]');
  const motion=animationProbe(f,true), origin=f.query('#mm-hub-sidebar [data-hub-app="test.sidebar.revoke"]');
  origin.focus();origin.click();origin.click();await settle();
  assert.equal(app.opens,1);assert.equal(app.panel.dataset.surfaceState,'opening');
  const outside=f.doc.createElement('input');f.doc.body.append(outside);outside.focus();
  await f.host.__MieMieHub.extensions.disable('test.sidebar.revoke');await motion.finish();
  assert.equal(app.panel.isConnected,false);
  assert.equal(origin.isConnected,false);
  assert.equal(f.query('#mm-hub-sidebar').hidden,true);
  assert.equal(f.query('[data-hub-sidebar-handle]').getAttribute('aria-expanded'),'false');
  assert.equal(f.doc.activeElement,outside);
});

test('right sidebar dismiss restores the handle when a touch browser does not focus buttons',async t=>{
  const f=await fixture(t);await f.launch('settings');await f.click(sidebarSwitch);await f.click(settingsBack);
  await f.click('[data-hub-sidebar-handle]');
  f.doc.activeElement.blur();assert.equal(f.doc.activeElement,f.doc.body);
  await f.click('[data-hub-sidebar-handle]');
  assert.equal(f.query('#mm-hub-sidebar').hidden,true);
  assert.equal(f.doc.activeElement,f.query('[data-hub-sidebar-handle]'));
});

test('right sidebar hover dismisses after a prior explicit close leaves focus on the handle',async t=>{
  const f=await fixture(t);await f.launch('settings');await f.click(sidebarSwitch);await f.click(settingsBack);
  await f.click('[data-hub-sidebar-handle]');await f.click('[data-hub-sidebar-handle]');
  const handle=f.query('[data-hub-sidebar-handle]');
  assert.equal(f.doc.activeElement,handle);
  function hover(x,y){
    const event=new f.host.MouseEvent('pointermove',{bubbles:true,clientX:x,clientY:y});Object.defineProperty(event,'pointerType',{value:'mouse'});
    f.doc.body.dispatchEvent(event);
  }
  hover(1021,90);
  await new Promise(resolve=>setTimeout(resolve,225));
  assert.equal(handle.getAttribute('aria-expanded'),'true');
  hover(400,90);
  await new Promise(resolve=>setTimeout(resolve,365));
  assert.equal(handle.getAttribute('aria-expanded'),'false');
  assert.equal(f.doc.activeElement,handle);
});

test('right sidebar repeated pointer at the replaced origin preserves the open Surface focus',async t=>{
  const f=await fixture(t), probe=createBackFixture(f.doc,{layers:0});
  f.host.matchMedia=()=>({matches:true});
  await f.host.__MieMieHub.extensions.provide(probe.manifest,probe.factory).ready;
  await f.launch('settings');await f.click(sidebarSwitch);await f.click(settingsBack);await f.click('[data-hub-sidebar-handle]');
  const origin=f.query('#mm-hub-sidebar [data-hub-app="'+probe.manifest.id+'"]');
  origin.getBoundingClientRect=()=>({left:960,top:280,width:44,height:44});
  origin.click();await settle();assert.equal(f.doc.activeElement,probe.panel);
  const shell=f.query('#miemie-hub-shell');
  function pointer(target,x,y){
    const event=new f.host.MouseEvent('pointerdown',{bubbles:true,cancelable:true,button:0,clientX:x,clientY:y});
    target.dispatchEvent(event);return event.defaultPrevented;
  }
  assert.equal(pointer(shell,982,302),true);
  assert.equal(pointer(shell,700,302),false);
  const input=f.doc.createElement('input');probe.panel.append(input);input.focus();
  assert.equal(pointer(input,982,302),false);assert.equal(f.doc.activeElement,input);
  escape(f);await settle();assert.equal(f.doc.activeElement,origin);
  assert.equal(pointer(shell,982,302),false);
});

for (const [version, state, label] of [[pkg.version, 'current', '✓ 已是最新版'], [`${Number(pkg.version.split('.')[0])+1}.0.0`, 'available', '● 发现新版本'], ['0.2.0', 'ahead', '当前版本高于已发布版本']]) {
  test('settings shows remote version and ' + state + ', offering update only for a newer release', async t => {
    const f = await fixture(t, async () => ({ok: true, json: async () => [{id: 123, tag_name: 'v' + version, draft: false, prerelease: true}]}));
    await f.launch('settings'); await f.click('[data-hub-action="check-updates"]');
    const status = f.query('[data-hub-update-status]');
    assert.equal(status.dataset.hubUpdateStatus, state); assert.equal(status.textContent, label);
    assert.equal(status.getAttribute('role'), 'status');
    assert.equal(f.query('[data-hub-latest-version]').textContent, version);
    assert.equal(f.query('[data-hub-latest-version]').parentElement.hidden, false);
    assert.equal(f.query('[data-hub-action="update"]').hidden, state !== 'available');
    assert.equal(f.query('[data-hub-action="check-updates"]').disabled, false);
    await f.click('[data-hub-panel="settings"] .mm-return'); await f.launch('settings');
    assert.equal(f.query('[data-hub-update-status]'), status); assert.equal(status.textContent, label);
    assert.equal(f.releaseRequests.length, 1); assert.deepEqual(f.requests, []);
  });
}

test('the check button can cancel an outstanding request and retry after a real failure', async t => {
  let finish, attempt = 0;
  const success = {ok: true, json: async () => [{tag_name: 'v' + pkg.version, draft: false}]};
  const f = await fixture(t, () => ++attempt === 2 ? new Promise(resolve => {finish = resolve;}) : attempt === 3 ? {ok:false,status:403,json:async()=>({message:'Forbidden'})} : success);
  await f.launch('settings'); await f.click('[data-hub-action="check-updates"]');
  const button = f.query('[data-hub-action="check-updates"]'), status = f.query('[data-hub-update-status]');
  button.click(); await settle();
  assert.equal(button.textContent,'取消检查'); assert.equal(status.textContent, '正在检查…');
  assert.equal(f.releaseRequests.length, 2); assert.equal(f.query('[data-hub-latest-version]').parentElement.hidden, true);
  button.click(); await settle();
  assert.equal(status.textContent,'已取消检查');assert.equal(f.releaseRequests[1].init.signal.aborted,true);
  finish({ok:false,status:403});await settle();assert.equal(status.textContent,'已取消检查');
  await f.click('[data-hub-action="check-updates"]');
  assert.equal(status.textContent,'检查更新失败');assert.match(f.query('[data-hub-update-error]').textContent,/HTTP 403/);
  await f.click('[data-hub-action="check-updates"]');
  assert.equal(status.textContent, '✓ 已是最新版'); assert.equal(f.releaseRequests.length, 4);
  assert.equal(f.query('[data-hub-update-error]').hidden, true);
});

test('Hub pagehide aborts a pending check and late results cannot touch the disposed panel or a new Hub', async t => {
  let finish;
  const f = await fixture(t, () => new Promise(resolve => {finish = resolve;}));
  await f.launch('settings'); await f.click('[data-hub-action="check-updates"]');
  const status = f.query('[data-hub-update-status]'), button = f.query('[data-hub-action="check-updates"]'), handler = button.onclick;
  f.unmount(); assert.equal(f.releaseRequests[0].init.signal.aborted, true);
  assert.equal(button.onclick, null); handler();
  finish({ok: true, json: async () => [{tag_name: '9.0.0', draft: false}]}); await settle();
  assert.equal(status.textContent, '正在检查…'); assert.equal(f.releaseRequests.length, 1);
  assert.equal(f.query('[data-hub-panel="settings"]'), null);
  await f.mount(); await f.launch('settings');
  assert.equal(f.query('[data-hub-update-status]').textContent, '尚未检查');
  assert.equal(f.doc.querySelectorAll('.mm-notice-root').length,1);
  assert.equal(f.doc.querySelectorAll('[data-mm-notification-styles]').length,1);
  assert.equal(f.query('[data-hub-action="check-updates"]').disabled, false);
});

test('timeline and optional Extension launchers still work alongside Core panels', async t => {
  const f = await fixture(t);
  await f.launch('miemie.timeline');
  assert.equal(f.query('.ts-panel').hidden, false);
  assert.equal(f.query('[data-hub-panel="settings"]').hidden, true);
  const probe = createRuntimeFixture();
  await f.host.__MieMieHub.extensions.provide(probe.manifest, probe.factory).ready;
  await f.launch('test.runtime');
  assert.equal(f.query('[data-hub-panel="message"]').hidden, false);
  assert.match(f.query('[data-hub-panel="message"]').textContent, /Fixture message/);
  await f.host.__MieMieHub.extensions.disable('test.runtime');
  assert.equal(f.query('[data-hub-app="test.runtime"]'), null);
  await f.launch('extension-center');
  assert.equal(f.query('[data-hub-panel="extension-center"]').hidden, false);
  await f.host.__MieMieHub.extensions.enable('test.runtime');
  await f.launch('test.runtime');
  assert.equal(f.query('[data-hub-panel="message"]').hidden, false);
});

test('repeated panel switching, return, Escape and orb close reuse DOM and listeners', async t => {
  const f = await fixture(t);
  const center = f.query('[data-hub-panel="extension-center"]'), settings = f.query('[data-hub-panel="settings"]');
  const checkButton = f.query('[data-hub-action="check-updates"]'), checkHandler = checkButton.onclick;
  assert.equal(settings.querySelector('[data-hub-developer-settings]'), null);
  assert.doesNotMatch(settings.textContent,/高级 \/ 开发者选项|扩展服务|registry\.sheepsheeplab/);
  assert.match(center.textContent,/发现更多工具/);
  assert.doesNotMatch(center.textContent,/发现更多咩咩工具/);
  assert.equal(center.querySelector('[aria-label="Registry 服务地址"]'), null);
  const listenerCount = f.listeners.length;
  const panelCount = f.doc.querySelectorAll('.mm-hub-panel').length;
  for (let i = 0; i < 12; i++) {
    await f.launch('extension-center');
    assert.equal(center.hidden, false); assert.equal(settings.hidden, true);
    await f.click('[data-hub-panel="extension-center"] .mm-return');
    assert.equal(f.query('#meeme-combined-menu').dataset.open, 'true');
    await f.click('[data-hub-app="settings"]');
    assert.equal(center.hidden, true); assert.equal(settings.hidden, false);
    await f.click('.ts-orb');
    assert.equal(settings.hidden, true);
    assert.equal(f.query('#meeme-combined-menu').dataset.open, 'false');
    await f.launch('settings');
    f.doc.dispatchEvent(new f.host.KeyboardEvent('keydown', {key: 'Escape', bubbles: true})); await settle();
    assert.equal(settings.hidden, true);
    assert.equal(f.query('#meeme-combined-menu').dataset.open, 'true');
    f.doc.dispatchEvent(new f.host.KeyboardEvent('keydown', {key: 'Escape', bubbles: true})); await settle();
    assert.equal(f.query('#meeme-combined-menu').dataset.open, 'false');
  }
  await f.host.__MieMieHub.open();
  f.query('[data-hub-app="extension-center"]').click();
  f.query('[data-hub-app="settings"]').click(); await settle();
  assert.equal(center.hidden, true); assert.equal(settings.hidden, false);
  assert.equal(f.query('[data-hub-panel="extension-center"]'), center);
  assert.equal(f.query('[data-hub-panel="settings"]'), settings);
  assert.equal(f.doc.querySelectorAll('.mm-hub-panel').length, panelCount);
  assert.equal(f.doc.querySelectorAll('[data-hub-action="check-updates"]').length, 1);
  assert.equal(f.query('[data-hub-action="check-updates"]'), checkButton);
  assert.equal(checkButton.onclick, checkHandler);
  assert.equal(f.doc.querySelectorAll('[data-hub-developer-settings]').length, 0);
  assert.equal(f.listeners.length, listenerCount);
});

test('script removal cleans up new panels and handlers, and reload creates one fresh instance', async t => {
  const f = await fixture(t);
  const listenerCount = f.listeners.length;
  await f.launch('settings'); await f.click('[data-hub-action="check-updates"]');
  const oldButton = f.query('[data-hub-action="check-updates"]');
  assert.equal(f.query('[data-action="registry:configure"]'), null);
  f.unmount(); await settle();
  assert.equal(oldButton.onclick, null);
  assert.equal(f.doc.querySelectorAll('[data-hub-panel], [data-hub-app], #miemie-hub-shell, #miemie-timeline-extension, #meeme-combined-menu, .mm-notice-root, [data-mm-notification-styles]').length, 0);
  assert.equal(f.listeners.length, 0); assert.equal(f.subscriptions.size, 0);
  assert.equal(f.host.__MieMieHub, undefined);
  oldButton.click(); await settle();
  assert.equal(f.doc.querySelectorAll('[data-hub-panel]').length, 0);
  await f.mount(); await f.launch('settings');
  for (const id of ['extension-center', 'settings']) {
    assert.equal(f.doc.querySelectorAll('[data-hub-panel="' + id + '"]').length, 1);
    assert.equal(f.doc.querySelectorAll('[data-hub-app="' + id + '"]').length, 1);
  }
  assert.equal(f.query('[data-hub-update-status]').textContent, '尚未检查');
  assert.equal(f.doc.querySelectorAll('.mm-notice-root').length,1);
  assert.equal(f.doc.querySelectorAll('[data-mm-notification-styles]').length,1);
  assert.equal(f.listeners.length, listenerCount);
});

test('Extension Center keeps Return outside the scrollable capsule navigation and login in the header',async t=>{
 const f=await fixture(t);await f.launch('extension-center');const center=f.query('[data-hub-panel="extension-center"]');
 const login=center.querySelector('.mm-hub-header [data-action="registry:login"]');
 assert.ok(login);
 assert.equal(center.querySelector('.mm-hub-body [data-action="registry:login"]'),null);
 const dock=center.querySelector(':scope > footer.mm-hub-capsule-wrap');
 assert.ok(dock?.querySelector('.mm-hub-capsule-actions .mm-return'));
 const tabs=dock.querySelector('.mm-hub-capsule-scroll nav[aria-label="扩展中心导航"]');
 assert.ok(tabs);
 assert.equal(center.querySelector('.mm-hub-body nav.mm-ecosystem-tabs'),null);
 for(const id of ['discover','installed','mine']){
  const tab=tabs.querySelector('[data-center-tab="'+id+'"]');
  assert.ok(tab.title);assert.ok(tab.getAttribute('aria-label'));
  tab.click();await settle();
  assert.equal(tabs.querySelector('[aria-current=page]'),tab);
  assert.equal(center.querySelector('.mm-hub-header [data-action="registry:login"]'),login);
 }
});

async function surfaceProbe(f,id){
 let api,panel,surfaceLease,opens=0,deactivations=0;
 const lease=f.host.__MieMieHub.extensions.provide({id,name:id,version:'1.0.0',schemaVersion:1,apiVersion:2,contributes:{launcher:{title:id}}},context=>{
  api=context;return {activate(){panel=f.doc.createElement('section');panel.tabIndex=-1;panel.dataset.surfaceTest=id;panel.innerHTML='<div>Content</div><button>Close</button>';panel.lastChild.onclick=()=>api.closePanel(surfaceLease);f.doc.body.append(panel);panel.getBoundingClientRect=()=>({left:100,top:50,width:600,height:650});api.attachPanel(panel);api.onCleanup(()=>panel.remove());},open(lease){surfaceLease=lease;opens++;return api.showPanel(lease);},deactivate(){deactivations++;}};
 });await lease.ready;
 return {open:()=>f.host.__MieMieHub.extensions.open(id),show:()=>api.showPanel(surfaceLease),close:()=>api.closePanel(surfaceLease),get api(){return api;},get panel(){return panel;},get opens(){return opens;},get deactivations(){return deactivations;},lease};
}
function animationProbe(f,hold=false){
 const calls=[],pending=new Set();
 f.host.Element.prototype.animate=function(frames,options){let finish;const a={finished:hold?new Promise(r=>finish=r):Promise.resolve(),cancel(){finish?.();pending.delete(a);}};calls.push({el:this,frames,options});if(hold)pending.add(a);return a;};
 return {calls,async finish(){for(let n=0;n<16;n++){for(const a of [...pending])a.cancel();await settle();}}};
}
test('Surface A and B use their own icon rect, return scroll, and keep business instances alive',async t=>{
 const f=await fixture(t),a=await surfaceProbe(f,'test.surface.a'),b=await surfaceProbe(f,'test.surface.b');
 await f.host.__MieMieHub.open();const scroll=f.query('.mm-honeycomb-scroll');scroll.scrollTop=215;
 const icon=id=>f.query('[data-hub-app="'+id+'"]');
 icon('test.surface.a').getBoundingClientRect=()=>({left:160,top:220,width:60,height:60});
 icon('test.surface.b').getBoundingClientRect=()=>({left:360,top:320,width:50,height:50});
 const motion=animationProbe(f);
 await f.click('[data-hub-app="test.surface.a"]');assert.equal(a.panel.dataset.surfaceState,'open');assert.equal(f.query('#meeme-combined-menu').dataset.surface,'true');
 assert.match(motion.calls.find(c=>c.el===a.panel).frames[0].transform,/translate\(60px,170px\) scale\(0.1,/);
 scroll.scrollTop=800;icon('test.surface.a').getBoundingClientRect=()=>({left:190,top:240,width:60,height:60});
 await a.close();assert.equal(scroll.scrollTop,215);assert.equal(a.panel.hidden,true);assert.equal(a.deactivations,0);
 assert.match(motion.calls.filter(c=>c.el===a.panel).at(-1).frames.at(-1).transform,/translate\(90px,190px\)/);
 await f.click('[data-hub-app="test.surface.b"]');assert.match(motion.calls.find(c=>c.el===b.panel).frames[0].transform,/translate\(260px,270px\)/);
 assert.equal(await a.close(),false,'A cannot close B');assert.equal(b.panel.hidden,false);
 await b.close();assert.equal(scroll.scrollTop,215);assert.equal(b.deactivations,0);assert.equal(f.host.__MieMieHub.extensions.get('test.surface.a').enabled,true);
});
test('Surface opening/closing deduplicates, queues switches and is safe on disable during animation',async t=>{
 const f=await fixture(t),a=await surfaceProbe(f,'test.surface.a'),b=await surfaceProbe(f,'test.surface.b');await f.host.__MieMieHub.open();
 const motion=animationProbe(f,true),button=f.query('[data-hub-app="test.surface.a"]');button.click();button.click();await settle();assert.equal(a.opens,1);assert.equal(a.panel.dataset.surfaceState,'opening');
 const again=a.show();await motion.finish();await again;assert.equal(motion.calls.filter(c=>c.el===a.panel).length,1);
 const close=a.close(),closeAgain=a.close();assert.equal(closeAgain,false);await settle();assert.equal(a.panel.dataset.surfaceState,'closing');
 const showB=b.open();await motion.finish();await Promise.all([close,showB]);assert.equal(a.panel.hidden,true);assert.equal(b.panel.hidden,false);assert.equal(b.panel.dataset.surfaceState,'open');
 const closingB=b.close();await settle();await f.host.__MieMieHub.extensions.disable('test.surface.b');await motion.finish();await closingB;
 assert.equal(b.panel.isConnected,false);assert.equal(f.query('#meeme-combined-menu').inert,false);assert.notEqual(f.query('#meeme-combined-menu').dataset.surface,'true');
});
test('Surface close tolerates removed launchers, resize, and restores after explicit detach',async t=>{
 const f=await fixture(t),a=await surfaceProbe(f,'test.surface.a');await f.launch('test.surface.a');
 f.query('[data-hub-app="test.surface.a"]').remove();Object.assign(f.host.visualViewport,{width:390,height:700});f.host.visualViewport.dispatchEvent(new f.host.Event('resize'));
 const motion=animationProbe(f);await a.close();assert.equal(a.panel.hidden,true);assert.equal(f.query('#meeme-combined-menu').inert,false);
 assert.equal(motion.calls.find(c=>c.el===a.panel).frames.at(-1).transform,'translate(0,12px) scale(0.96)');
 await a.open();await a.lease.release();assert.equal(a.panel.isConnected,false);assert.equal(f.query('#meeme-combined-menu').inert,false);
});
test('System and bundled surfaces share Back/Escape, reduced motion retains scroll, unadapted UI stays independent',async t=>{
 const f=await fixture(t);f.host.matchMedia=()=>({matches:true});f.host.Element.prototype.animate=()=>{throw Error('Reduced motion must skip animation');};
 const independent=f.doc.createElement('section');independent.textContent='Independent third-party UI';f.doc.body.append(independent);
 await f.host.__MieMieHub.open();const scroll=f.query('.mm-honeycomb-scroll');scroll.scrollTop=170;
 for(const id of ['settings','extension-center','miemie.timeline']){
  await f.click('[data-hub-app="'+id+'"]');const p=id==='miemie.timeline'?f.query('.ts-panel'):f.query('[data-hub-panel="'+id+'"]');assert.equal(p.hidden,false);
  if(id==='settings')f.doc.dispatchEvent(new f.host.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));else p.querySelector('.mm-return').click();await settle();
  assert.equal(p.hidden,true);assert.equal(scroll.scrollTop,170);assert.equal(f.query('#meeme-combined-menu').inert,false);assert.equal(independent.hidden,false);
 }
 f.unmount();await settle();assert.equal(f.query('#meeme-combined-menu'),null);assert.equal(independent.isConnected,true);
});

test('unadapted launcher stays independent and Hub disposal cancels an opening Surface',async t=>{
 const f=await fixture(t);let opened=0;const own=f.doc.createElement('section');own.hidden=true;f.doc.body.append(own);
 await f.host.__MieMieHub.extensions.provide({id:'test.independent',name:'Independent',version:'1.0.0',schemaVersion:1,apiVersion:2,contributes:{launcher:{title:'Independent'}}},()=>({open(){opened++;own.hidden=false;}})).ready;
 await f.launch('test.independent');assert.equal(opened,1);assert.equal(own.hidden,false);assert.equal(own.dataset.surfaceState,undefined);assert.equal(own.parentElement,f.doc.body);
 const a=await surfaceProbe(f,'test.surface.a');await f.host.__MieMieHub.open();const motion=animationProbe(f,true);
 f.query('[data-hub-app="test.surface.a"]').click();await settle();assert.equal(a.panel.dataset.surfaceState,'opening');
 f.unmount();await motion.finish();assert.equal(a.panel.isConnected,false);assert.equal(f.query('#meeme-combined-menu'),null);assert.equal(own.isConnected,true);
});


test('legacy message surfaces switch with distinct extension origins',async t=>{
 const f=await fixture(t);let apiA,apiB;
 for(const [id,assign] of [['test.message.a',api=>apiA=api],['test.message.b',api=>apiB=api]]){
  await f.host.__MieMieHub.extensions.provide({id,name:id,version:'1.0.0',schemaVersion:1,apiVersion:2,contributes:{launcher:{title:id}}},api=>{assign(api);return {open(){return api.showMessage(id);}};}).ready;
 }
 await f.host.__MieMieHub.open();
 const panel=f.query('[data-hub-panel="message"]');panel.getBoundingClientRect=()=>({left:100,top:50,width:600,height:650});
 f.query('[data-hub-app="test.message.a"]').getBoundingClientRect=()=>({left:160,top:220,width:60,height:60});
 f.query('[data-hub-app="test.message.b"]').getBoundingClientRect=()=>({left:360,top:320,width:50,height:50});
 const motion=animationProbe(f);await apiA.showMessage('A');await settle();await apiB.showMessage('B');await settle();
 assert.equal(panel.querySelector('.mm-extension-message-text').textContent,'B');
 const flights=motion.calls.filter(c=>c.el===panel);assert.equal(flights.length,3);
 assert.match(flights[1].frames.at(-1).transform,/translate\(60px,170px\)/);
 assert.match(flights[2].frames[0].transform,/translate\(260px,270px\)/);
 await f.click('[data-hub-panel="message"] .mm-return');assert.equal(panel.hidden,true);
 assert.match(motion.calls.filter(c=>c.el===panel).at(-1).frames.at(-1).transform,/translate\(260px,270px\)/);
});

test('queued Surface requests from a detached session cannot open a replacement instance',async t=>{
 const f=await fixture(t),a=await surfaceProbe(f,'test.surface.a'),b=await surfaceProbe(f,'test.surface.b');await f.host.__MieMieHub.open();
 const motion=animationProbe(f,true),opening=a.open();await settle();
 const staleAPI=b.api,queued=b.open();
 await f.host.__MieMieHub.extensions.disable('test.surface.b');
 await f.host.__MieMieHub.extensions.enable('test.surface.b');
 const replacement=b.panel;assert.notEqual(b.api,staleAPI);
 await motion.finish();await opening;assert.equal((await queued).cancelled,true);assert.equal(replacement.hidden,true);assert.equal(a.panel.hidden,true);
 assert.equal(staleAPI.closePanel(),false);assert.equal(a.panel.hidden,true);
 const fresh=b.open();await motion.finish();await fresh;assert.equal(replacement.hidden,false);assert.equal(a.panel.hidden,true);
});

test('Surface morph hands icon art to an opaque clipped window and back, cleaning up on interruption',async t=>{
 const f=await fixture(t),a=await surfaceProbe(f,'test.surface.morph');await f.host.__MieMieHub.open();
 const button=f.query('[data-hub-app="test.surface.morph"]');button.getBoundingClientRect=()=>({left:160,top:220,width:60,height:60});
 const image=f.doc.createElement('img');image.src='https://example.com/icon.png';button.querySelector('span').replaceChildren(image);
 const motion=animationProbe(f,true),opening=a.open();await settle();
 const face=a.panel.querySelector('[data-surface-face]');assert.ok(face);assert.equal(face.getAttribute('aria-hidden'),'true');assert.equal(face.inert,true);
 assert.equal(face.querySelector('img').src,image.src);assert.equal(button.style.visibility,'hidden');assert.equal(a.panel.style.overflow,'hidden');
 const flight=motion.calls.find(c=>c.el===a.panel);assert.equal(flight.frames[0].opacity,1);assert.equal(flight.frames[0].clipPath,'inset(0 round 50%)');
 const artFlight=motion.calls.find(c=>c.el===face);assert.equal(artFlight.frames[0].opacity,1);assert.equal(artFlight.frames.at(-1).opacity,0);
 await motion.finish();await opening;assert.equal(a.panel.querySelector('[data-surface-face]'),null);assert.equal(button.style.visibility,'');assert.equal(a.panel.style.overflow,'');
 const closing=a.close();await settle();const closeFace=a.panel.querySelector('[data-surface-face]');assert.ok(closeFace);
 const reverse=motion.calls.find(c=>c.el===closeFace);assert.equal(reverse.frames[0].opacity,0);assert.equal(reverse.frames.at(-1).opacity,1);
 const closeFlight=motion.calls.filter(c=>c.el===a.panel).at(-1);assert.equal(closeFlight.frames.at(-1).opacity,1);assert.equal(closeFlight.frames.at(-1).clipPath,'inset(0 round 50%)');
 await f.host.__MieMieHub.extensions.disable('test.surface.morph');await motion.finish();await closing;
 assert.equal(closeFace.isConnected,false);assert.equal(button.style.visibility,'');assert.equal(f.doc.querySelector('[data-surface-face]'),null);assert.equal(f.query('#meeme-combined-menu').inert,false);
});

test('viewport change finishes in-flight Surface at current geometry without a stuck overlay',async t=>{
 const f=await fixture(t),a=await surfaceProbe(f,'test.surface.resize');await f.host.__MieMieHub.open();
 const scroll=f.query('.mm-honeycomb-scroll');scroll.scrollTop=180;
 const button=f.query('[data-hub-app="test.surface.resize"]');button.getBoundingClientRect=()=>({left:160,top:220,width:60,height:60});
 const motion=animationProbe(f,true),opening=a.open();await settle();
 assert.equal(a.panel.dataset.surfaceState,'opening');assert.ok(a.panel.querySelector('[data-surface-face]'));
 Object.assign(f.host.visualViewport,{width:390,height:700});f.host.visualViewport.dispatchEvent(new f.host.Event('resize'));
 await opening;assert.equal(a.panel.dataset.surfaceState,'open');assert.equal(a.panel.inert,false);assert.equal(a.panel.style.width,'366px');
 assert.equal(a.panel.querySelector('[data-surface-face]'),null);assert.equal(button.style.visibility,'');
 const closing=a.close();await settle();assert.equal(a.panel.dataset.surfaceState,'closing');
 Object.assign(f.host.visualViewport,{width:700,height:390});f.host.dispatchEvent(new f.host.Event('orientationchange'));
 await closing;assert.equal(a.panel.hidden,true);assert.equal(a.panel.dataset.surfaceState,'closed');assert.equal(a.panel.style.width,'600px');
 assert.equal(scroll.scrollTop,180);assert.equal(f.query('#meeme-combined-menu').inert,false);
 assert.equal(f.doc.querySelector('[data-surface-face]'),null);assert.equal(a.deactivations,0);await motion.finish();
});

test('revocation during opening and Hub disposal during closing release Surface state and icon faces',async t=>{
 const f=await fixture(t),a=await surfaceProbe(f,'test.surface.abort');await f.host.__MieMieHub.open();
 let button=f.query('[data-hub-app="test.surface.abort"]');button.getBoundingClientRect=()=>({left:160,top:220,width:60,height:60});
 const motion=animationProbe(f,true),opening=a.open();await settle();
 await f.host.__MieMieHub.extensions.disable('test.surface.abort');assert.equal((await opening).cancelled,true);
 assert.equal(a.panel.isConnected,false);assert.equal(f.doc.querySelector('[data-surface-face]'),null);assert.equal(button.style.visibility,'');
 assert.equal(f.query('#meeme-combined-menu').inert,false);
 await f.host.__MieMieHub.extensions.enable('test.surface.abort');button=f.query('[data-hub-app="test.surface.abort"]');button.getBoundingClientRect=()=>({left:160,top:220,width:60,height:60});
 const again=a.open();await motion.finish();await again;
 const closing=a.close();await settle();assert.equal(a.panel.dataset.surfaceState,'closing');
 const disposed=f.host.__MieMieHub.whenDisposed;
 f.unmount();assert.equal(f.doc.querySelector('[data-surface-face]'),null);
 assert.equal(f.query('#meeme-combined-menu'),null);assert.equal(button.style.visibility,'');
 await closing;await disposed;assert.equal(a.panel.isConnected,false);await motion.finish();
});

test('full Hub reopen recenters while an Extension round trip preserves the scrolled position',async t=>{
 const f=await fixture(t),a=await surfaceProbe(f,'test.recenter');await f.host.__MieMieHub.open();
 const scroll=f.query('.mm-honeycomb-scroll'),center=scroll.scrollTop;scroll.scrollTop=center+125;
 await f.click('[data-hub-app="test.recenter"]');await a.close();assert.equal(scroll.scrollTop,center+125);
 await f.click('.ts-orb');assert.equal(f.query('#meeme-combined-menu').hidden,true);
 await f.host.__MieMieHub.open();assert.equal(scroll.scrollTop,center);
});
test('registered external stacking roots sit above the blur layer and restore on close or revoke',async t=>{
 const f=await fixture(t),a=await surfaceProbe(f,'test.layers');
 const app=f.doc.createElement('div');app.style.cssText='position:fixed;z-index:10000';f.doc.documentElement.append(app);app.append(a.panel);
 const previous=app.getAttribute('style'),shell=f.query('#miemie-hub-shell');
 await f.launch('test.layers');assert.ok(Number(f.host.getComputedStyle(app).zIndex)>Number(f.host.getComputedStyle(shell).zIndex));
 for(let node=a.panel;node;node=node.parentElement)assert.ok(!f.host.getComputedStyle(node).filter?.includes('blur('));
 await a.close();assert.equal(app.getAttribute('style'),previous);
 await a.open();await a.lease.release();assert.equal(app.getAttribute('style'),previous);
 for(const id of ['settings','extension-center','miemie.timeline']){
  await f.launch(id);const panel=id==='miemie.timeline'?f.query('.ts-panel'):f.query('[data-hub-panel="'+id+'"]');
  for(let node=panel;node;node=node.parentElement)assert.ok(!f.host.getComputedStyle(node).filter?.includes('blur('));
  if(id==='miemie.timeline')assert.ok(Number(f.host.getComputedStyle(f.query('#miemie-timeline-extension')).zIndex)>Number(f.host.getComputedStyle(shell).zIndex));
  panel.querySelector('.mm-return').click();await settle();
 }
});
test('Timeline historical center icon lands in header after morph; resize cancels the landing',async t=>{
 const f=await fixture(t);await f.host.__MieMieHub.open();const panel=f.query('.ts-panel'),icon=panel.querySelector('[data-tool-icon]');
 panel.getBoundingClientRect=()=>({left:100,top:40,width:600,height:650});icon.getBoundingClientRect=()=>({left:116,top:54,width:52,height:52});
 const rect=f.host.Element.prototype.getBoundingClientRect;f.host.Element.prototype.getBoundingClientRect=function(){return this.hasAttribute('data-surface-hero')?{left:326,top:291,width:148,height:148}:rect.call(this);};
 const motion=animationProbe(f);await f.launch('miemie.timeline');
 const hero=motion.calls.find(c=>c.el.hasAttribute('data-surface-hero'));assert.ok(hero);assert.equal(hero.options.duration,760);assert.equal(hero.frames[1].offset,.16);assert.match(hero.frames.at(-1).transform,/translate\(-258px,-285px\) scale\(/);
 assert.equal(f.query('[data-surface-hero]'),null);assert.equal(icon.style.visibility,'');
 panel.querySelector('.mm-return').click();await settle();
 const held=animationProbe(f,true);f.query('[data-hub-app="miemie.timeline"]').click();await settle();f.host.visualViewport.dispatchEvent(new f.host.Event('resize'));await held.finish();
 assert.equal(f.query('[data-surface-hero]'),null);assert.equal(panel.dataset.surfaceState,'open');assert.equal(icon.style.visibility,'');
});
for(const exit of ['button','escape'])test('built Hub '+exit+' backgrounds committed installation and only explicit cancellation aborts it',async t=>{
 const f=await fixture(t,undefined,true);await f.launch('extension-center');
 for(let i=0;i<50&&!f.query('[data-action="pending-fixture:install"]');i++)await settle();
 await f.click('[data-action="pending-fixture:install"]');
 for(let i=0;i<50&&!f.getInstallSignal();i++)await settle();assert.ok(f.getInstallSignal());
 const panel=f.query('[data-hub-panel="extension-center"]'),toast=panel.querySelector('[data-install-progress]');
 assert.equal(toast.parentElement,panel);assert.equal(toast.nextElementSibling,panel.querySelector(':scope > footer.mm-hub-capsule-wrap'));
 if(exit==='button')panel.querySelector('.mm-return').click();else f.doc.dispatchEvent(new f.host.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
 const signal=f.getInstallSignal();
 assert.equal(signal.aborted,false);assert.equal(toast.hidden,true);await settle();
 assert.equal(f.query('.mm-notice-root').dataset.mode,'progress');
 await f.launch('extension-center');assert.equal(toast.hidden,false);
 assert.equal(f.query('.mm-notice-root').dataset.mode,'idle');
 toast.querySelector('[data-cancel-install]').click();await settle();
 assert.equal(signal.aborted,true);assert.equal(toast.hidden,true);
});


test('description Escape closes only its dialog in the complete built Hub and disposal removes the modal',async t=>{
 const f=await fixture(t,undefined,true);
 f.host.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 f.host.HTMLDialogElement.prototype.close=function(){this.open=false;};
 await f.launch('extension-center');await f.click('.mm-catalog-row-open');
 const panel=f.query('[data-hub-panel="extension-center"]');assert.equal(panel.hidden,false);assert.ok(f.query('dialog[open]'));
 f.query('.mm-description-full').dispatchEvent(new f.host.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));await settle();
 assert.equal(f.query('dialog'),null);assert.equal(panel.hidden,false);assert.equal(f.doc.activeElement,f.query('.mm-catalog-row-open'));
 await f.click('.mm-catalog-row-open');f.unmount();assert.equal(f.query('dialog'),null);
 assert.equal(f.listeners.filter(x=>x.type==='keydown').length,0);
});

function escape(f,{repeat=false,target=f.doc.activeElement,release=true,isComposing=false}={}){
 const e=new f.host.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true,composed:true,repeat,isComposing});
 target.dispatchEvent(e);if(release)f.doc.dispatchEvent(new f.host.KeyboardEvent('keyup',{key:'Escape',bubbles:true}));return e;
}
async function backFixture(f,options){const probe=createBackFixture(f.doc,options);const lease=f.host.__MieMieHub.extensions.provide(probe.manifest,probe.factory);await lease.ready;await f.launch(probe.manifest.id);return {probe,lease};}
function nativeDialogStub(f){f.host.HTMLDialogElement.prototype.showModal=function(){this.open=true;};f.host.HTMLDialogElement.prototype.close=function(){this.open=false;};}

test('optional Back consumes exactly one internal layer, then preserves the original honeycomb close',async t=>{
 const f=await fixture(t),{probe}=await backFixture(f);const scroll=f.query('.mm-honeycomb-scroll');scroll.scrollTop=174;
 for(let remaining=2;remaining>=0;remaining--){assert.equal(escape(f).defaultPrevented,true);await settle();assert.equal(probe.remaining,remaining);assert.equal(probe.panel.hidden,false);}
 escape(f);await settle();assert.equal(probe.panel.hidden,true);assert.equal(probe.calls,4);assert.equal(probe.factories,1);
 assert.equal(f.query('#meeme-combined-menu').hidden,false);assert.equal(f.doc.activeElement?.dataset.hubApp,probe.manifest.id);
 await probe.open();await probe.close();assert.equal(probe.calls,4,'Explicit Close never delegates');
 assert.equal(f.host.__MieMieHub.extensions.requestBack,undefined);assert.equal(f.host.__MieMieHub.back,undefined);
});
test('an authored ARIA dialog in an API2 Surface still delegates Escape to its Back handler',async t=>{
 const f=await fixture(t),{probe}=await backFixture(f,{layers:1});
 const layer=probe.panel.lastElementChild;
 layer.setAttribute('role','dialog');layer.setAttribute('aria-modal','true');layer.tabIndex=-1;layer.focus();
 const event=escape(f);
 assert.deepEqual([event.defaultPrevented,probe.calls,probe.remaining,probe.panel.hidden],[true,1,0,false]);
});
test('one held Escape cannot drain layers or subsequently close the returned Launcher; blur and independent presses recover',async t=>{
 const f=await fixture(t),{probe}=await backFixture(f,{layers:1});
 escape(f,{release:false});for(let i=0;i<5;i++)escape(f,{repeat:true,release:false});assert.equal(probe.calls,1);assert.equal(probe.panel.hidden,false);
 f.host.dispatchEvent(new f.host.Event('blur'));escape(f,{release:false});await settle();assert.equal(probe.panel.hidden,true);
 escape(f,{repeat:true,release:false});await settle();assert.equal(f.query('#meeme-combined-menu').hidden,false);
 f.doc.dispatchEvent(new f.host.KeyboardEvent('keyup',{key:'Escape'}));escape(f);await settle();assert.equal(f.query('#meeme-combined-menu').hidden,true);
});
test('Back skips IME and already consumed input and blocks repeat even when first keydown was not observed',async t=>{
 const f=await fixture(t),{probe}=await backFixture(f);
 assert.equal(escape(f,{isComposing:true}).defaultPrevented,false);escape(f,{repeat:true});assert.equal(probe.calls,0);
 const before=e=>{if(e.key==='Escape')e.preventDefault();};f.host.addEventListener('keydown',before,true);escape(f);f.host.removeEventListener('keydown',before,true);
 assert.equal(probe.calls,0);escape(f);assert.equal(probe.calls,1);
});
test('API 2 fixture without optional Back retains capture, repeat, close, reopening and lifecycle',async t=>{
 const f=await fixture(t),a=await surfaceProbe(f,'test.legacy.back');let targetCalls=0;
 a.panel.addEventListener('keydown',()=>targetCalls++);await f.launch('test.legacy.back');
 escape(f,{repeat:true,target:a.panel});await settle();assert.equal(a.panel.hidden,true);assert.equal(targetCalls,0);
 await f.launch('test.legacy.back');await a.close();assert.equal(a.deactivations,0);
 await f.host.__MieMieHub.extensions.disable('test.legacy.back');await f.host.__MieMieHub.extensions.enable('test.legacy.back');
 await f.launch('test.legacy.back');escape(f);await settle();assert.equal(a.panel.hidden,true);
 await f.host.__MieMieHub.extensions.uninstall('test.legacy.back');assert.equal(f.host.__MieMieHub.extensions.get('test.legacy.back'),null);
});
for(const [name,handler]of [['throw',()=>{throw Error('fixture draft');}],['promise',()=>Promise.reject(Error('async draft'))],['invalid',()=>undefined]])test('Back '+name+' preserves draft and offers safe recovery without trapping explicit close',async t=>{
 const f=await fixture(t);nativeDialogStub(f);const a=await surfaceProbe(f,'test.back.fault');let calls=0;
 a.api.registerBackHandler(()=>{calls++;return handler();});await f.launch('test.back.fault');escape(f);await settle();
 assert.equal(a.panel.hidden,false);assert.equal(f.host.__MieMieHub.extensions.get('test.back.fault').enabled,true);
 let dialog=f.query('[data-back-recovery]');assert.ok(dialog?.open);assert.match(dialog.textContent,/未保存/);
 escape(f);await settle();assert.equal(f.query('[data-back-recovery]'),null);assert.equal(calls,1);assert.equal(a.panel.hidden,false);
 escape(f);await settle();dialog=f.query('[data-back-recovery]');[...dialog.querySelectorAll('button')].find(b=>b.textContent==='关闭当前界面').click();await settle();
 assert.equal(a.panel.hidden,true);assert.equal(calls,2);assert.equal(f.query('[data-back-recovery]'),null);
 const b=await surfaceProbe(f,'test.back.other');await f.launch('test.back.other');escape(f);await settle();assert.equal(b.panel.hidden,true);
});
test('fault recovery retry can succeed and stale recovery cannot close the next Surface',async t=>{
 const f=await fixture(t);nativeDialogStub(f);const a=await surfaceProbe(f,'test.back.retry'),b=await surfaceProbe(f,'test.back.next');let fail=true;
 a.api.registerBackHandler(()=>{if(fail)throw Error('retry');return false;});await f.launch('test.back.retry');escape(f);await settle();
 const stale=f.query('[data-back-recovery] button:last-child');await b.open();stale.click();await settle();assert.equal(b.panel.hidden,false);
 await a.open();escape(f);await settle();fail=false;f.query('[data-back-recovery] button:nth-child(2)').click();await settle();assert.equal(a.panel.hidden,true);
});
test('Surface transition guard and request validity reuse existing queue across close/reopen and revoke',async t=>{
 const f=await fixture(t),{probe,lease}=await backFixture(f,{layers:8});escape(f);const oldRequest=probe.request;
 await probe.close();await probe.open();assert.equal(oldRequest.isCurrent(),false);
 const motion=animationProbe(f,true);const closing=probe.close();escape(f);assert.equal(probe.calls,1);await motion.finish();await closing;
 const opening=probe.open();await settle();escape(f);assert.equal(probe.calls,1);await motion.finish();await opening;
 escape(f);assert.equal(probe.calls,2);const current=probe.request;const release=lease.release();assert.equal(current.isCurrent(),false);assert.equal(probe.api.registerBackHandler(()=>false),false);await release;
 const {probe:replacement}=await backFixture(f,{id:probe.manifest.id,layers:1});assert.equal(current.isCurrent(),false);await motion.finish();escape(f);assert.equal(replacement.calls,1);
});
test('handlers dispatch by current owner, including body portals and closed Shadow DOM, without DOM ancestry inference',async t=>{
 const f=await fixture(t),{probe:a}=await backFixture(f,{id:'test.back.a'}),{probe:b}=await backFixture(f,{id:'test.back.b'});
 const portal=f.doc.createElement('button');f.doc.body.append(portal);escape(f,{target:portal});assert.equal(a.calls,0);assert.equal(b.calls,1);
 const container=f.doc.createElement('div');f.doc.body.append(container);const shadow=container.attachShadow({mode:'closed'}),button=f.doc.createElement('button');shadow.append(button);
 let local=0;button.addEventListener('keydown',()=>local++);escape(f,{target:button});assert.equal(b.calls,2);assert.equal(local,0);
});
test('handler switching Surface and returning false cannot close the destination; direct bridge and Orb bypass Back',async t=>{
 const f=await fixture(t),a=await surfaceProbe(f,'test.back.switch'),b=await surfaceProbe(f,'test.back.destination');let calls=0;
 a.api.registerBackHandler(()=>{calls++;void b.open();return false;});await f.launch('test.back.switch');escape(f);await settle();assert.equal(b.panel.hidden,false);
 await a.open();await f.host.__meemeCombinedUI.back();assert.equal(a.panel.hidden,true);assert.equal(calls,1);
 await a.open();await f.click('.ts-orb');assert.equal(a.panel.hidden,true);assert.equal(f.query('#meeme-combined-menu').hidden,true);assert.equal(calls,1);
});
test('source release and Hub disposal invalidate requests and remove the sole input listeners',async t=>{
 const f=await fixture(t),{probe}=await backFixture(f);escape(f);const request=probe.request;
 const counts=()=>['keydown','keyup','blur'].map(type=>f.listeners.filter(x=>x.type===type).length);const before=counts();
 for(let i=0;i<3;i++){await probe.close();await probe.open();}assert.deepEqual(counts(),before);
 f.unmount();await settle();assert.equal(request.isCurrent(),false);assert.equal(probe.api.registerBackHandler(()=>true),false);assert.deepEqual(counts(),[0,0,0]);
});
test('System description consumes repeats, native cancel and Back without window Escape capture',async t=>{
 const f=await fixture(t,undefined,true);nativeDialogStub(f);await f.launch('extension-center');await f.click('.mm-catalog-row-open');
 const panel=f.query('[data-hub-panel="extension-center"]');escape(f,{release:false});escape(f,{repeat:true,release:false});await settle();assert.equal(panel.hidden,false);assert.equal(f.query('dialog'),null);
 await f.click('.mm-catalog-row-open');const dialog=f.query('dialog');dialog.dispatchEvent(new f.host.Event('cancel',{cancelable:true}));assert.equal(f.query('dialog'),null);assert.equal(panel.hidden,false);
 await f.click('.mm-catalog-row-open');panel.querySelector('.mm-return').click();await settle();assert.equal(f.query('dialog'),null);assert.equal(panel.hidden,false);
 panel.querySelector('.mm-return').click();await settle();assert.equal(panel.hidden,true);
});

// Recorded Safari: compositionend then Escape keydown false/229.
test('Safari IME keyCode229 never dispatches coordinated Surface Back',async t=>{
 const f=await fixture(t),{probe}=await backFixture(f);
 const e=new f.host.KeyboardEvent('keydown',{key:'Escape',keyCode:229,isComposing:false,bubbles:true,cancelable:true});
 probe.panel.dispatchEvent(e);await settle();assert.equal(probe.calls,0);assert.equal(probe.panel.hidden,false);assert.equal(e.defaultPrevented,false);
 escape(f);assert.equal(probe.calls,1);
});

test('built Hub aborts a standalone compatibility preview on departure without creating a notification', async t=>{
 const f=await fixture(t,undefined,true);await f.launch('extension-center');
 const input=f.query('.mm-catalog-search input');input.value='https://github.com/DevelopmentFixture/Example';
 input.dispatchEvent(new f.host.Event('input',{bubbles:true}));
 await f.click('[data-action="github:preview"]');
 const signal=f.getInstallSignal();assert.ok(signal);assert.equal(signal.aborted,false);
 f.query('[data-hub-panel="extension-center"] .mm-return').click();await settle();
 assert.equal(signal.aborted,true);assert.equal(f.query('.mm-notice-root').dataset.mode,'idle');
 assert.equal(f.query('[data-package-preview]'),null);
});

test('built Hub API2 source renders custom content and precise task navigation without executing actions',async t=>{
 const f=await fixture(t);let runs=0;
 const hub=f.host.__MieMieHub;
 const registration=hub.extensions.provide({schemaVersion:1,apiVersion:2,id:'fixture.notice',name:'Fixture notices',version:'1.0.0'},api=>({activate(){
   const source=api.registerNotifications({accent:'#9600ff'});
   source.upsertPanel('state',{renderExpanded(_entry,doc){const table=doc.createElement('table');table.insertRow().insertCell().textContent='Custom status';return table;}});
   source.upsertTask('target',{title:'Target operation',progress:.4,actions:[{label:'Print target',run:()=>runs++}]});
 }}));
 assert.equal((await registration.ready).ok,true);
 const root=f.query('.mm-notice-root');assert.equal(root.dataset.mode,'progress');
 const compact=[...root.querySelectorAll('button')].find(button=>button.getAttribute('aria-label')?.startsWith('Target operation'));
 assert.ok(compact);compact.click();await settle();
 assert.equal(root.dataset.mode,'expanded');assert.equal(runs,0);
 const tables=[...root.querySelectorAll('.mm-notice-custom')].map(node=>node.shadowRoot.querySelector('table')).filter(Boolean);
 assert.equal(tables[0]?.textContent,'Custom status');
 assert.match(f.doc.activeElement?.getAttribute('aria-label') || '',/Target operation/);
 const action=[...root.querySelectorAll('button')].find(button=>button.textContent==='Print target');
 action.click();await settle();assert.equal(runs,1);
 await registration.release();assert.equal(root.querySelector('.mm-notice-custom'),null);
});

test('notification root remains in the native layer and yields input during Hub foreground', async t=>{
 const f=await fixture(t);
 const root=f.query('.mm-notice-root');
 assert.equal(root.parentElement,f.doc.body);
 await f.host.__MieMieHub.open();
 assert.equal(root.parentElement,f.doc.body);
 assert.equal(root.hasAttribute('inert'),true);
 assert.equal(root.getAttribute('aria-hidden'),'true');
 await f.host.__meemeCombinedUI.toggle();
 assert.equal(root.parentElement,f.doc.body);
 assert.equal(f.query('.mm-notice-root'),root);
 assert.equal(root.hasAttribute('inert'),false);
 assert.equal(root.hasAttribute('aria-hidden'),false);
});
