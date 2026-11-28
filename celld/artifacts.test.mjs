import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';
import { execute, post, wikiHarness } from './wiki-test-helper.mjs';

const design = (extra = {}) => ({ format: 'mayfly-design', version: 1,
  frames: [{ id: 'home', name: 'Home', x: 0, y: 0, w: 390, h: 844, fill: '#ffffff' }, { id: 'done', name: 'Done', x: 500, y: 0, w: 390, h: 844, fill: '#FFF' }],
  nodes: [{ id: 'cta', frame: 'home', type: 'button', name: 'CTA', x: 24, y: 700, w: 342, h: 48, text: 'Continue', style: { fill: '#111827', color: '#ffffff', radius: 8, fontWeight: 600, align: 'center' }, link: 'done', locked: false },
    { id: 'arrow-1', frame: null, type: 'arrow', name: '', x: 400, y: 400, w: -50, h: 0, text: '', style: {}, link: null, locked: false }], ...extra });

test('wiki artifacts: types, versions, conflicts, storage, isolation, shells and CLI', { timeout: 180000 }, async t => {
  const h = await wikiHarness(t), a = await h.create('Artifacts'), b = await h.create('Other wiki');
  let wire, app;
  await t.test('authorization and isolation', async () => {
    assert.equal((await h.http(a.path + '/artifacts')).status, 401);
    assert.equal((await h.http(a.path + '/artifacts', { headers: { Authorization: 'Bearer ' + b.auth } })).status, 401);
    const empty = await a.request('/artifacts');
    assert.equal(empty.status, 200); assert.deepEqual(empty.body.artifacts, []); assert.deepEqual(empty.body.types, ['html', 'react', 'markdown', 'design']);
  });
  await t.test('design documents are validated and canonicalized', async () => {
    const id = randomUUID();
    const created = await a.request('/artifacts', post({ id, type: 'design', title: 'Checkout', content: design(), author: 'designer' }));
    assert.equal(created.status, 201, JSON.stringify(created.body)); assert.equal(created.body.version, 1); assert.equal(created.headers.get('ETag'), '"1"');
    wire = created.body;
    const stored = JSON.parse(wire.content);
    assert.equal(stored.frames[1].fill, '#fff', 'colors are lowercased');
    assert.equal(stored.nodes[1].w, -50, 'segments may have negative extents');
    // An identical retry acknowledges the original; a different body conflicts.
    assert.equal((await a.request('/artifacts', post({ id, type: 'design', title: 'Checkout', content: design(), author: 'designer' }))).status, 200);
    assert.equal((await a.request('/artifacts', post({ id, type: 'design', title: 'Other', content: design() }))).status, 409);
    const invalid = [
      design({ extra: 1 }),
      design({ frames: [{ id: 'bad id', name: '', x: 0, y: 0, w: 1, h: 1, fill: '#fff' }] }),
      design({ nodes: [{ id: 'x', frame: null, type: 'script', x: 0, y: 0, w: 1, h: 1 }] }),
      design({ nodes: [{ id: 'x', frame: 'missing', type: 'rect', x: 0, y: 0, w: 1, h: 1 }] }),
      design({ nodes: [{ id: 'x', frame: null, type: 'rect', x: 0, y: 0, w: 1, h: 1, style: { fill: 'red;background:url(//x)' } }] }),
      design({ nodes: [{ id: 'x', frame: null, type: 'rect', x: 1e9, y: 0, w: 1, h: 1 }] }),
      design({ nodes: [{ id: 'x', frame: null, type: 'rect', x: 0, y: 0, w: -1, h: 1 }] }),
      design({ nodes: [{ id: 'home', frame: null, type: 'rect', x: 0, y: 0, w: 1, h: 1 }] }),
      design({ nodes: Array.from({ length: 2001 }, (_, i) => ({ id: 'n' + i, frame: null, type: 'rect', x: 0, y: 0, w: 1, h: 1 })) }),
      { format: 'other', version: 1, frames: [], nodes: [] },
      'not json',
    ];
    for (const content of invalid) assert.equal((await a.request('/artifacts', post({ type: 'design', title: 'Bad', content }))).status, 400, JSON.stringify(content).slice(0, 120));
    assert.equal((await a.request('/artifacts', post({ type: 'svelte', title: 'Bad', content: '' }))).status, 400);
  });
  await t.test('versions, optimistic concurrency, history and type stability', async () => {
    const path = '/artifacts/' + wire.id;
    assert.equal((await a.request(path, post({ title: 'X' }, 'PUT'))).status, 428);
    const next = design(); next.nodes[0].text = 'Pay now';
    const v2 = await a.request(path, post({ content: next, author: 'agent' }, 'PUT', 1));
    assert.equal(v2.status, 200); assert.equal(v2.body.version, 2); assert.equal(v2.body.author, 'agent');
    const stale = await a.request(path, post({ title: 'Stale' }, 'PUT', 1));
    assert.equal(stale.status, 412); assert.equal(stale.body.code, 'version_conflict'); assert.equal(stale.body.current_version, 2);
    assert.equal((await a.request(path, post({ content: next }, 'PUT', 2))).body.version, 2, 'unchanged content is not a new version');
    assert.equal((await a.request(path, post({ type: 'html' }, 'PUT', 2))).status, 400);
    const old = await a.request(path + '?version=1');
    assert.equal(old.body.version, 1); assert.match(old.body.content, /Continue/);
    const versions = await a.request(path + '/versions');
    assert.deepEqual(versions.body.versions.map(v => v.version), [2, 1]);
    const paged = await a.request(path + '/versions?limit=1');
    assert.equal(paged.body.next, 2); assert.deepEqual((await a.request(path + '/versions?before=2')).body.versions.map(v => v.version), [1]);
    assert.equal((await a.request(path + '?version=9')).status, 404);
    assert.equal((await h.http(a.path + path, { headers: { Authorization: 'Bearer ' + b.auth } })).status, 401, 'another wiki bearer is rejected');
    assert.equal((await b.request(path)).status, 404, 'artifact IDs are scoped to their wiki');
  });
  await t.test('html and markdown artifacts, limits and listing', async () => {
    app = (await a.request('/artifacts', post({ type: 'html', title: 'Counter', content: '<!doctype html><script>1</script>' }))).body;
    assert.equal(app.type, 'html');
    const doc = (await a.request('/artifacts', post({ type: 'markdown', title: 'Notes', content: '# Notes' }))).body;
    assert.equal(doc.version, 1);
    assert.equal((await a.request('/artifacts', post({ type: 'html', title: 'Huge', content: 'x'.repeat(5 * 1048576 + 1) }))).status, 413);
    assert.equal((await a.request('/artifacts', post({ type: 'html', title: '', content: '' }))).status, 400);
    const listed = (await a.request('/artifacts')).body.artifacts;
    assert.deepEqual(new Set(listed.map(x => x.type)), new Set(['design', 'html', 'markdown']));
    assert.ok(listed.every(x => !('content' in x)), 'listing omits content');
  });
  await t.test('shared storage is bounded and scoped per artifact', async () => {
    const s = '/artifacts/' + app.id + '/storage';
    assert.equal((await a.request(s + '/votes')).status, 404);
    const put = await a.request(s + '/votes', post({ value: '3' }, 'PUT'));
    assert.equal(put.status, 200); assert.deepEqual([put.body.key, put.body.value, put.body.shared], ['votes', '3', true]);
    assert.equal((await a.request(s + '/votes')).body.value, '3');
    await a.request(s + '/vote%3Aalice', post({ value: '{"x":1}' }, 'PUT'));
    assert.deepEqual((await a.request(s + '?prefix=vote')).body.keys, ['vote:alice', 'votes']);
    assert.deepEqual((await a.request('/artifacts/' + wire.id + '/storage')).body.keys, [], 'other artifacts cannot see this storage');
    for (const key of ['has%20space', 'a%2Fb', '%22q%22', 'x'.repeat(201)]) assert.equal((await a.request(s + '/' + key, post({ value: '1' }, 'PUT'))).status, 400, key);
    assert.equal((await a.request(s + '/n', post({ value: 5 }, 'PUT'))).status, 400);
    assert.equal((await a.request(s + '/big', post({ value: 'x'.repeat(1048577) }, 'PUT'))).status, 400);
    assert.ok((await a.request('/artifacts')).body.artifacts.find(x => x.id === app.id).storage_bytes > 0);
    const removed = await a.request(s + '/votes', { method: 'DELETE' });
    assert.deepEqual([removed.body.deleted, (await a.request(s + '/votes', { method: 'DELETE' })).body.deleted], [true, false]);
  });
  await t.test('deletion requires the current version and removes storage', async () => {
    const path = '/artifacts/' + app.id;
    assert.equal((await a.request(path, { method: 'DELETE', headers: { 'If-Match': '"9"' } })).status, 412);
    assert.equal((await a.request(path, { method: 'DELETE', headers: { 'If-Match': '"1"' } })).status, 204);
    assert.equal((await a.request(path)).status, 404);
    assert.equal((await a.request(path + '/storage/vote%3Aalice')).status, 404);
    assert.ok(!(await a.request('/artifacts')).body.artifacts.some(x => x.id === app.id));
  });
  await t.test('studio shell and sandboxed runtime frame', async () => {
    const shell = await h.http(a.path + '/artifacts', { headers: { Accept: 'text/html' } });
    assert.equal(shell.status, 200); assert.match(shell.body, /Mayfly Artifacts/); assert.ok(!shell.body.includes(wire.id), 'shell has no content');
    const policy = shell.headers.get('Content-Security-Policy');
    assert.match(policy, /frame-src 'self'/); assert.match(policy, /frame-ancestors 'none'/); assert.match(policy, /script-src 'nonce-/);
    assert.equal((await h.http(a.path + '/artifacts')).status, 401, 'non-HTML requests still require the bearer');
    const frame = await h.http('/static/artifact-frame');
    const frameCSP = frame.headers.get('Content-Security-Policy');
    for (const rule of ["sandbox allow-scripts allow-forms allow-modals", "default-src 'none'", "connect-src 'none'", "frame-src 'none'", "worker-src 'none'", "form-action 'none'", "frame-ancestors 'self'", 'img-src data: blob:']) assert.ok(frameCSP.includes(rule), rule);
    assert.doesNotMatch(frameCSP, /allow-same-origin|allow-popups|allow-top-navigation|https?:/);
    const wikiShell = await h.http(a.path, { headers: { Accept: 'text/html' } });
    assert.match(wikiShell.body, /id="wiki-artifacts-link"/);
    assert.match((await h.http('/docs/artifacts.md')).body, /Compatibility with Claude Artifacts/);
  });
  await t.test('wiki.mjs publishes, updates and reads artifacts', async () => {
    const client = join(h.directory, 'wiki.mjs'), file = join(h.directory, 'flow.design.json'), page = join(h.directory, 'page.html');
    await writeFile(client, (await h.http('/static/wiki.mjs')).text);
    await writeFile(file, JSON.stringify(design()));
    const published = JSON.parse((await execute(process.execPath, [client, 'artifact-publish', a.url, file, 'Agent flow'])).stdout);
    assert.equal(published.type, 'design'); assert.equal(published.title, 'Agent flow'); assert.match(published.studio_url, /\/artifacts\?artifact=[a-f0-9-]{36}#/);
    await writeFile(page, '<!doctype html><p>v2</p>');
    assert.equal(JSON.parse((await execute(process.execPath, [client, 'artifact-publish', a.url, page])).stdout).title, 'page');
    const updated = JSON.parse((await execute(process.execPath, [client, 'artifact-update', a.url, published.id, '1', file, 'Renamed'])).stdout);
    assert.equal(updated.version, 2);
    const conflict = await execute(process.execPath, [client, 'artifact-update', a.url, published.id, '1', file, 'Again']).catch(error => error);
    assert.equal(JSON.parse(conflict.stdout).code, 'version_conflict');
    assert.equal(JSON.parse((await execute(process.execPath, [client, 'artifact', a.url, published.id])).stdout).title, 'Renamed');
    assert.equal(JSON.parse((await execute(process.execPath, [client, 'artifact-versions', a.url, published.id])).stdout).versions.length, 2);
  });
  await t.test('wiki deletion removes artifacts', async () => {
    const victim = await h.create('Disposable');
    await victim.request('/artifacts', post({ type: 'markdown', title: 'Gone', content: 'x' }));
    assert.equal((await victim.request('', { method: 'DELETE' })).status, 204);
    assert.equal((await victim.request('/artifacts')).status, 404);
  });
});

test('react artifacts, kind detection, 5 MiB chunked content and AI proxy', async t => {
  const calls = [];
  const proxy = createServer(async (req, res) => {
    let body = ''; for await (const part of req) body += part;
    calls.push({ body: JSON.parse(body), authorization: req.headers.authorization });
    const prompt = JSON.parse(body).prompt;
    if (prompt === 'fail') { res.writeHead(500).end('{}'); return; }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ completion: 'echo: ' + prompt }));
  });
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { proxy.closeAllConnections(); proxy.close(resolve); }));
  const h = await wikiHarness(t), w = await h.create('React');
  const jsx = `import { useState } from 'react';\nimport { Heart } from 'lucide-react';\nimport { Button } from '@/components/ui/button';\nexport default function App() { const [n, setN] = useState(0); return <Button onClick={() => setN(n + 1)}><Heart />{n}</Button>; }\n`;
  await t.test('auto detection picks the kind', async () => {
    const cases = [[jsx, 'react'], ['<!doctype html><p>x</p>', 'html'], ['# Title\n\nText', 'markdown'], [JSON.stringify({ format: 'mayfly-design', version: 1, frames: [], nodes: [] }), 'design'],
      ['export default function App() { return <div className="p-4">hi</div>; }', 'react']];
    for (const [content, type] of cases) {
      const r = await w.request('/artifacts', post({ type: 'auto', title: type, content }));
      assert.equal(r.status, 201, JSON.stringify(r.body)); assert.equal(r.body.type, type, content.slice(0, 40));
    }
  });
  await t.test('react artifacts report unsupported imports', async () => {
    const ok = await w.request('/artifacts', post({ type: 'react', title: 'Counter', content: jsx }));
    assert.deepEqual(ok.body.warnings, []);
    const bad = await w.request('/artifacts', post({ type: 'react', title: 'Three', content: "import axios from 'axios';\n// import x from 'commented'\nconst App = () => null;" }));
    assert.equal(bad.status, 201);
    assert.match(bad.body.warnings[0], /Unsupported imports will fail when run: axios\./);
    assert.doesNotMatch(bad.body.warnings[0], /commented/);
    assert.match(bad.body.warnings[1], /default export/);
    const libs = await w.request('/artifacts', post({ type: 'react', title: 'Libs', content: "import _ from 'lodash';\nimport debounce from 'lodash/debounce';\nimport * as d3 from 'd3';\nimport { scaleLinear } from 'd3-scale';\nimport * as math from 'mathjs';\nimport Papa from 'papaparse';\nimport * as XLSX from 'xlsx';\nimport Chart from 'chart.js/auto';\nimport * as Tone from 'tone';\nimport mammoth from 'mammoth';\nimport Plotly from 'plotly.js-dist-min';\nimport * as THREE from 'three';\nimport { Card } from '@/components/ui/card.tsx';\nexport default () => null;" }));
    assert.deepEqual(libs.body.warnings, [], 'every library claude.ai lists (except TensorFlow) is provided');
    const missing = await w.request('/artifacts', post({ type: 'react', title: 'Missing', content: "import * as tf from '@tensorflow/tfjs';\nimport { OrbitControls } from 'three/examples/jsm/controls/OrbitControls';\nimport fp from 'lodash/fp';\nexport default () => null;" }));
    assert.match(missing.body.warnings[0], /@tensorflow\/tfjs, three\/examples\/jsm\/controls\/OrbitControls, lodash\/fp\./);
    const listed = await w.request('/artifacts');
    assert.ok(listed.body.react_modules.includes('recharts'));
  });
  await t.test('content up to 5 MiB is chunked, deduplicated and versioned', async () => {
    const big = '<!doctype html><p>' + 'é🙂x'.repeat(Math.floor((5 * 1048576 - 64) / 7)) + '</p>';
    assert.ok(Buffer.byteLength(big) <= 5 * 1048576 && Buffer.byteLength(big) > 4 * 1048576);
    const created = await w.request('/artifacts', post({ type: 'html', title: 'Big', content: big }));
    assert.equal(created.status, 201, JSON.stringify(created.body).slice(0, 200));
    const path = '/artifacts/' + created.body.id;
    assert.equal((await w.request(path)).body.content, big, 'multi-byte text survives chunk boundaries');
    const renamed = await w.request(path, post({ title: 'Big renamed' }, 'PUT', 1));
    assert.equal(renamed.body.version, 2); assert.equal(renamed.body.content, big);
    const edited = await w.request(path, post({ content: big.replace('<p>', '<p>!') }, 'PUT', 2));
    assert.equal(edited.body.version, 3);
    assert.equal((await w.request(path + '?version=1')).body.content, big);
    const versions = (await w.request(path + '/versions')).body.versions;
    assert.deepEqual(versions.map(v => v.bytes), [Buffer.byteLength(big) + 1, Buffer.byteLength(big), Buffer.byteLength(big)]);
  });
  await t.test('runtime libraries are served for the studio', async () => {
    for (const name of ['react', 'sucrase', 'tailwind', 'lucide', 'recharts', 'mathjs', 'lodash', 'd3', 'papaparse', 'xlsx', 'chartjs', 'tone', 'mammoth', 'plotly', 'three']) {
      const r = await fetch(h.base + '/static/artifact-lib/' + name + '.js');
      assert.equal(r.status, 200, name); assert.match(r.headers.get('content-type'), /javascript/);
      assert.ok((await r.text()).length > 10000, name);
    }
    assert.equal((await fetch(h.base + '/static/artifact-lib/evil.js')).status, 404);
    const notices = await fetch(h.base + '/static/artifact-lib/NOTICES.txt');
    assert.match(notices.headers.get('content-type'), /text\/plain/);
    const text = await notices.text();
    for (const pkg of ['preact@', 'sucrase@', 'plotly.js-dist-min@', 'three@0.128.0', 'xlsx@0.20.3', 'lucide-react@0.383.0', 'robust-predicates@']) assert.ok(text.includes(pkg), pkg);
  });
  await t.test('window.claude.complete goes to the configured proxy', async () => {
    const app = (await w.request('/artifacts', post({ type: 'react', title: 'AI', content: jsx }))).body;
    const complete = (prompt, who = w) => who.request('/artifacts/' + app.id + '/complete', post({ prompt }));
    const off = await complete('hi');
    assert.equal(off.status, 501); assert.equal(off.body.code, 'ai_unavailable');
    await h.start({ ARTIFACT_AI_PROXY_URL: 'http://127.0.0.1:' + proxy.address().port + '/complete', ARTIFACT_AI_PROXY_TOKEN: 'proxy-secret' });
    const on = await complete('hello');
    assert.equal(on.status, 200, JSON.stringify(on.body)); assert.equal(on.body.completion, 'echo: hello');
    assert.deepEqual(calls.at(-1), { body: { prompt: 'hello', wiki_id: w.id, artifact: { id: app.id, title: 'AI', version: 1 } }, authorization: 'Bearer proxy-secret' });
    assert.equal((await complete('fail')).status, 502);
    assert.equal((await h.http(w.path + '/artifacts/' + app.id + '/complete', post({ prompt: 'x' }))).status, 401, 'needs the wiki bearer');
    assert.equal((await complete('x'.repeat(262145))).status, 400);
    await h.start({ ARTIFACT_AI_PROXY_URL: 'http://example.com/complete' });
    assert.equal((await complete('hi')).status, 503, 'plain http is only allowed for localhost');
  });
});

