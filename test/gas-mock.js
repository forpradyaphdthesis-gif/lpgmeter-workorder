// จำลอง Google Apps Script เท่าที่ Code.gs ใช้ เพื่อทดสอบในเครื่อง
const crypto = require('crypto');
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const zlib = require('zlib');

function fmtDate(d, tz, fmt) {
  const t = new Date(d.getTime() + 7 * 3600000); // Asia/Bangkok
  const p = n => String(n).padStart(2, '0');
  return fmt.replace(/yyyy|MM|dd|HH|mm|ss/g, k => ({
    yyyy: t.getUTCFullYear(), MM: p(t.getUTCMonth() + 1), dd: p(t.getUTCDate()),
    HH: p(t.getUTCHours()), mm: p(t.getUTCMinutes()), ss: p(t.getUTCSeconds())
  })[k]);
}
class Range {
  constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
  _get() {
    const out = [];
    for (let i = 0; i < this.nr; i++) { const row = []; for (let j = 0; j < this.nc; j++) { const v = (this.sh.data[this.r - 1 + i] || [])[this.c - 1 + j]; row.push(v == null ? '' : v); } out.push(row); }
    return out;
  }
  getValues() { return this._get(); }
  getDisplayValues() { return this._get().map(r => r.map(v => String(v))); }
  getValue() { return this._get()[0][0]; }
  setValues(v) {
    v.forEach((row, i) => row.forEach((x, j) => {
      const R = this.r - 1 + i; while (this.sh.data.length <= R) this.sh.data.push([]);
      this.sh.data[R][this.c - 1 + j] = x;
    }));
    return this;
  }
  setValue(x) { return this.setValues([[x]]); }
  setNumberFormat() { return this; } setFontWeight() { return this; } setDataValidation() { return this; }
}
class Sheet {
  constructor(name, data) { this.name = name; this.data = data || []; }
  getName() { return this.name; }
  _w() { return this.data.reduce((m, r) => Math.max(m, r.length), 0); }
  getLastRow() { let n = this.data.length; while (n > 0 && !(this.data[n - 1] || []).some(v => v !== '' && v != null)) n--; return n; }
  getLastColumn() { return this._w(); }
  getMaxRows() { return 1000; }
  getRange(r, c, nr, nc) { return new Range(this, r, c, nr || 1, nc || 1); }
  getDataRange() { return new Range(this, 1, 1, Math.max(this.getLastRow(), 1), Math.max(this._w(), 1)); }
  deleteRow(r) { this.data.splice(r - 1, 1); }
  setFrozenRows() {}
}
class Spreadsheet {
  constructor(id) { this.id = id; this.sheets = {}; }
  getSheetByName(n) { return this.sheets[n] || null; }
  insertSheet(n) { return (this.sheets[n] = new Sheet(n)); }
  getSheets() { return Object.values(this.sheets); } deleteSheet(sh) { delete this.sheets[sh.name]; }
  getId() { return this.id; } getUrl() { return 'https://docs.google.com/spreadsheets/d/' + this.id; }
}
function makeEnv(opts) {
  const books = {};
  const active = new Spreadsheet('ACTIVE'); books.ACTIVE = active;
  const reg = new Spreadsheet(opts.registerId); books[opts.registerId] = reg;
  reg.insertSheet('Register').data = opts.registerData;
  const cache = new Map(); const props = {};
  const files = {}, folders = {};
  const mails = [];
  let nid = 1;
  const mkFolder = name => { const id = 'FOLDER' + nid++; const f = { id, name, kids: [], getId: () => id,
    createFolder: n => { const k = mkFolder(n); f.kids.push(k); return k; },
    getFoldersByName: n => { const l = f.kids.filter(k => k.name === n); let i = 0; return { hasNext: () => i < l.length, next: () => l[i++] }; },
    createFile: blob => { const fid = 'FILE' + nid++; files[fid] = { id: fid, blob, trashed: false, getId: () => fid, setTrashed: t => { files[fid].trashed = t; }, getBlob: () => blob }; return files[fid]; } };
    folders[id] = f; return f; };
  const root = mkFolder('root');
  const blob = (bytes, type, name) => ({ bytes, type, name, getBytes: () => bytes, getContentType: () => type, getName: () => name,
    setContentType(t) { this.type = t; return this; }, getDataAsString: () => Buffer.from(bytes).toString('utf8') });
  /* Utilities.unzip จำลอง: อ่าน central directory ของ zip */
  const unzip = b => { const buf = Buffer.from(b.bytes), out = [];
    let e = buf.length - 22; while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
    let off = buf.readUInt32LE(e + 16); const n = buf.readUInt16LE(e + 10);
    for (let i = 0; i < n; i++) {
      const meth = buf.readUInt16LE(off + 10), csz = buf.readUInt32LE(off + 20), nl = buf.readUInt16LE(off + 28), xl = buf.readUInt16LE(off + 30), cl = buf.readUInt16LE(off + 32), lo = buf.readUInt32LE(off + 42);
      const name = buf.slice(off + 46, off + 46 + nl).toString('utf8');
      const ds = lo + 30 + buf.readUInt16LE(lo + 26) + buf.readUInt16LE(lo + 28), raw = buf.slice(ds, ds + csz);
      out.push(blob(meth === 8 ? zlib.inflateRawSync(raw) : raw, '', name));
      off += 46 + nl + xl + cl;
    }
    return out; };
  /* โฟลเดอร์ข้อมูลผู้ใช้ไฟ: ใส่ไฟล์ทดสอบ (ข้อมูลสมมติ) */
  if (opts.customerXlsx) {
    const cf = { id: 'CUSTFOLDER', name: 'cust', kids: [], getId: () => 'CUSTFOLDER', getFiles: () => { const l = [{ getId: () => 'CUSTFILE', getName: () => 'EXPORT.XLSX', getMimeType: () => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      getLastUpdated: () => new Date(2026, 11, 10), getBlob: () => blob(Array.from(fs.readFileSync(opts.customerXlsx)), 'application/octet-stream', 'EXPORT.XLSX') }]; let i = 0; return { hasNext: () => i < l.length, next: () => l[i++] }; } };
    folders['1hXHM4P72D5GQhQbjfQF7iVhr7cj0K0vj'] = cf;
  }
  const ctx = {
    console,
    MimeType: { GOOGLE_SHEETS: 'application/vnd.google-apps.spreadsheet' },
    SpreadsheetApp: { getActive: () => opts.standalone ? null : active, create: n => { if (books.CREATED) throw new Error('create twice'); const b = new Spreadsheet('CREATED'); b.insertSheet('Sheet1'); books.CREATED = b; return b; }, openById: id => { if (!books[id]) throw new Error('no book ' + id); return books[id]; },
      newDataValidation: () => ({ requireValueInList: function () { return this; }, setAllowInvalid: function () { return this; }, build: () => ({}) }) },
    Utilities: {
      formatDate: fmtDate,
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, s) => Array.from(crypto.createHash('sha256').update(String(s), 'utf8').digest()).map(b => b > 127 ? b - 256 : b),
      getUuid: () => crypto.randomUUID(),
      base64Decode: s => Array.from(Buffer.from(s, 'base64')),
      base64Encode: b => Buffer.from(b.map(x => x & 0xff)).toString('base64'),
      newBlob: blob, unzip: unzip, parseCsv: t => t.split(/\r?\n/).filter(Boolean).map(l => l.split(','))
    },
    CacheService: { getScriptCache: () => ({
      get: k => cache.has(k) ? cache.get(k) : null, put: (k, v) => cache.set(k, String(v)), remove: k => cache.delete(k),
      getAll: ks => { const o = {}; ks.forEach(k => { if (cache.has(k)) o[k] = cache.get(k); }); return o; },
      putAll: m => Object.keys(m).forEach(k => cache.set(k, String(m[k])))
    }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    DriveApp: {
      getFolderById: id => { if (!folders[id]) throw new Error('no folder'); return folders[id]; },
      getFileById: id => { if (id === 'ACTIVE' || id === 'CREATED') return { getParents: () => { let d = false; return { hasNext: () => !d, next: () => { d = true; return root; } }; } };
        if (!files[id]) throw new Error('no file'); return files[id]; },
      getRootFolder: () => root
    },
    MailApp: { sendEmail: m => mails.push(m), getRemainingDailyQuota: () => 100 },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
    ScriptApp: { getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/TEST/exec' }) },
    HtmlService: { createHtmlOutputFromFile: n => ({ html: n, setTitle() { return this; }, addMetaTag() { return this; }, setXFrameOptionsMode() { return this; } }), createHtmlOutput: h => ({ html: h, setTitle() { return this; }, addMetaTag() { return this; }, setXFrameOptionsMode() { return this; } }), XFrameOptionsMode: {} },
    ContentService: { createTextOutput: t => ({ t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } }
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8'), ctx, { filename: 'Code.gs' });
  ctx.__mails = mails; ctx.__files = files; ctx.__books = books;
  return ctx;
}
function hashPw(pw) {
  const salt = crypto.randomBytes(8).toString('hex');
  return 'sha256$' + salt + '$' + crypto.createHash('sha256').update(salt + '|' + pw, 'utf8').digest('hex');
}
module.exports = { makeEnv, hashPw };
