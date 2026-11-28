/* Mayfly Artifact Design Editor — vanilla ES2022, strict-CSP safe, zero dependencies. */
const mayflyDesignApi = (function () {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
  const COLOR_RE = /^(?:#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6}|#[0-9a-fA-F]{8}|transparent)$/;
  const MAX_FRAMES = 100, MAX_NODES = 2000, MAX_BYTES = 5242880; // matches the server's artifact content limit
  const MAX_COORD = 100000, MAX_FRAME_DIM = 20000, MAX_HISTORY = 100, GRID_STEP = 8;
  const FONT_STACK = 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  const NODE_TYPE_SET = new Set(['rect', 'ellipse', 'text', 'button', 'input', 'checkbox', 'toggle', 'image', 'line', 'arrow', 'note']);
  const WEIGHTS = [400, 500, 600, 700];
  const ALIGNS = new Set(['left', 'center', 'right']);

  const FRAME_PRESETS = {
    phone:   { name: 'Phone',   w: 390,  h: 844 },
    tablet:  { name: 'Tablet',  w: 834,  h: 1194 },
    desktop: { name: 'Desktop', w: 1440, h: 900 }
  };

  const TYPE_DEFAULTS = {
    rect:     { w: 160, h: 100, text: '',               style: { fill: '#f4f4f5', stroke: '#a1a1aa', strokeWidth: 1.5, radius: 6,  color: '#18181b', fontSize: 14, fontWeight: 400, align: 'center', opacity: 1 } },
    ellipse:  { w: 120, h: 120, text: '',               style: { fill: '#f4f4f5', stroke: '#a1a1aa', strokeWidth: 1.5, radius: 0,  color: '#18181b', fontSize: 14, fontWeight: 400, align: 'center', opacity: 1 } },
    text:     { w: 220, h: 36,  text: 'Text',           style: { fill: 'transparent', stroke: 'transparent', strokeWidth: 0, radius: 0, color: '#18181b', fontSize: 16, fontWeight: 500, align: 'left', opacity: 1 } },
    button:   { w: 140, h: 40,  text: 'Button',         style: { fill: '#18181b', stroke: '#18181b', strokeWidth: 1,   radius: 6,  color: '#ffffff', fontSize: 14, fontWeight: 600, align: 'center', opacity: 1 } },
    input:    { w: 220, h: 40,  text: 'Placeholder...', style: { fill: '#ffffff', stroke: '#d4d4d8', strokeWidth: 1.5, radius: 6,  color: '#71717a', fontSize: 14, fontWeight: 400, align: 'left',   opacity: 1 } },
    checkbox: { w: 170, h: 28,  text: 'Checkbox label', style: { fill: '#ffffff', stroke: '#71717a', strokeWidth: 1.5, radius: 4,  color: '#18181b', fontSize: 14, fontWeight: 400, align: 'left',   opacity: 1 } },
    toggle:   { w: 170, h: 28,  text: 'Toggle option',  style: { fill: '#18181b', stroke: '#71717a', strokeWidth: 1,   radius: 12, color: '#18181b', fontSize: 14, fontWeight: 400, align: 'left',   opacity: 1 } },
    image:    { w: 240, h: 160, text: 'Image',          style: { fill: '#f4f4f5', stroke: '#a1a1aa', strokeWidth: 1.5, radius: 6,  color: '#71717a', fontSize: 13, fontWeight: 500, align: 'center', opacity: 1 } },
    line:     { w: 160, h: 0,   text: '',               style: { fill: 'transparent', stroke: '#18181b', strokeWidth: 2, radius: 0, color: '#18181b', fontSize: 12, fontWeight: 400, align: 'center', opacity: 1 } },
    arrow:    { w: 160, h: 0,   text: '',               style: { fill: 'transparent', stroke: '#18181b', strokeWidth: 2, radius: 0, color: '#18181b', fontSize: 12, fontWeight: 400, align: 'center', opacity: 1 } },
    note:     { w: 200, h: 140, text: 'Sticky note...', style: { fill: '#fde68a', stroke: '#f59e0b', strokeWidth: 1,   radius: 4,  color: '#451a03', fontSize: 13, fontWeight: 400, align: 'left',   opacity: 1 } }
  };

  // Canvas navigation follows design-tool conventions: wheel/trackpad pans,
  // pinch or Ctrl/Cmd+wheel zooms at the pointer, Space/H/middle-drag pans.
  const MIN_ZOOM = 0.02, MAX_ZOOM = 32;
  const isNavTool = id => id === 'select' || id === 'hand';
  const TOOL_LIST = [
    { id: 'select', label: 'Select', key: 'V' }, { id: 'hand', label: 'Hand', key: 'H' }, { id: 'frame', label: 'Frame', key: 'F' },
    { id: 'rect', label: 'Rect', key: 'R' }, { id: 'ellipse', label: 'Ellipse', key: 'O' },
    { id: 'text', label: 'Text', key: 'T' }, { id: 'button', label: 'Button', key: 'B' },
    { id: 'input', label: 'Input', key: 'I' }, { id: 'checkbox', label: 'Checkbox', key: '' },
    { id: 'toggle', label: 'Toggle', key: '' }, { id: 'image', label: 'Image', key: 'M' },
    { id: 'line', label: 'Line', key: 'L' }, { id: 'arrow', label: 'Arrow', key: 'A' },
    { id: 'note', label: 'Note', key: 'N' }
  ];

  const ICON_PATHS = {
    select:    ['M4 3l6.5 16 2.5-6 6-2.5L4 3z'],
    hand:      ['M8 13V5.5a1.5 1.5 0 0 1 3 0V12', 'M11 11V4.5a1.5 1.5 0 0 1 3 0V11', 'M14 11V6.5a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-7 7h-.5a6 6 0 0 1-4.8-2.4L3.4 16a1.6 1.6 0 0 1 2.4-2.1L8 16'],
    frame:     ['M6 3v18', 'M18 3v18', 'M3 6h18', 'M3 18h18'],
    rect:      ['M4 5h16v14H4z'],
    ellipse:   ['M12 4a8 8 0 1 0 0 16 8 8 0 1 0 0-16'],
    text:      ['M5 6V4h14v2', 'M12 4v16', 'M9 20h6'],
    button:    ['M4 8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8z', 'M8 12h8'],
    input:     ['M3 7h18v10H3z', 'M7 10v4'],
    checkbox:  ['M4 5h14v14H4z', 'M7.5 12l2.5 2.5 5-5'],
    toggle:    ['M3 12a5 5 0 0 1 5-5h8a5 5 0 0 1 0 10H8a5 5 0 0 1-5-5z', 'M16 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5'],
    image:     ['M4 5h16v14H4z', 'M4 16l5-5 4 4 3-3 4 4', 'M9 9.5a1 1 0 1 0 0 .01'],
    line:      ['M5 19L19 5'],
    arrow:     ['M5 19L19 5', 'M11 5h8v8'],
    note:      ['M4 4h16v11l-5 5H4V4z', 'M15 20v-5h5'],
    layers:    ['M12 3l9 5-9 5-9-5 9-5z', 'M3 13l9 5 9-5', 'M3 17l9 5 9-5'],
    inspector: ['M4 6h16', 'M4 12h10', 'M4 18h16', 'M18 10v4'],
    undo:      ['M9 14L4 9l5-5', 'M4 9h10a5 5 0 0 1 0 10h-3'],
    redo:      ['M15 14l5-5-5-5', 'M20 9H10a5 5 0 0 0 0 10h3'],
    grid:      ['M4 4h1v1H4z', 'M11.5 4h1v1h-1z', 'M19 4h1v1h-1z', 'M4 11.5h1v1H4z', 'M11.5 11.5h1v1h-1z', 'M19 11.5h1v1h-1z', 'M4 19h1v1H4z', 'M11.5 19h1v1h-1z', 'M19 19h1v1h-1z'],
    play:      ['M6 4l13 8-13 8V4z'],
    lock:      ['M6 11h12v9H6z', 'M8 11V7a4 4 0 0 1 8 0v4'],
    unlock:    ['M6 11h12v9H6z', 'M8 11V7a4 4 0 0 1 7.6-1.7'],
    trash:     ['M4 6h16', 'M9 6V4h6v2', 'M6 6l1 14h10l1-14'],
    chevronD:  ['M6 9l6 6 6-6'],
    chevronR:  ['M9 6l6 6-6 6'],
    back:      ['M15 18l-6-6 6-6'],
    close:     ['M6 6l12 12', 'M18 6L6 18'],
    link:      ['M10 13a4 4 0 0 0 5.7 0l2.3-2.3a4 4 0 0 0-5.7-5.7L11 6.3', 'M14 11a4 4 0 0 0-5.7 0L6 13.3a4 4 0 0 0 5.7 5.7L13 17.7']
  };

  // --- Utilities ---
  const clamp = (n, min, max) => (n < min ? min : (n > max ? max : n));
  const finiteNum = (v, fb) => (typeof v === 'number' && Number.isFinite(v) ? v : fb);
  const rc = (n) => Math.round(n * 100) / 100;
  const isLineType = (t) => t === 'line' || t === 'arrow';
  const deepClone = (o) => JSON.parse(JSON.stringify(o));
  const capType = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  const utf8Bytes = (s) => (typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(s).length : unescape(encodeURIComponent(s)).length);
  const escapeXml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  function newId(prefix, used) {
    for (let i = 0; i < 8; i++) {
      const raw = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
        ? crypto.randomUUID().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 16)
        : Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
      const id = ((prefix || 'id') + '_' + raw).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
      if (ID_RE.test(id) && (!used || !used.has(id))) { if (used) used.add(id); return id; }
    }
    const fb = (prefix || 'id') + '_' + Date.now().toString(36);
    if (used) used.add(fb);
    return fb;
  }

  function colorToHex6(c, fb) {
    if (typeof c !== 'string' || c === 'transparent') return fb || '#ffffff';
    if (/^#[0-9a-fA-F]{6}$/.test(c)) return c.toLowerCase();
    if (/^#[0-9a-fA-F]{8}$/.test(c)) return c.slice(0, 7).toLowerCase();
    if (/^#[0-9a-fA-F]{3}$/.test(c)) return ('#' + c[1] + c[1] + c[2] + c[2] + c[3] + c[3]).toLowerCase();
    return fb || '#ffffff';
  }

  function nearestWeight(n) {
    return WEIGHTS.reduce((best, w) => (Math.abs(n - w) < Math.abs(n - best) ? w : best), 400);
  }

  // --- Strict-CSP DOM Helpers ---
  function el(tag, className, attrs, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== undefined && v !== null && k !== 'style' && !k.startsWith('on')) node.setAttribute(k, String(v));
      }
    }
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function svgEl(tag, attrs) {
    const node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== undefined && v !== null && k !== 'style' && !k.startsWith('on')) node.setAttribute(k, String(v));
      }
    }
    return node;
  }

  function makeIcon(name, small) {
    const svg = svgEl('svg', { viewBox: '0 0 24 24', class: small ? 'mfd-icon mfd-icon-sm' : 'mfd-icon', 'aria-hidden': 'true', focusable: 'false' });
    for (const d of (ICON_PATHS[name] || ICON_PATHS.rect)) svg.appendChild(svgEl('path', { d }));
    return svg;
  }

  // --- Text Measurement & Word Wrapping ---
  let measureCtx = null;
  function measureTextWidth(str, fontSize, fontWeight) {
    if (!str) return 0;
    if (measureCtx === null && typeof document !== 'undefined') {
      try { measureCtx = document.createElement('canvas').getContext('2d') || false; } catch (_) { measureCtx = false; }
    }
    if (measureCtx) {
      measureCtx.font = fontWeight + ' ' + fontSize + 'px ' + FONT_STACK;
      return measureCtx.measureText(str).width;
    }
    return str.length * fontSize * 0.56;
  }

  function wrapLines(text, maxWidth, fontSize, fontWeight) {
    if (!text) return [];
    const safeW = Math.max(fontSize, maxWidth);
    const lines = [];
    const pushWord = (word) => {
      let chunk = '';
      for (const ch of word) {
        if (chunk && measureTextWidth(chunk + ch, fontSize, fontWeight) > safeW) { lines.push(chunk); chunk = ch; }
        else chunk += ch;
      }
      return chunk;
    };
    for (const para of String(text).split(/\r?\n/)) {
      if (para === '') { lines.push(''); continue; }
      let cur = '';
      for (const tok of para.split(/(\s+)/)) {
        if (!tok) continue;
        if (measureTextWidth(cur + tok, fontSize, fontWeight) <= safeW) {
          cur += tok;
        } else if (cur === '') {
          cur = pushWord(tok);
        } else {
          lines.push(cur.trimEnd());
          const next = tok.trimStart();
          cur = measureTextWidth(next, fontSize, fontWeight) > safeW ? pushWord(next) : next;
        }
      }
      if (cur !== '') lines.push(cur.trimEnd());
    }
    return lines;
  }

  // --- Schema Normalization & Blank Document ---
  function normalizeStyle(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    if (typeof raw.fill === 'string' && COLOR_RE.test(raw.fill)) out.fill = raw.fill;
    if (typeof raw.stroke === 'string' && COLOR_RE.test(raw.stroke)) out.stroke = raw.stroke;
    if (typeof raw.strokeWidth === 'number' && Number.isFinite(raw.strokeWidth)) out.strokeWidth = clamp(raw.strokeWidth, 0, 64);
    if (typeof raw.radius === 'number' && Number.isFinite(raw.radius)) out.radius = clamp(raw.radius, 0, 1000);
    if (typeof raw.color === 'string' && COLOR_RE.test(raw.color)) out.color = raw.color;
    if (typeof raw.fontSize === 'number' && Number.isFinite(raw.fontSize)) out.fontSize = clamp(raw.fontSize, 4, 400);
    if (typeof raw.fontWeight === 'number' && Number.isFinite(raw.fontWeight)) out.fontWeight = nearestWeight(raw.fontWeight);
    if (typeof raw.align === 'string' && ALIGNS.has(raw.align)) out.align = raw.align;
    if (typeof raw.opacity === 'number' && Number.isFinite(raw.opacity)) out.opacity = clamp(raw.opacity, 0, 1);
    return out;
  }

  function normalize(doc) {
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('Invalid design document: expected an object');
    if (doc.format !== 'mayfly-design') throw new Error('Invalid design document: format must be "mayfly-design"');
    if (doc.version !== undefined && doc.version !== 1) throw new Error('Invalid design document: version must be 1');

    const usedIds = new Set(), frameIds = new Set(), frames = [], nodes = [];
    const rawFrames = Array.isArray(doc.frames) ? doc.frames : [];
    for (let i = 0; i < rawFrames.length && frames.length < MAX_FRAMES; i++) {
      const f = rawFrames[i];
      if (!f || typeof f !== 'object' || Array.isArray(f)) continue;
      const id = (typeof f.id === 'string' && ID_RE.test(f.id) && !usedIds.has(f.id)) ? f.id : newId('f', usedIds);
      usedIds.add(id); frameIds.add(id);
      frames.push({
        id,
        name: (typeof f.name === 'string' ? f.name : 'Frame').slice(0, 120),
        x: clamp(finiteNum(f.x, 0), -MAX_COORD, MAX_COORD),
        y: clamp(finiteNum(f.y, 0), -MAX_COORD, MAX_COORD),
        w: clamp(finiteNum(f.w, 390), 1, MAX_FRAME_DIM),
        h: clamp(finiteNum(f.h, 844), 1, MAX_FRAME_DIM),
        fill: (typeof f.fill === 'string' && COLOR_RE.test(f.fill)) ? f.fill : '#ffffff'
      });
    }

    const rawNodes = Array.isArray(doc.nodes) ? doc.nodes : [];
    for (let i = 0; i < rawNodes.length && nodes.length < MAX_NODES; i++) {
      const n = rawNodes[i];
      if (!n || typeof n !== 'object' || Array.isArray(n) || typeof n.type !== 'string' || !NODE_TYPE_SET.has(n.type)) continue;
      const id = (typeof n.id === 'string' && ID_RE.test(n.id) && !usedIds.has(n.id)) ? n.id : newId('n', usedIds);
      usedIds.add(id);
      const def = TYPE_DEFAULTS[n.type];
      const line = isLineType(n.type);
      nodes.push({
        id,
        frame: (typeof n.frame === 'string' && frameIds.has(n.frame)) ? n.frame : null,
        type: n.type,
        name: (typeof n.name === 'string' ? n.name : capType(n.type)).slice(0, 120),
        x: clamp(finiteNum(n.x, 0), -MAX_COORD, MAX_COORD),
        y: clamp(finiteNum(n.y, 0), -MAX_COORD, MAX_COORD),
        w: clamp(finiteNum(n.w, def.w), line ? -MAX_COORD : 1, MAX_COORD),
        h: clamp(finiteNum(n.h, def.h), line ? -MAX_COORD : 1, MAX_COORD),
        text: typeof n.text === 'string' ? n.text.slice(0, 4000) : '',
        style: normalizeStyle(n.style),
        link: (typeof n.link === 'string' && frameIds.has(n.link)) ? n.link : null,
        locked: Boolean(n.locked)
      });
    }

    const out = { format: 'mayfly-design', version: 1, frames, nodes };
    while (utf8Bytes(JSON.stringify(out)) > MAX_BYTES) {
      if (out.nodes.length > 0) out.nodes.splice(out.nodes.length - Math.max(1, Math.floor(out.nodes.length * 0.1)));
      else if (out.frames.length > 0) out.frames.pop();
      else break;
    }
    return out;
  }

  function blank(preset) {
    const key = preset && FRAME_PRESETS[preset] ? preset : 'desktop';
    const spec = FRAME_PRESETS[key];
    const used = new Set(), fid = newId('f', used);
    const padX = key === 'phone' ? 24 : 64;
    const contentW = Math.min(480, spec.w - padX * 2);
    return {
      format: 'mayfly-design',
      version: 1,
      frames: [{ id: fid, name: spec.name, x: 0, y: 0, w: spec.w, h: spec.h, fill: '#ffffff' }],
      nodes: [
        { id: newId('n', used), frame: fid, type: 'text', name: 'Heading', x: padX, y: 56, w: contentW, h: 44, text: 'Untitled screen', style: { fill: 'transparent', stroke: 'transparent', strokeWidth: 0, color: '#18181b', fontSize: 28, fontWeight: 700, align: 'left', opacity: 1 }, link: null, locked: false },
        { id: newId('n', used), frame: fid, type: 'text', name: 'Subtitle', x: padX, y: 108, w: contentW, h: 44, text: 'Pick a tool from the toolbar to sketch your layout.', style: { fill: 'transparent', stroke: 'transparent', strokeWidth: 0, color: '#71717a', fontSize: 15, fontWeight: 400, align: 'left', opacity: 1 }, link: null, locked: false },
        { id: newId('n', used), frame: fid, type: 'button', name: 'Primary button', x: padX, y: 172, w: 152, h: 42, text: 'Get started', style: { fill: '#18181b', stroke: '#18181b', strokeWidth: 1, radius: 6, color: '#ffffff', fontSize: 14, fontWeight: 600, align: 'center', opacity: 1 }, link: null, locked: false }
      ]
    };
  }

  // --- Geometry & Unified Node Shape Primitives ---
  function itemBounds(item) {
    if (item && isLineType(item.type)) {
      return { x: Math.min(item.x, item.x + item.w), y: Math.min(item.y, item.y + item.h), w: Math.max(1, Math.abs(item.w)), h: Math.max(1, Math.abs(item.h)) };
    }
    return { x: item.x, y: item.y, w: item.w, h: item.h };
  }
  const rectsIntersect = (a, b) => a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;
  const pointInFrame = (px, py, f) => px >= f.x && px <= f.x + f.w && py >= f.y && py <= f.y + f.h;
  const nodeCenter = (n) => ({ x: n.x + n.w / 2, y: n.y + n.h / 2 });
  const mergedStyle = (n) => Object.assign({}, (TYPE_DEFAULTS[n.type] || TYPE_DEFAULTS.rect).style, n.style || {});

  function findContainingFrame(doc, cx, cy) {
    for (let i = doc.frames.length - 1; i >= 0; i--) {
      if (pointInFrame(cx, cy, doc.frames[i])) return doc.frames[i].id;
    }
    return null;
  }

  function arrowHeadPoints(x1, y1, x2, y2, sw) {
    const ang = Math.atan2(y2 - y1, x2 - x1), len = Math.max(10, sw * 4.5), sp = Math.PI / 6.5;
    return `${rc(x2)},${rc(y2)} ${rc(x2 - len * Math.cos(ang - sp))},${rc(y2 - len * Math.sin(ang - sp))} ${rc(x2 - len * Math.cos(ang + sp))},${rc(y2 - len * Math.sin(ang + sp))}`;
  }

  function computeTextLayout(node, st) {
    const fontSize = st.fontSize || 14, fontWeight = st.fontWeight || 400, align = st.align || 'left';
    const lineHeight = Math.round(fontSize * 1.32);
    if (isLineType(node.type)) {
      return { lines: node.text ? [node.text] : [], anchor: 'middle', tx: node.x + node.w / 2, startY: node.y + node.h / 2 - 8, lineHeight, fontSize, fontWeight };
    }
    let bx = node.x, bw = node.w, padX = 8, padY = 6, vAlign = 'middle';
    if (node.type === 'text') { padX = 2; padY = 2; vAlign = 'top'; }
    else if (node.type === 'note') { padX = 12; padY = 12; vAlign = 'top'; }
    else if (node.type === 'input') { padX = 12; padY = 4; }
    else if (node.type === 'checkbox') { bx = node.x + 26; bw = Math.max(12, node.w - 26); padX = 2; padY = 2; }
    else if (node.type === 'toggle') { bx = node.x + 48; bw = Math.max(12, node.w - 48); padX = 2; padY = 2; }
    else if (node.type === 'button') { padX = 10; padY = 4; }

    const lines = wrapLines(node.text || '', Math.max(8, bw - padX * 2), fontSize, fontWeight);
    const totalH = lines.length * lineHeight;
    const startY = (vAlign === 'top' ? node.y + padY : node.y + Math.max(padY, (node.h - totalH) / 2)) + fontSize * 0.85;
    const tx = align === 'center' ? bx + bw / 2 : (align === 'right' ? bx + bw - padX : bx + padX);
    const anchor = align === 'center' ? 'middle' : (align === 'right' ? 'end' : 'start');
    return { lines, anchor, tx, startY, lineHeight, fontSize, fontWeight };
  }

  function buildNodePrimitives(node, st, interactive) {
    const fill = st.fill || 'transparent', stroke = st.stroke || 'transparent', sw = st.strokeWidth || 0;
    const r = Math.min(st.radius || 0, Math.min(Math.abs(node.w), Math.abs(node.h)) / 2);
    const prims = [];

    if (node.type === 'rect' || node.type === 'button' || node.type === 'input' || node.type === 'text') {
      prims.push({ tag: 'rect', attrs: { x: node.x, y: node.y, width: node.w, height: node.h, rx: r, ry: r, fill, stroke, 'stroke-width': sw } });
    } else if (node.type === 'ellipse') {
      prims.push({ tag: 'ellipse', attrs: { cx: node.x + node.w / 2, cy: node.y + node.h / 2, rx: node.w / 2, ry: node.h / 2, fill, stroke, 'stroke-width': sw } });
    } else if (node.type === 'checkbox') {
      if (interactive) prims.push({ tag: 'rect', attrs: { x: node.x, y: node.y, width: node.w, height: node.h, fill: 'transparent', stroke: 'none' } });
      const bs = Math.min(18, Math.max(12, node.h - 4)), bx = node.x, by = node.y + (node.h - bs) / 2;
      prims.push({ tag: 'rect', attrs: { x: bx, y: by, width: bs, height: bs, rx: Math.min(st.radius !== undefined ? st.radius : 4, bs / 2), fill: fill === 'transparent' ? '#ffffff' : fill, stroke: stroke === 'transparent' ? '#71717a' : stroke, 'stroke-width': Math.max(1, sw || 1.5) } });
      prims.push({ tag: 'path', attrs: { d: `M${rc(bx + bs * 0.24)} ${rc(by + bs * 0.52)} L${rc(bx + bs * 0.44)} ${rc(by + bs * 0.72)} L${rc(bx + bs * 0.78)} ${rc(by + bs * 0.32)}`, fill: 'none', stroke: st.color || '#18181b', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } });
    } else if (node.type === 'toggle') {
      if (interactive) prims.push({ tag: 'rect', attrs: { x: node.x, y: node.y, width: node.w, height: node.h, fill: 'transparent', stroke: 'none' } });
      const tw = 38, th = Math.min(22, Math.max(14, node.h - 2)), tx = node.x, ty = node.y + (node.h - th) / 2;
      prims.push({ tag: 'rect', attrs: { x: tx, y: ty, width: tw, height: th, rx: th / 2, ry: th / 2, fill: fill === 'transparent' ? '#18181b' : fill, stroke, 'stroke-width': sw } });
      prims.push({ tag: 'circle', attrs: { cx: tx + tw - th / 2, cy: ty + th / 2, r: Math.max(4, th / 2 - 3), fill: '#ffffff' } });
    } else if (node.type === 'image') {
      const cs = stroke === 'transparent' ? '#a1a1aa' : stroke;
      prims.push({ tag: 'rect', attrs: { x: node.x, y: node.y, width: node.w, height: node.h, rx: r, ry: r, fill, stroke, 'stroke-width': sw } });
      prims.push({ tag: 'line', attrs: { x1: node.x + 2, y1: node.y + 2, x2: node.x + node.w - 2, y2: node.y + node.h - 2, stroke: cs, 'stroke-width': 1, opacity: 0.4 } });
      prims.push({ tag: 'line', attrs: { x1: node.x + node.w - 2, y1: node.y + 2, x2: node.x + 2, y2: node.y + node.h - 2, stroke: cs, 'stroke-width': 1, opacity: 0.4 } });
    } else if (node.type === 'note') {
      const fold = Math.min(18, Math.min(node.w, node.h) * 0.25), x = node.x, y = node.y, w = node.w, h = node.h;
      prims.push({ tag: 'path', attrs: { d: `M${x} ${y} H${x + w} V${y + h - fold} L${x + w - fold} ${y + h} H${x} Z`, fill, stroke, 'stroke-width': sw, 'stroke-linejoin': 'round' } });
      prims.push({ tag: 'path', attrs: { d: `M${x + w - fold} ${y + h} V${y + h - fold} H${x + w} Z`, fill: stroke === 'transparent' ? '#d97706' : stroke, opacity: 0.28 } });
    } else if (isLineType(node.type)) {
      const x1 = node.x, y1 = node.y, x2 = node.x + node.w, y2 = node.y + node.h;
      const ls = stroke === 'transparent' ? '#18181b' : stroke, lsw = Math.max(1, sw || 2);
      if (interactive) prims.push({ tag: 'line', attrs: { x1, y1, x2, y2, stroke: 'transparent', 'stroke-width': Math.max(14, lsw + 10), 'stroke-linecap': 'round' } });
      prims.push({ tag: 'line', attrs: { x1, y1, x2, y2, stroke: ls, 'stroke-width': lsw, 'stroke-linecap': 'round' } });
      if (node.type === 'arrow' && (node.w !== 0 || node.h !== 0)) {
        prims.push({ tag: 'polygon', attrs: { points: arrowHeadPoints(x1, y1, x2, y2, lsw), fill: ls } });
      }
    }
    return { prims, r, fill };
  }

  function renderNodeToDom(node, defsEl, clipPrefix, opts) {
    const st = mergedStyle(node);
    const g = svgEl('g', { class: 'mfd-node-group', 'data-id': node.id, 'data-kind': 'node', opacity: st.opacity !== undefined ? st.opacity : 1 });
    const { prims, r, fill } = buildNodePrimitives(node, st, true);
    for (const p of prims) g.appendChild(svgEl(p.tag, p.attrs));

    if (node.text && (!opts || opts.hideTextId !== node.id)) {
      const layout = computeTextLayout(node, st);
      if (layout.lines.length > 0) {
        let host = g;
        if (!isLineType(node.type) && defsEl) {
          const cid = clipPrefix + '_' + node.id;
          const cp = svgEl('clipPath', { id: cid });
          cp.appendChild(svgEl('rect', { x: node.x, y: node.y, width: node.w, height: node.h, rx: r, ry: r }));
          defsEl.appendChild(cp);
          host = svgEl('g', { 'clip-path': `url(#${cid})` });
          g.appendChild(host);
        }
        if (node.type === 'image') {
          const cw = Math.min(node.w - 16, Math.max(48, measureTextWidth(layout.lines[0], layout.fontSize, layout.fontWeight) + 18));
          const ch = layout.lines.length * layout.lineHeight + 8;
          host.appendChild(svgEl('rect', { x: node.x + (node.w - cw) / 2, y: layout.startY - layout.fontSize * 0.85 - 4, width: cw, height: ch, rx: 4, fill: fill === 'transparent' ? '#f4f4f5' : fill, opacity: 0.9 }));
        }
        const textEl = svgEl('text', { fill: st.color || '#18181b', 'font-size': layout.fontSize, 'font-weight': layout.fontWeight, 'font-family': FONT_STACK, 'text-anchor': layout.anchor });
        layout.lines.forEach((line, i) => {
          const ts = svgEl('tspan', { x: rc(layout.tx), y: rc(layout.startY + i * layout.lineHeight) });
          ts.textContent = line || ' ';
          textEl.appendChild(ts);
        });
        host.appendChild(textEl);
      }
    }

    if (node.link && opts && opts.showLinkBadge && !isLineType(node.type)) {
      const bx = node.x + node.w - 10, by = node.y - 2;
      const badge = svgEl('g', { 'pointer-events': 'none' });
      badge.appendChild(svgEl('circle', { cx: bx, cy: by, r: 7, fill: 'var(--accent)', stroke: 'var(--bg)', 'stroke-width': 1.5 }));
      badge.appendChild(svgEl('path', { d: `M${bx - 2.5} ${by} H${bx + 2.5} M${bx + 0.5} ${by - 2.2} L${bx + 2.8} ${by} L${bx + 0.5} ${by + 2.2}`, fill: 'none', stroke: 'var(--on-accent)', 'stroke-width': 1.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
      g.appendChild(badge);
    }
    return g;
  }

  // --- Standalone SVG & HTML Export ---
  function primToXml(p) {
    const attrs = Object.entries(p.attrs).map(([k, v]) => `${k}="${escapeXml(v)}"`).join(' ');
    return `<${p.tag} ${attrs}/>`;
  }

  function serializeNodeSvg(node, clipPrefix, defsOut) {
    const st = mergedStyle(node);
    const { prims, r, fill } = buildNodePrimitives(node, st, false);
    const parts = [`<g opacity="${st.opacity !== undefined ? st.opacity : 1}">`];
    for (const p of prims) parts.push(primToXml(p));

    if (node.text) {
      const layout = computeTextLayout(node, st);
      if (layout.lines.length > 0) {
        let open = '', close = '';
        if (!isLineType(node.type)) {
          const cid = escapeXml(clipPrefix + '_' + node.id);
          defsOut.push(`<clipPath id="${cid}"><rect x="${node.x}" y="${node.y}" width="${node.w}" height="${node.h}" rx="${r}" ry="${r}"/></clipPath>`);
          open = `<g clip-path="url(#${cid})">`; close = '</g>';
        }
        let pill = '';
        if (node.type === 'image') {
          const cw = Math.min(node.w - 16, Math.max(48, measureTextWidth(layout.lines[0], layout.fontSize, layout.fontWeight) + 18));
          const ch = layout.lines.length * layout.lineHeight + 8;
          pill = `<rect x="${rc(node.x + (node.w - cw) / 2)}" y="${rc(layout.startY - layout.fontSize * 0.85 - 4)}" width="${rc(cw)}" height="${rc(ch)}" rx="4" fill="${fill === 'transparent' ? '#f4f4f5' : fill}" opacity="0.9"/>`;
        }
        const tspans = layout.lines.map((line, i) => `<tspan x="${rc(layout.tx)}" y="${rc(layout.startY + i * layout.lineHeight)}">${escapeXml(line || ' ')}</tspan>`).join('');
        parts.push(`${open}${pill}<text fill="${st.color || '#18181b'}" font-size="${layout.fontSize}" font-weight="${layout.fontWeight}" font-family="system-ui, -apple-system, sans-serif" text-anchor="${layout.anchor}">${tspans}</text>${close}`);
      }
    }
    parts.push('</g>');
    return parts.join('');
  }

  function buildExportSVG(doc, frameId) {
    const clean = normalize(doc);
    const defs = [], body = [];
    let vx = 0, vy = 0, vw = 800, vh = 600;

    if (frameId) {
      const f = clean.frames.find(x => x.id === frameId);
      if (f) {
        vx = f.x; vy = f.y; vw = f.w; vh = f.h;
        const fc = 'mfd_fclip_' + escapeXml(f.id);
        defs.push(`<clipPath id="${fc}"><rect x="${f.x}" y="${f.y}" width="${f.w}" height="${f.h}"/></clipPath>`);
        body.push(`<rect x="${f.x}" y="${f.y}" width="${f.w}" height="${f.h}" fill="${f.fill}"/><g clip-path="url(#${fc})">`);
        for (const n of clean.nodes) if (n.frame === f.id) body.push(serializeNodeSvg(n, 'mfd_ec', defs));
        body.push('</g>');
      }
    } else {
      const items = [...clean.frames, ...clean.nodes];
      if (items.length > 0) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const it of items) {
          const b = itemBounds(it);
          minX = Math.min(minX, b.x); minY = Math.min(minY, b.y);
          maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h);
        }
        vx = rc(minX - 24); vy = rc(minY - 42);
        vw = Math.max(1, rc(maxX - minX + 48)); vh = Math.max(1, rc(maxY - minY + 66));
      }
      for (const f of clean.frames) {
        body.push(`<g><rect x="${f.x}" y="${f.y}" width="${f.w}" height="${f.h}" fill="${f.fill}" stroke="#d4d4d8" stroke-width="1"/><text x="${f.x}" y="${f.y - 6}" fill="#71717a" font-size="12" font-weight="600" font-family="system-ui, -apple-system, sans-serif">${escapeXml(f.name)}</text></g>`);
      }
      for (const n of clean.nodes) body.push(serializeNodeSvg(n, 'mfd_ec', defs));
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vx} ${vy} ${vw} ${vh}" width="${vw}" height="${vh}">${defs.length ? `<defs>${defs.join('')}</defs>` : ''}${body.join('')}</svg>`;
  }

  function buildExportHTML(doc) {
    const clean = normalize(doc);
    const frameIds = new Set(clean.frames.map(f => f.id));
    const linkStyles = [], navLinks = [], sections = [];

    for (const f of clean.frames) {
      const fid = escapeXml(f.id), fname = escapeXml(f.name || 'Frame');
      navLinks.push(`<a href="#${fid}">${fname}</a>`);
      const defs = [`<clipPath id="mfd_hclip_${fid}"><rect x="${f.x}" y="${f.y}" width="${f.w}" height="${f.h}"/></clipPath>`];
      const svgNodes = [], hotspots = [];
      for (const n of clean.nodes) {
        if (n.frame !== f.id) continue;
        svgNodes.push(serializeNodeSvg(n, 'mfd_hc', defs));
        if (n.link && frameIds.has(n.link)) {
          const b = itemBounds(n), cls = 'mfd-hl-' + escapeXml(n.id);
          linkStyles.push(`.${cls}{left:${rc(((b.x - f.x) / f.w) * 100)}%;top:${rc(((b.y - f.y) / f.h) * 100)}%;width:${rc((b.w / f.w) * 100)}%;height:${rc((b.h / f.h) * 100)}%;}`);
          const tf = clean.frames.find(x => x.id === n.link);
          const lbl = escapeXml((n.text || n.name || 'Link') + ' -> ' + (tf ? tf.name : n.link));
          hotspots.push(`<a class="mfd-hotspot ${cls}" href="#${escapeXml(n.link)}" aria-label="${lbl}" title="${lbl}"></a>`);
        }
      }
      const svgMarkup = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f.x} ${f.y} ${f.w} ${f.h}" width="${f.w}" height="${f.h}"><defs>${defs.join('')}</defs><rect x="${f.x}" y="${f.y}" width="${f.w}" height="${f.h}" fill="${f.fill}"/><g clip-path="url(#mfd_hclip_${fid})">${svgNodes.join('')}</g></svg>`;
      linkStyles.push(`.mfd-fc-${fid}{max-width:${f.w}px;aspect-ratio:${f.w}/${f.h};}`);
      sections.push(`<section id="${fid}" class="mfd-frame"><header class="mfd-frame-head"><h2>${fname}</h2><span>${f.w} &times; ${f.h}</span></header><div class="mfd-frame-box mfd-fc-${fid}">${svgMarkup}${hotspots.join('')}</div></section>`);
    }

    if (clean.frames.length === 0) {
      sections.push(`<section id="canvas" class="mfd-frame"><header class="mfd-frame-head"><h2>Canvas</h2></header><div class="mfd-frame-box">${buildExportSVG(clean)}</div></section>`);
    }

    const title = clean.frames[0] ? escapeXml(clean.frames[0].name || 'Mayfly Prototype') : 'Mayfly Prototype';
    const css = [
      '*{box-sizing:border-box}body{margin:0;background:#f4f4f5;color:#18181b;font:14px/1.5 system-ui,-apple-system,sans-serif}',
      '@media(prefers-color-scheme:dark){body{background:#18181b;color:#f4f4f5}.mfd-nav{background:#27272a;border-color:#3f3f46}.mfd-frame-head{color:#a1a1aa}.mfd-frame-box{border-color:#3f3f46}}',
      '.mfd-nav{position:sticky;top:0;z-index:10;display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:10px 16px;background:#ffffff;border-bottom:1px solid #e4e4e7}',
      '.mfd-nav a{color:inherit;text-decoration:none;padding:4px 10px;border-radius:6px;border:1px solid #d4d4d8;font-size:13px;font-weight:500}.mfd-nav a:hover,.mfd-nav a:focus-visible{border-color:#2563eb;outline:none}',
      'main{max-width:1520px;margin:0 auto;padding:24px 16px 64px;display:flex;flex-direction:column;gap:40px;align-items:center}',
      '.mfd-frame{width:100%;display:flex;flex-direction:column;align-items:center;scroll-margin-top:64px}',
      '.mfd-frame-head{display:flex;align-items:baseline;gap:10px;margin-bottom:10px;color:#52525b}.mfd-frame-head h2{margin:0;font-size:15px;font-weight:600}.mfd-frame-head span{font-size:12px}',
      '.mfd-frame-box{position:relative;width:100%;border:1px solid #d4d4d8;border-radius:6px;overflow:hidden;box-shadow:0 8px 28px rgba(0,0,0,0.08);background:#ffffff}.mfd-frame-box svg{display:block;width:100%;height:auto}',
      '.mfd-hotspot{position:absolute;display:block;border-radius:4px;outline:2px solid transparent;transition:outline-color 120ms ease,background-color 120ms ease}.mfd-hotspot:hover,.mfd-hotspot:focus-visible{outline-color:#2563eb;background:rgba(37,99,235,0.12)}',
      ...linkStyles
    ].join('');
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${css}</style></head><body>${navLinks.length ? `<nav class="mfd-nav" aria-label="Frames">${navLinks.join('')}</nav>` : ''}<main>${sections.join('')}</main></body></html>`;
  }

  // --- Interactive Design Editor ---
  function editor(container, options) {
    if (!container || !(container instanceof Element)) throw new Error('mayflyDesignEditor requires a DOM container element');
    const opts = options && typeof options === 'object' ? options : {};
    const onChange = typeof opts.onChange === 'function' ? opts.onChange : null;
    const onSelectionChange = typeof opts.onSelectionChange === 'function' ? opts.onSelectionChange : null;

    let doc = opts.document ? normalize(opts.document) : blank('desktop');
    let readOnly = Boolean(opts.readOnly);
    let activeTool = 'select', snapToGrid = true, selection = [], view = { panX: 60, panY: 60, zoom: 1 };
    let undoStack = [], redoStack = [], clipboard = null;
    let collapsedFrames = new Set(), showLooseGroup = true;
    let editingTextId = null, renamingLayerId = null, presetMenuOpen = false;
    let presenting = false, presentFrameId = null, presentHistory = [], presentShowHints = false;
    let spaceDown = false, dragState = null, activePointers = new Map(), pinchState = null;
    let guides = [], marqueeRect = null, drawPreview = null, destroyed = false;

    const clipPrefix = 'mfd_c_' + Math.random().toString(36).slice(2, 8);
    const isNarrow = () => (container.clientWidth || window.innerWidth) <= 820;

    // --- Static Shell DOM ---
    const root = el('div', 'mfd', {
      'data-readonly': String(readOnly),
      'data-layers-open': isNarrow() ? 'false' : 'true',
      'data-inspector-open': isNarrow() ? 'false' : 'true'
    });
    const liveRegion = el('div', 'mfd-sr', { role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
    const toolbar = el('div', 'mfd-toolbar', { role: 'toolbar', 'aria-label': 'Design tools' });
    const toolButtons = new Map();

    const makeTbBtn = (iconName, title, onClick) => {
      const b = el('button', 'mfd-btn', { type: 'button', 'aria-label': title, title });
      b.appendChild(makeIcon(iconName, false));
      b.addEventListener('click', onClick);
      return b;
    };

    const gLeft = el('div', 'mfd-tb-group');
    const btnLayersToggle = makeTbBtn('layers', 'Toggle layers panel', () => togglePanel('layers'));
    gLeft.appendChild(btnLayersToggle);

    const gTools = el('div', 'mfd-tb-group');
    for (const tool of TOOL_LIST) {
      const b = makeTbBtn(tool.id, tool.key ? `${tool.label} (${tool.key})` : tool.label, () => {
        if (readOnly && !isNavTool(tool.id)) return;
        if (tool.id === 'frame') { setTool('frame'); togglePresetMenu(); }
        else { togglePresetMenu(false); setTool(tool.id); }
      });
      b.dataset.tool = tool.id;
      toolButtons.set(tool.id, b);
      gTools.appendChild(b);
    }

    const gHist = el('div', 'mfd-tb-group');
    const btnUndo = makeTbBtn('undo', 'Undo (Ctrl/Cmd+Z)', () => undo());
    const btnRedo = makeTbBtn('redo', 'Redo (Ctrl/Cmd+Shift+Z)', () => redo());
    const btnSnap = makeTbBtn('grid', 'Toggle 8px grid snap', () => {
      snapToGrid = !snapToGrid; updateToolbarState(); announce(snapToGrid ? 'Grid snap on' : 'Grid snap off');
    });
    gHist.append(btnUndo, btnRedo, btnSnap);

    const gRight = el('div', 'mfd-tb-group');
    const btnPresent = el('button', 'mfd-btn mfd-btn-primary', { type: 'button', 'aria-label': 'Present prototype', title: 'Present prototype' });
    btnPresent.append(makeIcon('play', true), el('span', '', null, 'Present'));
    btnPresent.addEventListener('click', () => present());
    const btnInspectorToggle = makeTbBtn('inspector', 'Toggle inspector panel', () => togglePanel('inspector'));
    gRight.append(btnPresent, btnInspectorToggle);

    toolbar.append(gLeft, el('span', 'mfd-tb-sep'), gTools, el('span', 'mfd-tb-sep'), gHist, el('div', 'mfd-tb-spacer'), gRight);

    const presetMenu = el('div', 'mfd-preset-menu', { role: 'menu', 'aria-label': 'Frame presets' });
    presetMenu.hidden = true;
    for (const [k, spec] of Object.entries(FRAME_PRESETS)) {
      const item = el('button', 'mfd-preset-item', { type: 'button', role: 'menuitem' });
      item.append(el('span', '', null, spec.name), el('span', 'mfd-preset-dim', null, `${spec.w}×${spec.h}`));
      item.addEventListener('click', () => { togglePresetMenu(false); insertFramePreset(k); });
      presetMenu.appendChild(item);
    }
    const drawFrameItem = el('button', 'mfd-preset-item', { type: 'button', role: 'menuitem' }, 'Custom (draw on canvas)');
    drawFrameItem.addEventListener('click', () => { togglePresetMenu(false); setTool('frame'); stage.focus(); });
    presetMenu.appendChild(drawFrameItem);

    const workspace = el('div', 'mfd-workspace');
    const layersPanel = el('aside', 'mfd-panel mfd-layers', { 'aria-label': 'Layers' });
    const layersBody = el('div', 'mfd-panel-body');
    layersPanel.append(el('div', 'mfd-panel-head', null, 'Layers'), layersBody);

    const stage = el('div', 'mfd-stage', { tabindex: '0', role: 'application', 'aria-label': 'Design canvas' });
    const svg = svgEl('svg', { class: 'mfd-svg' });
    const defsEl = svgEl('defs', { class: 'mfd-defs' });
    const worldG = svgEl('g', { class: 'mfd-world' });
    const framesLayer = svgEl('g', { class: 'mfd-frames-layer' });
    const nodesLayer = svgEl('g', { class: 'mfd-nodes-layer' });
    const overlayG = svgEl('g', { class: 'mfd-overlay' });
    worldG.append(framesLayer, nodesLayer);
    svg.append(defsEl, worldG, overlayG);

    const textEditEl = el('textarea', 'mfd-text-edit', { 'aria-label': 'Edit text', maxlength: '4000' });
    textEditEl.hidden = true;

    const zoomBar = el('div', 'mfd-zoom-bar', { role: 'group', 'aria-label': 'Zoom controls' });
    const btnZoomOut = el('button', 'mfd-btn', { type: 'button', 'aria-label': 'Zoom out', title: 'Zoom out' }, '−');
    const btnZoomPct = el('button', 'mfd-btn', { type: 'button', 'aria-label': 'Reset zoom to 100%', title: 'Reset zoom to 100%' }, '100%');
    const btnZoomIn = el('button', 'mfd-btn', { type: 'button', 'aria-label': 'Zoom in', title: 'Zoom in' }, '+');
    const btnZoomFit = el('button', 'mfd-btn', { type: 'button', 'aria-label': 'Fit content to view', title: 'Fit to view' }, 'Fit');
    btnZoomOut.addEventListener('click', () => zoomBy(1 / 1.25));
    btnZoomPct.addEventListener('click', () => setZoom(1));
    btnZoomIn.addEventListener('click', () => zoomBy(1.25));
    btnZoomFit.addEventListener('click', () => fitToView());
    zoomBar.append(btnZoomOut, btnZoomPct, btnZoomIn, btnZoomFit);
    stage.append(svg, textEditEl, zoomBar);

    const inspectorPanel = el('aside', 'mfd-panel mfd-inspector', { 'aria-label': 'Inspector' });
    const inspectorBody = el('div', 'mfd-panel-body mfd-inspector-body');
    inspectorPanel.append(el('div', 'mfd-panel-head', null, 'Inspector'), inspectorBody);
    workspace.append(layersPanel, stage, inspectorPanel);

    // Present Mode Overlay
    const presentOverlay = el('div', 'mfd-present', { role: 'dialog', 'aria-label': 'Prototype presentation', 'data-show-hints': 'false' });
    presentOverlay.hidden = true;
    const presentBar = el('div', 'mfd-present-bar');
    const btnPresentBack = el('button', 'mfd-btn mfd-btn-outline', { type: 'button', 'aria-label': 'Back to previous frame', title: 'Back' });
    btnPresentBack.append(makeIcon('back', true), el('span', '', null, 'Back'));
    btnPresentBack.addEventListener('click', () => { if (presentHistory.length > 0) { presentFrameId = presentHistory.pop(); renderPresent(); } });
    const presentSelect = el('select', 'mfd-select mfd-present-select', { 'aria-label': 'Select frame' });
    presentSelect.addEventListener('change', () => {
      if (presentSelect.value && presentSelect.value !== presentFrameId) {
        if (presentFrameId) presentHistory.push(presentFrameId);
        presentFrameId = presentSelect.value; renderPresent();
      }
    });
    const presentCounter = el('span', 'mfd-preset-dim');
    const btnPresentHints = el('button', 'mfd-btn mfd-btn-outline', { type: 'button', 'aria-label': 'Highlight clickable links', title: 'Highlight clickable links' });
    btnPresentHints.append(makeIcon('link', true), el('span', '', null, 'Links'));
    btnPresentHints.addEventListener('click', () => {
      presentShowHints = !presentShowHints;
      presentOverlay.setAttribute('data-show-hints', String(presentShowHints));
      btnPresentHints.setAttribute('aria-pressed', String(presentShowHints));
      btnPresentHints.classList.toggle('mfd-is-toggled', presentShowHints);
    });
    const btnPresentClose = el('button', 'mfd-btn mfd-btn-outline', { type: 'button', 'aria-label': 'Exit presentation (Esc)', title: 'Exit (Esc)' });
    btnPresentClose.append(makeIcon('close', true), el('span', '', null, 'Exit'));
    btnPresentClose.addEventListener('click', () => stopPresenting());
    presentBar.append(btnPresentBack, presentSelect, presentCounter, btnPresentHints, el('div', 'mfd-tb-spacer'), btnPresentClose);
    const presentStage = el('div', 'mfd-present-stage');
    presentOverlay.append(presentBar, presentStage);

    root.append(toolbar, presetMenu, workspace, presentOverlay, liveRegion);
    container.replaceChildren(root);

    // --- Helpers & State ---
    const findFrame = (id) => doc.frames.find(f => f.id === id) || null;
    const findNode = (id) => doc.nodes.find(n => n.id === id) || null;
    const findItem = (id) => { const f = findFrame(id); if (f) return { kind: 'frame', item: f }; const n = findNode(id); return n ? { kind: 'node', item: n } : null; };
    const allIdsSet = () => new Set([...doc.frames.map(f => f.id), ...doc.nodes.map(n => n.id)]);
    const capturePtr = (id) => { try { stage.setPointerCapture(id); } catch (_) {} };
    const snapshot = () => ({ doc: deepClone(doc), selection: selection.slice() });

    function announce(msg) {
      liveRegion.textContent = '';
      if (msg) requestAnimationFrame(() => { if (!destroyed) liveRegion.textContent = msg; });
    }

    function setSelection(ids, silent) {
      const valid = allIdsSet(), next = [], seen = new Set();
      for (const id of ids) if (valid.has(id) && !seen.has(id)) { seen.add(id); next.push(id); }
      const changed = next.length !== selection.length || next.some((v, i) => v !== selection[i]);
      selection = next;
      renderOverlay(); renderLayers(); renderInspector();
      if (changed) {
        if (selection.length === 0) announce('Selection cleared');
        else if (selection.length === 1) {
          const found = findItem(selection[0]);
          if (found) announce(`Selected ${found.kind === 'frame' ? 'Frame' : capType(found.item.type)} ${found.item.name}`);
        } else announce(`${selection.length} items selected`);
        if (!silent && onSelectionChange) onSelectionChange(selection.slice());
      }
    }

    function togglePanel(which) {
      const attr = which === 'layers' ? 'data-layers-open' : 'data-inspector-open';
      const next = root.getAttribute(attr) !== 'true';
      root.setAttribute(attr, String(next));
      if (next && isNarrow()) root.setAttribute(which === 'layers' ? 'data-inspector-open' : 'data-layers-open', 'false');
      updateToolbarState();
    }

    function togglePresetMenu(force) {
      presetMenuOpen = force !== undefined ? force : !presetMenuOpen;
      presetMenu.hidden = !presetMenuOpen || readOnly;
      if (presetMenuOpen && !readOnly) {
        const fb = toolButtons.get('frame');
        if (fb) presetMenu.style.left = Math.max(6, Math.round(fb.getBoundingClientRect().left - root.getBoundingClientRect().left)) + 'px';
      }
    }

    function setTool(id) { activeTool = readOnly && !isNavTool(id) ? 'select' : id; updateToolbarState(); updateCursor(); }

    function updateCursor() {
      if (dragState && dragState.mode === 'pan') stage.setAttribute('data-cursor', 'grabbing');
      else if (spaceDown || activeTool === 'hand') stage.setAttribute('data-cursor', 'grab');
      else if (activeTool !== 'select') stage.setAttribute('data-cursor', 'crosshair');
      else stage.removeAttribute('data-cursor');
    }

    function updateToolbarState() {
      root.setAttribute('data-readonly', String(readOnly));
      const lo = root.getAttribute('data-layers-open') === 'true', io = root.getAttribute('data-inspector-open') === 'true';
      btnLayersToggle.classList.toggle('mfd-is-toggled', lo); btnLayersToggle.setAttribute('aria-pressed', String(lo));
      btnInspectorToggle.classList.toggle('mfd-is-toggled', io); btnInspectorToggle.setAttribute('aria-pressed', String(io));
      for (const [id, b] of toolButtons.entries()) {
        b.classList.toggle('mfd-is-active', activeTool === id);
        b.setAttribute('aria-pressed', String(activeTool === id));
        b.disabled = readOnly && id !== 'select';
      }
      btnUndo.disabled = readOnly || undoStack.length === 0;
      btnRedo.disabled = readOnly || redoStack.length === 0;
      btnSnap.classList.toggle('mfd-is-toggled', snapToGrid);
      btnSnap.setAttribute('aria-pressed', String(snapToGrid));
      btnSnap.disabled = readOnly;
      if (readOnly) togglePresetMenu(false);
    }

    function commitChange(prevSnap, msg) {
      doc = normalize(doc);
      if (prevSnap) { undoStack.push(prevSnap); if (undoStack.length > MAX_HISTORY) undoStack.shift(); redoStack = []; }
      renderAll();
      if (msg) announce(msg);
      if (onChange) onChange(deepClone(doc));
    }

    function undo() {
      if (readOnly || undoStack.length === 0) return;
      cancelTextEdit(); redoStack.push(snapshot());
      const prev = undoStack.pop();
      doc = normalize(prev.doc); setSelection(prev.selection, false); renderAll();
      announce('Undid last change'); if (onChange) onChange(deepClone(doc));
    }

    function redo() {
      if (readOnly || redoStack.length === 0) return;
      cancelTextEdit(); undoStack.push(snapshot());
      const next = redoStack.pop();
      doc = normalize(next.doc); setSelection(next.selection, false); renderAll();
      announce('Redid change'); if (onChange) onChange(deepClone(doc));
    }

    // --- View & Transforms ---
    function screenToWorld(cx, cy) {
      const r = stage.getBoundingClientRect();
      return { x: (cx - r.left - view.panX) / view.zoom, y: (cy - r.top - view.panY) / view.zoom };
    }
    const worldToScreen = (wx, wy) => ({ x: wx * view.zoom + view.panX, y: wy * view.zoom + view.panY });

    function applyViewTransform() {
      worldG.setAttribute('transform', `translate(${rc(view.panX)}, ${rc(view.panY)}) scale(${Math.round(view.zoom * 10000) / 10000})`);
      let step = GRID_STEP * 2 * view.zoom;
      while (step < 12) step *= 2;
      while (step > 48) step /= 2;
      stage.style.backgroundSize = `${rc(step)}px ${rc(step)}px`;
      stage.style.backgroundPosition = `${rc(view.panX)}px ${rc(view.panY)}px`;
      btnZoomPct.textContent = Math.round(view.zoom * 100) + '%';
      renderOverlay();
      if (editingTextId) positionTextEditor();
    }

    function setZoom(nextZoom, acx, acy) {
      const r = stage.getBoundingClientRect(), nz = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM);
      const ax = acx !== undefined ? acx - r.left : r.width / 2, ay = acy !== undefined ? acy - r.top : r.height / 2;
      const wx = (ax - view.panX) / view.zoom, wy = (ay - view.panY) / view.zoom;
      view.zoom = nz; view.panX = ax - wx * nz; view.panY = ay - wy * nz;
      applyViewTransform();
    }
    const zoomBy = (f, cx, cy) => setZoom(view.zoom * f, cx, cy);

    function fitToView() { fitItems([...doc.frames, ...doc.nodes], 1.5); }
    function zoomToSelection() {
      const items = selection.map(id => findFrame(id) || findNode(id)).filter(Boolean);
      if (items.length) fitItems(items, 4); else fitToView();
    }
    function fitItems(items, maxZoom) {
      const r = stage.getBoundingClientRect(), sw = r.width || 800, sh = r.height || 500;
      if (items.length === 0) { view = { panX: sw / 2, panY: sh / 2, zoom: 1 }; applyViewTransform(); return; }
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const it of items) {
        const b = itemBounds(it);
        minX = Math.min(minX, b.x); minY = Math.min(minY, b.y);
        maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h);
      }
      const bw = Math.max(1, maxX - minX), bh = Math.max(1, maxY - minY);
      const z = clamp(Math.min((sw - 96) / bw, (sh - 96) / bh), MIN_ZOOM, maxZoom);
      view = { zoom: z, panX: (sw - bw * z) / 2 - minX * z, panY: (sh - bh * z) / 2 - minY * z };
      applyViewTransform();
    }

    // --- Canvas & Overlay Rendering ---
    function renderCanvas() {
      defsEl.replaceChildren(); framesLayer.replaceChildren(); nodesLayer.replaceChildren();
      for (const f of doc.frames) {
        const fg = svgEl('g', { 'data-id': f.id, 'data-kind': 'frame' });
        fg.appendChild(svgEl('rect', { x: f.x, y: f.y, width: f.w, height: f.h, fill: f.fill, stroke: '#d4d4d8', 'stroke-width': 1 / Math.max(0.25, view.zoom), 'data-id': f.id, 'data-kind': 'frame-bg' }));
        const lbl = svgEl('text', { class: 'mfd-frame-label', x: f.x, y: f.y - 8, fill: 'var(--muted)', 'font-size': 12, 'font-weight': 600, 'data-id': f.id, 'data-kind': 'frame-label' });
        lbl.textContent = f.name || 'Frame';
        fg.appendChild(lbl);
        framesLayer.appendChild(fg);
      }
      for (const n of doc.nodes) nodesLayer.appendChild(renderNodeToDom(n, defsEl, clipPrefix, { hideTextId: editingTextId, showLinkBadge: true }));
      renderOverlay();
    }

    function renderOverlay() {
      overlayG.replaceChildren();
      for (const g of guides) {
        const p1 = worldToScreen(g.x1, g.y1), p2 = worldToScreen(g.x2, g.y2);
        overlayG.appendChild(svgEl('line', { class: 'mfd-guide', x1: rc(p1.x), y1: rc(p1.y), x2: rc(p2.x), y2: rc(p2.y) }));
      }
      if (drawPreview) {
        const p1 = worldToScreen(drawPreview.x, drawPreview.y), p2 = worldToScreen(drawPreview.x + drawPreview.w, drawPreview.y + drawPreview.h);
        overlayG.appendChild(isLineType(drawPreview.type)
          ? svgEl('line', { class: 'mfd-preview-shape', x1: rc(p1.x), y1: rc(p1.y), x2: rc(p2.x), y2: rc(p2.y) })
          : svgEl('rect', { class: 'mfd-preview-shape', x: rc(p1.x), y: rc(p1.y), width: Math.max(1, rc(p2.x - p1.x)), height: Math.max(1, rc(p2.y - p1.y)) }));
      }
      if (marqueeRect) {
        const p1 = worldToScreen(marqueeRect.x, marqueeRect.y), p2 = worldToScreen(marqueeRect.x + marqueeRect.w, marqueeRect.y + marqueeRect.h);
        overlayG.appendChild(svgEl('rect', { class: 'mfd-marquee', x: rc(p1.x), y: rc(p1.y), width: Math.max(1, rc(p2.x - p1.x)), height: Math.max(1, rc(p2.y - p1.y)) }));
      }
      if (selection.length === 0) return;

      if (selection.length === 1) {
        const found = findItem(selection[0]);
        if (!found) return;
        const it = found.item, locked = found.kind === 'node' && it.locked;
        if (found.kind === 'node' && isLineType(it.type)) {
          const p1 = worldToScreen(it.x, it.y), p2 = worldToScreen(it.x + it.w, it.y + it.h);
          overlayG.appendChild(svgEl('line', { class: locked ? 'mfd-sel-box mfd-sel-box-locked' : 'mfd-sel-box', x1: rc(p1.x), y1: rc(p1.y), x2: rc(p2.x), y2: rc(p2.y) }));
          if (!readOnly && !locked) {
            overlayG.appendChild(svgEl('circle', { class: 'mfd-handle-ep', cx: rc(p1.x), cy: rc(p1.y), r: 5, 'data-handle': 'start', 'data-id': it.id }));
            overlayG.appendChild(svgEl('circle', { class: 'mfd-handle-ep', cx: rc(p2.x), cy: rc(p2.y), r: 5, 'data-handle': 'end', 'data-id': it.id }));
          }
          return;
        }
        const p1 = worldToScreen(it.x, it.y), p2 = worldToScreen(it.x + it.w, it.y + it.h);
        const sx = rc(p1.x), sy = rc(p1.y), sw = Math.max(1, rc(p2.x - p1.x)), sh = Math.max(1, rc(p2.y - p1.y));
        overlayG.appendChild(svgEl('rect', { class: locked ? 'mfd-sel-box mfd-sel-box-locked' : 'mfd-sel-box', x: sx, y: sy, width: sw, height: sh }));
        if (!readOnly && !locked) {
          const hs = [
            ['nw', sx, sy, 'nwse-resize'], ['n', sx + sw / 2, sy, 'ns-resize'], ['ne', sx + sw, sy, 'nesw-resize'], ['e', sx + sw, sy + sh / 2, 'ew-resize'],
            ['se', sx + sw, sy + sh, 'nwse-resize'], ['s', sx + sw / 2, sy + sh, 'ns-resize'], ['sw', sx, sy + sh, 'nesw-resize'], ['w', sx, sy + sh / 2, 'ew-resize']
          ];
          for (const [hid, hx, hy, cur] of hs) {
            const hr = svgEl('rect', { class: 'mfd-handle', x: rc(hx - 4), y: rc(hy - 4), width: 8, height: 8, rx: 1.5, 'data-handle': hid, 'data-id': it.id });
            hr.style.cursor = cur;
            overlayG.appendChild(hr);
          }
        }
        return;
      }

      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const id of selection) {
        const found = findItem(id);
        if (!found) continue;
        const b = itemBounds(found.item);
        minX = Math.min(minX, b.x); minY = Math.min(minY, b.y); maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h);
        const p1 = worldToScreen(b.x, b.y), p2 = worldToScreen(b.x + b.w, b.y + b.h);
        overlayG.appendChild(svgEl('rect', { class: 'mfd-sel-box', x: rc(p1.x), y: rc(p1.y), width: Math.max(1, rc(p2.x - p1.x)), height: Math.max(1, rc(p2.y - p1.y)), opacity: 0.45 }));
      }
      if (minX < Infinity) {
        const p1 = worldToScreen(minX, minY), p2 = worldToScreen(maxX, maxY);
        overlayG.appendChild(svgEl('rect', { class: 'mfd-sel-box', x: rc(p1.x), y: rc(p1.y), width: Math.max(1, rc(p2.x - p1.x)), height: Math.max(1, rc(p2.y - p1.y)) }));
      }
    }

    // --- Layers Panel ---
    function renderLayers() {
      layersBody.replaceChildren();
      const selSet = new Set(selection);
      if (doc.frames.length === 0 && doc.nodes.length === 0) {
        layersBody.appendChild(el('div', 'mfd-layer-empty', null, 'Empty canvas. Add a frame or shape from the toolbar.'));
        return;
      }
      for (let fi = doc.frames.length - 1; fi >= 0; fi--) {
        const f = doc.frames[fi], group = el('div', 'mfd-layer-group');
        const children = [];
        for (let ni = doc.nodes.length - 1; ni >= 0; ni--) if (doc.nodes[ni].frame === f.id) children.push(doc.nodes[ni]);
        const collapsed = collapsedFrames.has(f.id);
        group.appendChild(buildLayerRow({
          id: f.id, kind: 'frame', icon: 'frame', name: f.name || 'Frame', selected: selSet.has(f.id),
          isChild: false, hasChildren: children.length > 0, collapsed,
          onToggle: () => { if (collapsed) collapsedFrames.delete(f.id); else collapsedFrames.add(f.id); renderLayers(); }
        }));
        if (!collapsed) {
          for (const c of children) {
            group.appendChild(buildLayerRow({ id: c.id, kind: 'node', icon: c.type, name: c.name || capType(c.type), selected: selSet.has(c.id), isChild: true, locked: c.locked }));
          }
        }
        layersBody.appendChild(group);
      }
      const loose = [];
      for (let ni = doc.nodes.length - 1; ni >= 0; ni--) if (doc.nodes[ni].frame === null) loose.push(doc.nodes[ni]);
      if (loose.length > 0) {
        const group = el('div', 'mfd-layer-group'), head = el('div', 'mfd-layer-row mfd-is-loose-head');
        const caret = el('button', 'mfd-layer-caret', { type: 'button', 'aria-label': showLooseGroup ? 'Hide loose nodes' : 'Show loose nodes', 'aria-expanded': String(showLooseGroup) });
        caret.appendChild(makeIcon(showLooseGroup ? 'chevronD' : 'chevronR', true));
        head.append(caret, el('span', 'mfd-layer-name', null, `Canvas (${loose.length})`));
        head.addEventListener('click', () => { showLooseGroup = !showLooseGroup; renderLayers(); });
        group.appendChild(head);
        if (showLooseGroup) {
          for (const n of loose) group.appendChild(buildLayerRow({ id: n.id, kind: 'node', icon: n.type, name: n.name || capType(n.type), selected: selSet.has(n.id), isChild: false, locked: n.locked }));
        }
        layersBody.appendChild(group);
      }
    }

    function buildLayerRow(info) {
      const cls = 'mfd-layer-row' + (info.selected ? ' mfd-is-selected' : '') + (info.kind === 'frame' ? ' mfd-is-frame' : '') + (info.isChild ? ' mfd-is-child' : '');
      const row = el('div', cls, { 'data-layer-id': info.id });
      if (info.kind === 'frame') {
        const caret = el('button', 'mfd-layer-caret', { type: 'button', 'aria-label': info.collapsed ? 'Expand frame layers' : 'Collapse frame layers', 'aria-expanded': String(!info.collapsed) });
        if (info.hasChildren) {
          caret.appendChild(makeIcon(info.collapsed ? 'chevronR' : 'chevronD', true));
          caret.addEventListener('click', (e) => { e.stopPropagation(); info.onToggle(); });
        }
        row.appendChild(caret);
      }
      const iw = el('span', 'mfd-layer-type'); iw.appendChild(makeIcon(info.icon, true)); row.appendChild(iw);

      if (renamingLayerId === info.id && !readOnly) {
        const inp = el('input', 'mfd-layer-rename', { type: 'text', maxlength: '120', 'aria-label': 'Rename layer' });
        inp.value = info.name;
        const finish = (save) => {
          if (renamingLayerId !== info.id) return;
          renamingLayerId = null;
          if (save) {
            const val = inp.value.trim().slice(0, 120), found = findItem(info.id);
            if (val && val !== info.name && found) { const p = snapshot(); found.item.name = val; commitChange(p, `Renamed to ${val}`); return; }
          }
          renderLayers();
        };
        inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); finish(true); } if (e.key === 'Escape') { e.preventDefault(); finish(false); } });
        inp.addEventListener('blur', () => finish(true));
        row.appendChild(inp);
        requestAnimationFrame(() => { inp.focus(); inp.select(); });
      } else {
        const ns = el('span', 'mfd-layer-name', null, info.name);
        ns.addEventListener('dblclick', (e) => { e.stopPropagation(); if (!readOnly) { renamingLayerId = info.id; renderLayers(); } });
        row.appendChild(ns);
      }

      if (info.kind === 'node') {
        const lb = el('button', info.locked ? 'mfd-layer-lock mfd-is-locked' : 'mfd-layer-lock', { type: 'button', 'aria-label': info.locked ? 'Unlock layer' : 'Lock layer', title: info.locked ? 'Unlock' : 'Lock' });
        lb.disabled = readOnly; lb.appendChild(makeIcon(info.locked ? 'lock' : 'unlock', true));
        lb.addEventListener('click', (e) => {
          e.stopPropagation(); if (readOnly) return;
          const n = findNode(info.id);
          if (n) { const p = snapshot(); n.locked = !n.locked; commitChange(p, n.locked ? 'Locked layer' : 'Unlocked layer'); }
        });
        row.appendChild(lb);
      }
      row.addEventListener('click', (e) => {
        if (renamingLayerId === info.id) return;
        if (e.shiftKey) setSelection(selection.includes(info.id) ? selection.filter(x => x !== info.id) : [...selection, info.id]);
        else setSelection([info.id]);
      });
      return row;
    }

    // --- Inspector Panel ---
    const makeSec = (title, badge) => {
      const s = el('div', 'mfd-sec'), h = el('div', 'mfd-sec-title');
      h.appendChild(el('span', '', null, title));
      if (badge) h.appendChild(badge);
      s.appendChild(h);
      return s;
    };
    const makeField = (lbl, inputEl) => { const f = el('label', 'mfd-field'); f.append(el('span', 'mfd-field-label', null, lbl), inputEl); return f; };

    function makeNum(val, min, max, step, onCommit) {
      const inp = el('input', 'mfd-input', { type: 'number', step: String(step || 1), min: String(min), max: String(max) });
      inp.value = String(rc(val)); inp.disabled = readOnly;
      inp.addEventListener('change', () => {
        if (readOnly) return;
        const v = parseFloat(inp.value);
        if (!Number.isFinite(v)) { inp.value = String(rc(val)); return; }
        onCommit(clamp(v, min, max));
      });
      return inp;
    }

    function makeColorField(label, cur, allowTrans, fbHex, onCommit) {
      const wrap = el('div', 'mfd-field'), row = el('div', 'mfd-color-row'), isTrans = cur === 'transparent';
      const picker = el('input', 'mfd-color-swatch', { type: 'color', 'aria-label': label + ' color picker' });
      picker.value = colorToHex6(cur, fbHex || '#ffffff'); picker.disabled = readOnly;
      picker.addEventListener('change', () => { if (!readOnly) onCommit(picker.value.toLowerCase()); });
      const hex = el('input', 'mfd-input mfd-color-hex', { type: 'text', 'aria-label': label + ' hex value' });
      hex.value = cur || 'transparent'; hex.disabled = readOnly;
      hex.addEventListener('change', () => {
        if (readOnly) return;
        const v = hex.value.trim();
        if (COLOR_RE.test(v)) onCommit(v); else hex.value = cur || 'transparent';
      });
      row.append(picker, hex);
      if (allowTrans) {
        const tb = el('button', isTrans ? 'mfd-btn mfd-btn-outline mfd-is-toggled' : 'mfd-btn mfd-btn-outline', { type: 'button', 'aria-label': `Set ${label} transparent`, 'aria-pressed': String(isTrans), title: 'Transparent' }, 'None');
        tb.disabled = readOnly;
        tb.addEventListener('click', () => { if (!readOnly) onCommit(isTrans ? (fbHex || '#f4f4f5') : 'transparent'); });
        row.appendChild(tb);
      }
      wrap.append(el('span', 'mfd-field-label', null, label), row);
      return wrap;
    }

    function makeZOrderButtons(kind, id) {
      const g = el('div', 'mfd-grid-4');
      for (const [label, delta] of [['Back', 'back'], ['−1', -1], ['+1', 1], ['Front', 'front']]) {
        const b = el('button', 'mfd-btn mfd-btn-outline', { type: 'button', title: 'Layer order: ' + label }, label);
        b.disabled = readOnly; b.addEventListener('click', () => reorderItem(kind, id, delta));
        g.appendChild(b);
      }
      return g;
    }

    function renderInspector() {
      inspectorBody.replaceChildren();
      if (selection.length === 0) {
        const s1 = makeSec('Canvas');
        for (const [k, v] of [['Frames', doc.frames.length], ['Nodes', doc.nodes.length]]) {
          const r = el('div', 'mfd-stat-row'); r.append(el('span', '', null, k), el('span', 'mfd-stat-val', null, String(v))); s1.appendChild(r);
        }
        inspectorBody.appendChild(s1);
        if (!readOnly) {
          const s2 = makeSec('Insert Frame'), g = el('div', 'mfd-grid-3');
          for (const [k, spec] of Object.entries(FRAME_PRESETS)) {
            const b = el('button', 'mfd-btn mfd-btn-outline', { type: 'button' }, spec.name);
            b.addEventListener('click', () => insertFramePreset(k)); g.appendChild(b);
          }
          s2.appendChild(g); inspectorBody.appendChild(s2);
        }
        const s3 = makeSec('Shortcuts');
        s3.appendChild(el('p', 'mfd-hint', null, 'Scroll or two-finger drag to pan (Shift + wheel scrolls sideways); pinch or Ctrl/Cmd + wheel to zoom. Space + drag, middle-drag or H (Hand) also pans. + / − zoom, Shift+0 100%, Shift+1 fit all, Shift+2 fit selection. V Select, F Frame, R Rect, O Ellipse, T Text, B Button, I Input, M Image, L Line, A Arrow, N Note. Enter or double-click edits text.'));
        inspectorBody.appendChild(s3);
        return;
      }

      if (selection.length > 1) {
        const s1 = makeSec('Alignment', el('span', 'mfd-badge', null, `${selection.length} items`)), gA = el('div', 'mfd-grid-3');
        for (const [lbl, mode] of [['Left', 'left'], ['Center', 'centerX'], ['Right', 'right'], ['Top', 'top'], ['Middle', 'centerY'], ['Bottom', 'bottom']]) {
          const b = el('button', 'mfd-btn mfd-btn-outline', { type: 'button' }, lbl);
          b.disabled = readOnly; b.addEventListener('click', () => alignSelected(mode)); gA.appendChild(b);
        }
        s1.appendChild(gA);
        const s2 = makeSec('Distribute'), gD = el('div', 'mfd-grid-2');
        for (const [lbl, ax] of [['Horizontally', 'x'], ['Vertically', 'y']]) {
          const b = el('button', 'mfd-btn mfd-btn-outline', { type: 'button' }, lbl);
          b.disabled = readOnly || selection.length < 3; b.addEventListener('click', () => distributeSelected(ax)); gD.appendChild(b);
        }
        s2.appendChild(gD);
        const s3 = makeSec('Actions'), gAct = el('div', 'mfd-grid-2');
        const bDup = el('button', 'mfd-btn mfd-btn-outline', { type: 'button' }, 'Duplicate');
        bDup.disabled = readOnly; bDup.addEventListener('click', () => duplicateSelection());
        const bDel = el('button', 'mfd-btn mfd-btn-danger', { type: 'button' }, 'Delete');
        bDel.disabled = readOnly; bDel.addEventListener('click', () => deleteIds(selection.slice(), true));
        gAct.append(bDup, bDel); s3.appendChild(gAct);
        inspectorBody.append(s1, s2, s3);
        return;
      }

      const found = findItem(selection[0]);
      if (!found) return;

      if (found.kind === 'frame') {
        const f = found.item;
        const s1 = makeSec('Artboard', el('span', 'mfd-badge', null, 'Frame'));
        const nameInp = el('input', 'mfd-input', { type: 'text', maxlength: '120' });
        nameInp.value = f.name; nameInp.disabled = readOnly;
        nameInp.addEventListener('change', () => { if (!readOnly) { const p = snapshot(); f.name = nameInp.value.slice(0, 120); commitChange(p); } });
        s1.appendChild(makeField('Name', nameInp));

        const pSel = el('select', 'mfd-select', { 'aria-label': 'Device preset' }); pSel.disabled = readOnly;
        pSel.appendChild(el('option', '', { value: 'custom' }, 'Custom size'));
        for (const [k, sp] of Object.entries(FRAME_PRESETS)) pSel.appendChild(el('option', '', { value: k }, `${sp.name} (${sp.w}×${sp.h})`));
        pSel.value = Object.keys(FRAME_PRESETS).find(k => FRAME_PRESETS[k].w === f.w && FRAME_PRESETS[k].h === f.h) || 'custom';
        pSel.addEventListener('change', () => {
          const sp = FRAME_PRESETS[pSel.value];
          if (!readOnly && sp) { const p = snapshot(); f.w = sp.w; f.h = sp.h; commitChange(p); }
        });
        s1.appendChild(makeField('Preset', pSel));

        const gPos = el('div', 'mfd-grid-2');
        gPos.append(
          makeField('X', makeNum(f.x, -MAX_COORD, MAX_COORD, 1, (v) => moveFrameBy(f, v - f.x, 0))),
          makeField('Y', makeNum(f.y, -MAX_COORD, MAX_COORD, 1, (v) => moveFrameBy(f, 0, v - f.y))),
          makeField('W', makeNum(f.w, 1, MAX_FRAME_DIM, 1, (v) => { const p = snapshot(); f.w = v; commitChange(p); })),
          makeField('H', makeNum(f.h, 1, MAX_FRAME_DIM, 1, (v) => { const p = snapshot(); f.h = v; commitChange(p); }))
        );
        s1.appendChild(gPos);

        const s2 = makeSec('Background');
        s2.appendChild(makeColorField('Fill', f.fill, true, '#ffffff', (c) => { const p = snapshot(); f.fill = c; commitChange(p); }));

        const s3 = makeSec('Arrange & Actions');
        s3.appendChild(makeZOrderButtons('frame', f.id));
        const ag = el('div', 'mfd-grid-2'); ag.style.marginTop = '8px';
        const bPlay = el('button', 'mfd-btn mfd-btn-outline', { type: 'button' });
        bPlay.append(makeIcon('play', true), el('span', '', null, 'Present'));
        bPlay.addEventListener('click', () => present(f.id));
        const bDel = el('button', 'mfd-btn mfd-btn-danger', { type: 'button' });
        bDel.append(makeIcon('trash', true), el('span', '', null, 'Delete')); bDel.disabled = readOnly;
        bDel.addEventListener('click', () => deleteIds([f.id], true));
        ag.append(bPlay, bDel); s3.appendChild(ag);
        inspectorBody.append(s1, s2, s3);
        return;
      }

      // Single Node Inspector
      const n = found.item, st = mergedStyle(n), line = isLineType(n.type);
      const setStyle = (patch) => { const p = snapshot(); n.style = Object.assign({}, n.style, patch); commitChange(p); };

      const s1 = makeSec('Layer', el('span', 'mfd-badge', null, n.type));
      const nameInp = el('input', 'mfd-input', { type: 'text', maxlength: '120' });
      nameInp.value = n.name; nameInp.disabled = readOnly;
      nameInp.addEventListener('change', () => { if (!readOnly) { const p = snapshot(); n.name = nameInp.value.slice(0, 120); commitChange(p); } });
      s1.appendChild(makeField('Name', nameInp));

      const gPos = el('div', 'mfd-grid-2');
      gPos.append(
        makeField(line ? 'X1' : 'X', makeNum(n.x, -MAX_COORD, MAX_COORD, 1, (v) => { const p = snapshot(); n.x = v; reparentNode(n); commitChange(p); })),
        makeField(line ? 'Y1' : 'Y', makeNum(n.y, -MAX_COORD, MAX_COORD, 1, (v) => { const p = snapshot(); n.y = v; reparentNode(n); commitChange(p); })),
        makeField(line ? 'dX' : 'W', makeNum(n.w, line ? -MAX_COORD : 1, MAX_COORD, 1, (v) => { const p = snapshot(); n.w = v; reparentNode(n); commitChange(p); })),
        makeField(line ? 'dY' : 'H', makeNum(n.h, line ? -MAX_COORD : 1, MAX_COORD, 1, (v) => { const p = snapshot(); n.h = v; reparentNode(n); commitChange(p); }))
      );
      s1.appendChild(gPos);

      const sText = makeSec('Content');
      const ta = el('textarea', 'mfd-textarea', { maxlength: '4000', rows: '2' });
      ta.value = n.text; ta.disabled = readOnly || n.locked;
      ta.addEventListener('change', () => { if (!readOnly && !n.locked) { const p = snapshot(); n.text = ta.value.slice(0, 4000); commitChange(p); } });
      sText.appendChild(makeField('Text', ta));

      const sApp = makeSec('Appearance');
      if (!line) sApp.appendChild(makeColorField('Fill', st.fill || 'transparent', true, '#f4f4f5', (fill) => setStyle({ fill })));
      sApp.appendChild(makeColorField('Stroke', st.stroke || 'transparent', true, '#18181b', (stroke) => setStyle({ stroke })));
      const gSt = el('div', 'mfd-grid-2');
      gSt.appendChild(makeField('Stroke W', makeNum(st.strokeWidth || 0, 0, 64, 0.5, (strokeWidth) => setStyle({ strokeWidth }))));
      if (!line && n.type !== 'ellipse') gSt.appendChild(makeField('Radius', makeNum(st.radius || 0, 0, 1000, 1, (radius) => setStyle({ radius }))));
      sApp.appendChild(gSt);

      const opWrap = el('div', 'mfd-field'), opRow = el('div', 'mfd-range-row');
      const opPct = Math.round((st.opacity !== undefined ? st.opacity : 1) * 100);
      const opRange = el('input', 'mfd-range', { type: 'range', min: '0', max: '100', step: '5', 'aria-label': 'Opacity' });
      opRange.value = String(opPct); opRange.disabled = readOnly;
      const opVal = el('span', 'mfd-range-val', null, opPct + '%');
      opRange.addEventListener('input', () => { opVal.textContent = opRange.value + '%'; });
      opRange.addEventListener('change', () => { if (!readOnly) setStyle({ opacity: clamp(parseInt(opRange.value, 10) / 100, 0, 1) }); });
      opRow.append(opRange, opVal); opWrap.append(el('span', 'mfd-field-label', null, 'Opacity'), opRow);
      sApp.appendChild(opWrap);

      const sTypo = makeSec('Typography');
      sTypo.appendChild(makeColorField('Text Color', st.color || '#18181b', false, '#18181b', (color) => setStyle({ color })));
      const gTy = el('div', 'mfd-grid-2');
      gTy.appendChild(makeField('Size', makeNum(st.fontSize || 14, 4, 400, 1, (fontSize) => setStyle({ fontSize }))));
      const wSel = el('select', 'mfd-select', { 'aria-label': 'Font weight' }); wSel.disabled = readOnly;
      for (const [w, lbl] of [[400, 'Regular (400)'], [500, 'Medium (500)'], [600, 'Semibold (600)'], [700, 'Bold (700)']]) wSel.appendChild(el('option', '', { value: String(w) }, lbl));
      wSel.value = String(st.fontWeight || 400);
      wSel.addEventListener('change', () => { if (!readOnly) setStyle({ fontWeight: parseInt(wSel.value, 10) }); });
      gTy.appendChild(makeField('Weight', wSel));
      sTypo.appendChild(gTy);

      const seg = el('div', 'mfd-seg', { role: 'group', 'aria-label': 'Text alignment' });
      for (const al of ['left', 'center', 'right']) {
        const b = el('button', (st.align || 'left') === al ? 'mfd-btn mfd-is-active' : 'mfd-btn', { type: 'button', 'aria-pressed': String((st.align || 'left') === al) }, capType(al));
        b.disabled = readOnly; b.addEventListener('click', () => { if (!readOnly) setStyle({ align: al }); });
        seg.appendChild(b);
      }
      sTypo.appendChild(makeField('Align', seg));

      const sLink = makeSec('Prototype');
      const lSel = el('select', 'mfd-select', { 'aria-label': 'Prototype target frame' }); lSel.disabled = readOnly;
      lSel.appendChild(el('option', '', { value: '' }, 'None'));
      for (const f of doc.frames) lSel.appendChild(el('option', '', { value: f.id }, f.name || f.id));
      lSel.value = n.link || '';
      lSel.addEventListener('change', () => { if (!readOnly) { const p = snapshot(); n.link = lSel.value || null; commitChange(p, n.link ? 'Linked to frame' : 'Removed link'); } });
      sLink.appendChild(makeField('On click navigate to', lSel));

      const sArr = makeSec('Arrange & Actions');
      sArr.appendChild(makeZOrderButtons('node', n.id));
      const ar = el('div', 'mfd-grid-2'); ar.style.marginTop = '8px';
      const bLock = el('button', n.locked ? 'mfd-btn mfd-btn-outline mfd-is-toggled' : 'mfd-btn mfd-btn-outline', { type: 'button' });
      bLock.append(makeIcon(n.locked ? 'lock' : 'unlock', true), el('span', '', null, n.locked ? 'Unlock' : 'Lock'));
      bLock.disabled = readOnly;
      bLock.addEventListener('click', () => { if (!readOnly) { const p = snapshot(); n.locked = !n.locked; commitChange(p, n.locked ? 'Locked' : 'Unlocked'); } });
      const bDel = el('button', 'mfd-btn mfd-btn-danger', { type: 'button' });
      bDel.append(makeIcon('trash', true), el('span', '', null, 'Delete')); bDel.disabled = readOnly;
      bDel.addEventListener('click', () => deleteIds([n.id], true));
      ar.append(bLock, bDel); sArr.appendChild(ar);

      inspectorBody.append(s1, sText, sApp, sTypo, sLink, sArr);
    }

    function renderAll() { updateToolbarState(); renderCanvas(); renderLayers(); renderInspector(); if (presenting) renderPresent(); }

    // --- Mutations ---
    const reparentNode = (n) => { const c = nodeCenter(n); n.frame = findContainingFrame(doc, c.x, c.y); };

    function moveFrameBy(f, dx, dy) {
      if (readOnly || (dx === 0 && dy === 0)) return;
      const p = snapshot();
      f.x = clamp(rc(f.x + dx), -MAX_COORD, MAX_COORD); f.y = clamp(rc(f.y + dy), -MAX_COORD, MAX_COORD);
      for (const n of doc.nodes) if (n.frame === f.id) { n.x = clamp(rc(n.x + dx), -MAX_COORD, MAX_COORD); n.y = clamp(rc(n.y + dy), -MAX_COORD, MAX_COORD); }
      commitChange(p);
    }

    function insertFramePreset(key) {
      if (readOnly || doc.frames.length >= MAX_FRAMES) return;
      const sp = FRAME_PRESETS[key] || FRAME_PRESETS.desktop, p = snapshot(), used = allIdsSet();
      let x = 0, y = 0;
      if (doc.frames.length > 0) {
        let maxR = -Infinity;
        for (const f of doc.frames) if (f.x + f.w > maxR) { maxR = f.x + f.w; y = Math.round(f.y); }
        x = Math.round(maxR + 80);
      }
      const frame = { id: newId('f', used), name: `${sp.name} ${doc.frames.length + 1}`, x: clamp(x, -MAX_COORD, MAX_COORD), y: clamp(y, -MAX_COORD, MAX_COORD), w: sp.w, h: sp.h, fill: '#ffffff' };
      doc.frames.push(frame); setTool('select'); setSelection([frame.id], true);
      commitChange(p, `Inserted ${frame.name}`); if (onSelectionChange) onSelectionChange(selection.slice());
    }

    function createNodeAt(type, x, y, w, h) {
      if (doc.nodes.length >= MAX_NODES) return null;
      const def = TYPE_DEFAULTS[type] || TYPE_DEFAULTS.rect, used = allIdsSet(), line = isLineType(type);
      const nw = w !== undefined ? w : def.w, nh = h !== undefined ? h : def.h;
      const node = {
        id: newId('n', used), frame: null, type, name: capType(type),
        x: clamp(rc(x), -MAX_COORD, MAX_COORD), y: clamp(rc(y), -MAX_COORD, MAX_COORD),
        w: clamp(rc(nw), line ? -MAX_COORD : 1, MAX_COORD), h: clamp(rc(nh), line ? -MAX_COORD : 1, MAX_COORD),
        text: def.text, style: Object.assign({}, def.style), link: null, locked: false
      };
      reparentNode(node); doc.nodes.push(node); return node;
    }

    function deleteIds(ids, forceLocked) {
      if (readOnly || ids.length === 0) return;
      const idSet = new Set(ids), removedFrames = new Set(); let count = 0;
      const p = snapshot();
      doc.frames = doc.frames.filter(f => { if (idSet.has(f.id)) { removedFrames.add(f.id); count++; return false; } return true; });
      doc.nodes = doc.nodes.filter(n => { if (idSet.has(n.id) && (forceLocked || !n.locked)) { count++; return false; } return true; });
      if (count === 0) { announce('Selection is locked'); return; }
      for (const n of doc.nodes) { if (n.frame && removedFrames.has(n.frame)) n.frame = null; if (n.link && removedFrames.has(n.link)) n.link = null; }
      setSelection(selection.filter(id => !idSet.has(id) || Boolean(findItem(id))), false);
      commitChange(p, `Deleted ${count} item${count === 1 ? '' : 's'}`);
    }

    function reorderItem(kind, id, delta) {
      if (readOnly) return;
      const list = kind === 'frame' ? doc.frames : doc.nodes, idx = list.findIndex(x => x.id === id);
      if (idx < 0) return;
      const target = delta === 'back' ? 0 : (delta === 'front' ? list.length - 1 : clamp(idx + delta, 0, list.length - 1));
      if (target === idx) return;
      const p = snapshot(); const [it] = list.splice(idx, 1); list.splice(target, 0, it);
      commitChange(p, 'Updated layer order');
    }

    function reorderSelection(delta) {
      if (readOnly || selection.length === 0) return;
      const p = snapshot(), selSet = new Set(selection); let changed = false;
      const move = (list) => {
        if (delta === 'front' || delta === 'back') {
          const keep = [], mv = [];
          for (const it of list) (selSet.has(it.id) ? mv : keep).push(it);
          if (mv.length && keep.length) { list.splice(0, list.length, ...(delta === 'front' ? [...keep, ...mv] : [...mv, ...keep])); changed = true; }
        } else if (delta > 0) {
          for (let i = list.length - 2; i >= 0; i--) if (selSet.has(list[i].id) && !selSet.has(list[i + 1].id)) { [list[i], list[i + 1]] = [list[i + 1], list[i]]; changed = true; }
        } else {
          for (let i = 1; i < list.length; i++) if (selSet.has(list[i].id) && !selSet.has(list[i - 1].id)) { [list[i], list[i - 1]] = [list[i - 1], list[i]]; changed = true; }
        }
      };
      move(doc.nodes); move(doc.frames);
      if (changed) commitChange(p, 'Updated layer order');
    }

    function shiftEntry(e, dx, dy, selSet) {
      e.item.x = clamp(rc(e.item.x + dx), -MAX_COORD, MAX_COORD);
      e.item.y = clamp(rc(e.item.y + dy), -MAX_COORD, MAX_COORD);
      if (e.kind === 'frame') {
        for (const n of doc.nodes) if (n.frame === e.item.id && !selSet.has(n.id)) { n.x = clamp(rc(n.x + dx), -MAX_COORD, MAX_COORD); n.y = clamp(rc(n.y + dy), -MAX_COORD, MAX_COORD); }
      } else reparentNode(e.item);
    }

    function alignSelected(mode) {
      if (readOnly || selection.length < 2) return;
      const entries = selection.map(findItem).filter(x => x && !(x.kind === 'node' && x.item.locked));
      if (entries.length < 2) return;
      const p = snapshot(), selSet = new Set(selection), boxes = entries.map(e => ({ e, b: itemBounds(e.item) }));
      const minX = Math.min(...boxes.map(o => o.b.x)), maxX = Math.max(...boxes.map(o => o.b.x + o.b.w));
      const minY = Math.min(...boxes.map(o => o.b.y)), maxY = Math.max(...boxes.map(o => o.b.y + o.b.h));
      for (const { e, b } of boxes) {
        const dx = mode === 'left' ? minX - b.x : (mode === 'right' ? maxX - (b.x + b.w) : (mode === 'centerX' ? (minX + maxX) / 2 - (b.x + b.w / 2) : 0));
        const dy = mode === 'top' ? minY - b.y : (mode === 'bottom' ? maxY - (b.y + b.h) : (mode === 'centerY' ? (minY + maxY) / 2 - (b.y + b.h / 2) : 0));
        shiftEntry(e, dx, dy, selSet);
      }
      commitChange(p, 'Aligned selection');
    }

    function distributeSelected(axis) {
      if (readOnly || selection.length < 3) return;
      const entries = selection.map(findItem).filter(x => x && !(x.kind === 'node' && x.item.locked));
      if (entries.length < 3) return;
      const p = snapshot(), selSet = new Set(selection), boxes = entries.map(e => ({ e, b: itemBounds(e.item) }));
      boxes.sort((a, b) => axis === 'x' ? a.b.x - b.b.x : a.b.y - b.b.y);
      const first = boxes[0].b, last = boxes[boxes.length - 1].b;
      const span = axis === 'x' ? (last.x + last.w) - first.x : (last.y + last.h) - first.y;
      const total = boxes.reduce((acc, o) => acc + (axis === 'x' ? o.b.w : o.b.h), 0);
      const gap = (span - total) / (boxes.length - 1);
      let cursor = (axis === 'x' ? first.x + first.w : first.y + first.h) + gap;
      for (let i = 1; i < boxes.length - 1; i++) {
        const { e, b } = boxes[i];
        shiftEntry(e, axis === 'x' ? cursor - b.x : 0, axis === 'y' ? cursor - b.y : 0, selSet);
        cursor += (axis === 'x' ? b.w : b.h) + gap;
      }
      commitChange(p, axis === 'x' ? 'Distributed horizontally' : 'Distributed vertically');
    }

    function cloneBundle(ids) {
      const selSet = new Set(ids);
      const frames = doc.frames.filter(f => selSet.has(f.id)).map(deepClone);
      const fSet = new Set(frames.map(f => f.id));
      const nodes = doc.nodes.filter(n => selSet.has(n.id) || (n.frame && fSet.has(n.frame))).map(deepClone);
      return { frames, nodes };
    }

    function pasteBundle(bundle, offset) {
      if (readOnly || !bundle || (bundle.frames.length === 0 && bundle.nodes.length === 0)) return;
      const p = snapshot(), used = allIdsSet(), fMap = new Map(), nextSel = [];
      for (const f of bundle.frames) {
        if (doc.frames.length >= MAX_FRAMES) break;
        const c = deepClone(f); c.id = newId('f', used);
        c.x = clamp(rc(c.x + offset), -MAX_COORD, MAX_COORD); c.y = clamp(rc(c.y + offset), -MAX_COORD, MAX_COORD);
        fMap.set(f.id, c.id); doc.frames.push(c); nextSel.push(c.id);
      }
      for (const n of bundle.nodes) {
        if (doc.nodes.length >= MAX_NODES) break;
        const c = deepClone(n); c.id = newId('n', used); c.locked = false;
        c.x = clamp(rc(c.x + offset), -MAX_COORD, MAX_COORD); c.y = clamp(rc(c.y + offset), -MAX_COORD, MAX_COORD);
        if (c.frame && fMap.has(c.frame)) c.frame = fMap.get(c.frame); else reparentNode(c);
        if (c.link && fMap.has(c.link)) c.link = fMap.get(c.link); else if (c.link && !findFrame(c.link)) c.link = null;
        doc.nodes.push(c);
        if (bundle.frames.length === 0 || !fMap.has(n.frame)) nextSel.push(c.id);
      }
      setSelection(nextSel, true);
      commitChange(p, `Pasted ${nextSel.length} item${nextSel.length === 1 ? '' : 's'}`);
      if (onSelectionChange) onSelectionChange(selection.slice());
    }
    const duplicateSelection = () => { if (!readOnly && selection.length > 0) pasteBundle(cloneBundle(selection), 16); };

    function nudgeSelection(dx, dy) {
      if (readOnly || selection.length === 0) return;
      const selF = new Set(), movN = new Set();
      for (const id of selection) { const f = findFrame(id); if (f) selF.add(f.id); const n = findNode(id); if (n && !n.locked) movN.add(n.id); }
      if (selF.size === 0 && movN.size === 0) return;
      const p = snapshot();
      for (const fid of selF) {
        const f = findFrame(fid); f.x = clamp(rc(f.x + dx), -MAX_COORD, MAX_COORD); f.y = clamp(rc(f.y + dy), -MAX_COORD, MAX_COORD);
        for (const n of doc.nodes) if (n.frame === fid) movN.add(n.id);
      }
      for (const nid of movN) {
        const n = findNode(nid); n.x = clamp(rc(n.x + dx), -MAX_COORD, MAX_COORD); n.y = clamp(rc(n.y + dy), -MAX_COORD, MAX_COORD);
        if (!n.frame || !selF.has(n.frame)) reparentNode(n);
      }
      commitChange(p);
    }

    // --- Snapping & Alignment Guides ---
    function computeSnapAndGuides(box, exclude) {
      const thresh = 6 / view.zoom, xt = [], yt = [];
      const addTarget = (b) => {
        xt.push({ v: b.x, a: b.y, b: b.y + b.h }, { v: b.x + b.w / 2, a: b.y, b: b.y + b.h }, { v: b.x + b.w, a: b.y, b: b.y + b.h });
        yt.push({ v: b.y, a: b.x, b: b.x + b.w }, { v: b.y + b.h / 2, a: b.x, b: b.x + b.w }, { v: b.y + b.h, a: b.x, b: b.x + b.w });
      };
      for (const f of doc.frames) if (!exclude.has(f.id)) addTarget(f);
      for (const n of doc.nodes) if (!exclude.has(n.id)) addTarget(itemBounds(n));

      let bestDx = null, bestXD = thresh, gx = null, bestDy = null, bestYD = thresh, gy = null;
      for (const bx of [box.x, box.x + box.w / 2, box.x + box.w]) {
        for (const t of xt) { const d = Math.abs(t.v - bx); if (d < bestXD) { bestXD = d; bestDx = t.v - bx; gx = { x1: t.v, y1: Math.min(t.a, box.y), x2: t.v, y2: Math.max(t.b, box.y + box.h) }; } }
      }
      for (const by of [box.y, box.y + box.h / 2, box.y + box.h]) {
        for (const t of yt) { const d = Math.abs(t.v - by); if (d < bestYD) { bestYD = d; bestDy = t.v - by; gy = { x1: Math.min(t.a, box.x), y1: t.v, x2: Math.max(t.b, box.x + box.w), y2: t.v }; } }
      }
      const outG = [];
      const dx = bestDx !== null ? (outG.push(gx), bestDx) : (snapToGrid ? Math.round(box.x / GRID_STEP) * GRID_STEP - box.x : 0);
      const dy = bestDy !== null ? (outG.push(gy), bestDy) : (snapToGrid ? Math.round(box.y / GRID_STEP) * GRID_STEP - box.y : 0);
      return { dx, dy, guides: outG };
    }

    // --- Inline Text Editing ---
    function positionTextEditor() {
      const n = findNode(editingTextId);
      if (!n) return;
      const st = mergedStyle(n), b = itemBounds(n), p1 = worldToScreen(b.x, b.y), p2 = worldToScreen(b.x + b.w, b.y + b.h);
      textEditEl.style.left = Math.round(p1.x) + 'px';
      textEditEl.style.top = Math.round(p1.y) + 'px';
      textEditEl.style.width = Math.max(120, Math.round(p2.x - p1.x)) + 'px';
      textEditEl.style.height = Math.max(34, Math.round(p2.y - p1.y)) + 'px';
      textEditEl.style.fontSize = clamp(Math.round((st.fontSize || 14) * view.zoom), 11, 48) + 'px';
      textEditEl.style.fontWeight = String(st.fontWeight || 400);
      textEditEl.style.textAlign = st.align || 'left';
    }

    function openTextEdit(nodeId) {
      if (readOnly) return;
      const n = findNode(nodeId);
      if (!n || n.locked) return;
      editingTextId = nodeId; textEditEl.value = n.text || ''; textEditEl.hidden = false;
      positionTextEditor(); renderCanvas(); textEditEl.focus(); textEditEl.select();
    }

    function commitTextEdit() {
      if (!editingTextId) return;
      const id = editingTextId, val = textEditEl.value.slice(0, 4000);
      editingTextId = null; textEditEl.hidden = true;
      const n = findNode(id);
      if (n && n.text !== val) { const p = snapshot(); n.text = val; commitChange(p, 'Updated text'); }
      else renderCanvas();
      stage.focus();
    }

    function cancelTextEdit() {
      if (!editingTextId) return;
      editingTextId = null; textEditEl.hidden = true; renderCanvas(); stage.focus();
    }

    textEditEl.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); cancelTextEdit(); }
      else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); commitTextEdit(); }
    });
    textEditEl.addEventListener('blur', () => { if (editingTextId) commitTextEdit(); });

    // --- Pointer Events ---
    function hitTest(target) {
      for (let cur = target; cur && cur !== svg; cur = cur.parentNode) {
        if (cur.getAttribute) {
          const handle = cur.getAttribute('data-handle');
          if (handle) return { kind: 'handle', handle, id: cur.getAttribute('data-id') };
          const kind = cur.getAttribute('data-kind'), id = cur.getAttribute('data-id');
          if (kind && id) return { kind, id };
        }
      }
      return { kind: 'canvas', id: null };
    }

    let lastPress = null;
    stage.addEventListener('pointerdown', (e) => {
      if (e.target === textEditEl || zoomBar.contains(e.target)) return;
      togglePresetMenu(false);
      if (editingTextId) commitTextEdit();
      stage.focus();
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (activePointers.size === 2) {
        dragState = null; marqueeRect = null; drawPreview = null; guides = [];
        const pts = [...activePointers.values()];
        pinchState = { dist: Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1, midX: (pts[0].x + pts[1].x) / 2, midY: (pts[0].y + pts[1].y) / 2, zoom: view.zoom, panX: view.panX, panY: view.panY };
        renderOverlay(); return;
      }

      if (e.button === 1 || spaceDown || (activeTool === 'hand' && e.button === 0)) {
        e.preventDefault(); capturePtr(e.pointerId);
        dragState = { mode: 'pan', pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, panX: view.panX, panY: view.panY, moved: false };
        updateCursor(); return;
      }
      if (e.button !== 0) return;

      const wpt = screenToWorld(e.clientX, e.clientY);
      if (activeTool !== 'select' && !readOnly) {
        e.preventDefault(); capturePtr(e.pointerId);
        const sx = snapToGrid ? Math.round(wpt.x / GRID_STEP) * GRID_STEP : rc(wpt.x);
        const sy = snapToGrid ? Math.round(wpt.y / GRID_STEP) * GRID_STEP : rc(wpt.y);
        dragState = { mode: 'draw', tool: activeTool, pointerId: e.pointerId, startClientX: e.clientX, startClientY: e.clientY, sx, sy, moved: false };
        drawPreview = { type: activeTool, x: sx, y: sy, w: 0, h: 0 };
        renderOverlay(); return;
      }

      const hit = hitTest(e.target);
      lastPress = { hit, x: e.clientX, y: e.clientY, t: e.timeStamp };
      if (hit.kind === 'handle' && !readOnly) {
        const found = findItem(hit.id);
        if (!found || (found.kind === 'node' && found.item.locked)) return;
        e.preventDefault(); capturePtr(e.pointerId);
        dragState = { mode: (hit.handle === 'start' || hit.handle === 'end') ? 'endpoint' : 'resize', pointerId: e.pointerId, handle: hit.handle, kind: found.kind, id: hit.id, startWorld: wpt, orig: { x: found.item.x, y: found.item.y, w: found.item.w, h: found.item.h }, prevSnap: snapshot(), changed: false };
        return;
      }

      if (hit.kind === 'node' || hit.kind === 'frame-label') {
        e.preventDefault();
        if (e.shiftKey) { setSelection(selection.includes(hit.id) ? selection.filter(x => x !== hit.id) : [...selection, hit.id]); return; }
        if (!selection.includes(hit.id)) setSelection([hit.id]);
        if (readOnly) return;

        const moveF = new Set(), moveN = new Set();
        for (const sid of selection) { if (findFrame(sid)) moveF.add(sid); else { const n = findNode(sid); if (n && !n.locked) moveN.add(n.id); } }
        for (const fid of moveF) for (const n of doc.nodes) if (n.frame === fid) moveN.add(n.id);
        if (moveF.size === 0 && moveN.size === 0) return;

        const origF = new Map(), origN = new Map();
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const fid of moveF) { const f = findFrame(fid); origF.set(fid, { x: f.x, y: f.y }); minX = Math.min(minX, f.x); minY = Math.min(minY, f.y); maxX = Math.max(maxX, f.x + f.w); maxY = Math.max(maxY, f.y + f.h); }
        for (const nid of moveN) { const n = findNode(nid), b = itemBounds(n); origN.set(nid, { x: n.x, y: n.y }); minX = Math.min(minX, b.x); minY = Math.min(minY, b.y); maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h); }
        capturePtr(e.pointerId);
        dragState = { mode: 'move', pointerId: e.pointerId, startWorld: wpt, origF, origN, exclude: new Set([...moveF, ...moveN]), origBox: { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) }, prevSnap: snapshot(), changed: false };
        return;
      }

      e.preventDefault(); capturePtr(e.pointerId);
      // One finger on empty canvas scrolls it, as on a phone; a tap still selects.
      if (e.pointerType === 'touch') {
        dragState = { mode: 'pan', pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, panX: view.panX, panY: view.panY, moved: false, tap: hit.kind === 'frame-bg' ? hit.id : '' };
        updateCursor(); return;
      }
      dragState = { mode: 'marquee', pointerId: e.pointerId, startClientX: e.clientX, startClientY: e.clientY, startWorld: wpt, shiftKey: e.shiftKey, baseSelection: selection.slice(), clickedFrameId: hit.kind === 'frame-bg' ? hit.id : null, moved: false };
    });

    stage.addEventListener('pointermove', (e) => {
      if (activePointers.has(e.pointerId)) activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinchState && activePointers.size === 2) {
        const pts = [...activePointers.values()], dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
        const midX = (pts[0].x + pts[1].x) / 2, midY = (pts[0].y + pts[1].y) / 2, r = stage.getBoundingClientRect();
        const nz = clamp(pinchState.zoom * (dist / pinchState.dist), MIN_ZOOM, MAX_ZOOM);
        const wx = (pinchState.midX - r.left - pinchState.panX) / pinchState.zoom, wy = (pinchState.midY - r.top - pinchState.panY) / pinchState.zoom;
        view = { zoom: nz, panX: (midX - r.left) - wx * nz, panY: (midY - r.top) - wy * nz };
        applyViewTransform(); return;
      }
      if (!dragState || dragState.pointerId !== e.pointerId) return;

      if (dragState.mode === 'pan') {
        if (Math.hypot(e.clientX - dragState.startX, e.clientY - dragState.startY) > 3) dragState.moved = true;
        view.panX = dragState.panX + (e.clientX - dragState.startX); view.panY = dragState.panY + (e.clientY - dragState.startY); applyViewTransform(); return;
      }
      const wpt = screenToWorld(e.clientX, e.clientY);

      if (dragState.mode === 'move') {
        const rdx = wpt.x - dragState.startWorld.x, rdy = wpt.y - dragState.startWorld.y;
        if (!dragState.changed && Math.hypot(rdx, rdy) * view.zoom < 2) return;
        dragState.changed = true;
        const sn = computeSnapAndGuides({ x: dragState.origBox.x + rdx, y: dragState.origBox.y + rdy, w: dragState.origBox.w, h: dragState.origBox.h }, dragState.exclude);
        guides = sn.guides;
        const dx = rc(rdx + sn.dx), dy = rc(rdy + sn.dy);
        for (const [fid, o] of dragState.origF) { const f = findFrame(fid); if (f) { f.x = clamp(rc(o.x + dx), -MAX_COORD, MAX_COORD); f.y = clamp(rc(o.y + dy), -MAX_COORD, MAX_COORD); } }
        for (const [nid, o] of dragState.origN) { const n = findNode(nid); if (n) { n.x = clamp(rc(o.x + dx), -MAX_COORD, MAX_COORD); n.y = clamp(rc(o.y + dy), -MAX_COORD, MAX_COORD); } }
        renderCanvas(); return;
      }

      if (dragState.mode === 'resize') {
        const found = findItem(dragState.id); if (!found) return;
        const it = found.item, o = dragState.orig, h = dragState.handle, maxD = found.kind === 'frame' ? MAX_FRAME_DIM : MAX_COORD;
        let dx = wpt.x - dragState.startWorld.x, dy = wpt.y - dragState.startWorld.y;
        if (snapToGrid) { dx = Math.round(dx / GRID_STEP) * GRID_STEP; dy = Math.round(dy / GRID_STEP) * GRID_STEP; }
        let nx = o.x, ny = o.y, nw = o.w, nh = o.h;
        if (h.includes('e')) nw = clamp(o.w + dx, 1, maxD);
        if (h.includes('s')) nh = clamp(o.h + dy, 1, maxD);
        if (h.includes('w')) { const rt = o.x + o.w; nx = clamp(o.x + dx, -MAX_COORD, rt - 1); nw = clamp(rt - nx, 1, maxD); nx = rt - nw; }
        if (h.includes('n')) { const bt = o.y + o.h; ny = clamp(o.y + dy, -MAX_COORD, bt - 1); nh = clamp(bt - ny, 1, maxD); ny = bt - nh; }
        if (e.shiftKey && h.length === 2 && o.w > 0 && o.h > 0) {
          const asp = o.w / o.h;
          if (nw / nh > asp) { const aw = clamp(nh * asp, 1, maxD); if (h.includes('w')) nx = (o.x + o.w) - aw; nw = aw; }
          else { const ah = clamp(nw / asp, 1, maxD); if (h.includes('n')) ny = (o.y + o.h) - ah; nh = ah; }
        }
        it.x = clamp(rc(nx), -MAX_COORD, MAX_COORD); it.y = clamp(rc(ny), -MAX_COORD, MAX_COORD);
        it.w = clamp(rc(nw), 1, maxD); it.h = clamp(rc(nh), 1, maxD);
        dragState.changed = true; renderCanvas(); return;
      }

      if (dragState.mode === 'endpoint') {
        const n = findNode(dragState.id); if (!n) return;
        const o = dragState.orig;
        let wx = snapToGrid ? Math.round(wpt.x / GRID_STEP) * GRID_STEP : rc(wpt.x);
        let wy = snapToGrid ? Math.round(wpt.y / GRID_STEP) * GRID_STEP : rc(wpt.y);
        const ax = dragState.handle === 'start' ? o.x + o.w : o.x, ay = dragState.handle === 'start' ? o.y + o.h : o.y;
        if (e.shiftKey) {
          const ang = Math.round(Math.atan2(wy - ay, wx - ax) / (Math.PI / 4)) * (Math.PI / 4), len = Math.hypot(wx - ax, wy - ay);
          wx = rc(ax + Math.cos(ang) * len); wy = rc(ay + Math.sin(ang) * len);
        }
        if (dragState.handle === 'start') {
          n.x = clamp(wx, -MAX_COORD, MAX_COORD); n.y = clamp(wy, -MAX_COORD, MAX_COORD);
          n.w = clamp(rc(ax - n.x), -MAX_COORD, MAX_COORD); n.h = clamp(rc(ay - n.y), -MAX_COORD, MAX_COORD);
        } else {
          n.w = clamp(rc(wx - o.x), -MAX_COORD, MAX_COORD); n.h = clamp(rc(wy - o.y), -MAX_COORD, MAX_COORD);
        }
        dragState.changed = true; renderCanvas(); return;
      }

      if (dragState.mode === 'draw') {
        if (Math.hypot(e.clientX - dragState.startClientX, e.clientY - dragState.startClientY) >= 4) dragState.moved = true;
        let ex = snapToGrid ? Math.round(wpt.x / GRID_STEP) * GRID_STEP : rc(wpt.x);
        let ey = snapToGrid ? Math.round(wpt.y / GRID_STEP) * GRID_STEP : rc(wpt.y);
        if (isLineType(dragState.tool)) {
          if (e.shiftKey) {
            const ang = Math.round(Math.atan2(ey - dragState.sy, ex - dragState.sx) / (Math.PI / 4)) * (Math.PI / 4), len = Math.hypot(ex - dragState.sx, ey - dragState.sy);
            ex = rc(dragState.sx + Math.cos(ang) * len); ey = rc(dragState.sy + Math.sin(ang) * len);
          }
          drawPreview = { type: dragState.tool, x: dragState.sx, y: dragState.sy, w: ex - dragState.sx, h: ey - dragState.sy };
        } else {
          let w = Math.abs(ex - dragState.sx), h = Math.abs(ey - dragState.sy);
          if (e.shiftKey) { const s = Math.max(w, h); w = s; h = s; }
          drawPreview = { type: dragState.tool, x: ex < dragState.sx ? dragState.sx - w : dragState.sx, y: ey < dragState.sy ? dragState.sy - h : dragState.sy, w: Math.max(1, w), h: Math.max(1, h) };
        }
        renderOverlay(); return;
      }

      if (dragState.mode === 'marquee') {
        if (Math.hypot(e.clientX - dragState.startClientX, e.clientY - dragState.startClientY) >= 4) dragState.moved = true;
        if (!dragState.moved) return;
        marqueeRect = { x: Math.min(dragState.startWorld.x, wpt.x), y: Math.min(dragState.startWorld.y, wpt.y), w: Math.abs(wpt.x - dragState.startWorld.x), h: Math.abs(wpt.y - dragState.startWorld.y) };
        renderOverlay();
      }
    });

    function finishPointer(e) {
      activePointers.delete(e.pointerId);
      if (activePointers.size < 2) pinchState = null;
      if (!dragState || dragState.pointerId !== e.pointerId) return;
      const ds = dragState; dragState = null; guides = [];

      if (ds.mode === 'pan') {
        if (ds.tap !== undefined && !ds.moved) { setSelection(ds.tap ? [ds.tap] : []); renderOverlay(); }
        updateCursor(); return;
      }
      if (ds.mode === 'move') {
        if (ds.changed) {
          for (const nid of ds.origN.keys()) { const n = findNode(nid); if (n && (!n.frame || !ds.origF.has(n.frame))) reparentNode(n); }
          commitChange(ds.prevSnap);
        } else renderOverlay();
        return;
      }
      if (ds.mode === 'resize' || ds.mode === 'endpoint') {
        if (ds.changed) { if (ds.kind === 'node') { const n = findNode(ds.id); if (n) reparentNode(n); } commitChange(ds.prevSnap); }
        else renderOverlay();
        return;
      }
      if (ds.mode === 'draw') {
        const pv = drawPreview; drawPreview = null;
        if (ds.tool === 'frame') {
          if (doc.frames.length < MAX_FRAMES) {
            const p = snapshot(), used = allIdsSet();
            const f = { id: newId('f', used), name: `Frame ${doc.frames.length + 1}`, x: clamp(rc(ds.moved ? pv.x : ds.sx), -MAX_COORD, MAX_COORD), y: clamp(rc(ds.moved ? pv.y : ds.sy), -MAX_COORD, MAX_COORD), w: ds.moved && pv.w >= 16 ? clamp(rc(pv.w), 1, MAX_FRAME_DIM) : 390, h: ds.moved && pv.h >= 16 ? clamp(rc(pv.h), 1, MAX_FRAME_DIM) : 844, fill: '#ffffff' };
            doc.frames.push(f); setTool('select'); setSelection([f.id], true); commitChange(p, `Created ${f.name}`); if (onSelectionChange) onSelectionChange(selection.slice());
          }
        } else {
          const p = snapshot(), def = TYPE_DEFAULTS[ds.tool];
          const n = isLineType(ds.tool)
            ? createNodeAt(ds.tool, ds.sx, ds.sy, ds.moved && (pv.w || pv.h) ? pv.w : def.w, ds.moved && (pv.w || pv.h) ? pv.h : def.h)
            : (ds.moved && (pv.w >= 8 || pv.h >= 8) ? createNodeAt(ds.tool, pv.x, pv.y, Math.max(8, pv.w), Math.max(8, pv.h)) : createNodeAt(ds.tool, ds.sx - def.w / 2, ds.sy - def.h / 2, def.w, def.h));
          setTool('select');
          if (n) { setSelection([n.id], true); commitChange(p, `Inserted ${n.name}`); if (onSelectionChange) onSelectionChange(selection.slice()); }
          else renderOverlay();
        }
        return;
      }
      if (ds.mode === 'marquee') {
        const mr = marqueeRect; marqueeRect = null;
        if (ds.moved && mr) {
          const hits = doc.nodes.filter(n => !n.locked && rectsIntersect(mr, itemBounds(n))).map(n => n.id);
          if (ds.shiftKey) { const s = new Set(ds.baseSelection); for (const id of hits) s.has(id) ? s.delete(id) : s.add(id); setSelection([...s]); }
          else setSelection(hits);
        } else if (ds.clickedFrameId) {
          setSelection(ds.shiftKey ? (selection.includes(ds.clickedFrameId) ? selection.filter(x => x !== ds.clickedFrameId) : [...selection, ds.clickedFrameId]) : [ds.clickedFrameId]);
        } else if (!ds.shiftKey) setSelection([]);
        renderOverlay();
      }
    }

    stage.addEventListener('pointerup', finishPointer);
    stage.addEventListener('pointercancel', finishPointer);
    // Pointer capture and re-rendering on the first click can retarget the
    // dblclick to the stage (lastPress, set on pointerdown), so fall back to what the press itself hit.
    stage.addEventListener('dblclick', (e) => {
      if (readOnly) return;
      let hit = hitTest(e.target);
      if (hit.kind !== 'node' && lastPress && e.timeStamp - lastPress.t < 1000 && Math.hypot(e.clientX - lastPress.x, e.clientY - lastPress.y) < 8) {
        hit = lastPress.hit.kind === 'handle' && findNode(lastPress.hit.id) ? { kind: 'node', id: lastPress.hit.id } : lastPress.hit;
      }
      if (hit.kind === 'node') openTextEdit(hit.id);
      else if (hit.kind === 'frame-label') { renamingLayerId = hit.id; root.setAttribute('data-layers-open', 'true'); updateToolbarState(); renderLayers(); }
    });
    stage.addEventListener('wheel', (e) => {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? (stage.clientHeight || 600) : 1;
      let dx = e.deltaX * unit, dy = e.deltaY * unit;
      // Trackpad pinch arrives as a wheel event with ctrlKey set.
      if (e.ctrlKey || e.metaKey) { zoomBy(Math.exp(-clamp(dy, -50, 50) * 0.01), e.clientX, e.clientY); return; }
      if (e.shiftKey && !dx) { dx = dy; dy = 0; }
      view.panX -= dx; view.panY -= dy; applyViewTransform();
    }, { passive: false });
    // Safari reports trackpad pinch as gesture events instead.
    let gestureZoom = 0;
    stage.addEventListener('gesturestart', (e) => { e.preventDefault(); gestureZoom = view.zoom; });
    stage.addEventListener('gesturechange', (e) => { e.preventDefault(); if (gestureZoom) setZoom(gestureZoom * e.scale, e.clientX, e.clientY); });
    stage.addEventListener('gestureend', (e) => { e.preventDefault(); gestureZoom = 0; });

    // --- Keyboard ---
    const isFormTarget = (t) => Boolean(t instanceof Element && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable));

    function onKeyDown(e) {
      if (destroyed) return;
      if (presenting) { if (e.key === 'Escape') { e.preventDefault(); stopPresenting(); } return; }
      if (editingTextId || isFormTarget(e.target)) return;
      if (!root.contains(document.activeElement) && document.activeElement !== document.body) return;

      if (e.code === 'Space' && !e.repeat) { e.preventDefault(); spaceDown = true; updateCursor(); return; }
      const mod = e.metaKey || e.ctrlKey, key = e.key.toLowerCase();
      if (mod && key === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (mod && key === 'y') { e.preventDefault(); redo(); return; }
      if (mod && key === 'a') { e.preventDefault(); const ids = doc.nodes.filter(n => !n.locked).map(n => n.id); setSelection(ids.length ? ids : doc.frames.map(f => f.id)); return; }
      if (mod && key === 'd') { e.preventDefault(); duplicateSelection(); return; }
      if (mod && key === 'c') { if (selection.length) { e.preventDefault(); clipboard = cloneBundle(selection); announce('Copied selection'); } return; }
      if (mod && key === 'v') { if (clipboard && !readOnly) { e.preventDefault(); pasteBundle(clipboard, 20); } return; }
      // Zoom shortcuts replace browser page zoom while the canvas has focus.
      if (mod && (key === '=' || key === '+')) { e.preventDefault(); zoomBy(1.25); return; }
      if (mod && key === '-') { e.preventDefault(); zoomBy(0.8); return; }
      if (mod && key === '0') { e.preventDefault(); setZoom(1); return; }
      if (mod) return;
      if (e.shiftKey && e.code === 'Digit0') { e.preventDefault(); setZoom(1); return; }
      if (e.shiftKey && e.code === 'Digit1') { e.preventDefault(); fitToView(); return; }
      if (e.shiftKey && e.code === 'Digit2') { e.preventDefault(); zoomToSelection(); return; }
      if (key === '=' || key === '+') { e.preventDefault(); zoomBy(1.25); return; }
      if (key === '-' || key === '_') { e.preventDefault(); zoomBy(0.8); return; }

      if (e.key === 'Escape') { e.preventDefault(); if (presetMenuOpen) togglePresetMenu(false); else if (activeTool !== 'select') setTool('select'); else setSelection([]); return; }
      if ((e.key === 'Delete' || e.key === 'Backspace') && !readOnly && selection.length) { e.preventDefault(); deleteIds(selection.slice(), false); return; }
      if (e.key === 'Enter' && !readOnly && selection.length === 1) { const n = findNode(selection[0]); if (n && !n.locked) { e.preventDefault(); openTextEdit(n.id); } return; }
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) && !readOnly && selection.length) {
        e.preventDefault(); const step = e.shiftKey ? 10 : 1;
        nudgeSelection(e.key === 'ArrowLeft' ? -step : (e.key === 'ArrowRight' ? step : 0), e.key === 'ArrowUp' ? -step : (e.key === 'ArrowDown' ? step : 0));
        return;
      }
      if (e.key === '[' && !readOnly) { e.preventDefault(); reorderSelection(e.shiftKey ? 'back' : -1); return; }
      if (e.key === ']' && !readOnly) { e.preventDefault(); reorderSelection(e.shiftKey ? 'front' : 1); return; }

      const tm = TOOL_LIST.find(t => t.key && t.key.toLowerCase() === key);
      if (tm && (!readOnly || isNavTool(tm.id))) { e.preventDefault(); togglePresetMenu(false); setTool(tm.id); }
    }
    const onKeyUp = (e) => { if (e.code === 'Space') { spaceDown = false; updateCursor(); } };
    const onDocPointerDown = (e) => { if (presetMenuOpen && !presetMenu.contains(e.target) && !toolButtons.get('frame').contains(e.target)) togglePresetMenu(false); };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    document.addEventListener('pointerdown', onDocPointerDown);

    // --- Present Mode ---
    function renderPresent() {
      presentStage.replaceChildren(); presentSelect.replaceChildren();
      for (const f of doc.frames) presentSelect.appendChild(el('option', '', { value: f.id }, f.name || f.id));
      btnPresentBack.disabled = presentHistory.length === 0;
      if (doc.frames.length === 0) {
        presentSelect.hidden = true; presentCounter.textContent = '';
        presentStage.appendChild(el('div', 'mfd-present-empty', null, 'No frames to present. Add a frame first.'));
        return;
      }
      presentSelect.hidden = false;
      let frame = findFrame(presentFrameId) || doc.frames[0];
      presentFrameId = frame.id; presentSelect.value = frame.id;
      presentCounter.textContent = `${doc.frames.findIndex(f => f.id === frame.id) + 1} / ${doc.frames.length}`;

      const pSvg = svgEl('svg', { class: 'mfd-present-svg', viewBox: `${frame.x} ${frame.y} ${frame.w} ${frame.h}` });
      const sr = presentStage.getBoundingClientRect();
      const sc = Math.min(Math.max(200, (sr.width || 800) - 40) / frame.w, Math.max(200, (sr.height || 600) - 40) / frame.h, 1.5);
      pSvg.style.width = Math.round(frame.w * sc) + 'px'; pSvg.style.height = Math.round(frame.h * sc) + 'px';

      const pDefs = svgEl('defs'), fClipId = clipPrefix + '_pf_' + frame.id;
      const fClip = svgEl('clipPath', { id: fClipId });
      fClip.appendChild(svgEl('rect', { x: frame.x, y: frame.y, width: frame.w, height: frame.h }));
      pDefs.appendChild(fClip); pSvg.append(pDefs, svgEl('rect', { x: frame.x, y: frame.y, width: frame.w, height: frame.h, fill: frame.fill }));

      const contentG = svgEl('g', { 'clip-path': `url(#${fClipId})` });
      for (const n of doc.nodes) {
        if (n.frame !== frame.id) continue;
        const ng = renderNodeToDom(n, pDefs, clipPrefix + '_p', { showLinkBadge: false });
        if (n.link && findFrame(n.link)) {
          const tid = n.link, tf = findFrame(tid), b = itemBounds(n);
          ng.classList.add('mfd-present-link'); ng.setAttribute('tabindex', '0'); ng.setAttribute('role', 'button');
          ng.setAttribute('aria-label', `Go to ${tf ? tf.name : tid}`);
          ng.appendChild(svgEl('rect', { class: 'mfd-hotspot-ring', x: b.x - 2, y: b.y - 2, width: b.w + 4, height: b.h + 4, rx: 4, fill: 'transparent', stroke: 'transparent', 'stroke-width': 2 }));
          const nav = () => { if (tid !== presentFrameId) { presentHistory.push(presentFrameId); presentFrameId = tid; renderPresent(); announce(`Navigated to ${tf ? tf.name : tid}`); } };
          ng.addEventListener('click', nav);
          ng.addEventListener('keydown', (ke) => { if (ke.key === 'Enter' || ke.key === ' ') { ke.preventDefault(); nav(); } });
        }
        contentG.appendChild(ng);
      }
      pSvg.appendChild(contentG); presentStage.appendChild(pSvg);
    }

    function present(frameId) {
      if (destroyed) return;
      cancelTextEdit(); togglePresetMenu(false); presenting = true; presentHistory = [];
      let start = frameId && findFrame(frameId) ? frameId : null;
      if (!start && selection.length) { const f = findItem(selection[0]); if (f) start = f.kind === 'frame' ? f.item.id : f.item.frame; }
      presentFrameId = start || (doc.frames[0] ? doc.frames[0].id : null);
      presentOverlay.hidden = false; renderPresent(); btnPresentClose.focus(); announce('Entered presentation mode');
    }

    function stopPresenting() {
      if (!presenting) return;
      presenting = false; presentOverlay.hidden = true; presentStage.replaceChildren(); stage.focus(); announce('Exited presentation mode');
    }

    // --- Public API ---
    const getDocument = () => deepClone(normalize(doc));
    function setDocument(nextDoc, setOpts) {
      if (destroyed) return;
      cancelTextEdit(); renamingLayerId = null;
      const pv = Boolean(setOpts && setOpts.preserveView);
      doc = normalize(nextDoc);
      if (!pv) { undoStack = []; redoStack = []; }
      const valid = allIdsSet();
      setSelection(selection.filter(id => valid.has(id)), false);
      renderAll();
      if (!pv) fitToView();
    }
    function setReadOnly(flag) {
      if (destroyed) return;
      readOnly = Boolean(flag);
      if (readOnly) { cancelTextEdit(); renamingLayerId = null; setTool('select'); }
      renderAll();
    }
    const exportSVG = (frameId) => buildExportSVG(doc, frameId);
    const exportHTML = () => buildExportHTML(doc);
    const focus = () => { if (!destroyed) stage.focus(); };
    function destroy() {
      if (destroyed) return;
      destroyed = true;
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      document.removeEventListener('pointerdown', onDocPointerDown);
      container.replaceChildren();
    }

    renderAll();
    requestAnimationFrame(() => { if (!destroyed) fitToView(); });

    return { getDocument, setDocument, setReadOnly, present, stopPresenting, exportSVG, exportHTML, focus, destroy };
  }

  return { blank, normalize, editor };
})();

function mayflyDesignBlank(preset) { return mayflyDesignApi.blank(preset); }
function mayflyDesignNormalize(doc) { return mayflyDesignApi.normalize(doc); }
function mayflyDesignEditor(container, options) { return mayflyDesignApi.editor(container, options); }
