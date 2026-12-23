import {openInstalledDetails} from './fixtures/installed-details.js';
import {readFileSync} from 'node:fs';
import {createNotificationCenter} from '../src/notification-center.js';
import {createExtensionPackageManager} from '../src/extension-packages.js';
import {createHubSavedScriptReader} from '../src/hub-self-update.js';
import test from 'node:test';import assert from 'node:assert/strict';import {JSDOM} from 'jsdom';import {createExtensionCenter} from '../src/extension-center.js';
const tick=()=>new Promise(r=>setImmediate(r));
function enterDiscover(f,value){
 const input=f.body.querySelector('.mm-catalog-search input');
 input.value=value;
 input.dispatchEvent(new f.host.Event('input',{bubbles:true}));
 return input;
}
function openCatalogDetails(f,id){
 f.host.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 f.host.HTMLDialogElement.prototype.close=function(){this.open=false;};
 f.body.querySelector(`[data-catalog-id="${id}"] .mm-catalog-row-open`).click();
 return f.body.querySelector('dialog');
}
const github={id:'dev-github',name:'Development Fixture <script>',description:'Test Data',author:'Fixture Author',sourceType:'github',sourceUrl:'https://github.com/example/extension',submitter:{displayName:'Development Submitter',avatarUrl:null},github:{compatibility:'installable',manifest:{id:'fixture.package'}},status:'listed',moderation:'visible'};
const discord={...github,id:'dev-discord',sourceType:'discord',sourceUrl:'https://discord.com/channels/111111111111111111/222222222222222222',github:null};
function fixture(t,{identity=null,request,defaultBase='',storedBase='https://registry.example',nativeEntries,exportDiagnostics,configureHost,notificationCenter}={}){
 const dom=new JSDOM('<header id="account"></header><div id="body"></div>',{url:'https://tavern.example'}),host=dom.window,body=host.document.querySelector('#body');if(storedBase!==null)host.localStorage.setItem('miemie_registry_url_v1',storedBase);
 const calls=[],listeners=new Set();const notify=()=>{for(const listener of listeners)listener(who);};let base=defaultBase,who=identity,records=[{manifest:{id:'fixture.background',name:'Background Development Fixture',version:'1.0.0'},enabled:true,launcherAvailable:false,state:'enabled'}];
 const registry={setBase(v){if(base!==v){base=v;notify();}},getBase:()=>base,getDefaultBase:()=>defaultBase,getIdentity:()=>who,subscribe(listener){listeners.add(listener);return()=>listeners.delete(listener);},setIdentity(value){who=value;notify();},async login(){who={profile:{displayName:'Development Submitter'}};notify();},async logout(){who=null;notify();},dispose(){calls.push('registry.dispose');},async api(path,options){calls.push({path,options});if(request)return request(path,options);if(path.startsWith('/api/catalog'))return {items:[github,discord],hasMore:false};if(path.startsWith('/api/github/preview'))return {compatibility:'installable'};if(path==='/api/submissions'&&!options?.method)return {items:[github]};return {ok:true};}};
 const runtime={list:()=>records,get:id=>records.find(x=>x.manifest.id===id),open:async id=>{calls.push('open:'+id);return {ok:true};},disable:async id=>{records.find(x=>x.manifest.id===id).enabled=false;},enable:async id=>{records.find(x=>x.manifest.id===id).enabled=true;},uninstall:async id=>{records=records.filter(x=>x.manifest.id!==id);}};
 const packages={exportDiagnostics,async listInstalled(){return [];},async inspect(url){calls.push('inspect:'+url);return {installable:true,id:'fixture.package',manifest:{name:'Development Fixture'},version:'1.0.1'};},async install(candidate){calls.push('install:'+candidate.id);},dispose(){calls.push('packages.dispose');}};
 host.HTMLDialogElement.prototype.showModal??=function(){this.open=true;};
 host.HTMLDialogElement.prototype.close??=function(){this.open=false;};
 configureHost?.(host);
 const account=host.document.querySelector('#account');
 if(notificationCenter)Object.defineProperty(host.document,'hidden',{value:false,configurable:true});
 const notifications=notificationCenter?.registerSource({id:'miemie.hub',label:'MieMie Hub'});
 const center=createExtensionCenter({host,body,notifications,accountContainer:account,runtime,nativeEntries,sources:{list:()=>[],register:async()=>{}},packages,registry,
  watchHostSave(listener){host.addEventListener('settings_updated',listener);return()=>host.removeEventListener('settings_updated',listener);}});
 t.after(()=>{center.dispose();dom.window.close();});
 async function click(text){const b=[...host.document.querySelectorAll('button')].find(x=>x.textContent===text);assert.ok(b,text);b.click();await tick();await tick();}
 async function hostSaved(){host.dispatchEvent(new host.Event('settings_updated'));await tick();}
 return {host,body,account,center,calls,click,runtime,registry,packages,hostSaved};
}
test('discover keeps ordinary-user actions even for owner; source paths and install capability remain distinct',async t=>{const f=fixture(t,{identity:{profile:{displayName:'Development Submitter'}}});await f.center.activate('discover');assert.equal(f.body.querySelector('script'),null);assert.match(f.body.textContent,/Fixture Author/);assert.doesNotMatch(f.body.textContent,/Development Submitter/);assert.equal([...f.body.querySelectorAll('button')].some(b=>/编辑|下架/.test(b.textContent)),false);assert.equal(f.body.querySelector('[data-catalog-id="dev-discord"] a').href,discord.sourceUrl);assert.equal(f.body.querySelector('[data-catalog-id="dev-discord"] [data-package-install]'),null);await f.click('安装');assert.ok(f.calls.includes('inspect:'+github.sourceUrl));assert.ok(f.calls.includes('install:fixture.package'));assert.equal(f.center.getActive(),'installed');});
test('Registry offline is isolated from installed background lifecycle and Core-facing local UI',async t=>{const f=fixture(t,{request:()=>{throw Error('offline');}});await f.center.activate('discover');assert.match(f.body.textContent,/扩展目录无法连接/);await f.center.activate('installed');assert.match(f.body.textContent,/Background Development Fixture/);openInstalledDetails(f.host,'fixture.background');assert.equal([...f.body.querySelectorAll('button')].some(b=>b.textContent==='打开'),false);await f.click('停用');assert.equal(f.runtime.list()[0].enabled,false);await f.click('启用');assert.equal(f.runtime.list()[0].enabled,true);await f.click('Runtime 注销');assert.equal(f.runtime.list().length,0);});
test('mine login and editing controls stay separate; admin-hidden records cannot claim relisting',async t=>{const f=fixture(t,{request:path=>path.startsWith('/api/github/preview')?{compatibility:'installable'}:{items:[{...github,moderation:'hidden',moderationReason:'Development moderation fixture'}]}});await f.center.activate('mine');assert.match(f.body.textContent,/使用右上角 Discord 登录入口后/);await f.click('Discord 登录');await f.click('授权窗口登录');assert.ok([...f.body.querySelectorAll('button')].some(x=>x.textContent==='编辑'));assert.equal([...f.body.querySelectorAll('button')].some(x=>x.textContent==='下架'||x.textContent==='重新上架'),false);assert.match(f.body.textContent,/hidden/);assert.equal([...f.body.querySelectorAll('button')].some(x=>x.textContent==='管理员管理'),false);await f.click('编辑');await f.click('读取 GitHub 资料');const input=f.body.querySelector('[name="name"]');input.value='New fixture name';const form=f.body.querySelector('form');if(form.querySelector('[name=sourceType]').value==='github'&&form.querySelector('[name=type]').value==='tavern_extension')await f.click('读取 GitHub 资料');form.dispatchEvent(new f.host.Event('submit',{bubbles:true,cancelable:true}));await tick();assert.ok(f.calls.some(x=>x.path==='/api/submissions/dev-github'&&x.options.method==='PATCH'&&x.options.body.name==='New fixture name'));});
test('slow mine response cannot replace an open submission form',async t=>{let resolve;const f=fixture(t,{identity:{profile:{displayName:'Development Submitter'}},request:()=>new Promise(r=>{resolve=r;})});const pending=f.center.activate('mine');await tick();await f.click('提交扩展');resolve({items:[github]});await pending;assert.ok(f.body.querySelector('[data-submission-form]'));assert.equal(f.body.querySelectorAll('article').length,0);});
test('Catalog pagination/search use optional authorized API and late previous tab results are discarded',async t=>{let resolve;const f=fixture(t,{request:()=>new Promise(r=>{resolve=r;})});const pending=f.center.activate('discover');await tick();await f.center.activate('installed');resolve({items:[github],hasMore:true});await pending;assert.equal(f.body.querySelector('[data-catalog-id]'),null);assert.match(f.body.textContent,/Background Development Fixture/);assert.ok(f.calls[0].path.startsWith('/api/catalog?page=1&pageSize=12'));});

test('Installed tab, switching sections, and reopening use the host tree until the user checks the save',async t=>{
 const f=fixture(t,{defaultBase:''});
 const id='fixture.local';
 const identity={schemaVersion:1,productId:id,version:'2.3.4',scriptId:'original',repository:github.sourceUrl};
 const script={type:'script',enabled:true,id:'installed',name:'My Installed Extension',info:'',button:{enabled:false,buttons:[]},data:{},export_with:{data:false,button:true},
  content:'// MieMie-Extension-Build: '+JSON.stringify(identity)+'\nconsole.log("fixture");'};
 const largeUnrelated={...script,id:'unrelated',content:'/*'+'x'.repeat(42_000_000)+'*/',enabled:false};
 const reply=JSON.stringify({settings:JSON.stringify({extension_settings:{tavern_helper:{script:{scripts:[script,largeUnrelated]}}}})});
 const transfers=[];
 const read=createHubSavedScriptReader({origin:f.host.location.origin,getRequestHeaders:()=>({}),
  fetch:async(url)=>{transfers.push({url,bytes:Buffer.byteLength(reply)});return new Response(reply);}});
 const manager=createExtensionPackageManager({getScriptTrees:()=>[script,largeUnrelated],readSavedScript:read,readSavedScripts:read.readMany});
 t.after(()=>manager.dispose());
 f.packages.listInstalled=manager.listInstalled;
 await f.center.activate('installed');
 await f.center.activate('discover');
 await f.center.activate('installed');
 f.center.leave();
 await f.center.activate('installed');
 assert.deepEqual(transfers,[]);
 const dialog=openInstalledDetails(f.host,id);
 assert.match(dialog.textContent,/My Installed Extension/);
 assert.match(dialog.textContent,/2\.3\.4/);
 assert.equal(dialog.querySelector('a[href]').href,github.sourceUrl);
 await f.click('核验保存');
 assert.deepEqual(transfers,[{url:'https://tavern.example/api/settings/get',bytes:Buffer.byteLength(reply)}]);
 assert.match(dialog.textContent,/上次核验的保存版本：2\.3\.4/);
 f.center.leave();
 await f.center.activate('installed');
 assert.equal(transfers.length,1);
});

test('returning to Discover reuses only a recent public page; explicit search rereads it',async t=>{
 const f=fixture(t,{request:()=>({items:[{...github,visibility:'public'}]})});
 const count=()=>f.calls.filter(call=>call.path?.startsWith('/api/catalog')).length;
 await f.center.activate('discover');await f.center.activate('installed');await f.center.activate('discover');
 assert.equal(count(),1);assert.ok(f.body.querySelector('[data-catalog-id="dev-github"]'));
 f.body.querySelector('.mm-catalog-search').dispatchEvent(new f.host.Event('submit',{cancelable:true}));await tick();
 assert.equal(count(),2);
 f.center.leave();await f.center.activate('discover');assert.equal(count(),3);
});

test('signed-in Discover shows only public rows while rechecking Guild access and cancels a departed tab',async t=>{
 let finish,signal,reads=0;
 const f=fixture(t,{identity:{profile:{displayName:'Fixture User'}},request:(_path,options)=>{
  if(++reads===1)return {items:[{...github,visibility:'public'},{...discord,visibility:'discord_guild'}]};
  signal=options.signal;
  return new Promise(resolve=>{finish=resolve;});
 }});
 await f.center.activate('discover');assert.ok(f.body.querySelector('[data-catalog-id="dev-discord"]'));
 await f.center.activate('installed');
 const pending=f.center.activate('discover');
 assert.equal(reads,2);assert.ok(f.body.querySelector('[data-catalog-id="dev-github"]'));
 assert.equal(f.body.querySelector('[data-catalog-id="dev-discord"]'),null);
 await f.center.activate('installed');assert.equal(signal.aborted,true);
 finish({items:[discord]});await pending;
 assert.equal(f.body.querySelector('[data-catalog-id]'),null);
});

test('My submissions are reused only for the same account and cleared on identity change',async t=>{
 const oldAccount={profile:{displayName:'Old Fixture'}};
 let reads=0;
 const f=fixture(t,{identity:oldAccount,request:()=>({items:[{...github,name:'Submission '+ ++reads}]})});
 await f.center.activate('mine');await f.center.activate('installed');await f.center.activate('mine');
 assert.equal(reads,1);assert.match(f.body.textContent,/Submission 1/);
 f.registry.setIdentity({profile:{displayName:'New Fixture'}});
 assert.doesNotMatch(f.body.textContent,/Submission 1/);
 await tick();assert.equal(reads,2);assert.match(f.body.textContent,/Submission 2/);
});

test('an open public preview restores focus to the freshly verified Catalog row',async t=>{
 let finish,reads=0;
 const publicItem={...github,visibility:'public'};
 const f=fixture(t,{identity:{profile:{displayName:'Fixture User'}},request:()=>{
  if(++reads===1)return {items:[publicItem]};
  return new Promise(resolve=>{finish=resolve;});
 }});
 await f.center.activate('discover');await f.center.activate('installed');
 const request=f.center.activate('discover');
 const details=openCatalogDetails(f,publicItem.id);
 const previewOpener=f.body.querySelector('.mm-catalog-row-open');
 finish({items:[publicItem]});await request;
 assert.equal(previewOpener.isConnected,false);
 details.querySelector('footer button').click();
 assert.equal(f.host.document.activeElement,f.body.querySelector('.mm-catalog-row-open'));
});

test('Catalog requires active submission; opening discover never seeds Polisher or submits a repository',async t=>{
 const f=fixture(t,{request:()=>({items:[]})});await f.center.activate('discover');assert.equal(f.body.querySelector('[aria-label="搜索扩展"]').value,'');assert.equal(f.body.querySelector('[data-catalog-id]'),null);assert.doesNotMatch(f.body.textContent,/Polisher|SheepSheepLab/);assert.ok(f.calls.every(call=>call.path?.startsWith('/api/catalog')));assert.equal(f.calls[0].options.authenticated,'optional');
});
test('official default supports discovery and Discord login without address controls in any center tab',async t=>{
 const f=fixture(t,{defaultBase:'https://official-registry.example',storedBase:null});
 await f.center.activate('discover');assert.equal(f.registry.getBase(),'https://official-registry.example');assert.ok(f.calls.some(x=>x.path?.startsWith('/api/catalog')));assert.match(f.body.textContent,/Development Fixture/);
 for(const tab of ['discover','installed','mine']){await f.center.activate(tab);assert.equal(f.body.querySelector('[aria-label="Registry 服务地址"]'),null);assert.equal(f.body.querySelector('[data-action="registry:configure"]'),null);assert.doesNotMatch(f.body.textContent,/Registry|高级 \/ 开发者|服务地址/);}
 await f.click('Discord 登录');await f.click('授权窗口登录');assert.match(f.account.textContent,/Development Submitter/);assert.ok(f.account.querySelector('[data-action="registry:logout"]'));await f.click('退出');assert.equal(f.account.querySelector('[data-action="registry:login"]').textContent,'Discord 登录');
});
test('Discord login opens a single disclosure and scan cancellation restores the entry focus',async t=>{
 const f=fixture(t);await f.center.activate('mine');
 f.host.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 f.host.HTMLDialogElement.prototype.close=function(){this.open=false;};
 let signal;const attempts=[];
 f.registry.login=async options=>{
  attempts.push(options);
  ({signal}=options);
  options.onAuthorizationUrl('https://registry.example/api/auth/authorize?requestId='+'r'.repeat(43));
  await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
 };
 const trigger=f.account.querySelector('[data-action="registry:login"]');
 await f.click('Discord 登录');
 const menu=f.host.document.getElementById(trigger.getAttribute('aria-controls'));
 assert.equal(menu.inert,false);assert.equal(trigger.getAttribute('aria-expanded'),'true');
 assert.equal(attempts.length,0);assert.equal(f.host.document.activeElement.textContent,'授权窗口登录');
 f.body.dispatchEvent(new f.host.Event('pointerdown',{bubbles:true}));assert.equal(menu.inert,true);
 await f.click('Discord 登录');assert.equal(f.center.back(),true);assert.equal(f.host.document.activeElement,trigger);
 await f.click('Discord 登录');
 f.host.document.activeElement.dispatchEvent(new f.host.FocusEvent('focusout',{bubbles:true,relatedTarget:null}));
 f.body.tabIndex=-1;f.body.focus();
 assert.equal(menu.inert,false,'Safari can lose focus before delivering the option click');
 await f.click('扫码登录');
 const dialog=f.body.querySelector('dialog[open]');
 assert.match(dialog.querySelector('img').src,/^data:image\/gif;base64,/);
 assert.match(dialog.querySelector('[role=status]').textContent,/等待授权/);
 assert.equal(f.center.back(),true);assert.ok(signal.aborted);assert.equal(dialog.isConnected,false);
 assert.equal(f.host.document.activeElement,trigger);assert.equal(attempts.length,1);
});
test('failed scan can request a fresh QR without reopening the login menu',async t=>{
 const f=fixture(t);await f.center.activate('mine');
 f.host.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 f.host.HTMLDialogElement.prototype.close=function(){this.open=false;};
 let attempts=0;
 f.registry.login=async ({onAuthorizationUrl,signal})=>{
  if(++attempts===1)throw Error('请求已过期');
  onAuthorizationUrl('https://registry.example/api/auth/authorize?requestId='+'s'.repeat(43));
  await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
 };
 await f.click('Discord 登录');await f.click('扫码登录');
 const dialog=f.body.querySelector('dialog[open]');
 assert.equal(dialog.dataset.authState,'error');assert.match(dialog.textContent,/请求已过期/);
 await f.click('重新扫码');
 assert.equal(attempts,2);assert.equal(dialog.dataset.authState,'waiting');
 assert.ok(dialog.querySelector('.mm-auth-qr-image'));
 assert.equal([...dialog.querySelectorAll('button')].find(b=>b.textContent==='重新扫码').hidden,true);
});
test('the authorization link shows a temporary copy toast and allows manual copy if access fails',async t=>{
 const copied=[],url='https://registry.example/api/auth/authorize?requestId='+'r'.repeat(43);
 let blocked=false;
 const f=fixture(t,{configureHost(host){
  Object.defineProperty(host.navigator,'clipboard',{value:{async writeText(value){if(blocked)throw Error('blocked');copied.push(value);}}});
 }});
 const clock=uiClock(f);
 f.host.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 f.host.HTMLDialogElement.prototype.close=function(){this.open=false;};
 let signal;
 f.registry.login=async options=>{
  ({signal}=options);options.onAuthorizationUrl(url);
  await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
 };
 await f.center.activate('mine');await f.click('Discord 登录');
 assert.deepEqual([...f.account.querySelectorAll('.mm-auth-menu button')].map(x=>x.textContent),['授权窗口登录','授权链接','扫码登录']);
 await f.click('授权链接');
 const dialog=f.body.querySelector('dialog[open]'),field=dialog.querySelector('input');
 const link=dialog.querySelector('.mm-auth-copy-link'),toast=dialog.querySelector('.mm-auth-copy-toast');
 assert.equal(field.value,url);assert.ok(field.readOnly);assert.ok(field.hidden);
 assert.equal(link.textContent,url);assert.equal(dialog.querySelectorAll('.mm-auth-copy button').length,1);
 assert.equal(toast.getAttribute('role'),'status');assert.equal(toast.textContent,'');
 link.click();await tick();
 assert.equal(toast.textContent,'已复制');assert.equal(link.textContent,url);
 assert.deepEqual(copied,[url]);
 await clock.advance(2100);assert.equal(toast.textContent,'');
 blocked=true;
 link.click();await tick();
 assert.equal(toast.textContent,'');assert.ok(link.hidden);assert.equal(field.hidden,false);
 assert.equal(f.host.document.activeElement,field);assert.equal(field.selectionStart,0);assert.equal(field.selectionEnd,url.length);
 assert.match(dialog.textContent,/请手动复制/);
 assert.ok(f.center.back());assert.ok(signal.aborted);
});
test('TT uses its native opener only after preparation and keeps the same link when opening fails',async t=>{
 const url='https://registry.example/api/auth/authorize?requestId='+'r'.repeat(43),opened=[];
 const f=fixture(t,{configureHost(host){
  host.__TAURITAVERN_HOST__={platform:'macos',kind:'desktop'};
  host.__TAURI__={core:{async invoke(...args){opened.push(args);throw Error('Unavailable');}}};
  host.__TAURI_INTERNALS__={invoke(){}};
 }});
 f.host.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 f.host.HTMLDialogElement.prototype.close=function(){this.open=false;};
 let prepared,finish;
 f.registry.login=async ({onAuthorizationUrl})=>{
  await new Promise(resolve=>{prepared=resolve;});
  onAuthorizationUrl(url);
  await new Promise(resolve=>{finish=resolve;});
  f.registry.setIdentity({profile:{displayName:'Authorized Fixture'}});
 };
 await f.center.activate('mine');await f.click('Discord 登录');
 assert.deepEqual([...f.account.querySelectorAll('.mm-auth-menu button')].map(x=>x.textContent),['在默认浏览器中授权','授权链接','扫码登录']);
 await f.click('在默认浏览器中授权');assert.deepEqual(opened,[]);
 prepared();await tick();
 assert.deepEqual(opened,[['plugin:opener|open_url',{url}]]);
 const dialog=f.body.querySelector('dialog[open]');
 assert.match(dialog.textContent,/默认浏览器未能打开/);
 assert.equal(dialog.querySelector('.mm-auth-copy-link').textContent,url);
 finish();await tick();
 assert.match(f.account.textContent,/Authorized Fixture/);
 assert.equal(dialog.dataset.authState,'success');assert.equal(dialog.querySelector('input'),null);
});
test('existing local override is retained without exposing a center configuration form',async t=>{
 const f=fixture(t,{defaultBase:'https://official-registry.example',storedBase:'http://127.0.0.1:8787'});await f.center.activate('mine');assert.equal(f.registry.getBase(),'http://127.0.0.1:8787');assert.equal(f.body.querySelector('input'),null);
});
test('GitHub defaults public; Discord source enforces guild-only without auxiliary fields',async t=>{
 const f=fixture(t,{identity:{profile:{displayName:'Development Submitter'}}});await f.center.activate('mine');await f.click('提交扩展');const form=f.body.querySelector('[data-submission-form]');const field=name=>form.querySelector('[name="'+name+'"]');assert.equal(field('visibility').value,'public');
 field('sourceType').value='discord';field('sourceType').dispatchEvent(new f.host.Event('change'));assert.equal(field('visibility').closest('label').hidden,true);assert.equal(field('visibilitySourceUrl').disabled,true);assert.equal(field('githubUrl').closest('label').hidden,true);assert.equal(field('discordPostUrl').closest('label').hidden,true);assert.match(form.textContent,/🔒 Discord 来源项目仅对原帖所在服务器成员显示/);
 assert.equal(field('discordUrl').required,true);assert.equal(field('githubUrl').required,false);assert.equal(field('tags'),null);for(const[key,value]of Object.entries({name:'Development Guild Fixture',author:'Fixture Author',description:'Test Data',discordUrl:'https://discord.com/channels/111111111111111111/222222222222222222/333333333333333333'}))field(key).value=value;
 field('discordUrl').dispatchEvent(new f.host.Event('input'));if(form.querySelector('[name=sourceType]').value==='github'&&form.querySelector('[name=type]').value==='tavern_extension')await f.click('读取 GitHub 资料');form.dispatchEvent(new f.host.Event('submit',{cancelable:true}));await tick();const sent=f.calls.find(x=>x.path==='/api/submissions'&&x.options?.method==='POST').options.body;
 assert.equal(sent.visibility,'discord_guild');assert.equal(sent.sourceType,'discord');assert.equal(sent.description,'Test Data');assert.equal(sent.tags,undefined);assert.equal(sent.visibilitySourceUrl,sent.sourceUrl);assert.equal(sent.visibilityGuildId,undefined);assert.equal(sent.ownerDiscordUserId,undefined);
});
test('GitHub restricted submission sends an explicit Discord post while editing cannot change owner',async t=>{
 const own={...github,visibility:'discord_guild',visibilitySourceUrl:'https://discord.com/channels/111111111111111111/222222222222222222/333333333333333333',tags:['development'],ownerDiscordUserId:'not-for-client-edit'};
 const f=fixture(t,{identity:{profile:{displayName:'Development Submitter'}},request:path=>path.startsWith('/api/github/preview')?{compatibility:'installable',repositoryDescription:'GitHub About',manifest:{description:'Package summary'}}:{items:[own]}});await f.center.activate('mine');await f.click('编辑');const form=f.body.querySelector('form'),field=name=>form.querySelector('[name="'+name+'"]');assert.equal(field('visibility').value,'discord_guild');assert.equal(field('visibilitySourceUrl').value,own.visibilitySourceUrl);assert.equal(field('visibilitySourceUrl').required,true);assert.equal(field('discordUrl').value,'');assert.equal(field('discordUrl').required,false);assert.equal(field('ownerDiscordUserId'),null);
 assert.equal(field('description').value,'');
 assert.equal(field('description').closest('label').hidden,true);
 assert.equal(field('description').required,false);
 field('githubUrl').value='https://github.com/example/changed';
 await f.click('读取 GitHub 资料');
 assert.equal(form.querySelector('[data-github-description]').textContent,'GitHub About');
 assert.equal(field('description').value,'');
 form.dispatchEvent(new f.host.Event('submit',{cancelable:true}));await tick();const payload=f.calls.find(x=>x.options?.method==='PATCH').options.body;assert.equal(payload.visibilitySourceUrl,own.visibilitySourceUrl);assert.equal(payload.sourceUrl,'https://github.com/example/changed');assert.equal(payload.ownerDiscordUserId,undefined);
 assert.equal(payload.description,undefined);
 assert.equal(payload.tags,undefined);
});
test('GitHub preview only prefills current source and never auto-creates a Catalog entry',async t=>{
 let finish;const f=fixture(t,{identity:{profile:{displayName:'Development Submitter'}},request:path=>path.startsWith('/api/github/preview')?new Promise(r=>{finish=r;}):{items:[]}});await f.center.activate('mine');await f.click('提交扩展');const form=f.body.querySelector('form'),url=form.querySelector('[name="githubUrl"]'),name=form.querySelector('[name="name"]');url.value='https://github.com/example/first';await f.click('读取 GitHub 资料');url.value='https://github.com/example/second';finish({manifest:{name:'Stale Repository',author:'Old',description:'Old'}});await tick();assert.equal(name.value,'');assert.ok(!f.calls.some(x=>x.options?.method==='POST'&&x.path==='/api/submissions'));
});
test('logout immediately removes restricted cards and stale authorized Catalog cannot restore them',async t=>{
 let finish;let requests=0;const f=fixture(t,{identity:{profile:{displayName:'Development Submitter'}},request:()=>{requests++;if(requests===1)return {items:[{...discord,name:'Private Guild Fixture',visibility:'discord_guild'}]};return new Promise(r=>{finish=r;});}});await f.center.activate('discover');assert.match(f.body.textContent,/Private Guild Fixture/);
 f.registry.setIdentity(null);assert.doesNotMatch(f.body.textContent,/Private Guild Fixture/);assert.equal(f.body.querySelector('[data-catalog-id]'),null);finish({items:[]});await tick();assert.equal(f.body.querySelector('[data-catalog-id]'),null);
 let stale;const g=fixture(t,{identity:{profile:{displayName:'Old Profile'}},request:()=>new Promise(r=>{stale=r;})});const old=g.center.activate('discover');await tick();const oldFinish=stale;g.registry.setIdentity(null);oldFinish({items:[{...discord,name:'Old Private Fixture'}]});await old;assert.doesNotMatch(g.body.textContent,/Old Private Fixture/);stale({items:[]});await tick();
});
test('session expiry removes an open private form and restores the Discord login action',async t=>{
 const f=fixture(t,{identity:{profile:{displayName:'Development Submitter'}}});await f.center.activate('mine');await f.click('编辑');assert.ok(f.body.querySelector('[data-submission-form]'));f.registry.setIdentity(null);assert.equal(f.body.querySelector('[data-submission-form]'),null);assert.match(f.body.textContent,/使用右上角 Discord 登录入口后/);assert.equal(f.account.querySelector('button[data-action="registry:login"]').textContent,'Discord 登录');
});

test('installed UI shows persisted version and preserved name; failed update cannot claim success', async t=>{
 const f=fixture(t);let saved='1.0.0';
 f.packages.listInstalled=async()=>[{id:'fixture.background',name:'Original Name 0.9.0',version:saved,memoryVersion:'1.0.1',enabled:true,repoUrl:'https://github.com/example/extension',persistenceError:'服务器仍保存旧内容'}];
 f.packages.check=async()=>({available:true,version:'1.0.1'});
 f.packages.update=async(_,__,{onProgress})=>{onProgress('confirming');throw Object.assign(Error('unsafe upstream description'),{code:'persistence'});};
 await f.center.activate('installed');await f.click('检查更新');await f.click('更新');
 assert.match(f.body.querySelector('[role="status"]').textContent,/保存核验待确认.*已安装/);
 assert.doesNotMatch(f.body.querySelector('[role="status"]').textContent,/unsafe/);
 assert.doesNotMatch(f.body.querySelector('[role="status"]').textContent,/更新完成/);
 assert.equal(f.body.querySelector('[data-update-complete]'),null);
 assert.match(f.body.querySelector('article small').textContent,/1.0.0/);
 openInstalledDetails(f.host,'fixture.background');
 assert.match(f.body.textContent,/Original Name 0.9.0（更新保留原名/);
 assert.equal(f.body.querySelector('[data-action="fixture.background:reload-page"]'),null);
 saved=null;await f.center.activate('installed');assert.match(f.body.querySelector('article small').textContent,/保存版本待确认/);
});
test('confirmed package update reports durable success and separately labels a stale runtime',async t=>{
 const f=fixture(t);f.packages.listInstalled=async()=>[{id:'fixture.background',name:'Fixture 1.0.0',version:'1.0.1',memoryVersion:'1.0.1',enabled:true,repoUrl:'https://github.com/example/extension'}];
 f.packages.check=async()=>({available:true,version:'1.0.2'});
 f.packages.update=async()=>({action:'updated',persistence:'confirmed',runtimeConfirmed:false});
 await f.center.activate('installed');openInstalledDetails(f.host,'fixture.background');assert.match(f.body.textContent,/已保存版本：1.0.1 · 实际运行版本：1.0.0/);assert.ok(f.body.querySelector('[data-action="fixture.background:reload-page"]'));assert.match(f.body.textContent,/停止生成并保存编辑/);
 f.center.back();await f.click('检查更新');await f.click('更新');assert.match(f.body.querySelector('[role="status"]').textContent,/确认服务器保存/);assert.doesNotMatch(f.body.querySelector('[role="status"]').textContent,/新版运行已确认/);
});

test('inline update advances from real bytes and completes only after the verified result',async t=>{
 const f=fixture(t),clock=uiClock(f),id='fixture.background';
 let version='1.0.0',progress,finish;
 f.packages.listInstalled=async()=>[{id,name:'Fixture',version,enabled:true,repoUrl:github.sourceUrl}];
 f.packages.check=async()=>({available:true,version:'2.0.0'});
 f.packages.update=(_id,_candidate,{onProgress})=>{progress=onProgress;return new Promise(resolve=>{finish=resolve;});};
 const row=()=>f.body.querySelector('[data-extension-id="fixture.background"]'),meter=()=>row().querySelector('.mm-update-meter');
 await f.center.activate('installed');await f.click('检查更新');
 assert.equal(progress,undefined);assert.ok(row().querySelector('[data-action$=":update"]'));
 await f.click('更新');assert.equal(meter().getAttribute('role'),'progressbar');assert.equal(meter().hasAttribute('aria-valuenow'),false);
 progress('downloading',{receivedBytes:0,totalBytes:2048});await clock.advance(500);
 progress('downloading',{receivedBytes:1024,totalBytes:2048});
 assert.equal(meter().getAttribute('aria-valuenow'),'50');assert.equal(meter().getAttribute('aria-valuetext'),'50% · 2.0 KB/s');
 progress('downloading',{receivedBytes:2048,totalBytes:2048});
 progress('confirming');
 assert.equal(row().hasAttribute('data-update-complete'),false);assert.match(meter().textContent,/保存/);
 version='2.0.0';f.runtime.get(id).manifest.version=version;
 finish({ok:true,action:'updated',persistence:'confirmed',runtimeConfirmed:true});await tick();await tick();
 assert.equal(row().hasAttribute('data-update-complete'),true);assert.equal(meter().textContent,'✓');
 progress('downloading',{receivedBytes:200,totalBytes:1000});assert.equal(meter().textContent,'✓');
 await clock.advance(2200);assert.equal(row().hasAttribute('data-update-complete'),false);assert.equal(meter().hidden,true);
 assert.ok(row().querySelector('[data-action$=":check"]:not([hidden])'));
});

test('an up-to-date check confirms in place and restores the original control without rereading settings',async t=>{
 const f=fixture(t),clock=uiClock(f),id='fixture.background';
 let reads=0,checks=0,finish;
 f.packages.listInstalled=async()=>{reads++;return [{id,name:'Fixture',version:'1.0.0',enabled:true,repoUrl:github.sourceUrl}];};
 f.packages.check=()=>{checks++;return new Promise(resolve=>{finish=resolve;});};
 await f.center.activate('installed');
 const row=f.body.querySelector('[data-extension-id]'),button=row.querySelector('[data-action$=":check"]');
 button.click();assert.equal(button.textContent,'检查中…');assert.equal(button.getAttribute('aria-busy'),'true');
 finish({installable:true,available:false,version:'1.0.0',currentVersion:'1.0.0'});await tick();
 assert.equal(f.body.querySelector('[data-extension-id]'),row);
 assert.equal(row.querySelector('[data-action$=":check"]'),button);
 assert.equal(button.textContent,'✓已是最新');assert.equal(button.getAttribute('aria-disabled'),'true');
 assert.equal(f.body.querySelector('.mm-center-notice').textContent,'');
 assert.match(f.body.querySelector('.mm-update-check-announcement').textContent,/Fixture.*已是最新/);
 button.click();assert.equal(checks,1);
 await clock.advance(2200);
 assert.equal(button.textContent,'检查更新');assert.equal(button.hasAttribute('aria-disabled'),false);assert.equal(reads,1);
 openInstalledDetails(f.host,id);assert.match(f.body.textContent,/最新版本：1.0.0/);
});

test('native entry badges distinguish a mounted orb, a failed or pending mount and unverified submissions',async t=>{
 let enabled=true,mounted=false;
 const id='fixture.background';
 const own={...github,extensionId:id},unrelated={...own,id:'other-repo',sourceUrl:'https://github.com/example/other'};
 const f=fixture(t,{identity:{profile:{displayName:'Tester'}},request:()=>({items:[own,unrelated]}),nativeEntries:{enabled:()=>enabled,mounted:()=>mounted}});
 const local=f.runtime.get(id);local.manifest.repository=github.sourceUrl;local.nativeWindowAvailable=true;
 await f.center.activate('installed');
 assert.equal(f.body.querySelector('[data-native-state]').dataset.nativeState,'inactive');
 await f.center.activate('mine');
 const states=()=>[...f.body.querySelectorAll('[data-native-state]')].map(badge=>badge.dataset.nativeState);
 assert.deepEqual(states(),['inactive','unknown']);
 mounted=true;f.center.refresh();assert.deepEqual(states(),['on','unknown']);
 assert.equal(f.body.querySelector('[data-native-state=on]').textContent,'开启独立悬浮球');
 enabled=false;mounted=false;f.center.refresh();assert.deepEqual(states(),['off','unknown']);
 assert.equal(f.body.querySelector('[data-native-state=off]').textContent,'关闭独立悬浮球');
});

test('Standalone and Web listings cannot enter Package install despite installable discovery; official is explicit server metadata',async t=>{
 const items=[{...github,id:'app',type:'standalone_app',distribution:'external_release',platforms:['macos'],classification:'community',author:'SheepSheep'},{...github,id:'web',type:'web_tool',distribution:'open_url',websiteUrl:'https://author.example/tool',classification:'official'}];
 const f=fixture(t,{request:()=>({items})});await f.center.activate('discover');
 for(const id of ['app','web'])assert.equal(f.body.querySelector(`[data-catalog-id="${id}"] .mm-catalog-row-actions button`),null);
 assert.match(f.body.querySelector('[data-catalog-id="app"]').textContent,/🧩社区扩展/);assert.doesNotMatch(f.body.querySelector('[data-catalog-id="app"]').textContent,/🐑官方扩展/);
 assert.equal(f.body.querySelector('[data-catalog-id="web"] a').href,'https://author.example/tool');assert.match(f.body.querySelector('[data-catalog-id="web"]').textContent,/🐑官方扩展/);
 assert.equal(f.calls.some(x=>typeof x==='string'&&x.startsWith('inspect:')),false);
});
test('Hub never exposes management operations even when identity is Owner/Admin',async t=>{
 const f=fixture(t,{identity:{isAdmin:true,isOwner:true,canPublishOfficial:true,profile:{displayName:'Fixture Owner'}}});await f.center.activate('mine');assert.doesNotMatch(f.body.textContent,/管理员管理|封禁|授予|Security Hold/);assert.equal(f.calls.some(x=>x.path?.startsWith('/api/admin')),false);
 await f.click('提交扩展');assert.equal(f.body.querySelector('[name="classification"]'),null);
});
test('submission form separates product/distribution/platforms and Web URL while preserving source and ownership rules',async t=>{
 const f=fixture(t,{identity:{profile:{displayName:'Fixture'}}});await f.center.activate('mine');await f.click('提交扩展');const form=f.body.querySelector('form'),field=n=>form.querySelector(`[name="${n}"]`);
 assert.equal(field('classification'),null);field('type').value='web_tool';field('type').dispatchEvent(new f.host.Event('change'));assert.equal(field('distribution').disabled,true);assert.match(form.querySelector('[data-distribution]').textContent,/打开链接/);assert.equal(field('websiteUrl').required,true);
 for(const [k,v]of Object.entries({name:'Web Test',author:'Fixture',description:'Test',githubUrl:'https://github.com/example/web',websiteUrl:'https://author.example/tool',platforms:'web'}))field(k).value=v;
 if(form.querySelector('[name=sourceType]').value==='github'&&form.querySelector('[name=type]').value==='tavern_extension')await f.click('读取 GitHub 资料');form.dispatchEvent(new f.host.Event('submit',{cancelable:true}));await tick();const sent=f.calls.find(x=>x.options?.method==='POST').options.body;assert.equal(sent.type,'web_tool');assert.equal(sent.distribution,undefined);assert.deepEqual(sent.platforms,['web']);assert.equal(sent.classification,undefined);
});

test('legacy and self-claimed catalog items show community; only explicit server classification shows official',async t=>{
 const items=[{...github,id:'old',author:'SheepSheep',submitter:{displayName:'SheepSheep'},official:true,github:{...github.github,manifest:{classification:'official'}}},
  {...discord,id:'external-official',author:'星夜',classification:'official'},
  {...github,id:'unknown',classification:'mirror'}];
 const f=fixture(t,{request:()=>({items})});await f.center.activate('discover');
 for(const id of ['old','unknown'])assert.match(f.body.querySelector(`[data-catalog-id="${id}"]`).textContent,/🧩社区扩展/);
 assert.match(f.body.querySelector('[data-catalog-id="external-official"]').textContent,/🐑官方扩展/);
 assert.match(openCatalogDetails(f,'external-official').querySelector('.mm-catalog-meta').textContent,/来源：Discord/);
});

test('account labels use explicit banned first, then admin, without exposing Owner or guessing from canSubmit',async t=>{
 for(const [flags,label]of [
  [{banned:false,isAdmin:false},'普通用户'],[{banned:false,isAdmin:true},'管理员'],
  [{banned:false,isAdmin:true,isOwner:true},'管理员'],[{banned:true,isAdmin:false},'受限用户'],
  [{banned:true,isAdmin:true,isOwner:true},'受限用户'],[{canSubmit:false},'普通用户'],
 ]){
  const identity={profile:{displayName:'Account Fixture'},...flags};const f=fixture(t,{identity});await f.center.activate('mine');
  assert.equal(f.account.querySelector('[data-account-status]').textContent,label);
  assert.doesNotMatch(f.account.querySelector('.mm-submit-profile').textContent,/Owner|封禁用户/);
  assert.equal(f.registry.getIdentity().isOwner,flags.isOwner);
 }
});

test('header account reacts on installed tab; server roles stay intact and mine has no duplicate login',async t=>{
 const f=fixture(t);await f.center.activate('installed');assert.ok(f.account.querySelector('[data-action="registry:login"]'));
 f.registry.setIdentity({profile:{displayName:'Owner'},isAdmin:true,isOwner:true,banned:false});
 assert.equal(f.account.querySelector('[data-account-status]').textContent,'管理员');assert.equal(f.registry.getIdentity().isOwner,true);assert.equal(f.body.querySelector('[data-account-status]'),null);
 f.registry.setIdentity({profile:{displayName:'Restricted'},isAdmin:true,banned:true});assert.equal(f.account.querySelector('[data-account-status]').textContent,'受限用户');
 await f.center.activate('mine');assert.equal(f.body.querySelector('[data-action="registry:login"]'),null);
});
test('compact rows use server identity badges and native accessible filter preserves request semantics',async t=>{
 const f=fixture(t,{request:()=>({items:[{...github,classification:'official'},discord]})});await f.center.activate('discover');
 assert.equal(f.body.querySelector('[data-catalog-id="dev-github"] .mm-identity-badge').textContent,'🐑官方扩展');
 assert.equal(f.body.querySelector('[data-catalog-id="dev-discord"] .mm-identity-badge').textContent,'🧩社区扩展');
 const filter=f.body.querySelector('select[aria-label="来源筛选"]');filter.value='discord';const search=f.body.querySelector('input[aria-label="搜索扩展"]');search.value='社区';filter.closest('form').dispatchEvent(new f.host.Event('submit',{cancelable:true}));await tick();
 assert.match(f.calls.at(-1).path,/source=discord/);assert.match(f.calls.at(-1).path,/q=%E7%A4%BE%E5%8C%BA/);
});

test('synchronous session expiry while rendering header cannot duplicate login controls',async t=>{
 const f=fixture(t,{identity:{profile:{displayName:'Expiring'}}});await f.center.activate('installed');let expire=true;
 f.registry.getIdentity=()=>{if(expire){expire=false;f.registry.setIdentity(null);}return null;};
 await f.center.activate('mine');assert.equal(f.account.querySelectorAll('[data-action="registry:login"]').length,1);assert.equal(f.account.querySelectorAll('[data-account-status]').length,0);
});


test('catalog row shows identity and install state; detail preserves the published project information',async t=>{
 const item={...github,version:'1.2.3',icon:'https://example.com/icon.png',classification:'official',type:'tavern_extension',
  distribution:'managed_install',platforms:['windows','macos'],tags:['writing','test'],visibility:'discord_guild',
  visibilitySourceUrl:'https://discord.com/channels/333333333333333333/444444444444444444',discordPostUrl:null,
  github:{...github.github,repositoryDescription:'Repository About',manifest:{id:'fixture.background'}},submitter:{displayName:'Distinct Submitter',avatarUrl:'https://registry.example/api/avatars/fixture'}};
 const f=fixture(t,{request:()=>({items:[item]})});await f.center.activate('discover');const row=f.body.querySelector('[data-catalog-id]');
 assert.equal(row.querySelector('strong').textContent,item.name);
 assert.equal(row.querySelector('.mm-catalog-version').textContent,'1.2.3');
 assert.equal(row.querySelector('.mm-installed-status').textContent,'已安装');assert.equal(row.querySelector('.mm-installed-status').tagName,'SPAN');
 assert.equal(row.querySelector('.mm-catalog-row-actions').children.length,1);
 assert.equal(row.querySelector('.mm-catalog-links'),null);
 assert.doesNotMatch(row.textContent,/Distinct Submitter|Test Data/);
 const detail=openCatalogDetails(f,item.id),meta=detail.querySelector('.mm-catalog-meta');
 assert.equal(detail.querySelector('h2').textContent,item.name);
 assert.match(detail.querySelector('header').textContent,/Fixture Author · 1.2.3🐑官方扩展/);
 assert.equal(detail.querySelector('header img').src,item.icon);
 assert.equal(detail.querySelector('.mm-catalog-detail-description').textContent,'Repository About');
 assert.equal(detail.querySelector('.mm-catalog-links a').href,item.sourceUrl);
 assert.match(detail.querySelector('.mm-catalog-links').textContent,/GitHub 仓库：查看仓库Discord 发布帖：暂无/);
 assert.equal(detail.querySelector('.mm-catalog-submitter img').src,item.submitter.avatarUrl);
 for(const fact of [/来源：GitHub/,/产品类型：酒馆扩展/,/分发方式：Hub 安装/,/平台：windows、macos/,/可见范围：仅该 Discord 服务器成员/,/投稿者：Distinct Submitter/])assert.match(meta.textContent,fact);
 assert.doesNotMatch(meta.textContent,/writing|标签/);
 assert.match(detail.textContent,/安装兼容不代表已审核安全/);
 assert.ok(!detail.innerHTML.includes(item.visibilitySourceUrl));
 assert.equal(detail.querySelector('[data-package-install]'),null);
 assert.ok(f.calls.every(call=>typeof call!=='string'||!call.startsWith('inspect:')));
});

test('public project links and private visibility evidence remain independent',async t=>{
 const f=fixture(t,{identity:{profile:{displayName:'Fixture'}}});await f.center.activate('mine');await f.click('提交扩展');const form=f.body.querySelector('form'),field=n=>form.querySelector(`[name="${n}"]`);
 assert.equal(field('sourceUrl'),null);assert.equal(field('discordPostUrl').parentElement.hidden,false);assert.equal(field('discordUrl').required,false);
 for(const[k,v]of Object.entries({name:'Test',author:'Author',description:'Test description',githubUrl:'https://github.com/example/new',discordPostUrl:'https://discord.com/channels/111111111111111111/222222222222222222'}))field(k).value=v;
 field('visibility').value='discord_guild';field('visibility').dispatchEvent(new f.host.Event('change'));assert.equal(field('discordUrl').required,false);assert.equal(field('visibilitySourceUrl').required,true);field('visibilitySourceUrl').value='https://discord.com/channels/333333333333333333/444444444444444444';
 if(form.querySelector('[name=sourceType]').value==='github'&&form.querySelector('[name=type]').value==='tavern_extension')await f.click('读取 GitHub 资料');form.dispatchEvent(new f.host.Event('submit',{cancelable:true}));await tick();const sent=f.calls.find(x=>x.options?.method==='POST').options.body;assert.equal(sent.sourceUrl,'https://github.com/example/new');assert.equal(sent.githubUrl,undefined);assert.notEqual(sent.discordPostUrl,sent.visibilitySourceUrl);assert.equal(sent.visibilitySourceUrl,field('visibilitySourceUrl').value);
});
test('catalog shows both project links with explicit absent placeholders and safe URL handling',async t=>{
 const post='https://discord.com/channels/111111111111111111/222222222222222222';
 const f=fixture(t,{request:()=>({items:[{...github,discordUrl:post},{...discord,id:'none',sourceUrl:'javascript:alert(1)'}]})});await f.center.activate('discover');
 const links=openCatalogDetails(f,'dev-github').querySelector('.mm-catalog-links');
 assert.deepEqual([...links.querySelectorAll('a')].map(a=>a.href),[github.sourceUrl,post]);assert.deepEqual([...links.querySelectorAll('a')].map(a=>a.textContent),['查看仓库','查看发布帖']);assert.doesNotMatch(links.textContent,/https:/);
 const missing=openCatalogDetails(f,'none').querySelector('.mm-catalog-links');
 assert.match(missing.textContent,/Discord 原帖：暂无/);assert.equal(missing.querySelector('a'),null);assert.equal(f.body.querySelector('[data-catalog-id=none] a'),null);
});

test('Discord verification displays server identity, clears on edits and ignores stale responses',async t=>{
 let finish;const f=fixture(t,{identity:{profile:{displayName:'Fixture'}},request:path=>path.startsWith('/api/discord/verify')?new Promise(r=>finish=r):{items:[]}});
 await f.center.activate('mine');await f.click('提交扩展');const field=f.body.querySelector('[name="visibilitySourceUrl"]'),result=f.body.querySelector('.mm-guild-verification'),visibility=f.body.querySelector('[name="visibility"]');
 field.value='https://discord.com/channels/111111111111111111/222222222222222222';visibility.value='discord_guild';visibility.dispatchEvent(new f.host.Event('change'));await f.click('验证');
 assert.ok(field.closest('.mm-visibility-source'));assert.ok(result.closest('.mm-visibility-source'));assert.equal(f.body.querySelector('[name="discordUrl"]').parentElement.querySelector('button'),null);assert.match(result.textContent,/正在验证/);assert.equal(f.calls.at(-1).options.authenticated,true);
 finish({member:true,guild:{name:'Verified community',iconUrl:'https://cdn.discordapp.com/icons/111111111111111111/0123456789abcdef0123456789abcdef.png'}});await tick();assert.match(result.textContent,/Verified community/);assert.match(result.textContent,/保存后仅该服务器成员可见/);assert.ok(result.querySelector('img'));
 field.dispatchEvent(new f.host.Event('input'));assert.equal(result.textContent,'');await f.click('验证');field.value+='3';field.dispatchEvent(new f.host.Event('input'));finish({member:true,guild:{name:'Stale community'}});await tick();assert.equal(result.textContent,'');
 await f.click('验证');finish({member:false,guild:{name:'Not verified'}});await tick();assert.match(result.textContent,/验证失败/);assert.doesNotMatch(result.textContent,/成员资格已验证/);
});

test('stale Catalog identity and expired installability are blocked after fresh inspection',async t=>{
 for(const candidate of [{installable:false,reason:'changed release'},{installable:true,id:'different.extension'}]){
  const f=fixture(t);f.packages.inspect=async()=>candidate;await f.center.activate('discover');await f.click('安装');assert.equal(f.calls.some(x=>typeof x==='string'&&x.startsWith('install:')),false);assert.equal(f.center.getActive(),'discover');
 }
});
test('external Tavern declaration never gains Install; preview language cannot change declared type',async t=>{
 const f=fixture(t,{identity:{profile:{displayName:'Tester'}},request:path=>path.startsWith('/api/catalog')?{items:[{...github,type:'tavern_extension',distribution:'external_release'}]}:path.startsWith('/api/github/preview')?{compatibility:'external',language:'JavaScript'}:{items:[]}});
 await f.center.activate('discover');assert.equal(f.body.querySelector('[data-catalog-id] .mm-catalog-row-actions button'),null);
 await f.center.activate('mine');await f.click('提交扩展');const type=f.body.querySelector('[name=type]');type.value='standalone_app';type.dispatchEvent(new f.host.Event('change'));f.body.querySelector('[name=githubUrl]').value=github.sourceUrl;await f.click('读取 GitHub 资料');assert.equal(type.value,'standalone_app');assert.match(f.body.querySelector('[data-package-detection]').textContent,/未检测到 Hub 安装包/);
 assert.equal(f.body.querySelector('[name=distribution]').disabled,true);assert.match(f.body.querySelector('[data-distribution]').textContent,/作者发布页/);
});

test('shortcut switch handles touch activation and disables while Runtime is busy',async t=>{
 let on=false,calls=0;const f=fixture(t,{nativeEntries:{enabled:()=>on,mounted:()=>on,set(_id,value){on=value;calls++;}}});
 const record=f.runtime.get('fixture.background');record.nativeWindowAvailable=true;record.launcherAvailable=true;record.busy=true;
 await f.center.activate('installed');openInstalledDetails(f.host,'fixture.background');let toggle=f.body.querySelector('[role="switch"]');assert.equal(toggle.disabled,true);toggle.click();assert.equal(calls,0);assert.equal(toggle.getAttribute('aria-checked'),'false');
 record.busy=false;await f.center.activate('installed');openInstalledDetails(f.host,'fixture.background');toggle=f.body.querySelector('[role="switch"]');assert.equal(toggle.disabled,false);
 const tap=new f.host.MouseEvent('click',{bubbles:true,cancelable:true,detail:1});Object.defineProperty(tap,'pointerType',{value:'touch'});toggle.dispatchEvent(tap);assert.equal(calls,1);assert.equal(toggle.getAttribute('aria-checked'),'true');
 toggle.click();assert.equal(calls,2);assert.equal(toggle.getAttribute('aria-checked'),'false');
});

test('GitHub form labels, optional post and independent scope survive source switching',async t=>{
 const f=fixture(t,{identity:{profile:{displayName:'Fixture'}}});await f.center.activate('mine');await f.click('提交扩展');
 const form=f.body.querySelector('form'),field=n=>form.querySelector(`[name="${n}"]`),change=n=>field(n).dispatchEvent(new f.host.Event('change'));
 assert.match(field('githubUrl').closest('label').textContent,/GitHub Repository URL/);assert.match(field('discordPostUrl').closest('label').textContent,/Discord 发布帖（可选）/);
 assert.equal(field('visibility').value,'public');assert.equal(field('discordPostUrl').required,false);assert.equal(field('discordUrl').disabled,true);
 field('discordPostUrl').value=discord.sourceUrl;field('visibility').value='discord_guild';change('visibility');assert.equal(field('visibilitySourceUrl').value,discord.sourceUrl);
 field('visibilitySourceUrl').value=discord.sourceUrl+'/333333333333333333';const independent=field('visibilitySourceUrl').value;
 field('sourceType').value='discord';change('sourceType');assert.equal(field('visibilitySourceUrl').disabled,true);assert.equal(field('visibility').disabled,true);assert.equal(field('discordUrl').closest('label').hidden,false);
 assert.ok(field('discordUrl').parentElement.querySelector('[data-action="discord:verify"]'));assert.equal(field('githubUrl').disabled,true);
 field('sourceType').value='github';change('sourceType');assert.equal(field('visibilitySourceUrl').value,independent);assert.equal(field('discordPostUrl').value,discord.sourceUrl);assert.equal(form.querySelectorAll('[data-action="discord:verify"]').length,1);
});
test('edit fills new post field, legacy fallback is source-specific and explicit null wins',async t=>{
 for(const item of [{...github,discordPostUrl:discord.sourceUrl,discordUrl:'https://ignored.example'},{...github,discordPostUrl:null,discordUrl:discord.sourceUrl},discord]){
  const f=fixture(t,{identity:{profile:{displayName:'Fixture'}},request:()=>({items:[item]})});await f.center.activate('mine');await f.click('编辑');const field=n=>f.body.querySelector(`[name="${n}"]`);
  assert.equal(field('discordPostUrl').value,item.sourceType==='github'?item.discordPostUrl||'':'');assert.equal(field('discordUrl').value,item.sourceType==='discord'?item.sourceUrl:'');
  assert.equal(field('visibility').closest('label').hidden,item.sourceType==='discord');
 }
});
test('Discord rows retain type-specific actions and show original links in details',async t=>{
 const items=[{...discord,id:'disc-ext',type:'tavern_extension'},{...discord,id:'disc-app',type:'standalone_app'},{...discord,id:'disc-web',type:'web_tool',websiteUrl:'https://example.com/tool'},{...github,discordPostUrl:null,discordUrl:discord.sourceUrl,distribution:'external_release'}];
 const f=fixture(t,{request:()=>({items})});await f.center.activate('discover');
 for(const id of ['disc-ext','disc-app','disc-web']){
  const row=f.body.querySelector(`[data-catalog-id="${id}"]`);
  assert.equal(row.querySelectorAll('a').length,1);assert.equal(row.querySelector('[data-package-install]'),null);
  const detail=openCatalogDetails(f,id);
  assert.ok(detail.querySelector('.mm-catalog-submitter'));
  assert.equal(detail.querySelector('.mm-catalog-links a').href,discord.sourceUrl);
 }
 assert.equal(f.body.querySelector('[data-catalog-id=disc-ext] a').getAttribute('aria-label'),'前往 Discord');
 assert.equal(f.body.querySelector('[data-catalog-id=disc-app] a').href,discord.sourceUrl);
 assert.equal(f.body.querySelector('[data-catalog-id=disc-web] a').href,'https://example.com/tool');
 const website=openCatalogDetails(f,'disc-web').querySelector('.mm-catalog-links');
 assert.deepEqual([...website.querySelectorAll('a')].map(a=>a.textContent),['查看原帖','打开网站']);
 const gh=openCatalogDetails(f,'dev-github');assert.match(gh.querySelector('.mm-catalog-links').textContent,/GitHub 仓库：查看仓库Discord 发布帖：暂无/);
 assert.equal(f.body.querySelector('[data-catalog-id=dev-github] .mm-catalog-row-actions a').href,github.sourceUrl);
});
test('GitHub prefill still supplies metadata and package capability without verifying optional Discord post',async t=>{
 const f=fixture(t,{identity:{profile:{displayName:'Fixture'}},request:path=>path.startsWith('/api/github/preview')?{compatibility:'installable',manifest:{name:'Detected',author:'Author',description:'Description',iconUrl:'https://github.com/icon.png'}}:{items:[]}});
 await f.center.activate('mine');await f.click('提交扩展');const field=n=>f.body.querySelector(`[name="${n}"]`);field('githubUrl').value=github.sourceUrl;field('discordPostUrl').value=discord.sourceUrl;await f.click('读取 GitHub 资料');
 assert.equal(field('name').value,'Detected');assert.equal(field('author').value,'Author');assert.equal(field('distribution').disabled,true);assert.match(f.body.querySelector('[data-distribution]').textContent,/Hub 安装/);assert.equal(field('icon').value,'https://github.com/icon.png');assert.equal(f.calls.some(c=>c.path?.startsWith('/api/discord/verify')),false);
});

test('distribution is derived for every source/type and distribution is a disabled display and is not sent',async t=>{
 for(const source of ['github','discord'])for(const [type,expected]of [['tavern_extension',source==='github'?'managed_install':'external_release'],['standalone_app','external_release'],['web_tool','open_url']]){
  const f=fixture(t,{identity:{profile:{displayName:'Fixture'}}});await f.center.activate('mine');await f.click('提交扩展');const form=f.body.querySelector('form'),field=n=>form.querySelector(`[name="${n}"]`);
  for(const[name,value]of [['sourceType',source],['type',type]]){field(name).value=value;field(name).dispatchEvent(new f.host.Event('change'));}
  assert.equal(field('distribution').disabled,true);
  field('githubUrl').value=github.sourceUrl;field('discordUrl').value=discord.sourceUrl;field('websiteUrl').value='https://example.com/tool';
  if(source==='github'&&type==='tavern_extension')await f.click('读取 GitHub 资料');
  form.dispatchEvent(new f.host.Event('submit',{cancelable:true}));await tick();assert.equal(f.calls.find(c=>c.options?.method==='POST').options.body.distribution,undefined);
 }
});
test('GitHub Tavern preview informs distribution without blocking submission or changing source',async t=>{
 for(const compatible of [false,true]){
  const f=fixture(t,{identity:{profile:{displayName:'Fixture'}},request:path=>path.startsWith('/api/github/preview')?{compatibility:compatible?'installable':'external',language:'JavaScript'}:{items:[]}});
  await f.center.activate('mine');await f.click('提交扩展');const form=f.body.querySelector('form'),save=form.querySelector('[type=submit]'),url=form.querySelector('[name=githubUrl]');url.value=github.sourceUrl;
  assert.equal(save.disabled,false);await f.click('读取 GitHub 资料');assert.equal(save.disabled,false);
  assert.match(form.querySelector('[data-package-detection]').textContent,compatible?/已检测到标准 Hub 可安装扩展包/:/未检测到 Hub 安装包，将作为 GitHub 外部发布项目收录/);
  assert.match(form.querySelector('[data-distribution]').textContent,compatible?/Hub 安装/:/作者发布页/);
  assert.equal(form.querySelector('[name=sourceType]').value,'github');form.dispatchEvent(new f.host.Event('submit',{cancelable:true}));await tick();const payload=f.calls.find(c=>c.options?.method==='POST').options.body;assert.equal(payload.distribution,undefined);assert.equal(payload.sourceType,'github');
 }
});
test('late preview cannot restore stale capability after source/type/URL changes',async t=>{
 const replies=[];const f=fixture(t,{identity:{profile:{displayName:'Fixture'}},request:path=>path.startsWith('/api/github/preview')?new Promise(r=>replies.push(r)):{items:[]}});
 await f.center.activate('mine');await f.click('提交扩展');const form=f.body.querySelector('form'),type=form.querySelector('[name=type]'),url=form.querySelector('[name=githubUrl]');url.value=github.sourceUrl;
 await f.click('读取 GitHub 资料');type.value='standalone_app';type.dispatchEvent(new f.host.Event('change'));type.value='tavern_extension';type.dispatchEvent(new f.host.Event('change'));replies.shift()({compatibility:'installable'});await tick();assert.doesNotMatch(form.querySelector('[data-distribution]').textContent,/Hub 安装/);
 await f.click('读取 GitHub 资料');replies.shift()({compatibility:'external'});await tick();assert.match(form.querySelector('[data-distribution]').textContent,/作者发布页/);
 url.value='https://github.com/example/replaced';url.dispatchEvent(new f.host.Event('input'));assert.match(form.querySelector('[data-distribution]').textContent,/检测后确定/);assert.equal(form.querySelector('[type=submit]').disabled,false);
});
test('non-installable Catalog GitHub Tavern has a direct GitHub CTA, including legacy and stale DTOs',async t=>{
 for(const distribution of [undefined,'managed_install','external_release']){
  const f=fixture(t,{request:()=>({items:[{...github,type:'tavern_extension',distribution,github:{compatibility:'external'}}]})});await f.center.activate('discover');const card=f.body.querySelector('[data-catalog-id]');assert.equal(card.querySelector('[data-package-install]'),null);const cta=card.querySelector('.mm-catalog-row-actions a');assert.equal(cta.getAttribute('aria-label'),'前往 GitHub');assert.equal(cta.href,github.sourceUrl);assert.doesNotMatch(card.textContent,/检查安装兼容性/);
 }
});

const autoTick=()=>new Promise(r=>setTimeout(r,10));
test('GitHub blur inspects once, auto detection preserves text, manual read shares request and keeps its button beside URL',async t=>{
 let finish;const f=fixture(t,{identity:{profile:{displayName:'Fixture'}},request:path=>path.startsWith('/api/github/preview')?new Promise(r=>finish=r):{items:[]}});
 await f.center.activate('mine');await f.click('提交扩展');const form=f.body.querySelector('form'),url=form.querySelector('[name=githubUrl]'),display=form.querySelector('[data-distribution]'),name=form.querySelector('[name=name]');
 assert.equal(display.disabled,true);assert.equal(display.textContent,'由 Registry 检测后确定');assert.ok(url.parentElement.querySelector('[data-action="github:inspect"]'));assert.equal(f.body.querySelector('[data-action="github:inspect"]').textContent,'读取 GitHub 资料');
 url.value=github.sourceUrl;url.dispatchEvent(new f.host.Event('input'));name.value='Own name';url.dispatchEvent(new f.host.Event('blur'));url.dispatchEvent(new f.host.Event('blur'));assert.equal(f.calls.filter(c=>c.path?.startsWith('/api/github/preview')).length,1);assert.equal(display.textContent,'正在检测…');
 finish({compatibility:'installable',manifest:{name:'Remote name'}});await tick();assert.equal(display.value,'managed_install');assert.equal(name.value,'Own name');url.dispatchEvent(new f.host.Event('blur'));assert.equal(f.calls.filter(c=>c.path?.startsWith('/api/github/preview')).length,1);
 url.value='https://github.com/example/new';url.dispatchEvent(new f.host.Event('input'));assert.equal(display.textContent,'由 Registry 检测后确定');url.dispatchEvent(new f.host.Event('blur'));await f.click('读取 GitHub 资料');assert.equal(f.calls.filter(c=>c.path?.startsWith('/api/github/preview')).length,2);
 name.value='Edited during detection';finish({compatibility:'external',manifest:{name:'Do not overwrite edit',author:'Remote author'}});await tick();assert.equal(name.value,'Edited during detection');assert.equal(form.querySelector('[name=author]').value,'Remote author');assert.equal(display.value,'external_release');
});
test('paste detects after input, replacing URLs invalidates old replies, malformed URLs do not request Registry',async t=>{
 const replies=[];const f=fixture(t,{identity:{profile:{displayName:'Fixture'}},request:path=>path.startsWith('/api/github/preview')?new Promise(r=>replies.push(r)):{items:[]}});
 await f.center.activate('mine');await f.click('提交扩展');const url=f.body.querySelector('[name=githubUrl]'),display=f.body.querySelector('[data-distribution]');
 const paste=async value=>{url.dispatchEvent(new f.host.Event('paste'));url.value=value;url.dispatchEvent(new f.host.Event('input'));await autoTick();};
 await paste('https://github.com/example/first');assert.equal(replies.length,1);await paste('https://github.com/example/second');assert.equal(replies.length,2);
 replies[1]({compatibility:'external'});await tick();replies[0]({compatibility:'installable'});await tick();assert.equal(display.value,'external_release');
 await paste('https://github.com/example');url.dispatchEvent(new f.host.Event('blur'));assert.equal(replies.length,2);assert.equal(display.textContent,'由 Registry 检测后确定');
});
test('failed auto detection is visible and manually retryable without blocking external submission',async t=>{
 let fail=true;const f=fixture(t,{identity:{profile:{displayName:'Fixture'}},request:path=>{if(path.startsWith('/api/github/preview')){if(fail)throw Error('temporarily offline');return {compatibility:'external'};}return {items:[]};}});
 await f.center.activate('mine');await f.click('提交扩展');const form=f.body.querySelector('form'),url=form.querySelector('[name=githubUrl]'),display=form.querySelector('[data-distribution]');url.value=github.sourceUrl;url.dispatchEvent(new f.host.Event('blur'));await tick();assert.equal(display.textContent,'检测失败，请重试');assert.match(form.querySelector('[data-package-detection]').textContent,/temporarily offline/);assert.equal(form.querySelector('[type=submit]').disabled,false);
 fail=false;await f.click('读取 GitHub 资料');assert.equal(display.value,'external_release');
});
test('source switch, logout and dispose cancel scheduled detection and stale updates',async t=>{
 for(const action of ['discord','logout','dispose']){
  const f=fixture(t,{identity:{profile:{displayName:'Fixture'}}});await f.center.activate('mine');await f.click('提交扩展');const url=f.body.querySelector('[name=githubUrl]');url.dispatchEvent(new f.host.Event('paste'));url.value=github.sourceUrl;url.dispatchEvent(new f.host.Event('input'));
  if(action==='discord'){const source=f.body.querySelector('[name=sourceType]');source.value='discord';source.dispatchEvent(new f.host.Event('change'));}else if(action==='logout')f.registry.setIdentity(null);else f.center.dispose();
  await autoTick();assert.equal(f.calls.filter(c=>c.path?.startsWith('/api/github/preview')).length,0);
 }
});
test('editing Discord then switching to GitHub enables the themed visibility control',async t=>{
 const f=fixture(t,{identity:{profile:{displayName:'Fixture'}},request:()=>({items:[discord]})});await f.center.activate('mine');await f.click('编辑');const source=f.body.querySelector('[name=sourceType]'),visibility=f.body.querySelector('[data-select-for=visibility]');assert.equal(visibility.disabled,true);source.value='github';source.dispatchEvent(new f.host.Event('change'));assert.equal(visibility.disabled,false);visibility.click();assert.equal(f.body.querySelector('[role=listbox]').children.length,2);
});

test('Catalog install shows progress immediately, blocks repeat clicks across rerenders, then recovers', async t => {
 const f=fixture(t,{request:()=>({items:[github,{...github,id:'second-fixture'}],hasMore:false})});
 let finishInspect,finishInstall,options,inspections=0,installs=0;
 f.packages.inspect=()=>{inspections++;return new Promise(resolve=>{finishInspect=resolve;});};
 f.packages.install=(candidate,next)=>{installs++;options=next;next.onProgress('downloading');return new Promise(resolve=>{finishInstall=resolve;});};
 await f.center.activate('discover');
 const first=f.body.querySelector('[data-action="dev-github:install"]');first.click();
 assert.match(f.body.querySelector('[role="status"]').textContent,/正在验证/);
 assert.ok([...f.body.querySelectorAll('[data-package-install]')].every(b=>b.disabled));first.click();
 await f.center.activate('discover');
 f.body.querySelector('[data-action="second-fixture:install"]').click();assert.equal(inspections,1);
 finishInspect({installable:true,id:'fixture.package'});await tick();
 assert.match(f.body.querySelector('[role="status"]').textContent,/正在下载/);
 options.onProgress('relaying');assert.match(f.body.querySelector('[role="status"]').textContent,/切换安全下载服务/);
 options.onProgress('installing');assert.match(f.body.querySelector('[role="status"]').textContent,/正在安装/);
 finishInstall();await tick();await tick();assert.equal(installs,1);assert.equal(f.center.getActive(),'installed');
 await f.center.activate('discover');assert.ok([...f.body.querySelectorAll('[data-package-install]')].every(b=>!b.disabled));
});

test('failed Catalog install restores buttons and shows failure without a success state', async t => {
 const f=fixture(t);let fail;
 f.packages.install=()=>new Promise((resolve,reject)=>{fail=reject;});
 await f.center.activate('discover');const button=f.body.querySelector('[data-action="dev-github:install"]');button.click();await tick();
 assert.equal(button.disabled,true);fail(Object.assign(Error('https://private.example.invalid/path'),{code:'http',httpStatus:500}));await tick();await tick();
 assert.match(f.body.querySelector('[role="status"]').textContent,/GitHub 服务返回错误.*HTTP 500.*本次操作尚未写入/);
 assert.doesNotMatch(f.body.querySelector('[role="status"]').textContent,/private/);assert.equal(button.disabled,false);assert.equal(f.center.getActive(),'discover');
});

test('one Discover field previews only on request, keeps filters and returns without catalog reads',async t=>{
 const f=fixture(t);await f.center.activate('discover');
 assert.equal(f.body.querySelectorAll('input').length,1);
 assert.doesNotMatch(f.body.textContent,/从作者 GitHub 查看安装兼容性/);
 const row=f.body.querySelector('[data-catalog-id]'),filter=f.body.querySelector('select'),form=f.body.querySelector('.mm-catalog-search');
 const button=form.querySelector('button');filter.value='discord';
 const input=enterDiscover(f,' '+github.sourceUrl+'.git ');
 assert.equal(button.textContent,'预览');assert.equal(f.calls.length,1);
 await f.click('预览');
 assert.deepEqual(f.calls.slice(1),['inspect:'+github.sourceUrl]);
 const dialog=f.body.querySelector('dialog[open]');
 assert.equal(dialog.querySelector('[data-package-preview] a').href,github.sourceUrl);
 assert.match(dialog.textContent,/安装会运行作者的代码/);
 assert.equal(f.center.back(),true);assert(!dialog.isConnected);
 assert.equal(f.host.document.activeElement,button);assert.equal(filter.value,'discord');
 assert(row.isConnected);assert.equal(input.value,' '+github.sourceUrl+'.git ');assert.equal(f.calls.length,2);
 enterDiscover(f,'GitHub');assert.equal(button.textContent,'搜索');await f.click('搜索');
 const params=new URL(f.calls.at(-1).path,'https://registry.example').searchParams;
 assert.equal(params.get('q'),'GitHub');assert.equal(params.get('source'),'discord');
 await f.center.locatePackage({repository:github.sourceUrl});
 assert.equal(f.body.querySelector('.mm-catalog-search input').value,github.sourceUrl);
 assert.equal(f.body.querySelector('.mm-catalog-search button').textContent,'预览');
 assert.equal(f.calls.filter(x=>String(x).startsWith('inspect:')).length,1);
});
test('credentials and malformed repository links are local, and preview works with no directory',async t=>{
 const f=fixture(t,{storedBase:null});await f.center.activate('discover');
 for(const value of ['https://name:secret@github.com/u/r','https://github.com/u/r?token=secret','https://github.com/u','https://github.com/u/r/releases','git@github.com:u/r']){
   enterDiscover(f,value);await f.click('预览');
   assert.equal(f.body.querySelector('.mm-catalog-feedback').hidden,false);
   assert.doesNotMatch(f.body.textContent,/secret/);assert.deepEqual(f.calls,[]);
 }
 f.packages.inspect=async url=>({repoUrl:url,installable:false,reason:'没有兼容的发行包'});
 enterDiscover(f,github.sourceUrl);await f.click('预览');
 const dialog=f.body.querySelector('dialog[open]');
 assert.match(dialog.textContent,/没有兼容的发行包/);assert.equal(dialog.querySelector('[data-package-install]'),null);
 assert.equal(dialog.querySelector('a').href,github.sourceUrl);
});
test('changing search, opening a different detail or switching tabs supersedes pending GitHub previews',async t=>{
 const f=fixture(t);let request,resolve,count=0;
 f.packages.inspect=async(url,{signal})=>{request=signal;count++;return new Promise(r=>resolve=r);};
 await f.center.activate('discover');
 for(const action of ['search','other','installed']){
   enterDiscover(f,github.sourceUrl);
   const btn=f.body.querySelector('[data-action="github:preview"]'),before=count;
   btn.click();btn.click();await tick();assert.equal(count,before+1);assert(btn.disabled);
   const finish=resolve;
   if(action==='search'){enterDiscover(f,'普通搜索');assert(!btn.disabled);await f.click('搜索');}
   else if(action==='other')openCatalogDetails(f,github.id);
   else await f.center.activate('installed');
   assert(request.aborted);
   finish({installable:true,manifest:{name:'已过期'}});await tick();
   assert.equal(f.body.querySelector('[data-package-preview]'),null);
   if(action==='other'){assert(f.body.querySelector('dialog[open]'));f.center.back();}
 }
 assert.doesNotMatch(f.body.textContent,/安装与卸载说明|已识别的全局 Package|仅移除运行实例/);
 const dialog=openInstalledDetails(f.host,'fixture.background');
 const button=dialog.querySelector('[data-action$=":uninstall"]');
 assert.match(f.host.document.getElementById(button.getAttribute('aria-describedby')).textContent,/保留原始脚本/);
});
test('manual GitHub preview shares install progress and duplicate-click protection', async t => {
 const f=fixture(t);let finish;
 f.packages.install=(candidate,{onProgress})=>{onProgress('downloading');return new Promise(resolve=>{finish=resolve;});};
 await f.center.activate('discover');enterDiscover(f,github.sourceUrl);
 await f.click('预览');const button=f.body.querySelector('[data-action="package:install"]');button.click();await tick();
 assert.match(f.body.querySelector('[role="status"]').textContent,/正在下载/);assert.equal(button.disabled,true);
 assert.equal(f.body.querySelector('[data-action="dev-github:install"]').disabled,true);
 finish();await tick();await tick();assert.equal(f.center.getActive(),'installed');
});

test('cancelled install restores controls without changing unrelated Catalog content', async t => {
 const f=fixture(t);let cancel;
 f.packages.install=()=>new Promise((resolve,reject)=>{cancel=()=>reject(Object.assign(Error('扩展操作已取消。'),{code:'cancelled'}));});
 await f.center.activate('discover');const other=f.body.querySelector('[data-catalog-id="dev-discord"]'),before=other.outerHTML;
 const button=f.body.querySelector('[data-action="dev-github:install"]');button.click();await tick();
 cancel();await tick();await tick();
 assert.equal(button.disabled,false);assert.match(f.body.querySelector('[role="status"]').textContent,/已取消/);
 assert.equal(other.outerHTML,before);assert.equal(f.center.getActive(),'discover');
});

test('disposing center during inspection prevents late install or status restoration', async t => {
 const f=fixture(t);let finish;
 f.packages.inspect=()=>new Promise(resolve=>{finish=resolve;});
 await f.center.activate('discover');f.body.querySelector('[data-action="dev-github:install"]').click();
 f.center.dispose();finish({installable:true,id:'fixture.package'});await tick();await tick();
 assert.equal(f.calls.some(value=>typeof value==='string'&&value.startsWith('install:')),false);
 assert.equal(f.body.querySelector('[role="status"]'),null);
 const reopened=fixture(t);await reopened.center.activate('discover');
 assert.equal(reopened.body.querySelector('[data-action="dev-github:install"]').disabled,false);
});


test('install progress crosses the production bootstrap adapter into the visible status', async t => {
 const f=fixture(t);let progress,finish;
 const packageManager={install(candidate,{onProgress}={}) {
  assert.equal(candidate.id,'fixture.package');progress=onProgress;
  onProgress?.('downloading');return new Promise(resolve=>{finish=resolve;});
 }};
 // Exercise the real adapter that was missing from the center-only tests.
 const bootstrap=readFileSync(new URL('../src/bootstrap.js',import.meta.url),'utf8');
 const begin=bootstrap.indexOf('packageUI.install = '),end=bootstrap.indexOf('const registryClient = ',begin);
 assert.ok(begin>=0&&end>begin);
 new Function('packageUI','packageManager','bundledPolicies','withPackagePreference',bootstrap.slice(begin,end))(
  f.packages,packageManager,new Map(),(_id,_enabled,action)=>action());
 await f.center.activate('discover');await f.click('安装');
 const status=()=>f.body.querySelector('[role="status"]').textContent;
 assert.equal(status(),'正在下载…');
 progress('downloading',{receivedBytes:1048576,totalBytes:2097152});
 assert.equal(f.body.querySelector('progress').value,50);
 assert.match(f.body.querySelector('[data-install-progress]').textContent,/下载 50% · 1.00 MB \/ 2.00 MB/);
 for(const [phase,text]of [['relaying','GitHub 直连停滞，正在切换安全下载服务…'],['verifying','正在验证…'],['installing','正在安装…']]) {
  progress(phase);assert.equal(status(),text);
 }
 finish({ok:true});await tick();await tick();
 assert.equal(f.center.getActive(),'installed');assert.equal(status(),'');assert.equal(f.body.querySelector('[data-install-progress]').dataset.state,'completed');
});


test('download percentage resets on fallback, stays distinct from install completion, and ignores late progress', async t => {
 const f=fixture(t);let progress,finish;
 f.packages.install=(_candidate,{onProgress})=>{progress=onProgress;return new Promise(resolve=>{finish=resolve;});};
 await f.center.activate('discover');await f.click('安装');
 const panel=f.body.querySelector('[data-install-progress]'),bar=panel.querySelector('progress');
 assert.equal(panel.hidden,false);assert.equal(bar.hasAttribute('value'),false);
 progress('downloading',{receivedBytes:25,totalBytes:100});assert.equal(bar.value,25);
 progress('relaying');assert.equal(bar.hasAttribute('value'),false);
 progress('downloading',{receivedBytes:0,totalBytes:100});assert.equal(bar.value,0);
 progress('downloading',{receivedBytes:100,totalBytes:100});assert.equal(bar.value,100);assert.doesNotMatch(panel.textContent,/已写入 · 保存待确认/);
 progress('verifying');assert.equal(bar.hasAttribute('value'),false);assert.match(panel.textContent,/下载完成.*校验/);
 progress('installing');assert.equal(bar.hasAttribute('value'),false);assert.match(panel.textContent,/写入/);
 finish({ok:true});await tick();await tick();assert.equal(bar.value,100);assert.match(panel.textContent,/已写入 · 保存待确认/);
 progress('downloading',{receivedBytes:0,totalBytes:100});assert.match(panel.textContent,/已写入 · 保存待确认/);
});

test('rate-limit failure hides pending progress and keeps retry time instead of reporting completed', async t => {
 const f=fixture(t);let fail,progress;
 f.packages.install=(_candidate,{onProgress})=>{progress=onProgress;onProgress('relaying');return new Promise((_,reject)=>{fail=reject;});};
 await f.center.activate('discover');await f.click('安装');
 const retryAt=Date.now()+60_000;
 fail(Object.assign(Error('raw upstream response'),{code:'github_rate_limited',retryAt,httpStatus:429}));await tick();await tick();
 const panel=f.body.querySelector('[data-install-progress]');assert.equal(panel.hidden,true);
 assert.ok(f.body.querySelector('[role="status"]').textContent.includes(new Date(retryAt).toLocaleTimeString()));
 assert.match(f.body.querySelector('[role="status"]').textContent,/HTTP 429/);
 progress('downloading',{receivedBytes:100,totalBytes:100});assert.equal(panel.hidden,true);
 assert.doesNotMatch(f.body.querySelector('[role="status"]').textContent,/已安装/);
});

test('rolling download speed falls to zero on silence, resets for relay, and clears timers', async t => {
 const f=fixture(t); let now=0,serial=0,progress,finish;const timers=new Map();
 Object.defineProperty(f.host.performance,'now',{value:()=>now});
 f.host.setInterval=fn=>{timers.set(++serial,fn);return serial;};f.host.clearInterval=id=>timers.delete(id);
 f.packages.install=(_candidate,{onProgress})=>{progress=onProgress;return new Promise(resolve=>{finish=resolve;});};
 await f.center.activate('discover');await f.click('安装');
 const panel=f.body.querySelector('[data-install-progress]'),status=()=>f.body.querySelector('[role="status"]').textContent;
 progress('downloading',{receivedBytes:0,totalBytes:102400});
 now=1000;progress('downloading',{receivedBytes:1024,totalBytes:102400});
 assert.match(panel.textContent,/1.0 KB\/s/);assert.match(status(),/下载较慢，仍在继续/);
 for(let second=2;second<=7;second++){now=second*1000;for(const timer of timers.values())timer();}
 assert.match(panel.textContent,/0 B\/s/);assert.match(status(),/暂未收到新数据/);
 progress('relaying');assert.equal(timers.size,0);
 progress('downloading',{receivedBytes:0,totalBytes:102400});assert.match(panel.textContent,/正在计算速度/);
 now+=1000;progress('downloading',{receivedBytes:102400,totalBytes:102400});assert.match(panel.textContent,/100.0 KB\/s/);
 progress('verifying');assert.equal(timers.size,0);
 progress('installing');assert.equal(panel.querySelector('[data-cancel-install]').hidden,true);
 finish({ok:true});await tick();await tick();assert.match(panel.textContent,/已写入 · 保存待确认/);assert.equal(timers.size,0);
});

test('row Install opens only the independent download progress; cancel aborts and restores retry',async t=>{
 const f=fixture(t);let progress,signal;
 f.packages.install=(_candidate,options)=>{progress=options.onProgress;signal=options.signal;return new Promise((resolve,reject)=>{
  signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
 });};
 await f.center.activate('discover');const install=f.body.querySelector('[data-catalog-id="dev-github"] [data-package-install]');
 install.click();await tick();
 assert.equal(f.body.querySelector('dialog'),null);
 progress('downloading',{receivedBytes:10,totalBytes:100});
 const panel=f.body.querySelector('[data-install-progress]'),cancel=panel.querySelector('[data-cancel-install]');
 assert.equal(panel.hidden,false);assert.equal(panel.querySelector('progress').value,10);
 assert.equal(cancel.hidden,false);cancel.click();await tick();await tick();
 assert.equal(signal.aborted,true);assert.equal(panel.hidden,true);
 assert.match(f.body.querySelector('[role="status"]').textContent,/已取消安装/);
 assert.equal(f.body.querySelector('[data-package-install]').disabled,false);
 progress('downloading',{receivedBytes:100,totalBytes:100});assert.equal(panel.hidden,true);
});

test('disposing center stops speed refresh and aborts ongoing installation',async t=>{
 const f=fixture(t);let progress,signal,serial=0;const timers=new Map();
 f.host.setInterval=fn=>{timers.set(++serial,fn);return serial;};f.host.clearInterval=id=>timers.delete(id);
 f.packages.install=(_candidate,options)=>{progress=options.onProgress;signal=options.signal;return new Promise((resolve,reject)=>{
  signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
 });};
 await f.center.activate('discover');await f.click('安装');progress('downloading',{receivedBytes:10,totalBytes:100});
 assert.equal(timers.size,1);f.center.dispose();assert.equal(signal.aborted,true);assert.equal(timers.size,0);await tick();
});

function uiClock(f){
 let now=0,id=0;const tasks=new Map();
 Object.defineProperty(f.host.performance,'now',{value:()=>now});
 f.host.setTimeout=(fn,delay)=>{tasks.set(++id,{fn,at:now+delay});return id;};f.host.clearTimeout=id=>tasks.delete(id);
 return {tasks,async advance(ms){now+=ms;for(const[key,task]of [...tasks])if(task.at<=now){tasks.delete(key);task.fn();}await tick();await tick();}};
}

test('named download toast completes, retracts and disappears without a permanent success banner',async t=>{
 const f=fixture(t),clock=uiClock(f);let done;
 f.packages.install=(_c,{onProgress})=>{onProgress('downloading',{receivedBytes:50,totalBytes:100});return new Promise(resolve=>{done=resolve;});};
 await f.center.activate('discover');await f.click('安装');
 const toast=f.body.querySelector('[data-install-progress]');assert.match(toast.querySelector('.mm-install-name').textContent,/Development Fixture/);
 assert.equal(toast.parentElement,f.body);assert.equal(toast.hidden,false);
 done();await tick();await tick();assert.equal(toast.dataset.state,'completed');assert.match(toast.textContent,/已写入 · 保存待确认/);
 await clock.advance(1200);assert.equal(toast.dataset.state,'leaving');await clock.advance(380);assert.equal(toast.hidden,true);
 assert.equal(f.body.querySelector('.mm-center-notice').textContent,'');
});

test('leaving during preview aborts its signal and late preview never installs',async t=>{
 const f=fixture(t);let signal,done,installs=0;
 f.packages.inspect=(_url,options)=>{signal=options.signal;return new Promise(resolve=>{done=resolve;});};
 f.packages.install=async()=>{installs++;};
 await f.center.activate('discover');await f.click('安装');f.center.leave();assert.equal(signal.aborted,true);
 done({installable:true,id:'fixture.package'});await tick();await tick();assert.equal(installs,0);
 assert.equal(f.body.querySelector('[data-install-progress]').hidden,true);assert.equal(f.center.getActive(),'discover');
});

test('leaving aborts download through the actual production adapter and cannot reopen the center',async t=>{
 const f=fixture(t);let signal;
 const manager={install(_c,options){signal=options.signal;options.onProgress('downloading',{receivedBytes:1,totalBytes:100});return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));}};
 const source=readFileSync(new URL('../src/bootstrap.js',import.meta.url),'utf8');
 new Function('packageUI','packageManager','bundledPolicies','withPackagePreference',source.slice(source.indexOf('packageUI.install = '),source.indexOf('const registryClient = ')))(f.packages,manager,new Map(),(_id,_enabled,action)=>action());
 await f.center.activate('discover');await f.click('安装');f.center.leave();assert.equal(signal.aborted,true);await tick();await tick();
 assert.equal(f.body.querySelector('[data-install-progress]').hidden,true);assert.equal(f.center.getActive(),'discover');
 await f.center.activate('discover');assert.equal(f.body.querySelector('[data-package-install]').disabled,false);
});

test('fresh save stays pending until the host save event, then verifies and keeps the open details',async t=>{
 const f=fixture(t),clock=uiClock(f);let reads=0;
 f.packages.listInstalled=async({verifySaved})=>{if(verifySaved)reads++;return [{id:'fixture.background',instanceId:'test',version:reads===0?null:'1.0.0',name:'Fixture',repoUrl:github.sourceUrl,enabled:true,
  persistenceState:reads===0?'pending':'confirmed',persistenceError:reads===0?'尚未确认此脚本已持久保存。':''}];};
 await f.center.activate('installed');assert.doesNotMatch(f.body.textContent,/正在确认酒馆保存/);assert.equal(f.body.querySelector('[data-save-state=pending]').getAttribute('aria-busy'),'true');assert.equal(f.body.querySelector('.mm-extension-error'),null);
 const dialog=openInstalledDetails(f.host,'fixture.background'),body=dialog.querySelector('.mm-description-full');
 body.scrollTop=32;dialog.querySelector('[data-action$=":toggle"]').focus();
 await clock.advance(750);assert.equal(reads,0);
 await f.hostSaved();assert.equal(reads,1);
 assert.equal(f.body.querySelector('dialog'),dialog);
 assert.equal(dialog.querySelector('.mm-description-full').scrollTop,32);
 assert.equal(f.host.document.activeElement,dialog.querySelector('[data-action$=":toggle"]'));
 assert.equal(f.center.back(),true);
 assert.equal(f.host.document.activeElement,f.body.querySelector('[data-extension-id="fixture.background"] > .mm-catalog-row-open'));
 assert.equal(f.body.querySelector('[data-save-state=confirmed]').getAttribute('aria-busy'),'false');assert.doesNotMatch(f.body.textContent,/正在确认|尚未确认|已保存版本：待确认/);assert.equal(clock.tasks.size,0);
 await clock.advance(20000);await f.hostSaved();assert.equal(reads,1);
});

test('a failed automatic read does not pull settings in a loop and can be explicitly checked again',async t=>{
 const f=fixture(t),clock=uiClock(f);let reads=0;
 f.packages.listInstalled=async({verifySaved})=>{if(verifySaved)reads++;return [{id:'fixture.background',version:null,name:'Fixture',repoUrl:github.sourceUrl,enabled:true,persistenceState:'pending',persistenceError:'尚未确认此脚本已持久保存。'}];};
 await f.center.activate('installed');
 await f.hostSaved();await f.hostSaved();
 assert.equal(reads,1);
 await f.center.activate('installed');openInstalledDetails(f.host,'fixture.background');await clock.advance(15000);
 assert.equal(reads,1);
 assert.equal(f.body.querySelector('.mm-extension-error'),null);assert.ok(f.body.querySelector('[data-save-state=pending]'));assert.equal(clock.tasks.size,0);
 await f.click('重新检查保存');assert.equal(reads,2);assert.ok(f.body.querySelector('[data-save-state=pending]'));assert.doesNotMatch(f.body.textContent,/正在确认酒馆保存/);
 f.center.leave();assert.equal(clock.tasks.size,0);
});

test('actual mismatched save stays red during automatic checking',async t=>{
 const f=fixture(t);uiClock(f);
 f.packages.listInstalled=async()=>[{id:'fixture.background',version:'0.9.0',name:'Fixture',repoUrl:github.sourceUrl,enabled:true,persistenceError:'内存与已保存脚本不一致，尚未确认更新成功。'}];
 await f.center.activate('installed');openInstalledDetails(f.host,'fixture.background');assert.match(f.body.querySelector('.mm-extension-error').textContent,/不一致/);assert.match(f.body.textContent,/已保存版本：0.9.0/);assert.ok(f.body.querySelector('[data-save-state=error]'));assert.ok(f.body.querySelector('[data-action="fixture.background:recheck-save"]'));
});


test('full description is plain text in a separate dialog; Back/Escape restore focus and leaving removes it',async t=>{
 const description='【功能】\n'+('很长的简介。\n'.repeat(150))+'<img src=x onerror=alert(1)>';
 const f=fixture(t,{request:()=>({items:[{...github,github:{...github.github,repositoryDescription:description}}]})});
 // jsdom has no top layer; actual native dialog layout/focus is covered in Chromium.
 f.host.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 f.host.HTMLDialogElement.prototype.close=function(){this.open=false;};
 await f.center.activate('discover');const card=f.body.querySelector('[data-catalog-id]'),opener=card.querySelector('.mm-catalog-row-open');
 assert.equal(opener.hidden,false);opener.click();
 let dialog=f.body.querySelector('dialog');assert.equal(card.contains(dialog),false);assert.equal(dialog.open,true);
 assert.equal(dialog.querySelector('.mm-catalog-detail-description').textContent,description);assert.equal(dialog.querySelector('.mm-catalog-detail-description img'),null);
 dialog.querySelector('button').dispatchEvent(new f.host.MouseEvent('click',{bubbles:true,detail:1}));
 assert.equal(f.body.querySelector('dialog'),null);assert.equal(f.host.document.activeElement,opener);
 assert.ok(opener.hasAttribute('data-pointer-return'));
 opener.dispatchEvent(new f.host.KeyboardEvent('keydown',{bubbles:true,key:'Tab'}));
 assert.ok(!opener.hasAttribute('data-pointer-return'));
 let parentEscapes=0;f.host.document.addEventListener('keydown',event=>{if(event.key==='Escape'&&f.center.back()){event.preventDefault();event.stopImmediatePropagation();}else parentEscapes++;},true);
 opener.click();f.body.querySelector('.mm-description-full').dispatchEvent(new f.host.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
 assert.equal(parentEscapes,0);assert.equal(f.body.querySelector('dialog'),null);assert.equal(f.host.document.activeElement,opener);
 opener.click();f.center.leave();assert.equal(f.body.querySelector('dialog'),null);
 f.host.document.dispatchEvent(new f.host.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert.equal(parentEscapes,1);
 await f.center.activate('discover');f.body.querySelector('.mm-catalog-row-open').click();await f.center.activate('mine');assert.equal(f.body.querySelector('dialog'),null);
});
test('Catalog details from an older Registry use public GitHub About instead of the old submission',async t=>{
 const fetches=[];
 let about='Public GitHub About';
 const f=fixture(t,{request:()=>({items:[github]}),configureHost(host){
   host.fetch=async (url,options)=>{
     fetches.push({url,credentials:options.credentials});
     return Response.json({private:false,full_name:'example/extension',description:about});
   };
 }});
 await f.center.activate('discover');
 let detail=openCatalogDetails(f,github.id);
 assert.doesNotMatch(detail.textContent,/Test Data/);
 await tick();
 assert.equal(detail.querySelector('.mm-catalog-detail-description').textContent,'Public GitHub About');
 assert.deepEqual(fetches,[{url:'https://api.github.com/repos/example/extension',credentials:'omit'}]);
 detail.querySelector('footer button').click();
 about=null;
 detail=openCatalogDetails(f,github.id);
 await tick();
 assert.equal(detail.querySelector('.mm-catalog-detail-description').textContent,'该仓库暂无简介。');
});
test('installed rows and details use a registered script image, while catalog images stay HTTPS-only',async t=>{
 const image='data:image/png;base64,AAAA';
 const f=fixture(t,{request:()=>({items:[{...github,icon:image}]})});
 f.runtime.list()[0].manifest.icon=image;
 await f.center.activate('installed');
 assert.equal(f.body.querySelector('[data-extension-id] .mm-extension-icon img').src,image);
 const detail=openInstalledDetails(f.host,'fixture.background');
 assert.equal(detail.querySelector('header .mm-extension-icon img').src,image);
 await f.center.activate('discover');
 assert.equal(f.body.querySelector('[data-catalog-id] .mm-extension-icon img'),null);
});
test('Discord description editing preserves line breaks and brackets and sends long descriptions intact',async t=>{
 const f=fixture(t,{identity:{profile:{displayName:'Fixture'}},request:()=>({items:[discord]})});await f.center.activate('mine');await f.click('编辑');
 const form=f.body.querySelector('form'),input=form.querySelector('[name=description]'),hint=form.querySelector('.mm-description-hint');
 assert.equal(input.tagName,'TEXTAREA');assert.equal(input.maxLength,-1);
 const description='【功能】\n'+'文'.repeat(70000)+'\n\n【用法】\n第二段！';input.value=description;input.dispatchEvent(new f.host.Event('input'));
 assert.match(hint.textContent,/支持换行/);assert.ok(hint.textContent.startsWith(description.length+' 字'));
 const key=new f.host.KeyboardEvent('keydown',{key:'Enter',shiftKey:true,bubbles:true,cancelable:true});input.dispatchEvent(key);assert.equal(key.defaultPrevented,false);
 form.dispatchEvent(new f.host.Event('submit',{cancelable:true}));await tick();assert.equal(f.calls.find(x=>x.options?.method==='PATCH').options.body.description,description);
});


test('save effects keep their elapsed time across re-rendering and success follows the host save check',async t=>{
 const f=fixture(t),clock=uiClock(f);let saved=false;
 f.packages.listInstalled=async()=>[{id:'fixture.background',version:saved?'1.0.0':null,name:'Fixture',enabled:true,persistenceState:saved?undefined:'pending',persistenceError:saved?'':'尚未确认此脚本已持久保存。'}];
 await f.center.activate('installed');assert.equal(f.body.querySelector('[data-save-state=pending]').style.getPropertyValue('--mm-save-elapsed'),'0ms');
 await clock.advance(750);f.center.refresh();await tick();assert.equal(f.body.querySelector('[data-save-state=pending]').style.getPropertyValue('--mm-save-elapsed'),'-750ms');
 saved=true;await clock.advance(750);await f.hostSaved();assert.equal(f.body.querySelector('[data-save-state=confirmed]').style.getPropertyValue('--mm-save-elapsed'),'0ms');
 await clock.advance(2000);await f.center.activate('installed');assert.equal(f.body.querySelector('[data-save-state=confirmed]').style.getPropertyValue('--mm-save-elapsed'),'-2000ms');assert.equal(clock.tasks.size,0);
});
test('ordinary confirmed listings do not replay ready effects and a running-version mismatch cannot look ready',async t=>{
 const f=fixture(t);uiClock(f);let mismatch=false;
 f.packages.listInstalled=async()=>[{id:'fixture.background',version:mismatch?'2.0.0':'1.0.0',name:'Fixture',enabled:true,persistenceError:''}];
 await f.center.activate('installed');assert.equal(f.body.querySelector('[data-save-state]'),null);
 mismatch=true;await f.center.activate('installed');openInstalledDetails(f.host,'fixture.background');assert.ok(f.body.querySelector('[data-save-state=error]'));assert.equal(f.body.querySelector('[data-save-state=confirmed]'),null);assert.match(f.body.textContent,/尚未完成新版运行确认/);
});
test('System Back delegates to current submission picker without changing the form or keeping stale ownership',async t=>{
 const f=fixture(t,{identity:{profile:{displayName:'Development Submitter'}}});await f.center.activate('mine');await f.click('提交扩展');
 const form=f.body.querySelector('[data-submission-form]'),trigger=form.querySelector('[data-select-for=sourceType]');trigger.click();
 assert.ok(form.querySelector('[role=listbox]'));assert.equal(f.center.back(),true);assert.equal(form.querySelector('[role=listbox]'),null);
 assert.equal(f.body.querySelector('[data-submission-form]'),form);assert.equal(f.host.document.activeElement,trigger);assert.equal(f.center.back(),false);
 trigger.click();await f.center.activate('discover');assert.equal(f.center.back(),false);assert.equal(f.body.querySelector('[role=listbox]'),null);
});

test('Phase4 physical/API/Runtime/update states remain independent and latest API cannot label an old instance',async t=>{
 const f=fixture(t);let compatibility='unconfirmed';
 f.packages.listInstalled=async()=>[{id:'fixture.legacy',instanceId:'old',version:'1.0.0',name:'用户旧脚本',enabled:true,repoUrl:'https://github.com/DevelopmentFixture/Example',runtimeCompatibility:compatibility,apiVersion:compatibility==='incompatible'?1:null}];
 f.packages.checkInstalledCompatibility=async()=>{compatibility='incompatible';};
 f.packages.check=async()=>({version:'2.0.0',available:false,reason:'此扩展声明 API 3，当前 Hub 仅支持 Extension API 2。'});
 await f.center.activate('installed');const dialog=openInstalledDetails(f.host,'fixture.legacy');const card=()=>dialog;
 assert.match(card().textContent,/物理已安装/);assert.match(card().textContent,/API 未确认/);assert.match(card().textContent,/Runtime 尚未运行/);assert.doesNotMatch(card().textContent,/Runtime 可用/);
 card().querySelector('[data-action="fixture.legacy:verify-api"]').click();await tick();await tick();assert.match(card().textContent,/版本不兼容.*API 1/);
 f.center.back();await f.click('检查更新');
 const refreshed=openInstalledDetails(f.host,'fixture.legacy');
 assert.match(refreshed.textContent,/最新版本：2.0.0.*API 3/);assert.equal(f.body.querySelector('[data-action="fixture.legacy:update"]'),null);
 assert.ok(refreshed.querySelector('[data-action="fixture.legacy:uninstall"]'));
});

for (const runtimeConfirmed of [true,false]) test('Phase4 saved target removes stale Update action even when Runtime confirmation '+runtimeConfirmed,async t=>{
 const f=fixture(t);let version='1.0.0';
 f.packages.listInstalled=async()=>[{id:'fixture.background',instanceId:'same',version,memoryVersion:version,name:'Custom',enabled:true,repoUrl:'https://github.com/DevelopmentFixture/Example',runtimeCompatibility:'compatible',apiVersion:2}];
 f.packages.check=async()=>({version:'2.0.0',available:true});
 f.packages.update=async()=>{version='2.0.0';if(!runtimeConfirmed)throw Error('已保存，但新版运行尚未确认。');f.runtime.get('fixture.background').manifest.version=version;return {ok:true,action:'updated',persistence:'confirmed',runtimeConfirmed:true};};
 await f.center.activate('installed');await f.click('检查更新');assert.match(f.body.textContent,/发现新版本 2.0.0/);await f.click('更新');
 assert.equal(f.body.querySelector('[data-action="fixture.background:update"]'),null);
 if(runtimeConfirmed)assert.match(f.body.textContent,/新版运行已确认/);
 else {openInstalledDetails(f.host,'fixture.background');assert.match(f.body.textContent,/尚未完成新版运行确认/);assert.doesNotMatch(f.body.textContent,/新版运行已确认/);}
});

test('leaving immediately after install intent preserves verification/download and waits for authoritative saved success', async t=>{
 const notificationCenter=createNotificationCenter();t.after(()=>notificationCenter.dispose());
 const f=fixture(t,{notificationCenter});let inspected,installed,confirm,inspectSignal,installProgress;
 const result={ok:true,action:'installed',persistence:'unconfirmed',id:'fixture.package',version:'1.0.1',instanceId:'installed-instance'};
 f.packages.inspect=(_url,{signal})=>{inspectSignal=signal;return new Promise(resolve=>{inspected=resolve;});};
 f.packages.install=(_candidate,{onProgress})=>{installProgress=onProgress;return new Promise(resolve=>{installed=resolve;});};
 f.packages.confirmInstallation=()=>new Promise(resolve=>{confirm=resolve;});
 const state=()=>notificationCenter.getSnapshot();
 await f.center.activate('discover');f.body.querySelector('[data-package-install]').click();
 assert.deepEqual(state().tasks,[]);f.center.leave();assert.equal(inspectSignal.aborted,false);
 assert.equal(state().tasks[0].title,github.name);
 inspected({installable:true,id:'fixture.package'});await tick();
 installProgress('downloading',{receivedBytes:5,totalBytes:10});
 assert.equal(state().tasks[0].progress,.5);
 notificationCenter.open(state().tasks[0].key);notificationCenter.close();assert.equal(inspectSignal.aborted,false);
 installed(result);await tick();assert.match(state().tasks[0].detail,/确认/);assert.equal(state().preview,null);
 confirm({persistence:'confirmed'});await tick();
 assert.equal(state().tasks.length,0);assert.equal(state().preview.status,'success');
 assert.equal(f.center.getActive(),'discover');assert.equal(f.body.querySelector('[data-install-progress]').hidden,true);
});

test('returning to the precise install page restores its progress and suppresses all duplicate results', async t=>{
 const notificationCenter=createNotificationCenter();t.after(()=>notificationCenter.dispose());
 const f=fixture(t,{notificationCenter});let proceed,downloadProgress;
 f.packages.install=(candidate,{onProgress})=>{downloadProgress=onProgress;return new Promise(resolve=>{proceed=resolve;});};
 f.packages.confirmInstallation=async()=>({persistence:'confirmed'});
 await f.center.activate('discover');await f.click('安装');f.center.leave();
 downloadProgress('downloading',{receivedBytes:4,totalBytes:10});
 assert.equal(notificationCenter.getSnapshot().tasks[0].progress,.4);
 await f.center.activate('discover');assert.equal(f.body.querySelector('progress').value,40);
 assert.equal(notificationCenter.getSnapshot().tasks.length,0);
 proceed({ok:true,action:'installed',persistence:'unconfirmed',id:'fixture.package',instanceId:'installed-instance'});
 await tick();await tick();
 assert.equal(f.center.getActive(),'installed');assert.match(f.body.querySelector('[data-install-progress]').textContent,/保存已确认/);
 const state=notificationCenter.getSnapshot();assert.deepEqual(state.groups,[]);assert.equal(state.preview,null);assert.equal(state.unread,0);
});

test('an unverified background install offers recovery without reporting success or a raw diagnostic', async t=>{
 const notificationCenter=createNotificationCenter();t.after(()=>notificationCenter.dispose());
 const f=fixture(t,{notificationCenter});let confirm;
 f.packages.install=async()=>({ok:true,action:'installed',persistence:'unconfirmed',id:'fixture.package',instanceId:'installed-instance'});
 f.packages.confirmInstallation=()=>new Promise((_,reject)=>{confirm=reject;});
 await f.center.activate('discover');await f.click('安装');f.center.leave();confirm(Error('diagnostic secret'));await tick();
 const entry=notificationCenter.getSnapshot().preview;
 assert.equal(entry.status,'pending');assert.doesNotMatch(entry.title+' '+entry.detail,/diagnostic secret|安装成功/);
 assert.ok(entry.actions.some(action=>action.label.includes('查看')));
});

test('foreground host write without a storage readback keeps its original tray neutral', async t=>{
 const notificationCenter=createNotificationCenter();t.after(()=>notificationCenter.dispose());
 const f=fixture(t,{notificationCenter});
 f.packages.install=async()=>({ok:true,action:'installed',persistence:'unconfirmed',id:'fixture.package'});
 f.packages.confirmInstallation=async()=>{throw Error('host unavailable');};
 await f.center.activate('discover');await f.click('安装');
 const tray=f.body.querySelector('[data-install-progress]');
 assert.equal(tray.dataset.state,'pending');assert.match(tray.textContent,/保存尚未确认/);
 assert.equal(tray.querySelector('progress').hasAttribute('value'),false);
 assert.deepEqual(notificationCenter.getSnapshot().groups,[]);
});

test('switching between Hub tabs never carries install progress text into the general notice', async t=>{
 const notificationCenter=createNotificationCenter();t.after(()=>notificationCenter.dispose());
 const f=fixture(t,{notificationCenter});let progress;
 f.packages.install=(_candidate,{onProgress})=>{progress=onProgress;return new Promise(()=>{});};
 await f.center.activate('discover');await f.click('安装');
 const notice=f.body.querySelector('.mm-center-notice'),tray=f.body.querySelector('[data-install-progress]');
 progress('downloading',{receivedBytes:2,totalBytes:10});
 assert.match(tray.querySelector('[role="status"]').textContent,/正在下载/);
 await f.center.activate('installed');
 assert.equal(tray.hidden,true);assert.equal(notice.textContent,'');
 assert.equal(notificationCenter.getSnapshot().tasks[0].progress,.2);
 f.center.report('其他扩展的读取失败');
 progress('downloading',{receivedBytes:7,totalBytes:10});
 assert.equal(notice.textContent,'其他扩展的读取失败');assert.equal(notice.hidden,false);
 await f.center.activate('discover');
 assert.equal(tray.hidden,false);assert.equal(tray.querySelector('progress').value,70);
 assert.match(tray.querySelector('[role="status"]').textContent,/正在下载/);
 assert.equal(notice.textContent,'其他扩展的读取失败');assert.equal(notice.hidden,false);
 assert.deepEqual(notificationCenter.getSnapshot().tasks,[]);
});

function visibleFrames(host) {
 let serial=0,time=0;
 const frames=new Map(),intervals=new Set();
 Object.defineProperty(host.document,'hidden',{configurable:true,value:false});
 Object.defineProperty(host.performance,'now',{value:()=>time});
 host.requestAnimationFrame=callback=>{frames.set(++serial,callback);return serial;};
 host.cancelAnimationFrame=id=>frames.delete(id);
 host.setInterval=()=>{intervals.add(++serial);return serial;};
 host.clearInterval=id=>intervals.delete(id);
 return {frames,intervals,setTime:ms=>{time=ms;},setHidden:value=>{
  Object.defineProperty(host.document,'hidden',{configurable:true,value});
  host.document.dispatchEvent(new host.Event('visibilitychange'));
 },paint(){const pending=[...frames.values()];frames.clear();for(const callback of pending)callback(time);}};
}

test('one frame paints the latest inline-update bytes and speed, then confirmation supersedes queued progress',async t=>{
 let clock;
 const f=fixture(t,{configureHost:host=>{clock=visibleFrames(host);}}),id='fixture.background';
 let progress,finish;
 f.packages.listInstalled=async()=>[{id,name:'Fixture',version:'1.0.0',enabled:true,repoUrl:github.sourceUrl}];
 f.packages.check=async()=>({available:true,version:'2.0.0'});
 f.packages.update=(_id,_candidate,options)=>{progress=options.onProgress;return new Promise(resolve=>finish=resolve);};
 await f.center.activate('installed');await f.click('检查更新');await f.click('更新');
 const meter=()=>f.body.querySelector('.mm-update-meter'),observer=new f.host.MutationObserver(()=>{});
 t.after(()=>observer.disconnect());
 progress('downloading',{receivedBytes:0,totalBytes:4*1024*1024});
 observer.observe(meter(),{subtree:true,attributes:true,childList:true,characterData:true});
 clock.setTime(500);
 for(let chunk=1;chunk<=256;chunk++)progress('downloading',{receivedBytes:chunk*16384,totalBytes:4*1024*1024});
 assert.equal(clock.frames.size,1);assert.equal(meter().getAttribute('aria-valuenow'),'0');
 assert.equal(observer.takeRecords().length,0);
 clock.paint();
 assert.equal(meter().getAttribute('aria-valuetext'),'100% · 8.0 MB/s');
 assert.ok(observer.takeRecords().length>0);
 progress('downloading',{receivedBytes:4*1024*1024,totalBytes:4*1024*1024});
 progress('confirming');assert.equal(clock.frames.size,0);assert.equal(clock.intervals.size,0);
 assert.match(meter().textContent,/保存/);assert.equal(meter().hasAttribute('aria-valuenow'),false);
 finish({ok:true,action:'updated',persistence:'confirmed'});await tick();await tick();
 assert.equal(meter().textContent,'✓');
});

test('background install pauses presentation timers and resumes latest bytes, relay and cancel invalidate queued paint',async t=>{
 const notificationCenter=createNotificationCenter();t.after(()=>notificationCenter.dispose());
 let clock;
 const f=fixture(t,{notificationCenter,configureHost:host=>{clock=visibleFrames(host);}});
 let progress,signal;
 f.packages.install=(_candidate,opts)=>{
  progress=opts.onProgress;signal=opts.signal;
  return new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
 };
 await f.center.activate('discover');await f.click('安装');
 const panel=f.body.querySelector('[data-install-progress]'),bar=panel.querySelector('progress');
 progress('downloading',{receivedBytes:0,totalBytes:10240});
 for(const receivedBytes of [1024,2048,3072])progress('downloading',{receivedBytes,totalBytes:10240});
 assert.equal(clock.frames.size,1);assert.equal(bar.value,0);
 clock.paint();assert.equal(bar.value,30);assert.match(panel.textContent,/3\.0 KB \/ 10\.0 KB/);
 clock.setHidden(true);assert.equal(clock.intervals.size,0);
 progress('downloading',{receivedBytes:9216,totalBytes:10240});
 assert.equal(clock.frames.size,0);assert.equal(bar.value,30);
 clock.setHidden(false);assert.equal(bar.value,90);assert.equal(clock.intervals.size,1);
 progress('downloading',{receivedBytes:10240,totalBytes:10240});
 progress('relaying');assert.equal(clock.frames.size,0);assert.equal(clock.intervals.size,0);
 assert.match(panel.textContent,/切换安全下载服务/);
 progress('downloading',{receivedBytes:0,totalBytes:20480});assert.equal(bar.value,0);
 progress('downloading',{receivedBytes:5120,totalBytes:20480});
 panel.querySelector('[data-cancel-install]').click();await tick();await tick();
 assert.equal(signal.aborted,true);assert.equal(clock.frames.size,0);assert.equal(clock.intervals.size,0);
 assert.equal(panel.hidden,true);assert.deepEqual(notificationCenter.getSnapshot().tasks,[]);
});

test('submission and edit report a 101st code point without losing text or affecting the author and description',async t=>{
 for(const edit of [true,false]){
   const f=fixture(t,{identity:{profile:{displayName:'Fixture'}},request:()=>({items:[discord]})});
   await f.center.activate('mine');await f.click(edit?'编辑':'提交扩展');
   const form=f.body.querySelector('form'),input=form.elements.namedItem('name');
   const set=name=>{input.value=name;input.dispatchEvent(new f.host.Event('input',{bubbles:true}));};
   assert.equal(input.maxLength,-1);
   const title='🌙'.repeat(98)+'e\u0301', tooLong=title+'甲';
   set(tooLong);
   assert.equal(input.value,tooLong);
   assert.match(input.validationMessage,/100.*缩短/);
   assert.match(form.querySelector('[role=alert]').textContent,/100.*缩短/);
   form.dispatchEvent(new f.host.Event('submit',{cancelable:true}));await tick();
   assert.equal(f.calls.filter(x=>x.options?.method).length,0);
   assert.equal(input.value,tooLong);
   set(title);assert.equal(input.validationMessage,'');
   if(edit){
     form.elements.namedItem('author').value='作者'.repeat(1201);
     form.dispatchEvent(new f.host.Event('submit',{cancelable:true}));await tick();
     const payload=f.calls.find(x=>x.options?.method==='PATCH').options.body;
     assert.equal(payload.name,title);
     assert.equal(payload.author,'作者'.repeat(1201));
   }
 }
});
test('discovery keeps complete search terms, replaces stale results with an error and accepts a shorter query',async t=>{
 const a='🌙'.repeat(99)+'甲',b='🌙'.repeat(92)+'*+ %#&?乙',big='目录'.repeat(1201), queries=[];
 const f=fixture(t,{request:path=>{
   const q=new URL(path,'https://registry.example').searchParams.get('q');queries.push(q);
   if(q===b)assert.ok(path.includes('%2A'));
   if(q===big)throw Error('搜索请求过长（HTTP 431），请缩短搜索词后再试。');
   return {items:[{...github,name:q||'初始条目'}],hasMore:false};
 }});
 await f.center.activate('discover');
 for(const q of [a,b,big,a]){
   const form=f.body.querySelector('.mm-catalog-search');
   form.querySelector('input').value=q;form.dispatchEvent(new f.host.Event('submit',{cancelable:true}));await tick();
   assert.equal(f.body.querySelector('.mm-catalog-search input').value,q);
   assert.equal(queries.at(-1),q);
   if(q===big){
     assert.match(f.body.textContent,/HTTP 431.*缩短搜索词/);
     assert.equal(f.body.querySelector('[data-catalog-id]'),null);
   }else assert.equal(f.body.querySelector('[data-catalog-id] strong').textContent,q);
 }
 assert.deepEqual(queries,['',a,b,big,a]);
});

test('a long GitHub manifest stays intact when prefilled and authors can choose a shorter catalog title',async t=>{
 const name='🌙'.repeat(101),author='作者'.repeat(1201);
 const f=fixture(t,{identity:{profile:{displayName:'Fixture'}},request:path=>path.startsWith('/api/github/preview')?{compatibility:'installable',manifest:{name,author}}:{items:[]}});
 await f.center.activate('mine');await f.click('提交扩展');
 const form=f.body.querySelector('form'),input=form.elements.namedItem('name');
 form.elements.namedItem('githubUrl').value=github.sourceUrl;
 await f.click('读取 GitHub 资料');
 assert.equal(input.value,name);
 assert.match(input.validationMessage,/100.*缩短/);
 assert.equal(form.elements.namedItem('author').value,author);
 input.value='🌙'.repeat(100);input.dispatchEvent(new f.host.Event('input',{bubbles:true}));
 assert.equal(input.validationMessage,'');
 form.dispatchEvent(new f.host.Event('submit',{cancelable:true}));await tick();
 const body=f.calls.find(x=>x.path==='/api/submissions' && x.options?.method==='POST').options.body;
 assert.equal(body.name,input.value);assert.equal(body.author,author);
});
test('HTTP status hidden by the browser leaves a genuinely unknown search failure, not an invented 431',async t=>{
 const f=fixture(t,{request:path=>{
   if(path.includes('q=x'))throw Object.assign(Error('没有收到响应，请检查网络或缩短搜索词后再试。'),{code:'network_unavailable'});
   return {items:[github]};
 }});
 await f.center.activate('discover');
 const form=f.body.querySelector('.mm-catalog-search');
 form.querySelector('input').value='x';
 form.dispatchEvent(new f.host.Event('submit',{cancelable:true}));await tick();
 assert.match(f.body.textContent,/检查网络或缩短搜索词/);
 assert.doesNotMatch(f.body.textContent,/431|414/);
 assert.equal(f.body.querySelector('[data-catalog-id]'),null);
});

test('Discovery and Installed share one public About and release; opening either list never fetches package data',async t=>{
 const id='fixture.background',version='1.0.0',repoUrl=github.sourceUrl;
 const calls=[];
 const item={...github,version,visibility:'public',github:{...github.github,repositoryDescription:'同一份简介',release:{tag:'v1.0.0',version,id:53}}};
 const f=fixture(t,{request:()=>({items:[item]}),configureHost(host){
   host.fetch=async(url,opts)=>{calls.push(url);assert.equal(opts.credentials,'omit');return Response.json({id:53,draft:false,prerelease:false,tag_name:'v1.0.0',body:'测试日志'});};
 }});
 f.runtime.get(id).manifest.description='旧简介';
 f.packages.listInstalled=async()=>[{id,name:'Fixture',version,enabled:true,repoUrl}];
 await f.center.activate('discover');assert.deepEqual(calls,[]);
 const first=openCatalogDetails(f,item.id);
 assert.equal(first.querySelector('.mm-catalog-detail-description').textContent,'同一份简介');
 first.querySelector('.mm-release-open').click();await tick();
 assert.equal(f.body.querySelector('.mm-release-article').textContent,'测试日志');
 assert(f.center.back());assert(first.open);assert(f.center.back());
 await f.center.activate('installed');
 const installed=openInstalledDetails(f.host,id);
 assert.equal(installed.querySelector('.mm-catalog-detail-description').textContent,'同一份简介');
 const scroll=installed.querySelector('.mm-description-full');scroll.scrollTop=32;
 installed.querySelector('.mm-release-open').click();await tick();
 assert.equal(f.body.querySelector('.mm-release-article').textContent,'测试日志');
 f.center.refresh();await tick();
 assert(f.center.back());assert(installed.open);assert.equal(scroll.scrollTop,32);
 assert.equal(f.host.document.activeElement,installed.querySelector('.mm-release-open'));
 assert.deepEqual(calls,['https://api.github.com/repos/example/extension/releases/tags/v1.0.0']);
 assert(!f.calls.some(v=>typeof v==='string' && v.startsWith('install:')));
});
test('Installed rows leave the repository of every unopened extension alone',async t=>{
 const reads=new Set(),requests=[];
 const f=fixture(t,{configureHost(host) {
   host.fetch=async url=>{requests.push(url);return Response.json({private:false,full_name:'example/item7',description:'当前项目'});};
 }});
 f.packages.listInstalled=async()=>Array.from({length:12},(_,i)=>({
   id:'fixture.item'+i,version:'1.0.0',name:'项目 '+i,enabled:true,
   get repoUrl(){reads.add(i);return 'https://github.com/example/item'+i;}
 }));
 await f.center.activate('installed');f.center.refresh();await tick();
 assert.equal(reads.size,0);assert.deepEqual(requests,[]);
 const dialog=openInstalledDetails(f.host,'fixture.item7');await tick();
 assert.deepEqual([...reads],[7]);
 assert.deepEqual(requests,['https://api.github.com/repos/example/item7']);
 assert.equal(dialog.querySelector('.mm-catalog-detail-description').textContent,'当前项目');
});
test('Slow About never blocks controls, survives list updates, and is cancelled when leaving the dialog',async t=>{
 const id='fixture.background',repoUrl=github.sourceUrl,requests=[];
 const f=fixture(t,{configureHost(host){
   host.fetch=(url,opts)=>new Promise(resolve=>requests.push({resolve,signal:opts.signal}));
 }});
 f.runtime.get(id).manifest.description='本地备用';
 f.packages.listInstalled=async()=>[{id,name:'Fixture',version:'1.0.0',enabled:true,repoUrl}];
 await f.center.activate('installed');assert.equal(requests.length,0);
 const dialog=openInstalledDetails(f.host,id);await tick();
 const description=()=>dialog.querySelector('.mm-catalog-detail-description').textContent;
 assert.equal(description(),'本地备用');
 const scroll=dialog.querySelector('.mm-description-full');scroll.scrollTop=91;
 f.center.refresh();await tick();assert.equal(requests.length,1);
 requests[0].resolve(Response.json({private:false,full_name:'example/extension',description:'新简介'}));await tick();
 assert.equal(description(),'新简介');assert.equal(scroll.scrollTop,91);
 assert(f.center.back());
 const next=openInstalledDetails(f.host,id);await tick();
 assert.equal(next.querySelector('.mm-catalog-detail-description').textContent,'新简介');
 assert(f.center.back());assert(requests[1].signal.aborted);
 requests[1].resolve(Response.json({private:false,full_name:'example/extension',description:'迟到'}));
 await tick();assert(!f.body.querySelector('dialog[open]'));
 assert(!Object.values(f.host.localStorage).includes('迟到'));
});
test('Current and offered release notes remain distinct even when a delayed response ignores abort',async t=>{
 const id='fixture.background',version='1.0.0',repoUrl=github.sourceUrl,requests=[];
 const f=fixture(t,{configureHost(host){
   host.fetch=async(url,opts)=>{
     if(!url.includes('/releases/'))return Response.json({full_name:'example/extension',private:false,description:'简介'});
     return new Promise(resolve=>requests.push({resolve,signal:opts.signal,url}));
   };
 }});
 f.packages.listInstalled=async()=>[{id,name:'Fixture',version,enabled:true,repoUrl}];
 f.packages.check=async()=>({id,repoUrl,version:'1.2.0',tag:'v1.2.0',releaseId:64,installable:true,available:true,currentVersion:version});
 await f.center.activate('installed');
 f.body.querySelector('[data-action$=":check"]').click();await tick();await tick();
 const detail=openInstalledDetails(f.host,id);
 const buttons=detail.querySelectorAll('.mm-release-open');
 assert.equal(buttons.length,2);
 buttons[0].click();await tick();assert(f.center.back());
 assert.equal(requests[0].signal.aborted,true);assert.match(requests[0].url,/tags\/v1.0.0$/);
 buttons[1].click();await tick();assert.match(requests[1].url,/tags\/v1.2.0$/);
 requests[1].resolve(Response.json({id:64,draft:false,prerelease:true,tag_name:'v1.2.0',body:'目标版本'}));await tick();
 requests[0].resolve(Response.json({id:60,draft:false,prerelease:false,tag_name:'v1.0.0',body:'旧版本'}));await tick();
 assert.equal(f.body.querySelector('.mm-release-article').textContent,'目标版本');
 assert.equal(f.body.querySelector('.mm-release-dialog .mm-identity-badge').textContent,'预发布');
 f.center.leave();assert(!f.body.querySelector('dialog[open]'));
});

test('installed actions precede the changelog and a Runtime refresh keeps inline reading and focus',async t=>{
 const id='fixture.background',repoUrl=github.sourceUrl,requests=[];
 const f=fixture(t,{configureHost(host){
   host.IntersectionObserver=class{
     constructor(fn){this.fn=fn;}
     observe(){queueMicrotask(()=>this.fn([{isIntersecting:true}]));}
     disconnect(){}
   };
   host.fetch=async url=>{
     requests.push(url);
     return Response.json(url.includes('/releases/')?
       {id:31,draft:false,tag_name:'v1.0.0',body:'一\n二\n三\n四\n五\n六\n末行'}:
       {private:false,full_name:'example/extension',description:'简介'});
   };
 }});
 f.packages.listInstalled=async()=>[{id,name:'Fixture',version:'1.0.0',enabled:true,repoUrl}];
 await f.center.activate('installed');assert.equal(requests.length,0);
 const detail=openInstalledDetails(f.host,id),scroller=detail.querySelector('.mm-description-full');
 const card=detail.querySelector('.mm-release-preview'),sample=card.querySelector('.mm-release-sample');
 Object.defineProperties(sample.parentElement,{clientWidth:{value:300},clientHeight:{value:92}});
 Object.defineProperty(sample,'scrollHeight',{value:115});
 await tick();
 assert(detail.querySelector('.mm-installed-management').compareDocumentPosition(card)&4);
 assert(card.compareDocumentPosition(detail.querySelector('.mm-installed-tools'))&4);
 assert(!detail.querySelector('.mm-installed-management [data-action$=":uninstall"]'));
 assert(detail.querySelector('.mm-installed-tools [data-action$=":uninstall"]'));
 const more=card.querySelector('.mm-release-more');
 assert(!more.hidden);more.click();more.focus();scroller.scrollTop=67;
 const article=card.querySelector('article');
 assert.match(article.textContent,/末行/);
 f.center.refresh();await tick();
 assert.equal(detail.querySelector('.mm-release-preview article'),article);
 assert.equal(f.host.document.activeElement,more);
 assert.equal(scroller.scrollTop,67);assert.equal(requests.filter(x=>x.includes('/releases/')).length,1);
 more.click();assert(!card.querySelector('article'));
 assert(f.center.back());assert(!detail.isConnected);
});

test('Discover separates project data, links and release information without exposing install controls',async t=>{
 const item={...github,type:'tavern_extension',distribution:'managed_install',visibility:'public',
   github:{...github.github,repositoryDescription:'仓库简介 <script>',manifest:{id:'fixture.background'}}};
 const f=fixture(t,{request:()=>({items:[item]})});
 await f.center.activate('discover');
 const details=openCatalogDetails(f,item.id),page=details.querySelector('.mm-discover-details');
 assert.equal(page.querySelector('.mm-discover-installed').textContent,'已安装');
 assert.equal(page.querySelector('.mm-catalog-detail-description').textContent,item.github.repositoryDescription);
 assert(!page.querySelector('script,button[data-package-install]'));
 assert.deepEqual([...page.querySelectorAll('.mm-catalog-stat dd')].map(v=>v.textContent),['GitHub','酒馆扩展','Hub 安装']);
 assert.equal(page.querySelector('.mm-catalog-links a').href,item.sourceUrl);
 assert.equal(page.querySelector('.mm-link-unavailable dd').textContent,'暂无');
 assert(!page.querySelector('.mm-link-unavailable a'));
 assert(f.center.back());
 assert.equal(f.calls.filter(v=>v.path).length,1);
});

test('mine separates owner publication, visibility, moderation and runtime state without new detail reads',async t=>{
 const entries=[
  {...github,icon:'https://example.org/hub.png'},
  {...discord,visibility:'discord_guild',status:'unlisted',icon:'javascript:alert(1)'},
  {...github,id:'hidden',moderation:'hidden',moderationReason:'理由 <b>visible</b>'},
 ];
 const f=fixture(t,{identity:{profile:{displayName:'Author'}},request:()=>({items:entries})});
 await f.center.activate('mine');
 const rows=[...f.body.querySelectorAll('.mm-mine-row')];
 assert.equal(rows.length,3);
 assert.deepEqual(rows.map(r=>r.querySelector('.mm-mine-state').textContent),['已上架','已下架','已隐藏']);
 assert.match(rows[0].textContent,/Fixture Author · GitHub · 所有人可见/);
 assert.match(rows[1].textContent,/Discord · 仅该 Discord 服务器成员可见/);
 assert(rows.every(r=>r.querySelector('[data-native-state]')&&r.querySelector('[data-action$=":edit"]')));
 assert.equal(rows[0].querySelector('img').loading,'lazy');
 assert.equal(rows[0].querySelector('img').referrerPolicy,'no-referrer');
 assert(!rows[1].querySelector('img'));
 assert(!rows[2].querySelector('[data-action$=":status"],script,b'));
 assert.match(rows[2].querySelector('details').textContent,/理由 <b>visible<\/b>/);
 assert.equal(f.calls.filter(v=>v.path).length,1);
});

test('mine uses each private receipt once without replacing other entries, even on returning to a pending listing',async t=>{
 let resolve;
 const f=fixture(t,{identity:{profile:{displayName:'Author'}},request:(path,opts)=>opts?.method==='POST'?
  new Promise(r=>{resolve=r}):{items:[{...github},discord]}});
 await f.center.activate('mine');await f.click('下架');
 await f.click('编辑');await f.click('取消');
 const other=f.body.querySelector('[data-action="dev-discord:edit"]');
 const art=f.body.querySelector('.mm-mine-row .mm-extension-icon');
 assert(f.body.querySelector('[data-action="dev-github:status"]').disabled);
 assert(!other.disabled);
 await f.click('下架');
 assert.equal(f.calls.filter(v=>v.options?.method==='POST').length,1);
 resolve({...github,status:'unlisted'});await tick();
 assert(other.isConnected);assert.equal(f.body.querySelector('.mm-mine-state').textContent,'已下架');
 assert.equal(f.body.querySelector('.mm-mine-row .mm-extension-icon'),art);
 assert.equal(f.body.querySelector('[data-action="dev-github:status"]').textContent,'重新上架');
 await f.click('编辑');await f.click('取消');
 assert.equal(f.body.querySelector('.mm-mine-state').textContent,'已下架');
 assert.equal(f.calls.filter(v=>v.path==='/api/submissions').length,1);
});

test('late changes never replace another submission draft or send it on the author’s behalf',async t=>{
 let resolve;
 const f=fixture(t,{identity:{profile:{displayName:'Author'}},request:(path,opts)=>opts?.method==='POST'?
  new Promise(r=>{resolve=r}):{items:[{...github},discord]}});
 await f.center.activate('mine');await f.click('下架');
 f.body.querySelector('[data-action="dev-discord:edit"]').click();await tick();
 const draft=f.body.querySelector('input[name="name"]');draft.value='尚未保存';
 resolve({...github,status:'unlisted'});await tick();
 assert(draft.isConnected);assert.equal(draft.value,'尚未保存');
 assert.deepEqual(f.calls.filter(v=>v.path).map(v=>v.path),['/api/submissions','/api/submissions/dev-github/status']);
 await f.click('取消');assert.equal(f.body.querySelector('.mm-mine-state').textContent,'已下架');
 assert.equal(f.calls.filter(v=>v.path==='/api/submissions').length,1);
});

test('a listing failure stays local and the next account never inherits the error or a pending action',async t=>{
 let reject,posts=0;
 const f=fixture(t,{identity:{profile:{displayName:'Author'}},request:(path,opts)=>{
  if(opts?.method!=='POST')return {items:[{...github},discord]};
  ++posts;return new Promise((_,no)=>{reject=no});
 }});
 await f.center.activate('mine');await f.click('下架');
 reject(Error('暂时无法下架'));await tick();
 const row=f.body.querySelector('.mm-mine-row');
 assert.equal(row.querySelector('[role=alert]').textContent,'暂时无法下架');
 assert.equal(row.querySelector('.mm-mine-state').textContent,'已上架');
 assert(!row.querySelector('.mm-mine-toggle').disabled);
 await f.click('下架');assert.equal(posts,2);
 f.registry.setIdentity({profile:{displayName:'Other author'}});await tick();
 reject(Error('之前账号的错误'));await tick();
 assert(!f.body.querySelector('[role=alert]'));assert(!f.body.querySelector('.mm-mine-toggle').disabled);
 assert.doesNotMatch(f.body.textContent,/之前账号的错误|暂时无法下架/);
});

test('edit uses the current About, swaps the page back on cancel and restores focus without saving',async t=>{
 const own={...github,github:{...github.github,repositoryDescription:'仓库简介 <b>按原文显示</b>'}};
 const f=fixture(t,{identity:{profile:{displayName:'Example'}},request:()=>({items:[own]})});
 await f.center.activate('mine');await f.click('编辑');
 const form=f.body.querySelector('form'),about=form.querySelector('[data-github-description]');
 assert.equal(form.getAttribute('aria-label'),'编辑投稿');
 assert(!f.body.querySelector('.mm-mine-submit'));
 assert.deepEqual([...form.querySelectorAll('.mm-submission-grid>section h3')].map(h=>h.firstChild.nextSibling.textContent),['项目来源','展示信息','发布范围']);
 assert.equal(about.hidden,false);assert.equal(about.textContent,own.github.repositoryDescription);assert(!about.querySelector('b'));
 assert.deepEqual([...form.querySelectorAll('footer .mm-hub-capsule-actions button')].map(b=>b.textContent),['取消','保存修改']);
 const url=form.elements.githubUrl;
 url.value='';url.dispatchEvent(new f.host.Event('input'));assert(about.hidden);assert(!about.textContent);
 await f.click('取消');
 assert(!form.isConnected);assert(f.body.querySelector('.mm-mine-submit'));
 assert.equal(f.host.document.activeElement.dataset.action,own.id+':edit');
 assert.equal(f.calls.filter(v=>v.path).length,1);
});

test('failed submission preserves all edits, releases only the submit action and clears stale form errors',async t=>{
 let rejectSave;
 const f=fixture(t,{identity:{profile:{displayName:'Fixture'}},request:(path,opts)=>opts?.method==='POST'
   ?new Promise((resolve,reject)=>{rejectSave=reject;}):{items:[]}});
 await f.center.activate('mine');await f.click('提交扩展');
 const form=f.body.querySelector('form'),save=form.querySelector('button[type=submit]'),name=form.elements.namedItem('name');
 assert.equal(form.getAttribute('aria-label'),'提交扩展');
 name.value='🐑'.repeat(101);name.dispatchEvent(new f.host.Event('input'));
 assert.equal(name.getAttribute('aria-invalid'),'true');assert.equal(name.value,'🐑'.repeat(101));
 name.value='小羊';name.dispatchEvent(new f.host.Event('input'));assert(!name.hasAttribute('aria-invalid'));
 form.elements.author.value='星星';form.elements.githubUrl.value=github.sourceUrl;
 save.click();save.click();
 assert.equal(save.textContent,'提交中…');assert(save.disabled);assert(!form.querySelector('footer button[type=button]').disabled);
 assert.equal(f.calls.filter(v=>v.options?.method==='POST').length,1);
 rejectSave(Error('稍后再试'));await tick();
 assert.equal(form.querySelector('.mm-center-notice.mm-extension-error').textContent,'稍后再试');
 assert.equal(save.textContent,'提交扩展');assert(!save.disabled);
 assert.equal(name.value,'小羊');assert.equal(form.elements.author.value,'星星');assert.equal(form.elements.githubUrl.value,github.sourceUrl);
 await f.click('取消');assert(!f.body.querySelector('.mm-center-notice.mm-extension-error'));
});
