import test from 'node:test';import assert from 'node:assert/strict';import {JSDOM} from 'jsdom';
import {createSurfaceMotion} from '../src/surface-motion.js';
function fixture(t,{hero=true}={}){
 const dom=new JSDOM('<div id="shell" style="--mie-motion-surface-open:520ms;--mie-motion-surface-close:460ms;--mie-ease-surface:cubic-bezier(.32,.72,0,1);--mie-motion-hero:760ms;--mie-blur-hero:14px"><button><span>App</span></button></div><section style="border-radius:16px"><header>'+(hero?'<img data-tool-icon src="icon.png">':'')+'</header><main>Body</main></section>');
 const host=dom.window,doc=host.document,panel=doc.querySelector('section'),target=doc.querySelector('img'),button=doc.querySelector('button'),calls=[],pending=new Set();
 panel.getBoundingClientRect=()=>({left:100,top:20,width:600,height:700});
 if(target)target.getBoundingClientRect=()=>({left:116,top:36,width:52,height:52});
 host.Element.prototype.getBoundingClientRect=function(){return {left:326,top:296,width:148,height:148};};
 host.Element.prototype.animate=function(frames,options){let finish;const a={finished:new Promise(r=>finish=r),cancel(){finish();pending.delete(a);}};calls.push({el:this,frames,options});pending.add(a);return a;};
 const motion=createSurfaceMotion({host,shell:{root:doc.querySelector('#shell')},launcher:{originRect:()=>({left:900,top:300,width:64,height:64}),originElement:origin=>origin?.source==='sidebar'?button:null}});
 t.after(()=>{motion.cancel();dom.window.close();});return {host,doc,panel,target,motion,calls,pending};
}
const tick=()=>new Promise(r=>setImmediate(r));
async function finishStage(f){for(const a of [...f.pending])a.cancel();await tick();}
const sidebar={source:'sidebar',id:'test.motion'};
function assertOrbReturn(f){
 assert.equal(f.calls.length,1,'the entire window shrinks and fades together');
 const [flight]=f.calls;
 assert.equal(flight.el,f.panel);
 assert.deepEqual(flight.options,{duration:460,easing:'cubic-bezier(.32,.72,0,1)',fill:'both'});
 assert.deepEqual(flight.frames,[
  {transform:'none',opacity:1,clipPath:'inset(0 round 16px)'},
  {transform:'translate(800px,280px) scale(0.10666666666666667,0.09142857142857143)',opacity:0,clipPath:'inset(0 round 50%)'},
 ]);
}
test('brand splash exists on first opening frame; only its veil blurs, then fades as icon lands',async t=>{
 const f=fixture(t),opening=f.motion.run(f.panel,{},true);
 const hero=f.doc.querySelector('[data-surface-hero]'),veil=f.doc.querySelector('[data-surface-veil]');assert.ok(hero);assert.ok(veil);assert.equal(veil.style.backdropFilter,'blur(14px)');assert.equal(f.target.style.visibility,'hidden');assert.equal(f.panel.style.filter,'');assert.equal(f.doc.querySelector('[data-surface-face]'),null);
 assert.equal(f.calls.some(c=>c.el===hero),false,'hero is prepared during the window flight, not created after it');for(const a of [...f.pending])a.cancel();await tick();
 const landing=f.calls.find(c=>c.el===hero),reveal=f.calls.find(c=>c.el===veil);assert.ok(landing);assert.equal(landing.frames[1].offset,.16);assert.equal(reveal.frames.at(-1).opacity,0);assert.equal(reveal.options.duration,760);
 for(const a of [...f.pending])a.cancel();await opening;assert.equal(f.doc.querySelector('[data-surface-splash]'),null);assert.equal(f.target.style.visibility,'');
});
test('resize cancellation and reduced motion cannot leave a blurred splash or hidden header',async t=>{
 const f=fixture(t),opening=f.motion.run(f.panel,{},true);f.motion.cancel();await opening;assert.equal(f.doc.querySelector('[data-surface-splash]'),null);assert.equal(f.target.style.visibility,'');
 f.host.matchMedia=()=>({matches:true});await f.motion.run(f.panel,{},true);assert.equal(f.doc.querySelector('[data-surface-splash]'),null);
});
test('Honeycomb closing stays opaque and does not call external-origin callbacks',async t=>{
 const f=fixture(t),origin={kind:'shortcut',active(){throw Error('retired external origin');}};
 const closing=f.motion.run(f.panel,origin,false);assert.equal(f.calls.find(c=>c.el===f.panel).frames.at(-1).opacity,1);
 for(const a of [...f.pending])a.cancel();await closing;
});

test('a Sidebar Surface opens as before and closes like a standalone floating ball',async t=>{
 const f=fixture(t,{hero:false});
 const opening=f.motion.run(f.panel,sidebar,true);
 await finishStage(f);await opening;
 const opened=f.calls.splice(0);
 assert.equal(opened.find(call=>call.el===f.panel).options.duration,520);
 assert.equal(opened.find(call=>call.el.hasAttribute('data-surface-face')).frames[0].opacity,1);
 const shell=f.doc.querySelector('#shell');shell.setAttribute('data-sidebar-cover','');
 const closing=f.motion.run(f.panel,sidebar,false);
 assertOrbReturn(f);
 assert.equal(shell.hasAttribute('data-sidebar-cover'),false);
 assert.equal(f.panel.querySelector('[data-surface-face]'),null);
 await finishStage(f);await closing;
 assert.equal(f.panel.querySelector('[data-surface-face]'),null);
});

test('the Sidebar title splash still lands on open and the branded window closes as one layer',async t=>{
 const f=fixture(t);
 const opening=f.motion.run(f.panel,sidebar,true);
 await finishStage(f);await finishStage(f);await opening;
 assert.ok(f.calls.some(call=>call.el.hasAttribute('data-surface-hero')));
 f.calls.length=0;
 const closing=f.motion.run(f.panel,sidebar,false);
 assertOrbReturn(f);
 assert.equal(f.target.style.visibility,'');
 assert.equal(f.panel.querySelector('[data-surface-splash]'),null);
 await finishStage(f);await closing;
 assert.equal(f.target.style.visibility,'');
 assert.equal(f.panel.querySelector('[data-surface-splash]'),null);
});

test('interrupted or reduced-motion Sidebar return restores inline window styles',async t=>{
 const f=fixture(t);
 f.panel.style.transformOrigin='center';f.panel.style.overflow='auto';
 const closing=f.motion.run(f.panel,sidebar,false);
 assert.equal(f.panel.style.transformOrigin,'0 0');
 f.motion.cancel();await closing;
 assert.equal(f.panel.style.transformOrigin,'center');
 assert.equal(f.panel.style.overflow,'auto');
 assert.equal(f.target.style.visibility,'');
 assert.equal(f.panel.querySelector('[data-surface-splash]'),null);
 assertOrbReturn(f);
 const priorCalls=f.calls.length;
 f.host.matchMedia=()=>({matches:true});
 await f.motion.run(f.panel,sidebar,false);
 assert.equal(f.calls.length,priorCalls);
});
