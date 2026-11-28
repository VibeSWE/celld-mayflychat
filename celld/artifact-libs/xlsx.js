// SheetJS (Community Edition, from cdn.sheetjs.com) for Excel files.
import * as XLSX from 'xlsx';
const reg=(names,m)=>{const t=globalThis.__mayflyModules||(globalThis.__mayflyModules=Object.create(null));for(const n of names)t[n]=m;};
reg(['xlsx', 'sheetjs'], XLSX);
