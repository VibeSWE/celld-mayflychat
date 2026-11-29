// Builds the libraries React artifacts may load, from pinned devDependencies.
// Used by generate.mjs (embedded as /static/artifact-lib/NAME.js) and runnable
// directly to write them to a directory: node celld/artifact-libs/build.mjs OUT
import { build } from 'esbuild';
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';

// The React-artifact libraries claude.ai's system prompt lists, minus TensorFlow
// (mostly used with downloaded models, which the network-less sandbox blocks).
export const artifactLibraries = ['react', 'sucrase', 'tailwind', 'lucide', 'recharts', 'mathjs', 'lodash', 'd3', 'papaparse', 'xlsx', 'chartjs', 'tone', 'mammoth', 'plotly', 'three'];
const usesReact = new Set(['lucide', 'recharts']);
// Libraries other than react resolve React from the one runtime the artifact uses.
const shared = { name: 'mayfly-shared-react', setup(b) {
  b.onResolve({ filter: /^(react|react-dom|react\/jsx-runtime|react-dom\/client)$/ }, a => ({ path: a.path, namespace: 'mayfly-shared' }));
  // react-is 19 recognizes React 19 element symbols, not Preact's vnodes; Recharts
  // only needs isFragment, so answer it from the shared runtime.
  b.onResolve({ filter: /^react-is$/ }, () => ({ path: 'react-is', namespace: 'mayfly-react-is' }));
  b.onLoad({ filter: /.*/, namespace: 'mayfly-react-is' }, () => ({ loader: 'js',
    contents: 'const R=globalThis.__mayflyModules["react"];module.exports={isFragment:e=>!!e&&typeof e==="object"&&e.type===R.Fragment,isValidElement:R.isValidElement,isElement:R.isValidElement};' }));
  b.onLoad({ filter: /.*/, namespace: 'mayfly-shared' }, a => ({ contents: `module.exports=globalThis.__mayflyModules[${JSON.stringify(a.path)}]`, loader: 'js' }));
} };
const root = new URL('../../node_modules/', import.meta.url);
/** Returns { NAME: source } plus NOTICES (third-party licenses of every npm
 *  package esbuild actually bundled, from its metafile). */
export async function buildArtifactLibraries() {
  const out = {}, packages = new Map(); // "name" -> Set(library names)
  const use = (pkg, lib) => { if (!packages.has(pkg)) packages.set(pkg, new Set()); packages.get(pkg).add(lib); };
  for (const name of artifactLibraries) {
    if (name === 'tailwind') { out[name] = await readFile(new URL('@tailwindcss/browser/dist/index.global.js', root), 'utf8'); use('@tailwindcss/browser', name); continue; }
    const result = await build({ entryPoints: [new URL(`./${name}.js`, import.meta.url).pathname], bundle: true, platform: 'browser', format: 'iife',
      minify: true, write: false, metafile: true, legalComments: 'inline', logLevel: 'silent', plugins: usesReact.has(name) ? [shared] : [],
      define: { 'process.env.NODE_ENV': '"production"', global: 'globalThis' } });
    out[name] = result.outputFiles[0].text;
    for (const input of Object.keys(result.metafile.inputs)) {
      const m = /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(input.split('node_modules/').length > 2 ? 'node_modules/' + input.split('node_modules/').at(-1) : input);
      if (m) use(m[1], name);
    }
  }
  for (const [name, text] of Object.entries(out)) if (/<\/script/i.test(text)) throw new Error(`artifact library ${name} contains </script`);
  out.NOTICES = await notices(packages);
  return out;
}
const MIT = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;
const exists = async url => { try { await readFile(url); return true; } catch { return false; } };
// Node resolution from a package directory up to the root node_modules.
async function resolvePackage(name, from) {
  for (let dir = from; dir.href.startsWith(root.href); dir = new URL('../../', dir)) {
    const candidate = new URL('node_modules/' + name + '/', dir);
    if (await exists(new URL('package.json', candidate))) return candidate;
    if (dir.href === root.href) break;
  }
  const top = new URL(name + '/', root);
  return await exists(new URL('package.json', top)) ? top : null;
}
async function notices(packages) {
  // Prebuilt distributions (such as d3/dist/d3.mjs) hide their dependencies
  // from the metafile, so include each bundled package's installed runtime
  // dependencies too. Listing a dependency that ends up unused is harmless.
  const found = new Map(); // dir href -> { meta, dir, users }
  const queue = [];
  for (const [pkg, users] of packages) { const dir = await resolvePackage(pkg, root); if (dir) queue.push([dir, users]); }
  while (queue.length) {
    const [dir, users] = queue.shift();
    const known = found.get(dir.href);
    if (known) { users.forEach(u => known.users.add(u)); continue; }
    const meta = JSON.parse(await readFile(new URL('package.json', dir), 'utf8'));
    found.set(dir.href, { meta, dir, users: new Set(users) });
    for (const dep of Object.keys(meta.dependencies ?? {})) { const d = await resolvePackage(dep, dir); if (d) queue.push([d, users]); }
  }
  const sections = [];
  for (const { meta, dir, users } of [...found.values()].sort((a, b) => a.meta.name.localeCompare(b.meta.name) || a.meta.version.localeCompare(b.meta.version))) {
    const files = (await readdir(dir)).filter(f => /^(licen[cs]e|copying|notice)(\.|-|$)/i.test(f)).sort();
    const license = typeof meta.license === 'string' ? meta.license : meta.license?.type ?? 'unknown';
    let text = (await Promise.all(files.map(f => readFile(new URL(f, dir), 'utf8')))).map(t => t.trim()).join('\n\n');
    if (!text && license === 'MIT') text = `The package includes no license file; it declares the MIT License.\nCopyright (c) ${typeof meta.author === 'string' ? meta.author : meta.author?.name ?? 'the ' + meta.name + ' authors'}\n\n${MIT}`;
    if (!text) text = `The package includes no license file; package.json declares: ${license}.`;
    sections.push(`${'='.repeat(78)}\n${meta.name}@${meta.version} (${license})\nUsed by: ${[...users].sort().join(', ')}\n${'='.repeat(78)}\n\n${text}\n`);
  }
  return `Third-party software in Mayfly's artifact runtime libraries
(/static/artifact-lib/NAME.js), generated by celld/artifact-libs/build.mjs from
the npm packages esbuild bundled and their installed runtime dependencies.
Prebuilt distributions (@tailwindcss/browser, plotly.js-dist-min and the
mammoth and SheetJS browser builds) also keep the license comments their
authors embedded in them.

${sections.join('\n')}`;
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2]; if (!dir) throw new Error('usage: node celld/artifact-libs/build.mjs OUTDIR');
  await mkdir(dir, { recursive: true });
  for (const [name, text] of Object.entries(await buildArtifactLibraries())) await writeFile(`${dir}/${name}${name === 'NOTICES' ? '.txt' : '.js'}`, text);
  console.log('wrote', artifactLibraries.join(', '), 'to', dir);
}
