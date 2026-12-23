import {openInstalledDetails} from './fixtures/installed-details.js';
import {readFileSync} from 'node:fs';
import {createNotificationCenter} from '../src/notification-center.js';
import {createExtensionPackageManager} from '../src/extension-packages.js';
import {createHubSavedScriptReader} from '../src/hub-self-update.js';
import test from 'node:test';import assert from 'node:assert/strict';import {JSDOM} from 'jsdom';
const {createExtensionCenter}=await import(process.env.QA_EXTENSION_CENTER ?? '../src/extension-center.js');
const tick=()=>new Promise(r=>setImmediate(r));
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

test('record download view edits for a 4 MiB LAN burst',async t=>{
 const pending=new Map(),intervals=new Map();let counter=0,now=0,clockReads=0;
 const f=fixture(t,{configureHost(host){
  Object.defineProperty(host.document,'hidden',{value:false,configurable:true});
  Object.defineProperty(host.performance,'now',{value:()=>{clockReads++;return now;}});
  host.requestAnimationFrame=callback=>{pending.set(++counter,callback);return counter;};
  host.cancelAnimationFrame=id=>pending.delete(id);
  host.setInterval=callback=>{intervals.set(++counter,callback);return counter;};
  host.clearInterval=id=>intervals.delete(id);
 }}),id='fixture.background';
 let progress,finish;
 f.packages.listInstalled=async()=>[{id,name:'Fixture',version:'1.0.0',enabled:true,repoUrl:github.sourceUrl}];
 f.packages.check=async()=>({available:true,version:'2.0.0'});
 f.packages.update=(_id,_candidate,options)=>{progress=options.onProgress;return new Promise(r=>finish=r);};
 await f.center.activate('installed');await f.click('检查更新');await f.click('更新');
 const meter=f.body.querySelector('.mm-update-meter');
 const observer=new f.host.MutationObserver(()=>{});
 const chunks=256,total=4*1024*1024;
 const paintFrame=()=>{const frames=[...pending.values()];pending.clear();for(const callback of frames)callback(now);};
 progress('downloading',{receivedBytes:0,totalBytes:total});
 observer.observe(meter,{subtree:true,attributes:true,childList:true,characterData:true});
 const start=performance.now(),clockStart=clockReads;now=500;
 for(let n=1;n<=chunks;n++)progress('downloading',{receivedBytes:n*total/chunks,totalBytes:total});
 const beforePaint=observer.takeRecords().length,scheduled=pending.size;
 paintFrame();
 const elapsed=performance.now()-start,mutations=beforePaint+observer.takeRecords().length;
 const sampleClockReads=clockReads-clockStart;
 const finalPercent=meter.getAttribute('aria-valuenow'),finalSpeed=meter.getAttribute('aria-valuetext');
 assert.equal(finalPercent,'100');assert.equal(finalSpeed,'100% · 8.0 MB/s');
 observer.disconnect();
 progress('relaying');assert.equal(intervals.size,0);
 const slow=[];
 const read=()=>meter.getAttribute('aria-valuetext');
 for(const [time,bytes]of [[1000,0],[2000,1024],[3000,6144]]){
  now=time;progress('downloading',{receivedBytes:bytes,totalBytes:102400});paintFrame();
  slow.push({time,bytes,reading:read()});
 }
 for(now=3500;now<=10000;now+=500){for(const interval of intervals.values())interval();paintFrame();}
 slow.push({time:10000,bytes:6144,reading:read()});
 assert.deepEqual(slow.map(row=>row.reading),[null,'1% · 1.0 KB/s','6% · 3.0 KB/s','6% · 0 B/s']);
 console.log(JSON.stringify({chunks,total,scheduled,beforePaint,mutations,elapsedMs:elapsed,sampleClockReads,finalPercent,finalSpeed,slow}));
 observer.disconnect();progress('confirming');finish({action:'updated',persistence:'confirmed'});await tick();
});
