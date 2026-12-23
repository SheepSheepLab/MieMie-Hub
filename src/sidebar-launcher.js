import {SIDEBAR_MOTION} from './motion-tuning.js';
import {honeycombPosition,honeycombScale} from './honeycomb-launcher.js';

// One transition per edge, strictly shorter than one row. Outside it a
// zero-sized button stays in the tab order without painting or taking taps.
export function sidebarEdgeLayout(height,size,pitch,coarse,still=false){
  const minScale=honeycombScale(1,2);
  const edge=Math.min(Math.floor(height/2)-3,Math.ceil(Math.max(coarse?23:0,size*minScale/2+5)));
  // Integer observer margins produce the same edge in old and new webviews.
  const band=2*Math.floor(Math.min(pitch-.5,height/2-edge-1)/2);
  if(band<=0)return null;
  const compression=coarse?Math.max(0,Math.min(1,(1-44/pitch)/(1-minScale))):1;
  // Split the fractional row equally. At either stop the opposite edge
  // shows one small continuation, with room for pixel rounding.
  const spare=height-2*edge-band-3;
  const inset=edge+(spare>=pitch?Math.floor(spare%pitch/2):0);
  const full=inset+band+1;
  const single=height-2*inset<pitch;
  return {height,size,inset,band,compression,full,single,still,extra:Math.max(0,full-size/2-5)};
}
export function sidebarDiscAt(y,{height,band,inset,compression}){
  const distance=Math.min(y,height-y);
  if(distance<inset)return {scale:0,shift:0};
  const t=Math.max(0,1-(distance-inset)/band);
  const shift=band*compression*(t-honeycombPosition(t,2));
  return {scale:honeycombScale(t,2),shift:y>height/2?-shift:shift};
}

// A shared curve from the bottom of the slot entering to its top leaving.
// Step across the invisible part so no clipped fragment or second tiny
// disc remains. Only the button moves, keeping its reference slot stable.
function sidebarEdgeKeyframes(layout){
  const {size,height,band,inset}=layout;
  const disc=['0%{scale:0;animation-timing-function:step-end}'],hit=[];
  for(const side of [1,-1]){
    for(let i=0;i<=12;i++){
      const d=inset+band*(side===1?i:12-i)/12;
      const {scale,shift}=sidebarDiscAt(side===1?height-d:d,layout);
      const progress=100*(d+size/2)/(height+size);
      const at=(side===1?progress:100-progress).toFixed(5)+'%';
      const step=side===-1&&i===12?';animation-timing-function:step-start':'';
      disc.push(at+'{translate:0 '+shift.toFixed(3)+'px;scale:'+scale.toFixed(5)+step+'}');
      hit.push(at+'{scale:'+(1/scale).toFixed(5)+'}');
    }
  }
  disc.push('100%{scale:0}');
  return '@keyframes mm-sidebar-disc-edge{'+disc.join('')+'}@keyframes mm-sidebar-hit-edge{'+hit.join('')+'}';
}

export function createSidebarWaves(doc,className){
  const group=doc.createElement('span');group.className=className;group.setAttribute('aria-hidden','true');
  for(let i=0;i<2;i++){
    const wave=doc.createElement('span');wave.className='mm-sidebar-wave';group.append(wave);
  }
  return group;
}

// This launcher owns the right edge and the app list. The host keeps the edge hit targets.
export function createSidebarLauncher({host,shell,onOpen,onClose,onGeometryChange}) {
  const doc=host.document, dock=doc.createElement('div'), rail=doc.createElement('div');
  const handle=doc.createElement('button'), travel=doc.createElement('div'), mark=doc.createElement('span');
  const scroll=doc.createElement('div'), apps=doc.createElement('div');
  dock.id='mm-hub-sidebar-dock';dock.hidden=true;
  dock.style.setProperty('--mm-sidebar-disc-motion',SIDEBAR_MOTION.discs+'ms');
  dock.style.setProperty('--mm-sidebar-ease',SIDEBAR_MOTION.ease);
  rail.id='mm-hub-sidebar';rail.setAttribute('role','group');rail.setAttribute('aria-label','右侧栏应用');
  handle.type='button';handle.dataset.hubSidebarHandle='';handle.setAttribute('aria-controls',rail.id);
  travel.className='mm-sidebar-travel';mark.className='mm-sidebar-mark';mark.setAttribute('aria-hidden','true');
  scroll.className='mm-sidebar-scroll';apps.className='mm-sidebar-apps';
  scroll.append(apps);rail.append(scroll);travel.append(rail,mark);dock.append(handle,travel);shell.root.append(dock);

  const motionPreference=host.matchMedia?.('(prefers-reduced-motion: reduce)');
  const reduced=()=>motionPreference?.matches;
  const nativeTop=doc.getElementById('top-bar'), nativeControls=doc.getElementById('top-settings-holder');
  const chat=doc.getElementById('chat'), chatShell=doc.getElementById('sheld');
  const notice=doc.querySelector('.mm-notice-root');
  const noticeLanes=notice?[...notice.querySelectorAll('.mm-notice-lane')]:[];
  const supportsModal=host.CSS?.supports('selector(:modal)');
  let enabled=false,opened=false,suspended=false,reason='',requestedReason='',hoverIn,hoverOut,slide,modeTravel,pulse,pulseTimer;
  let items=[],selected=null,gesture=null,suppressClickUntil=0,pointer=null,bounds=null,geometryObserver,noticeObserver;
  let recentTouch=null,nativeSwipe=null,nativeSwipeExpiry;

  const edgeStyle=doc.createElement('style');
  const nativeEdgeMotion=host.CSS?.supports?.('animation-timeline: view(block)')&&host.CSS.supports('view-timeline: --mm-disc block');
  const coarsePointer=host.matchMedia?.('(pointer: coarse)');
  let edgeLayout=null,edgeObserver,edgeArrival;

  function resetEdges(){
    if(!edgeLayout)return;
    edgeArrival?.cancel();edgeArrival=null;
    edgeObserver?.disconnect();
    delete rail.dataset.edgeMotion;
    rail.removeAttribute('data-single-disc');
    rail.style.removeProperty('--mm-sidebar-band');
    if(edgeObserver)for(const button of items){
      button.style.removeProperty('scale');button.style.removeProperty('translate');
      button.style.removeProperty('--mm-sidebar-hit-scale');
    }
    edgeObserver=null;edgeLayout=null;
  }
  function paintObservedDisc(button,scale,shift){
    if(!scale&&!button.style.scale)return;
    button.style.translate=shift?'0 '+shift.toFixed(3)+'px':'';
    button.style.scale=scale?scale.toFixed(5):'';
    button.style.setProperty('--mm-sidebar-hit-scale',scale&&scale<1?(1/scale).toFixed(5):'');
  }
  function applyEdges(layout){
    if(!layout){resetEdges();return;}
    if(edgeLayout&&Object.keys(layout).every(key=>edgeLayout[key]===layout[key]))return;
    resetEdges();edgeLayout=layout;
    rail.toggleAttribute('data-single-disc',layout.single);
    if(nativeEdgeMotion&&!layout.still){
      edgeStyle.textContent=sidebarEdgeKeyframes(layout);
      if(!edgeStyle.parentNode)dock.append(edgeStyle);
      rail.dataset.edgeMotion='view';
      return;
    }
    // Older webviews observe untransformed slots. With reduced motion,
    // switch directly between hidden, small and full without interpolation.
    const {band,inset}=layout;
    rail.dataset.edgeMotion=layout.still?'still':'observe';
    rail.style.setProperty('--mm-sidebar-band',band+'px');
    edgeObserver=new host.IntersectionObserver(entries=>{
      if(edgeLayout!==layout)return;
      for(const entry of entries){
        const box=entry.boundingClientRect,root=entry.rootBounds;
        if(!root||!box.height)continue;
        // rootBounds already excludes the two observer margins. Restore
        // the inset using measured heights (some engines round rootMargin).
        const center=box.top+box.height/2-root.top+(layout.height-root.height)/2;
        const {scale,shift}=layout.still
          ?{scale:!entry.isIntersecting?0:entry.intersectionRatio>=1?1:honeycombScale(1,2),shift:0}
          :sidebarDiscAt(center,layout);
        paintObservedDisc(entry.target.firstElementChild,scale,shift);
      }
    },{root:scroll,rootMargin:'-'+(inset+band/2)+'px 0px',threshold:layout.still?[0,1]:Array.from({length:65},(_,i)=>i/64)});
    for(const slot of apps.children)edgeObserver.observe(slot);
  }
  function alignList(){
    const view=scroll.getBoundingClientRect(),height=apps.getBoundingClientRect().height;
    const spare=view.height-height, fits=view.height>0&&spare>=0;
    const overflow=view.height>0&&!fits&&items.length>0;
    const size=bounds.size;
    // Measure the pitch for the actual device (coarse pointers have a minimum gap).
    const pitch=items.length>1?(height-10-size)/(items.length-1):size;
    const still=!!reduced();
    const layout=overflow&&view.height>=size&&((nativeEdgeMotion&&!still)||host.IntersectionObserver)
      ?sidebarEdgeLayout(view.height,size,pitch,coarsePointer?.matches,still):null;
    const extra=layout?.extra||0;
    // Snap the resting group to a pixel for Safari's hover glow. When clipped,
    // the column has its own native scroll range independent of the composer.
    const offset=fits?Math.min(spare,Math.max(0,Math.round(bounds.center-height/2)-view.top)):extra;
    if(fits&&scroll.scrollTop)scroll.scrollTop=0;
    rail.toggleAttribute('data-static-list',fits);
    rail.toggleAttribute('data-overflow',overflow);
    apps.style.marginBlockStart=offset+'px';
    apps.style.marginBlockEnd=overflow?extra+'px':'';
    apps.style.setProperty('--mm-sidebar-extra',extra+'px');
    applyEdges(layout);
    const wash=fits?Math.max(0,height-10):view.height;
    rail.style.setProperty('--mm-sidebar-wash-center',(fits?offset+height/2:view.height/2)+'px');
    rail.style.setProperty('--mm-sidebar-wash-y',(items.length?wash/2+(bounds.width<=620?36:44):0)+'px');
  }
  function resize(){
    if(dock.hidden){retargetModeTravel();return;}
    const {viewport,size}=shell.getDock(), {left,top,width,height}=viewport;
    const css=host.getComputedStyle(shell.root), inset=edge=>Math.max(0,parseFloat(css.getPropertyValue('--mie-safe-'+edge))||0);
    // The dock spans the visual viewport. Only the app scroll area needs
    // to respect native chrome, safe areas and notification lanes.
    const right=left+width-inset('right'), minTop=top+inset('top'), bottom=top+height-inset('bottom');
    const center=top+height/2;
    const headerBottom=Math.min(bottom,Math.max(minTop,...[nativeTop,nativeControls].map(node=>{
      const r=node?.getBoundingClientRect();return r?.height&&r.bottom>minTop&&r.top<bottom?r.bottom:minTop;
    })));
    const handleSpace=parseFloat(host.getComputedStyle(dock).getPropertyValue('--mm-sidebar-handle-space'))||0;
    const hitOverhang=coarsePointer?.matches?Math.max(0,(44-size)/2):0;
    const trim=Math.max(handleSpace+hitOverhang,width<=360?6:width<=620?10:14);
    const railWidth=Math.max(width<=360?72:width<=620?80:96,size+trim+5);
    if(bounds&&(bounds.right!==right||bounds.top!==headerBottom||bounds.bottom!==bottom||bounds.left!==left||bounds.width!==width)) {
      clearTimers();cancelGesture(true);pointer=null;
    }
    bounds={right,top:headerBottom,bottom,left,width,railWidth,center,size};
    const compact=width<=360, mobile=width<=620;
    const markMin=compact?44:mobile?52:56, markMax=compact?72:mobile?84:96;
    const markHeight=Math.min(height,Math.max(markMin,Math.min(markMax,height*(mobile ? .16 : .14))));
    const handleHeight=Math.min(height,Math.max(44,markHeight));
    const handleTop=(height-handleHeight)/2;
    const noticeBottom=Math.max(headerBottom,...noticeLanes.map(node=>{
      if(node.hidden||node.inert)return headerBottom;
      const r=node.getBoundingClientRect();
      return r.width>0&&r.height>0&&r.right>right-railWidth&&r.left<right&&r.top<bottom?r.bottom:headerBottom;
    }));
    const railTop=bottom-noticeBottom>=size+8||!selected?Math.min(noticeBottom,bottom):headerBottom;
    bounds.railTop=railTop;
    const railHeight=Math.max(0,bottom-railTop);
    // The native drawer can shift the fixed coordinate origin on narrow
    // desktop viewports. Measure it without moving the Tavern scroll position.
    const fixed=shell.root.getBoundingClientRect();
    Object.assign(dock.style,{left:(right-railWidth-fixed.left)+'px',top:(top-fixed.top)+'px',height:height+'px'});
    shell.root.style.setProperty('--mm-sidebar-fixed-shift-x',-fixed.left+'px');
    shell.root.style.setProperty('--mm-sidebar-fixed-shift-y',-fixed.top+'px');
    dock.style.setProperty('--mm-sidebar-width',railWidth+'px');
    dock.style.setProperty('--mm-sidebar-disc-size',size+'px');
    dock.style.setProperty('--mm-sidebar-inset',trim+'px');
    dock.style.setProperty('--mm-sidebar-gap',(railHeight<260?5:width<=620?8:10)+'px');
    dock.style.setProperty('--mm-sidebar-edge-fade',Math.min(railHeight/2,32)+'px');
    dock.style.setProperty('--mm-sidebar-wash-x',(width<=360?62:width<=620?70:80)+'px');
    dock.style.setProperty('--mm-sidebar-mark-size',markHeight+'px');
    dock.style.setProperty('--mm-sidebar-mark-inset',(mobile?2:3)+'px');
    dock.style.setProperty('--mm-sidebar-wave-reach',(compact?28:mobile?36:46)+'px');
    dock.style.setProperty('--mm-sidebar-wave-height',Math.min(height,compact?64:mobile?70:76)+'px');
    Object.assign(handle.style,{top:handleTop+'px',height:handleHeight+'px'});
    Object.assign(rail.style,{top:(railTop-top)+'px',height:railHeight+'px'});
    dock.toggleAttribute('data-narrow',mobile);
    rail.toggleAttribute('data-short',railHeight<size);
    rail.toggleAttribute('data-tight',railHeight<size+8);
    alignList();
    if(selected)showFocusedItem(selected,true);
    retargetModeTravel();
    return fixed;
  }
  function clearHoverIn(){host.clearTimeout(hoverIn);hoverIn=undefined;}
  function clearHoverOut(){host.clearTimeout(hoverOut);hoverOut=undefined;}
  function clearTimers(){clearHoverIn();clearHoverOut();}
  function cancelSlide(){
    const previous=slide;slide=null;
    previous?.forEach(animation=>animation.cancel());
  }
  function positionRail(open){
    handle.setAttribute('aria-expanded',String(open));
    handle.title=open?'收起右侧栏':'打开右侧栏';handle.setAttribute('aria-label',handle.title);
    travel.toggleAttribute('data-open',open);
    rail.inert=!open||suspended;
    rail.toggleAttribute('inert',rail.inert);
  }
  function markOrigin(item){
    if(selected===item)return;
    if(selected){edgeArrival?.cancel();edgeArrival=null;}
    selected?.removeAttribute('data-sidebar-selected');selected=item;
    selected?.setAttribute('data-sidebar-selected','');
    rail.toggleAttribute('data-selected',!!selected);
  }
  function settle(open){
    delete rail.dataset.returning;
    clearTimers();cancelSlide();opened=open;requestedReason='';
    if(!open)reason='';
    rail.hidden=!open;positionRail(open);resize();
  }
  async function moveRail(open){
    // The rail and marker share one horizontal coordinate. The real button
    // stays on the native window edge for clicks, focus and touch gestures.
    const previous=slide&&[host.getComputedStyle(travel).transform,+host.getComputedStyle(rail).opacity,+host.getComputedStyle(mark).opacity];
    cancelSlide();opened=open;rail.hidden=false;positionRail(open);resize();
    if(!travel.animate||reduced()){rail.hidden=!open;return;}
    const inside=['translate3d(0,0,0)',1,0],outside=['translate3d(100%,0,0)',0,.72];
    const from=previous||(open?outside:inside), to=open?inside:outside;
    const options={
      duration:open?SIDEBAR_MOTION.slideOpen:SIDEBAR_MOTION.slideClose,easing:SIDEBAR_MOTION.ease,fill:'both',
    };
    const animations=slide=[
      travel.animate([{transform:from[0]},{transform:to[0]}],options),
      rail.animate([{opacity:from[1]},{opacity:to[1]}],options),
      mark.animate([{opacity:from[2]},{opacity:to[2]}],options),
    ];
    try{await Promise.all(animations.map(animation=>animation.finished));}catch(_){}
    if(slide!==animations)return;
    rail.hidden=!open;cancelSlide();
  }
  function focusItem(){(rail.hasAttribute('data-short')?handle:items[0]||handle).focus({preventScroll:true});}
  function open({focus=true,origin}={}){
    if(dock.hidden)return;
    clearTimers();
    reason=requestedReason||reason||(origin?'return':'click');requestedReason='';
    const motion=opened?undefined:moveRail(true);
    if(focus&&reason!=='hover'&&reason!=='touch')focusItem();
    return motion;
  }
  function close(){
    clearTimers();reason=requestedReason='';
    if(opened)return moveRail(false);
  }
  function activate(method){requestedReason=method;return onOpen();}
  function handleClick(event){
    const isPointer=event.detail!==0||event.pointerType||event.sourceCapabilities?.firesTouchEvents;
    if(isPointer&&host.performance.now()<suppressClickUntil)return;
    if(opened&&reason==='hover'&&!isPointer){reason='click';clearTimers();focusItem();return;}
    if(opened){handle.focus({preventScroll:true});onClose();}
    else activate('click');
  }
  function inEdge(point,band){
    return !!bounds&&bounds.bottom>bounds.top&&point.x>=bounds.right-band&&point.x<=bounds.right+1&&point.y>=bounds.top&&point.y<bounds.bottom;
  }
  function insideRail(point){
    if(!point||!bounds)return false;
    return inEdge(point,opened?bounds.railWidth:16);
  }
  function modalOpen(){
    return supportsModal&&!!doc.querySelector('dialog:modal');
  }
  function autoClose(){
    if(hoverOut!==undefined||reason!=='hover'||suspended)return;
    hoverOut=host.setTimeout(()=>{
      hoverOut=undefined;
      if(reason==='hover'&&!insideRail(pointer)&&!rail.contains(doc.activeElement)&&!suspended)onClose();
    },160);
  }
  function mouseMove(event){
    if(event.pointerType!=='mouse'||suspended||modeTravel)return;
    if(event.buttons){pointer=null;clearTimers();return;}
    pointer={x:event.clientX,y:event.clientY};
    if(insideRail(pointer)&&!event.target.closest?.('#form_sheld,#send_form')){
      clearHoverOut();
      if(!opened&&hoverIn===undefined)hoverIn=host.setTimeout(()=>{
        hoverIn=undefined;
        if(insideRail(pointer)&&!opened&&!suspended&&!modeTravel&&!modalOpen())activate('hover');
      },80);
    }else{pointer=null;clearHoverIn();autoClose();}
  }
  function mouseDown(event){if(event.pointerType==='mouse'){clearHoverIn();recentTouch=null;}}
  function mouseOut(event){
    if(event.pointerType==='mouse'&&!event.relatedTarget){pointer=null;clearHoverIn();autoClose();}
  }

  function cancelGesture(suppress=false){
    const previous=gesture;gesture=null;
    if(previous&&(suppress||previous.axis))suppressClickUntil=host.performance.now()+350;
  }
  function startSwipe(event){
    if(!event.isTrusted)return;
    clearNativeSwipe();
    recentTouch=null;
    if(event.touches.length!==1){cancelGesture(true);return;}
    if(suspended||modeTravel)return;
    const touch=event.touches[0], x=touch.clientX, y=touch.clientY;
    const direction=opened?'right':'left';
    if(!inEdge({x,y},opened?bounds?.railWidth:32)||opened&&y<bounds.railTop||modalOpen()||event.target.closest?.('.mm-notice-root'))return;
    const editingOrDragging=event.target.closest?.('#form_sheld,#send_form,input,textarea,select,[contenteditable]:not([contenteditable=false]),[draggable=true],.drag-grabber,.ui-sortable-handle,.ui-draggable-handle');
    if(editingOrDragging)return;
    const control=event.target.closest?.('button,a,[role=button],.interactable,.drawer');
    // A chat action still receives its native tap. A qualified left swipe at
    // the edge follows the same route whether it begins on the text or a button.
    if(control&&control!==handle&&!rail.contains(control)&&!chat?.contains(control))return;
    suppressClickUntil=0;gesture={id:touch.identifier,x,y,direction,axis:''};
  }
  function swipeDistance(touch){
    const delta=touch.clientX-gesture.x, horizontal=gesture.direction==='left'?-delta:delta;
    const vertical=Math.abs(gesture.y-touch.clientY);
    if(!gesture.axis&&Math.max(Math.abs(horizontal),vertical)>=9)gesture.axis=horizontal>vertical*1.5?'horizontal':'other';
    return horizontal>vertical*1.5?horizontal:0;
  }
  function moveSwipe(event){
    if(!gesture||!event.isTrusted)return;
    if(event.touches.length!==1||event.touches[0].identifier!==gesture.id){cancelGesture(true);return;}
    swipeDistance(event.touches[0]);
  }
  function endSwipe(event){
    if(!event.isTrusted)return;
    if(event.touches.length===0&&event.changedTouches.length===1){
      const {clientX,clientY}=event.changedTouches[0];
      recentTouch={target:event.target,clientX,clientY,at:host.performance.now()};
    }
    if(!gesture)return;
    const touch=[...event.changedTouches].find(candidate=>candidate.identifier===gesture.id);
    if(!touch)return;
    const distance=swipeDistance(touch);
    const {direction}=gesture;
    const ready=event.touches.length===0&&gesture.axis==='horizontal'&&distance>=28&&opened===(direction==='right')&&!suspended&&!modalOpen()&&!doc.getSelection()?.toString();
    if(ready){
      nativeSwipe={direction,target:event.target,xStart:Math.trunc(gesture.x),yStart:Math.trunc(gesture.y),
        xEnd:Math.trunc(touch.clientX||-1),yEnd:Math.trunc(touch.clientY||-1)};
      // SillyTavern dispatches its directional event from this touchend's
      // document bubble handler. The next native touch must be independent.
      nativeSwipeExpiry=host.setTimeout(clearNativeSwipe,0);
    }
    cancelGesture();
    if(ready){
      if(direction==='right')onClose();
      else activate('touch');
    }
  }
  function clearNativeSwipe(){host.clearTimeout(nativeSwipeExpiry);nativeSwipe=null;}
  function consumeEdgeSwipe(event){
    const detail=event.detail,claimed=nativeSwipe;
    if(!claimed||claimed.target!==event.target||detail?.dir!==claimed.direction||
      !['xStart','yStart','xEnd','yEnd'].every(key=>detail[key]===claimed[key]))return;
    clearNativeSwipe();event.stopPropagation();
  }
  function cancelTouch(){recentTouch=null;cancelGesture(true);}
  function blankClick(event){
    const previous=recentTouch;recentTouch=null;
    // WebKit may label its click as mouse after delivering a real touchend.
    const compatibilityTouch=event.detail>0&&previous?.target===event.target&&host.performance.now()-previous.at<500&&
      Math.abs(previous.clientX-event.clientX)<4&&Math.abs(previous.clientY-event.clientY)<4;
    const touch=event.pointerType==='touch'||compatibilityTouch;
    if(!event.isTrusted||!touch||!opened||suspended||event.defaultPrevented||modalOpen())return;
    if(doc.getSelection()?.toString())return;
    const target=event.target;
    if([chat,chatShell,doc.body].includes(target)){onClose();return;}
    // Native rows also paint blank gutters. Clicks on their actual content
    // have a descendant as target; Delete mode claims the bare row itself.
    const row=target.matches?.('.mes[mesid],.mes_block')&&target.closest('.mes[mesid]');
    if(row&&chat?.contains(row)&&!row.querySelector('#curEditTextarea')&&
      !row.querySelector(':scope > .del_checkbox')?.getClientRects().length)onClose();
  }

  function observe(active){
    geometryObserver?.disconnect();noticeObserver?.disconnect();
    if(!active)return;
    if(host.ResizeObserver){
      geometryObserver??=new host.ResizeObserver(onGeometryChange);
      for(const node of [nativeTop,nativeControls,...noticeLanes])if(node)geometryObserver.observe(node);
    }
    if(notice&&host.MutationObserver){
      noticeObserver??=new host.MutationObserver(onGeometryChange);
      noticeObserver.observe(notice,{attributes:true,attributeFilter:['data-mode','data-moving','data-task-moving']});
    }
  }
  function captureCue(node,image){
    const rect=node.getBoundingClientRect(), style=host.getComputedStyle(node);
    return {x:rect.left+rect.width/2,y:rect.top+rect.height/2,w:rect.width,h:rect.height,
      fill:style.backgroundColor,background:style.backgroundImage,border:style.borderColor,borderWidth:style.borderTopWidth,
      shadow:style.boxShadow,opacity:Number(style.opacity||1),art:image?Number(host.getComputedStyle(image).opacity||1):0};
  }
  function captureModeCue(sidebar){
    return sidebar?captureCue(mark):captureCue(shell.orb,shell.orb.querySelector('img'));
  }
  function clearModePulse(){
    host.clearTimeout(pulseTimer);pulse?.remove();pulse=null;
  }
  function playModePulse(){
    if(reduced()||dock.hidden)return;
    clearModePulse();
    pulse=createSidebarWaves(doc,'mm-sidebar-pulse');dock.append(pulse);
    pulseTimer=host.setTimeout(clearModePulse,640);
  }
  function cancelModeTravel(){
    const travel=modeTravel;
    if(!travel)return;
    modeTravel=null;travel.focusGuard.abort();travel.animation?.cancel();travel.art?.cancel();travel.node.remove();
    delete shell.root.dataset.dockModeFlight;
  }
  function finishModeTravel(travel,playPulse){
    if(travel!==modeTravel)return;
    cancelModeTravel();
    const target=travel.inward?handle:shell.orb;
    if(travel.focused&&!target.closest('[hidden],[inert]')&&[doc.body,travel.focused].includes(doc.activeElement))
      target.focus({preventScroll:true});
    if(playPulse&&travel.inward&&travel.to.w&&travel.to.h)playModePulse();
  }
  function cueKeyframe(pose,root){
    return {left:(pose.x-root.left-pose.w/2)+'px',top:(pose.y-root.top-pose.h/2)+'px',
      width:pose.w+'px',height:pose.h+'px',backgroundColor:pose.fill,backgroundImage:pose.background,borderColor:pose.border,borderWidth:pose.borderWidth,
      boxShadow:pose.shadow,opacity:pose.opacity};
  }
  function startModeSegment(travel,from,duration){
    const {node,image,to,inward,root}=travel;
    travel.animation?.cancel();travel.art?.cancel();
    const along=(part,shape)=>({...shape,x:from.x+(to.x-from.x)*part,y:from.y+(to.y-from.y)*part,
      h:from.h+(to.h-from.h)*part});
    const between=(part,offset,shape)=>({...cueKeyframe(along(part,shape),root),offset});
    // The inward curve reaches .78 and .967 at 95 and 209 ms. Keep the
    // measured positions on the same line while narrowing the silhouette.
    const middle=inward
      ? [between(.40,.78,{...from,w:Math.max(to.w,from.w*.82)}),between(.90,.967,{...to,w:Math.min(12,from.w)})]
      : [between(.48,.48,{...to,w:to.w*.8})];
    const options={duration,easing:inward?'cubic-bezier(.32,.72,0,1)':'cubic-bezier(.22,1,.36,1)',fill:'both'};
    const animation=travel.animation=node.animate([cueKeyframe(from,root),...middle,cueKeyframe(to,root)],options);
    travel.art=image.animate(inward
      ? [{opacity:from.art},{opacity:0,offset:.5},{opacity:0}]
      : [{opacity:from.art},{opacity:to.art,offset:.85},{opacity:to.art}],{duration,fill:'both'});
    void animation.finished.then(()=>{
      if(travel.animation===animation)finishModeTravel(travel,true);
    },()=>{
      if(travel.animation===animation)finishModeTravel(travel,false);
    });
  }
  function retargetModeTravel(){
    const travel=modeTravel;
    if(!travel)return;
    const to=captureModeCue(travel.inward), root=shell.root.getBoundingClientRect();
    if(['x','y','w','h'].every(key=>Math.abs(to[key]-travel.to[key])<.5)&&
      Math.abs(root.left-travel.root.left)<.5&&Math.abs(root.top-travel.root.top)<.5)return;
    const from=captureCue(travel.node,travel.image), remaining=travel.end-host.performance.now();
    travel.to=to;travel.root=root;
    if(remaining<16||!to.w||!to.h)finishModeTravel(travel,true);
    else startModeSegment(travel,from,remaining);
  }
  function travelModeCue(from,wasSidebar,inward){
    const orb=shell.orb, focus=doc.activeElement, target=inward?handle:orb;
    if(!inward&&!wasSidebar){
      // Keep the existing Dock's own geometry and gesture; just ease its new position.
      const to=captureModeCue(false), dx=from.x-to.x,dy=from.y-to.y;
      if(!reduced()&&orb.animate&&from.w&&to.w&&(Math.abs(dx)>.5||Math.abs(dy)>.5))
        orb.animate([{transform:`translate(${dx}px,${dy}px)`},{transform:'none'}],{duration:190,easing:'ease-out'});
      if([doc.body,orb,handle].includes(focus))orb.focus({preventScroll:true});
      return;
    }
    const to=captureModeCue(inward);
    const focused=[doc.body,orb,handle].includes(focus)?focus:null;
    if(reduced()||!orb.animate||!from.w||!from.h||!to.w||!to.h){
      if(focused)target.focus({preventScroll:true});
      return;
    }
    const node=doc.createElement('span'), image=orb.querySelector('img').cloneNode(true), duration=inward?380:340;
    node.className='mm-sidebar-flight';node.setAttribute('aria-hidden','true');node.append(image);
    shell.root.dataset.dockModeFlight=inward?'to-sidebar':'to-orb';
    shell.root.append(node);
    const focusGuard=new host.AbortController();
    const travel=modeTravel={node,image,inward,to,focused,focusGuard,root:shell.root.getBoundingClientRect(),end:host.performance.now()+duration};
    const abandonFocus=()=>{travel.focused=null;};
    for(const type of ['focusin','pointerdown','keydown'])doc.addEventListener(type,abandonFocus,{capture:true,signal:focusGuard.signal});
    startModeSegment(travel,from,duration);
  }
  function handleMotionPreference(){
    resize();
    if(!reduced())return;
    if(modeTravel)finishModeTravel(modeTravel,false);
    if(slide){rail.hidden=!opened;cancelSlide();}
    clearModePulse();
  }
  motionPreference?.addEventListener?.('change',handleMotionPreference);

  function enable(active){
    cancelModeTravel();clearModePulse();resume();settle(false);cancelTouch();clearNativeSwipe();pointer=null;
    if(enabled!==active){
      const method=active?'addEventListener':'removeEventListener';
      listen(method);coarsePointer?.[method]?.('change',resize);enabled=active;
    }
    dock.hidden=!active;observe(active);
    if(!active){
      resetEdges();
      shell.root.style.removeProperty('--mm-sidebar-fixed-shift-x');shell.root.style.removeProperty('--mm-sidebar-fixed-shift-y');
      return;
    }
    resize();
  }
  function setItems(next){
    if(items.length===next.length&&items.every((item,index)=>item===next[index]))return;
    const focused=doc.activeElement,hadFocus=apps.contains(focused),id=focused?.dataset.hubApp;
    const selectedId=selected?.dataset.hubApp;
    if(edgeObserver)resetEdges();
    items=next;apps.replaceChildren(...items.map(button=>{
      if(button.parentNode?.classList.contains('mm-sidebar-slot'))return button.parentNode;
      const slot=doc.createElement('div');slot.className='mm-sidebar-slot';slot.append(button);return slot;
    }));
    if(selectedId)markOrigin(originElement({id:selectedId}));
    resize();
    if(hadFocus&&!rail.inert)(originElement({id})||handle).focus({preventScroll:true});
  }
  function originElement(origin){return items.find(item=>item.dataset.hubApp===origin?.id&&item.isConnected);}
  // Scroll-driven CSS and its observer fallback may still be sampling the
  // previous position. The slot already has its final layout box.
  function fullDiscRect(item){
    const slot=item.parentNode.getBoundingClientRect();
    return new host.DOMRect(slot.left,slot.top+(slot.height-slot.width)/2,slot.width,slot.width);
  }
  function capture(id){
    const element=originElement({id}),rect=element?.getBoundingClientRect();
    // Only a committed launch promotes an edge disc. Pointer focus happens
    // before click and moving the hit target there would swallow the click.
    const promoted=!!(edgeLayout&&element&&showFocusedItem(element,true));
    if(promoted&&rect.width&&element.animate&&!reduced()){
      const end=fullDiscRect(element);
      const dy=rect.top+rect.height/2-end.top-end.height/2;
      edgeArrival?.cancel();
      edgeArrival=element.animate([
        {transform:'translateY('+dy+'px) scale('+rect.width/end.width+')'},
        {transform:'translateY(0) scale(1)'},
      ],{duration:SIDEBAR_MOTION.discs,easing:SIDEBAR_MOTION.ease});
      edgeArrival.onfinish=event=>{if(edgeArrival===event.target)edgeArrival=null;};
    }
    return {id,element,rect,promoted,scrollTop:scroll.scrollTop};
  }
  function resume(origin){
    delete rail.dataset.returning;
    suspended=false;delete dock.dataset.surface;dock.inert=false;dock.removeAttribute('inert');markOrigin(null);positionRail(opened);
    if(origin){
      scroll.scrollTop=origin.scrollTop;const item=originElement(origin);if(item)showFocusedItem(item,true);
    }
  }
  function showFocusedItem(item,fullSize=false){
    const viewport=scroll.getBoundingClientRect();
    if(edgeLayout){
      // Navigate by the logical row. Focus only reveals hidden entries.
      // Opening an edge app brings it to the nearest full-size position.
      const slot=item.parentNode.getBoundingClientRect();
      const y=slot.top+slot.height/2-viewport.top;
      const {full,inset,band}=edgeLayout;
      const limit=fullSize?inset+band:inset;
      if(y<limit)scroll.scrollTop+=y-full;
      else if(y>viewport.height-limit)scroll.scrollTop+=y-viewport.height+full;
      else return false;
      // The observer runs after layout. Clear its previous edge scale now
      // so it cannot multiply the first frame of the launch animation.
      if(edgeObserver&&fullSize)paintObservedDisc(item,1,0);
      return true;
    }
    const box=item.getBoundingClientRect();
    const margin=Math.min(4,Math.max(0,(viewport.height-box.height)/2));
    if(box.top<viewport.top+margin)scroll.scrollTop+=box.top-viewport.top-margin;
    else if(box.bottom>viewport.bottom-margin)scroll.scrollTop+=box.bottom-viewport.bottom+margin;
  }
  function originRect(origin){
    const item=originElement(origin);
    const rect=item&&edgeLayout&&origin?.promoted?fullDiscRect(item):item?.getBoundingClientRect();
    return rect?.width&&rect.height?rect:origin?.rect;
  }
  function suspend(origin,returning=false){
    rail.toggleAttribute('data-returning',returning);
    clearTimers();cancelSlide();cancelGesture();suspended=true;dock.dataset.surface='true';dock.inert=true;dock.setAttribute('inert','');
    markOrigin(origin?.source==='sidebar'?originElement(origin):null);positionRail(opened);resize();
  }
  function focusApp(event){if(apps.contains(event.target))showFocusedItem(event.target);}
  const passiveCapture={passive:true,capture:true};
  const listeners=[
    [handle,'click',handleClick], [dock,'focusout',autoClose], [rail,'focusin',focusApp],
    [doc,'pointermove',mouseMove,passiveCapture],[doc,'pointerout',mouseOut,passiveCapture],[doc,'pointerdown',mouseDown,passiveCapture],
    [doc,'touchstart',startSwipe,passiveCapture],[doc,'touchmove',moveSwipe,passiveCapture],
    [doc,'touchend',endSwipe,passiveCapture],[doc,'touchcancel',cancelTouch,passiveCapture],
    [doc,'swiped-left',consumeEdgeSwipe,passiveCapture],[doc,'swiped-right',consumeEdgeSwipe,passiveCapture],
    [doc,'click',blankClick,{passive:true}],[host,'scroll',onGeometryChange,{passive:true}],
  ];
  function listen(method){for(const [node,type,callback,options] of listeners)node[method](type,callback,options);}
  settle(false);
  return {enable,open,close,settle,setItems,capture,resume,originRect,originElement,resize,handle,suspend,
    captureModeCue,travelModeCue,cancelModeTravel,
    isHidden:()=>rail.hidden,contains:node=>dock.contains(node),
    dispose(){enable(false);motionPreference?.removeEventListener?.('change',handleMotionPreference);dock.remove();},
  };
}
