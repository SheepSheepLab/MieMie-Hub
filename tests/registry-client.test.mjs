import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {createRegistryClient,registryBaseURL} from '../src/registry-client.js';
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
const tick=()=>new Promise(r=>setImmediate(r));
function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};}
function fixture(handler,{exchange={},clientOptions={}}={}){
 const host=new EventTarget();host.location={origin:'https://tavern.example'};host.btoa=x=>Buffer.from(x,'binary').toString('base64');
 let navigation=deferred(),href='';
 const popup={closed:false,location:{get href(){return href;},set href(value){href=value;if(value)navigation.resolve(value);}},close(){this.closed=true;}};
 host.open=()=>{navigation=deferred();popup.closed=false;href='';return popup;};
 const requests=[];let challenge, loggedIn=false;
 const client=createRegistryClient({host,crypto:webcrypto,timeoutMs:30,loginTimeoutMs:1000,fetch:async(url,init)=>{requests.push({url,init});
  if(url.endsWith('/api/auth/start')){challenge=JSON.parse(init.body).codeChallenge;return json({requestId:'request',authorizationUrl:'https://registry.example/api/auth/authorize?requestId=request'});}
  if(url.endsWith('/api/auth/exchange')){const body=JSON.parse(init.body);assert.equal(Buffer.from(await webcrypto.subtle.digest('SHA-256',new TextEncoder().encode(body.codeVerifier))).toString('base64url'),challenge);loggedIn=true;return json({token:'test-opaque-registry-session',profile:{displayName:'Development Fixture',avatarUrl:null},isAdmin:false,...exchange});}
  if(url.endsWith('/api/me')&&loggedIn){loggedIn=false;return json({profile:exchange.profile||{displayName:'Development Fixture',avatarUrl:null},isAdmin:false});}
  return handler?handler(url,init):json({ok:true});
 },...clientOptions});client.setBase('https://registry.example');
 function message(overrides={}){const event=new Event('message');Object.assign(event,{origin:'https://registry.example',source:popup,data:{type:'miemie-registry-auth',requestId:'request',code:'bridge-code'},...overrides});host.dispatchEvent(event);}
 // The client installs its message listener before navigating the popup.
 // Observe early rejection too; cancellation must not leave a readiness wait hanging.
 const ready=pending=>Promise.race([navigation.promise,pending.then(()=>{throw Error('Login completed before authorization navigation.');})]);
 async function login(){const promise=client.login();await ready(promise);message();return promise;}
 return {client,host,popup,requests,message,login,ready};
}
test('Registry base is explicit HTTPS or loopback development; no credential or URL injection',()=>{
 assert.equal(registryBaseURL('https://registry.example/'),'https://registry.example');assert.equal(registryBaseURL('http://127.0.0.1:8787'),'http://127.0.0.1:8787');
 for(const bad of ['http://remote.example','https://user:password@registry.example','https://registry.example/path','https://registry.example?secret=x'])assert.throws(()=>registryBaseURL(bad));
});
test('public catalog sends no session and offline failure leaves client usable',async()=>{let failed=true;const f=fixture(()=>{if(failed)throw Error('offline');return json({items:[]});});await assert.rejects(f.client.api('/api/catalog'),/offline/);failed=false;assert.deepEqual(await f.client.api('/api/catalog'),{items:[]});assert.ok(f.requests.every(x=>!x.init.headers.Authorization&&x.init.credentials==='omit'));f.client.dispose();});
test('popup login validates Registry origin, window and requestId; PKCE then memory-only session',async()=>{
 const f=fixture();const pending=f.client.login();assert.equal(f.client.login(),pending);await f.ready(pending);
 f.message({origin:'https://evil.example'});f.message({source:{}});f.message({data:{type:'miemie-registry-auth',requestId:'wrong',code:'x'}});await tick();assert.equal(f.requests.filter(x=>x.url.endsWith('/exchange')).length,0);
 f.message();await pending;assert.equal(f.client.getIdentity().profile.displayName,'Development Fixture');await f.client.api('/api/submissions',{authenticated:true});await f.client.api('/api/catalog');
 assert.equal(f.requests.at(-2).init.headers.Authorization,'Bearer test-opaque-registry-session');assert.equal(f.requests.at(-1).init.headers.Authorization,undefined);assert.equal(f.popup.closed,true);f.client.dispose();
});
test('401 clears expired session, logout revokes and changing Registry clears credentials',async()=>{let status=200;const f=fixture(()=>json({error:{message:'expired'}},status));await f.login();status=401;await assert.rejects(f.client.api('/api/me',{authenticated:true}),/expired/);assert.equal(f.client.getIdentity(),null);f.client.dispose();
 const other=fixture();await other.login();await other.client.logout();assert.equal(other.client.getIdentity(),null);assert.ok(other.requests.some(x=>x.url.endsWith('/api/auth/logout')&&x.init.headers.Authorization));other.client.dispose();
 const changed=fixture();await changed.login();changed.client.setBase('https://other.example');assert.equal(changed.client.getIdentity(),null);changed.client.dispose();});
test('only explicit cancellation or teardown cancels a non-cooperative Registry request',async()=>{let signal;const f=fixture((u,i)=>{signal=i.signal;return new Promise(()=>{});});const stop=new AbortController();const first=f.client.api('/api/catalog',{signal:stop.signal});await new Promise(r=>setTimeout(r,45));assert.equal(signal.aborted,false);stop.abort();await assert.rejects(first,/取消/);assert.equal(signal.aborted,true);const p=f.client.api('/api/catalog');f.client.dispose();await assert.rejects(p,/取消/);});
test('malformed large data and API path injection fail safely',async()=>{const f=fixture(()=>new Response(new Uint8Array(2*1024*1024+1)));await assert.rejects(f.client.api('/api/catalog'),/格式异常/);await assert.rejects(f.client.api('//evil.example'),/路径/);f.client.dispose();const g=fixture(()=>new Response('not-json'));await assert.rejects(g.client.api('/api/catalog'),/格式/);g.client.dispose();});

test('authorized Catalog uses only the opaque Registry session; anonymous Catalog stays public',async()=>{
 const f=fixture();await f.client.api('/api/catalog',{authenticated:'optional'});assert.equal(f.requests.at(-1).init.headers.Authorization,undefined);
 await f.login();await f.client.api('/api/catalog',{authenticated:'optional'});assert.equal(f.requests.at(-1).init.headers.Authorization,'Bearer test-opaque-registry-session');assert.equal(f.requests.at(-1).init.credentials,'omit');f.client.dispose();
});
test('logout immediately clears UI identity and discards a delayed authorized Catalog response',async()=>{
 let finish;const f=fixture(url=>url.includes('/api/catalog')?new Promise(r=>{finish=r;}):json({ok:true}));await f.login();const seen=[];f.client.subscribe(identity=>seen.push(identity));
 const request=f.client.api('/api/catalog',{authenticated:'optional'});await f.client.logout();assert.equal(f.client.getIdentity(),null);assert.equal(seen.at(-1),null);
 finish(json({items:[{name:'Restricted Development Fixture'}]}));await assert.rejects(request,/登录状态已改变/);f.client.dispose();
});
test('a stale 401 or me response cannot clear or resurrect a different login',async t=>{
 // This test controls response order, not elapsed time. Keep the configured
 // deadlines intact while preventing them from racing deliberate held responses.
 t.mock.timers.enable({apis:['setTimeout','setInterval']});
 const response=deferred(),started=deferred();
 const f=fixture(url=>{if(url.endsWith('/api/me')){started.resolve();return response.promise;}return json({ok:true});});
 await f.login();const pending=assert.rejects(f.client.me(),/登录状态已改变/);await started.promise;
 await f.client.logout();await f.login();response.resolve(json({error:'stale expired session'},401));await pending;
 assert.equal(f.client.getIdentity().profile.displayName,'Development Fixture');f.client.dispose();
 const otherResponse=deferred(),otherStarted=deferred();
 const g=fixture(url=>{if(url.endsWith('/api/me')){otherStarted.resolve();return otherResponse.promise;}return json({ok:true});});
 await g.login();const me=assert.rejects(g.client.me(),/登录状态已改变/);await otherStarted.promise;
 await g.client.logout();otherResponse.resolve(json({profile:{displayName:'Old Profile'}}));await me;
 assert.equal(g.client.getIdentity(),null);g.client.dispose();
});
test('session deadline notifies the UI without waiting for another API call',async()=>{
 const f=fixture(undefined,{exchange:{expiresAt:new Date(Date.now()+80).toISOString()}});const seen=[];f.client.subscribe(identity=>seen.push(identity));await f.login();assert.ok(f.client.getIdentity());
 await new Promise(r=>setTimeout(r,100));assert.equal(f.client.getIdentity(),null);assert.equal(seen.at(-1),null);await f.client.api('/api/catalog',{authenticated:'optional'});assert.equal(f.requests.at(-1).init.headers.Authorization,undefined);f.client.dispose();
});
test('public profile projection excludes identity, email and OAuth fields even from a malformed server',async t=>{
 t.mock.timers.enable({apis:['setTimeout','setInterval']});
 const preparation=deferred(),entered=deferred();let first=true;
 const crypto={getRandomValues:x=>webcrypto.getRandomValues(x),subtle:{digest:async(...args)=>{if(first){first=false;entered.resolve();await preparation.promise;}return webcrypto.subtle.digest(...args);}}};
 const f=fixture(undefined,{clientOptions:{crypto},exchange:{profile:{displayName:'Visible Fixture',avatarUrl:'/api/avatars/test',id:'123456789012345678',email:'private@example.invalid',access_token:'test-only-oauth'}}});
 const pending=f.login();await entered.promise;assert.equal(f.requests.length,0);assert.equal(f.client.getIdentity(),null);
 preparation.resolve();await pending;
 assert.deepEqual(f.client.getIdentity().profile,{displayName:'Visible Fixture',avatarUrl:'/api/avatars/test'});assert.doesNotMatch(JSON.stringify(f.client.getIdentity()),/private|123456|access_token/);f.client.dispose();
});
test('logout during initial PKCE preparation cannot complete a stale login',async()=>{
 let digest;const crypto={getRandomValues:x=>webcrypto.getRandomValues(x),subtle:{digest:()=>new Promise(r=>{digest=r;})}};
 const f=fixture(undefined,{clientOptions:{crypto}});const pending=f.client.login();await f.client.logout();digest(new Uint8Array(32));await assert.rejects(pending,/登录上下文已改变/);assert.equal(f.requests.length,0);assert.equal(f.popup.closed,true);assert.equal(f.client.getIdentity(),null);f.client.dispose();
});
test('default Registry URL is public build configuration and can be overridden without a login',()=>{
 const client=createRegistryClient({defaultBaseURL:'https://registry.example'});assert.equal(client.getBase(),'https://registry.example');assert.equal(client.getDefaultBase(),'https://registry.example');client.setBase('http://127.0.0.1:8787');assert.equal(client.getBase(),'http://127.0.0.1:8787');client.dispose();
 const empty=createRegistryClient();assert.equal(empty.getBase(),'');empty.dispose();assert.throws(()=>createRegistryClient({defaultBaseURL:'https://secret@registry.example'}));
});

function pollingFixture({readyAfter=2,timeout=300,requestTimeout=200,complete,me}={}) {
 const host=new EventTarget();host.location={origin:'http://127.0.0.1:8000'};host.btoa=x=>Buffer.from(x,'binary').toString('base64');
 const popup={closed:true,location:{href:''},close(){}};host.open=()=>popup;
 const requests=[],changes=[];let count=0,challenge;
 const client=createRegistryClient({host,crypto:webcrypto,loginPollMs:5,loginTimeoutMs:timeout,timeoutMs:requestTimeout,onChange:x=>changes.push(x),fetch:async(url,init)=>{
  requests.push({url,init});assert.equal(init.credentials,'omit');assert.equal(init.mode,'cors');
  if(url.endsWith('/start')){challenge=JSON.parse(init.body).codeChallenge;return json({requestId:'r'.repeat(43),authorizationUrl:'https://registry.example/api/auth/authorize?requestId='+'r'.repeat(43),handoff:'poll-v1'});}
  if(url.endsWith('/complete')){const body=JSON.parse(init.body);assert.equal(Buffer.from(await webcrypto.subtle.digest('SHA-256',new TextEncoder().encode(body.codeVerifier))).toString('base64url'),challenge);assert.equal(init.headers.Authorization,undefined);if(complete)return complete();return ++count<readyAfter?json({status:'pending'},202):json({token:'fixture-session',profile:{displayName:'Old'},expiresAt:new Date(Date.now()+60000).toISOString()});}
  if(url.endsWith('/me')){assert.equal(init.headers.Authorization,'Bearer fixture-session');return me?me():json({profile:{displayName:'Current Fixture',avatarUrl:'/api/avatars/fixture'}});}
  return json({ok:true});
 }});client.setBase('https://registry.example');return {host,client,requests,changes};
}
test('detached popup with no message completes via PKCE polling, me, and UI subscription',async()=>{
 const f=pollingFixture();try{const pending=f.client.login();assert.equal(pending,f.client.login());const identity=await pending;assert.equal(identity.profile.displayName,'Current Fixture');assert.equal(f.changes.at(-1),identity);assert.equal(f.requests.filter(x=>x.url.endsWith('/complete')).length,2);const n=f.requests.length;f.host.dispatchEvent(new Event('focus'));await new Promise(r=>setTimeout(r,20));assert.equal(f.requests.length,n);}finally{f.client.dispose();}
});
test('scan login exposes only a validated, one-time URL and completes without opening a window',async()=>{
 const f=pollingFixture();f.host.open=()=>assert.fail('Scan must not open a window');
 try{
  const shown=[];
  const identity=await f.client.login({onAuthorizationUrl:url=>{assert.equal(f.client.getIdentity(),null);shown.push(url);}});
  assert.deepEqual(shown,['https://registry.example/api/auth/authorize?requestId='+'r'.repeat(43)]);
  assert.equal(identity.profile.displayName,'Current Fixture');assert.equal(f.changes.filter(Boolean).length,1);
  assert.deepEqual(f.requests.map(r=>new URL(r.url).pathname),['/api/auth/start','/api/auth/complete','/api/auth/complete','/api/me']);
 }finally{f.client.dispose();}
 const legacy=fixture();legacy.host.open=()=>assert.fail('Scan must not open a window');
 try{await assert.rejects(legacy.client.login({onAuthorizationUrl:()=>assert.fail('Legacy handoff cannot supply a QR code')}),/不支持跨浏览器授权/);}
 finally{legacy.client.dispose();}
});
test('returning from an external browser resumes authorization immediately',async()=>{
 const f=pollingFixture({readyAfter:1,timeout:1000});
 f.host.document=new EventTarget();f.host.document.visibilityState='hidden';
 f.host.open=()=>assert.fail('External authorization must not open a popup');
 try{
  const prepared=deferred();
  const pending=f.client.login({onAuthorizationUrl:prepared.resolve});
  await prepared.promise;
  assert.equal(f.requests.length,1);
  f.host.document.visibilityState='visible';f.host.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal((await pending).profile.displayName,'Current Fixture');
  assert.deepEqual(f.requests.map(r=>new URL(r.url).pathname),['/api/auth/start','/api/auth/complete','/api/me']);
 }finally{f.client.dispose();}
});
test('canceling scan during account verification cannot publish a late identity and allows retry',async()=>{
 const started=deferred(),response=deferred();
 let calls=0;const f=pollingFixture({readyAfter:1,me:()=>{if(++calls===1){started.resolve();return response.promise;}return json({profile:{displayName:'Retried'}});}});
 f.host.open=()=>assert.fail('Scan must not open a window');
 const controller=new AbortController(),onAuthorizationUrl=()=>{};
 try{
  const pending=assert.rejects(f.client.login({onAuthorizationUrl,signal:controller.signal}),/取消/);
  await started.promise;controller.abort();await pending;
  response.resolve(json({profile:{displayName:'Late'}}));
  assert.equal(f.client.getIdentity(),null);assert.ok(f.changes.every(x=>x===null));
  assert.equal((await f.client.login({onAuthorizationUrl})).profile.displayName,'Retried');
 }finally{f.client.dispose();}
});
test('handoff expiry and teardown stop future requests without resurrecting identity',async()=>{
 const f=pollingFixture({readyAfter:10000,timeout:30});await assert.rejects(f.client.login(),/过期/);const n=f.requests.length;await new Promise(r=>setTimeout(r,20));assert.equal(f.requests.length,n);assert.equal(f.client.getIdentity(),null);f.client.dispose();
 const started=deferred(),response=deferred();const g=pollingFixture({complete:()=>{started.resolve();return response.promise;}});
 const pending=assert.rejects(g.client.login(),/取消/);await started.promise;g.client.dispose();await pending;
 response.resolve(json({token:'late',profile:{displayName:'Late'}}));await tick();assert.equal(g.client.getIdentity(),null);assert.ok(g.changes.every(x=>x===null));
});
test('logout or Registry switch cancels polling and late result; failed me never publishes identity',async()=>{
 const started=deferred(),response=deferred();const f=pollingFixture({complete:()=>{started.resolve();return response.promise;}});
 const pending=assert.rejects(f.client.login(),/取消/);await started.promise;await f.client.logout();await pending;
 response.resolve(json({token:'late',profile:{displayName:'Late'}}));await tick();assert.equal(f.client.getIdentity(),null);f.client.dispose();
 const otherStarted=deferred(),otherResponse=deferred();const g=pollingFixture({complete:()=>{otherStarted.resolve();return otherResponse.promise;}});
 const changed=assert.rejects(g.client.login(),/取消/);await otherStarted.promise;g.client.setBase('https://other.example');await changed;
 otherResponse.resolve(json({token:'late',profile:{displayName:'Late'}}));await tick();assert.equal(g.client.getIdentity(),null);g.client.dispose();
 const h=pollingFixture({readyAfter:1,me:()=>json({error:'expired'},401)});await assert.rejects(h.client.login(),/expired/);assert.equal(h.client.getIdentity(),null);assert.ok(h.changes.every(x=>x===null));h.client.dispose();
});

test('catalog identity is normalized from the server row, including legacy list/detail and submission responses',async()=>{
 let value={items:[]};const f=fixture(()=>json(value));
 try {
  for(const path of ['/api/catalog?page=1','/api/submissions']){
   value={items:[{id:'official',classification:'official',author:'星夜'},
    {id:'community',classification:'community',author:'SheepSheep',submitter:{displayName:'SheepSheep'}},
    {id:'legacy',official:true,github:{manifest:{classification:'official'}}},
    {id:'unknown',classification:'bundled'},{id:'boolean',classification:true},
    {id:'null',classification:null},{id:'empty',classification:''},{id:'malformed',classification:'official123'}]};
   const items=(await f.client.api(path)).items;
   assert.deepEqual(items.map(x=>x.classification),['official','community','community','community','community','community','community','community']);
   assert.equal(items[0].author,'星夜');assert.equal(items[1].submitter.displayName,'SheepSheep');
  }
  value={id:'detail',github:{manifest:{official:true}}};assert.equal((await f.client.api('/api/catalog/detail')).classification,'community');
  value={id:'detail',classification:'official'};assert.equal((await f.client.api('/api/catalog/detail')).classification,'official');
  value={manifest:{classification:'official'}};assert.equal((await f.client.api('/api/github/preview?url=fixture')).classification,undefined);
 }finally{f.client.dispose();}
});

test('authenticated status preserves Owner and explicit banned; old servers never infer banned from canSubmit',async()=>{
 let flags={isAdmin:true,isOwner:true,banned:false,canSubmit:true};
 const f=pollingFixture({readyAfter:1,me:()=>json({profile:{displayName:'Status Fixture'},...flags})});
 try{
  await f.client.login();assert.equal(f.client.getIdentity().isOwner,true);assert.equal(f.client.getIdentity().isAdmin,true);assert.equal(f.client.getIdentity().banned,false);
  flags={...flags,banned:true,canSubmit:false};await f.client.me();assert.equal(f.client.getIdentity().banned,true);assert.equal(f.client.getIdentity().isOwner,true);
  flags={canSubmit:false};await f.client.me();assert.equal(f.client.getIdentity().banned,false);assert.equal(f.client.getIdentity().canSubmit,false);
  flags={banned:'true',isAdmin:'true'};await f.client.me();assert.equal(f.client.getIdentity().banned,false);assert.equal(f.client.getIdentity().isAdmin,false);
 }finally{f.client.dispose();}
});


test('temporary authorization polling and profile network failures recover without early signed-in state',async()=>{
 let polls=0,profiles=0;const f=pollingFixture({complete:()=>{
  if(++polls<=4)throw new TypeError('Failed to fetch');
  return polls===5?json({status:'pending'},202):json({token:'fixture-session',profile:{displayName:'Exchange'}});
 },me:()=>{assert.equal(f.client.getIdentity(),null);if(++profiles<=4)throw new TypeError('Network lost');return json({profile:{displayName:'Verified'}});}});
 try{const identity=await f.client.login();assert.equal(identity.profile.displayName,'Verified');assert.equal(polls,6);assert.equal(profiles,5);assert.equal(f.changes.filter(Boolean).length,1);}finally{f.client.dispose();}
});
test('persistent transport failure is bounded and reports the failing login stage',async()=>{
 const f=pollingFixture({complete:()=>{throw new TypeError('secret raw network diagnostic');}});
 try{await assert.rejects(f.client.login(),error=>{assert.match(error.message,/接收授权结果失败/);assert.doesNotMatch(error.message,/secret|codeVerifier|fixture-session/);return true;});assert.ok(f.requests.filter(r=>r.url.endsWith('/complete')).length>3);assert.equal(f.client.getIdentity(),null);}finally{f.client.dispose();}
 const g=pollingFixture({complete:()=>json({token:'fixture-session',profile:{displayName:'Old'},expiresAt:new Date(Date.now()+100).toISOString()}),me:()=>{throw new TypeError('Failed to fetch');}});
 try{await assert.rejects(g.client.login(),/会话已过期/);assert.ok(g.requests.some(r=>r.url.endsWith('/me')));assert.ok(g.changes.every(x=>x===null));await assert.rejects(g.client.api('/api/submissions',{authenticated:true}),/请先/);}finally{g.client.dispose();}
});
test('consumed handoffs and rejected sessions are never retried or accepted as logged in',async()=>{
 let n=0;const f=pollingFixture({complete:()=>{if(++n===1)throw new TypeError('response lost');return json({error:{message:'登录结果已使用，请重新登录'}},400);}});
 try{await assert.rejects(f.client.login(),/登录结果已使用/);assert.equal(n,2);assert.equal(f.client.getIdentity(),null);}finally{f.client.dispose();}
 const g=pollingFixture({readyAfter:1,me:()=>json({error:'denied'},403)});
 try{await assert.rejects(g.client.login(),/确认账号状态失败.*denied/);assert.equal(g.requests.filter(r=>r.url.endsWith('/me')).length,1);assert.equal(g.client.getIdentity(),null);}finally{g.client.dispose();}
});
test('logout during profile retry cancels future attempts and cannot publish stale identity',async()=>{
 const started=deferred();let attempts=0;const f=pollingFixture({readyAfter:1,me:()=>{attempts++;started.resolve();throw new TypeError('offline');}});
 try{const pending=assert.rejects(f.client.login(),/取消|上下文/);await started.promise;await f.client.logout();await pending;await new Promise(r=>setTimeout(r,20));assert.equal(attempts,1);assert.equal(f.client.getIdentity(),null);assert.ok(f.changes.every(x=>x===null));}finally{f.client.dispose();}
});

test('a real transport failure retries; an accepted but slow poll is never replayed or cut off by handoff expiry',async()=>{
 let calls=0;const f=pollingFixture({timeout:100,requestTimeout:30,complete:async()=>{
  if(++calls===1)throw new TypeError('network unavailable');
  await new Promise(r=>setTimeout(r,190));return json({token:'fixture-session',profile:{displayName:'Exchange'}});
 }});
 try{const result=await f.client.login();assert.equal(calls,2);assert.equal(result.profile.displayName,'Current Fixture');assert.equal(f.changes.filter(Boolean).length,1);}finally{f.client.dispose();}
});

test('catalog keeps a complete valid response larger than 2 MiB including a split UTF-8 character', async () => {
 const description = '界'.repeat(750000) + '🌙尾';
 const bytes = new TextEncoder().encode(JSON.stringify({items:[{description}]}));
 const f = fixture(()=>new Response(new ReadableStream({start(stream){
   stream.enqueue(bytes.slice(0,31));
   stream.enqueue(bytes.slice(31));
   stream.close();
 }}),{headers:{'content-length': String(bytes.byteLength)}}),{clientOptions:{timeoutMs:undefined}});
 try {assert.equal((await f.client.api('/api/catalog')).items[0].description,description);}
 finally {f.client.dispose();}
});

test('slow Registry response stays live after 15 seconds and preserves the complete error advice', async t => {
 t.mock.timers.enable({apis:['setTimeout']});
 const reply=deferred();
 const f=fixture(()=>reply.promise,{clientOptions:{timeoutMs:undefined}});
 const pending=f.client.api('/api/catalog');
 t.mock.timers.tick(16000);
 assert.equal(f.requests.at(-1).init.signal.aborted,false);
 const advice='请核对项目说明。'.repeat(60)+'最后一步是重新选择项目。';
 reply.resolve(json({error:{message:advice}},400));
 try {await assert.rejects(pending,error=>error.message===advice);}
 finally {f.client.dispose();}
});

test('invalid UTF-8 during authorization stops as a malformed response', async () => {
 const f=pollingFixture({complete:()=>new Response(Uint8Array.of(255))});
 try {
  await assert.rejects(f.client.login(),/格式异常/);
  assert.equal(f.requests.filter(r=>r.url.endsWith('/complete')).length,1);
 } finally {f.client.dispose();}
});

test('expiry releases a stalled current-account verification', async () => {
 const f=pollingFixture({complete:()=>json({token:'fixture-session',profile:{displayName:'Old'},expiresAt:new Date(Date.now()+100).toISOString()}),requestTimeout:2000,me:()=>new Promise(()=>{})});
 try {await assert.rejects(f.client.login(),/会话已过期/);assert.equal(f.client.getIdentity(),null);}
 finally {f.client.dispose();}
});
test('logout releases a stalled first authorization request and permits a new login', async () => {
 const began=deferred();
 let attempts = 0;
 const f=fixture(null,{clientOptions:{timeoutMs:undefined,fetch:()=>{
  if (++attempts === 1) {began.resolve();return new Promise(()=>{});}
  return json({error:'第二次已送达'},400);
 }}});
 try {
  const pending=assert.rejects(f.client.login(),/取消|上下文/);
  await began.promise;
  await f.client.logout();
  await pending;
  assert.equal(f.client.getIdentity(),null);
  await assert.rejects(f.client.login(),/第二次已送达/);
 } finally {f.client.dispose();}
});

test('late browser return checks the server bridge once before expiring the original authorization',async()=>{
 const f=pollingFixture({readyAfter:1,timeout:20});
 f.host.document=new EventTarget();f.host.document.visibilityState='hidden';
 const prepared=deferred();
 try{
   const login=f.client.login({onAuthorizationUrl:prepared.resolve});
   login.catch(()=>{});
   await prepared.promise;
   await new Promise(resolve=>setTimeout(resolve,45));
   assert.equal(f.requests.length,1);
   f.host.document.visibilityState='visible';
   f.host.document.dispatchEvent(new Event('visibilitychange'));
   f.host.dispatchEvent(new Event('focus'));
   assert.equal((await login).profile.displayName,'Current Fixture');
   assert.deepEqual(f.requests.map(r=>new URL(r.url).pathname),['/api/auth/start','/api/auth/complete','/api/me']);
 }finally{f.client.dispose()}
});
test('a pending response sent before expiry cannot conceal a grant accepted in the last interval',async()=>{
 let calls=0;
 const f=pollingFixture({timeout:24,complete:async()=>{
   if(++calls===1){await new Promise(resolve=>setTimeout(resolve,45));return json({status:'pending'},202);}
   return json({token:'fixture-session',profile:{displayName:'Approved'}});
 }});
 try{assert.equal((await f.client.login()).profile.displayName,'Current Fixture');assert.equal(calls,2)}
 finally{f.client.dispose()}
});

test('only an actual catalog search gets shortening advice on a 414 or 431, without retry or synthetic data', async ()=>{
  for (const status of [414,431]) {
    const f=fixture(()=>new Response('<html>Too large</html>',{status}));
    const q='目录'.repeat(1200)+'末尾', path='/api/catalog?'+new URLSearchParams({page:'1',pageSize:'12',q,source:''});
    await assert.rejects(f.client.api(path),e=>e.message.includes('HTTP '+status)&&e.message.includes('缩短搜索词'));
    assert.equal(f.requests.length,1);
    assert.equal(f.requests[0].init.method,'GET');
    assert.equal(new URL(f.requests[0].url).searchParams.get('q'),q);
    for(const url of ['/api/catalog?q=&source=','/api/me','/api/github/preview?url=test']){
      await assert.rejects(f.client.api(url),e=>!e.message.includes('缩短搜索词'));
    }
  }
});

test('network error during a catalog search offers shortening without asserting an unknown HTTP status',async()=>{
 const f=fixture(()=>{throw new TypeError('Failed to fetch');});
 await assert.rejects(f.client.api('/api/catalog?q=x'),e=>e.code==='network_unavailable'&&/检查网络或缩短搜索词/.test(e.message)&&!/431|414/.test(e.message));
 await assert.rejects(f.client.api('/api/catalog?q='),e=>e.code==='network_unavailable'&&!/缩短搜索词/.test(e.message));
 assert.equal(f.requests.length,2);
});
