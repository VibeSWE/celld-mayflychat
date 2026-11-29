// Artifact runtime bootstrap. This document has an opaque origin (iframe and
// CSP sandbox without allow-same-origin) and a CSP that blocks every network
// fetch, so artifact code cannot read the studio page, its #key or bearer, and
// cannot fetch, XHR, WebSocket, beacon, or load remote images, fonts or scripts.
// Artifact code shares this document, so nothing here is secret. Its one
// capability is a MessagePort to the studio's narrow, artifact-scoped bridge:
// storage, console output, allowlisted runtime libraries (React artifacts) and
// window.claude.complete, which the studio forwards to the wiki's AI proxy.
(() => {
  'use strict';
  let started = false;
  addEventListener('message', event => {
    if (started || event.source !== parent || event.data?.type !== 'mayfly-artifact-run') return;
    const { id, source, artifact } = event.data, port = event.ports?.[0], runtime = event.data.runtime === 'react' ? 'react' : 'html';
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id) || typeof source !== 'string' || !port) return;
    started = true;
    // CSP does not govern WebRTC, so a peer connection could reach any host
    // (STUN/TURN over UDP) and reveal the viewer's IP. Remove every RTC interface
    // permanently before artifact code exists. Nested frames cannot supply fresh
    // copies: frame-src 'none' leaves them inaccessible (SecurityError).
    for (const name of Object.getOwnPropertyNames(window)) {
      if (/^(?:webkit)?RTC/.test(name)) Object.defineProperty(window, name, { value: undefined, writable: false, configurable: false });
    }
    // Resource hints (<link rel=prerender|preconnect>) are partly outside CSP and
    // act on insertion, so they remain a residual leak channel; the frame sends
    // X-DNS-Prefetch-Control: off, and docs/artifacts.md documents the rest.
    let next = 0;
    const pending = new Map();
    port.onmessage = ({ data }) => {
      // Liveness check: only this document holds the port, so a navigated
      // frame cannot answer and the studio stops it.
      if (data?.op === 'ping') { port.postMessage({ op: 'pong', n: data.n }); return; }
      const request = pending.get(data?.id);
      if (!request) return;
      pending.delete(data.id);
      if (data.ok) request.resolve(data.result);
      else request.reject(new Error(String(data.error || 'Storage request failed')));
    };
    const call = (op, args) => new Promise((resolve, reject) => {
      const n = ++next;
      pending.set(n, { resolve, reject });
      port.postMessage({ id: n, op, ...args });
    });
    // Same method names and argument order as the commonly described
    // window.storage interface: personal unless `shared` is true.
    const storage = Object.freeze({
      get: (key, shared = false) => call('get', { key: String(key), shared: !!shared }),
      set: (key, value, shared = false) => call('set', { key: String(key), value: typeof value === 'string' ? value : String(value), shared: !!shared }),
      delete: (key, shared = false) => call('delete', { key: String(key), shared: !!shared }),
      list: (prefix = '', shared = false) => call('list', { prefix: String(prefix ?? ''), shared: !!shared }),
    });
    const info = Object.freeze({ id: String(artifact?.id || ''), title: String(artifact?.title || ''), version: Number(artifact?.version) || 0 });
    // Prompts go to the studio, which forwards them to this wiki's AI proxy when
    // the server operator configured one; otherwise the promise rejects.
    const complete = prompt => call('complete', { prompt: String(prompt) });
    Object.defineProperty(window, 'mayfly', { value: Object.freeze({ version: 1, artifact: info, storage, complete }) });
    Object.defineProperty(window, 'storage', { value: storage, writable: true, configurable: true });
    Object.defineProperty(window, 'claude', { value: Object.freeze({ complete }), writable: true, configurable: true });
    Object.defineProperty(window, '__mayflyReport', { value: (kind, message) => port.postMessage({ op: 'log', kind: String(kind).slice(0, 16), message: String(message).slice(0, 2000) }) });
    // Installed inside the written document: document.open() erases listeners
    // registered before it, but keeps the Window and its properties.
    const probe = '<script>(()=>{const r=window.__mayflyReport,s=v=>{try{return typeof v==="string"?v:v instanceof Error?v.stack||v.message:JSON.stringify(v)}catch{return String(v)}};'
      + 'addEventListener("error",e=>r("error",(e.message||"Error")+(e.lineno?" (line "+e.lineno+")":"")));'
      + 'addEventListener("unhandledrejection",e=>r("error","Unhandled rejection: "+s(e.reason)));'
      + 'for(const k of ["log","info","warn","error"]){const o=console[k].bind(console);console[k]=(...a)=>{try{r(k,a.map(s).join(" "))}catch{}o(...a)}}'
      + 'addEventListener("load",()=>setTimeout(()=>r("rendered","")),{once:true})})()</' + 'script>';
    if (runtime === 'react') {
      // React artifacts: a fixed shell, then the bundled runtime compiles and
      // renders the module. Libraries arrive as text over the port (the studio
      // fetches them from an allowlist) and are evaluated in this sandbox.
      const react = window.mayflyReactRuntime;
      const loaded = new Map();
      const loadLibrary = name => {
        if (!loaded.has(name)) loaded.set(name, call('library', { name: String(name) }).then(code => { (0, eval)(String(code)); }));
        return loaded.get(name);
      };
      document.open();
      document.write('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' + probe
        + '<style>html,body{margin:0;min-height:100%}body{font-family:ui-sans-serif,system-ui,sans-serif}</style></head><body><div id="root"></div></body></html>');
      document.close();
      const report = (kind, message) => window.__mayflyReport(kind, message);
      if (!react) { report('error', 'The React runtime is unavailable'); return; }
      react.run(source, { loadLibrary, report, root: document.getElementById('root') })
        .then(() => report('rendered', ''))
        .catch(error => report('error', String(error?.message || error)));
      return;
    }
    const doctype = /^﻿?\s*<!doctype[^>]*>/i.exec(source);
    const html = doctype ? doctype[0] + probe + source.slice(doctype[0].length) : probe + source;
    document.open();
    document.write(html);
    document.close();
  });
})();
