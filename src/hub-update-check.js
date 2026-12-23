import {registryBaseURL} from './registry-client.js';

// Public Hub release metadata only. No host data, credentials or asset downloads.
export const HUB_REPOSITORY = 'https://github.com/SheepSheepLab/MieMie-Hub';
export const HUB_RELEASES_API = 'https://api.github.com/repos/SheepSheepLab/MieMie-Hub/releases';
export const RELEASE_PAGE_SIZE = 100;

export function parseSemVer(value) {
  if (typeof value !== 'string') return null;
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/.exec(value);
  if (!match || match[0] !== value) return null;
  const prerelease = match[4]?.split('.') || [];
  if (prerelease.some(id => /^\d+$/.test(id) && id.length > 1 && id[0] === '0')) return null;
  return {version: value.replace(/^v/, ''), core: match.slice(1, 4), prerelease};
}

function compareNumeric(a, b) {
  // Decimal strings avoid rounding arbitrarily large SemVer identifiers.
  return a.length === b.length ? (a === b ? 0 : a < b ? -1 : 1) : a.length < b.length ? -1 : 1;
}

export function compareSemVer(left, right) {
  const a = typeof left === 'string' ? parseSemVer(left) : left;
  const b = typeof right === 'string' ? parseSemVer(right) : right;
  if (!a || !b) throw Error('无效的语义版本。');
  for (let i = 0; i < 3; i++) {
    const order = compareNumeric(a.core[i], b.core[i]);
    if (order) return order;
  }
  if (!a.prerelease.length || !b.prerelease.length) return a.prerelease.length ? -1 : b.prerelease.length ? 1 : 0;
  for (let i = 0; i < Math.max(a.prerelease.length, b.prerelease.length); i++) {
    const x = a.prerelease[i], y = b.prerelease[i];
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1;
    if (x === y) continue;
    const xn = /^\d+$/.test(x), yn = /^\d+$/.test(y);
    return xn && yn ? compareNumeric(x, y) : xn !== yn ? (xn ? -1 : 1) : x < y ? -1 : 1;
  }
  return 0; // Build metadata never changes precedence.
}

function failure(code, message) { return Object.assign(Error(message), {code, hubUpdateError: true}); }

export function isGitHubAccessDenied(response) {
  return response?.status === 403 || response?.status === 429;
}

export function isGitHubAssetResponseURL(value) {
  let url;
  try {url = new URL(value);} catch {return false;}
  return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
    ['api.github.com', 'github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(url.hostname);
}

// A slow public GET may still be our only usable route. Inactivity can start
// the locked mirror, never declare the operation failed or repeat a write.
export function readPublicRoutes(direct, relay, {signal, idle, canRelay, transient}) {
  signal?.throwIfAborted();
  const primary = new AbortController(), alternate = new AbortController();
  const child = controller => signal && typeof globalThis.AbortSignal?.any === 'function'
    ? AbortSignal.any([controller.signal,signal]) : controller.signal;
  return new Promise((resolve,reject) => {
    let timer, started=false, finished=false, directFailed=false, relayFailure;
    const stop = () => {
      if (finished) return;
      finished=true; clearTimeout(timer);
      signal?.removeEventListener('abort',cancel);
      primary.abort(); alternate.abort();
      reject(signal?.reason ?? failure('cancelled','已取消下载。'));
    };
    const cancel = () => stop();
    function finish(result,error,loser) {
      if(finished)return;
      finished=true;clearTimeout(timer);signal?.removeEventListener('abort',cancel);
      loser?.abort();
      if(error)reject(error);else resolve(result);
    }
    const tryRelay = async () => {
      if (finished || started) return;
      started=true;clearTimeout(timer);
      try {finish(await relay(child(alternate)),null,primary);}
      catch(error) {
        if (finished) return;
        if (directFailed || !transient(error)) finish(null,error,primary);
        else relayFailure=error;
      }
    };
    const progress = () => {
      if (finished || started) return;
      clearTimeout(timer);timer=setTimeout(tryRelay,idle);
    };
    signal?.addEventListener('abort',cancel,{once:true});
    progress();
    Promise.resolve().then(()=>{signal?.throwIfAborted();return direct(child(primary),progress);}).then(value=>finish(value,null,alternate),error=>{
      if(finished)return;
      directFailed=true;
      if(!canRelay(error))finish(null,error,alternate);
      else if(relayFailure)finish(null,relayFailure,alternate);
      else void tryRelay();
    });
  });
}

export async function requestPublicGitHubRelease(request, url, init, registryBase) {
  const base = registryBaseURL(registryBase);
  if (!base) return request(url, init);
  const github = new URL(url);
  if (github.origin !== 'https://api.github.com' || github.username || github.password || github.hash ||
      !github.pathname.startsWith('/repos/')) {
    throw failure('release-route', 'GitHub Release 查询地址无效。');
  }
  const endpoint = base + '/api/github' + github.pathname + github.search;
  return readPublicRoutes(async signal=>{
    const response=await request(url,{...init,signal});
    if (!isGitHubAccessDenied(response)) return response;
    void response.body?.cancel().catch(()=>{});
    throw failure('access','GitHub 暂时无法读取这个公开版本。');
  },async signal=>{
    const response=await request(endpoint,{...init,signal,headers:{Accept:'application/json'},credentials:'omit',redirect:'error'});
    if(response?.url!==endpoint||response.redirected)throw failure('release-route','在线服务返回了意外的 Release 地址。');
    if(!response.ok){
      void response.body?.cancel().catch(()=>{});
      throw failure('relay-unavailable','在线服务返回 HTTP '+response.status+'，未能获取公开版本。');
    }
    return response;
  },{signal:init.signal,idle:3500,canRelay:()=>true,transient:error=>error?.code!=='release-route'});
}

export function createGitHubReleasePageTracker() {
  const seen = new Set();
  return function isRepeated(releases) {
    if (releases.length !== RELEASE_PAGE_SIZE) return false;
    const ids = releases.map(release => release?.id);
    if (ids.some(id => !Number.isSafeInteger(id) || id <= 0)) return false;
    const page = ids.join(',');
    if (seen.has(page)) return true;
    seen.add(page);
    return false;
  };
}

export function selectLatestRelease(releases) {
  if (!Array.isArray(releases)) throw failure('invalid-data', 'GitHub 返回的数据格式异常，请稍后重试。');
  let latest = null;
  for (const release of releases) {
    if (!release || release.draft !== false) continue;
    const version = parseSemVer(release.tag_name);
    if (version && (!latest || compareSemVer(version, latest) > 0)) latest = {...version,
      releaseId: Number.isSafeInteger(release.id) && release.id > 0 ? release.id : null, tag: release.tag_name};
  }
  return latest;
}

export function createHubUpdateChecker({currentVersion, projectInfo, fetch: request = (...args) => globalThis.fetch(...args),
  getRegistryBaseURL = () => '', onChange = () => {}}) {
  let state = {status: 'unchecked', latestVersion: null, error: ''}, pending = null, disposed = false;
  const current = parseSemVer(currentVersion);
  function publish(next) { state = next; onChange({...state}); return {...state}; }
  async function query(signal) {
    if (!current) throw failure('invalid-version', '当前 Hub 版本格式异常。');
    const base = getRegistryBaseURL();
    const repeated = createGitHubReleasePageTracker();
    let latest = null, selected;
    for (let page = 1; ; page++) {
      signal.throwIfAborted();
      // Build every page URL locally; never follow response URLs or redirects.
      const response = await requestPublicGitHubRelease(request, HUB_RELEASES_API + '?per_page=' + RELEASE_PAGE_SIZE + '&page=' + page, {
        method: 'GET', headers: {Accept: 'application/vnd.github+json'},
        credentials: 'omit', referrerPolicy: 'no-referrer', mode: 'cors', redirect: 'error', cache: 'no-store', signal,
      }, base);
      signal.throwIfAborted();
      if (getRegistryBaseURL() !== base) throw failure('release-route', '在线服务已切换，请重新检查。');
      if (!response || typeof response.ok !== 'boolean' || typeof response.json !== 'function') throw failure('invalid-data', 'GitHub 返回的数据格式异常，请稍后重试。');
      if (!response.ok) throw failure('http', 'GitHub API 返回 HTTP ' + response.status + '，请稍后重试。');
      let releases;
      try { releases = await response.json(); }
      catch (_) { throw failure('invalid-data', 'GitHub 返回的数据格式异常，请稍后重试。'); }
      signal.throwIfAborted();
      const candidate = selectLatestRelease(releases);
      if (releases.length > RELEASE_PAGE_SIZE) throw failure('invalid-data', 'GitHub 返回的数据格式异常，请稍后重试。');
      if (repeated(releases)) throw failure('release', 'GitHub 返回了重复的 Release 页，未完成检查，请稍后重试。');
      if (projectInfo) {
        const installed=releases.find(row=>row?.draft===false && row.tag_name==='v'+current.version);
        if (installed) projectInfo.captureRelease(HUB_REPOSITORY,installed);
      }
      if (candidate && (!latest || compareSemVer(candidate, latest) > 0)) {
        latest=candidate;
        if (projectInfo) selected=releases.find(row=>row?.id===latest.releaseId && row.tag_name===latest.tag);
      }
      if (releases.length < RELEASE_PAGE_SIZE) {
        if (!latest) throw failure('no-release', '未找到有效的 Hub Release，请稍后重试。');
        if (selected) projectInfo.captureRelease(HUB_REPOSITORY,selected);
        const order = compareSemVer(current, latest);
        return {status: order < 0 ? 'available' : order > 0 ? 'ahead' : 'current', latestVersion: latest.version, error: '',
          targetRelease: latest.releaseId ? {releaseId: latest.releaseId, version: latest.version, tag: latest.tag} : null};
      }
    }
  }
  function check() {
    if (disposed) return Promise.resolve({status: 'cancelled'});
    if (pending) return pending.promise;
    const controller = new AbortController(), task = {controller};
    const cancelled = new Promise((_, reject) => {
      task.cancel = error => { reject(error); controller.abort(); };
    });
    pending = task;
    // Settle even if a host fetch wrapper ignores AbortSignal or its JSON stalls.
    task.promise = Promise.race([Promise.resolve().then(() => query(controller.signal)), cancelled])
      .then(result => disposed ? {status: 'cancelled'} : publish(result))
      .catch(error => disposed ? {status: 'cancelled'} : controller.signal.aborted ? publish({status:'cancelled', latestVersion:null, error:''}) : publish({status: 'failed', latestVersion: null,
        error: error?.hubUpdateError ? error.message : '网络不可用或 GitHub API 无法连接，请稍后重试。'}))
      .finally(() => {if (pending === task) pending = null;});
    publish({status: 'checking', latestVersion: null, error: ''});
    return task.promise;
  }
  return {
    check, cancel: () => pending?.cancel(failure('cancelled', '检查已取消。')), getState: () => ({...state}),
    dispose() {
      if (disposed) return;
      disposed = true; onChange = () => {};
      pending?.cancel(failure('cancelled', '检查已取消。'));
    },
  };
}
