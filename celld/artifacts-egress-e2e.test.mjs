import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createSocket } from 'node:dgram';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { execute, post, wikiHarness } from './wiki-test-helper.mjs';
// Network channels CSP does not cover. WebRTC must be gone; data:/blob: self-
// navigation must stay under the frame's CSP. Resource hints are a documented
// residual channel, so this test pins exactly which of them still leave.
test('sandboxed artifacts: WebRTC removed, local-scheme navigation stays offline, known hint leaks pinned', { timeout: 180000 }, async t => {
  const h = await wikiHarness(t), wiki = await h.create('Egress');
  const hits = [], conns = [];
  const ext = createServer((req, res) => { hits.push(req.url); res.end('x'); });
  ext.on('connection', () => conns.push(Date.now()));
  await new Promise(r => ext.listen(0, '127.0.0.1', r));
  const udp = createSocket('udp4'), packets = [];
  udp.on('message', m => packets.push(m.length));
  await new Promise(r => udp.bind(0, '127.0.0.1', r));
  t.after(() => { udp.close(); ext.closeAllConnections(); ext.close(); });
  const base = 'http://127.0.0.1:' + ext.address().port, uport = udp.address().port;
  const probe = `<!doctype html><body><script>
  (async()=>{const r={};
   r.rtc=typeof RTCPeerConnection;
   try{const pc=new RTCPeerConnection({iceServers:[{urls:'stun:127.0.0.1:${uport}'}]});pc.createDataChannel('x');await pc.setLocalDescription(await pc.createOffer());r.rtcMade=true;}catch(e){r.rtcErr=e.name+':'+e.message}
   try{const f=document.createElement('iframe');document.body.append(f);r.iframeRealm=typeof f.contentWindow?.RTCPeerConnection;}catch(e){r.iframeErr=e.name}
   try{r.frame0=typeof window[0]?.RTCPeerConnection;}catch(e){r.frame0=e.name}
   for(const rel of ['preconnect','dns-prefetch','prefetch','prerender']){const l=document.createElement('link');l.rel=rel;l.href='${base}/'+rel;document.head.append(l);}
   const a=document.createElement('a');a.href='${base}/a';a.ping='${base}/ping';document.body.append(a);
   setTimeout(()=>console.log('PROBE '+JSON.stringify(r)),3000);})();
  <\/script></body>`;
  const p = (await wiki.request('/artifacts', post({ type: 'html', title: 'Probe', content: probe }))).body;
  const nav = (await wiki.request('/artifacts', post({ type: 'html', title: 'Nav', content: `<script>location.href='data:text/html,'+encodeURIComponent('<script>fetch("${base}/datafetch").catch(()=>{});new Image().src="${base}/dataimg"<\\/script>')<\/script>` }))).body;
  const blob = (await wiki.request('/artifacts', post({ type: 'html', title: 'Blob', content: `<script>location.href=URL.createObjectURL(new Blob(['<script>fetch("${base}/blobfetch").catch(()=>{})<\\/script>'],{type:'text/html'}))<\/script>` }))).body;
  const studio = id => h.base + wiki.path + '/artifacts?artifact=' + id + '#' + wiki.key;
  const config = { chrome: process.env.CHROME_BIN, profile: join(h.directory, 'chrome'), urls: [studio(p.id), studio(nav.id), studio(blob.id)] };
  const harness = await readFile(new URL('../srv/testdata/chrome.cjs', import.meta.url), 'utf8');
  const ex = String.raw`(async()=>{try{const {targetInfos}=await cdp('Target.getTargets'),tab=await attach(targetInfos.find(t=>t.type==='page').targetId);
  for(const url of config.urls){await cdp('Page.navigate',{url},tab.sessionId);await until(()=>evaluate(tab,'!!document.querySelector(".studio-run-notice button")'),'run');
   await evaluate(tab,'document.querySelector(".studio-run-notice button").click()');await sleep(6000);
   console.log(JSON.stringify(await evaluate(tab,'[...document.querySelectorAll(".studio-console li")].map(l=>l.textContent)')));}
  }finally{chrome.kill('SIGTERM');await exited;}})().catch(e=>{console.error(e);process.exitCode=1});`;
  const script = join(h.directory, 'p.cjs'); await writeFile(script, 'const config=' + JSON.stringify(config) + ';\n' + harness + '\n' + ex);
  const { stdout } = await execute(process.execPath, [script], { timeout: 120000 }).catch(e => { throw new Error(e.stderr || e.message); });
  t.diagnostic(stdout);
  assert.match(stdout, /rtc\W+undefined/, 'RTCPeerConnection is removed');
  assert.match(stdout, /iframeErr\W+SecurityError/, 'nested frames cannot provide a fresh realm');
  assert.doesNotMatch(stdout, /frame0\W+function/, 'window[0] cannot provide a fresh RTCPeerConnection');
  assert.equal(packets.length, 0, 'no STUN/TURN packets leave the sandbox');
  assert.deepEqual(hits.filter(u => u !== '/prerender'), [], 'only the documented prerender hint reaches the network (no data:/blob: fetch, prefetch or ping)');
});
