import {test} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createHubProjectInfo, projectRelease} from '../src/project-info.js';
import {createReleaseNotesView} from '../src/release-notes.js';
import {createHubUpdateChecker,HUB_REPOSITORY} from '../src/hub-update-check.js';

const repo='https://github.com/Example/Project', api='https://api.github.com/repos/Example/Project';
const target=projectRelease(repo,'1.2.3',{releaseId:24});
const row={id:24,tag_name:'v1.2.3',draft:false,prerelease:true,body:'## 更新说明\n1-1. 详细变化。',url:api+'/releases/24',html_url:repo+'/releases/tag/v1.2.3'};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const makeHost=t=>{
  const win=new JSDOM('<html><body><main></main></body></html>',{url:'https://test.invalid'}).window;
  win.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  win.HTMLDialogElement.prototype.close=function(){this.open=false;};
  t.after(()=>win.close());
  return win;
};
const signal=()=>new AbortController().signal;

test('GitHub About is cached per canonical public repository, not per extension name or tab',async t=>{
  const win=makeHost(t),calls=[];
  const info=createHubProjectInfo(win,async(url,options)=>{
    calls.push([url,options]);
    return Response.json({private:false,full_name:'example/PROJECT',description:'共享简介'},
      {headers:{'Cache-Control':'public, max-age=60'}});
  });
  assert.equal(info.about(repo).value,null);
  assert.equal(info.captureAbout(repo,{private:true,full_name:'Example/Project',description:'private'}),null);
  assert.equal(info.captureAbout(repo,{private:false,full_name:'example/wrong',description:'stale'}),null);
  assert.equal(win.localStorage.length,0);
  assert.equal(await info.readAbout(repo,signal()),'共享简介');
  assert.equal(await info.readAbout(repo.toLowerCase()+'.git',signal()),'共享简介');
  assert.equal(calls.length,1);
  assert.equal(calls[0][0],api);
  assert.equal(calls[0][1].credentials,'omit');
  assert.equal(calls[0][1].referrerPolicy,'no-referrer');
  assert.equal(calls[0][1].redirect,'error');
  const offline=createHubProjectInfo(win,async()=>{throw Error('offline');});
  assert.equal(offline.about(repo.toLowerCase()).value,'共享简介');
  assert.equal(await offline.readAbout(repo,signal()),null);
  assert.equal(offline.about(repo).value,'共享简介');
  assert.equal(offline.about(repo+'2').value,null);
  info.catalogAbout(repo,'旧目录',Infinity);
  assert.equal(info.about(repo).value,'共享简介');
  info.captureAbout(repo,{private:false,full_name:'example/project',description:null});
  assert.equal(info.about(repo).value,'');
});

test('no storage or private browsing does not block direct reads; no-store stays out of persistent storage',async t=>{
  const win=makeHost(t);
  const fetch=async()=>Response.json({private:false,full_name:'example/project',description:'ok'},{headers:{'cache-control':'no-store'}});
  const info=createHubProjectInfo(win,fetch);
  assert.equal(await info.readAbout(repo,signal()),'ok');assert.equal(win.localStorage.length,0);
  Object.defineProperty(win,'localStorage',{get(){throw Error('disallowed');}});
  const noStorage=createHubProjectInfo(win,async()=>Response.json({private:false,full_name:'example/project',description:'visible'}));
  assert.equal(await noStorage.readAbout(repo,signal()),'visible');
  assert.equal(noStorage.about(repo).value,'visible');
});

test('exact version, owner, tag, id and draft are independent of installation compatibility',async t=>{
  const win=makeHost(t);
  for(const invalid of ['http://github.com/test/project','https://untrusted.invalid/o/p',repo+'?secret=1','https://user@github.com/o/r']) {
    assert.equal(projectRelease(invalid,'1.2.3'),null);
  }
  assert.equal(projectRelease(repo,'1.2.3',{tag:'v0.0.1'}),null);
  assert.equal(projectRelease(repo,'1.2.3',{releaseId:0}),null);
  assert.equal(projectRelease(repo,'1.2.3',{tag:'1.2.3'}).tag,'1.2.3');
  assert.equal(projectRelease(repo,'1.0.0+test').endpoint,api+'/releases/tags/v1.0.0%2Btest');
  for(const bad of [{draft:true},{draft:undefined},{tag_name:'v1.2.4'},{id:29},{url:api+'/releases/1'},
    {url:'https://api.github.com/repos/other/repo/releases/24'},{html_url:repo+'/releases/tag/v1.2.5'}]) {
    const info=createHubProjectInfo(win,async()=>Response.json({...row,...bad}));
    assert.equal((await info.readRelease(target,signal())).error,'identity');
    assert.equal(info.cachedRelease(target),null);
  }
  let n=0;
  const info=createHubProjectInfo(win,async(url,options)=>{
    assert.equal(url,api+'/releases/tags/v1.2.3');
    assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');assert.equal(options.referrerPolicy,'no-referrer');
    assert.deepEqual(Object.keys(options.headers),['Accept']);
    n++;return Response.json(row);
  });
  assert.equal((await info.readRelease(target,signal())).entry.body,row.body);
  assert.equal((await info.readRelease(target,signal())).entry.prerelease,true);assert.equal(n,1);
  assert.equal(info.cachedRelease(projectRelease(repo+'2','1.2.3')),null);
  assert.equal(info.cachedRelease(projectRelease(repo,'1.2.3',{releaseId:29})),null);
  info.captureRelease(repo,{...row,updated_at:'2026-11-11',body:undefined});
  assert.equal(info.cachedRelease(target),null);
});

test('one reader can leave a shared request, all readers leaving releases even an unresponsive fetch',async t=>{
  const win=makeHost(t);let requests=0,respond,active;
  const info=createHubProjectInfo(win,async(url,options)=>{
    requests++;active=options.signal;return new Promise(resolve=>{respond=resolve;});
  });
  const a=new AbortController(),b=new AbortController();
  const p=info.readRelease(target,a.signal),q=info.readRelease(target,b.signal);
  await tick();assert.equal(requests,1);
  a.abort();await assert.rejects(p,{name:'AbortError'});assert(!active.aborted);
  respond(Response.json(row));assert.equal((await q).entry.body,row.body);
  const c=new AbortController(),late=info.readRelease(target,c.signal,true);
  await tick();c.abort();await assert.rejects(late,{name:'AbortError'});assert(active.aborted);
  const stale=respond,retry=info.readRelease(target,signal(),true);
  await tick();respond(Response.json({...row,body:'new'}));await retry;
  stale(Response.json({...row,body:'old'}));await tick();
  assert.equal(info.cachedRelease(target).body,'new');
});

test('Hub check reuses current and target bodies, including a higher prerelease; no new update payload fields',async t=>{
  const host=makeHost(t);let count=0;
  const info=createHubProjectInfo(host,async()=>{throw Error('unexpected second read');});
  const checker=createHubUpdateChecker({currentVersion:'1.0.0',projectInfo:info,fetch:async()=>{
    count++;return Response.json([{id:10,tag_name:'v1.0.0',draft:false,prerelease:false,body:'current'},
      {id:11,tag_name:'v1.2.3',draft:false,prerelease:true,body:'target'},{id:9,tag_name:'v2.0.0',draft:true,body:'draft'}]);
  }});
  const next=await checker.check();
  assert.deepEqual(next.targetRelease,{releaseId:11,tag:'v1.2.3',version:'1.2.3'});
  for(const [version,text] of [['1.0.0','current'],['1.2.3','target']]){
    const result=await info.readRelease(projectRelease(HUB_REPOSITORY,version),signal());
    assert.equal(result.entry.body,text);
  }
  assert.equal(count,1);assert.equal(info.cachedRelease(projectRelease(HUB_REPOSITORY,'2.0.0')),null);
  checker.dispose();
});


test('notes dialog safely renders adjacent headings, links and code, keeps full text and real publication state',async t=>{
  const win=makeHost(t),doc=win.document,container=doc.querySelector('main');
  const long='内容'.repeat(36000)+'正文末尾';
  const body=['## 更新说明','## 1.【标题】','1-1. '+long,'','- **保留** \x60脚本.json\x60',
    '![image](https://images.invalid/x.png) <img src=x onerror=alert(1)>',
    '[危险](javascript:alert) [文档](../../issues) [作者](https://example.org/)','\x60\x60\x60xml','<img src="x">','\x60\x60\x60'].join('\n');
  const info=createHubProjectInfo(win,async()=>Response.json({...row,body,prerelease:undefined}));
  const view=createReleaseNotesView(win,container,info);
  const trigger=view.button('示例',target);container.append(trigger);
  trigger.click();await tick();
  const dialog=doc.querySelector('dialog[open]');
  assert.equal(dialog.querySelectorAll('h3').length,2);
  assert(dialog.querySelector('article').textContent.includes(long));
  assert(dialog.querySelector('article').textContent.includes('<img src=x onerror=alert(1)>'));
  assert.equal(dialog.querySelectorAll('img,iframe,script,video,audio').length,0);
  assert.equal(dialog.querySelector('pre').textContent,'<img src="x">');
  assert.equal(dialog.querySelector('code').textContent,'脚本.json');
  assert.equal(dialog.querySelector('.mm-identity-badge').textContent,'发行状态待核实');
  assert.equal(dialog.querySelectorAll('article a').length,2);
  for(const a of dialog.querySelectorAll('a')) {
    assert.equal(a.protocol,'https:');assert.equal(a.rel,'noopener noreferrer');
  }
  dialog.querySelector('.mm-hub-capsule .mm-return').click();
  assert.equal(doc.activeElement,trigger);assert(!view.isOpen());
});

test('release read failures and unpublished builds can be retried without touching the update path',async t=>{
  const win=makeHost(t),container=win.document.querySelector('main');
  const queue=[404,429,500,0,'',null,'正文'];
  const info=createHubProjectInfo(win,async()=>{
    const status=queue.shift();
    if(status===0)throw Error('offline');
    if(typeof status==='number')return Response.json({},{status});
    return Response.json({...row,body:status});
  });
  const view=createReleaseNotesView(win,container,info);
  const trigger=view.button('示例',target);container.append(trigger);trigger.click();await tick();
  const dialog=container.querySelector('dialog'),message=dialog.querySelector('[role=status]');
  assert.match(message.textContent,/暂无公开更新日志/);
  assert.equal(dialog.querySelector('a').href,repo+'/releases');
  const refresh=dialog.querySelector('.mm-release-meta button');
  for (const text of [/限制/,/暂时无法/,/暂时无法/,/暂无公开/,/暂无公开/,/^$/]) {
    refresh.click();await tick();assert.match(message.textContent,text);
  }
  assert.equal(dialog.querySelector('article').textContent,'正文');
  assert.equal(dialog.querySelector('a').href,target.page);
  assert(view.close());assert.equal(queue.length,0);
});

test('an unpublished version is shared briefly, respecting server directives and explicit refresh',async t=>{
  const win=makeHost(t);
  let reads=0,now=100,policy='public, max-age=1',status=404;
  win.performance.now=()=>now;
  const info=createHubProjectInfo(win,async()=>{
    reads++;
    return Response.json(status===200?row:{},{status,headers:{'cache-control':policy}});
  });
  const missing=async(other=target)=>assert.equal((await info.readRelease(other,signal())).error,'missing');
  await missing();await missing();assert.equal(reads,1);
  now+=1001;await missing();assert.equal(reads,2);
  await missing(projectRelease(repo,'1.2.3',{releaseId:52}));assert.equal(reads,3);
  policy='no-store';await missing();await missing();assert.equal(reads,5);
  policy='no-cache';await missing();await missing();assert.equal(reads,7);
  policy='public, max-age=120';await missing();await missing();assert.equal(reads,8);
  status=200;
  assert.equal((await info.readRelease(target,signal(),true)).entry.body,row.body);
  assert.equal((await info.readRelease(target,signal())).entry.body,row.body);assert.equal(reads,9);
  status=404;await info.readRelease(target,signal(),true);
  info.captureRelease(repo,{...row,body:'现在已发布'});
  assert.equal((await info.readRelease(target,signal())).entry.body,'现在已发布');
  assert.equal(reads,10);
});

test('a visible preview measures wrapped lines, expands in place, and reuses the release across readers',async t=>{
  const win=makeHost(t),container=win.document.querySelector('main');
  let visible,resized,disconnected=0,reads=0;
  win.IntersectionObserver=class {
    constructor(fn){visible=fn;}
    observe(node){assert(node.classList.contains('mm-release-preview'));}
    disconnect(){disconnected++;}
  };
  win.ResizeObserver=class {
    constructor(fn){resized=fn;}
    observe(el){assert(el.classList.contains('mm-release-sample'));}
    disconnect(){disconnected++;}
  };
  const body=['# 示例 1.2.3','## 更新说明：','## 变化','**新功能**','[说明](https://example.org/)',
    '![picture](https://images.invalid/test.png) <script>test()</script>','- 第五行','- 最后一项'].join('\n');
  const info=createHubProjectInfo(win,async()=>{reads++;return Response.json({...row,body});});
  const view=createReleaseNotesView(win,container,info),cards=view.previews();
  container.append(cards.update('示例',target,{...target}));
  assert.equal(cards.root.children.length,1);
  const card=cards.root.firstChild,sample=card.querySelector('.mm-release-sample');
  const more=card.querySelector('.mm-release-more'),reader=card.querySelector('.mm-release-open');
  let contentHeight=120;
  Object.defineProperties(sample.parentElement,{clientWidth:{value:350},clientHeight:{value:96}});
  Object.defineProperty(sample,'scrollHeight',{get:()=>contentHeight});
  visible([{isIntersecting:false}]);await tick();assert.equal(reads,0);
  visible([{isIntersecting:true}]);await tick();assert.equal(reads,1);
  assert.equal(more.hidden,false);assert.match(sample.textContent,/^变化新功能/);
  assert(!sample.textContent.includes('最后一项'));
  assert(!card.querySelector('img,script'));assert.equal(sample.querySelector('a').tabIndex,-1);
  contentHeight=96;resized();assert(more.hidden);
  assert.equal(sample.querySelector('a').tabIndex,0);
  contentHeight=144;resized();assert(!more.hidden);
  more.click();
  assert.equal(more.getAttribute('aria-expanded'),'true');
  const article=card.querySelector('article');
  assert.match(article.textContent,/^变化新功能/);
  assert.match(article.textContent,/最后一项/);
  assert(!article.querySelector('img,script'));
  cards.update('示例',{...target},target);
  assert.equal(article,cards.root.querySelector('article'));
  reader.click();await tick();assert.match(container.querySelector('dialog article').textContent,/示例 1.2.3/);
  assert(view.close());assert.equal(win.document.activeElement,reader);
  more.click();assert.equal(more.getAttribute('aria-expanded'),'false');
  assert(!card.querySelector('article'));assert.equal(reads,1);
  cards.clear();assert(!cards.root.childNodes.length);assert(disconnected>=2);
});

test('preview retry, short body and cancellation are local to the active version',async t=>{
  const win=makeHost(t),container=win.document.querySelector('main');
  const waiting=[];
  win.IntersectionObserver=class{
    constructor(fn){this.fn=fn;}
    observe(){queueMicrotask(()=>this.fn([{isIntersecting:true}]));}
    disconnect(){}
  };
  const info=createHubProjectInfo(win,async(url,opts)=>new Promise(resolve=>waiting.push({url,resolve,signal:opts.signal})));
  const cards=createReleaseNotesView(win,container,info).previews();
  container.append(cards.update('示例',target));await tick();
  waiting[0].resolve(Response.json({},{status:429}));await tick();
  const retry=cards.root.querySelector('.mm-release-retry');
  assert.match(cards.root.textContent,/限制/);retry.click();retry.click();await tick();
  assert.equal(waiting.length,2);
  cards.update('示例',projectRelease(repo,'2.0.0'));await tick();
  assert(waiting[1].signal.aborted);
  waiting[1].resolve(Response.json(row));
  waiting[2].resolve(Response.json({...row,id:25,tag_name:'v2.0.0',url:api+'/releases/25',html_url:repo+'/releases/tag/v2.0.0',body:'短日志'}));
  await tick();
  assert.equal(cards.root.querySelector('.mm-release-sample').textContent,'短日志');
  assert(cards.root.querySelector('.mm-release-more').hidden);
  assert(!cards.root.querySelector('.mm-release-retry'));
  assert.equal(info.cachedRelease(target),null);
  cards.clear();assert.equal(cards.root.children.length,0);
});
