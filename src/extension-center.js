// Product declaration never grants installation; GitHub Language is deliberately unused.
const productDistribution=(type,source,github)=>({tavern_extension:source==='github'&&github?.compatibility==='installable'?'managed_install':'external_release',standalone_app:'external_release',web_tool:'open_url'})[type];
import {createSubmissionSelects} from './submission-select.js';
import {HUB_COPY} from './ui-copy.js';
import {mountHubCapsule, mountHubCapsuleNavigation} from './hub-capsule.js';
import {parseExtensionRepository} from './extension-packages.js';
import {centerSnapshotMs, createHubProjectInfo, projectRelease} from './project-info.js';
import {createReleaseNotesView} from './release-notes.js';
import hubQRCode from './vendor/qrcode-generator.mjs';
const catalogTypes={tavern_extension:'酒馆扩展',standalone_app:'独立应用',web_tool:'Web 工具'};
const catalogDistributions={managed_install:'Hub 安装',external_release:'作者发布页',open_url:'打开链接'};
const emptyRepositoryAbout='该仓库暂无简介。';
const packageFailureReasons = {
  repository: '未能核验作者的公开 GitHub 仓库', release: '未能核验发行版本',
  asset: '发行版本缺少可验证的安装文件', candidate: '没有已核验的安装包',
  'release-changed': '作者的发行版本在核验期间发生变化', release_changed: '作者的发行版本在核验期间发生变化',
  metadata: '安装包声明与发行版本不一致', manifest: '安装包声明未通过检查',
  identity: '安装包身份未通过检查', hash: '安装文件校验未通过', 'content-hash': '安装脚本校验未通过',
  version: '未找到可验证的更高版本', 'api-incompatible': '当前 Hub 不支持此包声明的扩展 API',
  duplicate: '检测到同一扩展的安装实例', changed: '该扩展在核验期间发生变化',
  'backup-required': '未能取得当前版本的恢复备份',
  download: '未能从 GitHub 读取发行信息或附件', relay: '未能通过安全下载服务取得附件',
  'relay-size': 'GitHub 直连未成功，安装包超过安全下载服务的 16 MiB 上限',
  'registry-release-page': 'GitHub 直连未成功，安全下载服务只支持前 10 页发行记录',
  github_unavailable: '安全下载服务未能从 GitHub 读取文件', upstream_timeout: '安全下载服务读取 GitHub 文件超时',
  relay_busy: '安全下载服务繁忙', rate_limited: '安全下载服务暂时限流',
  origin_denied: '安全下载服务拒绝了当前酒馆来源', github_rate_limited: 'GitHub 匿名访问暂时限流',
  timeout: '操作等待超时', 'host-schema': '酒馆脚本格式未通过检查', 'host-unavailable': '当前酒馆未提供所需的脚本接口',
};
export function managedPackageProblem(error, phase, operation) {
  const code = error?.code, http = error?.httpStatus;
  const writing = phase === 'installing' || phase === 'confirming';
  const pending = code === 'host-write' || code === 'persistence' || writing && ['changed','host-async','timeout'].includes(code);
  const at = Number.isInteger(http) && http >= 400 && http <= 599 ? `（HTTP ${http}）` : '';
  const stage = phase === 'downloading' ? '下载' : phase === 'relaying' ? '安全下载' :
    phase === 'confirming' ? '保存核验' : phase === 'installing' ? '写入' : '核验';
  const reason = code === 'http' ? http === 429 ? 'GitHub 暂时限流' :
    http >= 500 && http <= 599 ? 'GitHub 服务返回错误' : 'GitHub 未能读取发行信息' :
    Object.hasOwn(packageFailureReasons, code) ? packageFailureReasons[code] :
      pending ? '未能核验酒馆中已保存的脚本' : '未取得可核实的失败原因';
  const target = '可到「已安装」核对当前保存状态';
  const retryAt = code === 'github_rate_limited' && Number.isFinite(error.retryAt) && error.retryAt > Date.now() ? new Date(error.retryAt) : undefined;
  const action = pending || code === 'duplicate' ? target :
    retryAt ? '可在 ' + retryAt.toLocaleTimeString() + ' 后重试' :
    ['download','relay','http','github_unavailable','upstream_timeout','relay_busy','rate_limited','timeout','github_rate_limited'].includes(code) ? '可稍后重试' :
    ['repository','release','asset','candidate','release-changed','release_changed','changed','version'].includes(code) ?
      '可重新查看扩展来源与发行版本' : undefined;
  return {pending, detail:[`扩展${operation}${stage}${pending ? '待确认' : '未完成'}`, reason + at,
    !writing ? '本次操作尚未写入脚本' : undefined, action].filter(Boolean).join('，') + '。'};
}
// Catalog is optional online UI; this module is never a Core startup dependency.
export function createExtensionCenter({host, projectInfo=createHubProjectInfo(host), body, subtitle, accountContainer, progressContainer, footer: panelFooter, capsule, runtime, sources, nativeEntries, packages, registry, panelIcon, notifications, onLocatePackage, watchHostSave, refreshLaunchers = () => {}}) {
  const doc = host.document, configKey = 'miemie_registry_url_v1';
  let disposed = false, active = 'discover', serial = 0, page = 1, query = '', sourceFilter = '', busy = false;
  const notes=createReleaseNotesView(host,progressContainer||body,projectInfo);
  const candidates = new Map(), updateChecks = new Map(), updateActivity = new Map();
  let installationPhase = '';
  let installController = null, previewController = null, speedTimer = null, completionTimer = null, hideTimer = null;
  let ongoingInstall = null, syncInstallPresentation, activitySerial = 0;
  let visible = true;
  const managing = new Set(), listingChanges = new Map();
  const defaultSubtitle=subtitle?.textContent;
  const changing = id => managing.has(id) || !!packages?.isBusy?.(id) ||
    (updateActivity.has(id) && updateActivity.get(id).phase !== 'complete');
  let publicCatalog, ownSubmissions, viewRequest, installedVerification;
  let awaitingHostSave = [];
  function clearOnlineSnapshots() {publicCatalog=ownSubmissions=undefined;}
  function stopViewRequest() {viewRequest?.abort();viewRequest=undefined;}
  const savedVisualStates = new Map();
  const triedSaveRecovery = new Set();
  function showSavedState(card,id,phase) {
    const now=host.performance.now(),previous=savedVisualStates.get(id);
    if(!phase)return;
    const state=previous?.phase===phase?previous:{phase,since:now};savedVisualStates.set(id,state);
    card.dataset.saveState=phase;
    // Retain the animation's elapsed time if a save event redraws the row.
    card.style.setProperty('--mm-save-elapsed',-(now-state.since)+'ms');
    card.setAttribute('aria-busy',String(phase==='pending'));
    card.setAttribute('aria-label',card.querySelector('strong').textContent+' · '+({pending:'正在确认酒馆保存',confirmed:'酒馆保存已确认',error:'状态异常，请查看条目中的说明'}[phase]));
  }
  let clearForm=()=>{},backForm=()=>false;
  let descriptionDialog=null;
  let closeLoginMenu=()=>false, disposeLoginButton=()=>{}, authDialog=null, windowLoginPending=false;
  function el(tag, text, className) {const e = doc.createElement(tag); if (text !== undefined) e.textContent = text; if (className) e.className = className; return e;}
  function closeDescription(restoreFocus=true,pointerReturn=false) {
    notes.close(false);
    if(!descriptionDialog)return;
    descriptionDialog.about?.abort();
    descriptionDialog.previews.clear();
    const {dialog,opener}=descriptionDialog;descriptionDialog=null;
    dialog.removeEventListener('keydown',descriptionKey,true);
    syncPackagePresentation();
    if(pointerReturn&&opener.classList.contains('mm-catalog-row-open'))opener.dataset.pointerReturn='';
    if(dialog.open&&typeof dialog.close==='function')dialog.close();dialog.remove();
    if(restoreFocus&&opener.isConnected)opener.focus({preventScroll:true});
  }
  function descriptionKey(event) {
    if(descriptionDialog&&event.key==='Tab'){
      const {dialog}=descriptionDialog,first=dialog.querySelector('.mm-description-full'),last=dialog.querySelector('footer button');
      if(event.shiftKey&&(doc.activeElement===first||doc.activeElement===dialog.querySelector('h2'))||!event.shiftKey&&doc.activeElement===last){
        event.preventDefault();event.stopImmediatePropagation();(event.shiftKey?last:first).focus({preventScroll:true});
      }
    }
  }
  function detailHeader({name,author,version,iconUrl,glyph},badge,allowEmbedded=false) {
    const header=el('header',undefined,'mm-catalog-detail-header');
    icon(header,iconUrl,'',glyph,allowEmbedded).setAttribute('aria-hidden','true');
    const title=el('h2',name),copy=el('div');
    title.id='mm-description-title';title.tabIndex=-1;title.title=title.textContent;
    copy.append(title);
    if(author||version){
      const credit=el('small',[author?'作者：'+author:'',version].filter(Boolean).join(' · '));
      credit.title=credit.textContent;copy.append(credit);
    }
    header.append(copy,badge);return header;
  }
  function showDetail(header,text,opener,previews,installedId) {
    if(disposed||!visible)return;closeDescription(false);
    previewController?.abort();
    const dialog=el('dialog',undefined,'mm-description-dialog mm-catalog-detail-dialog');
    if (installedId) dialog.classList.add('mm-installed-dialog');
    dialog.setAttribute('aria-labelledby','mm-description-title');
    text.tabIndex=0;const footer=el('footer'),back=el('button','返回','mm-return');back.type='button';
    back.onclick=event=>closeDescription(true,event.detail>0);footer.append(back);dialog.append(header,text);
    const feedback=installedId?el('p','','mm-installed-feedback'):null;
    if(feedback){feedback.setAttribute('role','status');feedback.hidden=true;dialog.append(feedback);}
    mountHubCapsule(dialog,footer);
    dialog.addEventListener('cancel',event=>{event.preventDefault();closeDescription();});
    descriptionDialog={dialog,opener,installedId,feedback,previews};(progressContainer||body).append(dialog);
    dialog.addEventListener('keydown',descriptionKey,true);
    dialog.showModal();syncPackagePresentation();header.querySelector('h2').focus({preventScroll:true});
  }
  function fact(list,label,value,kind) {
    const row=el('div',undefined,kind),term=el('dt',label),field=el('dd');
    term.append(el('span','：','mm-fact-separator'));
    field.append(value);row.append(term,field);list.append(row);return field;
  }
  function detailIcon(path) {
    const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');
    const stroke=doc.createElementNS(svg.namespaceURI,'path');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    svg.setAttribute('class','mm-detail-icon');stroke.setAttribute('d',path);svg.append(stroke);
    return svg;
  }
  function repository(url) {
    if (!url) return null;
    try {return parseExtensionRepository(url).url;} catch {return null;}
  }
  // Only an opened detail reads storage or starts a request. A redraw of the
  // installed list reuses that dialog's read and never restarts it.
  function descriptionFor(url,fallback,item) {
    const directory=item??(publicCatalog?.until>host.performance.now()?publicCatalog.result.items.find(
      row=>row.sourceType==='github' && repository(row.sourceUrl)?.toLowerCase()===url.toLowerCase()):null);
    const about=directory?.github?.repositoryDescription;
    if (typeof about==='string' && directory.visibility!=='discord_guild') {
      projectInfo.catalogAbout(url,about,publicCatalog?.until??0);
    }
    const cached=projectInfo.about(url);
    const value=cached?.value??(typeof about==='string'?about:null);
    return {url,initial:value==null?fallback||'正在读取仓库简介…':value||emptyRepositoryAbout,
      refresh:!cached?.fresh && typeof about!=='string', fallback:value==null?fallback:value||emptyRepositoryAbout};
  }
  function refreshAbout(record) {
    const view=descriptionDialog;
    if (!view) return;
    if (view.repository!==record?.url) {
      view.about?.abort();view.about=null;view.aboutFailed=false;view.repository=record?.url;
    }
    if (record?.refresh && view.aboutFailed && !record.fallback) {
      const field=view.dialog.querySelector('.mm-catalog-detail-description');
      if (field) field.textContent='仓库简介暂不可读。';
    }
    if (!record?.refresh || view.about) return;
    const controller=view.about=new AbortController();
    void projectInfo.readAbout(record.url,controller.signal).then(value=>{
      if (controller.signal.aborted || view!==descriptionDialog) return;
      view.aboutFailed=value==null;
      const field=view.dialog.querySelector('.mm-catalog-detail-description');
      const next=value==null?record.fallback||'仓库简介暂不可读。':value||emptyRepositoryAbout;
      if (!field || field.textContent===next) return;
      // Keep the management controls in place if the player has already
      // scrolled beyond the description while the network was slow.
      const scroll=field.closest('.mm-description-full');
      const below=scroll.scrollTop>0 && field.getBoundingClientRect().bottom<=scroll.getBoundingClientRect().top;
      const before=below && field.getBoundingClientRect().bottom;
      field.textContent=next;
      if (below) scroll.scrollTop+=field.getBoundingClientRect().bottom-before;
    });
  }
  function openDescription(item,opener,managed) {
    const header=detailHeader({...item,iconUrl:item.github?.manifest?.iconUrl||item.icon},catalogBadge(item));
    const text=el('div',undefined,'mm-description-full mm-discover-details');
    const github=item.sourceType==='github',url=github&&repository(item.sourceUrl);
    const summary=url?descriptionFor(url,item.github?.manifest?.description,item):null;
    const description=el('p',summary?.initial??(github?item.github?.repositoryDescription||emptyRepositoryAbout:item.description),'mm-catalog-detail-description');
    const heading=el('div',undefined,'mm-installed-heading');
    heading.append(el('h3','简介'));
    if(managed&&item.github?.manifest?.id&&runtime.get(item.github.manifest.id)){
      heading.append(el('span',HUB_COPY.installed,'mm-discover-installed'));
    }
    text.append(heading,description);
    const release=item.github?.release,previews=notes.previews();
    if (url && release && (!item.version || item.version===release.version)) {
      text.append(previews.update(item.name,projectRelease(url,release.version,{tag:release.tag,releaseId:release.id,updatedAt:release.updatedAt})));
    }

    const sources=el('dl',undefined,'mm-catalog-facts mm-catalog-links');
    sources.setAttribute('aria-label','项目链接');
    function projectLink(label,caption,url,path) {
      const field=fact(sources,label,'');
      field.previousElementSibling.prepend(detailIcon(path));
      link(field,caption,url);
      if(field.firstElementChild){
        field.firstElementChild.append(detailIcon('M9 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4M14 3h7v7m0-7L10 14'));
      }else{
        field.textContent='暂无';field.parentElement.classList.add('mm-link-unavailable');
      }
    }
    const postIcon='M21 14a4 4 0 0 1-4 4h-7l-6 4v-5a4 4 0 0 1-1-3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4zM7.5 9h9M7.5 13h6';
    if(item.sourceType==='github'){
      const post=Object.hasOwn(item,'discordPostUrl')?item.discordPostUrl:item.discordUrl;
      projectLink('GitHub 仓库','查看仓库',item.sourceUrl,'m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16');
      projectLink('Discord 发布帖','查看发布帖',post,postIcon);
    }else if(item.sourceType==='discord'){
      projectLink('Discord 原帖','查看原帖',item.sourceUrl,postIcon);
    }
    if(item.type==='web_tool')projectLink('网站','打开网站',item.websiteUrl,'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM3 12h18M12 3q-8 9 0 18 8-9 0-18Z');

    const meta=el('dl',undefined,'mm-catalog-facts mm-catalog-meta');
    fact(meta,'来源',github?'GitHub':'Discord','mm-catalog-stat');
    fact(meta,'产品类型',Object.hasOwn(catalogTypes,item.type)?catalogTypes[item.type]:catalogTypes.tavern_extension,'mm-catalog-stat');
    if(Object.hasOwn(catalogDistributions,item.distribution))fact(meta,'分发方式',catalogDistributions[item.distribution],'mm-catalog-stat');
    if(item.platforms?.length)fact(meta,'平台',item.platforms.join('、'));
    if(item.visibility==='public'||item.visibility==='discord_guild')fact(meta,'可见范围',item.visibility==='public'?'所有人':'仅该 Discord 服务器成员');
    const submitter=el('span',undefined,'mm-catalog-submitter');
    const avatar=item.submitter?.avatarUrl,initial=String(item.submitter?.displayName||'').trim().match(/^./u)?.[0];
    if(avatar||initial)icon(submitter,avatar,'投稿者头像',initial||'');
    submitter.append(item.submitter?.displayName||'未提供');fact(meta,'投稿者',submitter);
    const information=el('div',undefined,'mm-installed-info');
    information.append(meta,sources);
    text.append(el('h3','项目信息'),information);
    if(managed){
      const note=el('p','安装兼容不代表已审核安全','mm-catalog-detail-note');
      note.prepend(detailIcon('M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 11v5m0-9v.5'));
      text.append(note);
    }

    showDetail(header,text,opener,previews);
    refreshAbout(summary);
  }
  const tabs = el('nav', undefined, 'mm-ecosystem-tabs'), content = el('div'), notice = el('p', '', 'mm-hub-note');
  const main = el('div', undefined, 'mm-center-main');
  const checkAnnouncement = el('div', '', 'mm-update-check-announcement');
  checkAnnouncement.setAttribute('role', 'status');
  const installProgress = el('div', undefined, 'mm-install-progress'), progressBar = el('progress'), progressText = el('span');
  installProgress.hidden = true; installProgress.dataset.installProgress = '';
  progressBar.max = 100; progressBar.setAttribute('aria-label', '安装进度');
  const cancelInstall = el('button', '取消下载'); cancelInstall.type = 'button'; cancelInstall.hidden = true;
  cancelInstall.dataset.cancelInstall = '';
  cancelInstall.onclick = () => {if (installController && installationPhase!=='installing') {cancelInstall.disabled = true; installController.abort();}};
  const progressName = el('strong', '', 'mm-install-name'), progressDetails = el('div', undefined, 'mm-install-details');
  const progressStatus = el('span', '', 'mm-install-status'); progressStatus.setAttribute('role', 'status');
  progressDetails.append(progressStatus, progressBar, progressText);
  const progressIdentity=el('div',undefined,'mm-catalog-heading mm-install-identity');
  function setProgressIdentity(info={}) {
    progressIdentity.replaceChildren();icon(progressIdentity,info.iconUrl || info.icon);
    const copy=el('div',undefined,'mm-catalog-name'),title=el('div',undefined,'mm-catalog-title');
    progressName.textContent=info.name || '扩展';progressName.title=progressName.textContent;title.append(progressName);
    if(info.version)title.append(el('small',info.version,'mm-catalog-version'));
    copy.append(title,el('small','作者：'+(info.author || '未提供')));progressIdentity.append(copy);
  }
  installProgress.append(progressIdentity, progressDetails, cancelInstall);
  const progressMount = progressContainer || body;
  let installHandoff = null;
  function clearInstallHandoff() {
    if(!installHandoff)return;
    const {flight,motion,timer}=installHandoff;installHandoff=null;
    motion?.cancel();flight.remove();host.clearTimeout(timer);
    delete installProgress.dataset.handoff;
  }
  function playInstallHandoff(row) {
    const art=row?.querySelector(':scope > .mm-extension-icon');
    if(!art||typeof art.animate!=='function'||host.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches)return;
    const source=row.getBoundingClientRect(),panel=progressMount.getBoundingClientRect();
    if(!source.width||!panel.width)return;
    // Keep the tray stationary while the icon is in flight so the landing stays aligned.
    installProgress.dataset.handoff='flight';
    const target=installProgress.getBoundingClientRect();
    const x=source.left+source.width/2-panel.left;
    const y=Math.min(source.top+source.height/2,target.top-12)-panel.top;
    const dx=target.left+target.width/2-panel.left-x;
    const dy=target.top+Math.min(22,target.height/2)-panel.top-y;
    const flight=art.cloneNode(true);
    flight.classList.add('mm-install-flight');flight.setAttribute('aria-hidden','true');flight.removeAttribute('aria-label');
    const image=flight.querySelector('img');if(image)image.loading='eager';
    flight.style.left=x+'px';flight.style.top=y+'px';progressMount.append(flight);
    const motion=flight.animate([
      {opacity:0,transform:'translate(-50%,-50%) translateY(4px) scale(.76)'},
      {offset:.19,opacity:1,transform:'translate(-50%,-50%) translateY(-7px) scale(1.08)',easing:'cubic-bezier(.5,0,.83,.55)'},
      {offset:.79,opacity:1,transform:`translate(-50%,-50%) translate(${dx}px,${dy-5}px) scale(.86)`,easing:'ease-out'},
      {opacity:0,transform:`translate(-50%,-50%) translate(${dx}px,${dy}px) scale(1.06,.22)`},
    ],{duration:510,fill:'both'});
    const state=installHandoff={flight,motion,timer:null};
    void motion.finished.then(()=>{
      if(installHandoff!==state)return;
      flight.remove();installProgress.dataset.handoff='impact';
      state.timer=host.setTimeout(()=>{
        if(installHandoff!==state)return;
        installHandoff=null;installProgress.dataset.handoff='settled';
      },600);
    },()=>{});
  }
  function clearCompletion() {host.clearTimeout(completionTimer);host.clearTimeout(hideTimer);completionTimer=null;hideTimer=null;}
  function hideProgress() {clearCompletion();clearInstallHandoff();installProgress.hidden=true;delete installProgress.dataset.state;delete installProgress.dataset.handoff;progressMount.classList.remove('mm-download-active');}
  function showProgress() {installProgress.hidden=false;progressMount.classList.add('mm-download-active');}
  function finishProgress(confirmed) {
    installProgress.dataset.state=confirmed===false?'pending':'completed';
    progressStatus.textContent=confirmed===true?'✓ 安装完成':confirmed===false?'保存尚未确认':'✓ 已写入';
    completionTimer=host.setTimeout(()=>{completionTimer=null;installProgress.dataset.state='leaving';hideTimer=host.setTimeout(hideProgress,380);},1200);
  }
  function isPackagePage(activity) {
    return visible && active === activity.tab && !authDialog && !descriptionDialog;
  }
  const hasAnimationFrames = typeof host.requestAnimationFrame === 'function';
  const canPaintInDocument = () => !hasAnimationFrames || !doc.hidden;
  function framePaint(draw) {
    let frame = null;
    function cancel() {
      if (frame !== null) host.cancelAnimationFrame(frame);
      frame = null;
    }
    return {
      cancel,
      now() {cancel();draw();},
      queue() {
        if (!hasAnimationFrames) {draw();return;}
        if (!canPaintInDocument() || frame !== null) return;
        frame = host.requestAnimationFrame(() => {
          frame = null;
          if (canPaintInDocument()) draw();
        });
      },
    };
  }
  function syncPackagePresentation() {
    syncInstallPresentation?.();
    for (const activity of updateActivity.values()) activity.syncPresentation?.();
  }
  function packageActions(location, label = '查看进度') {
    return [{label, run:() => onLocatePackage?.(location)}];
  }
  function leave() {
    visible=false;closeLoginMenu();closeAuthDialog(false);closeDescription(false);++serial;stopViewRequest();clearOnlineSnapshots();hideProgress();
    awaitingHostSave=[];
    previewController?.abort();
    if(!notifications && installationPhase!=='installing')installController?.abort();
    syncPackagePresentation();
    if(speedTimer!==null)host.clearInterval(speedTimer);speedTimer=null;
  }
  const account = accountContainer || el('div', undefined, 'mm-header-account');
  if (!accountContainer) body.before(account);
  body.classList.add('mm-center-layout'); notice.classList.add('mm-center-notice');
  tabs.setAttribute('aria-label',HUB_COPY.extensionCenter+'导航');
  notice.setAttribute('role', 'status'); main.append(notice,content); body.append(main,checkAnnouncement);
  if(progressContainer)progressContainer.insertBefore(installProgress,panelFooter||null);else body.append(installProgress);
  const tabButtons = new Map();
  for (const [id, label] of [['discover', HUB_COPY.discover], ['installed', HUB_COPY.installed], ['mine', HUB_COPY.mine]]) {
    const b = el('button'); const glyph=el('span',{discover:'◈',installed:'▦',mine:'◎'}[id]); glyph.setAttribute('aria-hidden','true'); b.append(glyph,el('span',label)); b.setAttribute('aria-label',label); b.title=label; b.type = 'button'; b.dataset.centerTab = id; b.onclick = () => activate(id); tabs.append(b); tabButtons.set(id, b);
  }
  const capsuleNavigation = capsule ? mountHubCapsuleNavigation(host,capsule,tabs) : null;
  if(!capsule) body.prepend(tabs);
  try {const override = host.localStorage.getItem(configKey); if (override) registry.setBase(override);} catch (_) {}
  const unsubscribe = registry.subscribe?.(() => {
    if (disposed) return; listingChanges.clear();clearOnlineSnapshots();renderAccount(); if (active === 'installed') return;
    // Authorized cards and pending responses are invalid as soon as identity changes.
    ++serial; stopViewRequest();clearForm();page = 1;content.replaceChildren();
    if(visible)void activate(active);
  });
  function report(message,submissionError=false) {
    if(disposed)return;
    const legacyInstall=!!installationPhase&&!ongoingInstall;
    notice.classList.toggle('mm-extension-error',submissionError);
    notice.textContent=message||'';notice.hidden=legacyInstall;
    if(legacyInstall)progressStatus.textContent=message||'';
    const feedback=descriptionDialog?.feedback;
    if(feedback){feedback.textContent=message||'';feedback.hidden=!message;}
  }
  function safeURL(value, base) {try {if(typeof value!=='string'||!value.trim())return null;const url = new URL(value, base); return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;} catch (_) {return null;}}
  const embeddedIcon=value=>typeof value==='string'&&/^data:image\/(?:png|webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)?value:null;
  function manifestIcon(manifest) {
    const art=manifest?.iconUrl||manifest?.icon;
    if(!art)return null;
    const absolute=embeddedIcon(art)||safeURL(art);
    if(absolute)return absolute;
    if(typeof art!=='string'||!/^(?:[a-z0-9_.-]+\/)*[a-z0-9_.-]+$/i.test(art)||art.split('/').some(segment=>segment==='.'||segment==='..')||!/^\d+\.\d+\.\d+$/.test(manifest.version))return null;
    try{
      const {owner,repo}=parseExtensionRepository(manifest.repository);
      return 'https://raw.githubusercontent.com/'+owner+'/'+repo+'/v'+manifest.version+'/'+art;
    }catch(_){return null;}
  }
  function icon(parent, value, label = '', fallback = '🧩', allowEmbedded = false) {
    const wrapper = el('span', fallback, 'mm-extension-icon'); wrapper.setAttribute('aria-label', label);
    const url = (allowEmbedded && embeddedIcon(value)) || safeURL(value, registry.getBase() || undefined);
    // Local Registry avatar proxy is permitted only on the explicitly configured origin.
    let local; try {const u = new URL(value, registry.getBase()); if (u.origin === registry.getBase() && /^\/api\/avatars\//.test(u.pathname)) local = u.href;} catch (_) {}
    if (url || local) {
      const image = el('img');
      image.alt = ''; image.referrerPolicy = 'no-referrer'; image.loading = 'lazy'; image.src = url || local;
      image.onerror = () => {image.remove(); wrapper.textContent = fallback;}; wrapper.replaceChildren(image);
    }
    parent.append(wrapper); return wrapper;
  }
  function action(parent, label, handler, key, disabled = false) {
    const b = el('button', label); b.type = 'button'; b.disabled = disabled; if (key) b.dataset.action = key;
    b.onclick = async () => {
      if (b.disabled || b.getAttribute('aria-disabled') === 'true' || disposed) return;
      b.disabled = true; report(''); if (!busy) hideProgress();
      try {const result = await handler(); if (result?.ok === false) throw Error(result.error || '操作失败。');}
      catch (error) {report(error.message || '操作失败。');}
      finally {if (!disposed) b.disabled = false;}
    }; parent.append(b); return b;
  }
  function link(parent, label, url, fullLabel) {
    const safe = safeURL(url); if (!safe) return;
    const a = el('a', label); a.href = safe; a.target = '_blank'; a.rel = 'noopener noreferrer';
    if(fullLabel){a.title=fullLabel;a.setAttribute('aria-label',fullLabel);}
    parent.append(a);
  }
  function installAction(parent, getCandidate, key, presentation = {}) {
    const button = action(parent, '安装', () => {
      if (descriptionDialog?.dialog.contains(parent)) closeDescription(false);
      return installPackage(getCandidate, presentation,parent.closest('.mm-catalog-row'));
    }, key, busy);
    button.dataset.packageInstall = '';
    return button;
  }
  function downloadPercent(detail) {
    if(Number.isSafeInteger(detail?.receivedBytes)&&Number.isSafeInteger(detail?.totalBytes)&&
      detail.totalBytes>0&&detail.receivedBytes>=0&&detail.receivedBytes<=detail.totalBytes)return Math.floor(detail.receivedBytes*100/detail.totalBytes);
    return null;
  }
  function downloadSpeed(samples,received,time) {
    while(samples.length>1&&samples[1].time<=time-5000)samples.shift();
    const elapsed=time-samples[0].time;
    return elapsed>=250?Math.max(0,(received-samples[0].received)*1000/elapsed):null;
  }
  async function installPackage(getCandidate, presentation, row) {
    if (busy) return;
    busy = true;visible=true;clearCompletion();delete installProgress.dataset.state;progressBar.hidden=false;progressBar.style.removeProperty('display');
    setProgressIdentity(presentation);
    const controller = new AbortController(); installController = controller;
    const activity = notifications ? {key:'install-'+(++activitySerial), tab:active, catalogId:row?.dataset.catalogId, repository:presentation.repository, title:presentation.name || '扩展'} : null;
    ongoingInstall = activity;
    const reportInstallStatus = activity ? message => {progressStatus.textContent=message;} : report;
    cancelInstall.hidden = !activity; cancelInstall.disabled = false;
    const sync = () => {
      for (const button of content.querySelectorAll('[data-package-install]')) button.disabled = busy;
      const previewButton=descriptionDialog?.dialog.querySelector('[data-package-install]');
      if (previewButton) previewButton.disabled=busy;
    };
    let acceptingProgress = true, hasDownloaded = false, latestDetail;
    let announcedPhase, announcedPercent, announcedTitle;
    const byteSize = value => value >= 1048576 ? (value / 1048576).toFixed(2) + ' MB' : (value / 1024).toFixed(1) + ' KB';
    let samples = [], bytes = null;
    const pauseSpeed = () => {if (speedTimer !== null) host.clearInterval(speedTimer); speedTimer = null;};
    const clearSpeed = () => {pauseSpeed(); samples = []; bytes = null;};
    const renderSpeed = () => {
      if (!bytes) return;
      const time = host.performance.now();
      const speed = downloadSpeed(samples,bytes.receivedBytes,time);
      const speedText = speed === null ? '正在计算速度…' : speed === 0 ? '0 B/s'
        : speed < 1 ? '不足 1 B/s' : speed < 1024 ? speed.toFixed(0) + ' B/s' : byteSize(speed) + '/s';
      const percent = Math.floor(bytes.receivedBytes * 100 / bytes.totalBytes);
      progressText.textContent = '下载 ' + percent + '% · ' + byteSize(bytes.receivedBytes) + ' / ' + byteSize(bytes.totalBytes)
        + ' · ' + speedText;
      if (bytes.receivedBytes < bytes.totalBytes && speed !== null) {
        reportInstallStatus(speed === 0 ? '暂未收到新数据，正在等待…' : speed < 50 * 1024 ? '下载较慢，仍在继续…' : '正在下载…');
      }
    };
    const installLabels = {
      verifying:'正在验证…', downloading:'正在下载…', relaying:'GitHub 直连停滞，正在切换安全下载服务…',
      installing:'正在安装…', confirming:'正在确认酒馆保存…',
    };
    const onPackagePage = () => canPaintInDocument() && (activity ? isPackagePage(activity) : visible);
    const render = (phase, detail) => {
      if (!onPackagePage()) return;
      cancelInstall.hidden = phase === 'installing';
      cancelInstall.textContent = phase === 'confirming' ? '停止核验' : '取消下载';
      reportInstallStatus(installLabels[phase]);
      showProgress();
      const percent=phase==='downloading'?downloadPercent(detail):null;
      if (percent!==null) {
        progressBar.value = percent; progressBar.setAttribute('aria-label', '安装包下载进度');
        if (!bytes) samples = [{time: host.performance.now(), received: detail.receivedBytes}];
        if (speedTimer === null) {
          speedTimer = host.setInterval(() => {
            if (!onPackagePage()) {pauseSpeed();return;}
            samples.push({time:host.performance.now(),received:latestDetail.receivedBytes});
            paint.queue();
          }, 1000);
        }
        bytes = {...detail}; renderSpeed();
      } else {
        clearSpeed();
        progressBar.removeAttribute('value'); progressBar.setAttribute('aria-label', '安装进度');
        progressText.textContent = phase === 'verifying' ? (hasDownloaded ? '下载完成 · 正在校验安装包…' : '正在检查安装信息…')
          : phase === 'installing' ? '正在写入全局脚本…' : phase === 'confirming' ? '正在重新读取已保存的脚本…'
          : phase === 'relaying' ? '正在连接安全下载服务…' : '正在等待下载响应…';
      }
    };
    const paint = framePaint(() => {
      if (disposed || !acceptingProgress || controller.signal.aborted || !installationPhase) return;
      if (activity) {
        const percent = installationPhase === 'downloading' ? downloadPercent(latestDetail) : null;
        notifications.setForeground(activity.key, isPackagePage(activity) && !doc.hidden);
        if (installationPhase !== announcedPhase || percent !== announcedPercent || activity.title !== announcedTitle) {
          const actions = packageActions({tab:activity.tab,id:activity.id,catalogId:activity.catalogId,repository:activity.repository});
          if (installationPhase !== 'installing') actions.push({label:installationPhase === 'confirming' ? '停止核验' : '取消安装',run:() => controller.abort()});
          notifications.upsertTask(activity.key,{title:activity.title, detail:installLabels[installationPhase], progress:percent === null ? null : percent / 100, actions});
          announcedPhase = installationPhase;announcedPercent = percent;announcedTitle = activity.title;
        }
      }
      render(installationPhase, latestDetail);
    });
    syncInstallPresentation = () => {
      if (!onPackagePage()) {
        pauseSpeed();
        if (!visible || activity && !isPackagePage(activity)) hideProgress();
      }
      paint.now();
    };
    const progress = (phase, detail) => {
      if (disposed || !acceptingProgress || controller.signal.aborted || !Object.hasOwn(installLabels,phase)) return;
      if (!activity && !visible) return;
      const percent = phase === 'downloading' ? downloadPercent(detail) : null;
      const sameDownload = percent !== null && installationPhase === phase && latestDetail?.totalBytes === detail.totalBytes
        && latestDetail.receivedBytes <= detail.receivedBytes;
      if (!sameDownload) clearSpeed();
      installationPhase = phase; latestDetail = detail;
      if (percent !== null) hasDownloaded = detail.receivedBytes === detail.totalBytes;
      else if (phase === 'relaying' || phase === 'downloading') hasDownloaded = false;
      if (sameDownload) paint.queue();else paint.now();
    };
    sync(); progress('verifying');playInstallHandoff(row);
    try {
      const candidate = await getCandidate(controller.signal);
      if (disposed) return;
      controller.signal.throwIfAborted(); cancelInstall.hidden = false;
      setProgressIdentity({...presentation,...candidate.manifest,iconUrl:presentation.iconUrl || candidate.manifest?.iconUrl});
      if (activity) {activity.id = candidate.id; activity.title = candidate.manifest?.name || activity.title;}
      const result = await packages.install(candidate, {signal: controller.signal, onProgress: progress});
      if (disposed) return;
      let confirmed;
      if (activity) {
        if (!result?.ok || result.action !== 'installed') throw Error('宿主未返回安装结果。');
        progress('confirming');
        try {confirmed = (await packages.confirmInstallation?.(result, {signal:controller.signal}))?.persistence === 'confirmed';}
        catch (_) {confirmed = false;}
        if (disposed) return;
        acceptingProgress = false; paint.cancel();
        const foreground = isPackagePage(activity) && !doc.hidden;
        notifications.setForeground(activity.key, foreground);
        notifications.finishTask(activity.key, {
          status:confirmed ? 'success' : 'pending', title:activity.title,
          detail:confirmed ? '安装完成，酒馆保存已确认。' : '扩展脚本已写入，但暂未核验酒馆保存，可到「已安装」核对当前保存状态。',
          progress:null, actions:packageActions({tab:'installed',id:candidate.id},'查看已安装扩展'),
        });
        if (!foreground) return;
        activity.tab = 'installed';
      }
      if (!confirmed) savedVisualStates.set(candidate.id,{phase:'pending',since:host.performance.now()});
      acceptingProgress = false;paint.cancel();clearSpeed();
      if (!visible) return;
      await activate('installed');
      if(disposed || !visible || active !== 'installed')return;
      if (!activity) report('');
      if (confirmed===false) {progressBar.removeAttribute('value');progressBar.hidden=true;progressBar.style.display='none';}
      else {progressBar.value = 100;progressBar.setAttribute('aria-label', '安装进度');}
      progressText.textContent = confirmed===true?'酒馆保存已确认':confirmed===false?'请到「已安装」检查保存状态。':'已写入 · 保存待确认';
      finishProgress(confirmed);
    } catch (error) {
      if (disposed) return;
      acceptingProgress = false;paint.cancel();
      hideProgress();
      const cancelled = controller.signal.aborted || error?.code === 'cancelled';
      const problem = cancelled ? undefined : managedPackageProblem(error, installationPhase, '安装');
      if (activity) {
        const foreground = isPackagePage(activity) && !doc.hidden;
        if (cancelled) notifications.removeTask(activity.key);
        else {
          notifications.setForeground(activity.key, foreground);
          const {pending, detail} = problem;
          notifications.finishTask(activity.key, {status:pending?'pending':'error',title:activity.title, progress:null,
            detail,
            actions:pending ? packageActions({tab:'installed',id:activity.id},'查看已安装扩展') :
              packageActions({tab:activity.tab,id:activity.id,catalogId:activity.catalogId,repository:activity.repository},'查看扩展来源')});
        }
        if (!foreground) return;
      }
      if (controller.signal.aborted) throw Error('已取消安装；本地扩展未被修改。');
      if (problem) {report(problem.detail); return;}
      throw error;
    } finally {
      syncInstallPresentation = undefined;paint.cancel();clearSpeed(); cancelInstall.hidden = true; installController = null; acceptingProgress = false; busy = false; installationPhase = '';notice.hidden=false;
      ongoingInstall = null;
      if (activity) notifications.setForeground(activity.key,false);
      if (!disposed) sync();
    }
  }
  async function operate(id, fn) {
    if (changing(id)) return; managing.add(id);
    try {const result = await fn(); if(result?.cancelled)return; if (result?.ok === false) throw Error(result.error || '操作失败。'); report(result?.action === 'updated' && result.persistence === 'confirmed' ? ('更新完成：已重新读取宿主脚本并确认服务器保存。' + (result.runtimeConfirmed ? '新版运行已确认。' : 'Runtime 运行尚未确认。')) : '操作完成；脚本保存与运行状态请在酒馆助手中确认。');}
    finally {managing.delete(id); if (!disposed) {refreshLaunchers(); await renderInstalled();}}
  }
  const updateLabels={
    downloading:['下载','正在下载更新'], verifying:['校验','正在校验更新'],
    relaying:['连接','正在连接安全下载服务'], installing:['写入','正在写入更新'],
    confirming:['保存','正在确认酒馆保存和运行状态'], complete:['✓','更新完成，酒馆保存已确认'],
  };
  function updateMeter(parent) {
    const meter=el('span',undefined,'mm-update-meter'),label=el('span',undefined,'mm-update-meter-label');
    const value=el('strong'),unit=el('small');label.append(value,unit);label.setAttribute('aria-hidden','true');
    const svgNS='http://www.w3.org/2000/svg',svg=doc.createElementNS(svgNS,'svg');
    svg.setAttribute('viewBox','0 0 56 56');svg.setAttribute('aria-hidden','true');
    for(const className of ['mm-update-track','mm-update-arc']){
      const circle=doc.createElementNS(svgNS,'circle');
      for(const [key,val] of Object.entries({class:className,cx:28,cy:28,r:24,pathLength:100}))circle.setAttribute(key,val);
      svg.append(circle);
    }
    meter.append(svg,label);meter.hidden=true;parent.append(meter);
    return {meter,value,unit,arc:svg.lastElementChild,button:meter.previousElementSibling,row:parent.parentElement};
  }
  function paintUpdate(state) {
    const {meter,value,unit,arc,button,row}=state.view;
    if(!meter.isConnected)return;
    const {phase,percent,speed}=state,complete=phase==='complete';
    const [short,label]=updateLabels[phase];
    if(doc.activeElement===button)row.querySelector('.mm-catalog-row-open').focus({preventScroll:true});
    button.hidden=true;meter.hidden=false;meter.dataset.phase=phase;
    meter.setAttribute('role',complete?'img':'progressbar');meter.setAttribute('aria-label',label);
    if(percent===null)meter.removeAttribute('aria-valuenow');else meter.setAttribute('aria-valuenow',String(percent));
    meter.toggleAttribute('data-indeterminate',!complete&&percent===null);
    arc.style.strokeDashoffset=String(complete?0:100-(percent??0));
    if(speed===null){
      value.textContent=short;unit.textContent='';
    }else {
      const scale=speed>=1048576?1048576:speed>=1024?1024:1;
      value.textContent=(speed/scale).toFixed(scale===1||speed/scale>=100?0:1);
      unit.textContent=({1:'B/s',1024:'KB/s',1048576:'MB/s'})[scale];
      meter.setAttribute('aria-valuetext',percent+'% · '+value.textContent+' '+unit.textContent);
    }
    if(speed===null)meter.removeAttribute('aria-valuetext');
    if(complete){
      row.dataset.updateComplete='';
      row.style.setProperty('--mm-update-elapsed',-(host.performance.now()-state.since)+'ms');
    }
  }
  async function updateInstalled(id,candidate,view) {
    if(changing(id))return;
    const controller=new AbortController();
    const state={controller,view,phase:'verifying',percent:null,speed:null,timer:null,expiry:null,
      key:notifications?'update-'+(++activitySerial):null,tab:'installed',id};
    const location={tab:'installed',id};
    const title=view.row.querySelector('.mm-catalog-row-name strong')?.textContent || candidate?.manifest?.name || '扩展';
    updateActivity.set(id,state);paintUpdate(state);
    let bytes=null,samples=[];
    let announcedPhase, announcedPercent;
    const pauseSpeed=()=>{host.clearInterval(state.timer);state.timer=null;};
    const stopSpeed=()=>{pauseSpeed();bytes=null;samples=[];};
    const onPackagePage=()=>canPaintInDocument()&&isPackagePage(state);
    const paint = framePaint(() => {
      if (disposed || updateActivity.get(id) !== state || state.phase === 'complete') return;
      if (notifications) {
        notifications.setForeground(state.key, isPackagePage(state) && !doc.hidden);
        if (state.phase !== announcedPhase || state.percent !== announcedPercent) {
          notifications.upsertTask(state.key,{title,detail:updateLabels[state.phase][1],
            progress:state.percent === null ? null : state.percent / 100,actions:[...packageActions(location),
              ...(state.phase==='installing'?[]:[{label:state.phase==='confirming'?'停止核验':'取消更新',run:()=>controller.abort()}])]});
          announcedPhase = state.phase;announcedPercent = state.percent;
        }
      }
      if (onPackagePage()) {sampleSpeed();paintUpdate(state);}
    });
    const sampleSpeed=()=>{
      if (!bytes) return;
      const time=host.performance.now();
      if (samples.at(-1)?.time !== time) samples.push({time,received:bytes.receivedBytes});
      state.speed=downloadSpeed(samples,bytes.receivedBytes,time);
    };
    const trackSpeed=()=>{
      if (onPackagePage() && state.timer===null) state.timer=host.setInterval(() => {
        if (onPackagePage()) paint.queue();else pauseSpeed();
      },500);
    };
    state.syncPresentation=()=>{
      if (bytes && onPackagePage()) trackSpeed();else pauseSpeed();
      paint.now();
    };
    const progress=(phase,detail)=>{
      if(disposed||updateActivity.get(id)!==state||state.phase==='complete'||phase==='complete'||!Object.hasOwn(updateLabels,phase))return;
      const percent=phase==='downloading'?downloadPercent(detail):null;
      const sameDownload=percent!==null&&state.phase===phase&&bytes?.totalBytes===detail.totalBytes&&bytes.receivedBytes<=detail.receivedBytes;
      if (!sameDownload) stopSpeed();
      state.phase=phase;state.percent=percent;state.speed=null;
      if(percent!==null){
        bytes=detail;
        if (!sameDownload) trackSpeed();
      }
      if (sameDownload) paint.queue();else paint.now();
    };
    progress('verifying');
    try {
      const result=await packages.update(id,candidate,{signal:controller.signal,onProgress:progress});
      if(disposed)return;
      if(result?.ok===false)throw Object.assign(Error(result.error || '操作失败。'), {code:result.code});
      paint.cancel();state.syncPresentation=undefined;
      const confirmed=result?.action==='updated' && result.persistence==='confirmed';
      const foreground=isPackagePage(state) && !doc.hidden;
      if (notifications) {
        notifications.setForeground(state.key,foreground);
        notifications.finishTask(state.key,{title,status:confirmed?'success':'pending',progress:null,
          detail:confirmed?'更新完成，酒馆保存已确认。':'扩展更新的保存尚未核验，可到「已安装」核对当前保存版本和运行状态。',
          actions:packageActions(location,'查看已安装扩展')});
      }
      if (confirmed) {
        candidates.delete(id);state.phase='complete';state.percent=null;state.speed=null;state.since=host.performance.now();
        paintUpdate(state);
        state.expiry=host.setTimeout(()=>{
          if(updateActivity.get(id)===state){updateActivity.delete(id);void renderInstalled();}
        },2200);
      } else updateActivity.delete(id);
      if (foreground || !notifications) report(confirmed ? '更新完成：已重新读取宿主脚本并确认服务器保存。' +
        (result.runtimeConfirmed ? '新版运行已确认。' : 'Runtime 运行尚未确认。') : '操作完成；脚本保存与运行状态请在酒馆助手中确认。');
    } catch (error) {
      updateActivity.delete(id);
      if (disposed) return;
      const foreground=isPackagePage(state) && !doc.hidden;
      const stopped = controller.signal.aborted || error?.code==='cancelled';
      const afterWrite = state.phase==='confirming';
      const {pending, detail} = stopped && afterWrite
        ? {pending:true, detail:'已停止核验。脚本已写入，可在「已安装」查看保存版本和运行状态。'}
        : managedPackageProblem(error, state.phase, '更新');
      if (notifications) {
        notifications.setForeground(state.key,foreground);
        if (stopped && !afterWrite) notifications.removeTask(state.key);
        else notifications.finishTask(state.key,{title,status:pending?'pending':'error',progress:null,
          detail,
          actions:packageActions(location,'查看已安装扩展')});
      }
      if ((!stopped || afterWrite) && (foreground || !notifications)) report(detail);
    } finally {
      state.syncPresentation=undefined;paint.cancel();
      if (notifications) notifications.setForeground(state.key,false);
      stopSpeed();
      if (!disposed) {refreshLaunchers();await renderInstalled();}
    }
  }
  function paintUpdateCheck(state) {
    const {button,result}=state;
    button.dataset.updateCheck=result?'result':'checking';
    button.setAttribute('aria-disabled','true');
    if(result){
      button.removeAttribute('aria-busy');
      const mark=el('span','✓');mark.setAttribute('aria-hidden','true');
      button.replaceChildren(mark,el('span',result));
    }else{
      button.setAttribute('aria-busy','true');
      button.textContent='检查中…';
    }
  }
  function finishUpdateCheck(id,state,result) {
    state.result=result;paintUpdateCheck(state);
    let announcement='';
    if(state.button.isConnected){
      const name=state.button.closest('.mm-catalog-row').querySelector('.mm-catalog-row-name strong').textContent;
      announcement=name+' · '+result;checkAnnouncement.textContent=announcement;
    }
    state.timer=host.setTimeout(()=>{
      if(updateChecks.get(id)!==state)return;
      updateChecks.delete(id);
      const {button}=state;
      delete button.dataset.updateCheck;button.removeAttribute('aria-disabled');
      button.textContent='检查更新';
      if(checkAnnouncement.textContent===announcement)checkAnnouncement.textContent='';
    },2200);
  }
  function installedUpdateAction(parent,id,candidate,updateAvailable) {
    const check=updateChecks.get(id);
    const button=action(parent,updateAvailable?'更新':'检查更新',async()=>{
      if(changing(id)||updateChecks.has(id))return;
      if(updateAvailable)return updateInstalled(id,candidate,view);
      const state={button,result:'',timer:null,controller:new AbortController()};
      updateChecks.set(id,state);paintUpdateCheck(state);
      checkAnnouncement.textContent='';
      try {
        const next=await packages.check(id,{signal:state.controller.signal});
        if(state.controller.signal.aborted || updateChecks.get(id)!==state)return;
        if(disposed)return;
        candidates.set(id,next);
        if(next.installable&&!next.available&&!next.reason){
          finishUpdateCheck(id,state,next.version===next.currentVersion?'已是最新':'无需更新');
          return;
        }
        report(next.reason||(next.available?'发现新版本 '+next.version+'，可点击「更新」。':'无法核验最新发行版本。'));
      }catch(error){if(!state.controller.signal.aborted) throw error;}finally{if(!state.result){updateChecks.delete(id);await renderInstalled();}}
    },id+(updateAvailable?':update':':check'),changing(id));
    if(check){check.button=button;paintUpdateCheck(check);}
    const view=updateMeter(parent),state=updateActivity.get(id);
    if(state){state.view=view;paintUpdate(state);}
    return button;
  }
  function nativeStatusBadge(id,repo) {
    const label=el('span',undefined,'mm-native-status');
    label.dataset.nativeOwner=id||'';
    if(repo!==undefined)label.dataset.nativeRepository=repo;
    paintNativeStatus(label);
    return label;
  }
  function paintNativeStatus(label) {
    const id=label.dataset.nativeOwner,repo=label.dataset.nativeRepository;
    let local=id&&runtime.get(id);
    if(local&&repo!==undefined){
      try {if(!repo||parseExtensionRepository(local.manifest.repository).url.toLowerCase()!==repo)local=null;}
      catch{local=null;}
    }
    const enabled=local&&nativeEntries?.enabled(id);
    const state=!local?'unknown':enabled?(local.nativeWindowAvailable&&nativeEntries.mounted(id)?'on':'inactive'):
      local.nativeWindowAvailable&&nativeEntries?'off':local.enabled?'none':'unknown';
    const text={unknown:'独立悬浮球未知',none:'无悬浮球',off:'关闭独立悬浮球',on:'开启独立悬浮球',inactive:'悬浮球未显示'}[state];
    label.dataset.nativeState=state;label.textContent=text;label.title=text;
  }
  function refreshNativeStatuses() {
    for(const label of content.querySelectorAll('[data-native-owner]'))paintNativeStatus(label);
  }
  async function renderInstalled({verifySaved = false, retryTemporary = false} = {}) {
    if (disposed || !visible || active !== 'installed') return;
    if (!verifySaved && viewRequest && installedVerification === viewRequest) return;
    stopViewRequest();
    const generation = ++serial;
    const request=new AbortController();viewRequest=request;
    if (verifySaved) installedVerification=request;
    let physical = [], unavailable = '';
    try {physical = packages ? await packages.listInstalled({signal:request.signal,verifySaved,retryTemporary}) : [];} catch (e) {unavailable = e.message;}
    finally {
      if(viewRequest===request)viewRequest=undefined;
      if(installedVerification===request)installedVerification=undefined;
    }
    if (disposed || !visible || active !== 'installed' || generation !== serial) return;
    const currentDetail=descriptionDialog?.installedId ? descriptionDialog : null;
    const focused=doc.activeElement, focusedRow=focused?.closest('[data-extension-id]')?.dataset.extensionId;
    content.replaceChildren();
    if (unavailable) content.append(el('p', 'Package 管理不可用：' + unavailable, 'mm-hub-note'));
    // Product presentation policy comes from the build, not specific tool IDs.
    const userManaged = id => sources.policy?.(id)?.management !== 'hub';
    const managed = new Map(physical.filter(x => userManaged(x.id)).map(x => [x.id, x])), records = new Map(runtime.list().filter(x => userManaged(x.manifest.id)).map(x => [x.manifest.id, x]));
    const ids = new Set([...managed.keys(), ...records.keys()]);
    for(const id of savedVisualStates.keys())if(!ids.has(id))savedVisualStates.delete(id);
    const rows=el('div',undefined,'mm-catalog-rows');
    if(ids.size)content.append(rows);
    awaitingHostSave=[];
    for (const id of ids) {
      const local = records.get(id), installed = managed.get(id), manifest = local?.manifest || installed?.manifest || installed || {};
      const art = local && panelIcon?.(id);
      const identity = {
        name: manifest.name || installed?.name || id,
        author: manifest.author,
        version: installed ? installed.version || '保存版本待确认' : manifest.version,
        iconUrl: embeddedIcon(art) || safeURL(art) || manifestIcon(manifest) || manifestIcon(installed?.manifest),
        glyph: manifest.contributes?.launcher?.icon,
      };
      const enabled = installed ? installed.enabled : !!local?.enabled;
      const status = installed ? (enabled ? '物理已安装 · 脚本开关开启' : '物理已安装 · 脚本开关关闭') : (enabled ? '已启用' : '已停用');
      const candidate = candidates.get(id), updateAvailable = candidate?.available && candidate.version !== installed?.version;
      let savedPhase='';
      let pending=false;
      if (installed?.persistenceError) {
        if (!triedSaveRecovery.has(id) && ['pending','mismatch'].includes(installed.persistenceState)) awaitingHostSave.push(id);
        pending=installed.persistenceState==='pending';
        savedPhase=pending?'pending':'error';
      } else {
        triedSaveRecovery.delete(id);
        if(savedVisualStates.has(id)&&installed?.version&&installed.persistenceError==='')savedPhase='confirmed';
      }
      const versionMismatch=installed?.persistenceState!=='unchecked' && installed?.version && local && installed.version !== local.manifest.version;
      if(versionMismatch||local?.error||local?.launcherError)savedPhase='error';
      function buildDetails(previews=notes.previews()) {
        // List refreshes only need the row identity. Resolve GitHub for the opened project.
        const source=installed?installed.repoUrl:manifest.repository;
        const url=repository(source);
        const existing=previews.root.parentElement;
        const details=existing||el('div',undefined,'mm-installed-details');
        const overview=el('div',undefined,'mm-installed-overview');
        const installation=el('section',undefined,'mm-installed-section'),info=el('div',undefined,'mm-installed-info');
        const management=el('div',undefined,'mm-installed-management');
        const actions=el('div',undefined,'mm-extension-actions');
        const tools=el('div',undefined,'mm-installed-tools');
        const identityLine=el('div',undefined,'mm-installed-heading');
        management.setAttribute('role','group');management.setAttribute('aria-label','管理');
        management.append(actions);overview.append(management);
        const summary=url?descriptionFor(url,manifest.description):null;
        const description=summary?.initial??manifest.description;
        if (description) identityLine.append(el('h3','简介'));
        if (installed && safeURL(source)) {
          link(identityLine,'查看仓库',source,'查看 '+identity.name+' 的 GitHub 仓库');
          identityLine.lastChild.append(detailIcon('M9 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4M14 3h7v7m0-7L10 14'));
        }
        if (identityLine.hasChildNodes()) overview.append(identityLine);
        if (description) overview.append(el('p',description,'mm-catalog-detail-description'));
        const latest=candidates.get(id);
        if (url && installed) {
          const matched=latest && (!latest.id || latest.id===id) && repository(latest.repoUrl)?.toLowerCase()===url.toLowerCase();
          const current=projectRelease(url,installed.version,matched&&latest.version===installed.version?latest:undefined);
          const next=matched && projectRelease(url,latest.version,latest);
          previews.update(identity.name,current,next);
        } else previews.clear();
        const heading=el('div',undefined,'mm-installed-heading');
        const state=el('span',installed&&local?.enabled?'全局脚本 · '+(enabled?'开关开启':'开关关闭'):status);
        state.title=status;
        heading.append(el('h3','安装信息'),state);
        installation.append(heading,info);
        const runtimeInfo=el('dl',undefined,'mm-installed-runtime');
        const facts=el('dl',undefined,'mm-installed-facts');
        function field(label,value,kind,group=facts) {
          const row=el('div'),data=el('dd',value,kind);
          row.append(el('dt',label),data);group.append(row);
          return data;
        }
        if(installed?.persistenceState==='unchecked')field('酒馆当前版本',installed.version);
        if(installed?.persistenceState==='confirmed')field('上次核验的保存版本：',installed.version);
        if(local?.enabled) field('运行版本',local.manifest.version,'mm-running',runtimeInfo).title='正在运行';
        else if(installed) field('运行状态','Runtime 尚未运行或已停用');
        field('启动入口',local?.launcherAvailable?'可用':'未提供或未启用','',runtimeInfo);
        if(installed) {
          if (installed.runtimeCompatibility==='compatible') field('扩展接口','API 2 · 已核验','',runtimeInfo);
          else if (installed.runtimeCompatibility==='incompatible') field('扩展接口','API '+installed.apiVersion+' · 不兼容','mm-extension-error',runtimeInfo);
          else field('扩展接口','API 未确认','',runtimeInfo).title='本地安装信息不含 API 版本，可核验对应版本的发行包。';
          field('酒馆脚本',installed.name).append(el('span','（更新保留原名）','mm-installed-annotation'));
        }
        field('扩展 ID',id,'mm-installed-id');
        info.append(runtimeInfo,facts);
        if (installed?.runtimeCompatibility==='incompatible') info.append(el('p','版本不兼容：此安装版本声明 API ' + installed.apiVersion + '，Hub Runtime 仅支持 API 2；原脚本和数据保留。','mm-extension-error'));
        for (const error of [local?.error, local?.launcherError]) if (error) info.append(el('p', error, 'mm-extension-error'));
        if(latest?.version)info.append(el('p','最新版本：'+latest.version+(latest.reason?' · '+latest.reason:latest.available&&latest.version!==installed?.version?' · 存在可更新版本，等待确认更新。':''),'mm-hub-note'));
        if(installed){
          if(installed.persistenceError&&!pending)info.append(el('p',installed.persistenceError,'mm-extension-error'));
          action(tools,installed.persistenceError?'重新检查保存':'核验保存',()=>{
            savedVisualStates.delete(id);
            triedSaveRecovery.delete(id);
            return renderInstalled({verifySaved:true,retryTemporary:true});
          },id+':recheck-save').prepend(detailIcon('M14 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v4M7 3v6h9V3M7 21v-7h5m3 3 2 2 5-5'));
        }
        if (versionMismatch) {
          info.append(el('p', '已保存版本：' + (installed.version || '待确认') + ' · ' + (local.enabled ? '实际运行版本：' : '已注册但未运行版本：') + local.manifest.version + '。尚未完成新版运行确认。', 'mm-extension-error'));
          if (installed.version && !installed.persistenceError && installed.version === installed.memoryVersion) {
            info.append(el('p', '如需重新加载，请先停止生成并保存编辑；刷新会中断当前任务。', 'mm-hub-note'));
            action(info, '刷新页面加载已保存版本', () => host.location.reload(), id + ':reload-page');
          }
        }
        if(local?.nativeWindowAvailable&&nativeEntries){
          const label=el('label',undefined,'mm-shortcut-toggle'),toggle=el('input'),copy=el('span',undefined,'mm-shortcut-copy');
          toggle.type='checkbox';toggle.setAttribute('role','switch');toggle.setAttribute('aria-label','显示悬浮球');toggle.dataset.shortcut=id;
          const update=()=>{toggle.checked=nativeEntries.enabled(id);toggle.setAttribute('aria-checked',String(toggle.checked));};
          update();toggle.disabled=!!(local.busy||!local.enabled);
          toggle.onchange=()=>{try{nativeEntries.set(id,toggle.checked);}catch(e){report(e.message);}finally{update();refreshNativeStatuses();}};
          toggle.onkeydown=event=>{if(event.key==='Enter'&&!toggle.disabled){event.preventDefault();toggle.click();}};
          const track=el('span',undefined,'mm-switch-track');track.setAttribute('aria-hidden','true');track.append(el('span',undefined,'mm-switch-thumb'));
          copy.append(el('span','显示悬浮球'));
          label.title='原生窗口，保留扩展自己的操作';
          label.append(copy,toggle,track);management.append(label);
          if(nativeEntries.error?.(id))management.append(el('p',nativeEntries.error(id)+(nativeEntries.blocked?.(id)?'。入口已撤销时不代表窗口已完成关闭；请重试释放。':'。已保留开启选择；关闭再开启可重试。'),'mm-extension-error'));
          if(nativeEntries.blocked?.(id)){const retry=el('button','重试释放窗口','mm-system-action');retry.type='button';retry.dataset.nativeReleaseRetry=id;retry.onclick=()=>nativeEntries.retry(id);management.append(retry);}
        }
        const updating=updateActivity.get(id), checking=updateChecks.get(id);
        if (updating && !['installing','complete'].includes(updating.phase)) {
          action(actions, updating.phase==='confirming'?'停止核验':'取消更新', () => updating.controller.abort(),id+':cancel-update');
        } else if (checking && !checking.result) {
          action(actions, '取消检查', () => checking.controller.abort(),id+':cancel-check');
        }
        if (local?.launcherAvailable) action(actions, '打开', async () => {const detail=descriptionDialog,result=await runtime.open(id);if(result?.ok&&descriptionDialog===detail)closeDescription();return result;}, id + ':open', local.busy).prepend(detailIcon('M6 4.8a1 1 0 0 1 1.5-.86l12 7.2a1 1 0 0 1 0 1.72l-12 7.2A1 1 0 0 1 6 19.2Z'));
        if (local?.state==='enabling') action(actions, '取消启用', () => runtime.disable(id), id+':cancel-enable');
        else action(actions, enabled ? '停用' : '启用', () => operate(id, async () => {
          if (!installed) return enabled ? runtime.disable(id) : runtime.enable(id);
          return packages.setEnabled(id, !enabled);
        }), id + ':toggle', changing(id) || local?.busy).prepend(detailIcon('M12 2v10M6.4 5.5a9 9 0 1 0 11.2 0'));
        if (installed) {
          if (packages.checkInstalledCompatibility) action(tools, '核验 API', () => operate(id, () => packages.checkInstalledCompatibility(id)), id + ':verify-api', changing(id)).prepend(detailIcon('M12 2 4 5v6c0 5 3.5 8.5 8 11 4.5-2.5 8-6 8-11V5ZM8 12l2.5 2.5L16 9'));
          action(tools, '卸载', () => operate(id, async () => {await packages.uninstall(id); if (runtime.get(id)) await runtime.uninstall(id); candidates.delete(id);}), id + ':uninstall', changing(id)).prepend(detailIcon('M3 6h18M9 6V3h6v3M5 6l1 14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-14M10 10v7m4-7v7'));
        } else {
          const note=el('p','仅移除运行实例，保留原始脚本。','mm-hub-note');
          note.id='mm-runtime-remove-hint';
          info.append(note);
          action(tools, 'Runtime 注销', () => operate(id, () => runtime.uninstall(id)), id + ':uninstall', changing(id) || local?.busy)
            .setAttribute('aria-describedby',note.id);
        }
        info.append(tools);
        // Replacing the whole tree would reset pending reads, selections and
        // focus inside an expanded note on every unrelated Runtime event.
        if (existing) {
          existing.firstElementChild.replaceWith(overview);
          existing.lastElementChild.replaceWith(installation);
        } else details.append(overview,previews.root,installation);
        return {details,summary,previews};
      }
      const rowStatus=savedPhase==='error'?'状态异常':installed?.runtimeCompatibility==='incompatible'?'版本不兼容':
        savedPhase==='pending'?'保存待确认':updateAvailable?'可更新':enabled?'已启用':'已停用';
      const badge=()=> {
        const node=el('span',rowStatus,'mm-identity-badge mm-installed-badge');
        node.dataset.status=rowStatus;node.title=status;return node;
      };
      const openDetails=opener=>{
        const {details,summary,previews}=buildDetails(),text=el('div',undefined,'mm-description-full');
        text.append(details);
        showDetail(detailHeader(identity,badge(),true),text,opener,previews,id);
        refreshAbout(summary);
      };
      const badges=el('div',undefined,'mm-installed-badges');badges.append(badge(),nativeStatusBadge(id));
      const {row,open,actions:rowActions}=extensionRow(identity,badges,openDetails,true);
      row.dataset.extensionId=id;
      showSavedState(row,id,savedPhase);
      rows.append(row);
      const updateButton=installed?installedUpdateAction(rowActions,id,candidate,updateAvailable):null;
      if(!installed)rowActions.append(el('span','手动更新','mm-update-unmanaged'));
      if(currentDetail?.installedId===id){
        currentDetail.opener=open;
        const {dialog}=currentDetail,header=detailHeader(identity,badge(),true);
        dialog.querySelector('header').replaceWith(header);
        const {details,summary}=buildDetails(currentDetail.previews);
        refreshAbout(summary);
        // Polling and Runtime events keep the current dialog and its scroll container.
        if (currentDetail.previews.root.contains(focused)) continue;
        const focusKey=['action','shortcut','nativeReleaseRetry','releaseKey'].find(key=>focused?.dataset[key]);
        if(focusKey){
          const match=[...details.querySelectorAll('button,input')].find(control=>control.dataset[focusKey]===focused.dataset[focusKey]);
          (match&&!match.disabled?match:header.querySelector('h2')).focus({preventScroll:true});
        }else if(focused?.tagName==='H2')header.querySelector('h2').focus({preventScroll:true});
        else if(focused?.tagName==='A'&&focused.closest('dialog')===dialog){
          ([...details.querySelectorAll('a')].find(link=>link.href===focused.href)||header.querySelector('h2')).focus({preventScroll:true});
        }
      }else if(focusedRow===id){
        if(focused.hasAttribute('data-pointer-return'))open.dataset.pointerReturn='';
        (focused?.dataset.action&&updateButton&&!updateButton.hidden&&!updateButton.disabled?updateButton:open).focus({preventScroll:true});
      }
    }
    for (const manifest of sources.list().filter(x => userManaged(x.id) && !records.has(x.id) && !managed.has(x.id))) action(content, '注册 ' + manifest.name, () => operate(manifest.id, () => sources.register(manifest.id)), manifest.id + ':register');
    if (!ids.size) content.append(el('p', '没有已注册的扩展。', 'mm-hub-note'));
    if(currentDetail&&!ids.has(currentDetail.installedId)){
      currentDetail.opener=rows.querySelector('.mm-catalog-row-open')||tabButtons.get('installed');
      closeDescription();
    }
  }
  function showRepositoryPreview(candidate,repoURL,opener) {
    // inspect() already captured the public description and release. No second
    // repository lookup or catalog submission is needed for a direct preview.
    const url=candidate.repoUrl||repoURL,{owner,repo}=parseExtensionRepository(url);
    const manifest=candidate.manifest,name=manifest?.name||repo;
    const header=detailHeader({name,author:manifest?.author,version:candidate.version,
      iconUrl:manifest&&manifestIcon(manifest)},el('span','GitHub','mm-identity-badge'),true);
    const text=el('div',undefined,'mm-description-full mm-discover-details'),previews=notes.previews();
    text.dataset.packagePreview='';
    const source=el('div',undefined,'mm-preview-source');
    link(source,owner+'/'+repo,url,'查看 GitHub 仓库 '+owner+'/'+repo);
    source.firstElementChild.prepend(detailIcon('m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16'));
    const message=el('p',candidate.installable?
      '安装会运行作者的代码。兼容性和文件校验不代表已通过咩咩安全审核。':
      candidate.reason||'此项目未提供可安装 Package。','mm-catalog-detail-note');
    message.prepend(detailIcon('M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 11v5m0-9v.5'));
    if (candidate.installable) {
      message.id='mm-preview-install-notice';
      const install=installAction(source,()=>candidate,'package:install',{...manifest,repository:url});
      install.setAttribute('aria-describedby',message.id);
    }
    const about=projectInfo.about(url)?.value??manifest?.description;
    text.append(source,message,el('h3','简介'),el('p',about||emptyRepositoryAbout,'mm-catalog-detail-description'));
    const target=projectRelease(url,candidate.version,candidate);
    if (target) text.append(previews.update(name,target));
    showDetail(header,text,opener,previews);
  }
  function extensionRow({name,author,version,iconUrl,glyph},badge,onOpen,allowEmbedded=false) {
    const row=el('article',undefined,'mm-catalog-row'),open=el('button',undefined,'mm-catalog-row-open');
    open.type='button';open.setAttribute('aria-label','查看 '+name+' 的详情');open.setAttribute('aria-haspopup','dialog');
    open.onclick=()=>onOpen(open);
    open.onblur=open.onkeydown=()=>{delete open.dataset.pointerReturn;};
    row.append(open);icon(row,iconUrl,'',glyph,allowEmbedded).setAttribute('aria-hidden','true');
    const copy=el('div',undefined,'mm-catalog-row-name'),title=el('strong',name);
    const summary=el('small',undefined,'mm-catalog-row-summary');
    if(author)summary.append(el('span','作者：'+author,'mm-catalog-row-author'));
    if(version){if(author)summary.append(' · ');summary.append(el('span',version,'mm-catalog-version'));}
    copy.append(title,summary);
    const actions=el('div',undefined,'mm-catalog-row-actions');
    row.append(copy,badge,actions);
    return {row,open,actions};
  }
  function catalogBadge(item) {
    const classification=item.classification==='official'?'official':'community';
    const badge=el('span',HUB_COPY.classification[classification],'mm-identity-badge');
    badge.dataset.classification=classification;return badge;
  }
  async function renderDiscover() {
    const generation = ++serial; content.replaceChildren();
    const form=el('form',undefined,'mm-catalog-search'), search=el('input');
    search.placeholder='搜索扩展或粘贴 GitHub 仓库链接';search.value=query;
    search.setAttribute('aria-label','搜索扩展');search.setAttribute('aria-description',search.placeholder);
    search.setAttribute('autocapitalize','off');search.setAttribute('autocorrect','off');
    const filter=el('select');filter.setAttribute('aria-label','来源筛选');
    for (const [value,label] of [['','全部来源'],['github','GitHub'],['discord','Discord']]) {
      const option=el('option',label);option.value=value;filter.append(option);
    }
    filter.value=sourceFilter;
    const submit=el('button','搜索'),feedback=el('p','','mm-catalog-feedback');
    submit.type='submit';feedback.setAttribute('role','status');feedback.hidden=true;
    form.append(search,filter,submit,feedback);content.append(form);
    // Keep the last catalog query and its rows intact while previewing a link.
    // Only an explicit submit can contact GitHub, even on paste or autofill.
    function linkIntent() {
      // Ordinary keywords (including "GitHub") remain catalog searches.
      // A malformed link or URL credentials must never become a public query.
      const value=search.value.trimStart();
      if (/^(?:git@github\.com:|(?:www\.)?github\.com[/:])/i.test(value)) return true;
      if (!/^(?:https?:|[a-z][\w+.-]*:\/\/|\/\/)/i.test(value)) return false;
      try {
        const url=new URL(value);
        return /(^|\.)github\.com$/i.test(url.hostname)||!!(url.username||url.password||url.search||url.hash);
      } catch {return true;}
    }
    function updateIntent() {
      previewController?.abort();
      const preview=linkIntent();
      if (preview!==(submit.dataset.action==='github:preview')) {
        submit.textContent=preview?'预览':'搜索';
        submit.dataset.action=preview?'github:preview':'catalog:search';
      }
      if (!feedback.hidden) {feedback.hidden=true;feedback.textContent='';}
    }
    search.addEventListener('input',updateIntent);
    form.onsubmit=async event=>{
      event.preventDefault();
      if (!linkIntent()) {
        publicCatalog=undefined;query=search.value;sourceFilter=filter.value;page=1;
        return activate('discover');
      }
      if (previewController) return;
      const url=repository(search.value.trim());
      if (!url || !packages) {
        feedback.textContent=!url?'请使用 https://github.com/作者/仓库':'当前酒馆无法预览安装包。';
        feedback.hidden=false;return;
      }
      const controller=previewController=new AbortController();
      const reset=()=>{
        if (previewController!==controller) return;
        previewController=null;submit.disabled=false;submit.removeAttribute('aria-busy');
      };
      controller.signal.addEventListener('abort',reset,{once:true});
      feedback.hidden=true;submit.disabled=true;submit.setAttribute('aria-busy','true');
      search.blur();
      try {
        const candidate=await packages.inspect(url,{signal:controller.signal});
        if (controller.signal.aborted||disposed||generation!==serial||!visible||!form.isConnected) return;
        reset();
        showRepositoryPreview(candidate,url,submit);
      } catch(error) {
        if (!controller.signal.aborted&&generation===serial&&visible&&!disposed) {
          feedback.textContent=error.message||'未能读取 GitHub 仓库。';feedback.hidden=false;
        }
      } finally {reset();}
    };
    const list=el('div'); content.append(list);
    if (!registry.getBase()) {list.append(el('p','在线扩展服务暂未开放；本地已安装扩展仍可正常使用。','mm-hub-note'));return;}
    // URLSearchParams leaves '*' literal. Encode it for the Registry client's route validator.
    const path='/api/catalog?'+new URLSearchParams({page:String(page),pageSize:'12',q:query,source:sourceFilter}).toString().replaceAll('*','%2A');
    const identity=registry.getIdentity(), base=registry.getBase();
    if(generation!==serial)return;
    const snapshot=publicCatalog?.path===path&&publicCatalog.base===base&&publicCatalog.until>host.performance.now()?publicCatalog:null;
    function closePreviewDetail() {
      closeDescription(false);
      tabButtons.get('discover').focus({preventScroll:true});
    }
    function showRows(result,preview=false) {
      const detailRow=descriptionDialog?.opener.closest('[data-catalog-id]');
      const detailId=detailRow&&list.contains(detailRow)?detailRow.dataset.catalogId:null;
      let detailOpener;
      list.replaceChildren();
      const rows=el('div',undefined,'mm-catalog-rows');
      if(result.items.length)list.append(rows);
      for(const item of result.items) {
        const iconUrl=item.github?.manifest?.iconUrl||item.icon;
        const managed=packages&&item.sourceType==='github'&&(!item.type||item.type==='tavern_extension')&&
          (!item.distribution||item.distribution==='managed_install')&&item.github?.compatibility==='installable';
        const {row,open,actions}=extensionRow({...item,iconUrl},catalogBadge(item),opener=>openDescription(item,opener,managed));
        row.dataset.catalogId=item.id;
        if(item.id===detailId)detailOpener=open;
        if(item.type==='web_tool')link(actions,'打开网站',item.websiteUrl);
        else if(item.type==='standalone_app')link(actions,'发布页',item.sourceType==='github'?item.sourceUrl.replace(/\/$/,'')+'/releases':item.sourceUrl,'前往作者发布页');
        else if(item.sourceType==='github') {
          if(managed){
            const knownId=item.github?.manifest?.id;
            if(knownId&&runtime.get(knownId))actions.append(el('span',HUB_COPY.installed,'mm-installed-status'));
            else installAction(actions,async signal=>{
              const candidate=await packages.inspect(item.sourceUrl,{signal});
              if(!candidate.installable)throw Error(candidate.reason||'项目不再提供可安装包。');
              if(knownId&&candidate.id!==knownId)throw Error('项目的扩展身份已改变，请重新确认目录记录。');
              return candidate;
            },item.id+':install',{name:item.name,author:item.author,version:item.version,iconUrl,repository:item.sourceUrl});
          }else if(!item.type||item.type==='tavern_extension')link(actions,'GitHub',item.sourceUrl,'前往 GitHub');
          else if(item.distribution==='open_url')link(actions,'打开链接',item.sourceUrl);
          else link(actions,'发布页',item.sourceUrl.replace(/\/$/,'')+'/releases','前往作者发布页');
        }else if(item.sourceType==='discord')link(actions,'Discord',item.sourceUrl,'前往 Discord');
        rows.append(row);
      }
      if(detailId){
        if(detailOpener)descriptionDialog.opener=detailOpener;
        else closePreviewDetail();
      }
      if(preview){list.append(el('p','正在读取扩展目录…','mm-hub-note'));return;}
      if(!result.items.length)list.append(el('p','没有符合条件的上架项目。','mm-hub-note'));
      const paging=el('div',undefined,'mm-extension-actions'); if(page>1)action(paging,'上一页',()=>{page--;return activate('discover');}); if(result.hasMore)action(paging,'下一页',()=>{page++;return activate('discover');});list.append(paging);
    }
    if(snapshot&&!identity&&snapshot.anonymous){showRows(snapshot.result);return;}
    if(snapshot?.result.items.length)showRows(snapshot.result,true);
    else list.append(el('p','正在读取扩展目录…','mm-hub-note'));
    const request=new AbortController();viewRequest=request;
    try {
      const result=await registry.api(path,{authenticated:'optional',signal:request.signal});
      if(disposed||generation!==serial||active!=='discover')return;
      if(!Array.isArray(result.items))throw Error('Catalog 格式异常。');
      // Only public rows can be reused; signed-in visits always recheck Guild visibility.
      const items=result.items.filter(item=>item.visibility==='public'||!identity&&item.visibility!=='discord_guild'&&item.sourceType==='github');
      publicCatalog={path,base,anonymous:!identity,until:host.performance.now()+centerSnapshotMs,result:{items,hasMore:result.hasMore}};
      showRows(result);
    }catch(error){
      if(!disposed&&generation===serial){
        if(descriptionDialog&&list.contains(descriptionDialog.opener))closePreviewDetail();
        list.replaceChildren(el('p',(query?'搜索失败：':'扩展目录无法连接：')+error.message,'mm-extension-error'));
      }
    }
    finally{if(viewRequest===request)viewRequest=undefined;}
  }
  function submissionForm(item) {
    clearForm();stopViewRequest();
    const generation = ++serial;
    const form=el('form',undefined,'mm-submission-form'); form.dataset.submissionForm='';let choices=null;
    const pageName=item?'编辑投稿':'提交扩展',previousSubtitle=subtitle?.textContent,previousScroll=main.scrollTop;
    form.setAttribute('aria-label',pageName);form.tabIndex=-1;
    const grid=el('div',undefined,'mm-submission-grid');
    function section(title,path) {
      const block=el('section',undefined,'mm-submission-section'),heading=el('h3',title);
      heading.prepend(detailIcon(path));block.append(heading);grid.append(block);return block;
    }
    const origin=section('项目来源','M9 15l6-6M8 10l-3 3a4.24 4.24 0 1 0 6 6l3-3m2-2 3-3a4.24 4.24 0 1 0-6-6l-3 3');
    const profile=section('展示信息','M4 4h16v16H4zM4 9h16M9 9v11');
    const sharing=section('发布范围','M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12ZM15 12a3 3 0 1 0-6 0 3 3 0 1 0 6 0Z');
    const fields={},labels={};
    for(const [name,label,hint] of [
      ['githubUrl','GitHub Repository URL','https://github.com/作者/仓库'],
      ['discordUrl','Discord 原帖链接','粘贴 Discord 消息链接'],
      ['websiteUrl','网站地址','https://'],
      ['name','项目名称','展示名称'],['author','作者','个人或团队'],
      ['description','简介','介绍这个项目的功能和用法'],
      ['icon','图标链接（可选）','粘贴图标地址'],
      ['discordPostUrl','Discord 发布帖（可选）','粘贴 Discord 消息链接']
    ]) {
      const wrap=el('label',label),input=el(name==='description'?'textarea':'input'); input.name=name;
      input.placeholder=hint;input.setAttribute('aria-label',label);
      if(!['description','name','author'].includes(name)){
        input.inputMode='url';input.autocapitalize='none';input.spellcheck=false;
      }
      input.value=name==='description'&&item?.sourceType!=='discord'?'':(item?.[name]||'');
      if(['name','author'].includes(name))input.required=true;
      wrap.append(input);labels[name]=wrap;fields[name]=input;
    }
    const nameError=el('small',undefined,'mm-extension-error');
    nameError.id='mm-submission-name-error';
    nameError.setAttribute('role','alert');
    fields.name.after(nameError);
    fields.name.setAttribute('aria-describedby',nameError.id);
    function checkName() {
      // HTML maxlength counts UTF-16 units and silently clips a paste. Match Registry instead.
      let count=0;
      for(const point of fields.name.value.trim()) if(++count>100)break;
      const message=count>100?'扩展名称最多 100 个字符，请缩短后再提交。':'';
      fields.name.setCustomValidity(message);
      if(message)fields.name.setAttribute('aria-invalid','true');else fields.name.removeAttribute('aria-invalid');
      nameError.hidden=!message;
      if(nameError.textContent!==message)nameError.textContent=message;
      return !message;
    }
    fields.name.addEventListener('input',checkName);
    checkName();
    const descriptionHint=el('small',undefined,'mm-description-hint');descriptionHint.id='mm-description-hint';
    fields.description.rows=4;fields.description.setAttribute('aria-describedby',descriptionHint.id);
    fields.description.after(descriptionHint);
    function updateDescriptionHint(){descriptionHint.textContent=fields.description.value.length+' 字 · 支持换行和空行';}
    fields.description.addEventListener('input',updateDescriptionHint);updateDescriptionHint();
    fields.githubUrl.value=(item?.sourceType==='github'?item.sourceUrl:item?.githubUrl)||'';
    fields.discordUrl.value=(item?.sourceType==='discord'?item.sourceUrl:'')||'';
    fields.discordPostUrl.value=item?.sourceType==='github'?(Object.hasOwn(item,'discordPostUrl')?item.discordPostUrl:item.discordUrl)||'':'';
    fields.githubUrl.type=fields.discordUrl.type=fields.discordPostUrl.type='url';
    const discordWrap=fields.discordUrl.parentElement,discordRow=el('div',undefined,'mm-link-verify-row');discordRow.append(fields.discordUrl);discordWrap.append(discordRow);
    const githubWrap=labels.githubUrl,githubRow=el('div',undefined,'mm-github-inspect-row');
    const githubLabel=el('span');githubLabel.append(githubWrap.firstChild);
    githubRow.append(githubLabel,fields.githubUrl);githubWrap.append(githubRow);
    const detection=el('p','', 'mm-hub-note');
    const aboutHint=el('small','简介来自 GitHub 仓库');
    profile.querySelector('h3').append(aboutHint);
    const githubDescription=el('p','', 'mm-hub-note');
    githubDescription.dataset.githubDescription='';githubDescription.hidden=true;
    detection.dataset.packageDetection='';detection.setAttribute('role','status');
    let previewAbort,inspectedPackage=null,previewSerial=0,submitting=false,save,autoTimer=null,pendingPreview=null,inspectionState='waiting',pastePending=false,previewWantsPrefill=false;
    const pair=(...items)=>{const line=el('div',undefined,'mm-submission-pair');line.append(...items);return line;};
    function selectField(name,label,options,value){
      const wrap=el('label',label),select=el('select');select.name=name;
      for(const [v,t]of options){const o=el('option',t);o.value=v;select.append(o);}
      select.value=value;wrap.append(select);return select;
    }
    const source=selectField('sourceType','来源',[['github','GitHub'],['discord','Discord']],item?.sourceType||'github');
    source.setAttribute('aria-label','来源');
    const type=selectField('type','产品类型',Object.entries(catalogTypes),item?.type||'tavern_extension');
    const distributionWrap=el('label','分发方式','mm-submission-distribution'),distributionField=el('select');
    distributionField.name='distribution';distributionField.disabled=true;distributionField.dataset.distribution='';
    distributionField.setAttribute('aria-label','分发方式（自动检测）');distributionWrap.append(distributionField);
    const platformWrap=el('label','支持平台'),platforms=el('input');platforms.name='platforms';platforms.value=(item?.platforms||[]).join(', ');
    platforms.placeholder='例如 windows, macos';platforms.autocapitalize='none';platforms.spellcheck=false;
    const platformHint=el('small','用逗号分隔 · windows, macos, linux, android, ios, web');
    platformHint.id='mm-platform-hint';platforms.setAttribute('aria-describedby',platformHint.id);
    platformWrap.append(platforms,platformHint);
    origin.append(pair(source.parentElement,type.parentElement),githubWrap,discordWrap,distributionWrap,detection,labels.websiteUrl,platformWrap);
    profile.append(pair(labels.name,labels.author),labels.description,labels.icon,githubDescription);
    function refreshProduct(){
      const distribution=productDistribution(type.value,source.value,inspectedPackage);
      const waiting=source.value==='github'&&type.value==='tavern_extension'&&!inspectedPackage;
      const option=el('option',waiting?({waiting:'由 Registry 检测后确定',pending:'正在检测…',error:'检测失败，请重试'}[inspectionState]):(catalogDistributions[distribution]||''));option.value=waiting?inspectionState:distribution;distributionField.replaceChildren(option);
      refreshSave();
      fields.websiteUrl.required=type.value==='web_tool';fields.websiteUrl.parentElement.hidden=type.value!=='web_tool';
      platformWrap.hidden=type.value==='tavern_extension';
    }
    const saveLabel=host.document.createTextNode(item?'保存修改':'提交扩展');
    function refreshSave(){
      if(!save||save.disabled===submitting)return;
      save.disabled=submitting;
      saveLabel.data=submitting?(item?'保存中…':'提交中…'):(item?'保存修改':'提交扩展');
    }
    function invalidatePreview(){++previewSerial;previewAbort?.abort();if(autoTimer!==null)host.clearTimeout(autoTimer);autoTimer=null;pendingPreview=null;inspectedPackage=null;inspectionState='waiting';detection.textContent='';githubDescription.textContent='';githubDescription.hidden=true;refreshProduct();}
    type.onchange=()=>{invalidatePreview();scheduleInspection();};refreshProduct();
    const visibility=selectField('visibility','可见范围',[['public','所有人'],['discord_guild','仅该 Discord 服务器成员']],item?.visibility==='discord_guild'?'discord_guild':'public');
    const visibilityWrap=visibility.parentElement;
    const guildWrap=el('div',undefined,'mm-visibility-source'),guildLabel=el('label','作为可见范围依据的 Discord 帖子 / 消息链接'),guildSource=el('input'),verifyRow=el('div',undefined,'mm-link-verify-row');
    guildSource.name='visibilitySourceUrl';guildSource.type='url';guildSource.setAttribute('aria-label','作为可见范围依据的 Discord 帖子 / 消息链接');guildSource.value=item?.visibilitySourceUrl||'';
    guildSource.placeholder='粘贴用于验证的消息链接';guildSource.spellcheck=false;guildSource.autocapitalize='none';
    guildLabel.append(verifyRow);verifyRow.append(guildSource);guildWrap.append(guildLabel);
    const verified=el('div',undefined,'mm-guild-verification');verified.setAttribute('role','status');verified.setAttribute('aria-live','polite');guildWrap.append(verified);
    let verifySerial=0;
    const clearVerification=()=>{++verifySerial;verified.replaceChildren();};
    guildSource.addEventListener('input',clearVerification);
    const verificationSource=()=>source.value==='discord'?fields.discordUrl:guildSource;
    const verifyButton=action(verifyRow,'验证',async()=>{
      const input=verificationSource(),url=input.value.trim(),request=++verifySerial;
      if(!url){verified.textContent='请先填写 Discord 原帖链接。';return;}
      verified.textContent='正在验证服务器与成员资格…';
      try {
        const result=await registry.api('/api/discord/verify?url='+encodeURIComponent(url),{authenticated:true});
        if(disposed||generation!==serial||request!==verifySerial||verificationSource()!==input||input.value.trim()!==url)return;
        if(result.member!==true||!result.guild?.name)throw Error('服务器未返回有效验证结果。');
        verified.replaceChildren();const image=icon(verified,result.guild.iconUrl,'服务器头像');if(!result.guild.iconUrl)image.textContent=result.guild.name.slice(0,1);
        const copy=el('div');copy.append(el('strong',result.guild.name),el('p','成员资格已验证 · '+(source.value==='discord'||visibility.value==='discord_guild'?'保存后仅该服务器成员可见。':'当前仍为所有人可见。'),'mm-hub-note'),el('small','仅验证服务器与成员资格，不验证帖子内容；保存时会再次校验。'));verified.append(copy);
      }catch(error){if(!disposed&&generation===serial&&request===verifySerial)verified.textContent='验证失败：'+error.message;}
    },'discord:verify');
    const visibilityNote=el('p','', 'mm-hub-note');
    sharing.classList.add('mm-submission-sharing');
    sharing.append(labels.discordPostUrl,visibilityWrap,guildWrap,visibilityNote);
    function refreshVisibility() {
      const github=source.value==='github',restricted=github&&visibility.value==='discord_guild';
      for(const key of ['githubUrl','discordPostUrl','discordUrl']){
        const shown=key==='discordUrl'?!github:github;
        fields[key].closest('label').hidden=!shown;fields[key].disabled=!shown;
      }
      fields.githubUrl.required=github;fields.discordUrl.required=!github;
      fields.description.closest('label').hidden=github;fields.description.disabled=github;fields.description.required=!github;
      visibilityWrap.hidden=!github;visibility.disabled=!github;choices?.refresh();
      guildWrap.hidden=!restricted;guildSource.required=restricted;guildSource.disabled=!restricted;
      if(restricted&&!guildSource.value.trim())guildSource.value=fields.discordPostUrl.value.trim();
      (github?verifyRow:discordRow).append(verifyButton);(github?guildWrap:discordWrap).append(verified);
      aboutHint.hidden=!github;
      visibilityNote.textContent=!github ? '🔒 Discord 来源项目仅对原帖所在服务器成员显示。保存时会验证成员资格，不验证作者身份或帖子内容。' : restricted ? '仅验证链接所属服务器的成员可见。保存时会核对你的成员资格，不会读取消息内容。' : '发布帖会显示在项目详情中，不影响可见范围。';
    }
    fields.discordUrl.addEventListener('input',clearVerification);
    visibility.onchange=()=>{clearVerification();refreshVisibility();};source.onchange=()=>{clearVerification();invalidatePreview();refreshVisibility();scheduleInspection();};refreshVisibility();
    const validRepository=()=>{try{const u=new URL(fields.githubUrl.value.trim());return u.protocol==='https:'&&u.hostname==='github.com'&&!u.port&&!u.username&&!u.password&&!u.search&&!u.hash&&/^\/[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]+\/?$/.test(u.pathname);}catch{return false;}};
    function scheduleInspection(){if(autoTimer!==null)host.clearTimeout(autoTimer);autoTimer=host.setTimeout(()=>{autoTimer=null;if(!disposed&&generation===serial&&form.isConnected)void inspectGithub(false);},0);}
    fields.githubUrl.addEventListener('input',invalidatePreview);
    fields.githubUrl.addEventListener('paste',()=>{pastePending=true;scheduleInspection();});
    // Paste's input event runs after paste; defer scheduling until that input has landed.
    fields.githubUrl.addEventListener('input',event=>{if(pastePending||event.inputType==='insertFromPaste'){pastePending=false;scheduleInspection();}});
    fields.githubUrl.addEventListener('blur',()=>void inspectGithub(false));
    async function inspectGithub(manual){
      if(disposed||generation!==serial||source.value!=='github')return;
      if(!validRepository()){if(manual)detection.textContent='请填写完整的公开 GitHub 仓库地址。';return;}
      if(pendingPreview){previewWantsPrefill||=manual;return pendingPreview;}
      if(!manual&&inspectedPackage)return;
      previewWantsPrefill=manual;
      previewAbort?.abort();
      previewAbort=new AbortController();
      const {signal}=previewAbort;
      const sourceUrl=fields.githubUrl.value.trim(),request=++previewSerial,declaredType=type.value;
      const before=Object.fromEntries(['name','author','icon'].map(key=>[key,fields[key].value]));
      inspectedPackage=null;inspectionState='pending';refreshProduct();detection.textContent='正在检测 GitHub Package / Release…';
      const current=()=>!disposed&&generation===serial&&request===previewSerial&&source.value==='github'&&type.value===declaredType&&fields.githubUrl.value.trim()===sourceUrl;
      const task=(async()=>{try{
        const result=await registry.api('/api/github/preview?url='+encodeURIComponent(sourceUrl),{authenticated:true,signal});
        if(!current())return;
        inspectedPackage=result;inspectionState='waiting';refreshProduct();
        detection.textContent=result.compatibility==='installable'?'已检测到标准 Hub 可安装扩展包。':'未检测到 Hub 安装包，将作为 GitHub 外部发布项目收录。';
        const showAbout=value=>{
          if(!current())return;
          githubDescription.textContent=(value??'仓库简介暂不可读。')||emptyRepositoryAbout;
          githubDescription.hidden=false;
        };
        if(typeof result.repositoryDescription==='string')showAbout(result.repositoryDescription);
        else void projectInfo.readAbout(sourceUrl,signal).then(showAbout);
        if(previewWantsPrefill){const m=result.manifest||result.github?.manifest;if(!m){report('展示信息请手动填写。');return;}
          for(const key of ['name','author'])if(typeof m[key]==='string'&&fields[key].value===before[key])fields[key].value=m[key];if(m.iconUrl&&fields.icon.value===before.icon)fields.icon.value=m.iconUrl;
          checkName();
          report('已预填，请确认展示信息后提交。读取仓库不会自动创建投稿。');}
      }catch(error){if(current()){inspectionState='error';refreshProduct();detection.textContent='GitHub 检测失败：'+error.message+'。可点击读取 GitHub 资料重试。';}}
      finally{if(current())pendingPreview=null;}})();pendingPreview=task;await task;
    }
    action(githubRow,'读取 GitHub 资料',()=>inspectGithub(true),'github:inspect');
    const footer=el('footer');
    async function returnToList(){
      const ready=activate('mine'),request=serial;
      await ready;
      if(disposed||!visible||request!==serial||active!=='mine')return;
      const button=item?[...content.querySelectorAll('[data-action]')].find(b=>b.dataset.action===item.id+':edit'):content.querySelector('.mm-mine-submit');
      main.scrollTop=previousScroll;
      button?.focus({preventScroll:true});
    }
    const cancel=action(footer,'取消',returnToList);
    cancel.prepend(detailIcon('M6 6l12 12M6 18 18 6'));
    save=el('button');save.type='submit';
    save.append(detailIcon(item?'M4 12l5 5L20 6':'M12 16V3M6 9l6-6 6 6M4 15v5h16v-5'),saveLabel);
    footer.append(save);
    if(item?.sourceType==='github'&&typeof item.github?.repositoryDescription==='string'){
      githubDescription.textContent=item.github.repositoryDescription||emptyRepositoryAbout;
      githubDescription.hidden=false;
    }
    form.onsubmit=async event=>{
      event.preventDefault();if(save.disabled||submitting||disposed||generation!==serial)return;
      if(!checkName()){fields.name.reportValidity();return;}
      submitting=true;refreshSave();report('');
      try {
        if(!['github','discord'].includes(source.value)||!productDistribution(type.value,source.value))throw Error('产品类型、来源与分发方式不兼容。');
        const payload={sourceType:source.value,visibility:source.value==='discord'?'discord_guild':visibility.value,type:type.value,platforms:platforms.value.split(',').map(x=>x.trim()).filter(Boolean)};
        for(const [key,input]of Object.entries(fields))if(!input.disabled&&!['githubUrl','discordUrl','discordPostUrl'].includes(key))payload[key]=input.value.trim();
        payload.sourceUrl=(source.value==='github'?fields.githubUrl:fields.discordUrl).value.trim();
        if(source.value==='github')payload.discordPostUrl=fields.discordPostUrl.value.trim();
        if(payload.visibility==='discord_guild')payload.visibilitySourceUrl=source.value==='discord'?payload.sourceUrl:guildSource.value.trim();
        await registry.api('/api/submissions'+(item?'/'+encodeURIComponent(item.id):''),{method:item?'PATCH':'POST',body:payload,authenticated:true});
        clearOnlineSnapshots();
        if(disposed||generation!==serial)return;await activate('mine');report('投稿已保存。默认上架不代表官方审核或作者认证。');
      }catch(e){if(!disposed&&generation===serial)report(e.message,true);}finally{submitting=false;refreshSave();}
    };
    // Keep the real form controls and a single scroll area. The local action
    // capsule replaces the tab bar while the center is on this subpage.
    if(subtitle)subtitle.textContent='我的 · '+pageName;
    if(panelFooter)panelFooter.hidden=true;
    const scroll=el('div',undefined,'mm-center-main');
    scroll.append(grid);form.append(scroll,notice);
    body.replaceChild(form,main);
    mountHubCapsule(form,footer);
    choices=createSubmissionSelects({host,form});for(const select of [source,type,visibility])choices.add(select);
    form.focus({preventScroll:true});
    backForm=()=>{
      if(choices.back())return true;
      if(!panelFooter)return false;
      void returnToList();return true;
    };
    clearForm=()=>{
      ++previewSerial;previewAbort?.abort();if(autoTimer!==null)host.clearTimeout(autoTimer);
      choices.dispose();backForm=()=>false;clearForm=()=>{};
      if(subtitle)subtitle.textContent=previousSubtitle;
      if(panelFooter)panelFooter.hidden=false;
      body.replaceChild(main,form);notice.classList.remove('mm-extension-error');main.prepend(notice);
    };
  }
  function mineEmpty(heading,description) {
    const empty=el('div',undefined,'mm-mine-empty');
    empty.append(detailIcon('M4 5h6l2 2h8a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z M8 13h8 M12 10v6'),el('strong',heading));
    if(description){
      const hint=el('p',undefined,'mm-hub-note');
      for(const line of description)hint.append(el('span',line));
      empty.append(hint);
    }
    content.append(empty);
  }
  async function renderMine() {
    const generation=++serial;content.replaceChildren();
    const identity=registry.getIdentity();if(generation!==serial)return;
    if(!identity){mineEmpty('我的投稿',['使用右上角 Discord 登录入口后，','即可提交和管理你的扩展。']);return;}
    const canSubmit=identity.canSubmit!==false;
    const toolbar=el('div',undefined,'mm-mine-toolbar'),heading=el('h3','我的投稿');
    toolbar.append(heading);content.append(toolbar);
    if(canSubmit){
      const submit=action(toolbar,'提交扩展',()=>submissionForm());
      submit.classList.add('mm-mine-submit');submit.prepend(detailIcon('M12 5v14M5 12h14'));
    }else content.append(el('p','此 Discord 身份的投稿权限已暂停。','mm-hub-note'));

    function submissionRow(item,index,items,artwork) {
      const row=el('article',undefined,'mm-catalog-row mm-mine-row');
      const repo=item.sourceType==='github'&&item.extensionId?repository(item.sourceUrl)?.toLowerCase()||'':'';
      const native=nativeStatusBadge(item.extensionId,repo);
      // Only a verified local ID + repository pair can supply installed artwork.
      if(artwork)row.append(artwork);
      else{
        const art=native.dataset.nativeState!=='unknown'&&panelIcon?.(item.extensionId);
        const local=embeddedIcon(art)||safeURL(art);
        icon(row,local||item.github?.manifest?.iconUrl||item.icon,'','◇',!!local).setAttribute('aria-hidden','true');
      }
      const copy=el('div',undefined,'mm-mine-copy'),title=el('div',undefined,'mm-mine-heading');
      const listed=item.status==='listed',moderated=item.moderation&&item.moderation!=='visible';
      const listing=listed?'已上架':'已下架';
      const state=el('span',moderated?(item.moderation==='hidden'?'已隐藏':'待确认'):listing,'mm-mine-state');
      state.dataset.state=moderated?'moderated':item.status;
      title.append(el('strong',item.name),state);
      const source=item.sourceType==='discord'?'Discord':'GitHub';
      const visibility=item.visibility==='discord_guild'?'仅该 Discord 服务器成员可见':'所有人可见';
      copy.append(title,el('small',[item.author,source,visibility].filter(Boolean).join(' · '),'mm-catalog-row-summary'));
      row.append(copy,native);
      if(canSubmit){
        const actions=el('div',undefined,'mm-mine-actions');
        const edit=action(actions,'编辑',()=>submissionForm(item),item.id+':edit');
        edit.prepend(detailIcon('M4 16.5 16.5 4a2.5 2.5 0 0 1 3.5 3.5L7.5 20 3 21zM14 6.5l3.5 3.5'));
        edit.setAttribute('aria-label','编辑 '+item.name);
        if(!moderated)addListingAction(actions,row,index,items);
        row.append(actions);
      }
      if(moderated){
        const note=el('details',undefined,'mm-mine-moderation');
        note.append(el('summary',item.moderation==='hidden'?'管理员已隐藏':'管理状态待确认'));
        if(item.moderationReason)note.append(el('p',item.moderationReason));
        note.append(el('small','投稿状态：'+listing+' · 管理状态代码：'+item.moderation));row.append(note);
      }
      return row;
    }
    function addListingAction(actions,row,index,items) {
      const item=items[index],listed=item.status==='listed';
      const label=listed?'下架':'重新上架';
      const toggle=action(actions,label,async()=>{
        const status=listed?'unlisted':'listed';
        const change={finish};
        listingChanges.set(item.id,change);
        const url='/api/submissions/'+encodeURIComponent(item.id)+'/status';
        let saved,error;
        try{saved=await registry.api(url,{method:'POST',authenticated:true,body:{status}});}
        catch(e){error=e||Error('操作失败。');}
        // The account may have changed while the request was in flight.
        if(disposed||listingChanges.get(item.id)!==change)return;
        listingChanges.delete(item.id);
        if(!error)publicCatalog=undefined;
        change.finish(saved,error);
      },item.id+':status');
      toggle.classList.add('mm-mine-toggle');toggle.setAttribute('aria-label',label+' '+item.name);
      function finish(saved,error) {
        const confirmed=saved?.id===item.id&&['listed','unlisted'].includes(saved.status)&&saved.name&&saved.sourceType;
        // An open form keeps its own draft. Only patch the original snapshot
        // if it still exists; a late response must never navigate the user.
        if(generation!==serial){
          if(ownSubmissions?.result.items===items){
            if(confirmed)items[index]=saved;
            else if(!error)ownSubmissions=undefined;
          }
          return;
        }
        toggle.disabled=false;
        row.querySelector('.mm-mine-error')?.remove();
        if(error){
          const message=el('p',error.message||'操作失败。','mm-mine-error mm-extension-error');
          message.setAttribute('role','alert');row.append(message);return;
        }
        // Registry returns one private entry. Keep the rest of the list
        // and the original snapshot lifetime intact.
        if(!confirmed){
          ownSubmissions=undefined;void activate('mine');return;
        }
        items[index]=saved;
        const sameArt=saved.extensionId===item.extensionId&&saved.sourceType===item.sourceType&&saved.sourceUrl===item.sourceUrl&&
          (saved.github?.manifest?.iconUrl||saved.icon)===(item.github?.manifest?.iconUrl||item.icon);
        const next=submissionRow(saved,index,items,sameArt&&row.querySelector('.mm-extension-icon'));
        const focused=row.contains(doc.activeElement);
        row.replaceWith(next);
        if(focused)(next.querySelector('.mm-mine-toggle')||next.querySelector('button'))?.focus({preventScroll:true});
      }
      // Returning to this list reuses a pending change for this entry only.
      const pending=listingChanges.get(item.id);
      if(pending){pending.finish=finish;toggle.disabled=true;}
    }
    function showSubmissions(result) {
      const {items}=result;
      if(!items.length){mineEmpty('你还没有投稿。');return;}
      heading.append(el('span',String(items.length)));
      const rows=el('div',undefined,'mm-catalog-rows mm-mine-rows');
      items.forEach((item,index)=>rows.append(submissionRow(item,index,items)));
      content.append(rows);
    }
    const base=registry.getBase();
    if(ownSubmissions?.identity===identity&&ownSubmissions.base===base&&ownSubmissions.until>host.performance.now()){
      showSubmissions(ownSubmissions.result);return;
    }
    const request=new AbortController();viewRequest=request;
    try {
      const result=await registry.api('/api/submissions',{authenticated:true,signal:request.signal});
      if(disposed||generation!==serial||active!=='mine')return;
      if(!Array.isArray(result.items))throw Error('我的投稿格式异常。');
      ownSubmissions={identity,base,until:host.performance.now()+centerSnapshotMs,result};
      showSubmissions(result);
    }catch(error){if(disposed||generation!==serial||active!=='mine')return;report('我的投稿无法读取：'+error.message);if(!registry.getIdentity())void activate('mine');}
    finally{if(viewRequest===request)viewRequest=undefined;}
  }
  function closeAuthDialog(restoreFocus=true) {
    if(!authDialog)return false;
    const {dialog,opener,controller,closeTimer,copyTimer}=authDialog;
    authDialog=null;syncPackagePresentation();
    host.clearTimeout(closeTimer);host.clearTimeout(copyTimer);
    controller.abort();dialog.close();dialog.remove();
    if(restoreFocus&&opener.isConnected)opener.focus({preventScroll:true});
    return true;
  }
  function openAuthDialog(opener, method, openInBrowser) {
    const scan = method === 'qr', external = method === 'browser';
    const manualInstructions='点击下方链接复制，在你想用的浏览器中打开。完成 Discord 授权后，请切回 Hub。';
    const initialInstructions=scan?'用手机相机扫码，在 Discord 官方页面点「授权」。':
      external?'在默认浏览器完成 Discord 授权后，请切回 Hub。':manualInstructions;
    const dialog=el('dialog',undefined,'mm-description-dialog mm-auth-dialog');
    dialog.dataset.authMethod=method;
    const title=el('h2',scan?'Discord 扫码登录':external?'在默认浏览器中授权':'Discord 授权链接');
    const content=el('div',undefined,'mm-auth-content'),instructions=el('p',initialInstructions);
    const frame=el('div',undefined,'mm-auth-frame'),status=el('p',undefined,'mm-auth-status');
    const footer=el('footer'),cancel=el('button','取消'),retry=el('button',scan?'重新扫码':'重新获取链接');
    const controller=new AbortController();
    title.id='mm-auth-dialog-title';dialog.setAttribute('aria-labelledby',title.id);
    status.setAttribute('role','status');content.append(instructions,frame,status);
    cancel.type='button';cancel.autofocus=true;cancel.onclick=()=>closeAuthDialog();
    retry.type='button';retry.hidden=true;retry.onclick=()=>{cancel.focus({preventScroll:true});void run();};
    dialog.addEventListener('cancel',event=>{event.preventDefault();closeAuthDialog();});
    footer.append(cancel,retry);dialog.append(title,content);mountHubCapsule(dialog,footer);
    (progressContainer||body).append(dialog);
    previewController?.abort();
    const attempt=authDialog={dialog,opener,controller,closeTimer:null,copyTimer:null};syncPackagePresentation();
    let authorizationUrl;
    function setState(state,message){
      dialog.dataset.authState=state;status.textContent=message;
    }
    function showLink(url) {
      const row=el('div',undefined,'mm-auth-copy');
      const copy=el('button',undefined,'mm-auth-copy-link'),field=el('input');
      const toast=el('div',undefined,'mm-auth-copy-toast'),feedback=el('p',undefined,'mm-auth-copy-feedback');
      copy.type='button';copy.setAttribute('aria-label','点击复制授权链接');
      copy.append(el('span',url));
      field.type='text';field.readOnly=true;field.value=url;field.setAttribute('aria-label','一次性授权链接');
      field.spellcheck=false;field.autocapitalize='off';field.hidden=true;
      toast.setAttribute('role','status');feedback.setAttribute('role','status');
      let copying=false;
      copy.onclick=async()=>{
        if(copying)return;
        copying=true;
        host.clearTimeout(attempt.copyTimer);
        try {
          await host.navigator.clipboard.writeText(url);
          if(authDialog!==attempt||!row.isConnected)return;
          toast.replaceChildren(el('span','已复制'));
          attempt.copyTimer=host.setTimeout(()=>{toast.textContent='';},2100);
        }catch(_){
          if(authDialog!==attempt||!row.isConnected)return;
          toast.textContent='';copy.hidden=true;field.hidden=false;
          field.focus({preventScroll:true});field.select();
          feedback.textContent='链接已选中，请手动复制。';
        }finally{copying=false;}
      };
      row.append(copy,field,toast);frame.replaceChildren(row,feedback);
    }
    async function run(){
      authorizationUrl=undefined;
      instructions.textContent=initialInstructions;
      frame.replaceChildren();retry.hidden=true;cancel.textContent='取消';
      setState('loading',scan?'正在生成二维码…':'正在准备授权链接…');
      try {
        await registry.login({signal:controller.signal,onAuthorizationUrl(url){
          authorizationUrl=url;
          setState('waiting','等待授权 · 完成后自动登录');
          if(scan){
            const code=hubQRCode(0,'M');code.addData(url);code.make();
            const image=el('img',undefined,'mm-auth-qr-image');
            image.alt='Discord 登录二维码';image.src=code.createDataURL(6);
            frame.replaceChildren(image);
          }else if(external){
            void (async()=>{
              try{await openInBrowser(url);}
              catch(_){
                if(authDialog!==attempt||authorizationUrl!==url||dialog.dataset.authState!=='waiting')return;
                instructions.textContent='默认浏览器未能打开。'+manualInstructions;
                showLink(url);
              }
            })();
          }else showLink(url);
        }});
        if(authDialog!==attempt)return;
        host.clearTimeout(attempt.copyTimer);
        const mark=el('span','✓','mm-auth-mark');mark.setAttribute('aria-hidden','true');frame.replaceChildren(mark);
        setState('success','Discord 已登录');
        const finish=async()=>{
          if(authDialog!==attempt)return;
          closeAuthDialog(false);
          if(!registry.subscribe)await activate();
          account.querySelector('[data-action="registry:logout"]')?.focus({preventScroll:true});
        };
        if(host.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches)await finish();
        else attempt.closeTimer=host.setTimeout(()=>{void finish();},360);
      }catch(error){
        if(authDialog!==attempt)return;
        host.clearTimeout(attempt.copyTimer);
        frame.replaceChildren();setState('error',error.message||'Discord 登录失败，请重试。');
        cancel.textContent='关闭';retry.hidden=false;
      }
    }
    dialog.showModal();void run();
  }
  function renderLoginButton() {
    const group=el('div',undefined,'mm-auth-login'),trigger=el('button','Discord 登录','mm-auth-trigger');
    const menu=el('div',undefined,'mm-auth-menu');
    let tabTimer;
    trigger.type='button';trigger.dataset.action='registry:login';trigger.disabled=windowLoginPending;
    trigger.setAttribute('aria-expanded','false');trigger.setAttribute('aria-controls','mm-auth-methods');
    menu.id='mm-auth-methods';menu.inert=true;menu.setAttribute('aria-hidden','true');
    const close=(restoreFocus=false)=>{
      if(trigger.getAttribute('aria-expanded')==='false')return false;
      trigger.setAttribute('aria-expanded','false');
      doc.removeEventListener('pointerdown',outside,true);host.clearTimeout(tabTimer);
      closeLoginMenu=()=>false;
      if(restoreFocus)trigger.focus({preventScroll:true});
      menu.inert=true;menu.setAttribute('aria-hidden','true');
      return true;
    };
    const outside=event=>{if(!group.contains(event.target))close();};
    // In Safari a pointer press can focus the parent panel before the option's click.
    // Handle outside presses by target and wait for Tab's default focus move separately.
    const handleTab=event=>{
      if(event.key!=='Tab')return;
      host.clearTimeout(tabTimer);
      tabTimer=host.setTimeout(()=>{if(!group.contains(doc.activeElement))close();},0);
    };
    group.addEventListener('keydown',handleTab);
    disposeLoginButton=()=>{
      close();host.clearTimeout(tabTimer);
      group.removeEventListener('keydown',handleTab);
    };
    const tauriCore=host.__TAURI__?.core;
    const openInBrowser=host.__TAURITAVERN_HOST__ && typeof host.__TAURI_INTERNALS__?.invoke==='function' && typeof tauriCore?.invoke==='function'
      ? url=>tauriCore.invoke('plugin:opener|open_url',{url}) : null;
    const primary=openInBrowser ? action(menu,'在默认浏览器中授权',()=>{
      close(true);openAuthDialog(trigger,'browser',openInBrowser);
    },'registry:login-browser') : action(menu,'授权窗口登录',async()=>{
      close(true);windowLoginPending=true;trigger.disabled=true;
      try{await registry.login();if(!registry.subscribe)await activate();}
      finally{windowLoginPending=false;const current=account.querySelector('[data-action="registry:login"]');if(current)current.disabled=false;}
    },'registry:login-window');
    const manual=action(menu,'授权链接',()=>{close(true);openAuthDialog(trigger,'link');},'registry:login-link');
    const qr=action(menu,'扫码登录',()=>{close(true);openAuthDialog(trigger,'qr');},'registry:login-qr');
    if(openInBrowser)primary.setAttribute('aria-haspopup','dialog');
    manual.setAttribute('aria-haspopup','dialog');
    qr.setAttribute('aria-haspopup','dialog');
    trigger.onclick=()=>{
      if(close())return;
      menu.inert=false;menu.removeAttribute('aria-hidden');trigger.setAttribute('aria-expanded','true');closeLoginMenu=close;
      doc.addEventListener('pointerdown',outside,true);primary.focus({preventScroll:true});
    };
    group.append(trigger,menu);account.append(group);
  }
  function renderAccount() {
    if(disposed)return;
    // Reading an expired session may synchronously notify subscribers.
    const identity=registry.getIdentity();
    disposeLoginButton();disposeLoginButton=()=>{};
    account.replaceChildren(); account.dataset.authenticated=String(!!identity);
    if(!identity){renderLoginButton();return;}
    const profile=el('div',undefined,'mm-submit-profile');icon(profile,identity.profile?.avatarUrl);
    const copy=el('div',undefined,'mm-account-copy');copy.append(el('strong',identity.profile?.displayName||'Discord'));
    const status=el('span',identity.banned===true?HUB_COPY.account.restricted:identity.isAdmin===true?HUB_COPY.account.admin:HUB_COPY.account.regular);status.dataset.accountStatus='';copy.append(status);profile.append(copy);account.append(profile);
    action(account,'退出',async()=>{await registry.logout();renderAccount();if(!registry.subscribe)await activate();},'registry:logout');
  }
  async function activate(tab=active) {
    if(disposed)return;
    const enteringInstalled=tab==='installed'&&(!visible||active!==tab);
    previewController?.abort();
    closeLoginMenu();closeDescription(false);visible=true;stopViewRequest();clearForm();active=tab;
    if(subtitle)subtitle.textContent=active==='mine'?'发布与管理':defaultSubtitle;
    syncPackagePresentation();
    if(!installationPhase)report('');
    const generation=serial;
    if(registry.subscribe)registry.getIdentity();else renderAccount();
    if(generation!==serial)return; // Expiry notification can activate the tab synchronously.
    for(const[id,b]of tabButtons){b.setAttribute('aria-selected',String(id===active));if(id===active)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');}
    capsuleNavigation?.reveal(tabButtons.get(active));
    // A check or save result must not move the row while its animation is running.
    if(active==='installed'){
      main.append(notice);
      if(enteringInstalled)content.replaceChildren(el('p','正在读取已安装扩展…','mm-hub-note'));
    }else main.prepend(notice);
    try{if(active==='installed')await renderInstalled();else if(active==='mine')await renderMine();else await renderDiscover();}catch(e){report(e.message);}
  }
  async function locatePackage({tab = 'discover', id, catalogId, repository} = {}) {
    await activate(tab);
    if (disposed || !visible || active !== tab) return;
    const row = [...content.querySelectorAll('[data-extension-id],[data-catalog-id]')].find(row =>
      id && row.dataset.extensionId === id || catalogId && row.dataset.catalogId === catalogId);
    const input = !row && repository && tab==='discover' ? content.querySelector('.mm-catalog-search input') : null;
    if (input) {input.value=repository;input.dispatchEvent(new host.Event('input'));}
    (row || input)?.scrollIntoView?.({block:'nearest'});
    (row?.querySelector('.mm-catalog-row-open') || input || tabButtons.get(tab))?.focus({preventScroll:true});
  }
  doc.addEventListener('visibilitychange', syncPackagePresentation);
  const stopWatchingHostSave = watchHostSave?.(() => {
    if (!visible || active!=='installed' || !awaitingHostSave.some(id=>!changing(id) && ongoingInstall?.id!==id) || viewRequest&&installedVerification===viewRequest) return;
    for (const id of awaitingHostSave) if(!changing(id) && ongoingInstall?.id!==id) triedSaveRecovery.add(id);
    awaitingHostSave=[];
    void renderInstalled({verifySaved:true});
  });
  renderAccount();
  return {activate,locatePackage,report,leave,back(){if(disposed||!visible)return false;if(notes.close()||closeAuthDialog()||closeLoginMenu(true))return true;if(descriptionDialog){closeDescription();return true;}return backForm();},enter(){if(!visible)void activate();},refresh(){if(active==='installed')void renderInstalled();else if(active==='mine')refreshNativeStatuses();},dispose(){leave();disposed=true;listingChanges.clear();stopWatchingHostSave?.();doc.removeEventListener('visibilitychange',syncPackagePresentation);disposeLoginButton();for(const state of updateChecks.values()){state.controller.abort();host.clearTimeout(state.timer);}updateChecks.clear();for(const state of updateActivity.values()){state.controller.abort();host.clearInterval(state.timer);host.clearTimeout(state.expiry);}updateActivity.clear();installController?.abort();installProgress.remove();if(speedTimer!==null)host.clearInterval(speedTimer);speedTimer=null;clearForm();++serial;unsubscribe?.();registry.dispose();packages?.dispose();capsuleNavigation?.dispose();tabs.remove();main.remove();checkAnnouncement.remove();account.replaceChildren();if(!accountContainer)account.remove();body.classList.remove('mm-center-layout');},getActive:()=>active};
}
