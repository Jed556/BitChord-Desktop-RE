(() => {
  if (location.hostname !== 'open.spotify.com' || window.__bitChordTokenHook?.version === 2) return;
  // Diagnostics contain counters/status only. Credentials stay inside this closure
  // and the origin-checked native command; never put them in logs or DOM attributes.
  const status = { version: 2, reports: 0, failures: 0, source: null, lastError: null };
  window.__bitChordTokenHook = status;
  const anonymousTokens = new Set();
  let pending = {}, sending = false, retryTimer, retries = 0;
  let lastBearer = '', lastExpiry = 0, lastClient = '', lastVersion = '';

  const retry = () => {
    if (++retries <= 50 && !retryTimer) retryTimer = setTimeout(flush, 100);
  };
  const flush = () => {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    if (sending || !Object.keys(pending).length) return;
    const bridge = window.__TAURI_INTERNALS__;
    if (typeof bridge?.invoke !== 'function') {
      status.lastError = 'bridge-unavailable';
      retry();
      return;
    }
    const payload = pending;
    pending = {};
    sending = true;
    void Promise.resolve().then(() => bridge.invoke('desktop_provider_token', { payload }))
      .then(() => {
        status.reports++;
        status.lastError = null;
        retries = 0;
        sending = false;
        flush();
      }, () => {
        status.failures++;
        status.lastError = 'report-failed';
        pending = { ...payload, ...pending };
        sending = false;
        retry();
      });
  };
  const report = (payload, source) => {
    if (!payload || typeof payload !== 'object') return;
    const clean = {};
    const bearer = payload.accessToken;
    if (payload.isAnonymous === true && typeof bearer === 'string') {
      anonymousTokens.add(bearer);
      if (anonymousTokens.size > 8) anonymousTokens.delete(anonymousTokens.values().next().value);
    } else if (typeof bearer === 'string' && bearer.length >= 10 && bearer.length < 8192 && !anonymousTokens.has(bearer)) {
      const expiry = Number(payload.accessTokenExpirationTimestampMs) || Date.now() + 300_000;
      if (bearer !== lastBearer || (source !== 'request' && expiry !== lastExpiry)) {
        clean.accessToken = lastBearer = bearer;
        clean.captureSource = source;
        clean.accessTokenExpirationTimestampMs = lastExpiry = expiry;
        if (payload.isAnonymous === false) clean.isAnonymous = false;
      }
    }
    if (typeof payload.clientToken === 'string' && payload.clientToken !== lastClient) {
      clean.clientToken = lastClient = payload.clientToken;
    }
    if (typeof payload.appVersion === 'string' && payload.appVersion && payload.appVersion !== lastVersion) {
      clean.appVersion = lastVersion = payload.appVersion;
    }
    if (!Object.keys(clean).length) return;
    status.source = source;
    pending = { ...pending, ...clean, userAgent: navigator.userAgent };
    retries = 0;
    flush();
  };
  const spotifyUrl = (input) => {
    try {
      const url = new URL(String(input), location.href);
      return url.protocol === 'https:' && (url.hostname === 'spotify.com' || url.hostname.endsWith('.spotify.com')) ? url : null;
    } catch { return null; }
  };
  const requestHeaders = (input, headers) => {
    if (!spotifyUrl(input)) return;
    const bearer = headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
    report({ accessToken: bearer, clientToken: headers.get('client-token'), appVersion: headers.get('spotify-app-version') }, 'request');
  };
  const response = (input, value) => {
    const url = spotifyUrl(input);
    if (!url) return;
    if (url.pathname === '/api/token' || url.pathname === '/get_access_token') report(value, 'response');
    if (url.hostname === 'clienttoken.spotify.com' && value?.granted_token?.token)
      report({ clientToken: value.granted_token.token }, 'response');
  };
  const original = window.fetch;
  window.fetch = async function (input, init) {
    const url = input instanceof Request ? input.url : String(input);
    try { requestHeaders(url, new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))); } catch {}
    const result = await original.apply(this, arguments);
    const parsed = spotifyUrl(url);
    if (parsed && (parsed.pathname === '/api/token' || parsed.pathname === '/get_access_token' || parsed.hostname === 'clienttoken.spotify.com'))
      void result.clone().json().then(body => response(url, body)).catch(() => {});
    return result;
  };
  const requests = new WeakMap();
  const open = XMLHttpRequest.prototype.open, setHeader = XMLHttpRequest.prototype.setRequestHeader, send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function () {
    const result = open.apply(this, arguments);
    requests.set(this, { url: String(arguments[1]), headers: new Headers() });
    return result;
  };
  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    const result = setHeader.apply(this, arguments);
    try { requests.get(this)?.headers.append(name, value); } catch {}
    return result;
  };
  XMLHttpRequest.prototype.send = function () {
    const request = requests.get(this);
    if (request) {
      requestHeaders(request.url, request.headers);
      this.addEventListener('loadend', () => {
        try { response(request.url, typeof this.response === 'object' ? this.response : JSON.parse(this.responseText)); } catch {}
      }, { once: true });
    }
    return send.apply(this, arguments);
  };
  const cached = () => {
    try {
      const text = document.getElementById('session')?.textContent?.trim();
      if (text && text.length < 200_000) {
        let value;
        try { value = JSON.parse(text); } catch { value = JSON.parse(atob(text)); }
        report(value, 'bootstrap');
      }
    } catch {}
    try {
      for (const key of Object.keys(localStorage)) {
        const value = localStorage.getItem(key);
        if (!value || value.length > 200_000) continue;
        try { report(JSON.parse(value), 'storage'); } catch {}
      }
    } catch {}
    flush();
  };
  cached();
  window.addEventListener('DOMContentLoaded', cached, { once: true });
  window.addEventListener('load', cached, { once: true });
})();
