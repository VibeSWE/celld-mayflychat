// Artifact Studio: lists, edits and runs a wiki's artifacts. Content is
// untrusted collaborator data: designs are drawn by the design editor through
// DOM APIs, Markdown goes through the sanitizing wiki renderer, and HTML runs
// and React artifacts run only in the sandboxed runtime frame (see artifact-runtime.js).
(() => {
  'use strict';
  const $ = id => document.getElementById(id), wikiID = document.body.dataset.wikiId;
  const encode = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const decode = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const el = (tag, text, cls) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (cls) node.className = cls; return node; };
  const kinds = { design: 'Wireframe', html: 'HTML app', react: 'React app', markdown: 'Document' };
  const status = (message, error = false) => { $('studio-status').textContent = message; $('studio-status').classList.toggle('studio-error', error); };
  const run = fn => async event => { try { await fn(event); } catch (error) { status(error.message, true); } };
  let auth = '', key = '', list = [], current = null, dirty = false, saving = null, autosave = 0, surface = null, conflictRemote = null;

  const htmlStarter = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Shared counter</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; display: grid; place-items: center; min-height: 100vh; margin: 0; }
  button { font: inherit; padding: .6rem 1.2rem; border-radius: 8px; border: 1px solid #888; cursor: pointer; }
</style>
</head>
<body>
<main>
  <h1>Votes: <span id="count">…</span></h1>
  <button id="vote">+1</button>
  <p><small>Stored with <code>window.storage</code> (shared with everyone who has this wiki link).</small></p>
</main>
<script>
  const show = async () => {
    const item = await window.storage.get('votes', true);
    document.getElementById('count').textContent = item ? item.value : '0';
  };
  document.getElementById('vote').addEventListener('click', async () => {
    const item = await window.storage.get('votes', true);
    await window.storage.set('votes', String(Number(item?.value || 0) + 1), true);
    show();
  });
  show();
<\/script>
</body>
</html>
`;
  const reactStarter = `import { useEffect, useState } from 'react';
import { Heart, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

// A React component, styled with Tailwind classes. Shared storage lives in
// this wiki; window.claude.complete works when the server has an AI proxy.
export default function App() {
  const [likes, setLikes] = useState(null);
  useEffect(() => { window.storage.get('likes', true).then(item => setLikes(Number(item?.value || 0))); }, []);
  const save = async next => { setLikes(next); await window.storage.set('likes', String(next), true); };
  return (
    <div className="min-h-screen grid place-items-center bg-slate-50 p-6">
      <Card className="w-full max-w-sm">
        <CardHeader><CardTitle>Shared likes</CardTitle></CardHeader>
        <CardContent className="flex items-center gap-3">
          <span className="text-4xl font-bold tabular-nums">{likes ?? '…'}</span>
          <Button onClick={() => save((likes || 0) + 1)}><Heart className="mr-2 h-4 w-4" />Like</Button>
          <Button variant="outline" size="icon" aria-label="Reset" onClick={() => save(0)}><RotateCcw className="h-4 w-4" /></Button>
        </CardContent>
      </Card>
    </div>
  );
}
`;
  const markdownStarter = '# New document\n\nWrite **Markdown** here. Mermaid and HTML fences preview on demand.\n';

  async function derive(raw) {
    if (raw.length !== 32) throw new Error('The complete link needs its 32-byte key after #.');
    const material = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveBits']);
    const bits = (info, size) => crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: new TextEncoder().encode(info) }, material, size * 8);
    const [id, token] = await Promise.all([bits('mayfly wiki id', 16), bits('mayfly wiki auth', 32)]);
    return { id: encode(id), auth: encode(token) };
  }
  async function api(path, options = {}) {
    const headers = new Headers(options.headers || {}); headers.set('Authorization', 'Bearer ' + auth);
    const response = await fetch('/w/' + wikiID + path, { ...options, headers, redirect: 'error' });
    if (response.status === 204) return null;
    const raw = await response.text(); let body; try { body = JSON.parse(raw); } catch { body = { error: raw }; }
    if (!response.ok) { const error = new Error(body.error || 'Request failed'); error.status = response.status; error.body = body; throw error; }
    return body;
  }
  const send = (method, body, version) => ({ method, headers: { 'Content-Type': 'application/json', ...(version ? { 'If-Match': '"' + version + '"' } : {}) }, body: JSON.stringify(body) });
  const author = () => { try { return localStorage.getItem('mayfly-artifact-author') || 'browser'; } catch { return 'browser'; } };
  const artifactURL = artifactID => location.origin + '/w/' + wikiID + '/artifacts?' + new URLSearchParams({ artifact: artifactID }) + '#' + key;
  const ago = iso => { const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000); return s < 60 ? 'just now' : s < 3600 ? Math.floor(s / 60) + 'm ago' : s < 86400 ? Math.floor(s / 3600) + 'h ago' : new Date(iso).toLocaleDateString(); };

  // ---------- list ----------
  async function loadList() {
    list = (await api('/artifacts')).artifacts;
    renderList();
    return list;
  }
  function renderList() {
    const filter = $('studio-filter').value.trim().toLowerCase(), ul = $('studio-list');
    const rows = list.filter(a => !filter || a.title.toLowerCase().includes(filter) || kinds[a.type].toLowerCase().includes(filter));
    ul.replaceChildren(...rows.map(a => {
      const li = el('li'), button = el('button', undefined, 'studio-list-item');
      button.type = 'button';
      if (current?.id === a.id) button.setAttribute('aria-current', 'true');
      button.append(el('span', a.title, 'studio-list-title'), el('span', kinds[a.type] + ' · v' + a.version + ' · ' + ago(a.updated_at), 'studio-list-meta'));
      button.addEventListener('click', run(() => openArtifact(a.id)));
      li.append(button); return li;
    }));
    if (!rows.length) ul.append(el('li', list.length ? 'No matches.' : 'No artifacts yet.', 'studio-list-empty'));
  }

  // ---------- open & mount ----------
  function confirmLeave() { return !dirty || window.confirm('Discard unsaved changes to “' + current.title + '”?'); }
  async function openArtifact(artifactID, { replace = false } = {}) {
    if (current?.id !== artifactID && !confirmLeave()) return;
    const artifact = await api('/artifacts/' + artifactID);
    show(artifact);
    const url = new URL(location.href); url.searchParams.set('artifact', artifactID);
    history[replace ? 'replaceState' : 'pushState'](null, '', url);
    closeNav();
  }
  function unmount() { surface?.destroy(); surface = null; clearTimeout(autosave); }
  function show(artifact) {
    unmount();
    current = artifact; dirty = false; conflictRemote = null;
    $('studio-empty').hidden = true; $('studio-editor').hidden = false; $('studio-conflict').hidden = true;
    $('studio-kind').textContent = kinds[artifact.type];
    $('studio-kind').dataset.kind = artifact.type;
    $('studio-title').value = artifact.title;
    $('studio-run').hidden = artifact.type !== 'html' && artifact.type !== 'react';
    document.title = artifact.title + ' · Mayfly Artifacts';
    const mount = { design: mountDesign, html: mountHTML, react: mountHTML, markdown: mountMarkdown }[artifact.type];
    surface = mount($('studio-surface'), artifact);
    showVersion();
    renderList();
  }
  function showVersion() {
    $('studio-version').textContent = 'v' + current.version;
    $('studio-version').title = 'Saved by ' + current.author + ' · ' + current.updated_at;
    $('studio-save-state').textContent = saving ? 'Saving…' : dirty ? 'Unsaved changes' : 'Saved';
    $('studio-save-state').dataset.state = saving ? 'saving' : dirty ? 'dirty' : 'saved';
  }
  function changed() {
    dirty = true; showVersion();
    clearTimeout(autosave);
    if (!conflictRemote) autosave = setTimeout(() => void save().catch(error => status(error.message, true)), 1500);
  }

  function mountDesign(container, artifact) {
    const host = el('div', undefined, 'studio-design');
    container.replaceChildren(host);
    let doc;
    try { doc = mayflyDesignNormalize(JSON.parse(artifact.content)); } catch { doc = mayflyDesignBlank('phone'); status('This design could not be read; showing a blank canvas.', true); }
    const editor = mayflyDesignEditor(host, { document: doc, onChange: changed });
    return {
      content: () => editor.getDocument(),
      replace: content => editor.setDocument(mayflyDesignNormalize(JSON.parse(content)), { preserveView: true }),
      exports: () => [
        ['Download SVG', () => download(current.title + '.svg', editor.exportSVG(), 'image/svg+xml')],
        ['Download HTML prototype', () => download(current.title + '.html', editor.exportHTML(), 'text/html')],
        ['Download design JSON', () => download(current.title + '.design.json', JSON.stringify(editor.getDocument(), null, 2), 'application/json')],
        ['New HTML app from prototype', async () => {
          const created = await api('/artifacts', send('POST', { type: 'html', title: current.title + ' prototype', content: editor.exportHTML(), author: author() }));
          await loadList(); await openArtifact(created.id); status('Created an HTML app from the prototype.');
        }],
      ],
      focus: () => editor.focus(),
      destroy: () => editor.destroy(),
    };
  }
  function codeArea(value, label) {
    const area = el('textarea', undefined, 'studio-code');
    area.value = value; area.spellcheck = false; area.setAttribute('aria-label', label);
    area.addEventListener('keydown', event => {
      if (event.key !== 'Tab' || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.shiftKey) return; // Shift+Tab leaves the editor.
      event.preventDefault();
      area.setRangeText('  ', area.selectionStart, area.selectionEnd, 'end');
      area.dispatchEvent(new Event('input'));
    });
    return area;
  }
  function mountHTML(container, artifact) {
    const split = el('div', undefined, 'studio-split'), left = el('div', undefined, 'studio-pane'), right = el('div', undefined, 'studio-pane studio-preview-pane');
    const react = artifact.type === 'react';
    const area = codeArea(artifact.content, react ? 'React component source (JSX or TSX)' : 'HTML source');
    const notice = el('div', undefined, 'studio-run-notice');
    notice.append(el('p', 'Run executes this artifact’s code in an isolated sandbox with no network access. It cannot read this page or the wiki link, but it can show misleading content.'),
      el('p', 'Shared storage writes go to this wiki; personal storage stays in this browser.' + (react ? ' React, Tailwind, shadcn-style components and the libraries claude.ai artifacts use (recharts, d3, Plotly, three, Chart.js and more) are bundled.' : ''), 'meta'));
    const start = el('button', 'Run artifact', 'primary'); start.type = 'button'; notice.append(start);
    const viewport = el('div', undefined, 'studio-runtime'), logs = el('ol', undefined, 'studio-console');
    logs.setAttribute('aria-label', 'Artifact console');
    viewport.append(notice);
    right.append(viewport, logs); left.append(area); split.append(left, right);
    container.replaceChildren(split);
    let runner = null;
    const log = (kind, message) => {
      const li = el('li', message, 'studio-log studio-log-' + kind.replace(/[^a-z]/g, ''));
      logs.append(li); while (logs.children.length > 200) logs.firstChild.remove();
      li.scrollIntoView({ block: 'nearest' });
    };
    const store = mayflyPersonalStore(wikiID + ':' + artifact.id);
    const shared = {
      get: async k => { try { return (await api('/artifacts/' + current.id + '/storage/' + encodeURIComponent(k))).value; } catch (error) { if (error.status === 404 && error.body?.error === 'Storage key not found') return null; throw error; } },
      set: async (k, v) => { await api('/artifacts/' + current.id + '/storage/' + encodeURIComponent(k), send('PUT', { value: v })); },
      delete: async k => (await api('/artifacts/' + current.id + '/storage/' + encodeURIComponent(k), { method: 'DELETE' })).deleted,
      list: async prefix => (await api('/artifacts/' + current.id + '/storage?' + new URLSearchParams({ prefix }))).keys,
    };
    const stop = () => { runner?.stop(); runner = null; viewport.replaceChildren(notice); $('studio-run').textContent = 'Run'; };
    const launch = () => {
      runner?.stop(); logs.replaceChildren();
      runner = mayflyRunArtifact(viewport, { artifact: { ...current, content: area.value }, shared, personal: store, onLog: log,
        complete: async prompt => (await api('/artifacts/' + current.id + '/complete', send('POST', { prompt }))).completion,
        onState: (state, message) => {
          if (state === 'blocked') { runner = null; viewport.replaceChildren(notice); log('error', message); status(message, true); $('studio-run').textContent = 'Run'; }
          else if (state === 'slow') log('warn', message);
        } });
      $('studio-run').textContent = 'Stop';
    };
    start.addEventListener('click', launch);
    area.addEventListener('input', changed);
    return {
      content: () => area.value,
      // A collaborator's (or an older) version never runs without a new Run click.
      replace: content => { area.value = content; if (runner) { stop(); log('warn', 'The source changed, so the running artifact was stopped. Review it, then Run again.'); status('A different version was loaded and the running artifact was stopped. Review the source, then Run it again.', true); } },
      toggleRun: () => runner ? stop() : launch(),
      exports: () => [react ? ['Download .jsx', () => download(current.title + '.jsx', area.value, 'text/javascript')] : ['Download .html', () => download(current.title + '.html', area.value, 'text/html')]],
      focus: () => area.focus(),
      destroy: () => runner?.stop(),
    };
  }
  function mountMarkdown(container, artifact) {
    const split = el('div', undefined, 'studio-split'), left = el('div', undefined, 'studio-pane'), right = el('div', undefined, 'studio-pane studio-doc prose');
    const area = codeArea(artifact.content, 'Markdown source');
    left.append(area); split.append(left, right); container.replaceChildren(split);
    let timer = 0;
    const render = () => { try { right.replaceChildren(wikiMarkdown(area.value, {}, { sections: false })); } catch { right.replaceChildren(el('p', 'Preview unavailable.', 'meta')); } };
    area.addEventListener('input', () => { changed(); clearTimeout(timer); timer = setTimeout(render, 250); });
    render();
    return {
      content: () => area.value,
      replace: content => { area.value = content; render(); },
      exports: () => [['Download .md', () => download(current.title + '.md', area.value, 'text/markdown')]],
      focus: () => area.focus(),
      destroy: () => clearTimeout(timer),
    };
  }
  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type: type + ';charset=utf-8' })), a = el('a');
    a.href = url; a.download = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').slice(0, 120);
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  // ---------- save, conflicts, live updates ----------
  async function save({ force = false } = {}) {
    if (!current || saving) return saving;
    clearTimeout(autosave);
    const target = current, title = $('studio-title').value.trim() || target.title;
    const body = { title, content: surface.content(), author: author() };
    saving = (async () => {
      showVersion();
      try {
        const version = force && conflictRemote ? conflictRemote.version : target.version;
        const saved = await api('/artifacts/' + target.id, send('PUT', body, version));
        if (current !== target) return;
        const same = JSON.stringify(body.content) === JSON.stringify(surface.content()) && $('studio-title').value.trim() === title;
        current = { ...saved }; conflictRemote = null; $('studio-conflict').hidden = true;
        dirty = !same;
        status(saved.warnings?.length ? saved.warnings.join(' ') : '', !!saved.warnings?.length);
        const row = list.find(a => a.id === saved.id);
        if (row) Object.assign(row, { title: saved.title, version: saved.version, updated_at: saved.updated_at });
        renderList();
      } catch (error) {
        if (error.status === 412) await conflict(target); else throw error;
      } finally { saving = null; showVersion(); }
    })();
    return saving;
  }
  async function conflict(target) {
    const remote = await api('/artifacts/' + target.id);
    if (current !== target) return;
    conflictRemote = remote;
    $('studio-conflict-text').textContent = '“' + remote.title + '” was changed by ' + remote.author + ' (now v' + remote.version + '). Your edits are not saved.';
    $('studio-conflict').hidden = false;
  }
  async function refresh() {
    if (document.hidden || !auth) return;
    try {
      const before = current;
      await loadList();
      if (!before || current !== before || saving) return;
      const row = list.find(a => a.id === before.id);
      if (!row) { status('This artifact was deleted by another participant.', true); return; }
      if (row.version <= before.version) return;
      const remote = await api('/artifacts/' + before.id);
      if (current !== before || remote.version <= current.version) return;
      if (dirty) { conflictRemote = remote; await conflict(before); return; }
      current = remote; surface.replace(remote.content); $('studio-title').value = remote.title; showVersion();
      status('Updated to v' + remote.version + ' from ' + remote.author + '.');
    } catch (error) { if (error.status === 401 || error.status === 404) status(error.message, true); }
  }
  async function showHistory() {
    const ol = $('studio-history-list'); ol.replaceChildren(el('li', 'Loading…'));
    $('studio-history-dialog').showModal();
    const { versions } = await api('/artifacts/' + current.id + '/versions');
    ol.replaceChildren(...versions.map(v => {
      const li = el('li'), load = el('button', v.version === current.version ? 'Current' : 'Load into editor');
      load.type = 'button'; load.disabled = v.version === current.version;
      load.addEventListener('click', run(async () => {
        const old = await api('/artifacts/' + current.id + '?' + new URLSearchParams({ version: String(v.version) }));
        surface.replace(old.content); changed(); clearTimeout(autosave);
        $('studio-history-dialog').close(); status('Loaded v' + v.version + '. Save to make it the current version.');
      }));
      li.append(el('strong', 'v' + v.version + ' · ' + v.title), el('span', ' ' + v.author + ' · ' + new Date(v.created_at).toLocaleString() + ' · ' + Math.ceil(v.bytes / 1024) + ' KiB', 'meta'), load);
      return li;
    }));
  }
  function closeNav() { document.body.classList.remove('studio-nav-open'); $('studio-nav-toggle').setAttribute('aria-expanded', 'false'); }

  // ---------- wiring ----------
  $('studio-filter').addEventListener('input', renderList);
  $('studio-nav-toggle').addEventListener('click', () => { const open = document.body.classList.toggle('studio-nav-open'); $('studio-nav-toggle').setAttribute('aria-expanded', String(open)); });
  for (const radio of document.querySelectorAll('input[name=studio-new-type]')) radio.addEventListener('change', () => { $('studio-new-preset-label').hidden = document.querySelector('input[name=studio-new-type]:checked').value !== 'design'; });
  $('studio-new').addEventListener('submit', run(async event => {
    event.preventDefault();
    if (!confirmLeave()) return;
    const type = document.querySelector('input[name=studio-new-type]:checked').value;
    const content = type === 'design' ? mayflyDesignBlank($('studio-new-preset').value) : type === 'html' ? htmlStarter : type === 'react' ? reactStarter : markdownStarter;
    const created = await api('/artifacts', send('POST', { type, title: $('studio-new-title').value, content, author: author() }));
    $('studio-new-title').value = '';
    dirty = false; await loadList(); await openArtifact(created.id);
    status('Created ' + kinds[type].toLowerCase() + ' “' + created.title + '”.');
  }));
  $('studio-title').addEventListener('input', changed);
  $('studio-save').addEventListener('click', run(() => save()));
  $('studio-run').addEventListener('click', () => surface?.toggleRun?.());
  $('studio-copy').addEventListener('click', run(async () => { await navigator.clipboard.writeText(artifactURL(current.id)); status('Artifact link copied. It includes the wiki key: anyone with it can edit this wiki.'); }));
  $('studio-history').addEventListener('click', run(showHistory));
  $('studio-conflict-theirs').addEventListener('click', run(async () => { const remote = conflictRemote; show(remote); status('Loaded v' + remote.version + '.'); }));
  $('studio-conflict-mine').addEventListener('click', run(() => save({ force: true })));
  $('studio-delete').addEventListener('click', () => $('studio-delete-dialog').showModal());
  $('studio-delete-dialog').addEventListener('close', run(async () => {
    if ($('studio-delete-dialog').returnValue !== 'delete') return;
    await api('/artifacts/' + current.id, { method: 'DELETE', headers: { 'If-Match': '"' + current.version + '"' } });
    unmount(); const title = current.title; current = null; dirty = false;
    $('studio-editor').hidden = true; $('studio-empty').hidden = false;
    const url = new URL(location.href); url.searchParams.delete('artifact'); history.replaceState(null, '', url);
    await loadList(); status('Deleted “' + title + '”.');
  }));
  const menu = $('studio-export-menu');
  $('studio-export').addEventListener('click', () => {
    if (!menu.hidden) { menu.hidden = true; $('studio-export').setAttribute('aria-expanded', 'false'); return; }
    menu.replaceChildren(...surface.exports().map(([label, action]) => {
      const item = el('button', label); item.type = 'button'; item.setAttribute('role', 'menuitem');
      item.addEventListener('click', run(async () => { menu.hidden = true; $('studio-export').setAttribute('aria-expanded', 'false'); await action(); }));
      return item;
    }));
    menu.hidden = false; $('studio-export').setAttribute('aria-expanded', 'true'); menu.querySelector('button')?.focus();
  });
  document.addEventListener('click', event => { if (!menu.hidden && !event.target.closest('.studio-menu-wrap')) { menu.hidden = true; $('studio-export').setAttribute('aria-expanded', 'false'); } });
  document.addEventListener('keydown', event => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's' && current) { event.preventDefault(); void save().catch(error => status(error.message, true)); }
    if (event.key === 'Escape' && !menu.hidden) { menu.hidden = true; $('studio-export').focus(); }
  });
  addEventListener('beforeunload', event => { if (dirty) event.preventDefault(); });
  addEventListener('popstate', run(async () => { const id = new URLSearchParams(location.search).get('artifact'); if (id && id !== current?.id) await openArtifact(id, { replace: true }); }));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });

  (async () => {
    try {
      key = location.hash.slice(1).split('/')[0];
      if (!key) throw new Error('Open this page with the complete wiki link, including #key.');
      const derived = await derive(decode(key));
      if (derived.id !== wikiID) throw new Error('This key does not belong to this wiki.');
      auth = derived.auth;
      $('studio-wiki-link').href = '/w/' + wikiID + '#' + key;
      await loadList();
      const requested = new URLSearchParams(location.search).get('artifact');
      if (requested) await openArtifact(requested, { replace: true });
      setInterval(() => void refresh(), 4000);
    } catch (error) { status(error.message, true); $('studio-new').querySelector('button').disabled = true; }
  })();
})();
