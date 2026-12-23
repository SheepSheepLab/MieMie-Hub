import {mountMieMieAbout} from '../about/page.js';
import {HUB_COPY} from './ui-copy.js';
import {HUB_PRODUCT} from './product-identity.js';
import {DOCK_HOLD_MS, ORB_MIN_PERCENT, ORB_MAX_PERCENT} from './hub-root.js';
import {createHoneycombLauncher} from './honeycomb-launcher.js';
import {createSidebarLauncher, createSidebarWaves} from './sidebar-launcher.js';
import {createSurfaceController} from './surface-controller.js';
import {presetNotificationSourceId} from './notification-view.js';
import {mountHubCapsule} from './hub-capsule.js';
import {HUB_REPOSITORY} from './hub-update-check.js';
import {createHubProjectInfo, projectRelease} from './project-info.js';
import {createReleaseNotesView} from './release-notes.js';
export function createHubUI(host, shell, assets, runtime, localSources, hubVersion, selfUpdater, ecosystemOptions) {
  const doc = host.document, orb = shell.orb, icons = assets.icons;
  const extensionPanels = new Map(), messages = new Map();
  const root = doc.createElement('div'); root.id = 'meeme-combined-menu';
  const style = doc.createElement('style'); style.textContent = assets.menuStyles + '\n' + assets.hubStyles;
  root.appendChild(style); shell.root.appendChild(root);
  const honeycomb = createHoneycombLauncher({host, root, shell, title: HUB_PRODUCT.name + ' 应用'});
  const sidebarMode=()=>shell.getOrbAppearance().sidebar===true;
  const sidebar = createSidebarLauncher({host,shell,onOpen:()=>go('menu'),onClose:()=>go('closed'),onGeometryChange:()=>place()});
  const activeLauncher=()=>sidebarMode()?sidebar:honeycomb;
  const originLauncher=origin=>origin?.source==='sidebar'?sidebar:honeycomb;
  const launcher={
    open:options=>activeLauncher().open(options),close:()=>activeLauncher().close(),settle:open=>activeLauncher().settle(open),
    capture(id,source){return source==='sidebar'?{...sidebar.capture(id),source}:sidebarMode()?null:honeycomb.capture(id);},
    resume:origin=>activeLauncher().resume(origin),suspend:origin=>activeLauncher().suspend(origin),
    highlight:(origin,options)=>originLauncher(origin).highlight?.(origin,options),
    originRect:origin=>originLauncher(origin).originRect(origin),originElement:origin=>originLauncher(origin).originElement(origin),
    menuIsModal:()=>!sidebarMode(),isHidden:()=>sidebarMode()?sidebar.isHidden():root.hidden,
    contains:node=>sidebarMode()&&sidebar.contains(node),closedFocus:()=>sidebarMode()?sidebar.handle:orb,
    returnToMenu:origin=>!sidebarMode()||(origin?.source==='sidebar'&&!!sidebar.originElement(origin)),
    shouldOpenFor:origin=>!sidebarMode()||origin?.source==='sidebar',
    allowClosedFocus:node=>!sidebarMode()||sidebar.contains(node),
    freeze:(origin,returning)=>{if(sidebarMode())sidebar.suspend(origin,returning);},
    dispose(){honeycomb.dispose();sidebar.dispose();},
  };
  let disposed = false, lastError = '';
  let surface, backRecovery = null, escapeOwned = false, nativeModalEscape = false;
  // Private preference facade only; Surface owns the sole Native capability Map.
  const nativeEntries={error:id=>surface.entryError(id),blocked:id=>surface.releaseBlocked(id),retry:id=>surface.retryRelease(id),enabled:id=>surface.entryEnabled(id),mounted:id=>surface.entryMounted(id),set:(id,value)=>surface.setEntry(id,value),forget:id=>surface.forgetEntry(id),sync:()=>surface.syncEntries()};
  let menuButtons = [], sidebarButtons = new Map();
  function makePanel(title, subtitle) {
    const panel = doc.createElement('section'); panel.className = 'mm-hub-panel'; panel.hidden = true; panel.inert = true; panel.tabIndex = -1;
    panel.setAttribute('aria-label', title);
    const header = doc.createElement('header'); header.className = 'mm-hub-header';
    const img = doc.createElement('img'); img.src = icons.home; img.alt = '';
    const text = doc.createElement('div'), heading = doc.createElement('strong'), sub = doc.createElement('small');
    heading.textContent = title; sub.textContent = subtitle; text.append(heading, sub); header.append(img, text);
    const body = doc.createElement('div'); body.className = 'mm-hub-body';
    const footer = doc.createElement('footer');
    const back = doc.createElement('button');
    back.type = 'button'; back.className = 'mm-return'; back.textContent = HUB_COPY.back;
    back.onclick = () => requestBack('back-button', () => panel.dataset.hubPanel === 'settings' ? returnSettings() : go('menu'));
    footer.append(back);
    panel.append(header, body);
    const capsule = mountHubCapsule(panel, footer);
    shell.root.appendChild(panel);
    return {panel, body, heading, header, footer, capsule, subtitle:sub};
  }
  const message = makePanel('扩展消息', HUB_PRODUCT.englishName + ' Extension');
  // Core panels have no Extension registration, Manifest or lifecycle.
  const center = makePanel(HUB_PRODUCT.name + ' · '+HUB_COPY.extensionCenter, '发现更多工具');
  const manager = {panel: center.panel, body: center.body};
  const settings = makePanel(HUB_PRODUCT.name + ' · '+HUB_COPY.settings, '外观与更新');
  message.panel.dataset.hubPanel = 'message';
  center.panel.dataset.hubPanel = 'extension-center'; settings.panel.dataset.hubPanel = 'settings';
  const aboutPages = [center,settings].map(({panel,header,heading}) =>
    mountMieMieAbout({panel,heading,image:header.querySelector('img')}));
  const panels = new Set([manager.panel, message.panel, center.panel, settings.panel]);

  const account = doc.createElement('div'); account.className = 'mm-header-account'; center.header.append(account);
  const panelIcon = id => extensionPanels.get('panel:' + id)?.icon;
  const projectInfo=ecosystemOptions?.projectInfo ?? createHubProjectInfo(host);
  const hubNotes=createReleaseNotesView(host,settings.panel,projectInfo);
  const ecosystem = createExtensionCenter({host, projectInfo, body: center.body, subtitle:center.subtitle, accountContainer: account, progressContainer: center.panel, footer: center.footer, capsule: center.capsule, runtime, nativeEntries, sources: localSources, ...ecosystemOptions, panelIcon, refreshLaunchers: renderMenu, onLocatePackage: locatePackage});

  const settingElement = (tag,className,text) => {
    const node = doc.createElement(tag);
    if(className)node.className=className;
    if(text)node.textContent=text;
    return node;
  };
  function settingCard(title,detail) {
    const card=settingElement('section','mm-settings-card'), heading=settingElement('header','mm-settings-card-heading');
    heading.append(settingElement('h2','',title),settingElement('small','',detail));
    card.append(heading);settings.body.append(card);
    return card;
  }
  settings.body.classList.add('mm-settings-body');
  const dockCard=settingCard('悬浮球','外观与手势');
  const sizeRow=settingElement('div','mm-dock-size'), sizeFields=settingElement('div','mm-dock-size-fields');
  const sizeHeading=settingElement('div','mm-dock-size-heading'), sizeLabel=settingElement('label','','悬浮球大小');
  const sizeValue=settingElement('span','mm-dock-size-value'), sizeInput=settingElement('input','mm-dock-size-input');
  sizeInput.id='mm-dock-size-input';sizeInput.type='range';sizeInput.min=String(ORB_MIN_PERCENT);sizeInput.max=String(ORB_MAX_PERCENT);sizeInput.step='1';
  sizeInput.dataset.hubOrbSize='';sizeLabel.htmlFor=sizeInput.id;sizeValue.setAttribute('aria-hidden','true');
  const stops=settingElement('div','mm-dock-size-stops');stops.setAttribute('aria-hidden','true');
  stops.append(...[ORB_MIN_PERCENT,100,ORB_MAX_PERCENT].map(value=>settingElement('span','',value+'%')));
  sizeHeading.append(sizeLabel,sizeValue);sizeFields.append(sizeHeading,sizeInput,stops);
  const preview=settingElement('div','mm-dock-preview'), previewIcon=settingElement('img');
  const previewDial=settingElement('span','mm-dock-preview-flight');
  preview.setAttribute('aria-hidden','true');previewIcon.src=icons.home;previewIcon.alt='';
  previewDial.append(previewIcon);
  preview.append(createSidebarWaves(doc,'mm-dock-preview-waves'),previewDial);sizeRow.append(sizeFields,preview);
  const mode=settingElement('label','mm-dock-mode'), modeCopy=settingElement('span','mm-dock-mode-copy');
  const modeName=settingElement('strong','',HUB_COPY.dockMode), modeHint=settingElement('small','',`贴边半藏，鼠标悬停时探出。鼠标和触屏都可以向屏幕中央拉，边缘亮起后松手打开。原地长按 ${DOCK_HOLD_MS / 1000} 秒后再拖动换位。`);
  const modeInput=settingElement('input');modeInput.type='checkbox';modeInput.dataset.hubOrbTucked='';modeInput.setAttribute('role','switch');
  modeHint.id='mm-dock-mode-hint';modeName.id='mm-dock-mode-name';
  modeInput.setAttribute('aria-labelledby',modeName.id);modeInput.setAttribute('aria-describedby',modeHint.id);
  const modeTrack=settingElement('span','mm-dock-mode-track');modeTrack.setAttribute('aria-hidden','true');
  modeCopy.append(modeName,modeHint);mode.append(modeCopy,modeInput,modeTrack);
  const sidebarOption=settingElement('label','mm-dock-mode'), sidebarCopy=settingElement('span','mm-dock-mode-copy');
  const sidebarName=settingElement('strong','','右侧栏模式');sidebarName.id='mm-sidebar-mode-name';
  const sidebarHint=settingElement('small','','鼠标悬停右侧边缘，触屏从右侧边缘向左滑。也可点击手柄打开。');sidebarHint.id='mm-sidebar-mode-hint';
  const sidebarInput=settingElement('input');sidebarInput.type='checkbox';sidebarInput.dataset.hubOrbSidebar='';sidebarInput.setAttribute('role','switch');
  sidebarInput.setAttribute('aria-labelledby',sidebarName.id);sidebarInput.setAttribute('aria-describedby',sidebarHint.id);
  const sidebarTrack=settingElement('span','mm-dock-mode-track');sidebarTrack.setAttribute('aria-hidden','true');
  sidebarCopy.append(sidebarName,sidebarHint);sidebarOption.append(sidebarCopy,sidebarInput,sidebarTrack);
  const appearanceStatus=settingElement('p','mm-hub-note mm-settings-appearance-status');appearanceStatus.setAttribute('role','status');appearanceStatus.hidden=true;
  dockCard.append(sizeRow,mode,sidebarOption,appearanceStatus);
  let appearanceDraft=null, previousDraft=null, appearanceCommit=null;
  function appliedMode() {
    const {sidebar,tucked}=shell.getOrbAppearance();
    return sidebar?'sidebar':tucked?'dive':'hive';
  }
  function renderAppearance() {
    const {size}=shell.getOrbAppearance(), mode=appearanceDraft??appliedMode();
    sizeInput.value=String(size);sizeInput.setAttribute('aria-valuetext',size+'%');sizeValue.textContent=size+'%';
    const fill=(size-ORB_MIN_PERCENT)*100/(ORB_MAX_PERCENT-ORB_MIN_PERCENT);
    sizeInput.style.setProperty('--mm-dock-range',fill+'%');
    modeInput.checked=mode==='dive';preview.toggleAttribute('data-tucked',mode==='dive');
    sidebarInput.checked=mode==='sidebar';preview.dataset.mode=mode;
    preview.style.setProperty('--mm-dock-preview-size',(size*.34)+'px');
  }
  function showAppearanceSave(saved) {
    appearanceStatus.hidden=saved;
    appearanceStatus.textContent=saved?'':'当前设置已生效，浏览器暂时无法保存。';
  }
  function changeSize(save) {
    preview.dataset.sizing='';
    showAppearanceSave(shell.setOrbAppearance({size:sizeInput.valueAsNumber}, {save}));
    renderAppearance();
  }
  function selectAppearance(mode, enabled) {
    if(appearanceDraft===null||appearanceCommit)return;
    delete preview.dataset.sizing;
    if(enabled){
      previousDraft=appearanceDraft;appearanceDraft=mode;
    }else{
      appearanceDraft=previousDraft??'hive';previousDraft=null;
    }
    renderAppearance();
  }
  function stopAppearancePreview() {
    delete preview.dataset.previewing;
    delete preview.dataset.sizing;
  }
  function returnSettings() {
    if(appearanceCommit||!surface.backContext().ready)return;
    const previous=appliedMode();
    if(appearanceDraft===null||appearanceDraft===previous)return go('menu');
    const next={sidebar:appearanceDraft==='sidebar',tucked:appearanceDraft==='dive'};
    appearanceCommit=next;
    // Save on the explicit click. The live launcher still owns its exit motion.
    showAppearanceSave(shell.saveOrbAppearance(next));
    return go('closed');
  }
  function finishAppearanceCommit() {
    if(disposed||surface.state!=='closed'||!appearanceCommit)return;
    const next=appearanceCommit, previous=appliedMode();
    appearanceCommit=null;
    const from=sidebar.captureModeCue(previous==='sidebar');
    shell.setOrbAppearance(next,{save:false});
    sidebar.enable(next.sidebar);renderMenu();
    sidebar.travelModeCue(from,previous==='sidebar',next.sidebar);
    renderAppearance();
  }
  sizeInput.oninput=()=>changeSize(false);
  sizeInput.onchange=()=>changeSize(true);
  modeInput.onchange=()=>selectAppearance('dive',modeInput.checked);
  sidebarInput.onchange=()=>selectAppearance('sidebar',sidebarInput.checked);
  renderAppearance();

  const versionCard=settingCard('Hub 更新','版本与安装');
  const versionRow=settingElement('div','mm-hub-release'),versionIcon=settingElement('img','mm-hub-release-icon');
  versionIcon.src=icons.home;versionIcon.alt='';
  const versionCopy=settingElement('div','mm-hub-release-copy');
  const versionDetails=settingElement('small','', '当前版本 ');
  const currentVersion=settingElement('span','',hubVersion);currentVersion.dataset.hubVersion='';versionDetails.append(currentVersion);
  versionCopy.append(settingElement('strong','',HUB_PRODUCT.name),versionDetails);
  const releaseNotes=hubNotes.previews();
  let settingsVisible=false;
  function renderNotes() {
    if (!settingsVisible) return;
    const target=updateState.targetRelease;
    const current=projectRelease(HUB_REPOSITORY,hubVersion,target?.version===hubVersion?target:undefined);
    const latest=updateState.latestVersion!==hubVersion && projectRelease(HUB_REPOSITORY,updateState.latestVersion,target??undefined);
    releaseNotes.update(HUB_PRODUCT.name,current,latest);
  }
  const releaseStatus=settingElement('div','mm-hub-release-status');
  const latestLine=settingElement('small','', '最新发行 ');
  const latestVersion=settingElement('span');latestVersion.dataset.hubLatestVersion='';latestLine.append(latestVersion);
  const updateStatus=settingElement('span','mm-hub-release-badge');updateStatus.setAttribute('role','status');
  releaseStatus.append(updateStatus,latestLine);
  const updateError = doc.createElement('p'); updateError.className = 'mm-hub-note'; updateError.dataset.hubUpdateError = '';
  const updateLabels = {unchecked: '尚未检查', checking: '正在检查…', cancelled:'已取消检查', current: '✓ 已是最新版',
    available: '● 发现新版本', ahead: '当前版本高于已发布版本', failed: '检查更新失败'};
  const installationLabels = {preparing: '正在准备更新…', downloading: '正在下载…', verifying: '正在校验…',
    installing: '正在安装…', 'awaiting-reload': '等待新版确认…', confirming: '新版已加载，正在确认保存…',
    cancelled: '已取消更新', completed: '✓ 更新完成，已确认保存', unconfirmed: '更新保存状态待确认', failed: '更新失败'};
  let updateState = {status: 'unchecked', latestVersion: null, error: ''};
  let installation = {status: 'idle', error: ''}, showInstallation = false;
  function renderUpdateState(next) {updateState = next; renderUpdatePanel();}
  function renderUpdatePanel() {
    if (disposed) return;
    renderNotes();
    const installing = showInstallation && installation.status !== 'idle';
    const displayed = installing ? installation : updateState;
    updateStatus.dataset.hubUpdateStatus = displayed.status;
    updateStatus.textContent = (installing ? installationLabels : updateLabels)[displayed.status] || '更新状态待确认';
    latestVersion.textContent = updateState.latestVersion || installation.targetVersion || '';
    latestVersion.parentElement.hidden = !latestVersion.textContent;
    updateError.textContent = displayed.error || ''; updateError.hidden = !displayed.error;
    const busy = !!selfUpdater?.isBusy();
    checkUpdateButton.disabled = busy;
    checkUpdateButton.textContent=updateState.status==='checking'?'取消检查':updateState.status==='failed'?'重新检查':'检查更新';
    installButton.hidden = updateState.status !== 'available';
    const canCancel = ['preparing', 'downloading', 'verifying'].includes(installation.status);
    cancelUpdateButton.hidden = !canCancel;
    installButton.disabled = busy || updateState.status === 'checking' || installation.status === 'unconfirmed';
    confirmButton.hidden = installation.status !== 'unconfirmed';
    confirmButton.disabled = busy;
    backupNote.hidden = !installation.backupRequested;
    versionCard.setAttribute('aria-busy', String(busy || updateState.status === 'checking'));
  }
  function checkHubUpdate() {
    if (disposed || selfUpdater?.isBusy()) return;
    showInstallation = false;
    if (updateState.status === 'checking') updateChecker.cancel();
    else void updateChecker.check();
  }
  const checkUpdateButton = doc.createElement('button'); checkUpdateButton.type = 'button'; checkUpdateButton.className = 'mm-system-action';
  checkUpdateButton.dataset.hubAction = 'check-updates'; checkUpdateButton.textContent = '检查更新'; checkUpdateButton.onclick = checkHubUpdate;
  // Use the helper iframe's fetch, keeping this request separate from host / Extension hooks.
  const updateChecker = createHubUpdateChecker({projectInfo, currentVersion: hubVersion, getRegistryBaseURL: () => ecosystemOptions?.registry?.getBase?.() || '', onChange: renderUpdateState});
  const installButton = doc.createElement('button'); installButton.type = 'button'; installButton.className = 'mm-system-action';
  installButton.dataset.hubAction = 'update'; installButton.textContent = '更新';
  installButton.onclick = () => {
    if (disposed || updateState.status !== 'available') return;
    if (!selfUpdater?.isBusy()) void selfUpdater?.start(updateState.targetRelease);
  };
  const cancelUpdateButton = settingElement('button','mm-system-action','取消更新');
  cancelUpdateButton.type = 'button'; cancelUpdateButton.dataset.hubAction = 'cancel-update';
  cancelUpdateButton.onclick = () => {if (!disposed) selfUpdater?.cancel();};
  const confirmButton = doc.createElement('button'); confirmButton.type = 'button'; confirmButton.className = 'mm-system-action';
  confirmButton.dataset.hubAction = 'confirm-update'; confirmButton.textContent = '重新确认保存';
  confirmButton.onclick = () => {if (!disposed) void selfUpdater?.resume();};
  const actions=settingElement('div','mm-hub-release-actions');actions.append(checkUpdateButton,installButton,cancelUpdateButton,confirmButton);
  const updateNote = doc.createElement('p'); updateNote.className = 'mm-hub-note';
  updateNote.textContent = '自动更新仅支持全局脚本。更新会重新加载 Hub 并中断扩展任务，请先停止生成并保存编辑。下载或校验失败时不会安装。';
  const backupNote = doc.createElement('p'); backupNote.className = 'mm-hub-note'; backupNote.dataset.hubBackupNote = '';
  backupNote.textContent = '已请求浏览器下载旧 Hub 恢复文件，请确认文件已保存。若新版无法启动，可在酒馆助手中恢复原条目的 content。';
  const installGuide=settingElement('details','mm-hub-release-guide');
  installGuide.append(settingElement('summary','','安装与恢复说明'),updateNote);
  versionRow.append(versionIcon,versionCopy,actions);
  versionCard.append(versionRow,releaseStatus,updateError,backupNote,releaseNotes.root,installGuide);
  const unsubscribeUpdate = selfUpdater?.subscribe(next => {installation = next; showInstallation = next.status !== 'idle'; renderUpdatePanel();});
  renderUpdateState(updateChecker.getState());

  function place() {
    if (disposed) return;
    const v = host.visualViewport;
    const w = v?.width || host.innerWidth, h = v?.height || host.innerHeight, ox = v?.offsetLeft || 0, oy = v?.offsetTop || 0;
    const theme = host.getComputedStyle(shell.root), safe = edge => parseFloat(theme.getPropertyValue('--mie-safe-' + edge)) || 0;
    const top = Math.max(16,safe('top')), bottom = Math.max(16,safe('bottom')), left = Math.max(12,safe('left')), right = Math.max(12,safe('right'));
    const fixedOrigin=sidebar.resize();
    for (const p of panels) {
      if(surface?.ownsNative(p))continue;
      const maxWidth = p === center.panel && !sidebarMode() ? 920 : 600;
      const anchor = surface?.sidebarOrigin(p);
      const attached = anchor && w > 620;
      const minLeft = ox + left;
      const sideRight = attached && anchor.left - 12;
      const pw = Math.max(1, Math.min(maxWidth, attached ? sideRight - minLeft : w - left - right));
      const ph = Math.max(1, Math.min(780, h - top - bottom));
      const x = attached ? Math.max(minLeft,sideRight-pw) : minLeft + (w - left - right - pw) / 2;
      const y = attached ? Math.max(oy+top,Math.min(anchor.top+(anchor.height-ph)/2,oy+h-bottom-ph)) : oy + top + (h - top - bottom - ph) / 2;
      const px=anchor&&fixedOrigin?x-fixedOrigin.left:x, py=anchor&&fixedOrigin?y-fixedOrigin.top:y;
      for (const [key,value] of Object.entries({position:'fixed',left:px+'px',top:py+'px',right:'auto',bottom:'auto',width:pw+'px',height:ph+'px',maxHeight:ph+'px'})) p.style.setProperty(key.replace(/[A-Z]/g,m=>'-'+m.toLowerCase()),value,'important');
      if (p === center.panel || p === settings.panel) {
        p.style.setProperty('--mie-center-mid-x', (px + pw / 2)+'px');
        p.style.setProperty('--mie-center-mid-y', (py + ph / 2)+'px');
        p.style.setProperty('--mie-center-width', pw+'px');
        p.style.setProperty('--mie-center-height', ph+'px');
      }
    }
    honeycomb.resize();
  }
  function updateOrbState() {
    orb.setAttribute('aria-expanded', String(surface.state !== 'closed'));
    orb.setAttribute('aria-label', (surface.state === 'closed' ? '展开' : '关闭') + HUB_PRODUCT.name + '菜单');
  }
  function renderMessage(id){
    const entry=messages.get(id);if(!entry)return;
    message.heading.textContent=entry.title;message.panel.setAttribute('aria-label',entry.title);
    const p=doc.createElement('p');p.className='mm-extension-message-text';p.textContent=entry.text;message.body.replaceChildren(p);
  }
  const systemSurfaces={
    'extension-center':{owner:'extension-center',panel:center.panel},
    settings:{owner:'settings',panel:settings.panel},
  };
  surface=createSurfaceController({host,shell,root,launcher,panels,place,runtime,onEntryChange:()=>ecosystem.refresh(),
    resolve:key=>systemSurfaces[key]||extensionPanels.get(key)||(key.startsWith('message:')?messages.get(key.slice(8)):undefined),
    onState(next, notificationCompanion, foreground) {
      ecosystemOptions?.onHubForeground?.(foreground && !notificationCompanion, notificationCompanion);
      closeBackRecovery(false);
      settingsVisible=next==='settings';
      if(!settingsVisible){hubNotes.close(false);releaseNotes.clear();}
      else renderNotes();
      if(next!=='extension-center')ecosystem.leave();else ecosystem.enter();
      if(next!=='closed')sidebar.cancelModeTravel();
      if(next==='settings') {
        appearanceDraft=appliedMode();renderAppearance();preview.dataset.previewing='';
      }else{
        appearanceDraft=previousDraft=null;stopAppearancePreview();
      }
      updateOrbState();
    },
    onError:error=>{lastError=error.message;ecosystem.report(lastError);},
  });
  async function locatePackage(location) {
    if (disposed) return;
    if (surface.state !== 'extension-center' && !await go('extension-center')) return;
    if (!disposed && surface.state === 'extension-center') await ecosystem.locatePackage(location);
  }
  function closeCurrent(){
    if(surface.state==='extension-center')ecosystem.leave();
    if(surface.state==='settings')stopAppearancePreview();
    return surface.close(surface.state);
  }
  function closeBackRecovery(restoreFocus=true){
    if(!backRecovery)return;
    const {dialog,opener}=backRecovery;backRecovery=null;
    if(dialog.open)dialog.close();dialog.remove();
    if(restoreFocus&&opener?.isConnected)opener.focus({preventScroll:true});
  }
  function showBackRecovery(error,context){
    if(!context.isCurrent()||!runtime.hasBackHandler(context.owner))return;
    closeBackRecovery(false);
    const dialog=doc.createElement('dialog');dialog.className='mm-description-dialog';dialog.dataset.backRecovery='';
    dialog.setAttribute('aria-label','返回处理失败');
    const title=doc.createElement('h2'),text=doc.createElement('div'),footer=doc.createElement('footer');
    text.className='mm-description-full';
    title.textContent='返回处理失败';text.textContent=error+' 当前界面已保留。直接关闭可能丢失未保存的编辑。';
    const valid=()=>context.isCurrent()&&runtime.hasBackHandler(context.owner);
    for(const [label,action] of [
      ['保留界面',()=>closeBackRecovery()],
      ['重试返回',()=>{closeBackRecovery();if(valid())requestBack('back-button');}],
      ['关闭当前界面',()=>{closeBackRecovery();if(valid())void surface.close(context.key);}],
    ]){
      const button=doc.createElement('button');button.type='button';button.textContent=label;button.onclick=action;footer.append(button);
    }
    dialog.addEventListener('cancel',event=>{event.preventDefault();closeBackRecovery();});
    dialog.append(title,text);mountHubCapsule(dialog,footer);shell.root.append(dialog);
    backRecovery={dialog,opener:doc.activeElement,valid};
    // This is Hub-owned recovery UI, including above an Extension's native modal.
    // If modal display is unavailable, explicit Orb/closePanel paths remain intact.
    try{dialog.showModal();footer.querySelector('button').focus({preventScroll:true});}
    catch(_){closeBackRecovery(false);lastError=error;ecosystem.report(error);}
  }
  function requestBack(source,fallback=closeCurrent){
    if(backRecovery){closeBackRecovery();return;}
    if(hubNotes.close()||aboutPages.some(page=>page.back()))return;
    const context=surface.backContext();
    if(context.key==='extension-center'){
      if(!context.ready||ecosystem.back())return;
    }else if(context.key.startsWith('panel:')&&runtime.hasBackHandler(context.owner)){
      if(!context.ready)return;
      const result=runtime.requestBack(context.owner,{source,isCurrent:context.isCurrent});
      if(result.error)showBackRecovery(result.error,context);
      if(result.handled||!context.isCurrent())return;
    }
    if(context.isCurrent())return fallback();
  }
  function go(next){
    if(surface.state==='settings'&&next!=='settings')stopAppearancePreview();
    if(next!=='closed')sidebar.cancelModeTravel();
    if(surface.state==='extension-center'&&!['extension-center','extensions'].includes(next))ecosystem.leave();
    if(next==='extensions'){void ecosystem.activate('installed');next='extension-center';}
    else if(next==='extension-center')void ecosystem.activate();
    const changed=surface.go(next);
    if(next==='closed'&&appearanceCommit)void changed.then(()=>finishAppearanceCommit());
    return changed;
  }
  const viewportKey=()=>{const v=host.visualViewport;return [v?.width||host.innerWidth,v?.height||host.innerHeight,v?.offsetLeft||0,v?.offsetTop||0].join(':');};
  let lastViewport=viewportKey();
  function resized(){
    const next=viewportKey();
    // Dock/layout notifications also arrive here; they must not finish a flight.
    if(next!==lastViewport){lastViewport=next;surface.resize();}
    place();
  }
  function renderMenu() {
    const focused = doc.activeElement?.dataset?.hubApp;
    for (const b of menuButtons) b.remove();
    const apps = [
      {id: 'extension-center', title: HUB_COPY.extensionCenter, symbol: icons.center, className: 'mm-center', open: () => go('extension-center')},
      {id: 'settings', title: HUB_COPY.settings, symbol: icons.settings, className: 'mm-settings', open: () => go('settings')},
      ...runtime.list().filter(x => x.launcherAvailable).map(x => ({
        id: x.manifest.id, title: x.manifest.contributes.launcher.title, icon: x.manifest.contributes.launcher.icon, symbol: icons.fallback, className: 'mm-extension',
        open: async () => { const result = await runtime.open(x.manifest.id); if (result.ok) lastError = ''; else if (!result.cancelled) { lastError = result.error; await go('extensions'); } },
      })),
    ];
    function appButton(app,source,previous){
      const art=panelIcon(app.id);
      const reusable=previous&&previous.title===app.title&&previous.icon===app.icon&&previous.art===art;
      const b=reusable?previous.button:doc.createElement('button');
      if(!reusable){
        b.type = 'button'; b.className = 'mm-app ' + app.className; b.dataset.hubApp = app.id; b.setAttribute('aria-label', app.title); b.title = app.title;
        const icon = doc.createElement('span'), label = doc.createElement('small');
        function showImage(url,kind){
          const image=doc.createElement('img');image.alt='';image.draggable=false;image.referrerPolicy='no-referrer';
          icon.className=kind;icon.replaceChildren(image);image.src=url;return image;
        }
        function fallback(){
          if(app.icon){icon.className='';icon.textContent=app.icon;}
          else showImage(app.symbol,'mm-launcher-symbol');
        }
        if (typeof art === 'string' && /^(?:data:image\/(?:png|webp|jpeg);base64,|https:\/\/)/.test(art)) showImage(art,'mm-launcher-image').onerror=fallback;
        else fallback();
        label.textContent = app.title; b.append(icon, label);
      }
      b.onclick = () => {
        void surface.launch(app.id,app.open,source).catch(error=>{lastError=error.message;void go('extensions');});
      };
      return {button:b,title:app.title,icon:app.icon,art};
    }
    if(sidebarMode()){
      menuButtons=[];honeycomb.setItems(menuButtons);
      sidebarButtons=new Map(apps.map(app=>[app.id,appButton(app,'sidebar',sidebarButtons.get(app.id))]));
      sidebar.setItems([...sidebarButtons.values()].map(entry=>entry.button));
    }else{
      sidebarButtons.clear();sidebar.setItems([]);
      menuButtons=apps.map(app=>appButton(app,'honeycomb').button);honeycomb.setItems(menuButtons);
      if (surface.state === 'menu' && focused) (menuButtons.find(b => b.dataset.hubApp === focused) || menuButtons[0])?.focus({preventScroll: true});
    }
    place();
  }
  const supportsNativeModal = host.CSS?.supports('selector(:modal)');
  function key(e) {
    if (e.target?.closest?.('.mm-notice-root')) return;
    if(!backRecovery&&surface.state==='closed'){escapeOwned=false;return;}
    const dialog = supportsNativeModal && e.composedPath().find(node=>node.matches?.('dialog:modal'));
    // Tab from the last control of a native modal can leave the body as the event target.
    const foreignDialog = !backRecovery && (dialog ? !dialog.classList.contains('mm-description-dialog') :
      doc.activeElement===doc.body&&supportsNativeModal&&!!doc.querySelector('dialog:modal:not(.mm-description-dialog)'));
    if(e.key==='Escape'&&!e.repeat)nativeModalEscape=foreignDialog;
    if(foreignDialog||(e.key==='Escape'&&nativeModalEscape)){escapeOwned=false;return;}
    if(!backRecovery&&surface.nativeEvent(e)){escapeOwned=false;return;}
    if (e.key === 'Tab' && surface.state === 'menu' && !sidebarMode()) {
      const items = [orb, ...menuButtons], index = items.indexOf(doc.activeElement);
      e.preventDefault(); items[(index + (e.shiftKey ? items.length - 1 : 1)) % items.length]?.focus({preventScroll:true});
    }
    if(e.key!=='Escape')return;
    // Only opt-in/system requests claim the physical press, including repeats
    // after a Surface has returned to its Launcher. Legacy presses stay legacy.
    if(!e.repeat)escapeOwned=false;
    if(e.repeat&&escapeOwned){e.preventDefault();e.stopImmediatePropagation();return;}
    if(surface.state==='closed'||appearanceCommit)return;
    if(sidebarMode()&&surface.state==='menu'&&!sidebar.contains(doc.activeElement)){
      if(!e.defaultPrevented&&!e.isComposing)void go('closed');
      return;
    }
    const context=surface.backContext();
    const coordinated=!!backRecovery||hubNotes.isOpen()||aboutPages.some(page=>page.isOpen())||context.key==='extension-center'||(context.key.startsWith('panel:')&&runtime.hasBackHandler(context.owner));
    if(coordinated&&(e.isComposing||e.keyCode===229))return;
    const alreadyHandled=e.defaultPrevented;
    e.preventDefault();e.stopImmediatePropagation();
    if(coordinated){escapeOwned=true;if(e.repeat||alreadyHandled)return;void requestBack('escape');}
    else void (surface.state==='menu'?go('closed'):closeCurrent());
  }
  function releaseEscape(e){if(!e||e.key==='Escape')escapeOwned=nativeModalEscape=false;}
  function blurEscape(){releaseEscape();}
  doc.addEventListener('keydown', key, true);
  doc.addEventListener('keyup',releaseEscape,true);host.addEventListener('blur',blurEscape);
  host.addEventListener('orientationchange',resized);
  shell.connect({onToggle: () => {if(!appearanceCommit)void go(surface.state === 'closed' ? 'menu' : 'closed');}, beforeMove: () => {}, onPosition: resized});
  sidebar.enable(sidebarMode());renderMenu(); updateOrbState();
  return {
    open: () => go('menu'), toggle: () => go(surface.state === 'closed' ? 'menu' : 'closed'), back: () => closeCurrent(),
    registerNativeWindow:(id,provider)=>surface.registerNativeWindow(id,provider),
    requestSurface:id=>surface.requestSurface(id),
    cancelSurface:(id,lease)=>surface.cancelSurface(id,lease),
    acquireHub:(id,lease)=>surface.validSurface(id,lease)&&surface.acquireHub(id),
    forgetNativeEntry:id=>nativeEntries.forget(id),
    runtimeChanged(event,preservePreference=false){if(backRecovery&&!backRecovery.valid())closeBackRecovery(false);if(event.kind==='uninstall'&&!preservePreference)nativeEntries.forget(event.extension.manifest.id);nativeEntries.sync();this.refresh();},
    refresh() { if (!disposed) { renderMenu(); ecosystem.refresh(); } },
    showMessage(id, title, text) {
      if (disposed) return;
      const entry=messages.get(id);
      if(entry){entry.title=title;entry.text=text;}
      else messages.set(id,{owner:id,panel:message.panel,title,text,prepare:()=>renderMessage(id)});
      return go('message:'+id);
    },
    closeMessage(id) {
      const visible=surface.state==='message:'+id;surface.revoke(id);messages.delete(id);
      if(visible)message.body.replaceChildren();
    },
    attachPanel(id, title, panel, presentation) {
      if (disposed || !panel || panel.nodeType !== 1 || panel.ownerDocument !== doc || !panel.isConnected) throw Error('请先创建并挂载扩展面板。');
      const key = 'panel:' + id;
      if (extensionPanels.has(key)) throw Error('扩展面板已经挂载。');
      const icon = presentation.icon;
      // Borrow only the root controls/layout owned by Surface. Extension
      // descendants, classes, data-hidden and other business state stay untouched.
      const capture = () => ({hidden:panel.getAttribute('hidden'),inert:panel.getAttribute('inert'),inertValue:!!panel.inert,
        state:panel.getAttribute('data-surface-state'),styles:['position','left','top','right','bottom','width','height','max-height'].map(key=>[key,panel.style.getPropertyValue(key),panel.style.getPropertyPriority(key)])});
      let saved=capture();
      const restore=()=>{
        const attribute=(name,value)=>{if(value===null)panel.removeAttribute(name);else panel.setAttribute(name,value);};
        panel.inert=saved.inertValue;attribute('inert',saved.inert);attribute('hidden',saved.hidden);attribute('data-surface-state',saved.state);
        for(const [key,value,priority]of saved.styles){if(value)panel.style.setProperty(key,value,priority);else panel.style.removeProperty(key);}
      };
      panel.hidden = true; panel.inert = true;
      const notificationCompanion = id === presetNotificationSourceId;
      const entry = {panel, icon, owner:id, notificationCompanion, restoreNative:restore, saveNative:()=>{saved=capture();}};
      if (notificationCompanion) panel.dataset.mmNoticeCompanion = '';
      extensionPanels.set(key, entry); panels.add(panel);

      place();
      const detach = ({handoff=false}={}) => {
        if (extensionPanels.get(key) !== entry) return;
        const released=surface.revoke(id,handoff?'hub-dispose':'session-end');
        panels.delete(panel); extensionPanels.delete(key);
        if (notificationCompanion) delete panel.dataset.mmNoticeCompanion;
        if(released===false)return; // Failed native cleanup never grants Hub root writes.
        const attribute=(name,value)=>{if(value===null)panel.removeAttribute(name);else panel.setAttribute(name,value);};
        panel.inert=saved.inertValue;attribute('inert',saved.inert);
        if(handoff){
          attribute('hidden',saved.hidden);attribute('data-surface-state',saved.state);
          for(const [key,value,priority]of saved.styles){if(value)panel.style.setProperty(key,value,priority);else panel.style.removeProperty(key);}
        }else{panel.hidden=true;panel.dataset.surfaceState='closed';}
      };
      entry.detach=detach;return detach;
    },
    showPanel(id,lease) {return surface.validSurface(id,lease)&&!surface.ownsNative(extensionPanels.get('panel:'+id)?.panel)?surface.go('panel:'+id,undefined,null,lease):false;},
    closePanel(id,lease) {return surface.validSurface(id,lease)?surface.close('panel:'+id):false;},
    report(error) { lastError = error; ecosystem.report(error); },
    dispose() {
      if (disposed) return;
      hubNotes.close(false);releaseNotes.clear();
      for(const page of aboutPages)page.dispose();
      disposed = true;closeBackRecovery(false);escapeOwned=false; surface.dispose();
      for(const entry of [...extensionPanels.values()])entry.detach({handoff:true});
      messages.clear(); doc.removeEventListener('keydown', key, true);
      doc.removeEventListener('keyup',releaseEscape,true);host.removeEventListener('blur',blurEscape);
      updateChecker.dispose();
      unsubscribeUpdate?.(); selfUpdater?.dispose(); ecosystem.dispose(); launcher.dispose();
      host.removeEventListener('orientationchange',resized);
      sizeInput.oninput = sizeInput.onchange = modeInput.onchange = sidebarInput.onchange = null;
      checkUpdateButton.onclick = null;
      installButton.onclick = null; confirmButton.onclick = null;
      root.remove(); manager.panel.remove(); message.panel.remove(); center.panel.remove(); settings.panel.remove();
    },
  };
}
