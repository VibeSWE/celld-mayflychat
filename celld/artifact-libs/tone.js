// Tone.js for Web Audio.
import * as Tone from 'tone';
const reg=(names,m)=>{const t=globalThis.__mayflyModules||(globalThis.__mayflyModules=Object.create(null));for(const n of names)t[n]=m;};
reg(['tone'], Tone);
