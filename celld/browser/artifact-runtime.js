// Studio side of the artifact runtime. Artifact source is posted to the
// sandboxed /static/artifact-frame document and never inserted into this page.
// The frame gets one MessagePort; every request on it is validated here and
// scoped to the running artifact. The wiki bearer never leaves this page.
const mayflyArtifactStorageLimits = { keyChars: 200, valueBytes: 1048576, perMinute: 600, concurrent: 16 };
const mayflyArtifactLogsPerMinute = 600;
const mayflyArtifactAILimits = { perMinute: 20, concurrent: 2, promptBytes: 262144 };
// Runtime libraries a React artifact may load, fetched once per studio page.
const mayflyArtifactLibraryNames = new Set(['react', 'sucrase', 'tailwind', 'lucide', 'recharts', 'mathjs', 'lodash', 'd3', 'papaparse', 'xlsx', 'chartjs', 'tone', 'mammoth', 'plotly', 'three']);
const mayflyArtifactLibraries = new Map();
function mayflyArtifactLibrary(name) {
  if (!mayflyArtifactLibraryNames.has(name)) return Promise.reject(new Error('Unknown runtime library'));
  if (!mayflyArtifactLibraries.has(name)) {
    const pending = fetch('/static/artifact-lib/' + name + '.js', { credentials: 'omit' }).then(r => { if (!r.ok) throw new Error('Runtime library ' + name + ' is unavailable'); return r.text(); });
    pending.catch(() => mayflyArtifactLibraries.delete(name));
    mayflyArtifactLibraries.set(name, pending);
  }
  return mayflyArtifactLibraries.get(name);
}
function mayflyArtifactKey(key) {
  if (typeof key !== 'string' || !key || [...key].length > mayflyArtifactStorageLimits.keyChars || /[\s/\\'"\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(key))
    throw new Error('Storage keys are 1-200 characters without whitespace, slashes or quotes');
  return key;
}
// Personal storage has no account to belong to; it stays in this browser,
// scoped by wiki and artifact. Shared storage lives in the wiki.
function mayflyPersonalStore(scope) {
  const prefix = 'mayfly-artifact:' + scope + ':';
  const area = () => { try { return window.localStorage; } catch { throw new Error('Personal storage is unavailable in this browser'); } };
  return {
    get(key) { const value = area().getItem(prefix + key); return value === null ? null : value; },
    set(key, value) { try { area().setItem(prefix + key, value); } catch { throw new Error('Personal storage is full or unavailable'); } },
    delete(key) { const s = area(), had = s.getItem(prefix + key) !== null; s.removeItem(prefix + key); return had; },
    list(start) { const s = area(), keys = []; for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k?.startsWith(prefix + start)) keys.push(k.slice(prefix.length)); } return keys.sort(); },
  };
}
/**
 * Run an HTML artifact. Returns {frame, stop()}.
 * options: artifact {id,title,version,content,type}, shared {get,set,delete,list} async server calls,
 * personal store, complete(prompt) async AI proxy call, onLog(kind,message), onState(state,message).
 */
function mayflyRunArtifact(container, { artifact, shared, personal, complete, onLog = () => {}, onState = () => {} }) {
  const id = crypto.randomUUID(), channel = new MessageChannel(), frame = document.createElement('iframe');
  frame.title = (artifact.title || 'Artifact') + ' (sandboxed)';
  frame.sandbox = 'allow-scripts allow-forms allow-modals';
  frame.referrerPolicy = 'no-referrer';
  frame.className = 'studio-runtime-frame';
  frame.setAttribute('allow', "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; display-capture 'none'; usb 'none'; serial 'none'; bluetooth 'none'; payment 'none'");
  let loads = 0, rendered = false, stopped = false, active = 0, window0 = Date.now(), used = 0, pings = 0, libraries = 0;
  let aiActive = 0, aiWindow = Date.now(), aiUsed = 0, logWindow = Date.now(), logUsed = 0;
  const alive = new Map();
  const port = channel.port1;
  const stop = (state = 'stopped', message = '') => {
    if (stopped) return;
    stopped = true; port.close(); frame.remove(); onState(state, message);
  };
  const reply = (requestID, ok, value) => { if (!stopped) port.postMessage(ok ? { id: requestID, ok: true, result: value } : { id: requestID, ok: false, error: value }); };
  port.onmessage = async ({ data }) => {
    if (stopped || !data || typeof data !== 'object') return;
    if (data.op === 'pong') { alive.get(data.n)?.(); alive.delete(data.n); return; }
    if (data.op === 'log') {
      if (data.kind === 'rendered') { rendered = true; onState('running', ''); return; }
      // Console output is bounded too, so a flooding artifact cannot stall the studio.
      if (Date.now() - logWindow > 60000) { logWindow = Date.now(); logUsed = 0; }
      if (++logUsed > mayflyArtifactLogsPerMinute) { if (logUsed === mayflyArtifactLogsPerMinute + 1) onLog('warn', 'Console output limit reached; further messages this minute are dropped.'); return; }
      onLog(String(data.kind || 'log'), String(data.message || ''));
      return;
    }
    const requestID = data.id;
    if (!Number.isSafeInteger(requestID)) return;
    if (data.op === 'library') {
      if (++libraries > 20) return reply(requestID, false, 'Too many runtime library requests');
      return mayflyArtifactLibrary(String(data.name)).then(code => reply(requestID, true, code), error => reply(requestID, false, String(error.message)));
    }
    if (data.op === 'complete') {
      if (Date.now() - aiWindow > 60000) { aiWindow = Date.now(); aiUsed = 0; }
      if (typeof data.prompt !== 'string' || new TextEncoder().encode(data.prompt).length > mayflyArtifactAILimits.promptBytes) return reply(requestID, false, 'Prompts must be text of at most 256 KiB');
      if (!complete) return reply(requestID, false, 'window.claude.complete is not available here');
      if (++aiUsed > mayflyArtifactAILimits.perMinute || aiActive >= mayflyArtifactAILimits.concurrent) return reply(requestID, false, 'AI rate limit reached; retry later');
      aiActive++;
      onLog('info', 'AI request sent (' + data.prompt.length + ' characters)');
      try { return reply(requestID, true, await complete(data.prompt)); }
      catch (error) { return reply(requestID, false, String(error?.message || 'AI request failed').slice(0, 300)); }
      finally { aiActive--; }
    }
    if (Date.now() - window0 > 60000) { window0 = Date.now(); used = 0; }
    if (++used > mayflyArtifactStorageLimits.perMinute || active >= mayflyArtifactStorageLimits.concurrent) return reply(requestID, false, 'Storage rate limit reached; retry later');
    active++;
    try {
      const shareFlag = data.shared === true, store = shareFlag ? shared : personal;
      if (data.op === 'list') {
        const prefix = typeof data.prefix === 'string' && data.prefix.length <= 200 ? data.prefix : '';
        return reply(requestID, true, { keys: await store.list(prefix), prefix, shared: shareFlag });
      }
      const key = mayflyArtifactKey(data.key);
      if (data.op === 'get') { const value = await store.get(key); return reply(requestID, true, value === null ? null : { key, value, shared: shareFlag }); }
      if (data.op === 'set') {
        if (typeof data.value !== 'string' || new TextEncoder().encode(data.value).length > mayflyArtifactStorageLimits.valueBytes) throw new Error('Values must be strings of at most 1 MiB');
        await store.set(key, data.value);
        return reply(requestID, true, { key, value: data.value, shared: shareFlag });
      }
      if (data.op === 'delete') return reply(requestID, true, { key, deleted: !!await store.delete(key), shared: shareFlag });
      reply(requestID, false, 'Unknown storage operation');
    } catch (error) { reply(requestID, false, String(error?.message || 'Storage request failed').slice(0, 300)); }
    finally { active--; }
  };
  frame.addEventListener('load', () => {
    loads++;
    if (loads === 1) {
      frame.contentWindow?.postMessage({ type: 'mayfly-artifact-run', id, source: artifact.content, runtime: artifact.type === 'react' ? 'react' : 'html',
        artifact: { id: artifact.id, title: artifact.title, version: artifact.version } }, '*', [channel.port2]);
      return;
    }
    // document.open/close in the runtime fires another load, so a load alone
    // proves nothing. Only the runtime document holds the port: if it no longer
    // answers, the artifact navigated its frame (possibly carrying data in the
    // URL), and it is stopped.
    const n = ++pings;
    const timer = setTimeout(() => { alive.delete(n); stop('blocked', 'The artifact navigated away from its sandbox (or stopped responding), so it was stopped.'); }, 5000);
    alive.set(n, () => clearTimeout(timer));
    port.postMessage({ op: 'ping', n });
  });
  const timer = setTimeout(() => { if (!rendered && !stopped) onState('slow', 'The artifact is still loading.'); }, 10000);
  frame.src = '/static/artifact-frame';
  container.replaceChildren(frame);
  onState('starting', '');
  return { frame, stop: () => { clearTimeout(timer); stop(); } };
}
