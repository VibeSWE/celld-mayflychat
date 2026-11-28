// mammoth converts .docx files to HTML or text in the browser.
import mammoth from 'mammoth/mammoth.browser.js';
const reg=(names,m)=>{const t=globalThis.__mayflyModules||(globalThis.__mayflyModules=Object.create(null));for(const n of names)t[n]=m;};
reg(['mammoth'], mammoth);
