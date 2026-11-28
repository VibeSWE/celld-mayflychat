// Chart.js 4 with every controller registered (chart.js/auto).
import Chart from 'chart.js/auto';
import * as all from 'chart.js';
const reg=(names,m)=>{const t=globalThis.__mayflyModules||(globalThis.__mayflyModules=Object.create(null));for(const n of names)t[n]=m;};
const m = { ...all, Chart, default: Chart };
reg(['chart.js', 'chart.js/auto'], m);
