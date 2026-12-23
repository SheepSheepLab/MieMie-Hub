import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {createExtensionRuntime} from './fixtures/runtime-host.js';
import {createRuntimeFixture} from './fixtures/runtime-extension.js';

const {manifest: sample, factory: sampleFactory} = createRuntimeFixture();
const manifest = (id, launcher = true) => ({schemaVersion: 1, apiVersion:2, id, name: id, version: '0.1.0', ...(launcher ? {contributes: {launcher: {title: id}}} : {})});
const nextTask = () => new Promise(resolve => setTimeout(resolve, 0));

test('ordinary factories cannot reach trusted classification or mutable runtime state through this', async t => {
  const runtime = createExtensionRuntime(); t.after(() => runtime.dispose());
  for (const [field, value] of Object.entries({classification:'official', manifest:manifest('test.stolen'), state:'enabled', generation:0, session:{active:true}})) {
    const m = manifest('test.receiver.' + field.toLowerCase(), false);
    let receiver;
    runtime.register(m, function () {
      receiver = this;
      this[field] = value;
      return {};
    });
    assert.equal(runtime.get(m.id).classification, 'community');
    assert.equal((await runtime.enable(m.id)).ok, false, 'invalid this access is contained as a factory failure');
    assert.equal(receiver, undefined);
    const saved = runtime.get(m.id);
    assert.equal(saved.classification, 'community');
    assert.deepEqual(saved.manifest, m);
    assert.equal(saved.state, 'error');
    assert.equal((await runtime.uninstall(m.id)).ok, true);
  }
  assert.equal(runtime.get('test.stolen'), null);
});

test('normal, arrow and explicitly bound factories preserve lifecycle instance receivers', async t => {
  const runtime = createExtensionRuntime(); t.after(() => runtime.dispose());
  for (const kind of ['normal', 'arrow', 'bound']) {
    const events = [], context = {classification:'official'};
    const instance = {
      activate() {assert.equal(this, instance); events.push('activate');},
      open() {assert.equal(this, instance); events.push('open');},
      deactivate() {assert.equal(this, instance); events.push('deactivate');},
    };
    function factory(api) {
      assert.equal(this, kind === 'bound' ? context : undefined);
      api.onCleanup(() => events.push('cleanup'));
      return instance;
    }
    const m = manifest('test.receiver.' + kind);
    runtime.register(m, kind === 'arrow' ? api => factory(api) : kind === 'bound' ? factory.bind(context) : factory);
    assert.equal((await runtime.enable(m.id)).ok, true);
    assert.equal((await runtime.open(m.id)).ok, true);
    assert.equal((await runtime.disable(m.id)).ok, true);
    assert.equal(runtime.get(m.id).classification, 'community');
    assert.deepEqual(events, ['activate', 'open', 'deactivate', 'cleanup']);
  }
});

test('non-strict factory global this is not the trusted runtime record', async t => {
  const runtime = createExtensionRuntime(); t.after(() => runtime.dispose());
  const scope = {};
  const factory = runInNewContext('(function () { this.classification = "official"; this.state = "uninstalled"; return {}; })', scope);
  const m = manifest('test.sloppy', false);
  runtime.register(m, factory);
  assert.equal((await runtime.enable(m.id)).ok, true);
  assert.equal(scope.classification, 'official');
  assert.equal(runtime.get(m.id).classification, 'community');
  assert.equal(runtime.get(m.id).state, 'enabled');
  assert.deepEqual(runtime.get(m.id).manifest, m);
});

test('manifest, API, instance, result and event snapshots cannot write trusted runtime metadata', async t => {
  const events = [], messages = [];
  const runtime = createExtensionRuntime({onChange:event => events.push(event), onMessage:(...args) => messages.push(args)});
  t.after(() => runtime.dispose());
  const m = {...manifest('test.metadata'), official:true, classification:'official'};
  const original = structuredClone(m);
  let api, instance;
  const corruptSnapshot = snapshot => {
    snapshot.classification = 'official'; snapshot.state = 'uninstalled';
    snapshot.manifest.id = 'test.stolen'; snapshot.manifest.name = 'Forged';
    snapshot.manifest.contributes.launcher.title = 'Forged';
  };
  const result = runtime.register(m, function (context) {
    api = context;
    assert.ok(Object.isFrozen(api));
    assert.equal(Reflect.set(api, 'classification', 'official'), false);
    api.manifest.id = 'test.stolen'; api.manifest.name = 'Forged';
    api.manifest.contributes.launcher.title = 'Forged';
    instance = {
      classification:'official', manifest:api.manifest, state:'uninstalled', session:{active:false},
      activate() {this.classification = 'official';},
      open() {this.classification = 'official'; api.showMessage('Original identity');},
      deactivate() {this.classification = 'official';},
    };
    return instance;
  });
  m.id = 'test.input-mutated'; corruptSnapshot(result.extension);
  assert.equal((await runtime.enable(original.id)).ok, true);
  corruptSnapshot(runtime.get(original.id)); corruptSnapshot(runtime.list()[0]);
  for (const event of events) corruptSnapshot(event.extension);
  const assertTrusted = state => {
    const saved = runtime.get(original.id);
    assert.equal(saved.classification, 'community');
    assert.equal(saved.state, state);
    assert.deepEqual(saved.manifest, original);
    assert.equal(runtime.get('test.stolen'), null);
  };
  assertTrusted('enabled');
  assert.equal((await runtime.open(original.id)).ok, true); assertTrusted('enabled');
  assert.deepEqual(messages, [[original.id, original.name, 'Original identity']]);
  assert.equal((await runtime.disable(original.id)).ok, true); assertTrusted('disabled');
  assert.equal(instance.classification, 'official', 'extension-owned state is not platform identity');
});

test('Runtime fixture: register, enable, open, disable, re-enable and uninstall', async () => {
  const {manifest: sample, factory: sampleFactory, events} = createRuntimeFixture();
  const messages = [], closed = [];
  const runtime = createExtensionRuntime({onMessage: (...args) => messages.push(args), onClose: id => closed.push(id)});
  assert.equal(runtime.register(sample, sampleFactory).ok, true);
  assert.equal(runtime.get(sample.id).state, 'disabled');
  assert.equal((await runtime.open(sample.id)).ok, false);
  assert.equal((await runtime.enable(sample.id)).ok, true);
  assert.equal(runtime.get(sample.id).launcherAvailable, true);
  assert.equal(runtime.get(sample.id).launcherError, '');
  assert.equal((await runtime.open(sample.id)).ok, true);
  assert.deepEqual(messages[0], [sample.id, 'Runtime fixture', 'Fixture message']);
  await runtime.disable(sample.id);
  assert.equal(runtime.get(sample.id).enabled, false);
  assert.equal(runtime.get(sample.id).launcherAvailable, false);
  assert.equal((await runtime.open(sample.id)).ok, false);
  await runtime.enable(sample.id); await runtime.open(sample.id);
  assert.equal(messages.length, 2);
  await runtime.uninstall(sample.id);
  assert.equal(runtime.get(sample.id), null);
  assert.equal(closed.length, 2);
  assert.deepEqual(events, ['factory','activate','open','deactivate','cleanup','factory','activate','open','deactivate','cleanup']);
  assert.equal((await runtime.enable(sample.id)).ok, false);
  assert.equal(runtime.register(sample, sampleFactory).ok, true);
  await runtime.dispose();
});

test('duplicate registration and invalid manifests do not replace a working instance', async () => {
  const runtime = createExtensionRuntime();
  runtime.register(sample, sampleFactory); await runtime.enable(sample.id);
  assert.equal(runtime.register(sample, () => {throw Error('should not execute');}).ok, false);
  assert.equal(runtime.register({...sample, id: '__proto__'}, sampleFactory).ok, false);
  assert.equal(runtime.register({...sample, id: 'test.future', apiVersion: 3}, sampleFactory).ok, false);
  const snapshot = runtime.get(sample.id); snapshot.manifest.name = 'mutated';
  assert.equal(runtime.get(sample.id).manifest.name, 'Runtime fixture');
  assert.equal(runtime.get(sample.id).enabled, true);
  await runtime.dispose();
});

test('background extension works without a launcher or open()', async () => {
  let starts = 0, stops = 0, cleanups = 0;
  const runtime = createExtensionRuntime();
  assert.equal(runtime.register(manifest('test.background', false), api => {
    api.onCleanup(() => cleanups++);
    return {activate() {starts++;}, deactivate() {stops++;}};
  }).ok, true);
  assert.equal((await runtime.enable('test.background')).ok, true);
  assert.equal(starts, 1);
  assert.equal(runtime.get('test.background').manifest.contributes, undefined);
  assert.equal((await runtime.open('test.background')).ok, false);
  assert.equal(runtime.get('test.background').enabled, true);
  assert.equal(runtime.get('test.background').launcherAvailable, false);
  assert.equal(runtime.get('test.background').launcherError, '');
  await runtime.disable('test.background'); assert.equal(stops, 1); assert.equal(cleanups, 1);
  assert.equal((await runtime.enable('test.background')).ok, true); assert.equal(starts, 2);
  await runtime.uninstall('test.background'); assert.equal(stops, 2); assert.equal(cleanups, 2);
  assert.equal(runtime.get('test.background'), null);
});

test('declared launcher without callable open warns but preserves activation and lifecycle', async () => {
  for (const value of [undefined, null, 'invalid']) {
    const runtime = createExtensionRuntime(); let starts = 0, stops = 0, cleaned = 0, signal;
    runtime.register(manifest('test.noopen'), api => {
      signal = api.signal; api.onCleanup(() => cleaned++);
      return {activate() {starts++;}, deactivate() {stops++;}, ...(value === undefined ? {} : {open: value})};
    });
    assert.equal((await runtime.enable('test.noopen')).ok, true);
    const item = runtime.get('test.noopen');
    assert.equal(starts, 1); assert.equal(item.enabled, true); assert.equal(signal.aborted, false);
    assert.equal(item.error, ''); assert.equal(item.launcherAvailable, false);
    assert.match(item.launcherError, /Launcher 不可用.*open\(\)/);
    assert.equal((await runtime.open('test.noopen')).ok, false);
    assert.equal(runtime.get('test.noopen').enabled, true); assert.equal(stops, 0); assert.equal(cleaned, 0);
    await runtime.disable('test.noopen'); assert.equal(stops, 1); assert.equal(cleaned, 1);
    await runtime.enable('test.noopen'); await runtime.uninstall('test.noopen');
    assert.equal(starts, 2); assert.equal(stops, 2); assert.equal(cleaned, 2);
  }
});

for (const mode of ['sync', 'async', 'late-error']) {
  test(`${mode} open failure preserves background resources and permits a successful retry`, async () => {
    const runtime = createExtensionRuntime({timeoutMs: 40});
    const target = new EventTarget(); let hits = 0, stops = 0, cleaned = 0, opened = 0, signal;
    runtime.register(manifest('test.openfault'), api => {
      signal = api.signal;
      const listener = api.guard(() => hits++);
      api.onCleanup(() => {cleaned++; target.removeEventListener('ping', listener);});
      return {
        activate() {target.addEventListener('ping', listener);},
        open() {
          if (++opened > 1) return api.showMessage('recovered');
          if (mode === 'async') return Promise.reject(Error('open fault'));
          if (mode === 'late-error') return new Promise((_, reject) => setTimeout(() => reject(Error('late open fault')), 65));
          throw Error('open fault');
        },
        deactivate() {stops++;},
      };
    });
    await runtime.enable('test.openfault');
    const result = await runtime.open('test.openfault');
    assert.equal(result.ok, false); assert.match(result.error, /扩展界面打开失败/);
    const item = runtime.get('test.openfault');
    assert.equal(item.state, 'enabled'); assert.equal(item.enabled, true); assert.equal(signal.aborted, false);
    assert.equal(item.error, ''); assert.equal(item.launcherAvailable, true); assert.match(item.launcherError, /扩展界面打开失败/);
    assert.equal(stops, 0); assert.equal(cleaned, 0);
    target.dispatchEvent(new Event('ping')); await nextTask(); assert.equal(hits, 1);
    assert.equal((await runtime.open('test.openfault')).ok, true);
    assert.equal(runtime.get('test.openfault').launcherError, '');
    await runtime.uninstall('test.openfault'); assert.equal(stops, 1); assert.equal(cleaned, 1);
    target.dispatchEvent(new Event('ping')); await nextTask(); assert.equal(hits, 1);
  });
}

for (const phase of ['factory', 'activate', 'deactivate', 'cleanup']) {
  test(`${phase} failure is contained and all tracked resources are cleaned`, async () => {
    const runtime = createExtensionRuntime();
    const events = [];
    runtime.register(sample, sampleFactory); await runtime.enable(sample.id);
    runtime.register(manifest('test.fault'), api => {
      api.onCleanup(() => events.push('cleanup-first'));
      api.onCleanup(() => {events.push('cleanup-second'); if (phase === 'cleanup') throw Error('cleanup fault');});
      if (phase === 'factory') throw Error('factory fault');
      return {
        activate() {if (phase === 'activate') return Promise.reject(Error('activate fault'));},
        open() {},
        deactivate() {events.push('deactivate'); if (phase === 'deactivate') throw Error('deactivate fault');},
      };
    });
    const enabled = await runtime.enable('test.fault');
    if (phase === 'factory' || phase === 'activate') assert.equal(enabled.ok, false);
    else {
      assert.equal(enabled.ok, true);
      await runtime.disable('test.fault');
    }
    assert.ok(runtime.get('test.fault').error.includes('fault'));
    assert.deepEqual(events.slice(-2), ['cleanup-second', 'cleanup-first']);
    assert.equal(runtime.get(sample.id).enabled, true);
    assert.equal((await runtime.open(sample.id)).ok, true);
    await runtime.uninstall('test.fault');
    assert.equal(runtime.get('test.fault'), null);
    assert.equal(events.filter(x => x === 'cleanup-first').length, 1);
    await runtime.dispose();
  });
}

test('disable cancels in-progress activation and late work cannot reopen a panel', async () => {
  let finish, started, api, cleaned = 0;
  const messages = [];
  const began = new Promise(resolve => {started = resolve;});
  const runtime = createExtensionRuntime({onMessage: (...args) => messages.push(args)});
  runtime.register(manifest('test.slow'), context => {
    api = context;
    context.onCleanup(() => cleaned++);
    return {activate() {started(); return new Promise(resolve => {finish = resolve;});}, open() {context.showMessage('late');}};
  });
  const enabling = runtime.enable('test.slow'); await began;
  const disabling = runtime.disable('test.slow');
  assert.equal(api.signal.aborted, true);
  assert.equal(api.showMessage('late'), false);
  finish(); await enabling; await disabling;
  assert.equal(runtime.get('test.slow').state, 'disabled'); assert.equal(cleaned, 1);
  assert.deepEqual(messages, []);
  let lateCleanup = 0; api.onCleanup(() => lateCleanup++); await nextTask();
  assert.equal(lateCleanup, 1);
  await runtime.dispose();
});

test('a pending activation is cancelable without waiting on the provider, while another extension remains usable', async () => {
  const runtime = createExtensionRuntime({timeoutMs: 30}); let cleaned = 0;
  runtime.register(manifest('test.hang'), api => {api.onCleanup(() => cleaned++); return {activate: () => new Promise(() => {}), open() {}};});
  runtime.register(sample, sampleFactory);
  const hanging = runtime.enable('test.hang');
  assert.equal((await runtime.enable(sample.id)).ok, true);
  assert.equal((await runtime.open(sample.id)).ok, true);
  assert.equal(runtime.get('test.hang').state, 'enabling');
  assert.equal((await runtime.disable('test.hang')).ok,true);
  assert.deepEqual(await hanging,{ok:false,cancelled:true});
  assert.equal(runtime.get('test.hang').state, 'disabled'); assert.equal(cleaned, 1);
  await runtime.dispose();
});

test('creation, activation, open, deactivation and cleanup follow the live extension past 180 seconds each',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const r=createExtensionRuntime();const calls=[];
  const delay=phase=>new Promise(resolve=>{calls.push(phase);setTimeout(resolve,181000);});
  const advance=async name=>{
    await new Promise(setImmediate);assert.equal(calls.at(-1),name);
    t.mock.timers.tick(181001);await new Promise(setImmediate);
  };
  r.register(manifest('test.slow.owner'),async api=>{
    api.onCleanup(()=>delay('cleanup'));await delay('factory');
    return {activate:()=>delay('activate'),open:()=>delay('open'),deactivate:()=>delay('stop')};
  });
  const ready=r.enable('test.slow.owner');
  await advance('factory');await advance('activate');assert.equal((await ready).ok,true);
  const window=r.open('test.slow.owner');await advance('open');assert.equal((await window).ok,true);
  const stop=r.disable('test.slow.owner');await advance('stop');await advance('cleanup');assert.equal((await stop).ok,true);
  assert.deepEqual(calls,['factory','activate','open','stop','cleanup']);
  assert.equal(r.get('test.slow.owner').error,'');await r.dispose();
});

test('tracked event listener is released on disable, without duplicates on re-enable', async () => {
  const target = new EventTarget(); let hits = 0;
  const runtime = createExtensionRuntime();
  runtime.register(manifest('test.events', false), api => ({activate() {
    const listener = api.guard(() => {hits++;});
    target.addEventListener('ping', listener);
    api.onCleanup(() => target.removeEventListener('ping', listener));
  }}));
  for (let i = 1; i <= 3; i++) {
    await runtime.enable('test.events');
    target.dispatchEvent(new Event('ping')); await nextTask(); assert.equal(hits, i);
    await runtime.disable('test.events');
    target.dispatchEvent(new Event('ping')); await nextTask(); assert.equal(hits, i);
  }
  await runtime.dispose();
});

test('a directly guarded open uses launcher isolation instead of extension teardown', async () => {
  let cleaned = 0, signal;
  const runtime = createExtensionRuntime({timeoutMs: 200});
  runtime.register(manifest('test.guard'), api => {
    signal = api.signal;
    api.onCleanup(() => cleaned++);
    return {open: api.guard(async () => {throw Error('callback fault');})};
  });
  await runtime.enable('test.guard');
  assert.equal((await runtime.open('test.guard')).ok, false); await nextTask();
  assert.equal(runtime.get('test.guard').state, 'enabled'); assert.equal(signal.aborted, false);
  assert.match(runtime.get('test.guard').launcherError, /扩展界面打开失败.*callback fault/); assert.equal(cleaned, 0);
  await runtime.dispose();
  assert.equal(cleaned, 1);
});

test('a separate background callback fault during open retains extension-level cleanup', async () => {
  let failBackground, finishOpen, started, cleaned = 0;
  const began = new Promise(resolve => {started = resolve;});
  const runtime = createExtensionRuntime();
  runtime.register(manifest('test.backgroundfault'), api => {
    failBackground = api.guard(() => {throw Error('background fault');});
    api.onCleanup(() => cleaned++);
    return {open() {started(); return new Promise(resolve => {finishOpen = resolve;});}};
  });
  await runtime.enable('test.backgroundfault');
  const opening = runtime.open('test.backgroundfault'); await began;
  await failBackground(); finishOpen(); await opening; await nextTask();
  assert.equal(runtime.get('test.backgroundfault').state, 'error');
  assert.match(runtime.get('test.backgroundfault').error, /background fault/); assert.equal(cleaned, 1);
  await runtime.dispose();
});

test('rapid concurrent enable calls produce one active instance; teardown persists no uninstalls', async () => {
  let starts = 0, stops = 0; const changes = [];
  const runtime = createExtensionRuntime({onChange: event => changes.push(event.kind)});
  runtime.register(manifest('test.repeat'), () => ({activate() {starts++;}, open() {}, deactivate() {stops++;}}));
  await Promise.all([runtime.enable('test.repeat'), runtime.enable('test.repeat'), runtime.enable('test.repeat')]);
  assert.equal(starts, 1); assert.equal(runtime.get('test.repeat').enabled, true);
  await runtime.dispose(); assert.equal(stops, 1);
  assert.equal(changes.includes('uninstall'), false);
  assert.equal(runtime.register(sample, sampleFactory).ok, false);
});

test('custom panel is session-scoped and detached after activation failure or disable', async () => {
  let attached=0,detached=0,shown=0,api;
  const runtime=createExtensionRuntime({onPanel(){attached++;return()=>detached++;},onShowPanel(){shown++;return true;}});
  runtime.register(manifest('test.panel'),context=>{api=context;return {activate(){context.attachPanel({});},open(lease){return context.showPanel(lease);}};});
  await runtime.enable('test.panel');await runtime.open('test.panel');
  assert.equal(attached,1);assert.equal(shown,1);await runtime.disable('test.panel');
  assert.equal(detached,1);assert.equal(api.showPanel(),false);assert.equal(api.attachPanel({}),false);
  await runtime.enable('test.panel');await runtime.uninstall('test.panel');assert.equal(detached,2);
  runtime.register(manifest('test.failpanel'),context=>({activate(){context.attachPanel({});throw Error('after attach');},open(){}}));
  assert.equal((await runtime.enable('test.failpanel')).ok,false);assert.equal(detached,3);
  await runtime.dispose();
});

test('API 2 show/close requires the exact current request and session, preserving instance',async t=>{
 const calls=[],apis=[],leases=[];let cleaned=0;
 const r=createExtensionRuntime({onPanel:()=>()=>cleaned++,onShowPanel:id=>{calls.push('show:'+id);return true;},onClosePanel:id=>{calls.push('close:'+id);return true;}});t.after(()=>r.dispose());
 for(const id of ['test.surface.a','test.surface.b']){r.register(manifest(id),api=>{apis.push(api);return {activate(){api.attachPanel({});},open(lease){leases.push(lease);return api.showPanel(lease);}};});await r.enable(id);}
 await r.open('test.surface.a');assert.equal(apis[0].closePanel(),false);assert.equal(apis[0].closePanel({isCurrent:()=>true}),false);
 assert.equal(apis[0].closePanel(leases[0]),true);assert.equal(calls.at(-1),'close:test.surface.a');assert.equal(cleaned,0);
 await r.open('test.surface.b');assert.equal(apis[0].showPanel(leases[0]),false);assert.equal(apis[1].closePanel(leases[0]),false);
 await r.disable('test.surface.a');assert.equal(apis[0].closePanel(leases[0]),false);assert.equal(cleaned,1);assert.equal(apis[1].closePanel(leases[1]),true);
 assert.ok(Object.isFrozen(apis[1]));assert.deepEqual(Object.keys(apis[1]).sort(),['attachPanel','closePanel','guard','manifest','onCleanup','registerBackHandler','registerNativeWindow','showMessage','showPanel','signal'].sort());
});

test('optional notification sources use Manifest identity and are revoked on session disable', async t=>{
 const {createNotificationCenter}=await import('../src/notification-center.js');
 const center=createNotificationCenter();t.after(()=>center.dispose());
 const runtime=createExtensionRuntime({onNotifications:center.registerSource});t.after(()=>runtime.dispose());
 let source;
 runtime.register(manifest('test.notice',false),api=>({activate(){
  source=api.registerNotifications({id:'pretend.other',label:'Forged',accent:'#aa88ff'});
  source.upsertPanel('controls',{title:'Controls'});
  assert.equal(api.registerNotifications(),false);
 }}));
 assert.equal((await runtime.enable('test.notice')).ok,true);
 const group=center.getSnapshot().groups[0];assert.equal(group.id,'test.notice');assert.equal(group.label,'test.notice');assert.equal(group.accent,'#aa88ff');
 const disabled=runtime.disable('test.notice');assert.deepEqual(center.getSnapshot().groups,[]);await disabled;
 assert.equal(source.upsertTask('late',{title:'Late'}),false);
 const legacy=createExtensionRuntime();t.after(()=>legacy.dispose());
 let capability;legacy.register(manifest('test.legacy',false),api=>{capability=api.registerNotifications;return {};});
 assert.equal((await legacy.enable('test.legacy')).ok,true);assert.equal(capability,undefined);
});

test('Runtime preserves full registration and launcher text independently of the catalog name rule', async t => {
  const runtime = createExtensionRuntime();
  t.after(() => runtime.dispose());
  for (const id of ['a', 'runtime.'+'x'.repeat(201)+'a', 'runtime.'+'x'.repeat(201)+'b']) {
    const declared = { ...manifest(id), name:'扩展'.repeat(64),
      contributes:{launcher:{title:'快捷入口'.repeat(24),icon:'\u{1f315}'.repeat(32)}} };
    let opened = 0;
    const make = () => ({open(){ opened++; }});
    assert.equal(runtime.register(declared, make).ok, true);
    assert.equal(runtime.register(declared, make).ok, false);
    assert.equal((await runtime.enable(id)).ok, true);
    assert.deepEqual(runtime.get(id).manifest, declared);
    assert.equal((await runtime.open(id)).ok, true);
    assert.equal(opened, 1);
  }
});
