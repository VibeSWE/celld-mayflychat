// React-compatible runtime for React artifacts: Preact with its React
// compatibility layer, registered under the module names artifacts import.
import * as compat from 'preact/compat';
import * as client from 'preact/compat/client';
import * as jsxRuntime from 'preact/jsx-runtime';
import * as hooks from 'preact/hooks';
import * as preact from 'preact';
const modules = globalThis.__mayflyModules || (globalThis.__mayflyModules = Object.create(null));
const react = { ...compat, default: compat.default || compat };
modules['react'] = react;
modules['react-dom'] = react;
modules['react-dom/client'] = { ...client, default: client };
modules['react/jsx-runtime'] = jsxRuntime;
modules['react/jsx-dev-runtime'] = { ...jsxRuntime, jsxDEV: jsxRuntime.jsx };
modules['preact'] = preact;
modules['preact/hooks'] = hooks;
modules['preact/compat'] = react;
