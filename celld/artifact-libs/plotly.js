// Plotly (plotly.js-dist-min, all trace types).
import Plotly from 'plotly.js-dist-min';
const reg=(names,m)=>{const t=globalThis.__mayflyModules||(globalThis.__mayflyModules=Object.create(null));for(const n of names)t[n]=m;};
reg(['plotly', 'plotly.js', 'plotly.js-dist', 'plotly.js-dist-min'], Plotly);
