import {parseExtensionRepository} from './extension-packages.js';
import {parseSemVer} from './hub-update-check.js';

// Reuse the existing Discover snapshot window for a repository read as part of
// a package inspection. Expiry only affects freshness, never an in-flight read.
export const centerSnapshotMs=15000;

// Public presentation data only. Never pass these records back to the installer.
function projectRepo(url) {
  try {return parseExtensionRepository(url);} catch {return null;}
}

export function projectRelease(repository, version, {tag, releaseId, updatedAt} = {}) {
  const repo=projectRepo(repository), parsed=parseSemVer(version);
  if (!repo || !parsed || parsed.version!==version ||
      (releaseId!=null && (!Number.isSafeInteger(releaseId)||releaseId<1))) return null;
  // Installed packages use vX.Y.Z. Explicit tags (including unprefixed Hub
  // releases) must match the displayed version exactly, not just its ordering.
  const exact=tag??'v'+version;
  if (exact!=='v'+version && exact!==version) return null;
  return {repo,version,tag:exact,releaseId,updatedAt,
    key:repo.url.toLowerCase()+'/releases/tag/'+exact,
    page:repo.url+'/releases/tag/'+encodeURIComponent(exact),
    endpoint:repo.api+'/releases/tags/'+encodeURIComponent(exact)};
}

function readPublicRelease(target, release) {
  if (!target || release?.draft!==false || release.tag_name!==target.tag ||
      !Number.isSafeInteger(release.id) || release.id<1 ||
      (target.releaseId!=null && release.id!==target.releaseId)) return null;
  // Never follow URLs from returned data. A supplied API URL must also
  // identify the expected repository and the very same Release.
  if (release.url!=null && (typeof release.url!=='string' ||
      release.url.toLowerCase()!==(target.repo.api+'/releases/'+release.id).toLowerCase())) return null;
  if (release.html_url!=null) {
    if (typeof release.html_url!=='string') return null;
    const [project,tag,...rest]=release.html_url.split('/releases/tag/');
    if (project.toLowerCase()!==target.repo.url.toLowerCase() || rest.length ||
        (tag!==target.tag && tag!==encodeURIComponent(target.tag))) return null;
  }
  return {id:release.id, body:release.body, prerelease:release.prerelease,
    publishedAt:release.published_at,updatedAt:release.updated_at};
}

export function createHubProjectInfo(host, request = (...args)=>host.fetch(...args)) {
  const inflight=new Map(), descriptions=new Map(), releases=new Map(), missing=new Map();
  const storageKey=key=>'miemie_github_about_v1:'+key;

  // The last reader leaving cancels this read only. A new view must never
  // join an already cancelled operation, even if a fetch wrapper ignores abort.
  function shared(key,signal,load) {
    if (signal.aborted) return Promise.reject(signal.reason);
    let entry=inflight.get(key);
    if (!entry) {
      const controller=new AbortController();
      entry={controller,users:0};
      inflight.set(key,entry);
      entry.promise=Promise.resolve().then(()=>{
        controller.signal.throwIfAborted();
        return load(controller.signal);
      }).finally(()=>{if(inflight.get(key)===entry)inflight.delete(key);});
    }
    entry.users++;
    return new Promise((resolve,reject)=>{
      const abort=()=>{
        if (--entry.users===0 && inflight.get(key)===entry) {
          inflight.delete(key);
          entry.controller.abort();
        }
        reject(signal.reason);
      };
      signal.addEventListener('abort',abort,{once:true});
      entry.promise.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
    });
  }
  function options(signal) {
    return {method:'GET',credentials:'omit',referrerPolicy:'no-referrer',mode:'cors',redirect:'error',
      headers:{Accept:'application/vnd.github+json'},signal};
  }
  function remember(repo,value,until,direct,store=true) {
    const key=repo.url.toLowerCase(), prev=descriptions.get(key);
    // An old directory snapshot must not undo a newer direct read.
    if (prev?.direct && !direct && prev.until>host.performance.now()) return;
    if (!store) {
      descriptions.delete(key);
      try {host.localStorage.removeItem(storageKey(key));} catch {}
      return;
    }
    descriptions.set(key,{value,direct,until});
    if (value!==prev?.value) {
      try {host.localStorage.setItem(storageKey(key),value);} catch { /* session cache still works */ }
    }
  }
  function captureAbout(repository,info,until=host.performance.now()+centerSnapshotMs,store=true) {
    const repo=projectRepo(repository);
    if (!repo || info?.private!==false || typeof info.full_name!=='string' ||
        info.full_name.toLowerCase()!==(repo.owner+'/'+repo.repo).toLowerCase() ||
        !(typeof info.description==='string'||info.description===null)) return null;
    const value=(info.description??'').trim();
    remember(repo,value,until,true,store);return value;
  }
  function catalogAbout(repository,description,until) {
    const repo=projectRepo(repository);
    if (repo && typeof description==='string') remember(repo,description.trim(),until,false);
  }
  function about(repository) {
    const repo=projectRepo(repository);
    if (!repo) return null;
    const key=repo.url.toLowerCase(),cached=descriptions.get(key);
    if (cached) return {value:cached.value,fresh:cached.until>host.performance.now()};
    try {return {value:host.localStorage.getItem(storageKey(key)),fresh:false};}
    catch {return {value:null,fresh:false};}
  }
  async function readAbout(repository,signal) {
    const repo=projectRepo(repository);
    if (!repo) return null;
    const cached=about(repo.url);
    if (cached.fresh) return cached.value;
    try {
      return await shared(repo.api.toLowerCase(),signal,async active=>{
        const response=await request(repo.api,options(active));
        if (!response.ok || response.redirected || response.url && response.url!==repo.api) return null;
        const data=await response.json(); active.throwIfAborted();
        // Honour the origin's freshness window. The previous text remains
        // available for offline reading even after that window ends.
        const control=response.headers?.get('cache-control')||'';
        const maxAge=Number(control.match(/\bmax-age=(\d+)/i)?.[1]||0);
        const seconds=/\bno-(cache|store)\b/i.test(control)?0:Math.max(0,maxAge-Number(response.headers?.get('age')||0));
        return captureAbout(repo.url,data,host.performance.now()+seconds*1000,!/\bno-store\b/i.test(control));
      });
    } catch {return null;}
  }

  function captureRelease(repository,raw) {
    const version=parseSemVer(raw?.tag_name)?.version;
    const target=projectRelease(repository,version,{tag:raw?.tag_name});
    const entry=readPublicRelease(target,raw);
    if (!entry) return;
    missing.delete(target.key);
    const previous=releases.get(target.key);
    if (typeof entry.body==='string'||entry.body===null) releases.set(target.key,entry);
    else if (previous && (entry.id!==previous.id||entry.updatedAt && entry.updatedAt!==previous.updatedAt))
      releases.delete(target.key);
  }
  function cachedRelease(target) {
    const entry=releases.get(target.key);
    return entry && (target.releaseId==null||entry.id===target.releaseId)
      && (!target.updatedAt||target.updatedAt===entry.updatedAt) ? entry : null;
  }
  async function readRelease(target,signal,reload=false) {
    const cached=cachedRelease(target);
    if (!reload && cached) return {entry:cached};
    // Local candidates frequently have no corresponding public release yet.
    // Do not repeat the same 404 on every visit. A manual refresh, a newly
    // observed Release or a different Release ID must be able to replace it.
    const absent=missing.get(target.key);
    if (absent?.until<=host.performance.now()) missing.delete(target.key);
    if (!reload && absent?.until>host.performance.now() && absent.id===target.releaseId
        && absent.updatedAt===target.updatedAt) return {error:'missing'};
    return shared(target.key+':'+(target.releaseId??''),signal,async active=>{
      const prior=releases.get(target.key);
      const response=await request(target.endpoint,{...options(active),cache:reload?'reload':'default'});
      active.throwIfAborted();
      if (response.redirected || response.url && response.url!==target.endpoint) return {error:'identity'};
      if (!response.ok) {
        if (response.status===404 && (releases.get(target.key)??null)===cached) {
          releases.delete(target.key);
          missing.delete(target.key);
          const policy=response.headers?.get('cache-control')||'';
          if (!/\bno-(store|cache)\b/i.test(policy)) {
            const maxAge=policy.match(/\bmax-age=(\d+)/i);
            const ttl=maxAge?Math.max(0,+maxAge[1]-Number(response.headers?.get('age')||0))*1000:centerSnapshotMs;
            if (ttl>0) missing.set(target.key,{until:host.performance.now()+Math.min(ttl,centerSnapshotMs),
              id:target.releaseId,updatedAt:target.updatedAt});
          }
        }
        return {error:response.status===404?'missing':
          response.status===403||response.status===429?'limited':'unavailable'};
      }
      missing.delete(target.key);
      const data=await response.json();
      active.throwIfAborted();
      const entry=readPublicRelease(target,data);
      if (!entry) {
        if (releases.get(target.key)===cached) releases.delete(target.key);
        return {error:'identity'};
      }
      if (!(typeof entry.body==='string'||entry.body===null)) return {error:'unavailable'};
      // Ignore a reply overtaken by a different release under the same tag.
      const newer=releases.get(target.key);
      if (newer && newer!==prior) {
        if (newer.id!==entry.id) return {error:'identity'};
        if (Date.parse(newer.updatedAt)>Date.parse(entry.updatedAt)) return {entry:newer};
      }
      if (!/\bno-store\b/i.test(response.headers?.get('cache-control')||'')) releases.set(target.key,entry);
      else releases.delete(target.key);
      return {entry};
    });
  }
  return {about,readAbout,captureAbout,catalogAbout,captureRelease,cachedRelease,readRelease};
}
