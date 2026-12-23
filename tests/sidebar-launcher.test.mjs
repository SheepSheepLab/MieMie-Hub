import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {sidebarEdgeLayout,sidebarDiscAt,createSidebarLauncher} from '../src/sidebar-launcher.js';
import {honeycombScale} from '../src/honeycomb-launcher.js';

test('an overflowing rail shows at most one smaller disc per end and no clipped fragments',()=>{
  for(const height of [173,355,629,809]){
    for(const size of [38.4,51.2,64]){
      for(const coarse of [true,false]){
        const pitch=Math.max(coarse?44:0,size+(height<260?5:8));
        const layout=sidebarEdgeLayout(height,size,pitch,coarse);
        const {inset,full,extra}=layout;
        assert.equal(sidebarDiscAt(inset,layout).scale,honeycombScale(1,2));
        assert.equal(sidebarDiscAt(inset-.01,layout).scale,0);
        assert.equal(sidebarDiscAt(height-inset+.01,layout).scale,0);
        assert.equal(sidebarDiscAt(full,layout).scale,1);
        assert.equal(sidebarDiscAt(size/2+5+extra,layout).scale,1);
        assert.equal(sidebarDiscAt(height-size/2-5-extra,layout).scale,1);
        for(let offset=0;offset<pitch;offset+=.25){
          const small=[0,0];
          let lastBottom=0;
          for(let y=offset-pitch;y<height+pitch;y+=pitch){
            const {scale,shift}=sidebarDiscAt(y,layout);
            if(!scale)continue;
            if(scale<1)small[Number(y>height/2)]++;
            assert.ok(scale>=honeycombScale(1,2)&&scale<=1);
            const r=Math.max(coarse?22:0,size*scale/2);
            assert.ok(y+shift-r>=lastBottom-1e-6);
            lastBottom=y+shift+r;
            assert.ok(lastBottom<=height);
          }
          assert.ok(small.every(n=>n<=1));
        }
      }
    }
  }
});

function fixture(t,viewTimeline){
  const dom=new JSDOM('<!doctype html><section></section>');
  const host=dom.window,root=host.document.querySelector('section');
  const queries=new Map(),observers=[];
  host.matchMedia=query=>{
    if(!queries.has(query))queries.set(query,Object.assign(new host.EventTarget(),{matches:query.includes('coarse')}));
    return queries.get(query);
  };
  host.CSS={supports:s=>viewTimeline&&s.includes('timeline')};
  host.IntersectionObserver=class{
    constructor(fn,options){observers.push(this);this.fn=fn;this.options=options;this.slots=[];}
    observe(node){this.slots.push(node);}
    disconnect(){this.stopped=true;}
  };
  const viewport={top:0,left:0,width:390,height:355};
  const shell={root,getDock:()=>({viewport,size:51.2})};
  const rail=createSidebarLauncher({host,shell,onGeometryChange:()=>rail.resize()});
  const panel=root.querySelector('#mm-hub-sidebar');
  const list=panel.querySelector('.mm-sidebar-apps'),scroll=panel.querySelector('.mm-sidebar-scroll');
  scroll.getBoundingClientRect=()=>({top:0,height:panel.hidden?0:viewport.height});
  list.getBoundingClientRect=()=>({height:10+list.childElementCount*59.2-8});
  const buttons=Array.from({length:25},(_,i)=>{
    const b=host.document.createElement('button');b.dataset.hubApp='fixture.'+i;return b;
  });
  const preference=host.matchMedia('(prefers-reduced-motion: reduce)');
  rail.enable(true);rail.open({focus:false});
  t.after(()=>{rail.dispose();host.close();});
  return {host,rail,root,panel,scroll,buttons,preference,observers,viewport};
}

test('resize and runtime changes restore centering without replacing live app buttons',t=>{
  const {host,rail,root,buttons,panel,scroll,preference,viewport,observers}=fixture(t,true);
  rail.setItems(buttons.slice(0,6));
  assert.ok(panel.hasAttribute('data-overflow'),'six need 357.2px at this size');
  viewport.height=358;rail.resize();
  assert.ok(panel.hasAttribute('data-static-list'));
  assert.ok(!panel.hasAttribute('data-overflow'));
  const first=buttons[0].parentNode;
  rail.setItems(buttons);
  assert.ok(panel.hasAttribute('data-overflow'));
  assert.equal(panel.dataset.edgeMotion,'view');
  assert.equal(buttons[0].parentNode,first);
  const style=root.querySelector('#mm-hub-sidebar-dock style');
  assert.ok(style.textContent.includes('mm-sidebar-disc-edge'));
  const node=style.firstChild;
  rail.resize();
  assert.equal(style.firstChild,node,'no keyframe churn at fixed geometry');
  preference.matches=true;preference.dispatchEvent(new host.Event('change'));
  assert.ok(panel.dataset.edgeMotion==='still'&&panel.hasAttribute('data-overflow'));
  assert.deepEqual(observers.at(-1).options.threshold,[0,1]);
  preference.matches=false;preference.dispatchEvent(new host.Event('change'));
  assert.equal(panel.dataset.edgeMotion,'view');
  scroll.scrollTop=75;
  viewport.height=1800;rail.resize();
  assert.ok(!panel.dataset.edgeMotion&&panel.hasAttribute('data-static-list'));
  assert.equal(scroll.scrollTop,0);
  rail.setItems([]);
  assert.equal(panel.querySelectorAll('button').length,0);
  rail.setItems(buttons.slice(0,1));
  assert.equal(panel.querySelector('button'),buttons[0]);
});

test('adding ten launchers preserves the originals and visible capacity follows viewport height',t=>{
  const {rail,panel,buttons,scroll,viewport}=fixture(t,true);
  viewport.height=743;
  const originals=buttons.slice(0,6);
  rail.setItems(originals);
  assert.ok(panel.hasAttribute('data-static-list'));
  const extended=buttons.slice(0,originals.length+10);
  rail.setItems(extended);
  assert.ok(panel.hasAttribute('data-overflow'));
  assert.deepEqual([...panel.querySelectorAll('button')],extended);
  const view=sidebarEdgeLayout(viewport.height,51.2,59.2,true);
  const visible=extended.filter((_,i)=>sidebarDiscAt(view.full+i*59.2,view).scale>0);
  assert.ok(visible.length>10 && visible.length<extended.length);
  viewport.height=1000;rail.resize();
  assert.ok(panel.hasAttribute('data-static-list'));
  assert.equal(panel.dataset.edgeMotion,undefined);
  assert.deepEqual([...panel.querySelectorAll('button')],extended);
  viewport.height=360;rail.resize();
  assert.ok(panel.hasAttribute('data-overflow'));
  scroll.scrollTop=scroll.clientHeight+120;
  scroll.dispatchEvent(new scroll.ownerDocument.defaultView.Event('scroll'));
  assert.ok(!panel.hasAttribute('data-scroll-up')&&!panel.hasAttribute('data-scroll-down'));
  rail.setItems(originals);
  assert.deepEqual([...panel.querySelectorAll('button')],originals);
  assert.ok(panel.hasAttribute('data-static-list'));
});

test('launch moves only a small edge disc into the nearest full-size row and preserves it on return',t=>{
  const {host,rail,buttons,scroll,preference,viewport}=fixture(t,false);
  rail.setItems(buttons);
  const size=51.2, {inset,full}=sidebarEdgeLayout(viewport.height,size,59.2,true);
  const item=buttons[8],slot=item.parentElement;
  let center,arrival;
  const box=d=>new host.DOMRect(320-d/2,center-scroll.scrollTop-d/2,d,d);
  slot.getBoundingClientRect=()=>box(size);
  // Even if the browser has not sampled its scroll-linked scale yet, launch
  // geometry has to be based on the updated slot.
  item.getBoundingClientRect=()=>box(size/2);
  item.animate=frames=>{
    assert.equal(Number(item.style.scale),1,'old scale cleared before the first frame');
    assert.equal(item.style.translate,'');
    arrival={frames,cancel(){this.cancelled=true;}};
    return arrival;
  };
  for(const reduce of [false,true]){
    preference.matches=reduce;preference.dispatchEvent(new host.Event('change'));
    for(const [y,target] of [[inset+3,full],[viewport.height-inset-3,viewport.height-full],[178,178]]){
      scroll.scrollTop=420;center=420+y;arrival=null;
      item.style.scale=y===target?'1':'.5';item.style.translate=y===target?'':'0 6px';
      item.dispatchEvent(new host.FocusEvent('focusin',{bubbles:true}));
      assert.equal(scroll.scrollTop,420,'pressing down does not move the target');
      const origin={...rail.capture(item.dataset.hubApp),source:'sidebar'};
      assert.equal(origin.scrollTop,center-target);
      assert.equal(origin.promoted,y!==target);
      assert.equal(Number(item.style.scale),1);
      assert.equal(!!arrival,!reduce&&y!==target);
      if(origin.promoted){
        const rect=rail.originRect(origin);
        assert.equal(rect.width,size);
        assert.ok(Math.abs(rect.top+rect.height/2-target)<.01);
      }
      rail.suspend(origin);
      scroll.scrollTop=0;
      rail.resume(origin);
      assert.equal(scroll.scrollTop,center-target);
      assert.equal(rail.originElement(origin),item);
      if(arrival)assert.ok(arrival.cancelled);
    }
  }
});

test('fallback measures inset root bounds, drops stale results and disconnects on disposal',t=>{
  const {rail,panel,buttons,observers}=fixture(t,false);
  rail.setItems(buttons);
  const io=observers.at(-1),button=buttons[0];
  assert.equal(io.slots.length,buttons.length);
  assert.equal(panel.dataset.edgeMotion,'observe');
  const margin=-parseFloat(io.options.rootMargin);
  const set=y=>io.fn([{target:io.slots[0],boundingClientRect:{top:y-29,height:58},rootBounds:{top:margin,height:355-2*margin}}]);
  const inset=margin-29;
  set(inset+59);assert.equal(Number(button.style.scale),1);
  set(inset);assert.equal(Number(button.style.scale),honeycombScale(1,2));
  set(inset-3);assert.equal(button.style.scale,''); // back to the slot's hidden CSS default
  rail.setItems(buttons.slice(0,3));assert.ok(io.stopped);
  set(inset);assert.equal(button.style.scale,'');
  rail.setItems(buttons);const again=observers.at(-1);
  assert.notEqual(again,io);
  rail.enable(false);assert.ok(again.stopped);
});
