// Wiki-scoped artifacts: versioned HTML, React, Markdown and wireframe documents
// with bounded shared key-value storage. Everything here runs after the wiki bearer
// has been verified; artifacts never widen the wiki's capability.
import { HTTPError, json, readBody } from './protocol';
import { byteLength, id, label, object, positive, revision, text } from './wiki-core';

export const artifactLimits = {
  artifacts: 1000, contentBytes: 5242880, contentChunkBytes: 1048576, completionPromptBytes: 262144, descriptionBytes: 2000, versionsPage: 100,
  storageKeys: 1000, storageKeyChars: 200, storageValueBytes: 1048576, storageBytes: 10485760,
  designFrames: 100, designNodes: 2000, designText: 4000, designName: 120, designCoordinate: 100000, designSize: 20000,
};
export const artifactTypes = ['html', 'react', 'markdown', 'design'] as const;
export type ArtifactType = typeof artifactTypes[number];
export const artifactTables = ['artifacts', 'artifact_versions', 'artifact_content', 'artifact_storage'];
export const artifactSchema = [
  // Content is stored once per distinct text (content_hash) in chunks below the
  // Durable Object row limit, so versions that only change the title share it.
  'CREATE TABLE IF NOT EXISTS artifacts(id TEXT PRIMARY KEY,title TEXT NOT NULL,type TEXT NOT NULL,description TEXT NOT NULL,content_hash TEXT NOT NULL,bytes INTEGER NOT NULL,author TEXT NOT NULL,version INTEGER NOT NULL,deleted INTEGER NOT NULL,storage_bytes INTEGER NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS artifact_versions(artifact_id TEXT NOT NULL,version INTEGER NOT NULL,title TEXT NOT NULL,description TEXT NOT NULL,content_hash TEXT NOT NULL,bytes INTEGER NOT NULL,author TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(artifact_id,version))',
  'CREATE TABLE IF NOT EXISTS artifact_content(hash TEXT NOT NULL,part INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(hash,part))',
  'CREATE TABLE IF NOT EXISTS artifact_storage(artifact_id TEXT NOT NULL,key TEXT NOT NULL,value TEXT NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(artifact_id,key))',
];
export function ensureArtifactSchema(sql: SqlStorage) { for (const statement of artifactSchema) sql.exec(statement); }
export function clearArtifacts(sql: SqlStorage) { for (const table of artifactTables) sql.exec(`DELETE FROM ${table}`); }

type Row = { id: string; title: string; type: ArtifactType; description: string; content_hash: string; bytes: number; author: string; version: number;
  deleted: number; storage_bytes: number; created_at: string; updated_at: string };
type VersionRow = { artifact_id: string; version: number; title: string; description: string; content_hash: string; bytes: number; author: string; created_at: string };
export interface ArtifactHost {
  sql: SqlStorage;
  transaction<T>(fn: () => T): T;
  /** Charge content bytes to the wiki's persistent budget; throws when full. Negative values refund. */
  charge(bytes: number): void;
  /** Record activity for managed idle retention. */
  activity(): void;
  /** Forward a window.claude.complete prompt to the operator's AI proxy. */
  complete(input: { prompt: string; artifact: { id: string; title: string; version: number } }): Promise<string>;
}

const now = () => new Date().toISOString();
async function digest(value: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}
const notFound = () => new HTTPError(404, 'Artifact not found');
const conflict = (current: number) => json({ error: 'Artifact version changed; read the current version before retrying.', code: 'version_conflict', current_version: current }, 412);

// ---------- Design document validation (authoritative; mirrors docs/artifacts.md) ----------
const nodeTypes = new Set(['rect', 'ellipse', 'text', 'button', 'input', 'checkbox', 'toggle', 'image', 'line', 'arrow', 'note']);
const color = /^(?:#[0-9a-f]{3}|#[0-9a-f]{6}|#[0-9a-f]{8}|transparent)$/i;
const designID = /^[A-Za-z0-9_-]{1,64}$/;
function bad(message: string): never { throw new HTTPError(400, 'Invalid design document: ' + message); }
function num(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) bad(`${name} must be a number from ${min} to ${max}`);
  return Math.round(value * 100) / 100;
}
function str(value: unknown, name: string, max: number): string {
  // With the u flag this matches only unpaired surrogates.
  if (typeof value !== 'string' || value.length > max || /[\uD800-\uDFFF]/u.test(value) || value.includes('\0')) bad(`${name} must be text of at most ${max} characters`);
  return value;
}
function only(value: Record<string, unknown>, keys: string[], name: string) {
  for (const key of Object.keys(value)) if (!keys.includes(key)) bad(`${name} has unknown field ${JSON.stringify(key.slice(0, 40))}`);
}
function record(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) bad(`${name} must be an object`);
  return value as Record<string, unknown>;
}
const styleKeys = ['fill', 'stroke', 'strokeWidth', 'radius', 'color', 'fontSize', 'fontWeight', 'align', 'opacity'];
function style(value: unknown, name: string) {
  const input = value === undefined ? {} : record(value, name), output: Record<string, unknown> = {};
  only(input, styleKeys, name);
  for (const key of ['fill', 'stroke', 'color']) if (input[key] !== undefined) {
    if (typeof input[key] !== 'string' || !color.test(input[key] as string)) bad(`${name}.${key} must be #rgb, #rrggbb, #rrggbbaa or transparent`);
    output[key] = (input[key] as string).toLowerCase();
  }
  if (input.strokeWidth !== undefined) output.strokeWidth = num(input.strokeWidth, name + '.strokeWidth', 0, 64);
  if (input.radius !== undefined) output.radius = num(input.radius, name + '.radius', 0, 1000);
  if (input.fontSize !== undefined) output.fontSize = num(input.fontSize, name + '.fontSize', 4, 400);
  if (input.opacity !== undefined) output.opacity = num(input.opacity, name + '.opacity', 0, 1);
  if (input.fontWeight !== undefined) { if (![400, 500, 600, 700].includes(input.fontWeight as number)) bad(`${name}.fontWeight must be 400, 500, 600 or 700`); output.fontWeight = input.fontWeight; }
  if (input.align !== undefined) { if (!['left', 'center', 'right'].includes(input.align as string)) bad(`${name}.align must be left, center or right`); output.align = input.align; }
  return output;
}
/** Validate and canonicalize a design document. Unknown fields are rejected so
 *  every stored document has exactly the documented shape. */
export function designDocument(value: unknown): Record<string, unknown> {
  const doc = record(value, 'document');
  only(doc, ['format', 'version', 'frames', 'nodes'], 'document');
  if (doc.format !== 'mayfly-design' || doc.version !== 1) bad('format must be "mayfly-design" and version must be 1');
  if (!Array.isArray(doc.frames) || doc.frames.length > artifactLimits.designFrames) bad(`frames must be an array of at most ${artifactLimits.designFrames}`);
  if (!Array.isArray(doc.nodes) || doc.nodes.length > artifactLimits.designNodes) bad(`nodes must be an array of at most ${artifactLimits.designNodes}`);
  const ids = new Set<string>(), C = artifactLimits.designCoordinate, S = artifactLimits.designSize;
  const identity = (value: unknown, name: string) => {
    if (typeof value !== 'string' || !designID.test(value)) bad(`${name}.id must match [A-Za-z0-9_-]{1,64}`);
    if (ids.has(value)) bad(`duplicate id ${value}`);
    ids.add(value); return value;
  };
  const frames = doc.frames.map((raw, i) => {
    const f = record(raw, `frames[${i}]`), name = `frames[${i}]`;
    only(f, ['id', 'name', 'x', 'y', 'w', 'h', 'fill'], name);
    const fill = f.fill === undefined ? '#ffffff' : f.fill;
    if (typeof fill !== 'string' || !color.test(fill)) bad(`${name}.fill must be a color`);
    return { id: identity(f.id, name), name: str(f.name ?? '', name + '.name', artifactLimits.designName), x: num(f.x, name + '.x', -C, C), y: num(f.y, name + '.y', -C, C),
      w: num(f.w, name + '.w', 1, S), h: num(f.h, name + '.h', 1, S), fill: fill.toLowerCase() };
  });
  const frameIDs = new Set(frames.map(f => f.id));
  const reference = (value: unknown, name: string) => {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string' || !frameIDs.has(value)) bad(`${name} must be null or an existing frame id`);
    return value;
  };
  const nodes = doc.nodes.map((raw, i) => {
    const n = record(raw, `nodes[${i}]`), name = `nodes[${i}]`;
    only(n, ['id', 'frame', 'type', 'name', 'x', 'y', 'w', 'h', 'text', 'style', 'link', 'locked'], name);
    if (typeof n.type !== 'string' || !nodeTypes.has(n.type)) bad(`${name}.type is not a supported element type`);
    const segment = n.type === 'line' || n.type === 'arrow';
    if (n.locked !== undefined && typeof n.locked !== 'boolean') bad(`${name}.locked must be a boolean`);
    return { id: identity(n.id, name), frame: reference(n.frame, name + '.frame'), type: n.type, name: str(n.name ?? '', name + '.name', artifactLimits.designName),
      x: num(n.x, name + '.x', -C, C), y: num(n.y, name + '.y', -C, C),
      w: num(n.w, name + '.w', segment ? -S : 1, S), h: num(n.h, name + '.h', segment ? -S : 1, S),
      text: str(n.text ?? '', name + '.text', artifactLimits.designText), style: style(n.style, name + '.style'),
      link: reference(n.link, name + '.link'), locked: n.locked === true };
  });
  return { format: 'mayfly-design', version: 1, frames, nodes };
}

// ---------- Content ----------
// ---------- Kind detection for "type": "auto" ----------
// Modules a React artifact may import: the bundled runtime libraries, the
// built-in shadcn-style components and CSS (ignored). Mirrors artifact-react.js.
const uiComponents = ['button', 'card', 'input', 'textarea', 'label', 'badge', 'alert', 'tabs', 'switch', 'checkbox', 'progress', 'separator', 'slider', 'select', 'dialog'];
// The libraries claude.ai's React-artifact prompt lists, except TensorFlow.
export const reactModules = ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'preact', 'preact/hooks', 'preact/compat',
  'lucide-react', 'recharts', 'mathjs', 'lodash', 'lodash/*', 'd3', 'd3-*', 'papaparse', 'xlsx', 'sheetjs', 'chart.js', 'chart.js/auto', 'tone', 'mammoth',
  'plotly', 'plotly.js', 'plotly.js-dist', 'plotly.js-dist-min', 'three', ...uiComponents.map(c => '@/components/ui/' + c)];
function providedModule(spec: string): boolean {
  const ui = spec.replace(/^components\/ui\//, '@/components/ui/').replace(/\.(?:tsx?|jsx?)$/, '');
  if (reactModules.includes(ui)) return true;
  if (/^lodash\/(?!fp$)[A-Za-z]+$/.test(spec)) return true; // lodash/debounce; lodash/fp is not provided
  return /^d3-[a-z-]+$/.test(spec);
}
/** Import specifiers of a JS/TSX module (static scan; comments are stripped first). */
export function moduleImports(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1');
  const found = new Set<string>();
  for (const m of code.matchAll(/(?:^|[;\n])\s*(?:import|export)\s+(?:[^'";]*?\sfrom\s*)?['"]([^'"\n]+)['"]|\brequire\(\s*['"]([^'"\n]+)['"]\s*\)/g)) found.add(m[1] ?? m[2]);
  return [...found];
}
export function unsupportedImports(source: string): string[] {
  return moduleImports(source).filter(spec => !/\.css$/i.test(spec) && !providedModule(spec));
}
const looksLikeReact = (source: string) => !/^\uFEFF?\s*(?:<!doctype|<html|<head|<body)/i.test(source)
  && (/^\s*import\s[^;]*?from\s*['"](?:react|preact)(?:\/[^'"]*)?['"]/m.test(source) || (/\bexport\s+default\b/.test(source) && /<[A-Za-z][\w.]*(?:\s[^<>]*)?\/?>/.test(source)));
/** Choose a kind for content published with "type": "auto". */
export function detectArtifactType(value: unknown): ArtifactType {
  if (value && typeof value === 'object') return 'design';
  if (typeof value !== 'string') return 'markdown';
  try { const parsed = JSON.parse(value); if (parsed && parsed.format === 'mayfly-design') return 'design'; } catch { /* not JSON */ }
  if (looksLikeReact(value)) return 'react';
  if (/^\uFEFF?\s*(?:<!doctype\s+html|<html[\s>])/i.test(value) || /<(?:script|body|style|div|canvas|svg)[\s>]/i.test(value)) return 'html';
  return 'markdown';
}
function warnings(type: ArtifactType, content: string): string[] {
  if (type !== 'react') return [];
  const out: string[] = [];
  const missing = unsupportedImports(content);
  if (missing.length) out.push(`Unsupported imports will fail when run: ${missing.join(', ')}. Available: ${reactModules.filter(m => !m.startsWith('@/')).join(', ')} and @/components/ui/{${uiComponents.join(',')}}.`);
  if (!/\bexport\s+default\b/.test(content) && !/\bexport\s+(?:function|const|class)\s+App\b/.test(content)) out.push('Export the component as the default export (or a named App export).');
  return out;
}

function artifactType(value: unknown): ArtifactType {
  if (!artifactTypes.includes(value as ArtifactType)) throw new HTTPError(400, `type must be one of ${artifactTypes.join(', ')} or auto`);
  return value as ArtifactType;
}
/** Returns canonical stored text. Design documents may be supplied as an object or JSON text. */
export function artifactContent(type: ArtifactType, value: unknown): string {
  if (type === 'design') {
    let parsed = value;
    if (typeof value === 'string') { try { parsed = JSON.parse(value); } catch { throw new HTTPError(400, 'Invalid design document: content is not JSON'); } }
    const canonical = JSON.stringify(designDocument(parsed));
    if (byteLength(canonical) > artifactLimits.contentBytes) throw new HTTPError(413, 'Artifact content is limited to 5 MiB');
    return canonical;
  }
  if (typeof value === 'string' && byteLength(value) > artifactLimits.contentBytes) throw new HTTPError(413, 'Artifact content is limited to 5 MiB');
  return text(value, 'content', artifactLimits.contentBytes, true);
}
const author = (value: unknown) => value === undefined ? 'anonymous' : label(value, 'author', 80);
const description = (value: unknown, fallback = '') => value === undefined ? fallback : text(value, 'description', artifactLimits.descriptionBytes, true).trim();
function storageKey(raw: string): string {
  let key: string;
  try { key = decodeURIComponent(raw); } catch { throw new HTTPError(400, 'Invalid storage key encoding'); }
  if (!key || [...key].length > artifactLimits.storageKeyChars || /[\s/\\'"\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(key))
    throw new HTTPError(400, `Storage keys are 1-${artifactLimits.storageKeyChars} characters without whitespace, slashes or quotes`);
  return key;
}

function summary(row: Row) {
  return { id: row.id, title: row.title, type: row.type, description: row.description, author: row.author, version: row.version,
    bytes: row.bytes, storage_bytes: row.storage_bytes, created_at: row.created_at, updated_at: row.updated_at };
}
type Full = Pick<Row, 'id' | 'title' | 'type' | 'description' | 'author' | 'version' | 'created_at' | 'updated_at'>;
function full(row: Full, content: string, status = 200, extra: Record<string, unknown> = {}) {
  const response = json({ id: row.id, title: row.title, type: row.type, description: row.description, author: row.author, version: row.version,
    content, created_at: row.created_at, updated_at: row.updated_at, ...extra }, status);
  response.headers.set('ETag', `"${row.version}"`);
  return response;
}

export class WikiArtifacts {
  constructor(private host: ArtifactHost) {}
  private get sql() { return this.host.sql; }
  private row(artifactID: string): Row {
    const row = this.sql.exec<Row>('SELECT * FROM artifacts WHERE id=?', artifactID).toArray()[0];
    if (!row || row.deleted) throw notFound();
    return row;
  }
  private snapshot(row: Row) {
    this.sql.exec('INSERT INTO artifact_versions VALUES (?,?,?,?,?,?,?,?)', row.id, row.version, row.title, row.description, row.content_hash, row.bytes, row.author, row.updated_at);
    this.host.charge(byteLength(row.title) + byteLength(row.description));
    this.host.activity();
  }
  private content(hash: string): string {
    return this.sql.exec<{ data: string }>('SELECT data FROM artifact_content WHERE hash=? ORDER BY part', hash).toArray().map(r => r.data).join('');
  }
  /** Store text once by hash in chunks; charges the budget only for new text. Call inside a transaction. */
  private store(hash: string, value: string) {
    if (this.sql.exec<{ n: number }>('SELECT COUNT(*) n FROM artifact_content WHERE hash=?', hash).one().n) return;
    const bytes = new TextEncoder().encode(value), decoder = new TextDecoder();
    for (let start = 0, part = 0; start < bytes.length || part === 0; part++) {
      let end = Math.min(bytes.length, start + artifactLimits.contentChunkBytes);
      while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end--; // keep UTF-8 sequences whole
      this.sql.exec('INSERT INTO artifact_content VALUES (?,?,?)', hash, part, decoder.decode(bytes.subarray(start, end)));
      start = end;
    }
    this.host.charge(bytes.length);
  }
  /** `reauthorize` re-checks the wiki capability after a body await. */
  async route(request: Request, path: string, reauthorize: () => void): Promise<Response | undefined> {
    const url = new URL(request.url), method = request.method, get = method === 'GET' || method === 'HEAD';
    if (path === '/artifacts' && get) {
      const rows = this.sql.exec<Row>('SELECT * FROM artifacts WHERE deleted=0 ORDER BY updated_at DESC, id LIMIT ?', artifactLimits.artifacts).toArray();
      return json({ artifacts: rows.map(summary), limits: artifactLimits, types: artifactTypes, react_modules: reactModules });
    }
    if (path === '/artifacts' && method === 'POST') {
      const input = await this.body(request);
      reauthorize();
      const artifactID = input.id === undefined ? crypto.randomUUID() : id(input.id);
      const type = input.type === undefined || input.type === 'auto' ? detectArtifactType(input.content) : artifactType(input.type);
      const content = artifactContent(type, input.content), content_hash = await digest(content);
      reauthorize();
      const value = { title: label(input.title, 'title'), description: description(input.description), content_hash, bytes: byteLength(content), author: author(input.author) };
      const existing = this.sql.exec<Row>('SELECT * FROM artifacts WHERE id=?', artifactID).toArray()[0];
      if (existing) {
        // An identical retry acknowledges the original creation without a new version.
        if (!existing.deleted && existing.type === type && existing.version === 1 && existing.title === value.title && existing.content_hash === content_hash && existing.description === value.description) return full(existing, content, 200, { warnings: warnings(type, content) });
        throw new HTTPError(409, 'An artifact with this ID already exists');
      }
      if (this.sql.exec<{ n: number }>('SELECT COUNT(*) n FROM artifacts WHERE deleted=0').one().n >= artifactLimits.artifacts) throw new HTTPError(429, `Wikis are limited to ${artifactLimits.artifacts} artifacts`);
      const at = now(), row: Row = { id: artifactID, type, ...value, version: 1, deleted: 0, storage_bytes: 0, created_at: at, updated_at: at };
      this.host.transaction(() => {
        this.store(content_hash, content);
        this.sql.exec('INSERT INTO artifacts VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', row.id, row.title, row.type, row.description, row.content_hash, row.bytes, row.author, row.version, 0, 0, row.created_at, row.updated_at);
        this.snapshot(row);
      });
      return full(row, content, 201, { warnings: warnings(type, content) });
    }
    const match = /^\/artifacts\/([^/]+)(\/.*)?$/.exec(path);
    if (!match) return;
    const artifactID = id(match[1]), rest = match[2] ?? '';
    if (!rest && get) {
      const raw = url.searchParams.get('version');
      if ([...url.searchParams.keys()].some(key => key !== 'version')) throw new HTTPError(400, 'Unknown query parameter');
      const row = this.row(artifactID);
      if (raw === null) return full(row, this.content(row.content_hash));
      const old = this.sql.exec<VersionRow>('SELECT * FROM artifact_versions WHERE artifact_id=? AND version=?', artifactID, positive(raw, 'version')).toArray()[0];
      if (!old) throw notFound();
      return full({ ...old, id: row.id, type: row.type, updated_at: old.created_at }, this.content(old.content_hash));
    }
    if (!rest && method === 'PUT') {
      const expected = revision(request), input = await this.body(request);
      reauthorize();
      let row = this.row(artifactID);
      if (input.type !== undefined && input.type !== 'auto' && input.type !== row.type) throw new HTTPError(400, 'An artifact keeps its type; create a new artifact instead');
      const content = input.content === undefined ? this.content(row.content_hash) : artifactContent(row.type, input.content);
      const content_hash = input.content === undefined ? row.content_hash : await digest(content);
      reauthorize();
      row = this.row(artifactID);
      const next = { title: input.title === undefined ? row.title : label(input.title, 'title'), description: description(input.description, row.description),
        content_hash, bytes: byteLength(content), author: author(input.author) };
      if (row.version !== expected) return conflict(row.version);
      const extra = { warnings: warnings(row.type, content) };
      if (next.title === row.title && next.description === row.description && next.content_hash === row.content_hash) return full(row, content, 200, extra);
      const updated: Row = { ...row, ...next, version: row.version + 1, updated_at: now() };
      this.host.transaction(() => {
        this.store(content_hash, content);
        this.sql.exec('UPDATE artifacts SET title=?,description=?,content_hash=?,bytes=?,author=?,version=?,updated_at=? WHERE id=?', updated.title, updated.description, updated.content_hash, updated.bytes, updated.author, updated.version, updated.updated_at, row.id);
        this.snapshot(updated);
      });
      return full(updated, content, 200, extra);
    }
    if (!rest && method === 'DELETE') {
      const expected = revision(request), row = this.row(artifactID);
      if (row.version !== expected) return conflict(row.version);
      this.host.transaction(() => {
        this.sql.exec('DELETE FROM artifact_storage WHERE artifact_id=?', row.id);
        this.sql.exec('UPDATE artifacts SET deleted=1,storage_bytes=0,updated_at=? WHERE id=?', now(), row.id);
        this.host.charge(-row.storage_bytes);
        this.host.activity();
      });
      return new Response(null, { status: 204 });
    }
    if (rest === '/versions' && get) {
      this.row(artifactID);
      const before = url.searchParams.get('before'), limit = Math.min(artifactLimits.versionsPage, positive(url.searchParams.get('limit'), 'limit', artifactLimits.versionsPage));
      const rows = this.sql.exec<VersionRow>(`SELECT artifact_id,version,title,description,author,created_at,bytes FROM artifact_versions
        WHERE artifact_id=? ${before === null ? '' : 'AND version<?'} ORDER BY version DESC LIMIT ?`, artifactID, ...(before === null ? [] : [positive(before, 'before')]), limit + 1).toArray();
      return json({ versions: rows.slice(0, limit).map(({ version, title, description, author, created_at, bytes }) => ({ version, title, description, author, created_at, bytes })),
        next: rows.length > limit ? rows[limit - 1].version : null });
    }
    if (rest === '/storage' && get) {
      const row = this.row(artifactID), prefix = url.searchParams.get('prefix') ?? '';
      if (prefix.length > artifactLimits.storageKeyChars) throw new HTTPError(400, 'Storage prefix is too long');
      const keys = this.sql.exec<{ key: string }>('SELECT key FROM artifact_storage WHERE artifact_id=? AND substr(key,1,?)=? ORDER BY key LIMIT ?', row.id, prefix.length, prefix, artifactLimits.storageKeys).toArray().map(r => r.key);
      return json({ keys, prefix, shared: true, storage_bytes: row.storage_bytes, limits: { keys: artifactLimits.storageKeys, value_bytes: artifactLimits.storageValueBytes, total_bytes: artifactLimits.storageBytes } });
    }
    if (rest === '/complete' && method === 'POST') {
      const input = await this.body(request, artifactLimits.completionPromptBytes * 2 + 4096);
      reauthorize();
      const prompt = text(input.prompt, 'prompt', artifactLimits.completionPromptBytes);
      const row = this.row(artifactID);
      const completion = await this.host.complete({ prompt, artifact: { id: row.id, title: row.title, version: row.version } });
      return json({ completion });
    }
    const storage = /^\/storage\/([^/]+)$/.exec(rest);
    if (storage) {
      const key = storageKey(storage[1]);
      if (get) {
        this.row(artifactID);
        const item = this.sql.exec<{ value: string; updated_at: string }>('SELECT value,updated_at FROM artifact_storage WHERE artifact_id=? AND key=?', artifactID, key).toArray()[0];
        if (!item) throw new HTTPError(404, 'Storage key not found');
        return json({ key, value: item.value, shared: true, updated_at: item.updated_at });
      }
      if (method === 'PUT') {
        const input = await this.body(request, artifactLimits.storageValueBytes * 2 + 4096);
        reauthorize();
        const value = text(input.value, 'value', artifactLimits.storageValueBytes, true);
        const row = this.row(artifactID);
        const old = this.sql.exec<{ value: string }>('SELECT value FROM artifact_storage WHERE artifact_id=? AND key=?', artifactID, key).toArray()[0];
        if (!old && this.sql.exec<{ n: number }>('SELECT COUNT(*) n FROM artifact_storage WHERE artifact_id=?', artifactID).one().n >= artifactLimits.storageKeys) throw new HTTPError(429, `Artifact storage is limited to ${artifactLimits.storageKeys} keys`);
        const delta = byteLength(key) + byteLength(value) - (old ? byteLength(key) + byteLength(old.value) : 0);
        if (row.storage_bytes + delta > artifactLimits.storageBytes) throw new HTTPError(429, 'Artifact storage is limited to 10 MiB');
        const at = now();
        this.host.transaction(() => {
          this.sql.exec('INSERT OR REPLACE INTO artifact_storage VALUES (?,?,?,?)', artifactID, key, value, at);
          this.sql.exec('UPDATE artifacts SET storage_bytes=storage_bytes+? WHERE id=?', delta, artifactID);
          this.host.charge(delta);
          this.host.activity();
        });
        return json({ key, value, shared: true, updated_at: at });
      }
      if (method === 'DELETE') {
        this.row(artifactID);
        const old = this.sql.exec<{ value: string }>('SELECT value FROM artifact_storage WHERE artifact_id=? AND key=?', artifactID, key).toArray()[0];
        if (old) this.host.transaction(() => {
          const delta = byteLength(key) + byteLength(old.value);
          this.sql.exec('DELETE FROM artifact_storage WHERE artifact_id=? AND key=?', artifactID, key);
          this.sql.exec('UPDATE artifacts SET storage_bytes=max(0,storage_bytes-?) WHERE id=?', delta, artifactID);
          this.host.charge(-delta);
          this.host.activity();
        });
        return json({ key, deleted: !!old, shared: true });
      }
    }
    throw new HTTPError(405, 'Method not allowed for this artifact resource');
  }
  // Escaped JSON text can be larger than the stored content it represents.
  private async body(request: Request, limit = artifactLimits.contentBytes * 2 + 8192): Promise<Record<string, unknown>> {
    const raw = await readBody(request, limit);
    let value: unknown;
    try { value = JSON.parse(raw); } catch { throw new HTTPError(400, 'Invalid JSON'); }
    return object(value);
  }
}
