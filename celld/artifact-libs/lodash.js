// lodash (full build).
import _ from 'lodash';
const reg=(names,m)=>{const t=globalThis.__mayflyModules||(globalThis.__mayflyModules=Object.create(null));for(const n of names)t[n]=m;};
reg(['lodash'], _);
