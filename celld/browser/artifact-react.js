// Browser runtime for Mayfly React artifacts.
// Plain browser script (no modules, no build step). Runs inside the sandboxed
// artifact iframe with no network access, compiling single-module JSX/TSX
// artifacts with Sucrase and executing them against Preact/compat + built-in
// shadcn-style UI shims.
(() => {
  'use strict';

  const CORE_LIBRARIES = ['react', 'sucrase', 'tailwind'];
  const REACT_DEPENDENT_LIBRARIES = new Set(['lucide', 'recharts']);
  const REACT_MODULES = new Set([
    'react', 'react-dom', 'react-dom/client', 'react/jsx-runtime',
    'react/jsx-dev-runtime', 'preact', 'preact/hooks', 'preact/compat',
  ]);
  const OPTIONAL_LIBRARIES = Object.freeze({
    'lucide-react': 'lucide',
    recharts: 'recharts',
    mathjs: 'mathjs',
    lodash: 'lodash',
    d3: 'd3',
    papaparse: 'papaparse',
    xlsx: 'xlsx',
    sheetjs: 'xlsx',
    'chart.js': 'chartjs',
    'chart.js/auto': 'chartjs',
    tone: 'tone',
    mammoth: 'mammoth',
    plotly: 'plotly',
    'plotly.js': 'plotly',
    'plotly.js-dist': 'plotly',
    'plotly.js-dist-min': 'plotly',
    three: 'three',
  });
  const UI_SHIM_NAMES = [
    'button', 'card', 'input', 'textarea', 'label', 'badge', 'alert',
    'tabs', 'switch', 'checkbox', 'progress', 'separator', 'slider',
    'select', 'dialog',
  ];
  const UI_SHIM_SET = new Set(UI_SHIM_NAMES);
  const SUPPORTED_SUMMARY =
    'react, react-dom, react-dom/client, lucide-react, recharts, mathjs, lodash (lodash/*), ' +
    'd3 (d3-*), papaparse, xlsx (sheetjs), chart.js (chart.js/auto), tone, mammoth, ' +
    'plotly (plotly.js, plotly.js-dist, plotly.js-dist-min), three, @/components/ui/{' +
    UI_SHIM_NAMES.join(', ') + '}';

  const isCssImport = spec => /\.css(?:[?#].*)?$/i.test(spec);

  const LODASH_BLOCKED_SUBMODULES = new Set(['fp', 'core', 'prototype', 'constructor', '__proto__']);
  function lodashSubmoduleName(spec) {
    const m = /^lodash\/([A-Za-z_$][A-Za-z0-9_$]*)(?:\.js)?$/.exec(spec);
    if (!m) return null;
    return LODASH_BLOCKED_SUBMODULES.has(m[1]) ? null : m[1];
  }

  function isD3Submodule(spec) {
    return /^d3-[a-z][a-z0-9-]*$/.test(spec);
  }

  function uiShimName(spec) {
    const m = /^(?:@\/)?components\/ui\/([a-z0-9-]+)(?:\.(?:tsx|ts|jsx|js))?$/i.exec(spec);
    if (!m) return null;
    const key = m[1].toLowerCase();
    return UI_SHIM_SET.has(key) ? key : null;
  }

  function libraryForSpecifier(spec) {
    if (Object.prototype.hasOwnProperty.call(OPTIONAL_LIBRARIES, spec)) return OPTIONAL_LIBRARIES[spec];
    if (lodashSubmoduleName(spec) !== null) return 'lodash';
    if (isD3Submodule(spec)) return 'd3';
    return null;
  }

  function isSupportedSpecifier(spec) {
    return (
      isCssImport(spec) ||
      REACT_MODULES.has(spec) ||
      libraryForSpecifier(spec) !== null ||
      uiShimName(spec) !== null
    );
  }

  // Strip // and /* */ comments and template-literal text (preserving ${...}
  // expressions and line breaks). Single/double quoted strings terminate at an
  // unescaped newline so apostrophes in JSX prose never swallow later lines.
  function stripCommentsAndTemplates(src) {
    let out = '';
    const n = src.length;
    let i = 0;

    function scanQuoted(q) {
      out += q;
      i++;
      while (i < n && src[i] !== '\n') {
        if (src[i] === '\\' && i + 1 < n) { out += src[i] + src[i + 1]; i += 2; continue; }
        out += src[i];
        if (src[i] === q) { i++; break; }
        i++;
      }
    }

    function scanBlockComment() {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
      out += ' ';
    }

    function scanTemplate() {
      out += ' ';
      i++;
      while (i < n) {
        const ch = src[i];
        if (ch === '\\') { out += src[i + 1] === '\n' ? '\n' : ' '; i += 2; }
        else if (ch === '`') { out += ' '; i++; return; }
        else if (ch === '$' && src[i + 1] === '{') {
          out += ' ';
          i += 2;
          let depth = 1;
          while (i < n && depth > 0) {
            const c = src[i];
            if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; }
            else if (c === '/' && src[i + 1] === '*') scanBlockComment();
            else if (c === '\'' || c === '"') scanQuoted(c);
            else if (c === '`') scanTemplate();
            else {
              if (c === '{') depth++;
              else if (c === '}' && --depth === 0) { out += ' '; i++; break; }
              out += c;
              i++;
            }
          }
        } else { out += ch === '\n' ? '\n' : ' '; i++; }
      }
    }

    while (i < n) {
      const ch = src[i];
      if (ch === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; }
      else if (ch === '/' && src[i + 1] === '*') scanBlockComment();
      else if (ch === '\'' || ch === '"') scanQuoted(ch);
      else if (ch === '`') scanTemplate();
      else { out += ch; i++; }
    }
    return out;
  }

  function detect(source) {
    const cleaned = stripCommentsAndTemplates(typeof source === 'string' ? source : '');
    const seen = new Set();
    const imports = [];
    const add = spec => { if (spec && !seen.has(spec)) { seen.add(spec); imports.push(spec); } };

    // Match ES import / export-from at statement boundaries (skipping TS type-only statements).
    const esmRe =
      /(?:^|[;\n])[ \t]*(?:import\s*(['"])([^'"\n]+)\1|import(?:\s+|\s*(?=\{|\*))(?!type\s+(?:\*|\{|(?!from\b)[\w$]))(?:[\w$]+\s*,\s*)?(?:\*\s*as\s+[\w$]+|\{[^};]*\}|[\w$]+)\s*from\s*(['"])([^'"\n]+)\3|export(?:\s+|\s*(?=\{|\*))(?!type\s+(?:\*|\{))(?:\*(?:\s*as\s+[\w$]+)?|\{[^};]*\})\s*from\s*(['"])([^'"\n]+)\5)/g;
    let m;
    while ((m = esmRe.exec(cleaned)) !== null) add(m[2] || m[4] || m[6]);

    // Match require('...') while skipping string literals so quoted examples are ignored.
    const reqRe = /'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|(?:^|[^\w$.])require\s*\(\s*(['"])([^'"\n]+)\1\s*\)/g;
    while ((m = reqRe.exec(cleaned)) !== null) if (m[2]) add(m[2]);

    const libraries = CORE_LIBRARIES.slice();
    const unsupported = [];
    for (const spec of imports) {
      if (isCssImport(spec)) continue;
      const lib = libraryForSpecifier(spec);
      if (lib !== null) {
        if (!libraries.includes(lib)) libraries.push(lib);
      } else if (!isSupportedSpecifier(spec)) {
        unsupported.push(spec);
      }
    }
    return { imports, libraries, unsupported };
  }

  function unsupportedMessage(list) {
    const noun = list.length === 1 ? 'module is' : 'modules are';
    return `Unsupported ${noun} not available in Mayfly React artifacts: ${list.join(', ')}. Supported modules: ${SUPPORTED_SUMMARY}.`;
  }

  // Inline styles for error panels (no Tailwind dependency).
  const ERR_STYLE = {
    box: {
      margin: '16px', padding: '16px 18px', border: '1px solid #fca5a5', borderRadius: '10px',
      background: '#fef2f2', color: '#7f1d1d', font: '14px/1.5 system-ui,-apple-system,sans-serif',
      maxWidth: '720px', boxSizing: 'border-box',
    },
    head: { fontWeight: 600, fontSize: '15px', marginBottom: '6px', color: '#991b1b' },
    body: { whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
    pre: {
      margin: '10px 0 0', padding: '10px', borderRadius: '6px', background: '#fee2e2', color: '#7f1d1d',
      font: '12px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace', overflow: 'auto', maxHeight: '240px',
      whiteSpace: 'pre-wrap', wordBreak: 'break-word',
    },
  };

  function renderDomError(root, title, message, detail) {
    if (!root || typeof root.replaceChildren !== 'function') return;
    const doc = root.ownerDocument || document;
    const el = (tag, style, text) => {
      const node = doc.createElement(tag);
      Object.assign(node.style, style);
      if (text !== undefined) node.textContent = text;
      return node;
    };
    const box = el('div', ERR_STYLE.box);
    box.setAttribute('role', 'alert');
    box.setAttribute('data-mayfly-error', 'true');
    box.appendChild(el('div', ERR_STYLE.head, title));
    box.appendChild(el('div', ERR_STYLE.body, message));
    if (detail) box.appendChild(el('pre', ERR_STYLE.pre, detail));
    root.replaceChildren(box);
  }

  // Lazily built shadcn-style UI shims keyed by the active React module.
  let cachedShimsReact = null;
  let cachedShims = null;

  function getUiShims(React) {
    if (cachedShims && cachedShimsReact === React) return cachedShims;
    const {
      createElement: h, forwardRef, createContext, useContext, useState,
      useEffect, useRef, useMemo, cloneElement, isValidElement, Children, createPortal,
    } = React;

    const cn = (...xs) => xs.filter(Boolean).join(' ');
    const RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-950';
    const CHECK_SVG = h(
      'svg', { width: 12, height: 12, viewBox: '0 0 12 12', fill: 'none', 'aria-hidden': 'true' },
      h('path', { d: 'M2.5 6.2L5 8.7L9.5 3.5', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' })
    );

    function useControllable(controlled, defaultValue, onChange) {
      const [internal, setInternal] = useState(defaultValue);
      const isCtrl = controlled !== undefined;
      const setVal = next => {
        if (!isCtrl) setInternal(next);
        if (typeof onChange === 'function') onChange(next);
      };
      return [isCtrl ? controlled : internal, setVal];
    }

    function simple(tag, baseClass, displayName) {
      const Comp = forwardRef(({ className, ...props }, ref) =>
        h(tag, { ref, className: cn(baseClass, className), ...props })
      );
      Comp.displayName = displayName;
      return Comp;
    }

    // 1. Button
    const BTN_VARIANTS = {
      default: 'bg-zinc-900 text-zinc-50 shadow-xs hover:bg-zinc-900/90',
      destructive: 'bg-red-600 text-white shadow-xs hover:bg-red-600/90',
      outline: 'border border-zinc-200 bg-white text-zinc-900 shadow-xs hover:bg-zinc-100',
      secondary: 'bg-zinc-100 text-zinc-900 shadow-xs hover:bg-zinc-200/80',
      ghost: 'text-zinc-900 hover:bg-zinc-100',
      link: 'text-zinc-900 underline-offset-4 hover:underline',
    };
    const BTN_SIZES = {
      default: 'h-9 px-4 py-2',
      sm: 'h-8 rounded-md px-3 text-xs',
      lg: 'h-10 rounded-md px-6',
      icon: 'h-9 w-9 p-0',
    };
    const BTN_BASE =
      'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium ' +
      'transition-colors cursor-pointer ' + RING + ' focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50';
    const buttonVariants = ({ variant = 'default', size = 'default', className } = {}) =>
      cn(BTN_BASE, BTN_VARIANTS[variant] || BTN_VARIANTS.default, BTN_SIZES[size] || BTN_SIZES.default, className);
    const Button = forwardRef(({ className, variant = 'default', size = 'default', asChild, children, ...props }, ref) => {
      const cls = buttonVariants({ variant, size, className });
      if (asChild && isValidElement(children)) {
        return cloneElement(children, { ref, className: cn(cls, children.props && children.props.className), ...props });
      }
      return h('button', { ref, className: cls, ...props }, children);
    });
    Button.displayName = 'Button';

    // 2. Card
    const Card = simple('div', 'rounded-xl border border-zinc-200 bg-white text-zinc-950 shadow-sm', 'Card');
    const CardHeader = simple('div', 'flex flex-col space-y-1.5 p-6', 'CardHeader');
    const CardTitle = simple('h3', 'font-semibold leading-none tracking-tight text-lg', 'CardTitle');
    const CardDescription = simple('p', 'text-sm text-zinc-500', 'CardDescription');
    const CardContent = simple('div', 'p-6 pt-0', 'CardContent');
    const CardFooter = simple('div', 'flex items-center p-6 pt-0', 'CardFooter');

    // 3-5. Input, Textarea, Label
    const FIELD_BASE =
      'flex w-full rounded-md border border-zinc-200 bg-transparent px-3 text-sm shadow-xs transition-colors ' +
      'placeholder:text-zinc-400 ' + RING + ' disabled:cursor-not-allowed disabled:opacity-50';
    const Input = simple('input', FIELD_BASE + ' h-9 py-1', 'Input');
    const Textarea = simple('textarea', FIELD_BASE + ' min-h-[60px] py-2', 'Textarea');
    const Label = simple('label', 'text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70', 'Label');

    // 6. Badge
    const BADGE_VARIANTS = {
      default: 'border-transparent bg-zinc-900 text-zinc-50',
      secondary: 'border-transparent bg-zinc-100 text-zinc-900',
      destructive: 'border-transparent bg-red-600 text-white',
      outline: 'border-zinc-200 text-zinc-950',
    };
    const badgeVariants = ({ variant = 'default', className } = {}) =>
      cn('inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-semibold transition-colors', BADGE_VARIANTS[variant] || BADGE_VARIANTS.default, className);
    const Badge = forwardRef(({ className, variant = 'default', ...props }, ref) =>
      h('div', { ref, className: badgeVariants({ variant, className }), ...props })
    );
    Badge.displayName = 'Badge';

    // 7. Alert
    const ALERT_VARIANTS = {
      default: 'bg-white text-zinc-950 border-zinc-200',
      destructive: 'border-red-300 bg-red-50 text-red-900',
    };
    const Alert = forwardRef(({ className, variant = 'default', ...props }, ref) =>
      h('div', { ref, role: 'alert', className: cn('relative w-full rounded-lg border px-4 py-3 text-sm', ALERT_VARIANTS[variant] || ALERT_VARIANTS.default, className), ...props })
    );
    Alert.displayName = 'Alert';
    const AlertTitle = simple('h5', 'mb-1 font-medium leading-none tracking-tight', 'AlertTitle');
    const AlertDescription = simple('div', 'text-sm leading-relaxed', 'AlertDescription');

    // 8. Tabs
    const TabsCtx = createContext({ value: '', setValue: () => {} });
    const Tabs = forwardRef(({ value, defaultValue = '', onValueChange, className, children, ...props }, ref) => {
      const [current, setCurrent] = useControllable(value, defaultValue, onValueChange);
      return h(TabsCtx.Provider, { value: { value: current, setValue: setCurrent } },
        h('div', { ref, className: cn('w-full', className), ...props }, children));
    });
    Tabs.displayName = 'Tabs';
    const TabsList = forwardRef(({ className, ...props }, ref) => {
      const hasDisplay = /\b(?:inline-)?(?:grid|flex|block)\b/.test(className || '');
      return h('div', {
        ref, role: 'tablist',
        className: cn(!hasDisplay && 'inline-flex', 'h-9 items-center justify-center rounded-lg bg-zinc-100 p-1 text-zinc-500', className),
        ...props,
      });
    });
    TabsList.displayName = 'TabsList';
    const TabsTrigger = forwardRef(({ value, className, disabled, onClick, ...props }, ref) => {
      const ctx = useContext(TabsCtx);
      const active = ctx.value === value;
      return h('button', {
        ref, type: 'button', role: 'tab', disabled,
        'aria-selected': active, 'data-state': active ? 'active' : 'inactive',
        className: cn(
          'inline-flex items-center justify-center whitespace-nowrap rounded-md px-3 py-1 text-sm font-medium ' +
            'transition-all cursor-pointer ' + RING + ' disabled:pointer-events-none disabled:opacity-50',
          active ? 'bg-white text-zinc-950 shadow-xs' : 'hover:text-zinc-900', className
        ),
        onClick: e => { if (!disabled) ctx.setValue(value); if (onClick) onClick(e); },
        ...props,
      });
    });
    TabsTrigger.displayName = 'TabsTrigger';
    const TabsContent = forwardRef(({ value, className, forceMount, ...props }, ref) => {
      const active = useContext(TabsCtx).value === value;
      if (!active && !forceMount) return null;
      return h('div', {
        ref, role: 'tabpanel', 'data-state': active ? 'active' : 'inactive', hidden: !active,
        className: cn('mt-2 focus-visible:outline-none', className), ...props,
      });
    });
    TabsContent.displayName = 'TabsContent';

    // 9. Switch
    const Switch = forwardRef(({ checked, defaultChecked = false, onCheckedChange, disabled, className, onClick, ...props }, ref) => {
      const [on, setOn] = useControllable(checked, defaultChecked, onCheckedChange);
      return h('button', {
        ref, type: 'button', role: 'switch', disabled,
        'aria-checked': !!on, 'data-state': on ? 'checked' : 'unchecked',
        className: cn(
          'peer inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent ' +
            'shadow-xs transition-colors ' + RING + ' disabled:cursor-not-allowed disabled:opacity-50',
          on ? 'bg-zinc-900' : 'bg-zinc-200', className
        ),
        onClick: e => { if (!disabled) setOn(!on); if (onClick) onClick(e); },
        ...props,
      }, h('span', { className: cn('pointer-events-none block h-4 w-4 rounded-full bg-white shadow-sm transition-transform', on ? 'translate-x-4' : 'translate-x-0') }));
    });
    Switch.displayName = 'Switch';

    // 10. Checkbox
    const Checkbox = forwardRef(({ checked, defaultChecked = false, onCheckedChange, disabled, className, onClick, ...props }, ref) => {
      const [on, setOn] = useControllable(checked, defaultChecked, onCheckedChange);
      return h('button', {
        ref, type: 'button', role: 'checkbox', disabled,
        'aria-checked': on === 'indeterminate' ? 'mixed' : !!on, 'data-state': on ? 'checked' : 'unchecked',
        className: cn(
          'peer inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border border-zinc-900 ' +
            'shadow-xs cursor-pointer ' + RING + ' disabled:cursor-not-allowed disabled:opacity-50',
          on ? 'bg-zinc-900 text-zinc-50' : 'bg-white text-transparent', className
        ),
        onClick: e => { if (!disabled) setOn(!on); if (onClick) onClick(e); },
        ...props,
      }, on ? CHECK_SVG : null);
    });
    Checkbox.displayName = 'Checkbox';

    // 11. Progress
    const Progress = forwardRef(({ value = 0, max = 100, className, ...props }, ref) => {
      const denom = max > 0 ? max : 100;
      const pct = Math.max(0, Math.min(100, ((Number(value) || 0) / denom) * 100));
      return h('div', {
        ref, role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': denom, 'aria-valuenow': Number(value) || 0,
        className: cn('relative h-2 w-full overflow-hidden rounded-full bg-zinc-200', className), ...props,
      }, h('div', { className: 'h-full bg-zinc-900 transition-all', style: { width: pct + '%' } }));
    });
    Progress.displayName = 'Progress';

    // 12. Separator
    const Separator = forwardRef(({ orientation = 'horizontal', decorative = true, className, ...props }, ref) =>
      h('div', {
        ref, role: decorative ? 'none' : 'separator', 'aria-orientation': decorative ? undefined : orientation,
        className: cn('shrink-0 bg-zinc-200', orientation === 'vertical' ? 'h-full w-px' : 'h-px w-full', className), ...props,
      })
    );
    Separator.displayName = 'Separator';

    // 13. Slider (array value API backed by native range input)
    const Slider = forwardRef(({ value, defaultValue = [0], onValueChange, min = 0, max = 100, step = 1, disabled, className, ...props }, ref) => {
      const toArr = v => (Array.isArray(v) ? v : v !== undefined ? [Number(v)] : undefined);
      const [vals, setVals] = useControllable(toArr(value), toArr(defaultValue) || [min], onValueChange);
      const current = Array.isArray(vals) && vals.length ? Number(vals[0]) : Number(min);
      return h('div', { className: cn('relative flex w-full touch-none select-none items-center', className) },
        h('input', {
          ref, type: 'range', min, max, step, disabled, value: current,
          onChange: e => setVals([Number(e.target.value)]),
          className: 'w-full h-2 cursor-pointer accent-zinc-900 disabled:cursor-not-allowed disabled:opacity-50',
          ...props,
        }));
    });
    Slider.displayName = 'Slider';

    // 14. Select
    const SelectCtx = createContext({ value: undefined, open: false, disabled: false, labels: new Map(), setOpen: () => {}, select: () => {} });
    function collectSelectLabels(node, map) {
      Children.forEach(node, child => {
        if (!isValidElement(child)) return;
        const p = child.props || {};
        if (child.type && child.type.displayName === 'SelectItem' && p.value !== undefined) map.set(p.value, p.children);
        if (p.children) collectSelectLabels(p.children, map);
      });
      return map;
    }
    const Select = ({ value, defaultValue, onValueChange, open: openProp, defaultOpen = false, onOpenChange, disabled = false, children }) => {
      const [val, setVal] = useControllable(value, defaultValue, onValueChange);
      const [open, setOpen] = useControllable(openProp, defaultOpen, onOpenChange);
      const wrapRef = useRef(null);
      const labels = useMemo(() => collectSelectLabels(children, new Map()), [children]);
      useEffect(() => {
        if (!open) return;
        const onDoc = e => { if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false); };
        const onKey = e => { if (e.key === 'Escape') setOpen(false); };
        document.addEventListener('mousedown', onDoc);
        document.addEventListener('keydown', onKey);
        return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
      }, [open]);
      const select = next => { setVal(next); setOpen(false); };
      return h(SelectCtx.Provider, { value: { value: val, open, disabled, labels, setOpen, select } },
        h('div', { ref: wrapRef, className: 'relative inline-block w-full' }, children));
    };
    Select.displayName = 'Select';
    const SelectTrigger = forwardRef(({ className, children, disabled, onClick, ...props }, ref) => {
      const ctx = useContext(SelectCtx);
      const isDisabled = !!(disabled || ctx.disabled);
      return h('button', {
        ref, type: 'button', role: 'combobox', disabled: isDisabled, 'aria-expanded': !!ctx.open,
        className: cn(
          'flex h-9 w-full items-center justify-between gap-2 rounded-md border border-zinc-200 bg-white ' +
            'px-3 py-2 text-sm shadow-xs cursor-pointer ' + RING + ' disabled:cursor-not-allowed disabled:opacity-50',
          className
        ),
        onClick: e => { if (!isDisabled) ctx.setOpen(!ctx.open); if (onClick) onClick(e); },
        ...props,
      },
      h('span', { className: 'truncate' }, children),
      h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', className: 'shrink-0 opacity-60', 'aria-hidden': 'true' },
        h('path', { d: 'M4 6l4 4 4-4', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' })));
    });
    SelectTrigger.displayName = 'SelectTrigger';
    const SelectValue = ({ placeholder, children }) => {
      const ctx = useContext(SelectCtx);
      if (children !== undefined) return h('span', null, children);
      if (ctx.value !== undefined && ctx.value !== '') {
        return h('span', null, ctx.labels.has(ctx.value) ? ctx.labels.get(ctx.value) : String(ctx.value));
      }
      return h('span', { className: 'text-zinc-400' }, placeholder || '');
    };
    SelectValue.displayName = 'SelectValue';
    const SelectContent = forwardRef(({ className, children, ...props }, ref) => {
      if (!useContext(SelectCtx).open) return null;
      return h('div', {
        ref, role: 'listbox',
        className: cn('absolute left-0 right-0 z-50 mt-1 max-h-60 overflow-auto rounded-md border border-zinc-200 bg-white p-1 text-zinc-950 shadow-md', className),
        ...props,
      }, children);
    });
    SelectContent.displayName = 'SelectContent';
    const SelectItem = forwardRef(({ value, disabled, className, children, onClick, ...props }, ref) => {
      const ctx = useContext(SelectCtx);
      const selected = ctx.value === value;
      return h('button', {
        ref, type: 'button', role: 'option', disabled, 'aria-selected': selected,
        className: cn(
          'relative flex w-full cursor-pointer select-none items-center rounded-sm py-1.5 pl-7 pr-2 text-sm ' +
            'text-left outline-none hover:bg-zinc-100 focus:bg-zinc-100 disabled:pointer-events-none disabled:opacity-50',
          selected && 'bg-zinc-100 font-medium', className
        ),
        onClick: e => { if (!disabled) ctx.select(value); if (onClick) onClick(e); },
        ...props,
      }, selected ? h('span', { className: 'absolute left-2 inline-flex items-center', 'aria-hidden': 'true' }, CHECK_SVG) : null, children);
    });
    SelectItem.displayName = 'SelectItem';
    const SelectGroup = simple('div', 'py-1', 'SelectGroup');
    const SelectLabel = simple('div', 'px-2 py-1.5 text-xs font-semibold text-zinc-500', 'SelectLabel');
    const SelectSeparator = simple('div', '-mx-1 my-1 h-px bg-zinc-200', 'SelectSeparator');

    // 15. Dialog
    const DialogCtx = createContext({ open: false, setOpen: () => {} });
    const Dialog = ({ open: openProp, defaultOpen = false, onOpenChange, children }) => {
      const [open, setOpen] = useControllable(openProp, defaultOpen, onOpenChange);
      return h(DialogCtx.Provider, { value: { open, setOpen } }, children);
    };
    Dialog.displayName = 'Dialog';
    function makeDialogAction(nextOpen, displayName) {
      const Comp = forwardRef(({ asChild, onClick, children, ...props }, ref) => {
        const ctx = useContext(DialogCtx);
        const handle = e => { ctx.setOpen(nextOpen); if (onClick) onClick(e); };
        if (asChild && isValidElement(children)) {
          const prev = children.props && children.props.onClick;
          return cloneElement(children, { ref, ...props, onClick: e => { if (prev) prev(e); handle(e); } });
        }
        return h('button', { ref, type: 'button', onClick: handle, ...props }, children);
      });
      Comp.displayName = displayName;
      return Comp;
    }
    const DialogTrigger = makeDialogAction(true, 'DialogTrigger');
    const DialogClose = makeDialogAction(false, 'DialogClose');
    const DialogContent = forwardRef(({ className, children, ...props }, ref) => {
      const ctx = useContext(DialogCtx);
      useEffect(() => {
        if (!ctx.open) return;
        const onKey = e => { if (e.key === 'Escape') ctx.setOpen(false); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
      }, [ctx.open]);
      if (!ctx.open) return null;
      const overlay = h('div', {
        className: 'fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4',
        onMouseDown: e => { if (e.target === e.currentTarget) ctx.setOpen(false); },
      },
      h('div', {
        ref, role: 'dialog', 'aria-modal': 'true',
        className: cn('relative w-full max-w-lg rounded-xl border border-zinc-200 bg-white p-6 text-zinc-950 shadow-lg', className),
        ...props,
      },
      h('button', {
        type: 'button', 'aria-label': 'Close',
        className: 'absolute right-4 top-4 rounded-sm p-1 text-zinc-500 opacity-70 hover:opacity-100 cursor-pointer ' + RING,
        onClick: () => ctx.setOpen(false),
      }, h('svg', { width: 14, height: 14, viewBox: '0 0 14 14', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M3 3l8 8M11 3l-8 8', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }))),
      children));
      return typeof createPortal === 'function' && document.body ? createPortal(overlay, document.body) : overlay;
    });
    DialogContent.displayName = 'DialogContent';
    const DialogHeader = simple('div', 'flex flex-col space-y-1.5 text-left mb-4', 'DialogHeader');
    const DialogTitle = simple('h2', 'text-lg font-semibold leading-none tracking-tight', 'DialogTitle');
    const DialogDescription = simple('p', 'text-sm text-zinc-500', 'DialogDescription');
    const DialogFooter = simple('div', 'mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', 'DialogFooter');

    cachedShimsReact = React;
    cachedShims = Object.freeze({
      button: { Button, buttonVariants, default: Button },
      card: { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter, default: Card },
      input: { Input, default: Input },
      textarea: { Textarea, default: Textarea },
      label: { Label, default: Label },
      badge: { Badge, badgeVariants, default: Badge },
      alert: { Alert, AlertTitle, AlertDescription, default: Alert },
      tabs: { Tabs, TabsList, TabsTrigger, TabsContent, default: Tabs },
      switch: { Switch, default: Switch },
      checkbox: { Checkbox, default: Checkbox },
      progress: { Progress, default: Progress },
      separator: { Separator, default: Separator },
      slider: { Slider, default: Slider },
      select: { Select, SelectTrigger, SelectValue, SelectContent, SelectItem, SelectGroup, SelectLabel, SelectSeparator, default: Select },
      dialog: { Dialog, DialogTrigger, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogClose, default: Dialog },
    });
    return cachedShims;
  }

  function makeErrorBoundary(React) {
    const h = React.createElement;
    return class ArtifactErrorBoundary extends React.Component {
      constructor(props) { super(props); this.state = { error: null }; }
      static getDerivedStateFromError(error) { return { error: error || new Error('Render error') }; }
      componentDidCatch(error, info) {
        const msg = (error && (error.message || String(error))) || 'Render error';
        const stack = info && info.componentStack ? '\n' + info.componentStack.trim() : '';
        if (typeof this.props.report === 'function') this.props.report('error', 'Runtime error: ' + msg + stack);
      }
      render() {
        if (this.state.error) {
          const err = this.state.error;
          const msg = (err && err.message) || String(err);
          const stack = err && err.stack ? String(err.stack) : '';
          return h('div', { role: 'alert', 'data-mayfly-error': 'true', style: ERR_STYLE.box },
            h('div', { style: ERR_STYLE.head }, 'Artifact runtime error'),
            h('div', { style: ERR_STYLE.body }, msg),
            stack ? h('pre', { style: ERR_STYLE.pre }, stack) : null);
        }
        return this.props.children;
      }
    };
  }

  const roots = new WeakMap();
  const normalizedModules = new WeakMap();
  let runSeq = 0;

  // Sucrase's _interopRequireDefault returns obj.default only when obj.__esModule
  // is truthy, else { default: obj }. Mark namespace objects that already carry
  // an explicit .default export (e.g. chart.js, xlsx, react, UI shims) so both
  // `import X from '...'` and `import { ... } from '...'` resolve accurately.
  function normalizeModule(mod) {
    if (!mod || typeof mod !== 'object' || mod.__esModule) return mod;
    if (!Object.prototype.hasOwnProperty.call(mod, 'default')) return mod;
    let wrapped = normalizedModules.get(mod);
    if (!wrapped) {
      wrapped = Object.assign({}, mod);
      Object.defineProperty(wrapped, '__esModule', { value: true });
      normalizedModules.set(mod, wrapped);
    }
    return wrapped;
  }

  function isReactComponent(val) {
    return typeof val === 'function' || (val !== null && typeof val === 'object' && ('$$typeof' in val || typeof val.render === 'function'));
  }

  async function run(source, options) {
    const opts = options || {};
    const loadLibrary = opts.loadLibrary;
    const report = typeof opts.report === 'function' ? opts.report : () => {};
    const root = opts.root;
    if (typeof loadLibrary !== 'function') throw new Error('mayflyReactRuntime.run requires a loadLibrary(name) callback');

    const detected = detect(source);
    if (detected.unsupported.length > 0) {
      const msg = unsupportedMessage(detected.unsupported);
      renderDomError(root, 'Unsupported import', msg);
      report('error', msg);
      throw new Error(msg);
    }

    // Load core and independent optional libraries in parallel; only lucide and
    // recharts read React from __mayflyModules at evaluation time, so they wait
    // for 'react' while all other libraries (including tailwind) load in parallel.
    const extra = detected.libraries.filter(name => !CORE_LIBRARIES.includes(name));
    const reactDeps = extra.filter(name => REACT_DEPENDENT_LIBRARIES.has(name));
    const independent = extra.filter(name => !REACT_DEPENDENT_LIBRARIES.has(name));

    const reactReady = loadLibrary('react');
    const loads = [
      reactReady.then(() =>
        reactDeps.length > 0 ? Promise.all(reactDeps.map(name => loadLibrary(name))) : undefined
      ),
      loadLibrary('sucrase'),
      loadLibrary('tailwind'),
      ...independent.map(name => loadLibrary(name)),
    ];
    await Promise.all(loads);

    const modules = globalThis.__mayflyModules;
    const React = modules && modules['react'];
    const ReactDOMClient = modules && modules['react-dom/client'];
    const sucrase = globalThis.__mayflySucrase;
    if (!React || !ReactDOMClient || typeof ReactDOMClient.createRoot !== 'function') {
      const msg = 'React runtime failed to initialize';
      renderDomError(root, 'Runtime initialization error', msg);
      report('error', msg);
      throw new Error(msg);
    }
    if (!sucrase || typeof sucrase.transform !== 'function') {
      const msg = 'Sucrase compiler failed to initialize';
      renderDomError(root, 'Compiler initialization error', msg);
      report('error', msg);
      throw new Error(msg);
    }

    let compiled;
    try {
      compiled = sucrase.transform(source, {
        transforms: ['jsx', 'typescript', 'imports'],
        jsxRuntime: 'automatic',
        production: true,
        filePath: 'artifact.tsx',
      }).code;
    } catch (err) {
      const loc = err && err.loc ? ` (line ${err.loc.line}, column ${err.loc.column})` : '';
      const raw = err && err.message ? err.message : String(err);
      const msg = `Compile error${loc}: ${raw}`;
      renderDomError(root, 'Compile error', msg);
      report('error', msg);
      const outErr = new Error(msg);
      if (err && err.loc) outErr.loc = err.loc;
      throw outErr;
    }

    const shims = getUiShims(React);
    const requireModule = spec => {
      if (typeof spec !== 'string') throw new Error('Invalid module specifier');
      if (isCssImport(spec)) return {};
      if (Object.prototype.hasOwnProperty.call(modules, spec)) return normalizeModule(modules[spec]);
      const lodashSub = lodashSubmoduleName(spec);
      if (lodashSub !== null) {
        const lodash = modules['lodash'];
        if (lodash && Object.prototype.hasOwnProperty.call(lodash, lodashSub)) return lodash[lodashSub];
        throw new Error(unsupportedMessage([spec]));
      }
      if (isD3Submodule(spec) && Object.prototype.hasOwnProperty.call(modules, 'd3')) {
        return normalizeModule(modules['d3']);
      }
      const shimKey = uiShimName(spec);
      if (shimKey && Object.prototype.hasOwnProperty.call(shims, shimKey)) return normalizeModule(shims[shimKey]);
      throw new Error(unsupportedMessage([spec]));
    };

    const mod = { exports: {} };
    try {
      const factory = new Function('require', 'module', 'exports', compiled);
      factory(requireModule, mod, mod.exports);
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      renderDomError(root, 'Module execution error', msg, err && err.stack ? String(err.stack) : '');
      report('error', 'Module execution error: ' + msg);
      throw err;
    }

    const exp = mod.exports;
    const Component =
      exp && isReactComponent(exp.default) ? exp.default
        : exp && isReactComponent(exp.App) ? exp.App
          : isReactComponent(exp) ? exp
            : null;
    if (!Component) {
      const msg = 'Export a React component as the default export';
      renderDomError(root, 'Missing component export', msg);
      report('error', msg);
      throw new Error(msg);
    }
    if (!root) throw new Error('mayflyReactRuntime.run requires a root DOM element');

    let reactRoot = roots.get(root);
    if (!reactRoot) {
      root.replaceChildren();
      reactRoot = ReactDOMClient.createRoot(root);
      roots.set(root, reactRoot);
    } else if (root.querySelector('[data-mayfly-error="true"]') && typeof reactRoot.unmount === 'function') {
      reactRoot.unmount();
      root.replaceChildren();
      reactRoot = ReactDOMClient.createRoot(root);
      roots.set(root, reactRoot);
    }

    const ErrorBoundary = makeErrorBoundary(React);
    reactRoot.render(
      React.createElement(ErrorBoundary, { key: ++runSeq, report }, React.createElement(Component, null))
    );
  }

  Object.defineProperty(window, 'mayflyReactRuntime', {
    value: Object.freeze({ detect, run }),
    enumerable: true,
  });
})();
