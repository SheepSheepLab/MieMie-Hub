import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto, createHash} from 'node:crypto';
import {createHubSavedScriptReader} from '../src/hub-self-update.js';
import {createExtensionPackageManager, parseExtensionRepository, validateExtensionManifest, validateExtensionPackageMetadata,
  validateExtensionPackage, parseExtensionBuildIdentity, EXTENSION_PACKAGE_METADATA} from '../src/extension-packages.js';

// Deliberately inert development fixtures, never presented as community works.
const REPO = 'https://github.com/DevelopmentFixture/Example';
const API = 'https://api.github.com/repos/DevelopmentFixture/Example';
const ID = 'fixture.example';
const PACKAGE_ID = 'fixture-export-id';
const encode = value => new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value));
const hash = value => createHash('sha256').update(value).digest('hex');
const clone = value => structuredClone(value);
const code = expected => error => error?.code === expected;
const manifest = (version = '1.0.1', extra = {}) => ({schemaVersion: 1, apiVersion: 2, id: ID, name: 'Development Fixture', author: 'Test Data', version,
  description: 'Inert package test data', entry: 'extension.js', repository: REPO, license: 'GPL-3.0-or-later', ...extra});
const content = (version = '1.0.1', extra = {}) => '// MieMie-Extension-Build: ' + JSON.stringify({schemaVersion: 1, productId: ID, version, scriptId: PACKAGE_ID, repository: REPO, ...extra}) + '\n(() => { /* Development Fixture: never evaluated by manager tests */ })();';
const script = (version = '1.0.1', extra = {}) => ({type: 'script', enabled: true, name: 'My renamed script', id: 'installed-instance', content: content(version), info: 'My custom information',
  button: {enabled: true, buttons: [{name: 'My button', visible: true}]}, data: {settings: {keep: true}}, export_with: {data: false, button: true}, ...extra});
const other = () => script('1.0.1', {id: 'other-instance', content: 'void 0;'});
const folder = scripts => ({type: 'folder', enabled: true, name: 'User folder', id: 'folder-id', icon: 'folder', color: 'red', scripts});
function fixture(options = {}) {
  const version = options.version || '1.0.2';
  const packageScript = options.script || script(version, {id: PACKAGE_ID, data: {}});
  const bytes = options.bytes || encode(packageScript);
  const metadata = {schemaVersion: 1, format: 'tavern-helper-script', productId: ID, version, tag: 'v' + version, scriptId: PACKAGE_ID,
    manifest: manifest(version), asset: {name: 'Fixture-Extension-' + version + '.json', size: bytes.length, sha256: hash(bytes)}, contentSha256: hash(packageScript.content || ''), ...options.metadata};
  const metadataBytes = encode(metadata);
  const asset = (id, name, bytes) => ({id, name, size: bytes.length, state: 'uploaded', digest: 'sha256:' + hash(bytes), url: API + '/releases/assets/' + id, browser_download_url: REPO + '/releases/download/v' + version + '/' + name});
  const release = {id: 201, tag_name: 'v' + version, draft: false, prerelease: true, assets: [asset(301, metadata.asset.name, bytes), asset(302, EXTENSION_PACKAGE_METADATA, metadataBytes)], ...options.release};
  return {version, packageScript, bytes, metadata, metadataBytes, release};
}
function response(bytes, url, status = 200) {const value = new Response(bytes, {status}); Object.defineProperty(value, 'url', {value: url}); return value;}
function setup(t, f = fixture(), options = {}) {
  let trees = clone(options.trees || [script(), other()]), writes = 0, releaseReads = 0;
  const calls = [], backups = [];
  const baseRequest = async (url, init) => {
    calls.push({url, init});
    if (url === API) return response(encode(options.repoInfo || {private: false, full_name: 'DevelopmentFixture/Example'}), url);
    if (url.startsWith(API + '/releases?')) return response(encode(options.releases || [f.release]), url);
    if (url === API + '/releases/tags/v1.0.1') return response(encode(f.release), url);
    if (url === API + '/releases/201') {releaseReads++; return response(encode(options.releaseAt ? options.releaseAt(releaseReads, clone(f.release)) : f.release), url);}
    if (url === API + '/releases/assets/302') return response(options.metadataBytes || f.metadataBytes, options.redirect || url);
    if (url === API + '/releases/assets/301') {options.beforeDownload?.(); return response(options.bytes || f.bytes, options.redirect || url);}
    throw Error('Unexpected URL');
  };
  const find = (list,id) => list.flatMap(x => x.type === 'folder' ? find(x.scripts,id) : x.id === id ? [x] : []);
  const manager = createExtensionPackageManager({readSavedScript: async id => clone(find(trees,id)[0] || null),
    confirmationIntervalMs: 2, getScriptTrees: () => clone(trees), updateScriptTreesWith(updater, scope) {
    assert.deepEqual(scope, {type: 'global'}); options.beforeWrite?.(trees);
    const result = updater(clone(trees)); assert.equal(typeof result?.then, 'undefined'); trees = result; writes++; return clone(trees);
  }, fetch: options.fetch || baseRequest, crypto: webcrypto, randomUUID: () => 'fresh-instance', backup: options.noBackup ? undefined : async value => {backups.push(value);},
  metadataTimeoutMs: 100, assetTimeoutMs: 100, ...options.manager});
  t.after(() => manager.dispose());
  return {manager, calls, backups, baseRequest, read: () => clone(trees), writes: () => writes, edit: fn => fn(trees)};
}

test('package inspection accepts GitHub release listings over one MiB and verifies the selected release',async t=>{
  const f=fixture(), releases=[f.release,...Array.from({length:75},(_,i)=>({
    id:1000+i,tag_name:'v0.0.'+i,draft:false,body:'release notes '.repeat(1200),
  }))];
  assert.ok(encode(releases).length>1024*1024);
  const sys=setup(t,f,{releases,manager:{metadataTimeoutMs:5000}});
  const candidate=await sys.manager.inspect(REPO);
  assert.equal(candidate.installable,true);assert.equal(candidate.version,f.version);assert.equal(sys.writes(),0);
});

test('the Registry release-query accepts large complete responses and still verifies Release assets',async t=>{
  const f=fixture(), base='https://registry.example';
  const info={private:false,full_name:'DevelopmentFixture/Example'};
  const releases=encode([{...f.release,body:'x'.repeat(1024*1024)}]);
  const allowed=new Set([API,API+'/releases?per_page=100&page=1']);
  const sys=setup(t,f,{manager:{getRegistryBaseURL:()=>base,metadataTimeoutMs:5000},fetch:async url=>{
    if(allowed.has(url))return response('denied',url,403);
    if(url===base+'/api/github/repos/DevelopmentFixture/Example')return response(encode(info),url);
    if(url.startsWith(base+'/api/github/repos/DevelopmentFixture/Example/releases?'))return response(releases,url);
    return sys.baseRequest(url);
  }});
  assert.equal((await sys.manager.inspect(REPO)).version,f.version);assert.equal(sys.writes(),0);
});

for (const ending of ['continues', 'stalls', 'cancelled', 'no headers']) {
  test('host persistence waits through idle periods: ' + ending, async t => {
    t.mock.timers.enable({apis:['setTimeout']});
    const data=encode({settings:JSON.stringify({extension_settings:{tavern_helper:{script:{scripts:[script(),other()]}}}})});
    const controller=new AbortController();
    let receivedSignal, body, sendHeaders, cancelled=false;
    const reader=createHubSavedScriptReader({origin:'https://local.example',getRequestHeaders:()=>({}),
      fetch:async(_url,{signal})=>{
        receivedSignal=signal;
        if (ending==='no headers') return new Promise(resolve=>{sendHeaders=()=>resolve(new Response(data));});
        return new Response(new ReadableStream({start(stream){body=stream;},cancel(){cancelled=true;}}));
      }});
    const sys=setup(t,fixture(),{manager:{readSavedScript:reader,readSavedScripts:reader.readMany}});
    const job=sys.manager.listInstalled({signal:controller.signal});
    await flushTransfer();
    assert.ok(receivedSignal);
    if(ending==='no headers'){
      t.mock.timers.tick(180000);assert.equal(receivedSignal.aborted,false);sendHeaders();
    } else {
      t.mock.timers.tick(8000);body.enqueue(data.subarray(0,20));await flushTransfer();
      if(ending==='cancelled')controller.abort();
      else if(ending==='stalls'){
        t.mock.timers.tick(7000);
        body.enqueue(new Uint8Array());await flushTransfer();
        assert.equal(receivedSignal.aborted,false);
        t.mock.timers.tick(180000);await flushTransfer();assert.equal(receivedSignal.aborted,false);
        body.enqueue(data.subarray(20));body.close();
      } else {
        t.mock.timers.tick(8000);await flushTransfer();
        assert.equal(receivedSignal.aborted,false);
        body.enqueue(data.subarray(20,40));await flushTransfer();
        t.mock.timers.tick(8000);body.enqueue(data.subarray(40));body.close();
      }
    }
    const [row]=await job;
    assert.equal(row.persistenceState,ending==='cancelled'?'error':'confirmed');
    assert.equal(receivedSignal.aborted,ending==='cancelled');
    assert.equal(cancelled,ending==='cancelled');
    assert.equal(sys.writes(),0);
  });
}

for (const scenario of ['seconds', 'date', 'no header', 'cancelled', 'automatic', 'permission', 'invalid JSON', 'second failure']) {
  test('explicit save recovery: ' + scenario, async t => {
    t.mock.timers.enable({apis:['setTimeout','Date'],now:new Date('2026-01-01T00:00:00Z')});
    const outer=new AbortController();
    let reads=0;
    const minutesLater=new Date(Date.now()+20_000).toUTCString();
    const retryAfter=scenario==='date'?minutesLater:scenario==='no header'?null:'20';
    const delay=retryAfter===null?750:20_000;
    const reader=createHubSavedScriptReader({origin:'https://local.example',getRequestHeaders:()=>({}),
      fetch:async(url,{method})=>{
        assert.equal(url,'https://local.example/api/settings/get');
        assert.equal(method,'POST');
        reads++;
        if(scenario==='invalid JSON')return new Response('wrong');
        if(scenario==='permission')return new Response('',{status:403});
        if(reads===1||scenario==='second failure')return new Response('',{status:503,headers:retryAfter?{'Retry-After':retryAfter}:{}});
        return Response.json({settings:JSON.stringify({extension_settings:{tavern_helper:{script:{scripts:[script(),other()]}}}})});
      }});
    const sys=setup(t,fixture(),{manager:{readSavedScript:reader,readSavedScripts:reader.readMany}});
    const normal=await sys.manager.listInstalled({verifySaved:false});
    assert.equal(normal[0].persistenceState,'unchecked');
    assert.equal(reads,0);
    const retryTemporary=scenario!=='automatic';
    const job=sys.manager.listInstalled({signal:outer.signal,retryTemporary});
    await flushTransfer();
    assert.equal(reads,1);
    t.mock.timers.tick(delay-1);
    await flushTransfer();
    assert.equal(reads,1);
    if(scenario==='cancelled')outer.abort();
    t.mock.timers.tick(1);
    const [row]=await job;
    t.mock.timers.tick(delay+10000);
    await flushTransfer();
    const confirmed=['seconds','date','no header'].includes(scenario);
    assert.equal(reads,confirmed||scenario==='second failure'?2:1);
    assert.equal(row.persistenceState,confirmed?'confirmed':'error');
    assert.equal(sys.writes(),0);
  });
}

test('repository URLs accept only public GitHub repo shape, never proxies or credentials', () => {
  assert.equal(parseExtensionRepository(REPO + '.git').url, REPO);
  for (const input of ['http://github.com/a/b', 'https://github.com.evil.test/a/b', 'https://user:secret@github.com/a/b', REPO + '?token=x', REPO + '#x', 'https://api.github.com/repos/a/b', REPO + '/releases', 'https://discord.com/channels/1/2/3']) assert.throws(() => parseExtensionRepository(input), code('repository'));
});

test('optional Launcher, background extension, manifest identity and icon constraints', () => {
  assert.equal(validateExtensionManifest(manifest(), REPO).id, ID);
  assert.equal(validateExtensionManifest(manifest('1.0.1', {contributes: {launcher: {title: 'Development Fixture', icon: '🧩'}}}), REPO).id, ID);
  for (const patch of [{version: '1.0.1-alpha.1'}, {version: '01.1.1'}, {version: '1.0.1\n'}, {id: 'miemie.hub'}, {author: ''}, {apiVersion: '2'}, {hubApi: {min: 1, max: 1}}, {repository: 'https://github.com/Someone/Else'}, {icon: 'javascript:alert(1)'}, {icon: '../private.png'}, {icon: '//evil.test/icon.png'}]) assert.throws(() => validateExtensionManifest(manifest('1.0.1', patch), REPO));
  assert.equal(validateExtensionManifest(manifest('1.0.1', {icon: 'assets/icon.png'}), REPO).icon, 'assets/icon.png');
});

test('build identity is explicit and never guessed from product name', () => {
  assert.equal(parseExtensionBuildIdentity(content()).productId, ID);
  assert.equal(parseExtensionBuildIdentity('// ' + ID + '\nvoid 0'), null);
  assert.equal(parseExtensionBuildIdentity(content('1.0.1', {repository: 'https://evil.test/x'})), null);
});

test('metadata rejects identity, tag, size, hash and arbitrary download URL conflicts', () => {
  const f = fixture(); assert.deepEqual(validateExtensionPackageMetadata(f.metadata, REPO, f.release), f.metadata);
  for (const patch of [{schemaVersion: 2}, {productId: 'miemie.hub'}, {version: '1.0.2-alpha.1'}, {tag: 'v1.0.3'}, {contentSha256: 'bad'}, {downloadUrl: 'https://evil.test'}, {asset: {...f.metadata.asset, name: '../x.json'}}, {asset: {...f.metadata.asset, size: Number.MAX_SAFE_INTEGER + 1}}, {manifest: {...f.metadata.manifest, id: 'fixture.other'}}]) assert.throws(() => validateExtensionPackageMetadata({...f.metadata, ...patch}, REPO, f.release));
});

test('raw package and content hashes verified before accepting single-script package', async () => {
  const f = fixture(); assert.deepEqual(await validateExtensionPackage(f.bytes, f.metadata, webcrypto), f.packageScript);
  await assert.rejects(validateExtensionPackage(encode('changed'), f.metadata, webcrypto), code('hash'));
  await assert.rejects(validateExtensionPackage(f.bytes, {...f.metadata, contentSha256: '0'.repeat(64)}, webcrypto), code('content-hash'));
  const bad = fixture({bytes: encode('{invalid')}); await assert.rejects(validateExtensionPackage(bad.bytes, bad.metadata, webcrypto), code('json'));
  for (const patch of [{id: 'another-package'}, {content: content('1.0.3')}, {content: content('1.0.2', {productId: 'fixture.other'})}, {data: {secret: 'test fixture'}}, {unknown: 'new field'}, {type: 'folder'}]) {
    const invalid = fixture({script: script('1.0.2', {id: PACKAGE_ID, data: {}, ...patch})}); await assert.rejects(validateExtensionPackage(invalid.bytes, invalid.metadata, webcrypto));
  }
});

test('direct third-party package above the Registry limit installs and confirms the exact host script', async t => {
  const packageScript = script('1.0.2', {id: PACKAGE_ID, data: {}, content: content('1.0.2') + '\n/*' + 'x'.repeat(16 * 1024 * 1024) + '*/'});
  const f = fixture({script: packageScript});
  const sys = setup(t, f, {trees:[], manager:{getRegistryBaseURL:()=>'https://relay.example',
    assetTimeoutMs:5000, directAttemptTimeoutMs:5000}});
  const candidate = await sys.manager.inspect(REPO);
  assert.equal(candidate.installable,true);
  const install = await sys.manager.install(candidate);
  const confirmed = await sys.manager.confirmInstallation(install);
  assert.equal(confirmed.persistence,'confirmed');
  assert.equal(hash(sys.read()[0].content),f.metadata.contentSha256);
  assert.equal(sys.writes(),1);
  assert.ok(sys.calls.every(call=>!call.url.startsWith('https://relay.example/')));
});

test('third-party large asset still verifies the declared size, hash and identity via the relay after CORS failure', async t => {
  const packageScript = script('1.0.2', {id: PACKAGE_ID, data: {}, content: content('1.0.2') + '\n/*' + 'x'.repeat(16 * 1024 * 1024) + '*/'});
  const f = fixture({script:packageScript});
  const sys = setup(t, f, {trees:[], manager:{getRegistryBaseURL:()=>'https://relay.example',
    assetTimeoutMs:5000, fetch:async (url,init)=>{
      if(url === f.release.assets[0].url)throw new TypeError('fixture CORS failure');
      if(url==='https://relay.example/api/packages/github/asset'){assert.equal(init.credentials,'omit');return response(f.bytes,url);}
      return sys.baseRequest(url,init);
    }}});
  const candidate = await sys.manager.inspect(REPO);
  const installed=await sys.manager.install(candidate);
  assert.equal((await sys.manager.confirmInstallation(installed)).persistence,'confirmed');
  assert.equal(hash(sys.read()[0].content),f.metadata.contentSha256);assert.equal(sys.writes(),1);
});

test('inspect reads author repository, ignores drafts/invalid tags and compares all versions', async t => {
  const f = fixture(); const sys = setup(t, f, {releases: [{...f.release, tag_name: 'v1.0.1'}, {...f.release, tag_name: 'v99.0.0', draft: true}, {...f.release, tag_name: 'banana'}, {...f.release, tag_name: 'v1.0.3-alpha.1'}, f.release]});
  const candidate = await sys.manager.inspect(REPO); assert.equal(candidate.installable, true); assert.equal(candidate.version, '1.0.2'); assert.equal(candidate.manifest.author, 'Test Data');
  for (const {url, init} of sys.calls) {assert.ok(url.startsWith(API)); assert.equal(init.credentials, 'omit'); assert.equal(init.mode, 'cors'); assert.equal(init.referrerPolicy, 'no-referrer'); assert.equal('Authorization' in init.headers, false);}
});

for (const size of [999, 1000, 1001]) {
  test('direct third-party package inspection reaches the end of ' + size + ' releases', async t => {
    const f = fixture();
    const releases = Array.from({length:size - 1}, (_, index) => ({id:index + 1001, tag_name:'v1.0.1', draft:false}));
    releases.push(f.release);
    const pages = [];
    const sys = setup(t, f, {fetch: async (url, init) => {
      if (!url.startsWith(API + '/releases?')) return sys.baseRequest(url, init);
      const page = Number(new URL(url).searchParams.get('page'));
      pages.push(page);
      return response(encode(releases.slice((page - 1) * 100, page * 100)), url);
    }});
    const candidate = await sys.manager.inspect(REPO);
    assert.equal(candidate.installable, true);
    assert.equal(candidate.releaseId, 201);
    assert.equal(candidate.version, '1.0.2');
    assert.deepEqual(pages, Array.from({length: Math.floor(size / 100) + 1}, (_, index) => index + 1));
    assert.equal(sys.writes(), 0);
  });
}

test('public GitHub without package metadata or releases remains external-only', async t => {
  const f = fixture({release: {id: 201, tag_name: 'v1.0.2', draft: false, assets: []}}); const sys = setup(t, f);
  assert.equal((await sys.manager.inspect(REPO)).compatibility, 'external');
  const empty = setup(t, fixture(), {releases: []}); assert.equal((await empty.manager.inspect(REPO)).installable, false);
  const privateRepo = setup(t, fixture(), {repoInfo: {private: true, full_name: 'DevelopmentFixture/Example'}}); await assert.rejects(privateRepo.manager.inspect(REPO), code('repository'));
});

test('install creates one enabled global script with new instance ID and unchanged other scripts', async t => {
  const sys = setup(t, fixture(), {trees: [other()]}); const before = sys.read();
  const result = await sys.manager.install(await sys.manager.inspect(REPO)); assert.equal(result.ok, true); assert.equal(result.persistence, 'unconfirmed'); assert.equal(result.instanceId, 'fresh-instance');
  assert.deepEqual(sys.read()[0], before[0]); assert.deepEqual(sys.read()[1].data, {}); assert.equal(sys.read()[1].enabled, true);
  assert.equal((await sys.manager.listInstalled())[0].id, ID); assert.equal(sys.writes(), 1);
});

test('duplicate installation rejected and failed downloads produce no half installation', async t => {
  const existing = setup(t); await assert.rejects(existing.manager.install(await existing.manager.inspect(REPO)), code('duplicate')); assert.equal(existing.writes(), 0);
  const sys = setup(t, fixture(), {trees: [other()], bytes: encode('tampered')}); const candidate = await sys.manager.inspect(REPO);
  await assert.rejects(sys.manager.install(candidate)); assert.equal(sys.writes(), 0); assert.deepEqual(sys.read(), [other()]);
});

test('installed folder and renamed script update preserves all data, buttons, fields and siblings', async t => {
  const original = [other(), folder([script(), other()])]; original[1].scripts[1].id = 'sibling';
  const sys = setup(t, fixture(), {trees: original}), phases=[], bytes=[];
  const result = await sys.manager.update(ID,undefined,{onProgress(phase,detail){
    if(phases.at(-1)!==phase)phases.push(phase);
    if(detail)bytes.push(detail);
    if(phase==='confirming')throw Error('Presentation listener');
  }});
  assert.deepEqual(phases,['verifying','downloading','verifying','installing','confirming']);
  assert.equal(bytes[0].receivedBytes,0);
  assert.equal(bytes.at(-1).receivedBytes,bytes.at(-1).totalBytes);
  assert.equal(result.instanceId, 'installed-instance'); assert.equal(result.version, '1.0.2');
  const after = sys.read(); const newContent = after[1].scripts[0].content; after[1].scripts[0].content = original[1].scripts[0].content;
  assert.equal(after[1].scripts[0].name, 'My renamed script 1.0.2'); after[1].scripts[0].name = original[1].scripts[0].name;
  assert.deepEqual(after, original); assert.equal(parseExtensionBuildIdentity(newContent).version, '1.0.2');
});

test('equal and older remote versions are not updates', async t => {
  for (const version of ['1.0.1', '1.0.0']) {const sys = setup(t, fixture({version})); assert.equal((await sys.manager.check(ID)).available, false); await assert.rejects(sys.manager.update(ID), code('version')); assert.equal(sys.writes(), 0);}
});

test('cross-extension and cross-repository candidate cannot overwrite an installed package', async t => {
  const sys = setup(t); const candidate = await sys.manager.inspect(REPO);
  await assert.rejects(sys.manager.update(ID, {...candidate, id: 'fixture.other'}), code('version'));
  await assert.rejects(sys.manager.update(ID, {...candidate, repoUrl: 'https://github.com/Someone/Else'}), code('version')); assert.equal(sys.writes(), 0);
});

test('fixed published script ID changing is rejected even with matching extension ID and hashes', async t => {
  const f = fixture({script: script('1.0.2', {id: 'new-export-id', data: {}, content: content('1.0.2', {scriptId: 'new-export-id'})}), metadata: {scriptId: 'new-export-id'}});
  const sys = setup(t, f); await assert.rejects(sys.manager.update(ID), code('identity')); assert.equal(sys.writes(), 0);
});

test('release asset ID, digest and size are locked and checked again immediately before writing', async t => {
  for (const mutate of [r => {r.assets[0].id++;}, r => {r.assets[0].digest = 'sha256:' + '0'.repeat(64);}, r => {r.assets[0].size++;}, r => {r.tag_name = 'v1.0.3';}]) {
    const sys = setup(t, fixture(), {releaseAt: (n, r) => {if (n >= 3) mutate(r); return r;}});
    await assert.rejects(sys.manager.update(ID)); assert.equal(sys.writes(), 0);
  }
});

test('write-time concurrent content edits and duplicate IDs reject safely', async t => {
  const edited = setup(t, fixture(), {beforeWrite: trees => {trees[0].content += '\n// external user edit';}});
  await assert.rejects(edited.manager.update(ID), code('changed')); assert.equal(edited.writes(), 0);
  const duplicate = setup(t, fixture(), {trees: [script(), script('1.0.1', {id: 'duplicate-instance'})]});
  await assert.rejects(duplicate.manager.update(ID), code('duplicate'));
  const duplicateInstance = setup(t, fixture(), {trees: [script(), script()]}); await assert.rejects(duplicateInstance.manager.listInstalled(), code('host-ambiguous'));
});

test('write uses the latest tree and preserves concurrent user data edits', async t => {
  const sys = setup(t, fixture(), {beforeWrite: trees => {trees[0].data.latest = 'user edit'; trees[1].name = 'renamed other';}});
  await sys.manager.update(ID); assert.equal(sys.read()[0].data.latest, 'user edit'); assert.equal(sys.read()[1].name, 'renamed other');
});

test('non-global and unknown host fields refuse mutation', async t => {
  const absent = setup(t, fixture(), {trees: [other()]}); await assert.rejects(absent.manager.update(ID), code('not-global'));
  const unknown = setup(t, fixture(), {trees: [script({}), {...other(), unfamiliar: true}]}); await assert.rejects(unknown.manager.listInstalled(), code('host-schema'));
});

test('physical enable/disable and uninstall never affect other scripts and create no backup', async t => {
  const sys = setup(t, fixture({version: '1.0.1'}), {trees: [folder([script(), other()])]}); const untouched = sys.read()[0].scripts[1];
  await sys.manager.setEnabled(ID, false); assert.equal(sys.read()[0].scripts[0].enabled, false);
  await sys.manager.setEnabled(ID, true); assert.equal(sys.read()[0].scripts[0].enabled, true);
  const result = await sys.manager.uninstall(ID); assert.equal(result.physical, true); assert.equal(sys.backups.length, 0);
  assert.deepEqual(sys.read()[0].scripts, [untouched]); assert.equal((await sys.manager.listInstalled()).length, 0);
});

test('data-bearing uninstall needs no backup facility and disabled folders stay disabled', async t => {
  const noBackup = setup(t, fixture(), {noBackup: true}); assert.equal((await noBackup.manager.uninstall(ID)).physical, true); assert.equal(noBackup.writes(), 1);
  const tree = folder([script()]); tree.enabled = false; const sys = setup(t, fixture(), {trees: [tree]});
  await assert.rejects(sys.manager.setEnabled(ID, true), code('folder-disabled')); assert.equal(sys.writes(), 0);
});

test('HTTP/rate-limit, network/CORS and untrusted redirect fail before script writes', async t => {
  for (const fetch of [async url => response(encode({message: 'rate limited'}), url, 403), async () => {throw new TypeError('CORS');}]) {
    const sys = setup(t, fixture(), {fetch}); await assert.rejects(sys.manager.update(ID)); assert.equal(sys.writes(), 0);
  }
  const sys = setup(t, fixture(), {redirect: 'https://third-party-proxy.invalid/file'}); await assert.rejects(sys.manager.update(ID), code('redirect')); assert.equal(sys.writes(), 0);
});

test('player cancellation and teardown stop non-cooperative fetch without later writes', async t => {
  let started=false;
  const hung = setup(t,fixture(),{fetch:()=>{started=true;return new Promise(()=>{});}});
  const ctrl=new AbortController(), inspect=hung.manager.inspect(REPO,{signal:ctrl.signal});
  await waitTransfer(()=>started);ctrl.abort();await assert.rejects(inspect,code('cancelled')); assert.equal(hung.writes(), 0);
  const sys = setup(t, fixture(), {fetch: () => new Promise(() => {})}); const pending = sys.manager.update(ID);
  await new Promise(resolve => setImmediate(resolve)); sys.manager.dispose(); await assert.rejects(pending, code('cancelled')); assert.equal(sys.writes(), 0);
});

test('duplicate clicks reject a second mutation while the first is active', async t => {
  let started=false;
  const sys=setup(t,fixture(),{fetch:()=>{started=true;return new Promise(()=>{});}});
  const first = sys.manager.update(ID); await assert.rejects(sys.manager.update(ID), code('busy')); await waitTransfer(()=>started);sys.manager.dispose();await assert.rejects(first,code('cancelled')); assert.equal(sys.writes(), 0);
});

test('async host writes and missing APIs refuse operation instead of claiming success', async t => {
  const sys = setup(t, fixture(), {manager: {updateScriptTreesWith: updater => Promise.resolve().then(() => updater([]))}});
  await assert.rejects(sys.manager.setEnabled(ID, false), code('host-async'));
  const missing = createExtensionPackageManager(); t.after(() => missing.dispose()); await assert.rejects(missing.listInstalled(), code('host-unavailable'));
});

test('uninstall rejects concurrent edits and a cancelled delete confirmation', async t => {
  const changed = setup(t, fixture(), {beforeWrite: trees => {trees[0].data.newPrompt = 'test edit after export';}});
  await assert.rejects(changed.manager.uninstall(ID), code('changed')); assert.equal(changed.writes(), 0); assert.equal(changed.read().length, 2);
  const cancelled = setup(t, fixture(), {manager: {confirmUninstall: async () => false}});
  await assert.rejects(cancelled.manager.uninstall(ID), code('cancelled')); assert.equal(cancelled.writes(), 0);
});

test('candidate cannot be changed after inspection and duplicate writes cannot cover an existing ID', async t => {
  const sys = setup(t, fixture(), {trees: [other()]}); const candidate = await sys.manager.inspect(REPO);
  await assert.rejects(sys.manager.install({...candidate, asset: {...candidate.asset, id: 999}}), code('release-changed')); assert.equal(sys.writes(), 0);
  const duplicate = setup(t, fixture(), {trees: [other()], beforeWrite: trees => {trees.push(script());}});
  await assert.rejects(duplicate.manager.install(await duplicate.manager.inspect(REPO)), code('duplicate')); assert.equal(duplicate.writes(), 0);
});

test('install checks new instance ID against folders before committing host tree', async t => {
  const occupiedFolder = folder([other()]); occupiedFolder.id = 'fresh-instance';
  const sys = setup(t, fixture(), {trees: [occupiedFolder]});
  await assert.rejects(sys.manager.install(await sys.manager.inspect(REPO)), code('host-ambiguous')); assert.equal(sys.writes(), 0);
});

test('background Extension without open or Launcher runs through physical complete lifecycle', async t => {
  const f = fixture(); assert.equal(f.metadata.manifest.contributes, undefined);
  const sys = setup(t, f, {trees: [other()]}); await sys.manager.install(await sys.manager.inspect(REPO));
  await sys.manager.setEnabled(ID, false); await sys.manager.setEnabled(ID, true); await sys.manager.uninstall(ID);
  assert.equal((await sys.manager.listInstalled()).length, 0); assert.deepEqual(sys.read(), [other()]);
});

test('malformed API JSON, absent digest and incorrect declared size fail safely; full large metadata is accepted', async t => {
  const invalidJSON = setup(t, fixture(), {fetch: async url => response(encode('not json'), url)}); await assert.rejects(invalidJSON.manager.inspect(REPO), code('json'));
  const f = fixture(); f.release.assets[1].digest = null; const absentDigest = setup(t, f); await assert.rejects(absentDigest.manager.inspect(REPO), code('asset'));
  const large = fixture(); large.release.assets[1].size = 65537; const oversize = setup(t, large); await assert.rejects(oversize.manager.inspect(REPO), code('size'));
  const largeManifest=manifest('1.0.2',{description:'说明'.repeat(40000)});
  const valid=setup(t,fixture({metadata:{manifest:largeManifest}}));
  assert.equal((await valid.manager.inspect(REPO)).installable,true);
  assert.equal(invalidJSON.writes() + absentDigest.writes() + oversize.writes(), 0);
});

test('metadata response does not ignore abort and opaque response cannot install', async t => {
  const opaque = setup(t, fixture(), {fetch: async url => {const result = response(encode({}), url); Object.defineProperty(result, 'type', {value: 'opaque'}); return result;}});
  await assert.rejects(opaque.manager.inspect(REPO), code('http'));
  const sys = setup(t, fixture(), {manager: {crypto: {}}}); await assert.rejects(sys.manager.inspect(REPO), code('crypto')); assert.equal(sys.writes(), 0);
});

test('untrusted old Polisher name or header alone never becomes manageable', async t => {
  const old = script('1.0.1', {content: '// MieMie Polisher · 咩咩润色工具 Extension 1.0.1\n// fabricated Development Fixture'});
  const sys = setup(t, fixture(), {trees: [old]}); assert.deepEqual(await sys.manager.listInstalled(), []);
  await assert.rejects(sys.manager.update('miemie.polisher'), code('not-global'));
});

test('installable manifest is compatible with Runtime v2 ID, name and launcher structural limits', () => {
  assert.equal(validateExtensionManifest(manifest('1.0.1', {id: 'ab'}), REPO).id, 'ab');
  for (const patch of [{id:'a'.repeat(200)}, {name:'长'.repeat(200)}, {contributes:{launcher:{title:'长'.repeat(100),icon:'字'.repeat(32)}}}]) {
    const value=manifest('1.0.1',patch);
    assert.deepEqual(validateExtensionManifest(value,REPO),value);
  }
  for(const launcher of [{},null,{title:'valid',icon:{}}]) assert.throws(()=>validateExtensionManifest(manifest('1.0.1',{contributes:{launcher}}),REPO),code('manifest'));
});

test('lowercase Catalog repository input resolves canonical GitHub Asset URL case', async t => {
  const f = fixture(); let sys;
  sys = setup(t, f, {fetch: async (url, init) => {
    if (url === API.toLowerCase()) return response(encode({private: false, full_name: 'DevelopmentFixture/Example'}), url);
    return sys.baseRequest(url, init);
  }});
  const candidate = await sys.manager.inspect(REPO.toLowerCase()); assert.equal(candidate.repoUrl, REPO); assert.equal(candidate.installable, true);
});

test('update exports old content/data after verification and never writes when backup fails', async t => {
  const sys = setup(t); const before = sys.read()[0]; await sys.manager.update(ID); assert.deepEqual(sys.backups[0], before);
  const noBackup = setup(t, fixture(), {noBackup: true}); await assert.rejects(noBackup.manager.update(ID), code('backup-required')); assert.equal(noBackup.writes(), 0); assert.equal(noBackup.read()[0].content, before.content);
  const rejected = setup(t, fixture(), {manager: {backup: async () => {throw Error('download facility unavailable');}}});
  await assert.rejects(rejected.manager.update(ID), /facility/); assert.equal(rejected.writes(), 0); assert.equal(rejected.read()[0].content, before.content);
  const invalid = setup(t, fixture(), {bytes: encode('invalid')}); await assert.rejects(invalid.manager.update(ID)); assert.equal(invalid.backups.length, 0); assert.equal(invalid.writes(), 0);
});


const RELAY = 'https://registry.example';
function relaySetup(t, options = {}) {
  const f = options.fixture || fixture(); let sys;
  const relayCalls = [];
  sys = setup(t, f, {trees: options.trees || [other()], manager: {getRegistryBaseURL: () => RELAY, ...options.manager},
    fetch: async (url, init) => {
      if (url.startsWith(API + '/releases/assets/')) {
        if (options.direct) return options.direct(url, init, sys.baseRequest);
        throw new TypeError('Failed to fetch: browser CORS');
      }
      if (url === RELAY + '/api/packages/github/asset') {
        relayCalls.push({url, init});
        const body = JSON.parse(init.body);
        assert.deepEqual(Object.keys(body).sort(), ['assetId', 'releaseId', 'repository']);
        assert.equal(body.repository, REPO); assert.equal(body.releaseId, 201);
        assert.ok([301,302].includes(body.assetId));
        assert.equal(init.credentials, 'omit'); assert.equal(init.redirect, 'error'); assert.equal(init.mode, 'cors');
        assert.equal(init.referrerPolicy, 'no-referrer'); assert.equal(init.headers.Authorization, undefined); assert.equal(init.headers.Cookie, undefined);
        const bytes = body.assetId === 302 ? f.metadataBytes : f.bytes;
        return options.reply ? options.reply(bytes, body, url, init) : response(bytes, url);
      }
      return sys.baseRequest(url, init);
    }});
  return {...sys, relayCalls, fixture: f};
}

test('hanging direct package fetch times out only its attempt, then relay installs exactly once', async t => {
  let directSignal;
  const sys = relaySetup(t, {manager: {directAttemptTimeoutMs: 10}, direct(url, init, base) {
    if (url.endsWith('/301')) {directSignal = init.signal; return new Promise(() => {});}
    return base(url, init);
  }});
  const candidate = await sys.manager.inspect(REPO);
  await sys.manager.install(candidate);
  assert.equal(directSignal.aborted, true);
  assert.equal(sys.relayCalls.length, 1);
  assert.equal(sys.relayCalls[0].init.signal.aborted, false);
  assert.equal(sys.writes(), 1);
  assert.equal((await sys.manager.listInstalled()).length, 1);
});

test('a slow GitHub metadata read uses a single request until cancelled', async t => {
  const calls = [];
  // Binary metadata assets have the existing restricted relay; JSON API queries do not.
  const manager = createExtensionPackageManager({fetch: url => {calls.push(url); return new Promise(() => {});},
    getRegistryBaseURL: () => RELAY, metadataTimeoutMs: 10});
  t.after(() => manager.dispose());
  const job=manager.inspect(REPO);await waitTransfer(()=>calls.length);manager.dispose();await assert.rejects(job,code('cancelled'));
  assert.deepEqual(calls, [API]);
});

test('CORS fallback transports only locked author Release assets with no credentials and installs verified bytes', async t => {
  const sys = relaySetup(t);
  const candidate = await sys.manager.inspect(REPO);
  assert.equal(candidate.repoUrl, REPO); assert.equal(candidate.installable, true);
  await sys.manager.install(candidate);
  assert.equal(sys.writes(), 1); assert.equal(sys.read()[0].content, other().content);
  assert.ok(sys.relayCalls.some(c => JSON.parse(c.init.body).assetId === 302));
  assert.ok(sys.relayCalls.some(c => JSON.parse(c.init.body).assetId === 301));
});

test('CORS relay update preserves installed instance, user data and unrelated scripts', async t => {
  const old = script(); const sys = relaySetup(t, {trees: [folder([old]), other()]});
  await sys.manager.update(ID);
  assert.equal(sys.read()[0].scripts[0].id, old.id);
  assert.deepEqual(sys.read()[0].scripts[0].data, old.data); assert.deepEqual(sys.read()[1], other());
});

test('relay tampering of either metadata or package is rejected by original GitHub digest before writing', async t => {
  for (const corrupted of [301,302]) {
    const sys = relaySetup(t, {reply(bytes, body, url) {const changed = new Uint8Array(bytes); if (body.assetId === corrupted) changed[0] ^= 1; return response(changed, url);}});
    await assert.rejects((async () => {const candidate = await sys.manager.inspect(REPO); await sys.manager.install(candidate);})(), code('hash'));
    assert.equal(sys.writes(), 0);
  }
});

test('relay failure, opaque response and redirect never downgrade verification or install', async t => {
  const replies = [
    () => {throw new TypeError('unreachable');},
    (bytes, body, url) => response(encode({error: 'not supported'}), url, 404),
    (bytes, body, url) => response(bytes, 'https://untrusted.invalid/file'),
    (bytes, body, url) => {const r = response(bytes, url); Object.defineProperty(r, 'type', {value: 'opaque'}); return r;},
  ];
  for (const reply of replies) {const sys = relaySetup(t, {reply}); await assert.rejects(sys.manager.inspect(REPO)); assert.equal(sys.writes(), 0);}
});

test('missing download service reports unavailability without asking ordinary users to configure a proxy', async t => {
  const sys = relaySetup(t, {manager: {getRegistryBaseURL: () => ''}});
  await assert.rejects(sys.manager.inspect(REPO), error => error.code === 'download' && error.message.includes('安全下载服务暂不可用') && !error.message.includes('Registry'));
  assert.equal(sys.relayCalls.length, 0); assert.equal(sys.writes(), 0);
});

test('invalid Registry address is rejected without requests and mid-download address changes abort', async t => {
  for (const base of ['http://remote.example', 'https://user:password@registry.example', 'https://registry.example/arbitrary']) {
    const sys = relaySetup(t, {manager: {getRegistryBaseURL: () => base}});
    await assert.rejects(sys.manager.inspect(REPO)); assert.equal(sys.relayCalls.length, 0);
  }
  let base = RELAY;
  const sys = relaySetup(t, {manager: {getRegistryBaseURL: () => base}, reply(bytes, body, url) {base = 'https://other.example'; return response(bytes, url);}});
  await assert.rejects(sys.manager.inspect(REPO), code('cancelled')); assert.equal(sys.writes(), 0);
});

test('user cancellation and teardown stop pending byte transfers with no late installation', async t => {
  const hung = relaySetup(t, {reply: () => new Promise(() => {}), manager: {metadataTimeoutMs: 10}});
  const ctrl=new AbortController(), inspect=hung.manager.inspect(REPO,{signal:ctrl.signal});
  await waitTransfer(()=>hung.relayCalls.length);ctrl.abort();await assert.rejects(inspect,code('cancelled')); assert.equal(hung.writes(), 0);
  let started;
  const begin = new Promise(resolve => {started = resolve;});
  const sys = relaySetup(t, {reply: () => {started(); return new Promise(() => {});}});
  const task = sys.manager.inspect(REPO); await begin; sys.manager.dispose();
  await assert.rejects(task, code('cancelled')); assert.equal(sys.writes(), 0); assert.equal(sys.relayCalls[0].init.signal.aborted, true);
});

test('direct successful downloads do not contact Registry and HTTP or digest failures are not rescued by relay', async t => {
  for (const scenario of ['success', 'http', 'redirect', 'digest']) {
    const contacted = [];
    const source = fixture();
    const alteredMetadata = source.metadataBytes.slice();
    alteredMetadata[0] ^= 1;
    const sys = setup(t, source, {
      manager: {getRegistryBaseURL: () => RELAY},
      fetch: async (url, init) => {
        contacted.push(new URL(url).origin);
        if (url.endsWith('/releases/assets/302')) {
          if (scenario === 'http') return response(encode('missing'), url, 404);
          if (scenario === 'redirect') return response(encode('forbidden'), 'https://elsewhere.example/file', 403);
          if (scenario === 'digest') return response(alteredMetadata, url);
        }
        return sys.baseRequest(url, init);
      },
    });
    const inspect = sys.manager.inspect(REPO);
    if (scenario === 'success') await inspect;
    else await assert.rejects(inspect, code(({http:'http',redirect:'redirect',digest:'hash'})[scenario]));
    assert.ok(contacted.length > 0);
    assert.ok(contacted.every(origin => origin === 'https://api.github.com'));
    assert.equal(sys.writes(), 0);
  }
});

test('GitHub 403/429 falls back for both metadata and the verified extension asset', async t => {
  const sys=relaySetup(t,{direct(url){return response(encode('access restricted'),url,url.endsWith('/302')?403:429);}});
  const candidate=await sys.manager.inspect(REPO);
  const result=await sys.manager.install(candidate);
  assert.equal(result.action,'installed');assert.equal(sys.writes(),1);
  assert.deepEqual(sys.relayCalls.map(({init})=>JSON.parse(init.body).assetId),[302,301]);
});


test('install, uninstall, reinstall reuses only digest-locked bytes and never downloads an uninstall backup', async t => {
  const sys = relaySetup(t); const candidate = await sys.manager.inspect(REPO);
  await sys.manager.install(candidate); const first = sys.relayCalls.length; assert.equal(first, 2);
  await sys.manager.uninstall(ID); assert.equal(sys.backups.length, 0);
  await sys.manager.install(await sys.manager.inspect(REPO));
  assert.equal(sys.relayCalls.length, first); assert.equal(sys.writes(), 3);
  assert.equal((await sys.manager.listInstalled()).length, 1);
});

test('cached bytes expire and fresh authoritative Release changes are still rejected', async t => {
  let time = 0;
  const sys = relaySetup(t, {manager: {now: () => time}});
  const candidate = await sys.manager.inspect(REPO); await sys.manager.inspect(REPO); assert.equal(sys.relayCalls.length, 1);
  time = 120001; await sys.manager.inspect(REPO); assert.equal(sys.relayCalls.length, 2);
  await assert.rejects(sys.manager.install({...candidate, metadataAsset: {...candidate.metadataAsset, sha256: '0'.repeat(64)}}), code('release-changed'));
  assert.equal(sys.writes(), 0);
});

test('Registry GitHub quota errors show retry time and cooldown avoids repeat relay traffic', async t => {
  let time = Date.now(); const until = time + 90000;
  const sys = relaySetup(t, {manager: {now: () => time}, reply: (bytes, body, url) => response(encode({error: {code: 'github_rate_limited', message: 'DO NOT expose upstream private details', retryAt: new Date(until).toISOString()}}), url, 429)});
  await assert.rejects(sys.manager.inspect(REPO), e => e.code === 'github_rate_limited' && e.message.includes('额度') && !e.message.includes('private'));
  await assert.rejects(sys.manager.inspect(REPO), code('github_rate_limited')); assert.equal(sys.relayCalls.length, 1);
  time = until + 1; await assert.rejects(sys.manager.inspect(REPO)); assert.equal(sys.relayCalls.length, 2); assert.equal(sys.writes(), 0);
});

test('Registry upstream failure is distinguished from Origin or service-version misconfiguration', async t => {
  const sys = relaySetup(t, {reply: (bytes, body, url) => response(encode({error: {code: 'github_unavailable', message: 'private upstream information'}}), url, 502)});
  await assert.rejects(sys.manager.inspect(REPO), e => e.code === 'github_unavailable' && !e.message.includes('Origin') && !e.message.includes('private') && e.message.includes('作者 GitHub'));
  assert.equal(sys.writes(), 0);
});

test('write return alone cannot claim success when authoritative host readback stays old', async t => {
  const old = [script(), other()];
  const sys = setup(t, fixture(), {manager:{updateScriptTreesWith: updater => updater(clone(old))}});
  await assert.rejects(sys.manager.update(ID), code('host-write'));
  assert.equal((await sys.manager.listInstalled())[0].version, '1.0.1');
});
test('an old disk version remains unconfirmed until cancelled, with no retry writes', async t => {
  let calls=0, watching=0;
  const sys = setup(t,fixture(),{manager:{readSavedScript:async()=>{calls++;return script();},watchHostSave:()=>{watching++;return ()=>watching--;}}});
  const ctrl=new AbortController();
  const job=sys.manager.update(ID,undefined,{signal:ctrl.signal});
  await waitTransfer(()=>calls===2);await flushTransfer();assert.equal(watching,1);
  const installed=(await sys.manager.listInstalled())[0];
  assert.equal(installed.version,'1.0.1');assert.equal(installed.memoryVersion,'1.0.2');assert.ok(installed.persistenceError);
  ctrl.abort();await assert.rejects(job,code('cancelled'));
  assert.equal(sys.writes(),1);assert.equal(watching,0);assert.equal(sys.manager.isBusy(),false);
});
test('server read failure after write is not a successful install; a new read can recover without a second write',async t=>{
  let calls=0,sys;sys=setup(t,fixture(),{manager:{readSavedScript:async()=>{
    if(++calls===2) throw Object.assign(Error('503'),{code:'host-temporary'});
    return sys.read()[0];
  }}});
  await assert.rejects(sys.manager.update(ID),code('host-temporary'));
  assert.equal((await sys.manager.listInstalled())[0].persistenceState,'confirmed');assert.equal(sys.writes(),1);
});
test('delayed durable save and runtime activation use separate events, and read settings only for saving',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date']});
  let reads=0,running='1.0.1',sys,save,activate,done=false;
  sys=setup(t,fixture(),{manager:{
    watchHostSave(wake){save=wake;return ()=>{save=null;};},
    watchRuntime(id,wake){assert.equal(id,ID);activate=wake;return ()=>{activate=null;};},
    async readSavedScript(){
      reads++;
      if(reads===2) {save();return script();}
      return sys.read()[0];
    },getRunningVersion:()=>running}});
  const job=sys.manager.update(ID).then(r=>{done=true;return r;});
  await waitTransfer(()=>activate);t.mock.timers.tick(180000);await flushTransfer();
  assert.equal(done,false);assert.equal(save,null);assert.equal(reads,3);
  running='1.0.2';activate();
  const result=await job;assert.equal(activate,null);assert.equal(reads,3);assert.equal(result.persistence,'confirmed');assert.equal(result.version,'1.0.2');assert.equal(sys.writes(),1);
});
test('unchanged old runtime is not update success even if content is saved',async t=>{
  const ctrl=new AbortController();let checks=0;
  const sys=setup(t,fixture(),{manager:{getRunningVersion:()=>{checks++;return '1.0.1';}}});
  const job=sys.manager.update(ID,undefined,{signal:ctrl.signal});
  await waitTransfer(()=>checks>0);ctrl.abort();await assert.rejects(job,code('cancelled'));assert.equal(sys.writes(),1);
});
test('missing persistence reader blocks write before backup or mutation', async t => {
  const sys=setup(t,fixture(),{manager:{readSavedScript:undefined}});
  await assert.rejects(sys.manager.update(ID),code('persistence'));assert.equal(sys.writes(),0);assert.equal(sys.backups.length,0);
});
test('teardown cancels persistence readback and cannot report success', async t => {
  let n=0;const sys=setup(t,fixture(),{manager:{readSavedScript:async()=>{if(++n===1)return script();return new Promise(()=>{});}}});
  const job=sys.manager.update(ID);while(n<2)await new Promise(r=>setTimeout(r,1));sys.manager.dispose();await assert.rejects(job,code('cancelled'));
});

test('same version with different saved content still reports a persistence mismatch',async t=>{
 const sys=setup(t,fixture(),{manager:{readSavedScript:async()=>script('1.0.1',{content:content('1.0.1')+'\n// different saved content'})}});
 const row=(await sys.manager.listInstalled())[0];assert.equal(row.version,'1.0.1');assert.ok(row.persistenceError);
 await assert.rejects(sys.manager.update(ID),code('persistence'));assert.equal(sys.writes(),0);
});

test('new code with stale persisted name must not report update success', async t => {
  let sys;
  sys = setup(t, fixture(), {manager:{readSavedScript:async()=>({...sys.read()[0], name:script().name}), persistenceTimeoutMs:20}});
  const ctrl=new AbortController(); const job=sys.manager.update(ID,undefined,{signal:ctrl.signal});
  await waitTransfer(()=>sys.writes()); await flushTransfer();ctrl.abort();await assert.rejects(job,code('cancelled'));
  const row = (await sys.manager.listInstalled())[0];
  assert.equal(row.version, '1.0.2'); assert.equal(row.name, script().name); assert.ok(row.persistenceError);
  assert.equal(sys.writes(), 1); assert.deepEqual(sys.read()[0].data, script().data);
});

test('delayed name persistence waits after code has saved; reload reads the same single updated instance', async t => {
  let sys, reads=0, disk;
  sys = setup(t, fixture({version:'1.1.3'}), {trees:[script('1.1.2',{name:'My tool 1.1.2'}),other()], manager:{readSavedScript:async()=>{
    const latest=sys.read()[0]; reads++;
    disk=clone(reads<4?{...latest,name:'My tool 1.1.2'}:latest); return clone(disk);
  }}});
  const result=await sys.manager.update(ID);
  assert.ok(reads>=4); assert.equal(result.persistence,'confirmed'); assert.equal(result.name,'My tool 1.1.3');
  const reloaded=setup(t,fixture({version:'1.1.3'}),{trees:[disk,other()]});
  const rows=await reloaded.manager.listInstalled();
  assert.equal(rows.length,1); assert.equal(rows[0].instanceId,'installed-instance');
  assert.equal(rows[0].version,'1.1.3'); assert.equal(rows[0].name,'My tool 1.1.3'); assert.equal(rows[0].persistenceError,'');
  assert.deepEqual(reloaded.read()[0].data,script().data); assert.equal(reloaded.writes(),0);
});

test('concurrent custom rename is retained and versioned at the actual write', async t => {
  const sys=setup(t,fixture(),{beforeWrite:trees=>{trees[0].name='New user title 0.9.0';trees[0].data.newer=true;}});
  const result=await sys.manager.update(ID);
  assert.equal(result.name,'New user title 1.0.2'); assert.equal(sys.read()[0].data.newer,true);
});

test('host dropping display-name mutation rejects even if returned content is correct', async t => {
  const sys=setup(t,fixture(),{manager:{updateScriptTreesWith(updater){
    const result=updater([script(),other()]); result[0].name=script().name; return result;
  }}});
  await assert.rejects(sys.manager.update(ID),code('host-write'));
});

function hangingPackage(t, options = {}) {
  const directSignals = [];
  const sys = relaySetup(t, {manager: {directAttemptTimeoutMs: 10, assetTimeoutMs: 100, ...options.manager},
    direct(url, init, base) {
      if (!url.endsWith('/301')) return base(url, init);
      directSignals.push(init.signal);
      return options.direct ? options.direct(url, init) : new Promise(() => {});
    }, reply: options.reply});
  return {...sys, directSignals};
}

for (const failure of ['network', 'CORS']) test('immediate direct ' + failure + ' failure relays and installs once', async t => {
  const sys = hangingPackage(t, {direct() {throw TypeError(failure === 'CORS' ? 'CORS blocked' : 'Network unavailable');}});
  await sys.manager.install(await sys.manager.inspect(REPO));
  assert.equal(sys.relayCalls.length, 1); assert.equal(sys.writes(), 1);
});

for (const failure of ['unreachable','rate_limited','origin_denied']) test('valid direct download survives an unavailable optional relay: '+failure, async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  let finish;
  const started = Promise.withResolvers();
  const sys = hangingPackage(t, {
    direct(url) {return new Promise(resolve => {
      finish = () => resolve(response(sys.fixture.bytes, url));
      started.resolve();
    });},
    reply(bytes, body, url) {
      if (failure === 'unreachable') throw TypeError('offline');
      return response(encode({error:{code:failure}}),url,failure==='rate_limited'?429:403);
    },
  });
  const job = sys.manager.install(await sys.manager.inspect(REPO));
  await started.promise; t.mock.timers.tick(12); await flushTransfer();
  assert.equal(sys.relayCalls.length,1);
  t.mock.timers.tick(181000); await flushTransfer();
  assert.equal(sys.directSignals[0].aborted,false); assert.equal(sys.writes(),0);
  finish();await job;assert.equal(sys.writes(),1);
});

test('fast direct package installs without contacting relay', async t => {
  const sys = relaySetup(t, {direct: (url, init, base) => base(url, init)});
  await sys.manager.install(await sys.manager.inspect(REPO));
  assert.equal(sys.relayCalls.length, 0); assert.equal(sys.writes(), 1);
});

test('direct and relay both hang: disposal aborts and prevents writes', async t => {
  let finishRelay;
  const sys = hangingPackage(t, {manager:{relayResponseTimeoutMs:30},reply: (bytes, body, url) => new Promise(resolve => {finishRelay = () => resolve(response(bytes, url));})});
  const candidate = await sys.manager.inspect(REPO);
  const job=sys.manager.install(candidate);while(!finishRelay)await new Promise(r=>setTimeout(r,1));sys.manager.dispose();await assert.rejects(job,code('cancelled'));
  assert.equal(sys.directSignals[0].aborted, true);
  assert.equal(sys.relayCalls.length, 1); assert.equal(sys.relayCalls[0].init.signal.aborted, true);
  finishRelay(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(sys.writes(), 0); assert.equal(sys.manager.isBusy(), false);
});

for (const invalid of ['digest', 'release_changed']) test('hanging direct then invalid relay ' + invalid + ' refuses writes', async t => {
  const sys = hangingPackage(t, {reply(bytes, body, url) {
    if (invalid === 'release_changed') return response(encode({error: {code: 'release_changed'}}), url, 409);
    const corrupt = bytes.slice(); corrupt[0] ^= 1; return response(corrupt, url);
  }});
  await assert.rejects(sys.manager.install(await sys.manager.inspect(REPO)), code(invalid === 'digest' ? 'hash' : invalid));
  assert.equal(sys.relayCalls.length, 1); assert.equal(sys.writes(), 0);
});

for (const stage of ['direct', 'relay']) for (const kind of ['user cancel', 'dispose']) test(kind + ' during hanging ' + stage + ' aborts requests and prevents late writes', async t => {
  let reached, finish;
  const started = new Promise(resolve => {reached = resolve;});
  const sys = hangingPackage(t, {
    direct(url, init) {
      if (stage === 'direct') reached();
      return new Promise(resolve => {if (stage === 'direct') finish = () => resolve(response(sys.fixture.bytes, url));});
    }, reply(bytes, body, url) {reached(); return new Promise(resolve => {finish = () => resolve(response(bytes, url));});},
  });
  const candidate = await sys.manager.inspect(REPO), controller = new AbortController();
  const job = sys.manager.install(candidate, {signal: controller.signal});
  const rejected = assert.rejects(job, error => error.code === 'cancelled' || error.name === 'AbortError');
  await started;
  if (kind === 'dispose') sys.manager.dispose(); else controller.abort();
  await rejected;
  assert.ok(sys.directSignals.every(signal => signal.aborted));
  assert.equal(sys.relayCalls.length, stage === 'relay' ? 1 : 0);
  assert.ok(sys.relayCalls.every(call => call.init.signal.aborted));
  finish(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(sys.writes(), 0);
});

test('late non-cooperative direct success after fallback cannot duplicate installation', async t => {
  let finish;
  const sys = hangingPackage(t, {direct: (url, init) => new Promise(resolve => {finish = () => resolve(response(sys.fixture.bytes, url));})});
  const candidate = await sys.manager.inspect(REPO);
  const job = sys.manager.install(candidate);
  await assert.rejects(sys.manager.install(candidate), code('busy'));
  await job; finish(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(sys.writes(), 1);
  await assert.rejects(sys.manager.install(candidate), code('duplicate'));
  assert.equal(sys.writes(), 1);
});

test('direct response body stalls: child timeout cancels reader and relay succeeds', async t => {
  let readerCancelled = false;
  const sys = hangingPackage(t, {direct(url) {
    return response(new ReadableStream({pull() {return new Promise(() => {});}, cancel() {readerCancelled = true;}}), url);
  }});
  await sys.manager.install(await sys.manager.inspect(REPO));
  assert.equal(readerCancelled, true); assert.equal(sys.writes(), 1);
});

test('binary metadata asset hanging uses existing locked asset relay without API proxy', async t => {
  const sys = relaySetup(t, {manager: {directAttemptTimeoutMs: 10}, direct(url, init, base) {
    return url.endsWith('/302') ? new Promise(() => {}) : base(url, init);
  }});
  await sys.manager.install(await sys.manager.inspect(REPO));
  assert.deepEqual(sys.relayCalls.map(call => JSON.parse(call.init.body).assetId), [302]);
  assert.equal(sys.writes(), 1);
});

test('progress reflects validation, download and sole write; callback failures cannot bypass checks', async t => {
  const sys = hangingPackage(t); const phases = [];
  await sys.manager.install(await sys.manager.inspect(REPO), {onProgress(phase) {if (phases.at(-1) !== phase) phases.push(phase); throw Error('Presentation listener');}});
  assert.deepEqual(phases, ['verifying', 'downloading', 'relaying', 'downloading', 'verifying', 'installing']); assert.equal(sys.writes(), 1);
});


for (const transport of ['direct','relay']) test(transport + ' package progress counts validated stream bytes and uses locked size without Content-Length', async t => {
 const f=fixture(), events=[];
 const streamed=(bytes,url)=>response(new ReadableStream({start(controller){controller.enqueue(bytes.slice(0,100));controller.enqueue(bytes.slice(100));controller.close();}}),url);
 const sys=relaySetup(t,{fixture:f,direct(url,init,base){
  if(url.endsWith('/302')) return base(url,init);
  if(transport==='direct') return streamed(f.bytes,url);
  throw new TypeError('fixture CORS rejection');
 },reply(bytes,body,url){return streamed(bytes,url);}});
 const candidate=await sys.manager.inspect(REPO);
 await sys.manager.install(candidate,{onProgress(phase,detail){events.push({phase,detail});}});
 assert.deepEqual(events.filter(e=>e.detail).map(e=>e.detail),[
  {receivedBytes:0,totalBytes:f.bytes.length},{receivedBytes:100,totalBytes:f.bytes.length},{receivedBytes:f.bytes.length,totalBytes:f.bytes.length}]);
 assert.equal(events.at(-1).phase,'installing');assert.equal(sys.writes(),1);
 const lastBytes=events.findLastIndex(e=>e.detail);
 assert.ok(events.slice(lastBytes+1).some(e=>e.phase==='verifying'));
});

test('partial direct body then network failure resets byte progress for safe Relay', async t => {
 const f=fixture(), received=[];
 const sys=relaySetup(t,{fixture:f,direct(url,init,base){
  if(url.endsWith('/302'))return base(url,init);
  let pulls=0;return response(new ReadableStream({pull(controller){if(pulls++===0)controller.enqueue(f.bytes.slice(0,100));else controller.error(new TypeError('fixture body failed'));}}),url);
 }});
 await sys.manager.install(await sys.manager.inspect(REPO),{onProgress(phase,detail){if(detail)received.push(detail.receivedBytes);}});
 assert.deepEqual(received,[0,100,0,f.bytes.length]);assert.equal(sys.writes(),1);
});

test('download reaching 100 percent cannot bypass a subsequent package hash failure', async t => {
 const f=fixture(), received=[];let sys;
 sys=setup(t,f,{trees:[other()],fetch:async(url,init)=>{
  if(url.endsWith('/assets/301')){const bad=f.bytes.slice();bad[bad.length-1]^=1;return response(bad,url);}
  return sys.baseRequest(url,init);
 }});
 await assert.rejects(sys.manager.install(await sys.manager.inspect(REPO),{onProgress(phase,detail){if(detail)received.push(detail.receivedBytes);}}),code('hash'));
 assert.equal(received.at(-1),f.bytes.length);assert.equal(sys.writes(),0);
});

// Simulated transport time, real stream/hash/Release/write boundaries.
const flushTransfer = async () => {for (let i = 0; i < 3; i++) await new Promise(resolve => setImmediate(resolve));};
const waitTransfer = async check => {for(let i=0;i<1000&&!check();i++)await new Promise(resolve=>setImmediate(resolve));assert.ok(check(),'transfer stage reached');await flushTransfer();};
async function controlledRelay(t, overrides = {}) {
  let stream, cancelled = false, relaySignal;
  const sys = relaySetup(t, {manager: {assetTimeoutMs: undefined, ...overrides},
    direct(url, init, base) {if (url.endsWith('/302')) return base(url, init); throw TypeError('fixture CORS');},
    reply(bytes, body, url, init) {
      relaySignal = init.signal;
      return response(new ReadableStream({start(controller) {stream = controller;}, cancel() {cancelled = true;}}), url);
    }});
  const candidate = await sys.manager.inspect(REPO);
  t.mock.timers.enable({apis: ['setTimeout']});
  return {...sys, candidate, stream: () => stream, cancelled: () => cancelled, relaySignal: () => relaySignal};
}

test('relay keeps receiving for 100 seconds: crosses old 60s cap and installs once', async t => {
  const sys = await controlledRelay(t), events = [];
  const job = sys.manager.install(sys.candidate, {onProgress(phase, detail) {if (detail) events.push(detail.receivedBytes);}});
  await waitTransfer(sys.stream);
  const bytes = sys.fixture.bytes, split = Math.ceil(bytes.length / 5);
  for (let offset = 0; offset < bytes.length; offset += split) {
    t.mock.timers.tick(20000); await flushTransfer();
    sys.stream().enqueue(bytes.slice(offset, offset + split)); await flushTransfer();
  }
  sys.stream().close(); await job;
  assert.equal(events.at(-1), bytes.length); assert.equal(sys.writes(), 1);
  assert.equal(sys.manager.isBusy(), false); assert.equal(sys.relaySignal().aborted, false);
  t.mock.timers.tick(600000); await flushTransfer(); assert.equal(sys.writes(), 1);
});

for (const empty of [false, true]) test('relay inactivity preserves the download, including empty chunks=' + empty, async t => {
  const sys = await controlledRelay(t);
  const job = sys.manager.install(sys.candidate);
  await waitTransfer(sys.stream); sys.stream().enqueue(sys.fixture.bytes.slice(0, 10)); await flushTransfer();
  for (let i = 0; i < 2; i++) {
    t.mock.timers.tick(10000); await flushTransfer();
    if (empty) {sys.stream().enqueue(new Uint8Array()); await flushTransfer();}
  }
  t.mock.timers.tick(9999); await flushTransfer(); assert.equal(sys.cancelled(), false);
  t.mock.timers.tick(180000);await flushTransfer();
  assert.equal(sys.relaySignal().aborted,false);assert.equal(sys.writes(),0);
  sys.stream().enqueue(sys.fixture.bytes.slice(10));sys.stream().close();await job;
  assert.equal(sys.writes(),1);assert.equal(sys.manager.isBusy(),false);
});

test('slow relay headers install exactly once', async t => {
  let finish;
  const sys = relaySetup(t, {manager: {assetTimeoutMs: undefined},
    direct(url, init, base) {if (url.endsWith('/302')) return base(url, init); throw TypeError('fixture CORS');},
    reply(bytes, body, url) {return new Promise(resolve => {finish = () => resolve(response(bytes, url));});}});
  const candidate = await sys.manager.inspect(REPO);
  t.mock.timers.enable({apis: ['setTimeout']});
  const job = sys.manager.install(candidate);
  await waitTransfer(()=>finish); t.mock.timers.tick(180000); await flushTransfer();
  assert.equal(sys.writes(),0);assert.equal(sys.relayCalls[0].init.signal.aborted,false);
  finish();await job;assert.equal(sys.writes(),1);
});

for (const kind of ['cancel', 'dispose']) test(kind + ' after relay body progress aborts retained fetch signal and reader', async t => {
  const sys = await controlledRelay(t), controller = new AbortController();
  const job = sys.manager.install(sys.candidate, {signal: controller.signal});
  const rejected = assert.rejects(job, error => error.code === 'cancelled' || error.name === 'AbortError');
  await waitTransfer(sys.stream); sys.stream().enqueue(sys.fixture.bytes.slice(0, 10)); await flushTransfer();
  if (kind === 'cancel') controller.abort(); else sys.manager.dispose();
  await rejected; await flushTransfer();
  assert.equal(sys.cancelled(), true); assert.equal(sys.relaySignal().aborted, true); assert.equal(sys.writes(), 0);
  t.mock.timers.tick(600000); await flushTransfer(); assert.equal(sys.writes(), 0);
});

test('stalled direct body falls back after five seconds without bytes, not during prior progress', async t => {
  let directStream, directCancelled = false;
  const sys = relaySetup(t, {manager: {assetTimeoutMs: undefined}, direct(url, init, base) {
    if (url.endsWith('/302')) return base(url, init);
    return response(new ReadableStream({start(c) {directStream = c;}, cancel() {directCancelled = true;}}), url);
  }});
  const candidate = await sys.manager.inspect(REPO);
  t.mock.timers.enable({apis: ['setTimeout']});
  const job = sys.manager.install(candidate); await waitTransfer(()=>directStream);
  for (let i = 0; i < 4; i++) {t.mock.timers.tick(1000); directStream.enqueue(sys.fixture.bytes.slice(i, i + 1)); await flushTransfer();}
  t.mock.timers.tick(4000); await flushTransfer();
  directStream.enqueue(new Uint8Array()); await flushTransfer();
  t.mock.timers.tick(999); await flushTransfer();
  assert.equal(directCancelled,false); assert.equal(sys.relayCalls.length,0);
  t.mock.timers.tick(1); await job;
  assert.equal(directCancelled, true); assert.equal(sys.relayCalls.length, 1); assert.equal(sys.writes(), 1);
});

for (const cancel of [false, true]) test('slow package digest retains integrity and respects cancellation=' + cancel, async t => {
  const f=fixture(), controller=new AbortController();
  let finish;
  const sys=await controlledRelay(t,{crypto:{subtle:{digest:(algorithm,bytes)=>{
    if (bytes.byteLength !== f.bytes.length || finish) return webcrypto.subtle.digest(algorithm,bytes);
    return new Promise(resolve => {finish=()=>resolve(webcrypto.subtle.digest(algorithm,bytes));});
  }}}});
  const job=sys.manager.install(sys.candidate,{signal:controller.signal});
  await waitTransfer(sys.stream);sys.stream().enqueue(sys.fixture.bytes);sys.stream().close();
  await waitTransfer(()=>finish);t.mock.timers.tick(120000);await flushTransfer();
  assert.equal(sys.writes(),0);
  if(cancel){
    const done=assert.rejects(job,code('cancelled'));controller.abort();await done;
    finish();await flushTransfer();assert.equal(sys.writes(),0);
  }else{
    finish();await job;assert.equal(sys.writes(),1);
  }
});

test('missing saved script is pending, while malformed saved identity is an error',async t=>{
 const missing=setup(t,fixture(),{manager:{readSavedScript:async()=>null}});
 assert.equal((await missing.manager.listInstalled())[0].persistenceState,'pending');
 const wrong=setup(t,fixture(),{manager:{readSavedScript:async()=>({id:'wrong',name:'x',content:'void 0'})}});
 assert.equal((await wrong.manager.listInstalled())[0].persistenceState,'error');
});

test('cancelling initial inspection aborts the real query and ignores a late response',async t=>{
 let signal,finish;const sys=setup(t,fixture(),{fetch:(url,init)=>{signal=init.signal;return new Promise(resolve=>{finish=()=>resolve(response('{}',url));});}});
 const controller=new AbortController(),job=sys.manager.inspect(REPO,{signal:controller.signal});
 const rejected=assert.rejects(job,code('cancelled'));await waitTransfer(()=>signal);controller.abort();await rejected;
 assert.equal(signal.aborted,true);finish();await flushTransfer();assert.equal(sys.writes(),0);
});

test('install persistence confirmation waits for the exact written script without altering the write or its identity', async t => {
  let read = () => null;
  const sys = setup(t, fixture(), {trees:[], manager:{readSavedScript: async id => read(id)}});
  const candidate = await sys.manager.inspect(REPO);
  const installed = await sys.manager.install(candidate);
  assert.equal(installed.persistence, 'unconfirmed');
  assert.equal(sys.writes(), 1);
  let confirmed = false;
  const confirmation = sys.manager.confirmInstallation(installed).then(result => {confirmed = true; return result;});
  await new Promise(resolve => setTimeout(resolve, 8));
  assert.equal(confirmed, false);
  read = id => sys.read().find(script => script.id === id);
  assert.equal((await confirmation).persistence, 'confirmed');
  assert.equal(sys.writes(), 1);
  assert.equal(sys.read()[0].id, installed.instanceId);
});

test('install readback rejects a different version and leaves the host write in place for recovery', async t => {
  const sys = setup(t, fixture(), {trees:[], manager:{readSavedScript: async id => script('1.0.1',{id})}});
  const installed = await sys.manager.install(await sys.manager.inspect(REPO));
  await assert.rejects(() => sys.manager.confirmInstallation(installed), code('changed'));
  assert.equal(sys.writes(), 1);
  assert.equal(sys.read()[0].id, installed.instanceId);
});

for (const registry of ['', 'https://relay.example']) test('steady direct package bytes complete past five seconds with Registry='+Boolean(registry), async t=>{
  const f=fixture(),received=[];
  let sys,stream,cancelled=false,relayCalls=0;
  sys=setup(t,f,{trees:[],manager:{assetTimeoutMs:undefined,getRegistryBaseURL:()=>registry},fetch:(url,init)=>{
    if(url.endsWith('/api/packages/github/asset')){relayCalls++;throw Error('steady direct must not contact Registry');}
    if(url===API+'/releases/assets/301')return response(new ReadableStream({
      start(controller){stream=controller;},cancel(){cancelled=true;},
    }),url);
    return sys.baseRequest(url,init);
  }});
  const candidate=await sys.manager.inspect(REPO);
  t.mock.timers.enable({apis:['setTimeout']});
  let failure;
  const job=sys.manager.install(candidate,{onProgress(_phase,detail){if(detail)received.push(detail.receivedBytes);}});
  void job.catch(error=>{failure=error;});
  await waitTransfer(()=>stream);
  let offset=0;
  const total=f.bytes.length;
  for(const end of [50,100,150,200,250,total]){
    t.mock.timers.tick(registry ? 1000 : 90000);await flushTransfer();
    assert.equal(failure,undefined);
    assert.equal(cancelled,false);
    stream.enqueue(f.bytes.slice(offset,end));offset=end;
    await flushTransfer();
  }
  stream.close();
  const result=await job;
  assert.equal(received.at(-1),total);
  assert.equal(relayCalls,0);
  assert.equal(sys.writes(),1);
  assert.equal((await sys.manager.confirmInstallation(result)).persistence,'confirmed');
  assert.equal(sys.read()[0].content,f.packageScript.content);
});

test('steady direct package bytes complete past the former 600 second outer deadline', async t=>{
  const f=fixture();
  let sys,stream,cancelled=false;
  sys=setup(t,f,{trees:[],manager:{assetTimeoutMs:undefined},fetch:(url,init)=>{
    if(url===API+'/releases/assets/301')return response(new ReadableStream({
      start(controller){stream=controller;},cancel(){cancelled=true;},
    }),url);
    return sys.baseRequest(url,init);
  }});
  const candidate=await sys.manager.inspect(REPO);
  t.mock.timers.enable({apis:['setTimeout']});
  let failure;
  const job=sys.manager.install(candidate);
  void job.catch(error=>{failure=error;});
  await waitTransfer(()=>stream);
  const chunks=151;
  for (let i=0;i<chunks;i++){
    t.mock.timers.tick(4000);await flushTransfer();
    assert.equal(failure,undefined);
    assert.equal(cancelled,false);
    const end=i===chunks-1?f.bytes.length:i+1;
    stream.enqueue(f.bytes.slice(i,end));await flushTransfer();
  }
  stream.close();await job;assert.equal(sys.writes(),1);
});

test('steady Registry bytes complete past the former 600 second outer deadline', async t=>{
  const sys=await controlledRelay(t);
  let failure;
  const job=sys.manager.install(sys.candidate);
  void job.catch(error=>{failure=error;});
  await waitTransfer(sys.stream);
  for (let i=0;i<31;i++){
    t.mock.timers.tick(20000);await flushTransfer();
    assert.equal(failure,undefined);
    assert.equal(sys.cancelled(),false);
    sys.stream().enqueue(sys.fixture.bytes.slice(i,i===30?sys.fixture.bytes.length:i+1));await flushTransfer();
  }
  sys.stream().close();await job;assert.equal(sys.writes(),1);
});

for(const end of ['cancel','too-large']) test('direct package reader stops after real progress on '+end,async t=>{
  const f=fixture(), controller=new AbortController();
  let sys,stream,requestSignal,cancelled=false,relayCalls=0;
  sys=setup(t,f,{trees:[],manager:{getRegistryBaseURL:()=>'https://relay.example'},fetch:(url,init)=>{
    if(url.endsWith('/api/packages/github/asset')){relayCalls++;throw Error('unexpected Registry request');}
    if(url===API+'/releases/assets/301'){
      requestSignal=init.signal;
      return response(new ReadableStream({start(c){stream=c;},cancel(){cancelled=true;}}),url);
    }
    return sys.baseRequest(url,init);
  }});
  const candidate=await sys.manager.inspect(REPO);
  const job=sys.manager.install(candidate,{signal:controller.signal});
  const stopped=assert.rejects(job,error=>end==='cancel'?(error.code==='cancelled'||error.name==='AbortError'):error.code==='size');
  await waitTransfer(()=>stream);
  stream.enqueue(f.bytes.slice(0,10)); await flushTransfer();
  if(end==='cancel')controller.abort();
  else stream.enqueue(f.bytes);
  await stopped;await flushTransfer();
  assert.equal(cancelled,true);
  assert.equal(requestSignal.aborted,end==='cancel');
  assert.equal(relayCalls,0);assert.equal(sys.writes(),0);assert.equal(sys.manager.isBusy(),false);
});

for (const operation of ['install', 'update', 'already saved', 'missed event', 'cancel']) {
  test('deferred native settings · '+operation+' confirms once after the write, never on the old disk snapshot',async t=>{
    t.mock.timers.enable({apis:['setTimeout']});
    let revision=0, watch, reads=0, sys, disk=null;
    const manager={
      getHostSaveRevision:()=>revision,
      watchHostSave(notify){watch=notify;return()=>{watch=null;};},
      async readSavedScript(){reads++;return disk;},
    };
    const ctrl=new AbortController();
    if(operation==='update')disk=script();
    sys=setup(t,fixture(),{trees:disk?[disk]:[],manager});
    const initial=operation==='update'?1:0;
    let job;
    if(initial) job=sys.manager.update(ID,undefined,{signal:ctrl.signal});
    else {
      const result=await sys.manager.install(await sys.manager.inspect(REPO));
      if(operation==='already saved'){revision++;disk=sys.read()[0];}
      job=sys.manager.confirmInstallation(result,{signal:ctrl.signal});
    }
    if(operation!=='already saved'){
      await waitTransfer(()=>watch);
      assert.equal(reads,initial,'no full settings read while a native save is still queued');
      if(operation==='cancel'){
        ctrl.abort();await assert.rejects(job,code('cancelled'));assert.equal(reads,initial);
        assert.equal(watch,null);return;
      }
      disk=sys.read()[0];
      if(operation==='missed event')t.mock.timers.tick(120000);
      else {revision++;watch();}
    }
    assert.equal((await job).persistence,'confirmed');
    assert.equal(watch,null);assert.equal(reads,initial+1);assert.equal(sys.writes(),1);
  });
}
