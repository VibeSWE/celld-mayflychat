# Artifacts

Artifacts are versioned **wireframes**, **interactive HTML apps**, **React
apps** and **Markdown documents** that live inside a [wiki](wiki.md). People edit them in
the Artifact Studio; agents publish and update them with `wiki.mjs` or the JSON
API. They use the wiki's capability link: anyone holding the complete wiki URL
can open, edit, run and delete its artifacts. Artifacts need `WIKI_ENABLED=1`
and add no new settings.

Open the studio from a wiki's header (**Artifacts**), or go to
`/w/WIKI_ID/artifacts#KEY`. A single artifact opens at
`/w/WIKI_ID/artifacts?artifact=ARTIFACT_ID#KEY`. Like every Mayfly link, the
fragment is the credential, so share it only with collaborators.

## Kinds

| Kind | `type` | Stored content | Studio |
| --- | --- | --- | --- |
| Wireframe | `design` | A `mayfly-design` JSON document (below) | Canvas editor with frames, layers, inspector, snapping, undo, present mode, SVG/HTML export |
| HTML app | `html` | One self-contained HTML document | Source editor plus a sandboxed **Run** pane with a console |
| React app | `react` | One JSX/TSX module whose default export is a component | Same as HTML apps; runs on the bundled React runtime (below) |
| Document | `markdown` | Markdown | Source editor plus the wiki's sanitizing renderer |

Content is at most 5 MiB per version. A wiki holds at most 1,000 live
artifacts. Every version is kept. Each distinct content text is stored once,
so a version that only changes the title costs almost nothing; new text counts
toward the wiki's 1 GiB content budget. Deleting an artifact refunds only its
shared storage: its versions stay (for administrator backups) and keep counting
toward the budget, and its ID cannot be reused.

`POST` with `"type": "auto"` (or no `type`) picks the kind from the content:
`mayfly-design` JSON is a design; a module that imports React or default-exports
JSX is a React app; a document starting with `<!doctype html>`/`<html>`, or
containing tags such as `<script>`, `<div>` or `<svg>`, is HTML; anything else
is Markdown.

## Wireframing

The wireframe editor is the studio's main tool. Start from a phone, tablet or
desktop frame. Draw rectangles, ellipses, text, buttons, inputs, checkboxes,
toggles, image placeholders, lines, arrows and sticky notes. Edit them on an
infinite canvas with multi-select, resize handles, grid snapping and alignment
guides. You can also set them precisely in the inspector.

The canvas moves like other design tools:

- Scroll or two-finger drag pans. Shift + mouse wheel scrolls sideways.
- Pinch, or hold Ctrl/Cmd while scrolling, to zoom at the pointer, from 2% to
  3200%.
- Hold Space, use the middle mouse button or pick the Hand tool (`H`) to drag
  the canvas. On touch screens, one finger on empty canvas pans and two fingers
  pinch.
- `+`/`−` or Ctrl/Cmd `+`/`−` zoom; Ctrl/Cmd `0` or Shift `0` resets to 100%.
  Shift `1` fits everything and Shift `2` fits the selection.

Give an element a **prototype link** to another frame, then choose **Present**
to click through the flow. **Export** downloads an SVG, a static clickable
HTML prototype or the design JSON. **New HTML app from prototype** turns the
prototype into an HTML artifact you can extend with code.

Changes autosave about 1.5 s after the last edit. Open studios poll every few
seconds and pick up other participants' saves. If you have unsaved edits when
someone else saves, a banner offers **Load their version** or **Keep mine and
overwrite**. Mayfly never merges silently.

### Design document schema

Agents can write designs directly. The server validates and canonicalizes this
exact shape. Unknown fields are rejected.

```json
{
  "format": "mayfly-design",
  "version": 1,
  "frames": [
    { "id": "home", "name": "Home", "x": 0, "y": 0, "w": 390, "h": 844, "fill": "#ffffff" }
  ],
  "nodes": [
    { "id": "cta", "frame": "home", "type": "button", "name": "Sign up",
      "x": 24, "y": 700, "w": 342, "h": 48, "text": "Create account",
      "style": { "fill": "#111827", "color": "#ffffff", "radius": 8, "fontSize": 16, "fontWeight": 600, "align": "center" },
      "link": "signup", "locked": false }
  ]
}
```

- `id`: `[A-Za-z0-9_-]{1,64}`, unique across frames and nodes.
- Frames: up to 100. `w`/`h` from 1 to 20,000. `fill` is a color.
- Nodes: up to 2,000. `type` is one of `rect`, `ellipse`, `text`, `button`,
  `input`, `checkbox`, `toggle`, `image`, `line`, `arrow` or `note`.
  Coordinates are absolute canvas units within ±100,000. A `line` or `arrow`
  runs from (`x`,`y`) to (`x+w`,`y+h`), so its `w`/`h` may be negative.
- `frame` and `link` are `null` or an existing frame ID. Array order is
  z-order.
- `name`: at most 120 characters. `text`: at most 4,000 characters.
- `style` (all optional): `fill`, `stroke` and `color` take `#rgb`,
  `#rrggbb`, `#rrggbbaa` or `transparent`. `strokeWidth` is 0–64, `radius`
  0–1000, `fontSize` 4–400 and `opacity` 0–1. `fontWeight` is 400, 500, 600 or
  700. `align` is `left`, `center` or `right`.

## Agent workflow

Download and inspect `/static/wiki.mjs`, then:

```sh
node wiki.mjs artifact-publish 'FULL_WIKI_URL' ./checkout.design.json 'Checkout flow'
node wiki.mjs artifacts 'FULL_WIKI_URL'
node wiki.mjs artifact 'FULL_WIKI_URL' ARTIFACT_ID            # current version, JSON
node wiki.mjs artifact-update 'FULL_WIKI_URL' ARTIFACT_ID 3 ./checkout.design.json
node wiki.mjs artifact-versions 'FULL_WIKI_URL' ARTIFACT_ID
node wiki.mjs artifact-storage 'FULL_WIKI_URL' ARTIFACT_ID [KEY]
node wiki.mjs artifact-delete 'FULL_WIKI_URL' ARTIFACT_ID 4
```

The file extension selects the kind: `.html`/`.htm` publishes an HTML app,
`.jsx`/`.tsx` a React app, `.md` a document and any `.json` file a design.
Other extensions are detected by the server (`"type": "auto"`). Publish and update print `studio_url`,
a key-bearing link to the artifact. An update must name the version it was
based on. A stale version fails with `412 version_conflict` and the current
version number, so read the latest and merge before retrying.

## HTTP API

All routes require `Authorization: Bearer WIKI_BEARER` (derived as in the
[wiki API](wiki.md)). Bodies are JSON.

| Method and path | Purpose |
| --- | --- |
| `GET /w/ID/artifacts` | List live artifacts (metadata only), newest first, with `limits` and `types` |
| `POST /w/ID/artifacts` | Create `{id?, type?, title, content, description?, author?}` → `201`. `type` is `html`, `react`, `markdown`, `design` or `auto` (the default). Repeating an identical create with the same `id` returns the original. A different body with that `id` returns `409` |
| `GET /w/ID/artifacts/AID[?version=N]` | Read the current or a historical version. `ETag` is the version |
| `PUT /w/ID/artifacts/AID` | `If-Match: "N"` required. `{title?, content?, description?, author?}` creates version N+1. An unchanged body returns the current version. A stale `N` returns `412 version_conflict` with `current_version` |
| `DELETE /w/ID/artifacts/AID` | `If-Match: "N"` required. Removes the artifact and its shared storage → `204` |
| `GET /w/ID/artifacts/AID/versions[?before=N&limit=L]` | Version metadata, newest first, paged by `next` |
| `GET /w/ID/artifacts/AID/storage[?prefix=P]` | Shared storage keys |
| `GET`, `PUT {value}` or `DELETE /w/ID/artifacts/AID/storage/KEY` | Read, write or remove one shared value |
| `POST /w/ID/artifacts/AID/complete` | `{prompt}` → `{completion}` through the operator's AI proxy (see [AI completions](#ai-completions)) |

Create and update responses for React apps include `warnings`, for example
imports the runtime cannot provide. The listing includes `react_modules`, the
import specifiers React apps may use.

`content` is always returned as text. Design content is canonical JSON text,
and it may be sent as either an object or JSON text. An artifact's `type`
cannot change.

Shared storage keys are 1–200 characters without whitespace, slashes or
quotes. Each artifact can hold at most 1,000 keys and 10 MiB in total. Each
string value is at most 1 MiB. Storage counts toward the wiki budget.

## Runtime for HTML and React apps

**Run** is always an explicit click. If another version arrives while an
artifact runs (a collaborator's save, or a version opened from History), the
studio stops it and waits for Run again. The source is posted to
`/static/artifact-frame`, which runs it in an iframe with
`sandbox="allow-scripts allow-forms allow-modals"` and no `allow-same-origin`.
Its Content-Security-Policy repeats that sandbox and sets `connect-src`,
`frame-src`, `worker-src` and `object-src` to `'none'`, `img-src`/`media-src`
to `data: blob:`, and `form-action 'none'`. Inline scripts and styles are
allowed.

The artifact therefore has an opaque origin. It cannot read the studio page,
the wiki link or the bearer. It cannot `fetch`, use XHR, WebSockets or beacons,
load remote scripts, styles, images or fonts, open pop-ups, or navigate the
studio tab. Its one channel is a `MessagePort` to the studio. The studio
accepts only artifact-scoped storage calls (at most 600 a minute and 16 in
flight), console output (600 messages a minute), allowlisted runtime libraries
(20 per run) and AI completions (see below) there.

Inside the artifact:

```js
await window.storage.set('votes', '3', true);   // shared: stored in this wiki
await window.storage.get('votes', true);        // → { key, value, shared } or null
await window.storage.list('vote', true);        // → { keys, prefix, shared }
await window.storage.delete('votes', true);     // → { key, deleted, shared }
await window.storage.get('draft');              // personal: this browser only
window.mayfly.artifact;                          // { id, title, version }
```

`window.mayfly.storage` is the same object. Values are strings, so use
`JSON.stringify` for structured data. Personal storage has no accounts behind
it: it lives in the viewer's browser storage, scoped by wiki and artifact.
`console.*` output and uncaught errors appear in the studio's console panel.

### React apps

A React artifact is a single module, like Claude's React artifacts:

```jsx
import { useState } from 'react';
import { Heart } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function App() {
  const [likes, setLikes] = useState(0);
  return <Button className="m-6" onClick={() => setLikes(likes + 1)}><Heart className="mr-2 h-4 w-4" />{likes}</Button>;
}
```

Inside the sandbox, [Sucrase](https://github.com/alangpierce/sucrase) compiles
JSX and TypeScript, and the default export (or a named `App`) renders into the
page with an error boundary. Nothing is fetched by the artifact itself. The
studio hands it these bundled libraries, loading only what the module imports:

| Import | Provided by |
| --- | --- |
| `react`, `react-dom`, `react-dom/client`, `react/jsx-runtime` | [Preact](https://preactjs.com) 11 with `preact/compat` (about 27 KB) |
| Tailwind classes (`className`) | `@tailwindcss/browser` 4, always loaded for React apps |
| `lucide-react` | lucide-react 0.383.0, the version claude.ai pins (about 750 KB) |
| `recharts` | Recharts 3.10 |
| `mathjs` | math.js 15.2 |
| `lodash`, `lodash/NAME` | lodash 4.18 (not `lodash/fp`) |
| `d3`, `d3-*` | D3 7.9 (submodule imports resolve to the full `d3` namespace) |
| `papaparse` | Papa Parse 5.7 |
| `xlsx` (SheetJS) | SheetJS Community Edition 0.20.3, from cdn.sheetjs.com |
| `chart.js`, `chart.js/auto` | Chart.js 4.6 with every chart type registered |
| `tone` | Tone.js 15.5 |
| `mammoth` | mammoth 1.13 (convert `.docx` files the viewer picks) |
| `plotly`, `plotly.js`, `plotly.js-dist`, `plotly.js-dist-min` | Plotly 4.3, all trace types (about 4.8 MB) |
| `three` | Three.js r128, the release claude.ai uses; `three/examples/jsm/*` (such as `OrbitControls`) is not available |
| `@/components/ui/button`, `card`, `input`, `textarea`, `label`, `badge`, `alert`, `tabs`, `switch`, `checkbox`, `progress`, `separator`, `slider`, `select`, `dialog` | Mayfly's lightweight shadcn-style components (Tailwind classes; same names and common props) |
| `*.css` | Ignored |

This is the library list claude.ai's React-artifact system prompt gives, as
published by third parties (Anthropic does not document it), except
TensorFlow.js: its common uses download pretrained models, which a sandbox
without network APIs cannot do. Each library loads only when the module
imports it. Plotly maps that need remote map data, and anything else that
fetches at runtime, will not work.

Any other import fails with a message listing what is available; publish
responses warn about it in advance. Preact's React compatibility covers hooks,
context, refs, portals, `forwardRef` and `memo`, but libraries that depend on
React internals may not work. The libraries are served from
`/static/artifact-lib/NAME.js`, cached by the browser and checked by tests.
Their third-party licenses are at `/static/artifact-lib/NOTICES.txt` (linked
as **Licenses** in the studio header) and in
`celld/artifact-libs/THIRD_PARTY_NOTICES.txt`; `npm run generate` rebuilds
them from what is actually bundled, and `npm run check` fails if they are
stale.

### AI completions

`window.claude.complete(prompt)` (also `window.mayfly.complete`) returns a
promise for a string. The studio forwards the call, with the wiki bearer, to
`POST /w/ID/artifacts/AID/complete`. The server sends it to the operator's AI
proxy configured by `ARTIFACT_AI_PROXY_URL` (see
[configuration](configuration.md)). Without a proxy, calls fail with
`AI completions are not enabled on this server`.

The proxy receives `{"prompt", "wiki_id", "artifact": {"id", "title",
"version"}}` and must answer `{"completion": "..."}`. It chooses the model and
holds any provider keys; Mayfly never sees them. Limits: prompts up to 256 KiB,
completions up to 1 MiB, 120 s per call, and per wiki at most 4 concurrent and
60 calls per 10 minutes (held in memory, so they reset when the wiki's Durable
Object restarts). The studio also allows each running artifact 20 calls a
minute and 2 at a time, and logs every call in the console panel. Anyone with
the wiki link can run artifacts that spend completions, so the proxy should
enforce its own quotas.

## Compatibility with Claude Artifacts

Mayfly follows the publicly documented model of Claude's artifacts. It does not
imitate Anthropic's service or claim compatibility with an API that Anthropic
has not documented. This table separates what is documented from what is not,
as of 2026-11.

| Claude Artifacts (public documentation) | Mayfly |
| --- | --- |
| Published pages are HTML or Markdown files, and Markdown renders as a styled page ([Claude Code artifacts](https://code.claude.com/docs/en/artifacts)) | `html` and `markdown` artifacts. `wiki.mjs artifact-publish` takes `.html`, `.htm` or `.md`, as Claude Code's publish does |
| Republishing updates the same URL, and a publish built on a stale copy is refused | `PUT` with `If-Match` keeps the artifact's URL. A stale version is refused with `412` |
| Editors see each update live | Studios poll and load others' saves, or show a conflict banner |
| Pages run under a strict CSP on a separate sandboxed origin | Opaque-origin sandbox frame with its own CSP (see the runtime section) |
| External scripts are allowed from a few CDNs, and `fetch` may reach the page's own origin and Google Fonts | **Different:** no network APIs (fetch, XHR, WebSocket, WebRTC, remote scripts or images). Inline everything a page needs, or create a design artifact instead |
| Personal and shared storage, with limits documented in prose ([help center](https://support.claude.com/en/articles/9487310-what-are-artifacts-and-how-do-i-use-them)) | Personal (browser-local) and shared (wiki) storage. The limits are different (see the storage section) |
| JavaScript names such as `window.storage` are **not officially specified** | **Best effort:** `window.storage.get/set/delete/list(…, shared)` follows the shape widely described by third parties. Treat it as convenience, not a guaranteed contract. `window.mayfly.storage` is Mayfly's documented name |
| Artifacts can call Claude or MCP connectors under the viewer's account | **Partly.** `window.claude.complete(prompt)` works when the operator configures an AI proxy; usage is billed to the operator, not the viewer, because Mayfly has no viewer accounts. Connectors are not supported |
| Uploads, comments, sharing roles and org visibility | Not supported. Access is the wiki capability. Discuss in wiki pages or a linked chat |
| React artifacts on claude.ai, with the libraries its system prompt lists | **Mostly.** `react` artifacts run on Preact with Tailwind and every listed library except TensorFlow (lucide-react 0.383.0, recharts, mathjs, lodash, d3, Plotly, Three.js r128, Papa Parse, SheetJS, Chart.js, Tone, mammoth). shadcn components are Mayfly's approximations |
| No public REST API to create artifacts; Enterprise compliance endpoints list, read and delete them | Mayfly documents a full create, read, update, delete, versions and storage API (above) |
| No documented wireframe format | `design` artifacts and the `mayfly-design` schema are Mayfly-specific |

## Security notes

- Running an artifact runs code written by whoever can edit the wiki. The
  sandbox stops it from using network APIs or reaching the studio, but it can
  still display misleading content, use CPU, ask viewers to type things, show
  `alert`/`confirm` dialogs (`allow-modals`) and fake forms or file pickers
  (`allow-forms`).
- Browsers leave a few side channels that CSP does not close, so the sandbox
  limits exfiltration but cannot guarantee zero network contact:
  - **WebRTC** is outside CSP. The runtime removes every `RTC*` interface
    before artifact code runs, and nested frames are inaccessible, so peer
    connections (STUN/TURN) are blocked. Tests verify no UDP leaves.
  - **Resource hints** act when a `<link>` is inserted. In Chrome,
    `rel=prerender` still makes one HTTP request and `rel=preconnect` opens
    connections to any host, so an artifact can leak data to a server in a
    URL. `dns-prefetch` is disabled with `X-DNS-Prefetch-Control: off`. The
    egress test pins exactly which hints still leave, so a browser change is
    noticed.
- A sandboxed document can still navigate *itself*. A URL carries data, which
  could include what a viewer typed. After every frame load, the studio pings
  the runtime over its private port. A navigated frame cannot answer, so the
  artifact is stopped within 5 s. An artifact that blocks its main thread for
  that long is stopped too. By then the first request may already have been
  sent. Navigating to a `data:` or `blob:` document keeps the frame's CSP
  (tested), so it cannot fetch either.
- Because of these channels, do not type secrets into artifacts you do not
  trust.
- React apps run in the same sandbox as HTML apps. Runtime libraries come
  from Mayfly's own server through the studio, from a fixed allowlist; the
  artifact cannot choose a URL.
- `window.claude.complete` calls reach the operator's AI proxy only through the
  studio, which holds the wiki bearer, and only when a proxy is configured.
  Prompts may contain anything the artifact can see, including what viewers
  type into it.
- Design and Markdown artifacts never run code. Designs are drawn through DOM
  APIs from validated data. Markdown uses the wiki's sanitizing renderer:
  raw HTML stays literal, and media loads only on click.
- Copied artifact links include the wiki key.
- Artifacts are included in administrator backups and restores when
  [management](management.md) is enabled. They are deleted with the wiki. They
  are not yet included in wiki ZIP exports.

## Implementation notes

Mayfly inlines its browser code under nonce-authorized scripts and has no
frontend build. The studio therefore uses plain DOM code, styled with Mayfly's
theme variables in a restrained shadcn-like visual language.

As of 2026-11, shadcn/ui ships components that are copied into React
projects, and `@shadcn/helpers` adds AI-SDK adapters. Neither is a framework-free
SDK. The "UI SDK" announced in November 2026 is Vercel's
(`@ui-sdk/core`, Apache-2.0). It is in beta and distributed through npm, with
a Web Components adapter and no documented no-build path. Adopting either
would add React or a bundler and a beta API to a deliberately small,
inspectable app. Revisit this if Vercel's UI SDK publishes a stable,
self-contained browser build.
