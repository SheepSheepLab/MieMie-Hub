// Registry sessions are kept only in this iframe's memory, never in Catalog or storage.
export function registryBaseURL(value) {
  if (!value) return '';
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) throw Error('Registry 地址必须使用 HTTPS（本机开发可使用 HTTP）。');
  if (url.pathname !== '/' && url.pathname !== '') throw Error('Registry 地址请填写服务根地址。');
  return url.origin;
}

export function createRegistryClient({host, fetch: request = globalThis.fetch, crypto = globalThis.crypto, loginTimeoutMs = 300000, loginPollMs = 3000, defaultBaseURL = '', now = Date.now, onChange = () => {}} = {}) {
  const defaultBase = registryBaseURL(defaultBaseURL);
  let base = defaultBase, token = '', identity = null, disposed = false, loginOperation = null, loginController, cancelLogin = null, sessionEpoch = 0, loginEpoch = 0, sessionTimer;
  const controllers = new Set(), listeners = new Set();
  const notify = () => {for (const listener of [onChange, ...listeners]) {try {listener(identity);} catch (_) {}}};
  const clearSession = () => {const hadSession = Boolean(token || identity); clearTimeout(sessionTimer); token = ''; identity = null; ++sessionEpoch; if (hadSession) notify();};
  function currentIdentity() {
    if (identity?.expiresAt && Date.parse(identity.expiresAt) <= now()) clearSession();
    return identity;
  }
  function acceptIdentity(result) {
    if (!result?.profile || typeof result.profile.displayName !== 'string') throw Error('登录响应异常。');
    // Only the public profile contract enters UI state, even if a server sends extra fields.
    const profile = {displayName: result.profile.displayName, avatarUrl: typeof result.profile.avatarUrl === 'string' ? result.profile.avatarUrl : null};
    const expiresAt = result.expiresAt ?? identity?.expiresAt;
    if (expiresAt !== undefined && (!Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= now())) throw Error('Discord 登录会话已过期，请重新登录。');
    return {profile, isAdmin: result.isAdmin === true, isOwner: result.isOwner === true, banned: result.banned === true, canPublishOfficial: result.canPublishOfficial === true, canSubmit: result.canSubmit !== false, ...(expiresAt ? {expiresAt} : {})};
  }
  function watchExpiry() {
    clearTimeout(sessionTimer);
    if (identity?.expiresAt) {sessionTimer = setTimeout(() => {if (currentIdentity()) watchExpiry();}, Math.min(2147483647, Math.max(1, Date.parse(identity.expiresAt) - now()))); sessionTimer.unref?.();}
  }
  function setBase(value) {
    const next = registryBaseURL(value);
    if (next !== base) { ++loginEpoch; loginController?.abort(); cancelLogin?.(); for (const c of controllers) c.abort(); const hadSession = Boolean(identity); base = next; clearSession(); if (!hadSession) notify(); }
    return base;
  }
  async function readTransport(operation) {
    try {return await operation();}
    catch (error) {
      if (error instanceof TypeError) throw Object.assign(Error('在线服务暂时无法连接，请稍后重试。'), {code:'network_unavailable'});
      throw error;
    }
  }
  async function api(path, {method = 'GET', body, authenticated = false, signal} = {}) {
    if (signal?.aborted) throw Error('在线服务请求已取消。');
    if (disposed) throw Error('在线服务连接已关闭。');
    if (!base) throw Error('在线扩展服务暂未开放；本地扩展仍可正常使用。');
    if (!/^\/api\/[A-Za-z0-9/?=&%._+~-]+$/.test(path)) throw Error('在线服务请求路径无效。');
    currentIdentity();
    if (authenticated === true && !token) throw Error('请先使用 Discord 登录。');
    const requestBase = base, requestEpoch = sessionEpoch, requestToken = authenticated ? token : '';
    const isSearch = () => path.startsWith('/api/catalog?') && new URL(path, requestBase).searchParams.get('q');
    const controller = new AbortController(); controllers.add(controller);
    const cancelled = new Promise((_, reject) => controller.signal.addEventListener('abort', () => reject(Error('在线服务请求已取消。')), {once: true}));
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, {once: true});
    try {
      return await Promise.race([cancelled, (async () => {
        const headers = {Accept: 'application/json'};
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        if (requestToken) headers.Authorization = 'Bearer ' + requestToken;
        const response = await readTransport(() => request(requestBase + path, {method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: controller.signal, credentials: 'omit', mode: 'cors', redirect: 'error', referrerPolicy: 'no-referrer'}));
        if (disposed || controller.signal.aborted || base !== requestBase || sessionEpoch !== requestEpoch) throw Error('登录状态已改变，请重试。');
        if ((response.status === 414 || response.status === 431) && isSearch()) {
          // A proxy or the HTTP parser may return HTML or no body, before Registry sees the request.
          void response.body?.cancel?.().catch(() => {});
          throw Error('搜索请求过长（HTTP ' + response.status + '），请缩短搜索词后再试。');
        }
        if (response.status === 401 && requestToken) clearSession();
        if (!response.body?.getReader) throw Error('在线服务响应不可读取。');
        const reader = response.body.getReader();
        const decoder = new TextDecoder('utf-8', {fatal:true});
        const decode = (bytes, options) => {
          try {return decoder.decode(bytes, options);}
          catch (_) {throw Error('在线服务返回格式异常。');}
        };
        const parts = [];
        const cancelBody = () => {void reader.cancel().catch(() => {});};
        controller.signal.addEventListener('abort', cancelBody, {once:true});
        try {
          for (;;) {
            const {done,value} = await readTransport(() => reader.read());
            if (done) break;
            parts.push(decode(value,{stream:true}));
          }
          parts.push(decode());
        } finally {
          controller.signal.removeEventListener('abort', cancelBody);
          void reader.cancel().catch(() => {});
        }
        const text = parts.join('');
        let result; try {result = JSON.parse(text);} catch (_) {throw Error('在线服务返回格式异常。');}
        if (!response.ok) throw Error(typeof result?.error?.message === 'string' ? result.error.message : typeof result?.error === 'string' ? result.error : '在线服务请求失败（' + response.status + '）。');
        currentIdentity();
        if (disposed || controller.signal.aborted || base !== requestBase || sessionEpoch !== requestEpoch) throw Error('登录状态已改变，请重试。');
        // Catalog identity comes only from the Registry row, never its nested manifest.
        // Old Registry responses and unknown future values fail closed to community.
        if (/^\/api\/(catalog|submissions)(?:[/?]|$)/.test(path)) {
          if (!result || typeof result !== 'object' || Array.isArray(result)) throw Error('在线服务返回格式异常。');
          const entry = row => {
            if (!row || typeof row !== 'object' || Array.isArray(row)) throw Error('在线服务返回格式异常。');
            return {...row, classification: row.classification === 'official' ? 'official' : 'community'};
          };
          if (Array.isArray(result.items)) result.items = result.items.map(entry);
          else if (result.id) result = entry(result);
        }
        return result;
      })()]);
    } catch (error) {
      // Early HTTP rejection may not include CORS headers, leaving fetch with no readable status.
      if (error?.code === 'network_unavailable' && isSearch()) error.message = '没有收到响应，请检查网络或缩短搜索词后再试。';
      throw error instanceof Error ? error : Error('在线服务暂时无法连接，请稍后重试。');
    }
    finally {signal?.removeEventListener('abort', abort); controllers.delete(controller);}
  }
  function login({onAuthorizationUrl, signal} = {}) {
    if (loginOperation) return loginOperation;
    if (!base || disposed) return Promise.reject(Error('在线投稿服务暂未开放，请稍后重试。'));
    if (signal?.aborted) return Promise.reject(Error('登录已取消。'));
    // Open synchronously inside the click gesture; navigate only after state/PKCE preparation.
    const popup = onAuthorizationUrl ? null : host.open('about:blank', 'miemie-registry-login', 'popup,width=520,height=720');
    if (!onAuthorizationUrl && !popup) return Promise.reject(Error('登录窗口被浏览器阻止。请选择授权链接或扫码登录。'));
    const expectedOrigin = base, expectedLogin = ++loginEpoch;
    const retryable = error => ['network_unavailable','request_timeout'].includes(error?.code);
    const stageError = (stage,error) => Error('Discord 登录：'+stage+'失败。'+error.message+
      (retryable(error)?' 请检查网络或浏览器的跨站请求限制后重新登录。':''));
    const assertLogin = () => {
      if (signal?.aborted) throw Error('登录已取消。');
      if (disposed || base !== expectedOrigin || loginEpoch !== expectedLogin) throw Error('登录上下文已改变。');
    };
    const operation = new AbortController();
    loginController = operation;
    const abort = () => {operation.abort(); cancelLogin?.();};
    signal?.addEventListener('abort', abort, {once: true});
    loginOperation = (async () => {
      let listener, timer, closePoll, pollTimer, retryTimer, resumePolling, stopped = false;
      const retryPause = delay => new Promise((resolve,reject)=>{
        cancelLogin=()=>{clearTimeout(retryTimer);reject(Error('登录已取消。'));};
        retryTimer=setTimeout(resolve,delay);
      });
      try {
        const bytes = crypto.getRandomValues(new Uint8Array(32));
        const encode = data => host.btoa(String.fromCharCode(...data)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
        const verifier = encode(bytes);
        const challenge = encode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
        assertLogin();
        const started = await api('/api/auth/start', {method: 'POST', signal: operation.signal, body: {codeChallenge: challenge, returnOrigin: host.location.origin}}).catch(error=>{throw stageError('连接授权服务',error);});
        assertLogin();
        let auth;
        try {auth = new URL(started?.authorizationUrl);}
        catch (_) {throw Error('Discord 登录地址校验失败，授权服务返回格式异常。');}
        if (auth.origin !== expectedOrigin || auth.pathname !== '/api/auth/authorize' || auth.username || auth.password || auth.searchParams.get('requestId') !== started.requestId || typeof started.requestId !== 'string') throw Error('Discord 登录地址校验失败。');
        const polling = started.handoff === 'poll-v1';
        if (onAuthorizationUrl) {
          if (!polling) throw Error('当前在线服务不支持跨浏览器授权，请使用授权窗口登录。');
          if (!/^[A-Za-z0-9_-]{43}$/.test(started.requestId)) throw Error('Discord 登录地址校验失败。');
        }
        const result = await new Promise((resolve, reject) => {
          let exchanging = false, lastNetworkError;
          const finish = (error, value) => {if (stopped) return; stopped = true; clearTimeout(pollTimer); error ? reject(error) : resolve(value);};
          cancelLogin = () => finish(Error('登录已取消。'));
          // Consent can finish just before the request expires. Registry then
          // issues a separate one-use bridge. Check it on return, even when
          // this tab was suspended, and never overlap an in-flight poll.
          let expired = false;
          const expire = () => finish(lastNetworkError ? stageError('接收授权结果',lastNetworkError) : Error('Discord 登录授权已过期，请重新登录。'));
          // COOP may report a detached WindowProxy as closed while consent continues.
          // poll-v1 deliberately does not interpret popup.closed as OAuth cancellation.
          if (!polling) closePoll = setInterval(() => {if (popup.closed && !exchanging) finish(Error('登录窗口已关闭。'));}, 500);
          const detachedAndHidden = () => onAuthorizationUrl && host.document?.visibilityState === 'hidden';
          const poll = async () => {
            if (stopped || exchanging || detachedAndHidden()) return;
            const finalCheck = expired;
            clearTimeout(pollTimer); exchanging = true;
            try {
              assertLogin();
              const value = await api('/api/auth/complete', {method: 'POST', signal: operation.signal, body: {requestId: started.requestId, codeVerifier: verifier}});
              if (stopped) return;
              assertLogin();
              lastNetworkError = undefined;
              if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('授权服务返回格式异常。');
              if (value.status !== 'pending') finish(null, value);
            } catch (error) {
              // A backgrounded Tavern tab can briefly lose network while consent succeeds.
              // Retry only transport failures, never invalid/consumed handoffs or auth errors.
              if (retryable(error)) lastNetworkError = error;
              else finish(stageError('接收授权结果', error));
            }
            finally {
              exchanging = false;
              if (!stopped && finalCheck) expire();
              else if (!stopped && expired) void poll();
              else if (!stopped && !detachedAndHidden()) pollTimer = setTimeout(poll, loginPollMs);
            }
          };
          timer = setTimeout(() => {
            expired = true;
            if (stopped || exchanging) return;
            if (polling) void poll();
            else expire();
          }, loginTimeoutMs);
          listener = async event => {
            if (event.origin !== expectedOrigin || event.source !== popup || event.data?.type !== 'miemie-registry-auth' || event.data.requestId !== started.requestId || stopped) return;
            if (polling) {void poll(); return;}
            if (typeof event.data.code !== 'string' || !event.data.code || exchanging) return;
            exchanging = true;
            try {finish(null, await api('/api/auth/exchange', {method: 'POST', signal: operation.signal, body: {code: event.data.code, codeVerifier: verifier, requestId: started.requestId}}));}
            catch (error) {finish(error);}
          };
          if (popup) host.addEventListener('message', listener);
          if (polling) {
            resumePolling = () => {if (host.document?.visibilityState !== 'hidden') void poll();};
            host.addEventListener('focus', resumePolling);
            host.document?.addEventListener('visibilitychange', resumePolling);
          }
          if (popup) popup.location.href = auth.href;
          if (onAuthorizationUrl) {
            onAuthorizationUrl(auth.origin + auth.pathname + '?requestId=' + started.requestId);
            assertLogin();
          }
          if (polling) void poll();
        });
        assertLogin();
        if (typeof result?.token !== 'string' || !result.token || /[\s\u0000-\u001f\u007f]/.test(result.token)) throw Error('登录响应异常。');
        clearTimeout(timer);
        const nextIdentity = acceptIdentity(result);
        const expires = nextIdentity.expiresAt ? Date.parse(nextIdentity.expiresAt) : Infinity;
        function watchVerificationExpiry() {
          if (!Number.isFinite(expires)) return;
          const remaining = expires - now();
          if (remaining <= 0) operation.abort();
          else timer = setTimeout(watchVerificationExpiry, Math.min(remaining, 2147483647));
        }
        watchVerificationExpiry();
        token = result.token; ++sessionEpoch;
        // Verify the origin-bound session against the real current-user endpoint
        // before publishing the signed-in UI. No third-party cookie is required.
        try {
          let current;
          let delay = loginPollMs;
          while (true) {
            assertLogin();
            if (now() >= expires) throw Error('Discord 登录会话已过期，请重新登录。');
            try {
              current = await api('/api/me', {authenticated: true, signal: operation.signal});
              break;
            } catch (error) {
              assertLogin();
              if (now() >= expires) throw Error('Discord 登录会话已过期，请重新登录。');
              if (!retryable(error)) throw stageError('确认账号状态', error);
              await retryPause(Math.max(0, Math.min(delay, expires - now())));
              delay = Math.min(delay * 2, 30000);
            }
          }
          assertLogin();
          identity = acceptIdentity({...current, expiresAt: nextIdentity.expiresAt});
          watchExpiry(); notify(); return identity;
        } catch (error) {if (loginEpoch === expectedLogin) clearSession(); throw error;}
      } finally {
        operation.abort();
        loginController = null;
        stopped = true; clearTimeout(retryTimer); clearTimeout(timer); clearTimeout(pollTimer); clearInterval(closePoll);
        if (resumePolling) {
          host.removeEventListener('focus', resumePolling);
          host.document?.removeEventListener('visibilitychange', resumePolling);
        }
        if (listener) host.removeEventListener('message', listener);
        signal?.removeEventListener('abort', abort);
        cancelLogin = null; try {popup?.close();} catch (_) {}
      }
    })().finally(() => {loginOperation = null;});
    return loginOperation;
  }
  return {setBase, getBase: () => base, getDefaultBase: () => defaultBase, getIdentity: currentIdentity, api, login,
    subscribe(listener) {listeners.add(listener); return () => listeners.delete(listener);},
    async logout() {
      ++loginEpoch; loginController?.abort(); cancelLogin?.();
      // Hide authorized Catalog immediately; server revocation still sends the old session.
      const request = token ? api('/api/auth/logout', {method: 'POST', authenticated: true}) : Promise.resolve();
      clearSession();
      try {await request;} catch (_) {/* Local logout must succeed even while the service is offline. */}
    },
    async me() {const expectedSession = sessionEpoch; const result = await api('/api/me', {authenticated: true}); if (sessionEpoch !== expectedSession || disposed) throw Error('登录状态已改变，请重试。'); identity = acceptIdentity(result); watchExpiry(); notify(); return identity;},
    dispose() {disposed = true; ++loginEpoch; loginController?.abort(); cancelLogin?.(); for (const c of controllers) c.abort(); clearSession(); listeners.clear();},
  };
}
