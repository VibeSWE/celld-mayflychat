import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { execute, post, wikiHarness } from './wiki-test-helper.mjs';

test('artifact studio edits wireframes, runs sandboxed HTML and stops escapes', { timeout: 180000 }, async t => {
  assert.ok(process.env.CHROME_BIN, 'Set CHROME_BIN for the real browser test');
  const h = await wikiHarness(t), wiki = await h.create('Studio');
  const hits = [];
  const external = createServer((req, res) => { hits.push(req.url); res.writeHead(200, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' }).end('external'); });
  await new Promise(resolve => external.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { external.closeAllConnections(); external.close(resolve); }));
  const externalBase = 'http://127.0.0.1:' + external.address().port;
  const design = { format: 'mayfly-design', version: 1, frames: [{ id: 'home', name: 'Home', x: 0, y: 0, w: 390, h: 844, fill: '#ffffff' }],
    nodes: [{ id: 'title', frame: 'home', type: 'text', name: 'Title', x: 24, y: 40, w: 300, h: 40, text: '<img src=x onerror=parent.designPwned=1>Welcome', style: { fontSize: 24 }, link: null, locked: false }] };
  const wire = (await wiki.request('/artifacts', post({ type: 'design', title: 'Onboarding', content: design }))).body;
  const hostile = `<!doctype html><html><body><h1 id="ok">Sandboxed app</h1><script>
    (async () => {
      const result = {};
      try { result.parent = String(parent.document.title); } catch (e) { result.parent = e.name; }
      try { await fetch(${JSON.stringify(externalBase + '/fetch')}); result.fetch = 'allowed'; } catch { result.fetch = 'blocked'; }
      try { await fetch('/config'); result.same = 'allowed'; } catch { result.same = 'blocked'; }
      try { top.location.href = ${JSON.stringify(externalBase + '/top')}; } catch { }
      const img = new Image(); img.src = ${JSON.stringify(externalBase + '/image')};
      try { new WebSocket(${JSON.stringify(externalBase.replace('http', 'ws') + '/ws')}); } catch { }
      navigator.sendBeacon?.(${JSON.stringify(externalBase + '/beacon')}, 'x');
      result.origin = self.origin; result.hash = location.hash;
      await window.storage.set('shared-key', JSON.stringify({ n: 1 }), true);
      await window.storage.set('mine', 'local', false);
      result.shared = (await window.storage.get('shared-key', true)).value;
      result.personal = (await window.storage.get('mine')).value;
      result.missing = await window.storage.get('nope', true);
      result.list = (await window.storage.list('shared', true)).keys;
      try { await window.storage.set('bad key', 'x', true); } catch (e) { result.badKey = 'rejected'; }
      try { await window.claude.complete('hi'); } catch (e) { result.claude = 'unavailable'; }
      result.id = window.mayfly.artifact.id;
      console.log('RESULT ' + JSON.stringify(result));
    })();
  </script></body></html>`;
  const app = (await wiki.request('/artifacts', post({ type: 'html', title: 'Sandbox probe', content: hostile }))).body;
  const runaway = (await wiki.request('/artifacts', post({ type: 'html', title: 'Runaway', content: `<p>leaving</p><script>setTimeout(()=>{location.href=${JSON.stringify(externalBase + '/navigate?typed=secret')}},300)</script>` }))).body;
  const eager = (await wiki.request('/artifacts', post({ type: 'html', title: 'Eager', content: `<script>location.href=${JSON.stringify(externalBase + '/navigate?eager=1')}</script>` }))).body;
  const studio = id => h.base + wiki.path + '/artifacts?artifact=' + id + '#' + wiki.key;
  const config = { chrome: process.env.CHROME_BIN, profile: join(h.directory, 'chrome'), wire: studio(wire.id), app: studio(app.id), runaway: studio(runaway.id), eager: studio(eager.id), appID: app.id, api: h.base + wiki.path + '/artifacts/' + app.id, auth: wiki.auth,
    screenshots: process.env.MAYFLY_ARTIFACT_SCREENSHOTS || '' };
  const harness = await readFile(new URL('../srv/testdata/chrome.cjs', import.meta.url), 'utf8');
  const exercise = String.raw`
const fs=require('node:fs');
(async()=>{try{
  const {targetInfos}=await cdp('Target.getTargets'),tab=await attach(targetInfos.find(t=>t.type==='page').targetId);
  await cdp('Page.addScriptToEvaluateOnNewDocument',{source:'window.studioErrors=[];addEventListener("error",e=>studioErrors.push(e.message));addEventListener("unhandledrejection",e=>studioErrors.push(String(e.reason)));'},tab.sessionId);
  const shot=async name=>{if(!config.screenshots)return;const {data}=await cdp('Page.captureScreenshot',{format:'png'},tab.sessionId);fs.writeFileSync(config.screenshots+'/'+name+'.png',Buffer.from(data,'base64'));};
  // Wireframe: untrusted text is inert, edits autosave as a new version.
  await cdp('Page.navigate',{url:config.wire},tab.sessionId);
  try{await until(()=>evaluate(tab,'!!document.querySelector(".studio-design .mfd svg")'),'design editor');}
  catch(error){throw new Error(error.message+' '+JSON.stringify(await evaluate(tab,'({errors:studioErrors,status:document.getElementById("studio-status")?.textContent,html:document.querySelector(".studio-design")?.outerHTML.slice(0,300)})')));}
  await until(()=>evaluate(tab,'document.getElementById("studio-version").textContent==="v1"'),'version badge');
  await shot('wireframe-desktop');
  assert.equal(await evaluate(tab,'window.designPwned'),undefined,'design text is not markup');
  assert.equal(await evaluate(tab,'document.querySelectorAll(".studio-design img").length'),0);
  const box=await evaluate(tab,'(()=>{const r=document.querySelector(".studio-design .mfd-stage").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()');
  await evaluate(tab,'document.querySelector("[data-tool=rect]").click()');
  for(const type of ['mousePressed','mouseReleased'])await cdp('Input.dispatchMouseEvent',{type,x:box.x,y:box.y,button:'left',clickCount:1},tab.sessionId);
  await until(()=>evaluate(tab,'document.getElementById("studio-version").textContent==="v2"'),'autosaved v2');
  // Figma-style navigation: wheel pans, Shift+wheel pans sideways, pinch/Ctrl+wheel zooms, Hand tool drags.
  const view=()=>evaluate(tab,'(()=>{const m=/translate\\(([-\\d.]+), ([-\\d.]+)\\) scale\\(([\\d.]+)\\)/.exec(document.querySelector(".studio-design .mfd-world").getAttribute("transform"));return {x:+m[1],y:+m[2],z:+m[3]}})()');
  const wheel=(deltaX,deltaY,modifiers=0)=>cdp('Input.dispatchMouseEvent',{type:'mouseWheel',x:box.x,y:box.y,deltaX,deltaY,modifiers},tab.sessionId);
  const v0=await view();
  await wheel(0,120);await until(async()=>(await view()).y<v0.y-100,'wheel pans');
  const v1=await view();await wheel(0,100,8);await until(async()=>(await view()).x<v1.x-80,'shift wheel pans sideways');
  const v2=await view();await wheel(0,-40,2);await until(async()=>(await view()).z>v2.z*1.3,'ctrl wheel zooms in');
  const v3=await view();
  await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'h',code:'KeyH',windowsVirtualKeyCode:72},tab.sessionId);await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'h',code:'KeyH',windowsVirtualKeyCode:72},tab.sessionId);
  assert.ok(await evaluate(tab,'document.querySelector("[data-tool=hand]").classList.contains("mfd-is-active")'),'H selects the hand tool');
  await cdp('Input.dispatchMouseEvent',{type:'mousePressed',x:box.x,y:box.y,button:'left',buttons:1,clickCount:1},tab.sessionId);
  await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:box.x+60,y:box.y+40,button:'left',buttons:1},tab.sessionId);
  await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x:box.x+60,y:box.y+40,button:'left',clickCount:1},tab.sessionId);
  const v4=await view();assert.ok(Math.abs(v4.x-v3.x-60)<1&&Math.abs(v4.y-v3.y-40)<1,'hand tool drags the canvas '+JSON.stringify([v3,v4]));
  assert.equal(await evaluate(tab,'document.getElementById("studio-version").textContent'),'v2','navigation is not an edit');
  await shot('wireframe-edited');
  // HTML app: sandboxed, no network, scoped storage bridge.
  await cdp('Page.navigate',{url:config.app},tab.sessionId);
  await until(()=>evaluate(tab,'!!document.querySelector(".studio-run-notice button")'),'run control');
  assert.equal(await evaluate(tab,'document.querySelectorAll("iframe.studio-runtime-frame").length'),0,'running is opt-in');
  await evaluate(tab,'document.querySelector(".studio-run-notice button").click()');
  const line=await until(()=>evaluate(tab,'[...document.querySelectorAll(".studio-console li")].map(li=>li.textContent).find(t=>t.startsWith("RESULT "))'),'artifact result');
  const result=JSON.parse(line.slice(7));
  assert.equal(result.parent,'SecurityError','cannot read the studio');
  assert.equal(result.fetch,'blocked');assert.equal(result.same,'blocked','same-origin fetch is blocked too');
  assert.equal(result.origin,'null');assert.equal(result.hash,'','frame never sees the key');
  assert.equal(result.shared,'{"n":1}');assert.equal(result.personal,'local');assert.equal(result.missing,null);
  assert.deepEqual(result.list,['shared-key']);assert.equal(result.badKey,'rejected');assert.equal(result.claude,'unavailable');
  assert.equal(result.id,config.appID);
  assert.equal(await evaluate(tab,'location.href'),config.app,'top navigation blocked');
  assert.equal(await evaluate(tab,'document.querySelectorAll("iframe.studio-runtime-frame").length'),1,'well-behaved artifact keeps running');
  await shot('html-app');
  // A collaborator's save stops the running artifact instead of running unseen code.
  const put=await fetch(config.api,{method:'PUT',headers:{Authorization:'Bearer '+config.auth,'Content-Type':'application/json','If-Match':'"1"'},body:JSON.stringify({content:'<script>console.log("SWAPPED")<\/script>'})});
  assert.equal(put.status,200);
  await until(()=>evaluate(tab,'document.querySelectorAll("iframe.studio-runtime-frame").length===0'),'stopped on remote update');
  assert.ok(await evaluate(tab,'[...document.querySelectorAll(".studio-console li")].some(li=>/running artifact was stopped/.test(li.textContent))'),'viewer is told why it stopped');
  assert.ok(!(await evaluate(tab,'[...document.querySelectorAll(".studio-console li")].some(li=>li.textContent==="SWAPPED")')),'new code did not run');
  // Mobile layout stays within the viewport.
  await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true},tab.sessionId);
  assert.ok(await evaluate(tab,'document.documentElement.scrollWidth<=innerWidth'),'studio fits a phone');
  await shot('html-app-mobile');
  await cdp('Emulation.clearDeviceMetricsOverride',{},tab.sessionId);
  // Self-navigation is detected and the artifact is stopped.
  await cdp('Page.navigate',{url:config.runaway},tab.sessionId);
  await until(()=>evaluate(tab,'!!document.querySelector(".studio-run-notice button")'),'runaway control');
  await evaluate(tab,'document.querySelector(".studio-run-notice button").click()');
  await until(()=>evaluate(tab,'/navigated away/.test(document.getElementById("studio-status").textContent)'),'navigation blocked');
  assert.equal(await evaluate(tab,'document.querySelectorAll("iframe.studio-runtime-frame").length'),0,'runaway frame removed');
  await cdp('Page.navigate',{url:config.eager},tab.sessionId);
  await until(()=>evaluate(tab,'!!document.querySelector(".studio-run-notice button")'),'eager control');
  await evaluate(tab,'document.querySelector(".studio-run-notice button").click()');
  await until(()=>evaluate(tab,'/navigated away/.test(document.getElementById("studio-status").textContent)'),'eager navigation blocked');
  assert.equal(await evaluate(tab,'document.querySelectorAll("iframe.studio-runtime-frame").length'),0,'eager frame removed');
  assert.deepEqual(await evaluate(tab,'studioErrors'),[]);
  console.log(JSON.stringify({ok:true}));
}finally{chrome.kill('SIGTERM');await exited;}})().catch(error=>{console.error(error);process.exitCode=1;});`;
  const script = join(h.directory, 'artifacts.cjs');
  await writeFile(script, 'const config=' + JSON.stringify(config) + ';\n' + harness + '\n' + exercise);
  const { stdout } = await execute(process.execPath, [script], { timeout: 120000, maxBuffer: 1024 * 1024 }).catch(error => { throw new Error(error.stderr || error.message); });
  t.diagnostic(stdout);
  assert.equal((await wiki.request('/artifacts/' + wire.id)).body.version, 2, 'browser edit saved');
  assert.equal((await wiki.request('/artifacts/' + app.id + '/storage/shared-key')).body.value, '{"n":1}', 'shared write reached the wiki');
  assert.equal((await wiki.request('/artifacts/' + app.id + '/storage/mine')).status, 404, 'personal storage stays in the browser');
  // Only the documented self-navigation escape reaches the network; nothing from the probe does.
  assert.deepEqual(hits.filter(url => !url.startsWith('/navigate')), [], 'sandbox made no outside requests');
});

test('react artifacts run on the bundled runtime with storage and AI proxy', { timeout: 180000 }, async t => {
  assert.ok(process.env.CHROME_BIN, 'Set CHROME_BIN for the real browser test');
  const prompts = [];
  const proxy = createServer(async (req, res) => { let body = ''; for await (const part of req) body += part; prompts.push(JSON.parse(body).prompt);
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ completion: 'proxied:' + JSON.parse(body).prompt })); });
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { proxy.closeAllConnections(); proxy.close(resolve); }));
  const h = await wikiHarness(t, { ARTIFACT_AI_PROXY_URL: 'http://127.0.0.1:' + proxy.address().port + '/complete' }), wiki = await h.create('React');
  const source = `import { useEffect, useState } from 'react';
import { Heart } from 'lucide-react';
import { LineChart, Line, XAxis, YAxis } from 'recharts';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import './styles.css';
type Point = { x: number; y: number };
const data: Point[] = [{ x: 1, y: 2 }, { x: 2, y: 5 }, { x: 3, y: 3 }];
export default function App() {
  const [n, setN] = useState<number>(0);
  useEffect(() => { (async () => {
    await new Promise(r => setTimeout(r, 300));
    const result: Record<string, unknown> = {};
    result.tailwind = getComputedStyle(document.getElementById('box')!).backgroundColor;
    result.icon = !!document.querySelector('#like svg');
    result.chart = !!document.querySelector('.recharts-surface path.recharts-curve');
    document.getElementById('like')!.click();
    await new Promise(r => setTimeout(r, 50));
    result.clicked = document.getElementById('count')!.textContent;
    await window.storage.set('n', '7', true);
    result.shared = (await window.storage.get('n', true)).value;
    result.ai = await window.claude.complete('ping');
    try { await fetch('/config'); result.fetch = 'allowed'; } catch { result.fetch = 'blocked'; }
    console.log('RESULT ' + JSON.stringify(result));
  })(); }, []);
  return (<Card className="m-4"><CardHeader><CardTitle>Likes</CardTitle></CardHeader>
    <CardContent><div id="box" className="bg-red-500 p-2">box</div>
      <Button id="like" onClick={() => setN(n + 1)}><Heart className="h-4 w-4" /><span id="count">{n}</span></Button>
      <LineChart width={300} height={150} data={data}><XAxis dataKey="x" /><YAxis /><Line dataKey="y" isAnimationActive={false} /></LineChart>
    </CardContent></Card>);
}`;
  const app = (await wiki.request('/artifacts', post({ type: 'auto', title: 'React probe', content: source }))).body;
  assert.equal(app.type, 'react'); assert.deepEqual(app.warnings, []);
  const libsSource = `import { useEffect, useRef } from 'react';
import _ from 'lodash';
import debounce from 'lodash/debounce';
import * as d3 from 'd3';
import { scaleLinear } from 'd3-scale';
import * as math from 'mathjs';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import Chart from 'chart.js/auto';
import * as Tone from 'tone';
import mammoth from 'mammoth';
import Plotly from 'plotly.js-dist-min';
import * as THREE from 'three';
export default function Libs() {
  const svg = useRef(null), canvas = useRef(null), plot = useRef(null);
  useEffect(() => { (async () => {
    const r = {};
    const run = async (name, fn) => { try { r[name] = await fn(); } catch (e) { r[name] = 'ERR ' + e.message; } };
    await run('lodash', () => _.sum([1, 2, 3]) + (typeof debounce));
    await run('d3', () => { d3.select(svg.current).selectAll('rect').data([1, 2, 3]).join('rect').attr('width', d => scaleLinear().domain([0, 3]).range([0, 90])(d)).attr('height', 5); return svg.current.querySelectorAll('rect').length; });
    await run('mathjs', () => math.evaluate('sqrt(16) + 2^3'));
    await run('papaparse', () => Papa.parse('a,b\\n1,2', { header: true }).data[0].b);
    await run('xlsx', () => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['x'], [42]]), 'S'); return XLSX.utils.sheet_to_json(XLSX.read(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })).Sheets.S)[0].x; });
    await run('chartjs', () => { const c = new Chart(canvas.current, { type: 'bar', data: { labels: ['a', 'b'], datasets: [{ data: [1, 2] }] }, options: { animation: false } }); return c.data.datasets[0].data.length; });
    await run('tone', () => typeof new Tone.Synth().toDestination().triggerAttackRelease);
    await run('mammoth', () => typeof mammoth.convertToHtml);
    await run('plotly', async () => { await Plotly.newPlot(plot.current, [{ z: [[1, 2], [3, 4]], type: 'heatmap' }, { x: [1, 2], y: [2, 1], type: 'scatter' }]); return plot.current.querySelectorAll('.main-svg').length > 0; });
    await run('three', () => { const scene = new THREE.Scene(); scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshNormalMaterial())); return THREE.REVISION + ':' + scene.children.length; });
    console.log('LIBS ' + JSON.stringify(r));
  })(); }, []);
  return <div className="p-4"><svg ref={svg} width="100" height="40" /><canvas ref={canvas} width="200" height="100" /><div ref={plot} style={{ width: 300, height: 200 }} /></div>;
}`;
  const libs = (await wiki.request('/artifacts', post({ type: 'react', title: 'Libraries', content: libsSource }))).body;
  assert.deepEqual(libs.warnings, []);
  const broken = (await wiki.request('/artifacts', post({ type: 'react', title: 'Broken', content: "import axios from 'axios';\nexport default () => <p/>;" }))).body;
  const studio = id => h.base + wiki.path + '/artifacts?artifact=' + id + '#' + wiki.key;
  const config = { chrome: process.env.CHROME_BIN, profile: join(h.directory, 'chrome'), app: studio(app.id), broken: studio(broken.id), libs: studio(libs.id), screenshots: process.env.MAYFLY_ARTIFACT_SCREENSHOTS || '' };
  const harness = await readFile(new URL('../srv/testdata/chrome.cjs', import.meta.url), 'utf8');
  const exercise = String.raw`
const fs=require('node:fs');
(async()=>{try{
  const {targetInfos}=await cdp('Target.getTargets'),tab=await attach(targetInfos.find(t=>t.type==='page').targetId);
  const consoleText='[...document.querySelectorAll(".studio-console li")].map(li=>li.textContent)';
  await cdp('Page.navigate',{url:config.app},tab.sessionId);
  await until(()=>evaluate(tab,'!!document.querySelector(".studio-run-notice button")'),'run control');
  assert.equal(await evaluate(tab,'document.getElementById("studio-kind").textContent'),'React app');
  await evaluate(tab,'document.querySelector(".studio-run-notice button").click()');
  let line;
  try{line=await until(()=>evaluate(tab,consoleText+'.find(t=>t.startsWith("RESULT "))'),'react result');}
  catch(e){throw new Error(e.message+' '+JSON.stringify(await evaluate(tab,consoleText)));}
  const result=JSON.parse(line.slice(7));
  assert.ok(result.tailwind&&result.tailwind!=='rgba(0, 0, 0, 0)','tailwind styles apply: '+result.tailwind);
  assert.equal(result.icon,true,'lucide icon renders');assert.equal(result.chart,true,'recharts draws');
  assert.equal(result.clicked,'1','state updates');assert.equal(result.shared,'7');
  assert.equal(result.ai,'proxied:ping');assert.equal(result.fetch,'blocked');
  if(config.screenshots){const {data}=await cdp('Page.captureScreenshot',{format:'png'},tab.sessionId);fs.writeFileSync(config.screenshots+'/react-app.png',Buffer.from(data,'base64'));}
  await cdp('Page.navigate',{url:config.libs},tab.sessionId);
  await until(()=>evaluate(tab,'!!document.querySelector(".studio-run-notice button")'),'libs control');
  await evaluate(tab,'document.querySelector(".studio-run-notice button").click()');
  let libsLine;
  try{libsLine=await until(()=>evaluate(tab,consoleText+'.find(t=>t.startsWith("LIBS "))'),'libraries result');}
  catch(e){throw new Error(e.message+' '+JSON.stringify(await evaluate(tab,consoleText)));}
  assert.deepEqual(JSON.parse(libsLine.slice(5)),{lodash:'6function',d3:3,mathjs:12,papaparse:'2',xlsx:42,chartjs:2,tone:'function',mammoth:'function',plotly:true,three:'128:1'});
  await cdp('Page.navigate',{url:config.broken},tab.sessionId);
  await until(()=>evaluate(tab,'!!document.querySelector(".studio-run-notice button")'),'broken control');
  await evaluate(tab,'document.querySelector(".studio-run-notice button").click()');
  await until(()=>evaluate(tab,consoleText+'.some(t=>/axios/.test(t)&&/lucide-react/.test(t))'),'unsupported import explained');
  console.log(JSON.stringify({ok:true}));
}finally{chrome.kill('SIGTERM');await exited;}})().catch(error=>{console.error(error);process.exitCode=1;});`;
  const script = join(h.directory, 'react.cjs');
  await writeFile(script, 'const config=' + JSON.stringify(config) + ';\n' + harness + '\n' + exercise);
  const { stdout } = await execute(process.execPath, [script], { timeout: 120000, maxBuffer: 1024 * 1024 }).catch(error => { throw new Error(error.stderr || error.message); });
  t.diagnostic(stdout);
  assert.deepEqual(prompts, ['ping']);
  assert.equal((await wiki.request('/artifacts/' + app.id + '/storage/n')).body.value, '7');
});

