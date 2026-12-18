#!/usr/bin/env node
// Standalone Mayfly Wiki client. Node 22+, no packages, state or automatic retries.
import { createHash, hkdfSync, randomBytes, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, open, link, rm, stat } from 'node:fs/promises';
import { basename, extname, dirname, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const [command, target, ...args] = process.argv.slice(2);
const usage = `Usage:
  node wiki.mjs create ORIGIN TITLE
  node wiki.mjs read URL [PAGE_ID [REVISION]]
  node wiki.mjs list URL [PARENT_ID] [AFTER_PATH]
  node wiki.mjs search URL 'QUERY or JSON search object'
  node wiki.mjs new-page URL PATH TITLE FILE.md
  node wiki.mjs write URL PAGE_ID REVISION FILE.md
  node wiki.mjs history URL PAGE_ID [BEFORE_REVISION]
  node wiki.mjs changes URL [SINCE]
  node wiki.mjs comment URL PAGE_ID TEXT [SECTION_HEADING]
  node wiki.mjs comments URL PAGE_ID [AFTER_SEQUENCE]
  node wiki.mjs reply URL PAGE_ID ROOT_COMMENT_ID TEXT
  node wiki.mjs resolve URL COMMENT_ID COMMENT_REVISION
  node wiki.mjs reopen URL COMMENT_ID COMMENT_REVISION
  node wiki.mjs navigation URL PAGE_ID
  node wiki.mjs upload URL FILE
  node wiki.mjs attachments URL [AFTER]
  node wiki.mjs attachment-link URL ATTACHMENT_ID
  node wiki.mjs download URL ATTACHMENT_ID OUTPUT_FILE
  node wiki.mjs export URL OUTPUT.zip
  node wiki.mjs export-page URL PAGE_ID OUTPUT.zip [REVISION]
  node wiki.mjs delete-page URL PAGE_ID REVISION
  node wiki.mjs delete-wiki URL
  node wiki.mjs artifacts URL
  node wiki.mjs artifact URL ARTIFACT_ID [VERSION]
  node wiki.mjs artifact-publish URL FILE.html|FILE.jsx|FILE.tsx|FILE.md|FILE.json [TITLE]
  node wiki.mjs artifact-update URL ARTIFACT_ID VERSION FILE [TITLE]
  node wiki.mjs artifact-versions URL ARTIFACT_ID [BEFORE_VERSION]
  node wiki.mjs artifact-storage URL ARTIFACT_ID [KEY]
  node wiki.mjs artifact-delete URL ARTIFACT_ID VERSION
Supply the complete URL, including #key. Names are self-reported.
Read /docs/wiki.md for JSON metadata updates, comments, pagination and restoration.
Any .json file publishes a design; other extensions are detected (React, HTML or Markdown).
On 412 version_conflict, run \`artifact URL ARTIFACT_ID\` for the latest content and
version, merge your change into it, then retry artifact-update with that version.
Read /docs/artifacts.md for artifact types, the design schema and the runtime API.`;
const derive = key => ({ id: Buffer.from(hkdfSync('sha256', key, '', 'mayfly wiki id', 16)).toString('base64url'),
  auth: Buffer.from(hkdfSync('sha256', key, '', 'mayfly wiki auth', 32)).toString('base64url') });
async function main() {
  if (!target || !command || command === '--help') { console.log(usage); return; }
  const url = new URL(target);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Use an HTTP(S) URL without user information');
  let headers = {}, base = url.origin;
  async function request(path, options = {}) {
    const response = await fetch(base + path, { ...options, headers: { ...headers, ...options.headers }, redirect: 'error', signal: options.signal || AbortSignal.timeout(15000) });
    const raw = await response.text(); let body; try { body = JSON.parse(raw); } catch { body = raw; }
    if (!response.ok) { console.log(JSON.stringify({ status: response.status, ...typeof body === 'object' ? body : { error: body } })); process.exitCode = 1; return null; }
    return body;
  }
  const post = (body, method = 'POST', extra = {}) => ({ method, headers: { 'Content-Type': 'application/json', ...extra }, body: JSON.stringify(body) });
  if (command === 'create') {
    const key = randomBytes(32), derived = derive(key);
    const response = await request('/wiki/new', post({ id: derived.id, auth_hash: createHash('sha256').update(derived.auth).digest('base64url'), title: args[0] || 'Wiki' }));
    if (response) console.log(JSON.stringify({ ...response, url: `${url.origin}/w/${derived.id}#${key.toString('base64url')}` }));
    return;
  }
  const match = /^\/w\/([A-Za-z0-9_-]{22})\/?$/.exec(url.pathname), fragment = url.hash.slice(1).split('/')[0];
  if (!match || !/^[A-Za-z0-9_-]{43}(?:\/attachment-[a-f0-9-]{36})?$/.test(url.hash.slice(1))) throw new Error('Use a complete /w/ID#key URL');
  const derived = derive(Buffer.from(fragment, 'base64url'));
  if (derived.id !== match[1]) throw new Error('The key does not match the wiki ID');
  headers.Authorization = 'Bearer ' + derived.auth;
  base += '/w/' + derived.id;
  const page = () => { if (!/^[a-f0-9-]{36}$/.test(args[0] || '')) throw new Error('PAGE_ID is required'); return '/pages/' + args[0]; };
  const rev = () => { if (!/^[1-9][0-9]*$/.test(args[1] || '')) throw new Error('REVISION is required'); return { 'If-Match': '"' + args[1] + '"' }; };
  const artifact = () => { if (!/^[a-f0-9-]{36}$/.test(args[0] || '')) throw new Error('ARTIFACT_ID is required'); return '/artifacts/' + args[0]; };
  const artifactFile = async file => {
    const text = await readFile(file, 'utf8'), name = basename(file).toLowerCase();
    if (name.endsWith('.html') || name.endsWith('.htm')) return { type: 'html', content: text };
    if (name.endsWith('.md') || name.endsWith('.markdown')) return { type: 'markdown', content: text };
    if (name.endsWith('.jsx') || name.endsWith('.tsx')) return { type: 'react', content: text };
    if (name.endsWith('.json')) return { type: 'design', content: JSON.parse(text) };
    return { type: 'auto', content: text }; // the server detects React, HTML or Markdown
  };
  const studio = id => `${url.origin}/w/${derived.id}/artifacts?artifact=${id}#${fragment}`;
  let result;
  switch (command) {
    case 'export':
    case 'export-page': {
      const single = command === 'export-page', output = args[single ? 1 : 0];
      if (!output) throw new Error('OUTPUT.zip is required');
      if (single && args[2] !== undefined && !/^[1-9][0-9]*$/.test(args[2])) throw new Error('REVISION must be a positive integer');
      const temporary = join(dirname(output), '.' + basename(output) + '.' + randomUUID() + '.part');
      const plan = await request(single ? page() + '/export' + (args[2] ? '?revision=' + encodeURIComponent(args[2]) : '') : '/export', { method: 'POST', signal: AbortSignal.timeout(1800000) });
      if (!plan) return;
      let file;
      try {
        file = await open(temporary, 'wx', 0o600);
        const response = await fetch(base + '/export/' + plan.id + '/download', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(1800000),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ticket: plan.ticket }) });
        if (!response.ok || !response.body || response.headers.get('Content-Type') !== 'application/zip' || Number(response.headers.get('X-Mayfly-Export-Bytes')) !== plan.bytes) throw new Error('Export download failed');
        let received = 0;
        const bound = new Transform({ transform(chunk, encoding, callback) { received += chunk.length; callback(received > Math.min(plan.bytes, 1073741824) ? new Error('Export exceeds its declared size') : null, chunk); } });
        await pipeline(Readable.fromWeb(response.body), bound, file.createWriteStream());
        if (received !== plan.bytes) throw new Error('Export is incomplete');
        // Link publishes only a complete file and refuses to overwrite an existing path.
        await link(temporary, output);
        console.log(JSON.stringify({ file: output, bytes: received, pages: plan.pages, attachments: plan.attachments, version: plan.version, scope: plan.scope,
          ...(single ? { page: plan.page, unresolved_pages: plan.unresolved_pages } : {}) }));
      } finally {
        await file?.close().catch(() => {});
        await rm(temporary, { force: true });
        await request('/export/' + plan.id, { method: 'DELETE' }).catch(() => {});
      }
      return;
    }
    case 'read': result = await request(args[0] ? page() + (args[1] ? '/history/' + encodeURIComponent(args[1]) : '') : ''); break;
    case 'list': result = await request('/pages?' + new URLSearchParams({ ...(args[0] ? { parent: args[0] } : {}), ...(args[1] ? { after: args[1] } : {}) })); break;
    case 'search': result = await request('/search', post(args[0]?.startsWith('{') ? JSON.parse(args[0]) : { query: args[0] })); break;
    case 'new-page': result = await request('/pages', post({ id: randomUUID(), path: args[0], title: args[1], markdown: await readFile(args[2], 'utf8'), author: 'agent' })); break;
    case 'write': result = await request(page(), { method: 'PUT', headers: { ...rev(), 'Content-Type': 'text/markdown' }, body: await readFile(args[2], 'utf8') }); break;
    case 'history': result = await request(page() + '/history' + (args[1] ? '?' + new URLSearchParams({ before: args[1] }) : '')); break;
    case 'changes': result = await request('/changes' + (args[0] ? '?' + new URLSearchParams({ since: args[0] }) : '')); break;
    case 'navigation': result = await request(page() + '/navigation'); break;
    case 'comments': result = await request(page() + '/comments' + (args[1] ? '?' + new URLSearchParams({ after: args[1] }) : '')); break;
    case 'reply': result = await request(page() + '/comments', post({parent_id:args[1],body:args[2],author:'agent'})); break;
    case 'resolve':
    case 'reopen': {
      if (!/^[a-f0-9-]{36}$/.test(args[0] || '')) throw new Error('COMMENT_ID is required');
      result = await request('/comments/' + args[0], post({resolved:command === 'resolve'}, 'PATCH', rev())); break;
    }
    case 'comment': {
      const current = await request(page()); if (!current) return;
      result = await request(page() + '/comments', post({ body: args[1], author: 'agent', anchor: { type: args[2] ? 'section' : 'page', revision: current.revision, ...(args[2] ? { heading: args[2] } : {}) } })); break;
    }
    case 'upload': {
      if (!args[0]) throw new Error('FILE is required');
      const types = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.webm': 'video/webm', '.ogv': 'video/ogg' };
      const type = types[extname(args[0]).toLowerCase()] || 'application/octet-stream';
      const fileInfo = await stat(args[0]);
      result = await request('/attachments', {
        method: 'POST',
        headers: { 'Content-Type': type, 'Content-Length': String(fileInfo.size), 'X-Filename': basename(args[0]).replace(/[^\x20-\x7e]/g, '_') },
        body: Readable.toWeb(createReadStream(args[0])),
        duplex: 'half',
        signal: AbortSignal.timeout(1800000),
      });
      if (result?.direct_path) result = { ...result, direct_url: url.origin + result.direct_path };
      break;
    }
    case 'attachments': {
      result = await request('/attachments' + (args[0] ? '?' + new URLSearchParams({ after: args[0] }) : ''));
      if (result?.attachments) result = { ...result, attachments: result.attachments.map(item => item.direct_path ? { ...item, direct_url: url.origin + item.direct_path } : item) };
      break;
    }
    case 'attachment-link': {
      if (!/^[a-f0-9-]{36}$/.test(args[0] || '')) throw new Error('ATTACHMENT_ID is required');
      result = await request('/attachments/' + args[0] + '/link');
      if (result?.direct_path) result = { ...result, direct_url: url.origin + result.direct_path };
      break;
    }
    case 'download': {
      if (!/^[a-f0-9-]{36}$/.test(args[0] || '')) throw new Error('ATTACHMENT_ID is required');
      const output = args[1];
      if (!output) throw new Error('OUTPUT_FILE is required');
      const temporary = join(dirname(output), '.' + basename(output) + '.' + randomUUID() + '.part');
      let file;
      try {
        file = await open(temporary, 'wx', 0o600);
        const response = await fetch(base + '/attachments/' + args[0], { headers, redirect: 'error', signal: AbortSignal.timeout(1800000) });
        if (!response.ok || !response.body) {
          const raw = await response.text().catch(() => '');
          let body; try { body = JSON.parse(raw); } catch { body = raw; }
          console.log(JSON.stringify({ status: response.status, ...typeof body === 'object' && body ? body : { error: body } }));
          process.exitCode = 1;
          return;
        }
        const rawLength = response.headers.get('X-Mayfly-Attachment-Bytes') ?? response.headers.get('Content-Length');
        const expected = rawLength !== null && /^[0-9]+$/.test(rawLength) ? Number(rawLength) : null;
        let received = 0;
        const bound = new Transform({ transform(chunk, encoding, callback) { received += chunk.length; callback(expected !== null && received > expected ? new Error('Download exceeds declared size') : null, chunk); } });
        await pipeline(Readable.fromWeb(response.body), bound, file.createWriteStream());
        if (expected !== null && received !== expected) throw new Error('Download is incomplete');
        await link(temporary, output);
        const directPath = response.headers.get('X-Mayfly-Direct-Path');
        const name = decodeURIComponent(/filename\*=UTF-8''([^;]+)/i.exec(response.headers.get('Content-Disposition') || '')?.[1] || 'attachment');
        console.log(JSON.stringify({ file: output, bytes: received, name, type: response.headers.get('Content-Type'), ...(directPath ? { direct_path: directPath, direct_url: url.origin + directPath } : {}) }));
      } finally {
        await file?.close().catch(() => {});
        await rm(temporary, { force: true });
      }
      return;
    }
    case 'delete-page': result = await request(page(), { method: 'DELETE', headers: rev() }); break;
    case 'delete-wiki': result = await request('', { method: 'DELETE' }); break;
    case 'artifacts': result = await request('/artifacts'); break;
    case 'artifact': result = await request(artifact() + (args[1] ? '?' + new URLSearchParams({ version: args[1] }) : '')); break;
    case 'artifact-publish': {
      if (!args[0]) throw new Error('FILE is required');
      const value = await artifactFile(args[0]), title = args[1] || basename(args[0]).replace(/\.(design\.json|json|html?|[jt]sx|md|markdown|txt)$/i, '');
      result = await request('/artifacts', post({ id: randomUUID(), title, author: 'agent', ...value }));
      if (result) result = { ...result, content: undefined, studio_url: studio(result.id) };
      break;
    }
    case 'artifact-update': {
      const path = artifact(); if (!args[2]) throw new Error('FILE is required');
      const { content } = await artifactFile(args[2]);
      result = await request(path, post({ content, author: 'agent', ...(args[3] ? { title: args[3] } : {}) }, 'PUT', rev()));
      if (result) result = { ...result, content: undefined, studio_url: studio(result.id) };
      break;
    }
    case 'artifact-versions': result = await request(artifact() + '/versions' + (args[1] ? '?' + new URLSearchParams({ before: args[1] }) : '')); break;
    case 'artifact-storage': result = await request(artifact() + '/storage' + (args[1] ? '/' + encodeURIComponent(args[1]) : '')); break;
    case 'artifact-delete': result = await request(artifact(), { method: 'DELETE', headers: rev() }); break;
    default: throw new Error(usage);
  }
  if (result !== null) console.log(JSON.stringify(result));
}
main().catch(() => { console.error('Wiki command failed. Check the URL, arguments and connection. Run with --help for usage.'); process.exitCode = 1; });
