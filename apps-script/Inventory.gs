/**
 * ระบบเบิกจ่ายและตรวจนับพัสดุคลังย่อย ผมต. กฟจ.ลำปาง — ย้ายมาเป็นเมนูหนึ่งของระบบมอบหมายงาน (ตั้งแต่ 2026-12-19.1)
 * ใช้ฐานข้อมูลเดิม: Google Sheet "ฐานข้อมูลเบิกจ่ายพัสดุ ผมต." (Config INV_SHEET_ID ของระบบมอบหมายงาน)
 * เข้าสู่ระบบครั้งเดียวที่ระบบมอบหมายงาน บทบาทในระบบพัสดุ (ผู้อนุมัติ/ผู้จ่ายของ/ผู้เบิก) ยังอ่านจากชีต Users เดิม
 * ใบสั่งเบิกมีแหล่งเดียว: คำร้องที่ส่งผ่านเมนู "ส่งคำร้อง" (source = WEBAPP) ไม่ดึงจากชีต ผบส. อีก
 *
 * ทั้งไฟล์อยู่ในฟังก์ชัน INV_MODULE_ เพื่อไม่ให้ชื่อฟังก์ชันชนกับ Code.gs (ระบบมอบหมายงานเรียกผ่าน inv_())
 */
function INV_MODULE_(INV_ID_) {
// ===================== ค่าคงที่ =====================
const ROLE = { APPROVER: 'APPROVER', ISSUER: 'ISSUER', REQUESTER: 'REQUESTER', VIEWER: 'VIEWER' };   /* VIEWER = ผบส. ดูสถานะการจ่ายงานอย่างเดียว (2026-12-21.1) */
const ITEM_STATUS = { IN_STOCK: 'IN_STOCK', RESERVED: 'RESERVED', ISSUED: 'ISSUED', NOT_IN_SAP: 'NOT_IN_SAP' }; /* NOT_IN_SAP = คงคลังเดิมแต่ไม่อยู่ใน IQ09 ล่าสุด */
const REQ_STATUS = {
  PENDING: 'PENDING', APPROVED: 'APPROVED', REJECTED: 'REJECTED',
  ISSUED: 'ISSUED', CLOSED: 'CLOSED', CANCELLED: 'CANCELLED'
};
const SESSION_HOURS = 6;
const inStore_ = i => i.status === ITEM_STATUS.IN_STOCK || i.status === ITEM_STATUS.RESERVED; // ของยังอยู่ในคลังจริง
const TZ = 'Asia/Bangkok';

// ===================== Web app entry =====================
function doGet(e) {
  const q = (e && e.parameter) || {};
  if (q.decide) return decidePage_(q);   /* ลิงก์ อนุมัติ/ไม่อนุมัติ จากอีเมลลงทะเบียน */
  if (q.api === 'ping') return json_({ ok: true, data: { app: 'stock-api', time: now_() } });   /* ทดสอบ API จาก GitHub Pages */
  const front = frontendUrl_();
  if (front && !q.legacy) return movedPage_(front + (q.page === 'register' ? '?page=register' : ''));
  return HtmlService.createTemplateFromFile('Index').evaluate()
    .setTitle('ระบบเบิกจ่ายพัสดุ ผมต.')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/** จุดเรียกเดียวจากหน้าเว็บ: google.script.run.api(token, action, payload) */
function api(token, action, payload) {
  try {
    payload = payload || {};
    if (action === 'photoData') { const u0 = getSession_(token); if (!u0) return { ok: false, error: 'SESSION_EXPIRED', message: 'กรุณาเข้าสู่ระบบใหม่' }; return ok_(photoData_(payload)); }
    try { ensureCtSplit_(); } catch (e) { console.error('แยก CT: ' + e); }
    if (action === 'login') return ok_(login_(payload.username, payload.password));
    if (action === 'config') return ok_(publicConfig_());
    if (action === 'requestReset') return ok_(requestReset_(payload.username));
    if (action === 'confirmReset') return ok_(confirmReset_(payload.username, payload.otp, payload.password));
    if (action === 'register') return ok_(register_(payload));
    if (action === 'registerOptions') return ok_({ affils: AFFILS });
    const user = getSession_(token);
    if (!user) return { ok: false, error: 'SESSION_EXPIRED', message: 'กรุณาเข้าสู่ระบบใหม่' };
    const fn = ACTIONS[action];
    if (!fn) throw new Error('ไม่รู้จักคำสั่ง: ' + action);
    return ok_(fn(user, payload));
  } catch (e) {
    console.error(action, e && e.stack);
    return { ok: false, error: 'ERROR', message: String(e && e.message || e) };
  }
}
/** API สำหรับหน้าเว็บที่โฮสต์นอก Apps Script (GitHub Pages)
 *  POST body (text/plain) = {"token":"...","action":"...","payload":{...}}  ตอบกลับเป็น JSON รูปแบบเดียวกับ api() */
function doPost(e) {
  let req;
  try { req = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (err) { return json_({ ok: false, error: 'BAD_REQUEST', message: 'รูปแบบคำขอไม่ถูกต้อง' }); }
  const t0 = Date.now(), res = api(req.token || null, String(req.action || ''), req.payload || {});
  res.ms = Date.now() - t0;   /* เวลาที่ server ใช้ (มิลลิวินาที) */
  return json_(res);
}
function json_(obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); }
/** URL หน้าเว็บบน GitHub Pages (Config FRONTEND_URL) ถ้าตั้งไว้ ลิงก์ /exec เดิมจะพาไปหน้าใหม่ */
function frontendUrl_() { return String(config_().FRONTEND_URL || '').trim().replace(/[?#].*$/, ''); }
function movedPage_(url) {
  const u = esc_(url);
  return HtmlService.createHtmlOutput(
    `<div style="font-family:Tahoma,sans-serif;max-width:480px;margin:60px auto;padding:28px;border:1px solid #d6dde3;border-radius:12px;text-align:center">
      <div style="font-size:40px">📦</div>
      <p style="font-size:17px;color:#1c2b39">ระบบเบิกจ่ายพัสดุ ผมต. ย้ายไปที่อยู่ใหม่แล้ว<br>(สแกนบาร์โค้ดด้วยกล้องสดได้)</p>
      <a target="_top" href="${u}" style="display:inline-block;background:#5b2c83;color:#fff;text-decoration:none;font-weight:bold;padding:12px 26px;border-radius:8px">เปิดระบบ</a>
      <p style="font-size:13px;color:#62717e;margin-top:16px;word-break:break-all">${u}</p></div>`)
    .setTitle('ระบบเบิกจ่ายพัสดุ ผมต.').addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}
function ok_(data) { return { ok: true, data: JSON.parse(JSON.stringify(data === undefined ? null : data)) }; }

const ACTIONS = {
  logout: (u, p) => { CacheService.getScriptCache().remove('S_' + p.token); try { PropertiesService.getScriptProperties().deleteProperty('S_' + p.token); } catch (e) {} return true; },
  me: (u) => u,
  dashboard: dashboard_,
  searchItems: searchItems_,
  getItem: getItem_,
  materials: materials_,
  openCount: openCount_,
  listCounts: listCounts_,
  countLookup: countLookup_,
  countScan: countScan_,
  countSummary: countSummary_,
  closeCount: closeCount_,
  countImport: countImport_,
  countClearCategory: countClearCategory_,
  countCandidates: countCandidates_,
  ordersSync: ordersSync_,
  listOrders: listOrders_,
  getOrder: getOrder_,
  createOrderManual: createOrderManual_,
  stockList: stockList_,
  /* 2026-12-19.4: ส่งรายละเอียดใบสั่งล่าสุดกลับไปด้วย (หน้าเว็บไม่ต้องเรียก getOrder ซ้ำ) */
  orderAddItem: (u, p) => withLock_(() => { const r = orderAddItem_(u, p); crAutoAck_(u, p.order_no); if (p.detail) r.detail = getOrder_(u, p); return r; }),
  orderRemoveLine: orderRemoveLine_,
  kitOptions: kitOptions_,
  orderSetKit: orderSetKit_,
  bulkList: bulkList_,
  bulkAdjust: bulkAdjust_,
  bulkPostNow: bulkPostNow_,
  orderComplete: (u, p) => withLock_(() => { const r = orderComplete_(u, p); crAutoAck_(u, p.order_no); return r; }),
  crAck: (u, p) => crAck_(CTX_, p),
  orderCancelIssue: orderCancelIssue_,
  orderCancel: orderCancel_,
  orderReopen: orderReopen_,
  registerDevice: registerDevice_,
  orderDispatch: orderDispatch_,
  laborGet: laborGet_,
  laborSave: laborSave_,
  laborOptions: laborOptions_,
  orderLaborAdd: orderLaborAdd_,
  orderLaborRemove: orderLaborRemove_,
  laborDone: laborDone_,
  laborUndo: laborUndo_,
  previewImport: previewImport_,
  commitImport: commitImport_,
  mb52Preview: mb52Preview_,
  mb52Commit: mb52Commit_,
  importStatus: importStatus_,
  listUsers: listUsers_,
  setUser: setUser_,
  report: report_,
  myAccount: myAccount_,
  requestEmailVerify: requestEmailVerify_,
  confirmEmail: confirmEmail_,
  setUserEmail: setUserEmail_
};

// ===================== ตัวช่วยชีต =====================
let SS_ = null;
function ss_() { return SS_ || (SS_ = SpreadsheetApp.openById(INV_ID_)); }   /* ฐานข้อมูลเดิม เปิดจาก Config INV_SHEET_ID ของระบบมอบหมายงาน */
function sh_(name) {
  const s = ss_().getSheetByName(name);
  if (!s) throw new Error('ไม่พบชีต ' + name);
  return s;
}
/* ===== แคชตาราง (เร่งความเร็ว v2026-11-30.6) =====
 * อ่านชีตครั้งแรกแล้วเก็บใน CacheService (ใช้ร่วมทุกคำขอ) + จำในคำขอเดียวกัน
 * เขียนผ่าน append_/appendMany_/update_ หรือแก้ชีตด้วยมือ (onEdit) จะล้างแคชของชีตนั้นทันที */
const TABLE_TTL = 60 * 60, CHUNK = 30000;   /* 2026-12-19.3: 1 ชม. (เดิม 10 นาที) การเขียนทุกครั้งและ installInventoryTriggers (onEdit) เปลี่ยนเวอร์ชันแคชให้อยู่แล้ว */
const MEMO_ = {};
function tver_(name) {
  const c = CacheService.getScriptCache(), k = 'ITV_' + name;
  let v = c.get(k);
  if (!v) { v = String(Date.now()); c.put(k, v, TABLE_TTL); }
  return v;
}
function bump_(name) {
  delete MEMO_[name];
  try { CacheService.getScriptCache().put('ITV_' + name, String(Date.now()) + Math.random().toString(36).slice(2, 6), TABLE_TTL); } catch (e) {}
}
function cacheGetBig_(key) {
  const c = CacheService.getScriptCache(), n = +(c.get(key) || 0);
  if (!n) return null;
  const keys = []; for (let i = 0; i < n; i++) keys.push(key + '_' + i);
  const got = c.getAll(keys), parts = [];
  for (let i = 0; i < n; i++) { if (got[keys[i]] == null) return null; parts.push(got[keys[i]]); }
  try { return JSON.parse(parts.join('')); } catch (e) { return null; }
}
function cachePutBig_(key, obj) {
  try {
    const str = JSON.stringify(obj), parts = {};
    let n = 0; for (let i = 0; i < str.length; i += CHUNK) parts[key + '_' + n++] = str.slice(i, i + CHUNK);
    if (n > 200) return; /* ใหญ่เกินไม่เก็บ */
    const c = CacheService.getScriptCache(); c.putAll(parts, TABLE_TTL); c.put(key, String(n), TABLE_TTL);
  } catch (e) { console.warn('cache put ' + key + ': ' + e); }
}
/** แก้ชีตด้วยมือใน Google Sheet = ล้างแคชของชีตนั้น (simple trigger ทำงานเอง ไม่ต้องตั้งค่า) */
function onEdit(e) { try { bump_(e.range.getSheet().getName()); } catch (err) {} }
function clearCache() { ['Config', 'Categories', 'StatusCodes', 'Materials', 'Users', 'Items', 'Requests', 'RequestLines', 'Transactions', 'CountSessions', 'CountLines', 'ItemPhotos', 'Orders', 'OrderLines', 'IssuedItems', 'LaborRates', 'LaborBudget', 'OrderLabor', 'KitSets', 'BulkStock', 'BulkLedger', 'MB52', 'MB52Imports'].forEach(bump_); console.log('ล้างแคชแล้ว'); }
function rawValues_(name) {
  if (MEMO_[name]) return MEMO_[name];
  const ver = tver_(name), key = 'IT_' + name + '_' + ver;
  let values = cacheGetBig_(key);
  if (!values) { values = sh_(name).getDataRange().getDisplayValues(); cachePutBig_(key, values); }
  /* แถวที่เพิ่ง เพิ่ม/แก้ หลังเก็บแคช (เก็บแยกเป็นชุดเล็ก ไม่ต้องอ่านทั้งชีตใหม่) */
  const ov = CacheService.getScriptCache().get('ITP_' + name + '_' + ver);
  if (ov) { const m = JSON.parse(ov); Object.keys(m).forEach(r => { setRow_(values, +r, m[r]); }); }
  MEMO_[name] = values;
  return values;
}
function setRow_(values, rowNum, vals) {
  const w = (values[0] || vals).length;
  while (values.length < rowNum - 1) values.push(new Array(w).fill(''));
  values[rowNum - 1] = vals.map(v => v == null ? '' : String(v));
}
/** บันทึกแถวที่เขียนลงชีตแล้วเข้าแคชด้วย (ไม่ล้างทั้งตาราง) */
function patchRows_(name, start, rows) {
  const lock = LockService.getDocumentLock();
  if (!lock || !lock.tryLock(5000)) return bump_(name);
  try {
    const c = CacheService.getScriptCache(), ver = tver_(name), key = 'ITP_' + name + '_' + ver;
    const m = JSON.parse(c.get(key) || '{}');
    rows.forEach((r, i) => { m[start + i] = r.map(v => v == null ? '' : String(v)); });
    const str = JSON.stringify(m);
    if (str.length > 30000) return bump_(name); /* ชุดแก้ใหญ่แล้ว อ่านชีตใหม่ทั้งหมดครั้งถัดไป */
    c.put(key, str, TABLE_TTL);
    c.put('ITW_' + name, String(Date.now()) + Math.random().toString(36).slice(2, 6), TABLE_TTL);   /* ให้ dataVer_ ของระบบงานรู้ว่ามีแถวแก้ไข */
    if (MEMO_[name]) rows.forEach((r, i) => setRow_(MEMO_[name], start + i, r));
  } catch (e) { bump_(name); } finally { try { lock.releaseLock(); } catch (e) {} }
}
/** อ่านทั้งชีตเป็น object (ทุกค่าเป็นข้อความ) พร้อม _row = เลขแถวจริง */
function table_(name) {
  const values = rawValues_(name).slice();
  const header = values.shift() || [];
  const rows = values.map((r, i) => {
    const o = { _row: i + 2 };
    header.forEach((h, j) => { o[h] = r[j]; });
    return o;
  }).filter(o => header.some(h => o[h] !== ''));
  return { get sheet() { return sh_(name); }, header: header, rows: rows };
}
function headerOf_(name) { return (rawValues_(name)[0] || []).slice(); }
function append_(name, obj) {
  const s = sh_(name), h = headerOf_(name);
  const row = h.map(k => obj[k] === undefined || obj[k] === null ? '' : String(obj[k]));
  const at = s.getLastRow() + 1;
  s.getRange(at, 1, 1, h.length).setNumberFormat('@').setValues([row]);
  patchRows_(name, at, [row]);
}
function appendMany_(name, objs) {
  if (!objs.length) return;
  const s = sh_(name), h = headerOf_(name);
  const rows = objs.map(o => h.map(k => o[k] === undefined || o[k] === null ? '' : String(o[k])));
  const at = s.getLastRow() + 1;
  s.getRange(at, 1, rows.length, h.length).setNumberFormat('@').setValues(rows);
  patchRows_(name, at, rows);
}
/** แก้บางคอลัมน์ของแถว */
function update_(name, rowNum, patch) {
  const s = sh_(name), h = headerOf_(name);
  const range = s.getRange(rowNum, 1, 1, h.length);
  const cur = range.getDisplayValues()[0];
  const cached = rawValues_(name)[rowNum - 1];
  if (!cached || String(cached[0]) !== String(cur[0])) { /* มีคนแทรก/ลบแถวในชีตด้วยมือ ข้อมูลในแคชเลื่อน */
    bump_(name); throw new Error('ข้อมูลในชีต ' + name + ' เพิ่งถูกแก้ไข กรุณาลองใหม่อีกครั้ง');
  }
  h.forEach((k, j) => { if (patch[k] !== undefined) cur[j] = String(patch[k]); });
  range.setNumberFormat('@').setValues([cur]);
  patchRows_(name, rowNum, [cur]);
}
/** หาแถวจากค่าในคอลัมน์ (ตรงทั้งเซลล์ ไม่สนตัวพิมพ์) อ่านจากแคช */
function findRow_(name, colName, value) {
  if (value === '' || value == null) return null;
  const v = String(value).toLowerCase();
  const t = table_(name);
  if (t.header.indexOf(colName) < 0) return null;
  return t.rows.find(o => String(o[colName]).toLowerCase() === v) || null;
}
function now_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss'); }
function today_() { return Utilities.formatDate(new Date(), TZ, 'yyMMdd'); }
function withLock_(fn) { return WO_LOCK_(fn); }   /* ล็อกเดียวกับระบบมอบหมายงาน (เรียกซ้อนกันได้) */
function config_() {
  const c = {};
  table_('Config').rows.forEach(r => { c[r.key] = r.value; });
  return c;
}
function setConfig_(key, value) {
  const r = findRow_('Config', 'key', key);
  if (r) update_('Config', r._row, { value: value }); else append_('Config', { key: key, value: value });
}
function publicConfig_() {
  return {
    appName: config_().APP_NAME,
    appUrl: frontendUrl_() || String(config_().PUBLIC_URL || '').trim() || ScriptApp.getService().getUrl(),
    categories: table_('Categories').rows.map(stripRow_),
    statusCodes: table_('StatusCodes').rows.map(stripRow_)
  };
}
function stripRow_(o) { const c = Object.assign({}, o); delete c._row; return c; }
function need_(user, roles) {
  if (roles.indexOf(user.role) < 0) throw new Error('สิทธิ์ของคุณทำรายการนี้ไม่ได้');
}
function normSerial_(s) { return String(s || '').trim().toUpperCase().replace(/\s+/g, ''); }

// ===================== เข้าสู่ระบบ (ใช้ชีต Register ของ Dashboard ผมต.) =====================
/* กติกาเดียวกับ Dashboard: Username ไม่สนตัวพิมพ์, สถานะบัญชีว่าง = บัญชีเดิมก่อนมีระบบอนุมัติ (ใช้ได้),
   "รออนุมัติ" / "ไม่อนุมัติ" เข้าไม่ได้, รหัสผิด 5 ครั้งล็อก 15 นาที */
const MAX_FAIL = 5, LOCK_SEC = 15 * 60;
function login_(username, password) {
  username = String(username || '').trim();
  password = String(password || '');
  if (!username || !password) throw new Error('กรุณากรอกชื่อผู้ใช้และรหัสผ่าน');
  const cache = CacheService.getScriptCache(), fk = 'F_' + username.toLowerCase();
  const fails = +(cache.get(fk) || 0);
  if (fails >= MAX_FAIL) throw new Error('บัญชีถูกล็อกชั่วคราว 15 นาที เนื่องจากกรอกรหัสผ่านผิดหลายครั้ง');

  const r = reg_(), f = regFind_(r, username);
  const fmt = f ? verifyPassword_(password, regGet_(r, f.rec, 'Password')) : '';
  if (!fmt) {
    cache.put(fk, String(fails + 1), LOCK_SEC);
    authLog_(username, 'LOGIN', '', f ? 'BAD_PASSWORD' : 'NO_USER');
    throw new Error('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' + (fails + 1 >= 3 ? ' (เหลือ ' + (MAX_FAIL - fails - 1) + ' ครั้งก่อนถูกล็อก)' : ''));
  }
  cache.remove(fk);
  const cfg = config_();
  if (!cfg.PASSWORD_HASH_FORMAT) setConfig_('PASSWORD_HASH_FORMAT', fmt); /* เรียนรู้สูตร hash ของ Dashboard จากการล็อกอินจริง */

  const empId = f.empId;
  const local = findRow_('Users', 'emp_id', empId);
  const isApprover = local && local.role === ROLE.APPROVER;
  const st = regGet_(r, f.rec, 'สถานะบัญชี');
  if ((st === ST_PENDING || st === ST_NO) && !isApprover) {
    authLog_(username, 'LOGIN', '', 'STATUS_' + st);
    throw new Error(st === ST_PENDING ? 'บัญชีของคุณกำลังรอผู้ดูแลระบบอนุมัติ กรุณาลองใหม่ภายหลัง' : 'บัญชีนี้ไม่ได้รับอนุมัติให้ใช้งาน กรุณาติดต่อผู้ดูแลระบบ');
  }
  if (local && String(local.active).toUpperCase() === 'FALSE') throw new Error('บัญชีถูกปิดการใช้งานในระบบพัสดุ');

  if (!local) { /* เข้าระบบพัสดุครั้งแรก = ผู้เบิก (ผู้อนุมัติเปลี่ยนบทบาทได้ที่เมนู ผู้ใช้) */
    append_('Users', { emp_id: empId, full_name: f.name, position: regGet_(r, f.rec, 'สังกัด'),
      role: ROLE.REQUESTER, active: 'TRUE', note: 'สร้างอัตโนมัติเมื่อเข้าระบบครั้งแรก (บัญชี Dashboard)', updated_at: now_() });
  }
  const user = {
    id: empId, username: f.username,
    name: (local && local.full_name) || f.name,
    position: (local && local.position) || regGet_(r, f.rec, 'สังกัด'),
    role: (local && local.role) || ROLE.REQUESTER
  };
  const token = Utilities.getUuid();
  sessSave_(token, user);
  authLog_(f.username, 'LOGIN', '', 'OK');
  return { token: token, user: user };
}
/** รูปแบบรหัสผ่านใน Register: sha256$<salt>$<hex> */
const HASH_FORMATS = {
  'salt|pw': (salt, pw) => salt + '|' + pw,   /* สูตรจริงของ Dashboard ผมต. (hash_ ในโค้ด Dashboard) */
  'salt+pw': (salt, pw) => salt + pw, 'pw+salt': (salt, pw) => pw + salt,
  'salt:pw': (salt, pw) => salt + ':' + pw, 'pw:salt': (salt, pw) => pw + ':' + salt
};
/** คืนชื่อสูตรที่ตรง (ใช้เป็น true/false ได้) */
function verifyPassword_(pw, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'sha256') return ''; // ไม่รับรหัสผ่านแบบข้อความธรรมดา
  const salt = parts[1], hash = parts[2].toLowerCase();
  return Object.keys(HASH_FORMATS).find(k => sha256Hex_(HASH_FORMATS[k](salt, pw)) === hash) || '';
}
function makeHash_(pw) {
  const fmt = 'salt|pw'; /* ต้องตรงกับ hash_ ของ Dashboard เสมอ ไม่งั้นรหัสที่ตั้งจากระบบพัสดุจะเข้า Dashboard ไม่ได้ */
  const salt = Utilities.getUuid().replace(/-/g, '').slice(0, 16);
  return 'sha256$' + salt + '$' + sha256Hex_(HASH_FORMATS[fmt](salt, pw));
}
function sha256Hex_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8)
    .map(b => ('0' + (b & 0xff).toString(16)).slice(-2)).join('');
}
/* v2026-12-04.24: เก็บ session ใน ScriptProperties ด้วย (แคชของ Google ถูกล้างก่อนกำหนดได้ ทำให้ผู้ใช้หลุดต้องล็อกอินใหม่บ่อย) */
function sessSave_(token, user) {
  CacheService.getScriptCache().put('S_' + token, JSON.stringify(user), SESSION_HOURS * 3600);
  try {
    const pr = PropertiesService.getScriptProperties(), now = Date.now(), all = pr.getProperties();
    Object.keys(all).forEach(k => { if (k.indexOf('S_') === 0) { try { if (JSON.parse(all[k]).exp < now) pr.deleteProperty(k); } catch (e) { pr.deleteProperty(k); } } });
    pr.setProperty('S_' + token, JSON.stringify({ u: user, exp: now + SESSION_HOURS * 3600 * 1000 }));
  } catch (e) { console.warn('session prop: ' + e); }
}
function getSession_(token) {
  if (!token) return null;
  const c = CacheService.getScriptCache();
  let raw = c.get('S_' + token);
  if (!raw) {
    try {
      const pr = PropertiesService.getScriptProperties(), sp = pr.getProperty('S_' + token);
      if (sp) {
        const o = JSON.parse(sp);
        if (o.exp > Date.now()) { raw = JSON.stringify(o.u); pr.setProperty('S_' + token, JSON.stringify({ u: o.u, exp: Date.now() + SESSION_HOURS * 3600 * 1000 })); }
        else pr.deleteProperty('S_' + token);
      }
    } catch (e) {}
  }
  if (!raw) return null;
  const u = JSON.parse(raw);
  // อ่านบทบาทล่าสุดทุกครั้ง เผื่อผู้อนุมัติเปลี่ยนสิทธิ์ระหว่างใช้งาน
  const local = findRow_('Users', 'emp_id', u.id);
  if (local) {
    if (String(local.active).toUpperCase() === 'FALSE') return null;
    u.role = local.role;
  }
  c.put('S_' + token, JSON.stringify(u), SESSION_HOURS * 3600);
  return u;
}

// ===================== Dashboard / ค้นหา =====================
function dashboard_(user) {
  const items = table_('Items').rows;
  const cats = table_('Categories').rows;
  const byCat = cats.map(c => ({
    code: c.code, name: c.name_th,
    inStock: items.filter(i => i.category === c.code && i.status === ITEM_STATUS.IN_STOCK).length,
    reserved: items.filter(i => i.category === c.code && i.status === ITEM_STATUS.RESERVED).length
  }));
  ensureOrderSheets_();
  const orders = table_('Orders').rows;
  const mats = table_('Materials').rows;
  const low = mats.filter(m => m.min_stock !== '' && Number(m.min_stock) > 0).map(m => ({
    material_code: m.material_code, description: m.description, min_stock: Number(m.min_stock),
    inStock: items.filter(i => i.material_code === m.material_code && i.status === ITEM_STATUS.IN_STOCK).length
  })).filter(m => m.inStock < m.min_stock);
  return {
    user: user,
    totalInStock: items.filter(i => i.status === ITEM_STATUS.IN_STOCK).length,
    byCat: byCat,
    stock: stockBreakdown_(items, cats, mats),
    waitingOrders: orders.filter(r => r.status === ORDER_ST.WAITING).length,
    lowStock: low,
    openCount: table_('CountSessions').rows.filter(c => c.status === 'OPEN').map(stripRow_)
  };
}
function searchItems_(user, p) {
  const q = String(p.q || '').trim().toUpperCase();
  let rows = table_('Items').rows;
  if (p.category) rows = rows.filter(r => r.category === p.category);
  if (p.status) rows = rows.filter(r => r.status === p.status);
  if (p.material_code) rows = rows.filter(r => r.material_code === p.material_code);
  if (q) rows = rows.filter(r => (r.serial + ' ' + r.material_code + ' ' + r.description + ' ' + r.brand + ' ' + r.mfr_serial).toUpperCase().indexOf(q) >= 0);
  return { total: rows.length, rows: rows.slice(0, 200).map(stripRow_) };
}
function getItem_(user, p) {
  const serial = normSerial_(p.serial);
  const item = findRow_('Items', 'serial', serial);
  /* v2026-12-08.26: p.photoOnly (หน้าตารางสรุปตรวจนับ) = เลขที่ไม่มีในทะเบียนก็คืนรูปล่าสุดให้ด้วย */
  if (!item) { const ph = p.photoOnly ? lastPhoto_(serial, false) : null; return ph ? { item: null, history: [], lastPhoto: ph } : null; }
  const tx = table_('Transactions').rows.filter(t => t.serial === item.serial).map(stripRow_).reverse();
  return { item: stripRow_(item), history: tx, lastPhoto: lastPhoto_(item.serial, false) };
}
function materials_(user, p) {
  const items = table_('Items').rows;
  return table_('Materials').rows.map(m => {
    const o = stripRow_(m);
    o.inStock = items.filter(i => i.material_code === m.material_code && i.status === ITEM_STATUS.IN_STOCK).length;
    return o;
  });
}

/* ===== Dashboard หน้าแรก: คงคลังแยกประเภท × ขนาด × Batch (N/B/R) v2026-11-30.12 ===== */
function sizeLabel_(cat, desc, material) {
  const d = String(desc || '').toUpperCase().replace(/\s+/g, ' ');
  if (cat === 'TR') {
    /* เฟส: จากคำอธิบาย (1 P / 3P) ถ้าไม่มี ใช้รหัสวัสดุ 1-05-000 = 1 เฟส, 1-05-001 = 3 เฟส */
    const k = d.match(/(\d+(?:\.\d+)?)\s*KVA/), ph = d.match(/(?:^|[^0-9])([13])\s*P(?![A-Z])/);
    const m = String(material || '');
    const phase = ph ? ph[1] : m.indexOf('1-05-000') === 0 ? '1' : m.indexOf('1-05-001') === 0 ? '3' : '';
    return (phase ? phase + ' เฟส ' : 'ไม่ระบุเฟส ') + (k ? k[1] + ' kVA' : 'ไม่ระบุขนาด');
  }
  if (cat === 'CT' || cat === 'CTHV') { const r = d.match(/(\d+)\s*\/\s*5\s*A/); return r ? r[1] + '/5 A' : 'ไม่ระบุขนาด'; }
  if (cat === 'METER') {
    const ph = d.match(/(?:^|[^0-9])([13])\s*P(?![A-Z])/), w = d.match(/(?:^|[^0-9/])([234])\s*W(?![A-Z])/);
    const rt = d.match(/(\d+)\s*\(\s*(\d+)\s*\)\s*A/) || d.match(/(\d+)\s*A\b/);
    const tags = ['SMART', 'AMI', 'AMR', 'TOU', 'DEMAND'].filter(t => d.indexOf(t) >= 0);
    if (d.indexOf('(E)') >= 0 && !tags.length) tags.push('อิเล็กทรอนิกส์');
    const parts = [ph ? ph[1] + 'P' + (w ? w[1] + 'W' : '') : '', rt ? (rt[2] ? rt[1] + '(' + rt[2] + ')A' : rt[1] + 'A') : '', tags.join('/')].filter(String);
    return parts.length ? parts.join(' ') : 'ไม่ระบุ';
  }
  return String(desc || 'ไม่ระบุ').trim();
}
const sizeNum_ = l => { const m = String(l).match(/\d+(?:\.\d+)?/); return m ? +m[0] : 1e9; };
function stockBreakdown_(items, cats, mats) {
  const matDesc = {};
  mats.forEach(m => { matDesc[m.material_code] = m.description; });
  const bk = b => { const x = String(b || '').trim().toUpperCase(); return x === 'N' || x === 'B' || x === 'R' ? x : 'X'; };
  const out = {};
  cats.map(c => c.code).concat(['OTHER']).forEach(code => { out[code] = { code: code, name: (cats.find(c => c.code === code) || {}).name_th || 'อื่นๆ', total: 0, reserved: 0, batch: { N: 0, B: 0, R: 0, X: 0 }, groups: {} }; });
  items.forEach(i => {
    if (i.status !== ITEM_STATUS.IN_STOCK && i.status !== ITEM_STATUS.RESERVED) return;
    const c = out[i.category] || out.OTHER;
    if (i.status === ITEM_STATUS.RESERVED) { c.reserved++; return; }
    const b = bk(i.batch), lbl = sizeLabel_(c.code, matDesc[i.material_code] || i.description, i.material_code);
    c.total++; c.batch[b]++;
    const g = c.groups[lbl] || (c.groups[lbl] = { label: lbl, total: 0, batch: { N: 0, B: 0, R: 0, X: 0 } });
    g.total++; g.batch[b]++;
  });
  return Object.keys(out).map(k => out[k]).filter(c => c.total || c.reserved).map(c => {
    c.groups = Object.keys(c.groups).map(k => c.groups[k]).sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));   /* มากที่สุดก่อน */
    return c;
  });
}

// ===================== ใบเบิก =====================
function createRequest_(user, p) {
  const refs = ['order_no', 'petition_no', 'ca_no'].filter(k => String(p[k] || '').trim());
  if (!refs.length && !p.photo) throw new Error('ต้องระบุเลขใบสั่ง เลขคำร้อง หมายเลขผู้ใช้ไฟฟ้า หรือแนบรูปใบคำร้อง อย่างน้อย 1 อย่าง');
  const lines = (p.lines || []).filter(l => l.material_code && Number(l.qty) > 0);
  if (!lines.length) throw new Error('กรุณาเลือกพัสดุอย่างน้อย 1 รายการ');
  const mats = {};
  table_('Materials').rows.forEach(m => { mats[m.material_code] = m; });
  lines.forEach(l => { if (!mats[l.material_code]) throw new Error('ไม่พบรหัสวัสดุ ' + l.material_code); });

  return withLock_(() => {
    const prefix = 'REQ-' + today_() + '-';
    const n = table_('Requests').rows.filter(r => r.req_no.indexOf(prefix) === 0).length + 1;
    const reqNo = prefix + ('00' + n).slice(-3);
    const photoUrl = p.photo ? savePhoto_(p.photo, reqNo + '_ใบคำร้อง') : '';
    append_('Requests', {
      req_no: reqNo, created_at: now_(), requester_id: user.id, requester_name: user.name,
      order_no: p.order_no, petition_no: p.petition_no, ca_no: p.ca_no, petition_photo_url: photoUrl,
      purpose: p.purpose, status: REQ_STATUS.PENDING, note: p.note
    });
    appendMany_('RequestLines', lines.map((l, i) => ({
      req_no: reqNo, line_no: i + 1, material_code: l.material_code,
      description: mats[l.material_code].description, qty_requested: Number(l.qty), qty_approved: '', serials_issued: ''
    })));
    notify_('ใบเบิกใหม่ ' + reqNo + ' จาก ' + user.name + ' รออนุมัติ');
    return { req_no: reqNo };
  });
}
function listRequests_(user, p) {
  let rows = table_('Requests').rows;
  if (p.mine) rows = rows.filter(r => r.requester_id === user.id);
  if (p.status) rows = rows.filter(r => String(p.status).split(',').indexOf(r.status) >= 0);
  const lines = table_('RequestLines').rows;
  return rows.reverse().slice(0, 200).map(r => {
    const o = stripRow_(r);
    const ls = lines.filter(l => l.req_no === r.req_no);
    o.itemCount = ls.reduce((a, l) => a + Number(l.qty_approved || l.qty_requested || 0), 0);
    o.summary = ls.map(l => l.description + ' x' + (l.qty_approved || l.qty_requested)).join(', ');
    return o;
  });
}
function getRequest_(user, p) {
  const r = findRow_('Requests', 'req_no', p.req_no);
  if (!r) throw new Error('ไม่พบใบเบิก ' + p.req_no);
  const lines = table_('RequestLines').rows.filter(l => l.req_no === r.req_no).map(l => {
    const o = stripRow_(l);
    o.serials = l.serials_issued ? l.serials_issued.split(',') : [];
    return o;
  });
  return { request: stripRow_(r), lines: lines };
}
function approveRequest_(user, p) {
  need_(user, [ROLE.APPROVER]);
  return withLock_(() => {
    const r = findRow_('Requests', 'req_no', p.req_no);
    if (!r) throw new Error('ไม่พบใบเบิก');
    if (r.status !== REQ_STATUS.PENDING) throw new Error('ใบเบิกนี้ไม่ได้อยู่ในสถานะรออนุมัติ');
    if (r.requester_id === user.id) throw new Error('ผู้อนุมัติอนุมัติใบเบิกของตัวเองไม่ได้');
    const approve = p.decision === 'APPROVE';
    if (!approve && !String(p.note || '').trim()) throw new Error('กรุณาระบุเหตุผลที่ไม่อนุมัติ');
    if (approve) {
      table_('RequestLines').rows.filter(l => l.req_no === r.req_no).forEach(l => {
        const q = p.qtys && p.qtys[l.line_no] !== undefined ? Number(p.qtys[l.line_no]) : Number(l.qty_requested);
        if (q < 0 || q > Number(l.qty_requested)) throw new Error('จำนวนอนุมัติบรรทัด ' + l.line_no + ' ไม่ถูกต้อง');
        update_('RequestLines', l._row, { qty_approved: q });
      });
    }
    update_('Requests', r._row, {
      status: approve ? REQ_STATUS.APPROVED : REQ_STATUS.REJECTED,
      approver_id: user.id, approver_name: user.name, approved_at: now_(), approve_note: p.note || ''
    });
    notify_('ใบเบิก ' + r.req_no + (approve ? ' อนุมัติแล้ว รอจ่ายของ' : ' ไม่อนุมัติ: ' + p.note));
    return true;
  });
}
function cancelRequest_(user, p) {
  return withLock_(() => {
    const r = findRow_('Requests', 'req_no', p.req_no);
    if (!r) throw new Error('ไม่พบใบเบิก');
    if (r.requester_id !== user.id && user.role !== ROLE.APPROVER) throw new Error('ยกเลิกได้เฉพาะผู้เบิกหรือผู้อนุมัติ');
    if ([REQ_STATUS.PENDING, REQ_STATUS.APPROVED].indexOf(r.status) < 0) throw new Error('ยกเลิกใบเบิกสถานะนี้ไม่ได้');
    releaseReserved_(r.req_no);
    update_('Requests', r._row, { status: REQ_STATUS.CANCELLED, note: (r.note ? r.note + ' | ' : '') + 'ยกเลิกโดย ' + user.name });
    return true;
  });
}
function releaseReserved_(reqNo) {
  table_('Items').rows.filter(i => i.reserved_req === reqNo && i.status === ITEM_STATUS.RESERVED)
    .forEach(i => update_('Items', i._row, { status: ITEM_STATUS.IN_STOCK, reserved_req: '', updated_at: now_() }));
  table_('RequestLines').rows.filter(l => l.req_no === reqNo)
    .forEach(l => update_('RequestLines', l._row, { serials_issued: '' }));
}

// ===================== จ่ายของ (สแกน) =====================
function issueScan_(user, p) {
  need_(user, [ROLE.ISSUER, ROLE.APPROVER]);
  const serial = normSerial_(p.serial);
  return withLock_(() => {
    const r = findRow_('Requests', 'req_no', p.req_no);
    if (!r || r.status !== REQ_STATUS.APPROVED) throw new Error('ใบเบิกนี้ยังไม่พร้อมจ่าย');
    if (r.requester_id === user.id) throw new Error('ผู้จ่ายของต้องไม่ใช่ผู้เบิกคนเดียวกัน');
    const item = findRow_('Items', 'serial', serial);
    if (!item) throw new Error('ไม่พบเลขผลิตภัณฑ์ ' + serial + ' ในคลัง');
    if (item.status === ITEM_STATUS.ISSUED) throw new Error(serial + ' ถูกจ่ายออกไปแล้ว');
    if (item.status === ITEM_STATUS.RESERVED) throw new Error(serial + (item.reserved_req === r.req_no ? ' สแกนไปแล้วในใบนี้' : ' ถูกจองโดยใบเบิก ' + item.reserved_req));
    const blocked = String(config_().BLOCKED_STATUSES || '').split(',').map(s => s.trim()).filter(String);
    if (blocked.indexOf(item.user_status) >= 0) throw new Error(serial + ' สถานะ ' + item.user_status + ' ห้ามเบิก');
    const line = table_('RequestLines').rows.find(l => l.req_no === r.req_no && l.material_code === item.material_code);
    if (!line) throw new Error(serial + ' เป็นรหัสวัสดุ ' + item.material_code + ' ซึ่งไม่อยู่ในใบเบิกนี้');
    const got = line.serials_issued ? line.serials_issued.split(',') : [];
    if (got.length >= Number(line.qty_approved)) throw new Error('รายการ ' + line.description + ' ครบจำนวนแล้ว');
    got.push(item.serial);
    update_('RequestLines', line._row, { serials_issued: got.join(',') });
    update_('Items', item._row, { status: ITEM_STATUS.RESERVED, reserved_req: r.req_no, updated_at: now_() });
    lastMethod_(r.req_no, item.serial, p.method);
    return { serial: item.serial, description: item.description, line_no: line.line_no, count: got.length, of: Number(line.qty_approved) };
  });
}
function lastMethod_(reqNo, serial, method) {
  CacheService.getScriptCache().put('IM_' + reqNo + '_' + serial, method || 'type', 21600);
}
function issueUnscan_(user, p) {
  need_(user, [ROLE.ISSUER, ROLE.APPROVER]);
  const serial = normSerial_(p.serial);
  return withLock_(() => {
    const item = findRow_('Items', 'serial', serial);
    if (!item || item.reserved_req !== p.req_no) throw new Error('ชิ้นนี้ไม่ได้อยู่ในใบเบิกนี้');
    const line = table_('RequestLines').rows.find(l => l.req_no === p.req_no && l.material_code === item.material_code);
    if (line) update_('RequestLines', line._row, { serials_issued: line.serials_issued.split(',').filter(s => s !== item.serial).join(',') });
    update_('Items', item._row, { status: ITEM_STATUS.IN_STOCK, reserved_req: '', updated_at: now_() });
    return true;
  });
}
function completeIssue_(user, p) {
  need_(user, [ROLE.ISSUER, ROLE.APPROVER]);
  return withLock_(() => {
    const r = findRow_('Requests', 'req_no', p.req_no);
    if (!r || r.status !== REQ_STATUS.APPROVED) throw new Error('ใบเบิกนี้ยังไม่พร้อมจ่าย');
    const lines = table_('RequestLines').rows.filter(l => l.req_no === r.req_no);
    const short = lines.filter(l => (l.serials_issued ? l.serials_issued.split(',').length : 0) < Number(l.qty_approved));
    if (short.length && !p.allowPartial) throw new Error('ยังสแกนไม่ครบ: ' + short.map(l => l.description).join(', '));
    const photoUrl = p.photo ? savePhoto_(p.photo, r.req_no + '_หลักฐานจ่าย') : '';
    const ts = now_(), cache = CacheService.getScriptCache();
    const tx = [];
    table_('Items').rows.filter(i => i.reserved_req === r.req_no && i.status === ITEM_STATUS.RESERVED).forEach(i => {
      update_('Items', i._row, { status: ITEM_STATUS.ISSUED, updated_at: ts });
      tx.push({ tx_id: 'TX-' + Utilities.getUuid().slice(0, 8), timestamp: ts, type: 'ISSUE', serial: i.serial,
        material_code: i.material_code, ref_no: r.req_no, user_id: user.id, user_name: user.name,
        input_method: cache.get('IM_' + r.req_no + '_' + i.serial) || 'type', photo_url: photoUrl,
        note: [r.order_no && 'ใบสั่ง ' + r.order_no, r.petition_no && 'คำร้อง ' + r.petition_no, r.ca_no && 'CA ' + r.ca_no].filter(String).join(' ') });
    });
    appendMany_('Transactions', tx);
    update_('Requests', r._row, { status: REQ_STATUS.ISSUED, issuer_id: user.id, issuer_name: user.name, issued_at: ts });
    notify_('ใบเบิก ' + r.req_no + ' จ่ายของแล้ว ' + tx.length + ' ชิ้น');
    return { issued: tx.length };
  });
}
function confirmReceive_(user, p) {
  return withLock_(() => {
    const r = findRow_('Requests', 'req_no', p.req_no);
    if (!r || r.status !== REQ_STATUS.ISSUED) throw new Error('ใบเบิกนี้ยังไม่ได้จ่ายของ');
    if (r.requester_id !== user.id) throw new Error('ยืนยันรับของได้เฉพาะผู้เบิก');
    update_('Requests', r._row, { status: REQ_STATUS.CLOSED, received_at: now_() });
    return true;
  });
}

// ===================== ตรวจนับ =====================
function openCount_(user, p) {
  need_(user, [ROLE.ISSUER, ROLE.APPROVER]);
  return withLock_(() => {
    if (table_('CountSessions').rows.some(c => c.status === 'OPEN')) throw new Error('มีรอบตรวจนับที่เปิดอยู่แล้ว ปิดรอบเดิมก่อน');
    const scope = p.scope || 'ALL';
    const expected = table_('Items').rows.filter(i => inStore_(i) && (scope === 'ALL' || i.category === scope)).length;
    const id = 'CNT-' + Utilities.formatDate(new Date(), TZ, 'yyMMdd-HHmmss');
    append_('CountSessions', { count_id: id, started_at: now_(), scope: scope, status: 'OPEN', opened_by: user.name, expected: expected });
    return { count_id: id, expected: expected };
  });
}
function listCounts_() { return table_('CountSessions').rows.map(stripRow_).reverse(); }
/** ขั้นที่ 1 ของการตรวจนับ: รับเลขผลิตภัณฑ์ แล้วคืนข้อมูลจาก IQ09 + รูปครั้งล่าสุด */
function countLookup_(user, p) {
  const serial = normSerial_(p.serial);
  if (!serial) throw new Error('กรุณาระบุเลขผลิตภัณฑ์');
  const cs = p.count_id ? findRow_('CountSessions', 'count_id', p.count_id) : null;
  if (p.count_id && (!cs || cs.status !== 'OPEN')) throw new Error('รอบตรวจนับนี้ปิดแล้ว');
  const item = findRow_('Items', 'serial', serial);
  const dup = cs ? table_('CountLines').rows.find(l => l.count_id === cs.count_id && l.serial === serial) : null;
  const st = item ? table_('StatusCodes').rows.find(x => x.code === item.user_status) : null;
  let check = 'FOUND', info = 'ตรงกับข้อมูล IQ09';
  if (!item) { check = 'EXTRA'; info = 'ไม่พบเลขนี้ในข้อมูล IQ09 (บันทึกเป็นเกินบัญชีไว้ก่อนได้)'; }
  else if (!inStore_(item)) { check = 'EXTRA'; info = 'ทะเบียนระบุว่าจ่ายออกไปแล้ว'; }
  else if (cs && cs.scope !== 'ALL' && item.category !== cs.scope) { check = 'EXTRA'; info = 'อยู่นอกขอบเขตรอบนี้ (' + cs.scope + ')'; }
  return {
    serial: serial, check: check, info: info,
    item: item ? stripRow_(item) : null,
    guessCategory: item ? '' : (roundPhotoCat_(serial) || guessCategory_(serial)),
    statusMeaning: st ? st.meaning_th : '',
    alreadyCounted: dup ? { scanned_at: dup.scanned_at, scanned_by: dup.scanned_by, result: dup.result, location: dup.location || '', input_method: dup.input_method || '' } : null,
    lastPhoto: lastPhoto_(serial, false),
    /* รูปที่ถ่ายไว้แล้วในรอบเดียวกัน: บันทึกได้โดยไม่ต้องถ่ายใหม่ */
    roundPhoto: cs ? roundPhoto_(serial, cs.count_id) : null
  };
}
function roundPhotoCat_(serial) {
  ensureSheet_('ItemPhotos', PHOTO_HEADER);
  const r = table_('ItemPhotos').rows.filter(x => normSerial_(x.serial) === serial && x.category).pop();
  return r ? r.category : '';
}
function roundPhoto_(serial, countId) {
  ensureSheet_('ItemPhotos', PHOTO_HEADER);
  const rows = table_('ItemPhotos').rows.filter(r => normSerial_(r.serial) === serial && r.count_id === countId && r.file_id);
  return rows.length ? stripRow_(rows[rows.length - 1]) : null;
}
/** รูปล่าสุดของพัสดุ (คืนรูปเป็น dataURL เพื่อให้ดูได้โดยไม่ต้องแชร์ไฟล์ใน Drive) */
/** โหลดรูปทีหลัง (หน้าเว็บแสดงข้อมูลก่อน แล้วค่อยดึงรูป) เก็บแคช 6 ชม. */
function photoData_(p) {
  const id = String(p.file_id || '');
  if (!id || !table_('ItemPhotos').rows.some(r => r.file_id === id)) throw new Error('ไม่พบรูป');
  /* v2026-12-04.24: ไม่เก็บรูปในแคชแล้ว รูปละ ~200KB เบียดแคชตาราง/ล็อกอินจนถูกล้าง ระบบต้องอ่านชีตใหม่ทุกครั้งและผู้ใช้หลุดบ่อย */
  const blob = DriveApp.getFileById(id).getBlob();
  return { file_id: id, dataUrl: 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes()) };
}
function lastPhoto_(serial, withImage) {
  ensureSheet_('ItemPhotos', PHOTO_HEADER);
  const k = normSerial_(serial);
  const rows = table_('ItemPhotos').rows.filter(r => normSerial_(r.serial) === k);
  if (!rows.length) return null;
  const r = stripRow_(rows[rows.length - 1]);
  r.total = rows.length;
  if (withImage && r.file_id) {
    try {
      const blob = DriveApp.getFileById(r.file_id).getBlob();
      r.dataUrl = 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes());
    } catch (e) { r.dataUrl = ''; }
  }
  return r;
}
/** ขั้นที่ 2: บันทึกผลตรวจนับ ต้องมีรูปถ่ายเสมอ */
function countScan_(user, p) {
  const serial = normSerial_(p.serial);
  if (!p.photo && !p.reuse_photo) throw new Error('กรุณาถ่ายรูปพัสดุก่อนบันทึก');
  const place = String(p.location || '').trim().slice(0, 100);
  if (!place) throw new Error('กรุณาระบุพื้นที่จัดเก็บพัสดุ');
  /* ตรวจก่อน แล้วเขียนรูปลง Drive นอก lock (ไม่ให้คนอื่นต้องรอระหว่างอัปโหลดรูป) */
  const cs0 = findRow_('CountSessions', 'count_id', p.count_id);
  if (!cs0 || cs0.status !== 'OPEN') throw new Error('รอบตรวจนับนี้ปิดแล้ว');
  const dup0 = table_('CountLines').rows.find(l => l.count_id === cs0.count_id && l.serial === serial);
  if (dup0 && !p.overwrite) return { serial: serial, result: dup0.result, duplicate: true };
  const item0 = findRow_('Items', 'serial', serial);
  const takenAt0 = p.taken_at || now_();
  let photo, reused = null;
  if (p.photo) photo = saveCountPhoto_(p.photo, serial, item0 ? item0.category : (p.category || 'OTHER'), takenAt0);
  else {
    /* ใช้รูปเดิมได้เฉพาะรูปที่ถ่ายในรอบตรวจนับเดียวกัน คนละรอบต้องถ่ายใหม่ */
    reused = roundPhoto_(serial, cs0.count_id);
    if (!reused) throw new Error('ไม่มีรูปของรอบนี้ กรุณาถ่ายรูปพัสดุใหม่');
    photo = { id: reused.file_id, url: reused.file_url, name: reused.file_name, folder: reused.folder };
  }
  const trash = () => { if (!reused) { try { DriveApp.getFileById(photo.id).setTrashed(true); } catch (e) {} } };
  return withLock_(() => {
    const cs = findRow_('CountSessions', 'count_id', p.count_id);
    if (!cs || cs.status !== 'OPEN') { trash(); throw new Error('รอบตรวจนับนี้ปิดแล้ว'); }
    const dup = table_('CountLines').rows.find(l => l.count_id === cs.count_id && l.serial === serial);
    if (dup && !p.overwrite) { trash(); return { serial: serial, result: dup.result, duplicate: true }; }
    /* บันทึกใหม่ทับ (v2026-12-04.23): แก้แถวเดิมในที่ + ต่อท้ายผลเดิมลง CountLinesArchive
     * เดิมเขียน CountLines ใหม่ทั้งชีต + อ่าน Archive ทั้งชีตทุกครั้ง ทำให้ทุกคนต้องรอ lock และแคชถูกล้าง */
    const dupOld = dup ? (rawValues_('CountLines')[dup._row - 1] || []).slice() : null;
    const item = findRow_('Items', 'serial', serial);
    let result = 'FOUND', info = '';
    if (!item) { result = 'EXTRA'; info = 'ไม่มีในทะเบียน'; }
    else if (!inStore_(item)) { result = 'EXTRA'; info = 'ทะเบียนระบุว่าจ่ายออกแล้ว'; }
    else if (cs.scope !== 'ALL' && item.category !== cs.scope) { result = 'EXTRA'; info = 'นอกขอบเขตรอบนี้'; }
    const category = item ? item.category : (p.category || 'OTHER');
    const takenAt = takenAt0;
    const loc = p.lat !== undefined && p.lat !== null && p.lat !== '' ? { lat: p.lat, lng: p.lng, acc: p.acc } : null;
    ensureSheet_('ItemPhotos', PHOTO_HEADER);
    ensureHeaders_('ItemPhotos', ['location']);
    if (!reused) append_('ItemPhotos', { serial: serial, category: category, count_id: cs.count_id, taken_at: takenAt,
      latitude: loc ? loc.lat : '', longitude: loc ? loc.lng : '', accuracy_m: loc ? loc.acc : '',
      file_name: photo.name, file_id: photo.id, file_url: photo.url, folder: photo.folder, taken_by: user.name, location: place });
    ensureHeaders_('CountLines', ['photo_url', 'latitude', 'longitude', 'location']);
    const line = { count_id: cs.count_id, serial: serial, result: result, scanned_at: takenAt, location: place,
      scanned_by: user.name, input_method: p.method || 'type', condition: p.condition || '',
      note: [info, reused ? 'ใช้รูปเดิมของรอบนี้ (' + reused.taken_at + ')' : (loc ? '' : 'ไม่ได้รับพิกัด')].filter(String).join(' | '),
      photo_url: photo.url, latitude: loc ? loc.lat : (reused ? reused.latitude : ''), longitude: loc ? loc.lng : (reused ? reused.longitude : '') };
    if (dup) {
      archiveAppend_(headerOf_('CountLines'), [dupOld], user, 'บันทึกใหม่ทับผลเดิม');   /* เก็บผลเดิมก่อน แล้วค่อยแก้แถว */
      update_('CountLines', dup._row, line);
    } else append_('CountLines', line);
    return { serial: serial, result: result, info: info, description: item ? item.description : '', file_name: photo.name };
  });
}
function countSummary_(user, p) {
  const cs = findRow_('CountSessions', 'count_id', p.count_id);
  if (!cs) throw new Error('ไม่พบรอบตรวจนับ');
  const lines = table_('CountLines').rows.filter(l => l.count_id === cs.count_id);
  /* เทียบผลที่ตรวจนับไว้กับ IQ09 ปัจจุบันทุกครั้ง (นำเข้า IQ09 ใหม่แล้วผลจะปรับตามเอง ไม่ต้องนับใหม่) */
  const scanned = classifyCountLines_(cs, lines);
  const found = {}, scanBy = {};
  scanned.filter(l => l.result === 'FOUND').forEach(l => { found[l.serial] = true; scanBy[normSerial_(l.serial)] = l; });
  const expectedItems = table_('Items').rows.filter(i => inStore_(i) && (cs.scope === 'ALL' || i.category === cs.scope));
  const missing = expectedItems.filter(i => !found[normSerial_(i.serial)]);
  const extraLines = scanned.filter(l => l.result === 'EXTRA');
  // ---- สรุปแยกตามประเภทอุปกรณ์ ----
  const itemCat = {};
  table_('Items').rows.forEach(i => { itemCat[normSerial_(i.serial)] = i.category; });
  const photoCat = {};
  if (extraLines.length) { ensureSheet_('ItemPhotos', PHOTO_HEADER); table_('ItemPhotos').rows.forEach(r => { if (r.category) photoCat[normSerial_(r.serial)] = r.category; }); }
  extraLines.forEach(l => { const k = normSerial_(l.serial); l.category = itemCat[k] || photoCat[k] || guessCategory_(k); });
  const cats = {};
  const bucket = c => cats[c] || (cats[c] = { category: c, expected: 0, found: 0, missing: 0, extra: 0 });
  expectedItems.forEach(i => { const b = bucket(i.category || 'OTHER'); b.expected++; if (found[normSerial_(i.serial)]) b.found++; else b.missing++; });
  extraLines.forEach(l => { bucket(l.category).extra++; });
  const pct = (n, d) => d ? Math.round(n / d * 1000) / 10 : null;
  const byCategory = Object.keys(cats).map(k => cats[k]).map(b => Object.assign(b, {
    foundPct: pct(b.found, b.expected), missingPct: pct(b.missing, b.expected), extraPct: pct(b.extra, b.expected)
  })).sort((a, b) => b.expected - a.expected || b.extra - a.extra);
  return {
    session: stripRow_(cs),
    expected: expectedItems.length,
    found: Object.keys(found).length,
    missing: missing.length,
    extra: extraLines.length,
    byCategory: byCategory,
    missingList: missing.map(i => ({ serial: i.serial, category: i.category || 'OTHER', material_code: i.material_code, description: i.description, batch: i.batch || '' })),
    /* รายการที่พบ (ตามบัญชี) ใช้กรองตามเลขผลิตภัณฑ์และ export จากตัวเลขในตารางสรุป */
    foundList: expectedItems.filter(i => found[normSerial_(i.serial)]).map(i => {
      const l = scanBy[normSerial_(i.serial)] || {};
      return { serial: i.serial, category: i.category || 'OTHER', material_code: i.material_code, description: i.description, batch: i.batch || '',
        location: l.location || '', scanned_at: l.scanned_at || '', scanned_by: l.scanned_by || '', input_method: l.input_method || '', note: l.note || '' };
    }),
    /* พื้นที่จัดเก็บที่เคยกรอก (ใช้เป็นตัวเลือกแนะนำ) ล่าสุดก่อน */
    locations: countLocations_(),
    extraList: extraLines,
    recent: scanned.slice(-20).reverse()
  };
}
function countLocations_() {
  const seen = {}, out = [];
  const rows = table_('CountLines').rows;
  for (let k = rows.length - 1; k >= 0 && out.length < 100; k--) {
    const v = String(rows[k].location || '').trim();
    if (v && !seen[v]) { seen[v] = true; out.push(v); }
  }
  return out;
}
/** เหตุผลที่ระบบใส่ไว้ใน note ตอนสแกน (ตัดออกแล้วใส่เหตุผลล่าสุดแทน) */
const COUNT_REASONS = ['ไม่มีในทะเบียน', 'ทะเบียนระบุว่าจ่ายออกแล้ว', 'นอกขอบเขตรอบนี้', 'ไม่อยู่ใน IQ09 ล่าสุด'];
/** จัดผลของรายการที่สแกน/นำเข้าแล้วใหม่ เทียบกับ Items ปัจจุบัน (ไม่รวมแถว MISSING ที่ระบบเติมตอนปิดรอบ)
 *  คืน array ของแถว (ไม่มี _row) พร้อม result/info ล่าสุด และ prev_result = ผลตอนบันทึก */
function classifyCountLines_(cs, lines, items) {
  const byS = {};
  (items || table_('Items').rows).forEach(i => { byS[normSerial_(i.serial)] = i; });
  return lines.filter(l => l.result !== 'MISSING').map(l => {
    const o = stripRow_(l), k = normSerial_(o.serial), item = byS[k];
    let info = '';
    if (!item) info = 'ไม่มีในทะเบียน';
    else if (item.status === ITEM_STATUS.NOT_IN_SAP) info = 'ไม่อยู่ใน IQ09 ล่าสุด';
    else if (!inStore_(item)) info = 'ทะเบียนระบุว่าจ่ายออกแล้ว';
    else if (cs.scope !== 'ALL' && item.category !== cs.scope) info = 'นอกขอบเขตรอบนี้';
    o.prev_result = o.result;
    o.result = info ? 'EXTRA' : 'FOUND';
    o.info = info;
    o.note = [info].concat(String(o.note || '').split(' | ').filter(x => x && COUNT_REASONS.indexOf(x) < 0)).filter(String).join(' | ');
    if (item) o.description = item.description;
    return o;
  });
}
/** เขียนผลที่จัดใหม่กลับลงคอลัมน์ result/note ของ CountLines (ใช้หลังนำเข้า IQ09 และตอนปิดรอบ) คืนจำนวนที่เปลี่ยน */
function syncCountLines_(cs, items) {
  const t = table_('CountLines');
  const mine = t.rows.filter(l => l.count_id === cs.count_id && l.result !== 'MISSING');
  if (!mine.length) return { toFound: 0, toExtra: 0 };
  const fresh = classifyCountLines_(cs, mine, items);
  const rCol = t.header.indexOf('result') + 1, nCol = t.header.indexOf('note') + 1;
  const stat = { toFound: 0, toExtra: 0 };
  const last = t.sheet.getLastRow();
  const rRng = t.sheet.getRange(2, rCol, last - 1, 1), nRng = t.sheet.getRange(2, nCol, last - 1, 1);
  const rv = rRng.getDisplayValues(), nv = nRng.getDisplayValues();
  fresh.forEach((f, k) => {
    const row = mine[k]._row - 2;
    if (rv[row][0] !== f.result) { if (f.result === 'FOUND') stat.toFound++; else stat.toExtra++; }
    rv[row][0] = f.result; nv[row][0] = f.note;
  });
  if (stat.toFound || stat.toExtra) {
    rRng.setNumberFormat('@').setValues(rv);
    nRng.setNumberFormat('@').setValues(nv);
    bump_('CountLines');
  }
  return stat;
}
/** ย้ายแถว CountLines ของรอบนี้ที่ pred(serial) เป็นจริง ไปเก็บสำรองที่ CountLinesArchive แล้วลบออกจาก CountLines
 *  (เขียนแถวที่เหลือกลับทั้งชีตครั้งเดียว เร็วกว่าลบทีละแถว) ต้องเรียกภายใน withLock_ */
function archiveCountLines_(countId, pred, user, label) {
  const sheet = sh_('CountLines');
  const all = sheet.getDataRange().getDisplayValues();
  const head = all[0], ci = head.indexOf('count_id'), si = head.indexOf('serial');
  const keep = [], drop = [];
  all.slice(1).forEach(r => { (r[ci] === countId && r[si] !== '' && pred(normSerial_(r[si])) ? drop : keep).push(r); });
  if (!drop.length) return { cleared: 0, at: now_() };
  const a = archiveAppend_(head, drop, user, label), ts = a.ts;
  SpreadsheetApp.flush();
  if (a.sheet.getLastRow() < a.at + drop.length - 1) throw new Error('เก็บสำรองไม่สำเร็จ ยังไม่ได้ลบข้อมูล');
  const n = all.length - 1;
  if (keep.length) sheet.getRange(2, 1, keep.length, head.length).setNumberFormat('@').setValues(keep);
  if (n > keep.length) sheet.getRange(2 + keep.length, 1, n - keep.length, head.length).clearContent();
  bump_('CountLines');
  return { cleared: drop.length, at: ts };
}
/** ต่อท้ายแถว CountLines (array ตามลำดับ head) ลงชีต CountLinesArchive
 *  อ่านเฉพาะแถวหัวตารางของ Archive (ไม่อ่านทั้งชีต ซึ่งโตขึ้นเรื่อยๆ) v2026-12-04.23 */
function archiveAppend_(head, rows, user, label) {
  const archHead = head.concat(['archived_at', 'archived_by']);
  ensureSheet_('CountLinesArchive', archHead);
  const arch = sh_('CountLinesArchive');
  let ah = arch.getRange(1, 1, 1, Math.max(1, arch.getLastColumn())).getDisplayValues()[0];
  while (ah.length && ah[ah.length - 1] === '') ah.pop();
  const add = archHead.filter(c => c && ah.indexOf(c) < 0);
  if (add.length) { arch.getRange(1, ah.length + 1, 1, add.length).setValues([add]).setFontWeight('bold'); ah = ah.concat(add); }
  const ts = now_(), at = arch.getLastRow() + 1, by = user.name + ' (' + label + ')';
  arch.getRange(at, 1, rows.length, ah.length).setNumberFormat('@').setValues(rows.map(r => {
    const o = {}; head.forEach((h, j) => { o[h] = r[j]; }); o.archived_at = ts; o.archived_by = by;
    return ah.map(h => o[h] === undefined || o[h] === null ? '' : String(o[h]));
  }));
  bump_('CountLinesArchive');
  return { sheet: arch, at: at, ts: ts };
}
/** รายการสำหรับแนะนำตอนพิมพ์เลขผลิตภัณฑ์ในรอบตรวจนับ: ของตามบัญชีของรอบ + ที่บันทึกแล้ว
 *  แต่ละแถว [serial, material_code, category, description, batch, ผล (FOUND/EXTRA/''), location, brand] */
function countCandidates_(user, p) {
  const cs = findRow_('CountSessions', 'count_id', p.count_id);
  if (!cs) throw new Error('ไม่พบรอบตรวจนับ');
  const done = {};
  table_('CountLines').rows.forEach(l => { if (l.count_id === cs.count_id && l.result !== 'MISSING') done[normSerial_(l.serial)] = l; });
  const out = [], seen = {};
  table_('Items').rows.forEach(i => {
    const k = normSerial_(i.serial);
    const l = done[k];
    if (!l && !(inStore_(i) && (cs.scope === 'ALL' || i.category === cs.scope))) return;
    seen[k] = true;
    out.push([i.serial, i.material_code, i.category, i.description, i.batch || '', l ? l.result : '', l ? (l.location || '') : '', i.brand || '']);
  });
  Object.keys(done).forEach(k => { if (!seen[k]) { const l = done[k]; out.push([l.serial, '', guessCategory_(k), 'ไม่มีในทะเบียน IQ09', '', l.result, l.location || '', '']); } });
  return out;
}
/** ล้างผลตรวจนับของประเภทเดียวในรอบที่เปิดอยู่ (ผู้อนุมัติ) เพื่อสแกนใหม่
 *  แถวที่ล้างจะย้ายไปเก็บที่ชีต CountLinesArchive ก่อนเสมอ (กู้คืนได้) รูปใน Drive และ ItemPhotos ไม่ถูกลบ
 *  p.commit ไม่ใส่ = ดูจำนวนก่อน */
function countClearCategory_(user, p) {
  need_(user, [ROLE.APPROVER]);
  const cat = String(p.category || '').trim();
  if (!cat) throw new Error('กรุณาเลือกประเภทอุปกรณ์');
  const run = () => {
    const cs = findRow_('CountSessions', 'count_id', p.count_id);
    if (!cs || cs.status !== 'OPEN') throw new Error('ล้างได้เฉพาะรอบตรวจนับที่เปิดอยู่');
    const itemCat = {};
    table_('Items').rows.forEach(i => { itemCat[normSerial_(i.serial)] = i.category; });
    const photoCat = {};
    ensureSheet_('ItemPhotos', PHOTO_HEADER);
    table_('ItemPhotos').rows.forEach(r => { if (r.category) photoCat[normSerial_(r.serial)] = r.category; });
    const catOf = serial => { const k = normSerial_(serial); return itemCat[k] || photoCat[k] || guessCategory_(k); };
    const by = { FOUND: 0, EXTRA: 0 };
    let rows = 0;
    table_('CountLines').rows.forEach(l => { if (l.count_id === cs.count_id && l.serial !== '' && catOf(l.serial) === cat) { rows++; by[l.result] = (by[l.result] || 0) + 1; } });
    const out = { count_id: cs.count_id, category: cat, rows: rows, found: by.FOUND || 0, extra: by.EXTRA || 0 };
    if (!p.commit || !rows) return out;
    const label = 'ล้างผลตรวจนับ ' + ((table_('Categories').rows.find(c => c.code === cat) || {}).name_th || cat);
    const r = archiveCountLines_(cs.count_id, serial => catOf(serial) === cat, user, label);
    out.cleared = r.cleared; out.archived_at = r.at;
    return out;
  };
  return p.commit ? withLock_(run) : run();
}
/** เดาประเภทจากรูปแบบเลข สำหรับเลขที่ไม่มีในทะเบียน (หม้อแปลง TR99-999999, โมเด็ม AA99999999) */
function guessCategory_(serial) {
  if (/^TR\d{2}-\d{6}$/.test(serial)) return 'TR';
  if (/^[A-Z]{2}\d{8}$/.test(serial)) return 'MODEM';
  return 'UNKNOWN';
}
function closeCount_(user, p) {
  need_(user, [ROLE.APPROVER]);
  const s = countSummary_(user, p);
  return withLock_(() => {
    const cs = findRow_('CountSessions', 'count_id', p.count_id);
    const ts = now_();
    syncCountLines_(cs);
    const foundSet = {};
    classifyCountLines_(cs, table_('CountLines').rows.filter(l => l.count_id === cs.count_id)).filter(l => l.result === 'FOUND').forEach(l => { foundSet[l.serial] = true; });
    /* เขียนคอลัมน์ last_count_date ครั้งเดียวทั้งคอลัมน์ (เดิมเขียนทีละแถว ช้ามาก) */
    const it = table_('Items'), col = it.header.indexOf('last_count_date');
    if (col >= 0 && it.rows.length) {
      const last = it.sheet.getLastRow(), rng = it.sheet.getRange(2, col + 1, last - 1, 1);
      const vals = rng.getDisplayValues(), keyCol = it.header.indexOf('serial');
      const serials = it.sheet.getRange(2, keyCol + 1, last - 1, 1).getDisplayValues();
      serials.forEach((r, k) => { if (foundSet[normSerial_(r[0])]) vals[k][0] = ts.slice(0, 10); });
      rng.setNumberFormat('@').setValues(vals);
      bump_('Items');
    }
    appendMany_('CountLines', s.missingList.map(m => ({ count_id: cs.count_id, serial: m.serial, result: 'MISSING', scanned_at: ts, scanned_by: 'system', note: 'ไม่พบตอนปิดรอบ' })));
    update_('CountSessions', cs._row, { status: 'CLOSED', closed_by: user.name, closed_at: ts,
      found: s.found, missing: s.missing, extra: s.extra, note: p.note || '' });
    return s;
  });
}

/** นำเข้าเลขผลิตภัณฑ์หลายรายการจากไฟล์ (.txt / .csv / Excel) โดยไม่ต้องแนบรูป
 *  เฉพาะผู้อนุมัติ บทบาทอื่นต้องใช้ countScan_ ที่บังคับแนบรูปทุกรายการ
 *  p = { count_id, serials: [...], file_name, commit: true|false } (commit=false คือดูตัวอย่างก่อนบันทึก) */
const COUNT_IMPORT_MAX = 5000;
function countImport_(user, p) {
  need_(user, [ROLE.APPROVER]);
  const raw = Array.isArray(p.serials) ? p.serials : [];
  if (!raw.length) throw new Error('ไม่พบเลขผลิตภัณฑ์ในไฟล์');
  if (raw.length > COUNT_IMPORT_MAX) throw new Error('นำเข้าได้ครั้งละไม่เกิน ' + COUNT_IMPORT_MAX + ' รายการ');
  const place = String(p.location || '').trim().slice(0, 100);
  if (p.commit && !place) throw new Error('กรุณาระบุพื้นที่จัดเก็บพัสดุ');
  const run = () => {
    const cs = findRow_('CountSessions', 'count_id', p.count_id);
    if (!cs || cs.status !== 'OPEN') throw new Error('รอบตรวจนับนี้ปิดแล้ว');
    const counted = {};
    table_('CountLines').rows.forEach(l => { if (l.count_id === cs.count_id) counted[normSerial_(l.serial)] = l; });
    const items = {};
    table_('Items').rows.forEach(i => { items[normSerial_(i.serial)] = i; });
    const seen = {}, out = { found: [], extra: [], already: [], replaced: [], duplicateInFile: 0 };
    raw.forEach(v => {
      const serial = normSerial_(v);
      if (!serial) return;
      if (seen[serial]) { out.duplicateInFile++; return; }
      seen[serial] = true;
      if (counted[serial] && !p.overwrite) { out.already.push({ serial: serial, location: counted[serial].location || '', scanned_at: counted[serial].scanned_at || '', scanned_by: counted[serial].scanned_by || '' }); return; }
      if (counted[serial]) out.replaced.push(serial);
      const item = items[serial];
      let info = '';
      if (!item) info = 'ไม่มีในทะเบียน';
      else if (!inStore_(item)) info = 'ทะเบียนระบุว่าจ่ายออกแล้ว';
      else if (cs.scope !== 'ALL' && item.category !== cs.scope) info = 'นอกขอบเขตรอบนี้';
      const row = { serial: serial, description: item ? item.description : '', info: info };
      (info ? out.extra : out.found).push(row);
    });
    const summary = { total: Object.keys(seen).length, found: out.found.length, extra: out.extra.length,
      already: out.already.length, replaced: out.replaced.length, duplicateInFile: out.duplicateInFile,
      foundList: out.found.slice(0, 300), extraList: out.extra.slice(0, 300), alreadyList: out.already.slice(0, 300) };
    if (!p.commit) return summary;
    if (out.replaced.length) { const rp = {}; out.replaced.forEach(k => { rp[k] = true; }); archiveCountLines_(cs.count_id, k => !!rp[k], user, 'นำเข้าไฟล์ทับผลเดิม'); }
    const ts = now_();
    const src = 'นำเข้าจากไฟล์' + (p.file_name ? ' ' + String(p.file_name).slice(0, 80) : '') + ' (ไม่แนบรูป โดยผู้อนุมัติ)';
    ensureHeaders_('CountLines', ['photo_url', 'latitude', 'longitude', 'location']);
    appendMany_('CountLines', out.found.concat(out.extra).map(r => ({ count_id: cs.count_id, serial: r.serial,
      result: r.info ? 'EXTRA' : 'FOUND', scanned_at: ts, location: place, scanned_by: user.name, input_method: 'file',
      condition: '', note: [r.info, src].filter(String).join(' | ') })));
    summary.saved = out.found.length + out.extra.length;
    return summary;
  };
  return p.commit ? withLock_(run) : run();
}

// ===================== นำเข้า IQ09 =====================
/** rows = array ของ object ที่หัวคอลัมน์เป็นภาษาไทยตาม IQ09 (อ่านจาก Excel ฝั่งหน้าเว็บด้วย SheetJS) */
const IQ09_MAP = {
  'เลขที่ผลิตภัณฑ์': 'serial', 'วัสดุ': 'material_code', 'คำอธิบาย': 'description', 'ชื่อผลิตภัณฑ์': 'brand',
  'เลข-ผู้ผลิต': 'mfr_serial', 'แบทช์': 'batch', 'ประเภทสต็อค': 'stock_type', 'สถานะผู้ใช้': 'user_status',
  'เหตุผลกิจกรรม': 'activity_reason', 'วันที่ถอดออก': 'removed_date', 'วันที่ติดตั้ง': 'installed_date',
  'สินทรัพย์': 'asset_no', 'ที่เก็บสินค้า': 'storage_loc', 'สถานะระบบ': 'sap_status'
};
const SAP_FIELDS = ['material_code', 'description', 'brand', 'mfr_serial', 'batch', 'stock_type', 'user_status', 'activity_reason', 'removed_date', 'installed_date', 'asset_no', 'storage_loc', 'sap_status'];
function mapIq09_(rows) {
  if (!rows || !rows.length) throw new Error('ไฟล์ไม่มีข้อมูล');
  if (!('เลขที่ผลิตภัณฑ์' in rows[0]) || !('วัสดุ' in rows[0])) throw new Error('ไม่ใช่ไฟล์ IQ09 (ไม่พบคอลัมน์ เลขที่ผลิตภัณฑ์/วัสดุ)');
  return rows.map(r => {
    const o = {};
    Object.keys(IQ09_MAP).forEach(k => { o[IQ09_MAP[k]] = r[k] === undefined || r[k] === null ? '' : String(r[k]).trim(); });
    o.serial = normSerial_(o.serial);
    return o;
  }).filter(o => o.serial);
}
/** ประเภทจากรหัสวัสดุ (+ คำอธิบาย ถ้าประเภทนั้นกำหนด desc_regex เช่น CT แรงสูง = มี 22 kV) */
function catOf_(material, cats, desc) {
  material = String(material || ''); desc = String(desc || '');
  const pre = c => String(c.material_prefixes || '').split(',').some(px => px.trim() && material.indexOf(px.trim()) === 0);
  const withRe = cats.filter(c => String(c.desc_regex || '').trim()), plain = cats.filter(c => !String(c.desc_regex || '').trim());
  let c = withRe.find(c => { if (!pre(c)) return false; try { return new RegExp(String(c.desc_regex).trim(), 'i').test(desc); } catch (e) { return false; } });
  if (!c) c = plain.find(pre);
  return c ? c.code : 'OTHER';
}
/* ===== แยก CT แรงต่ำ / CT แรงสูง (v2026-11-30.9) — รันอัตโนมัติครั้งเดียว =====
 * CT แรงสูง (CTHV) = รายละเอียดอุปกรณ์มี "22 kV", CT แรงต่ำ (CT) = ไม่มี */
const CT_HV_REGEX = '22\\s*KV';
function ensureCtSplit_() {
  if (config_().CT_SPLIT_DONE) return;
  withLock_(() => {
    if (config_().CT_SPLIT_DONE) return;
    ensureHeaders_('Categories', ['desc_regex']);
    const cats = table_('Categories'), ct = cats.rows.find(c => c.code === 'CT');
    if (!ct) { setConfig_('CT_SPLIT_DONE', now_() + ' (ไม่มีประเภท CT)'); return; }
    if (ct.name_th === 'CT') update_('Categories', ct._row, { name_th: 'CT แรงต่ำ' });
    if (!cats.rows.some(c => c.code === 'CTHV')) {
      append_('Categories', { code: 'CTHV', name_th: 'CT แรงสูง', material_prefixes: ct.material_prefixes, serial_regex: ct.serial_regex,
        example: ct.example, hint_th: ct.hint_th, camera_scan: ct.camera_scan, desc_regex: CT_HV_REGEX });
    }
    const n = reclassCt_();
    setConfig_('CT_SPLIT_DONE', now_() + ' (ย้ายเป็น CT แรงสูง ' + n + ' ชิ้น)');
    console.log('แยก CT แล้ว: CT แรงสูง ' + n + ' ชิ้น');
  });
}
/** จัดประเภท CT ใหม่ใน Items และ Materials ตามคำอธิบาย คืนจำนวนชิ้นที่เป็น CT แรงสูง */
function reclassCt_() {
  const cats = table_('Categories').rows;
  let hv = 0;
  ['Items', 'Materials'].forEach(name => {
    const t = table_(name), h = t.header, cc = h.indexOf('category'), mc = h.indexOf('material_code'), dc = h.indexOf('description');
    if (cc < 0 || mc < 0 || !t.rows.length) return;
    const s = t.sheet, last = s.getLastRow();
    const data = s.getRange(2, 1, last - 1, h.length).getDisplayValues();
    let changed = false;
    data.forEach(row => {
      if (row[cc] !== 'CT' && row[cc] !== 'CTHV') return;
      const c = catOf_(row[mc], cats, dc >= 0 ? row[dc] : '');
      if (c === 'CTHV' && name === 'Items') hv++;
      if (c !== row[cc]) { row[cc] = c; changed = true; }
    });
    if (changed) { s.getRange(2, cc + 1, data.length, 1).setNumberFormat('@').setValues(data.map(r => [r[cc]])); bump_(name); }
  });
  return hv;
}
function diffImport_(rows) {
  const incoming = mapIq09_(rows);
  const items = table_('Items').rows;
  const byS = {};
  items.forEach(i => { byS[i.serial] = i; });
  const inc = {};
  incoming.forEach(r => { inc[r.serial] = r; });
  const added = incoming.filter(r => !byS[r.serial]);
  const changed = incoming.filter(r => byS[r.serial] && SAP_FIELDS.some(f => String(byS[r.serial][f]) !== r[f]));
  const missing = items.filter(i => i.status === ITEM_STATUS.IN_STOCK && !inc[i.serial] && i.source !== 'MANUAL'); /* อุปกรณ์ที่ลงทะเบียนเอง ไม่อยู่ใน IQ09 อยู่แล้ว */
  const back = items.filter(i => i.status === ITEM_STATUS.NOT_IN_SAP && inc[i.serial]);
  const issuedButInSap = items.filter(i => i.status === ITEM_STATUS.ISSUED && inc[i.serial]);
  return { incoming: incoming, added: added, changed: changed, missing: missing, back: back, issuedButInSap: issuedButInSap, byS: byS };
}
/** ผลกระทบต่อรอบตรวจนับที่เปิดอยู่ ถ้านำเข้า IQ09 นี้ (คำนวณจาก Items จำลองหลังนำเข้า) */
function countImpact_(d) {
  const cs = table_('CountSessions').rows.find(c => c.status === 'OPEN');
  if (!cs) return null;
  const cats = table_('Categories').rows;
  const gone = {}, back = {}, chg = {};
  d.missing.forEach(r => { gone[r.serial] = true; });
  d.back.forEach(r => { back[r.serial] = true; });
  d.changed.forEach(r => { chg[r.serial] = r; });
  const sim = table_('Items').rows.map(i => {
    const o = Object.assign({}, i), r = chg[i.serial];
    if (gone[i.serial]) o.status = ITEM_STATUS.NOT_IN_SAP;
    if (back[i.serial]) o.status = ITEM_STATUS.IN_STOCK;
    if (r) { Object.assign(o, r); o.category = catOf_(r.material_code, cats, r.description); }
    return o;
  }).concat(d.added.map(r => Object.assign({}, r, { category: catOf_(r.material_code, cats, r.description), status: ITEM_STATUS.IN_STOCK })));
  const lines = table_('CountLines').rows.filter(l => l.count_id === cs.count_id);
  const before = classifyCountLines_(cs, lines), after = classifyCountLines_(cs, lines, sim);
  let toFound = 0, toExtra = 0;
  after.forEach((a, k) => { if (a.result !== before[k].result) { if (a.result === 'FOUND') toFound++; else toExtra++; } });
  const found = {};
  after.filter(a => a.result === 'FOUND').forEach(a => { found[a.serial] = true; });
  const expItems = sim.filter(i => inStore_(i) && (cs.scope === 'ALL' || i.category === cs.scope));
  return { count_id: cs.count_id, counted: after.length, toFound: toFound, toExtra: toExtra,
    expected: expItems.length, found: Object.keys(found).length, missing: expItems.filter(i => !found[normSerial_(i.serial)]).length,
    extra: after.filter(a => a.result === 'EXTRA').length };
}
function previewImport_(user, p) {
  need_(user, [ROLE.ISSUER, ROLE.APPROVER]);
  const d = diffImport_(p.rows);
  const pick = a => a.slice(0, 100).map(x => ({ serial: x.serial, material_code: x.material_code, description: x.description, user_status: x.user_status }));
  return { openCount: countImpact_(d), back: d.back.length, total: d.incoming.length, added: d.added.length, changed: d.changed.length, missing: d.missing.length,
    issuedButInSap: d.issuedButInSap.length,
    addedList: pick(d.added), changedList: pick(d.changed), missingList: pick(d.missing), issuedButInSapList: pick(d.issuedButInSap) };
}
function commitImport_(user, p) {
  need_(user, [ROLE.ISSUER, ROLE.APPROVER]);
  return withLock_(() => {
    const d = diffImport_(p.rows);
    const cats = table_('Categories').rows;
    const id = 'IMP-' + Utilities.formatDate(new Date(), TZ, 'yyyyMMdd-HHmm');
    const ts = now_();
    // อัปเดตแถวที่เปลี่ยน (เขียนทั้งชีตครั้งเดียวเพื่อความเร็ว)
    const s = sh_('Items'), h = headerOf_('Items');
    const impact = countImpact_(d);
    if ((d.changed.length || d.missing.length || d.back.length) && s.getLastRow() > 1) {
      const data = s.getRange(2, 1, s.getLastRow() - 1, h.length).getDisplayValues();
      const sIdx = h.indexOf('serial'), stIdx = h.indexOf('status');
      const chg = {}, gone = {}, back = {};
      d.changed.forEach(r => { chg[r.serial] = r; });
      d.missing.forEach(r => { gone[r.serial] = true; });
      d.back.forEach(r => { back[r.serial] = true; });
      data.forEach(row => {
        const k = row[sIdx], r = chg[k];
        /* ของคงคลังที่ไม่อยู่ใน IQ09 ใหม่ → ไม่นับเป็นของตามบัญชีแล้ว, กลับมาอยู่ใน IQ09 → คงคลังอีกครั้ง */
        if (gone[k]) { row[stIdx] = ITEM_STATUS.NOT_IN_SAP; row[h.indexOf('last_import_id')] = id; row[h.indexOf('updated_at')] = ts; }
        if (back[k]) { row[stIdx] = ITEM_STATUS.IN_STOCK; row[h.indexOf('last_import_id')] = id; row[h.indexOf('updated_at')] = ts; }
        if (!r) return;
        SAP_FIELDS.forEach(f => { row[h.indexOf(f)] = r[f]; });
        row[h.indexOf('category')] = catOf_(r.material_code, cats, r.description);
        row[h.indexOf('last_import_id')] = id;
        row[h.indexOf('updated_at')] = ts;
      });
      s.getRange(2, 1, data.length, h.length).setNumberFormat('@').setValues(data);
      bump_('Items');
    }
    appendMany_('Items', d.added.map(r => Object.assign({}, r, {
      category: catOf_(r.material_code, cats, r.description), status: ITEM_STATUS.IN_STOCK, last_import_id: id, updated_at: ts })));
    // รหัสวัสดุใหม่
    const mats = {};
    table_('Materials').rows.forEach(m => { mats[m.material_code] = true; });
    const newMats = {};
    d.added.forEach(r => { if (!mats[r.material_code]) newMats[r.material_code] = r.description; });
    appendMany_('Materials', Object.keys(newMats).map(k => ({ material_code: k, description: newMats[k], category: catOf_(k, cats, newMats[k]), min_stock: '' })));
    appendMany_('Transactions', d.added.map(r => ({ tx_id: 'TX-' + Utilities.getUuid().slice(0, 8), timestamp: ts, type: 'IMPORT',
      serial: r.serial, material_code: r.material_code, ref_no: id, user_id: user.id, user_name: user.name, input_method: 'file' })));
    let fileId = '';
    if (p.fileBase64) fileId = saveFile_(p.fileBase64, p.fileName || (id + '.xlsx'), 'IMPORT_FOLDER_ID', 'ไฟล์ IQ09 ที่นำเข้า');
    append_('Imports', { import_id: id, imported_at: ts, file_name: p.fileName, file_id: fileId, imported_by: user.name,
      total_rows: d.incoming.length, new_items: d.added.length, missing_items: d.missing.length, changed_items: d.changed.length,
      note: d.issuedButInSap.length ? ('จ่ายแล้วแต่ SAP ยังคงคลัง ' + d.issuedButInSap.length + ' ชิ้น (รอตัดใน SAP)') : '' });
    /* รอบตรวจนับที่เปิดอยู่: ผลที่นับไว้คงเดิม แต่จัด พบ/เกินบัญชี ใหม่เทียบกับ IQ09 ใหม่ */
    const open = table_('CountSessions').rows.filter(c => c.status === 'OPEN');
    open.forEach(c => {
      const st = syncCountLines_(c);
      if (impact) { impact.toFound = st.toFound; impact.toExtra = st.toExtra; }
      const exp = table_('Items').rows.filter(i => inStore_(i) && (c.scope === 'ALL' || i.category === c.scope)).length;
      update_('CountSessions', c._row, { expected: exp });
    });
    return { import_id: id, added: d.added.length, changed: d.changed.length, missing: d.missing.length, back: d.back.length,
      issuedButInSap: d.issuedButInSap.length, openCount: impact };
  });
}

// ===================== ผู้ใช้ =====================
function listUsers_(user) {
  need_(user, [ROLE.APPROVER]);
  const r = reg_();
  return table_('Users').rows.map(u => {
    const o = stripRow_(u), f = regFind_(r, u.emp_id);
    o.email = f ? getEmail_(r, f) : (u.email || '');
    return o;
  });
}
function setUser_(user, p) {
  need_(user, [ROLE.APPROVER]);
  if ([ROLE.APPROVER, ROLE.ISSUER, ROLE.REQUESTER].indexOf(p.role) < 0) throw new Error('บทบาทไม่ถูกต้อง');
  return withLock_(() => {
    const r = findRow_('Users', 'emp_id', p.emp_id);
    if (!r) throw new Error('ไม่พบผู้ใช้');
    if (p.emp_id === user.id && p.role !== ROLE.APPROVER) throw new Error('ลดสิทธิ์ตัวเองไม่ได้');
    update_('Users', r._row, { role: p.role, active: p.active === false ? 'FALSE' : 'TRUE', updated_at: now_(), note: 'แก้โดย ' + user.name });
    return true;
  });
}

// ===================== รายงาน =====================
// ===================== ใบสั่งจ่าย (คำร้องจาก ผบส.) v2026-11-30.10 =====================
/* ดึงคำร้องที่ "สถานะการดำเนินงานของแผนกมิเตอร์" ยังว่าง จากชีตรับส่งคำร้อง ผบส. → ใบสั่งสถานะ รอจ่ายของ
 * เพิ่มพัสดุ (จอง) → บันทึกจ่ายของ (ตัดออกจากคงคลัง + เก็บที่ชีต IssuedItems) → ยกเลิกการจ่าย (คืนคงคลัง กลับเป็น รอจ่ายของ) */
const ORDER_ST = { WAITING: 'WAITING', ISSUED: 'ISSUED', CANCELLED: 'CANCELLED' };
const ORDER_HEADER = ['order_no', 'source', 'source_key', 'received_date', 'ca_no', 'customer_name', 'phone', 'address', 'petition_type', 'amount',
  'source_note', 'status', 'created_at', 'created_by', 'issued_at', 'issued_by', 'cancelled_at', 'cancelled_by', 'note',
  'source_tab', 'source_row', 'dispatch', 'dispatched_at', 'dispatched_by', 'petition_status'];
const ORDER_LINE_HEADER = ['order_no', 'line_id', 'serial', 'material_code', 'description', 'category', 'qty', 'status', 'added_at', 'added_by', 'note'];
const ISSUED_HEADER = ['issue_id', 'order_no', 'ca_no', 'customer_name', 'petition_type', 'serial', 'material_code', 'category', 'description', 'qty',
  'brand', 'mfr_serial', 'batch', 'stock_type', 'user_status', 'asset_no', 'storage_loc', 'sap_status', 'item_source',
  'status', 'issued_at', 'issued_by', 'cancelled_at', 'cancelled_by'];
const PETITION_SHEET_DEFAULT = '1L4ivaVVPJhzBIOKtj0dD0zWc9QkMVuqsDFyEsfU1wLA';
const TH_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
function ensureOrderSheets_() {
  ensureSheet_('Orders', ORDER_HEADER);
  ensureHeaders_('Orders', ORDER_HEADER.concat(CR_COLS));
  ensureSheet_('OrderLines', ORDER_LINE_HEADER);
  ensureSheet_('IssuedItems', ISSUED_HEADER);
}
const txId_ = () => 'TX-' + Utilities.getUuid().slice(0, 8);
function order_(no) {
  ensureOrderSheets_();
  const o = findRow_('Orders', 'order_no', no);
  if (!o) throw new Error('ไม่พบใบสั่ง ' + no);
  return o;
}
function newOrderNo_() {
  const prefix = 'ORD-' + today_() + '-';
  const n = table_('Orders').rows.filter(r => String(r.order_no).indexOf(prefix) === 0).length + 1;
  return prefix + ('00' + n).slice(-3);
}

/* ===== รอบเวลาอัปเดตคำร้อง ผบส. (เวลาไทย) ===== */
const PETITION_SLOTS = ['08:00', '11:00', '15:45', '16:30'];
function slotDate_(dayStr, hm) { return new Date(dayStr + 'T' + hm + ':00+07:00'); }
function lastPetitionSlot_(now) {
  now = now || new Date();
  const day = Utilities.formatDate(now, TZ, 'yyyy-MM-dd');
  const today = PETITION_SLOTS.map(t => slotDate_(day, t)).filter(d => d <= now);
  if (today.length) return today[today.length - 1];
  const y = Utilities.formatDate(new Date(now.getTime() - 86400000), TZ, 'yyyy-MM-dd');
  return slotDate_(y, PETITION_SLOTS[PETITION_SLOTS.length - 1]);
}
function nextPetitionSlot_(now) {
  now = now || new Date();
  const day = Utilities.formatDate(now, TZ, 'yyyy-MM-dd');
  const nx = PETITION_SLOTS.map(t => slotDate_(day, t)).find(d => d > now)
    || slotDate_(Utilities.formatDate(new Date(now.getTime() + 86400000), TZ, 'yyyy-MM-dd'), PETITION_SLOTS[0]);
  return Utilities.formatDate(nx, TZ, 'yyyy-MM-dd HH:mm:ss');
}
/** ถึงรอบอัปเดตแล้วหรือยัง (อัปเดตล่าสุดก่อนรอบเวลาล่าสุด) */
function petitionDue_() {
  const last = +(PropertiesService.getScriptProperties().getProperty('ORD_SYNC_AT') || 0);
  return last < lastPetitionSlot_().getTime();
}
/** ตัวตั้งเวลา (ไม่บังคับ): รันจาก trigger ให้ดึงคำร้องเบื้องหลัง ผู้ใช้เปิดหน้าแล้วไม่ต้องรอ */
function petitionSyncJob() {
  if (!petitionDue_()) return;
  ordersSync_({ id: 'SYSTEM', name: 'ระบบอัตโนมัติ', role: ROLE.APPROVER }, {});
}
/** รันครั้งเดียวจากหน้า Apps Script: สร้างตัวตั้งเวลาดึงคำร้องตามรอบ 08:00 11:00 15:45 16:30 */
function installPetitionTriggers() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'petitionSyncJob').forEach(t => ScriptApp.deleteTrigger(t));
  PETITION_SLOTS.forEach(hm => {
    const h = +hm.slice(0, 2), m = +hm.slice(3);
    ScriptApp.newTrigger('petitionSyncJob').timeBased().atHour(h).nearMinute(m).everyDays(1).inTimezone(TZ).create();
  });
  console.log('ตั้งเวลาดึงคำร้อง ผบส. แล้ว: ' + PETITION_SLOTS.join(', ') + ' (Google อาจคลาดเคลื่อน ±15 นาที)');
}
/** อ่านคำร้องที่รอดำเนินการจากชีต ผบส. (แท็บเดือนปัจจุบัน + ย้อนหลัง) */
function readPetitions_() {
  const cfg = config_();
  const ss = SpreadsheetApp.openById(String(cfg.PETITION_SHEET_ID || PETITION_SHEET_DEFAULT).trim());
  const months = Math.max(1, Math.min(12, +(cfg.PETITION_MONTHS || 2)));
  const out = [], now = new Date();
  for (let k = 0; k < months; k++) {
    const d = new Date(now.getFullYear(), now.getMonth() - k, 1);
    const tab = TH_MONTHS[d.getMonth()] + ' ' + (d.getFullYear() + 543);
    const sh = ss.getSheetByName(tab);
    if (!sh || sh.getLastRow() < 2) continue;
    const v = sh.getRange(1, 1, sh.getLastRow(), Math.min(sh.getLastColumn(), 12)).getDisplayValues();
    const h = v[0].map(x => String(x).trim());
    const col = name => h.findIndex(x => x.indexOf(name) === 0);
    const cDate = col('วดป'), cCa = col('หมายเลขผู้ใช้ไฟ'), cName = col('ชื่อผู้ใช้ไฟ'), cTel = col('เบอร์โทร'), cAddr = col('ที่อยู่'),
      cType = col('ประเภทคำร้อง'), cAmt = col('จำนวนเงิน'), cSt = col('สถานะ');
    if (cCa < 0 || cSt < 0) continue;
    const cNote = cAmt >= 0 && cSt - cAmt === 2 ? cAmt + 1 : -1;   /* คอลัมน์ไม่มีหัว ระหว่างจำนวนเงินกับสถานะ = หมายเหตุ */
    let prev = null;
    for (let i = 1; i < v.length; i++) {
      const r = v[i], g = c => c >= 0 ? String(r[c] || '').trim() : '';
      const ca = g(cCa).replace(/\s+/g, '');
      if (!ca) continue;
      let rec = { tab: tab, row: i + 1, date: g(cDate), ca: ca, name: g(cName), phone: g(cTel), address: g(cAddr), type: g(cType), amount: g(cAmt), note: g(cNote), status: g(cSt) };
      /* แถวต่อเนื่อง (หลายจุดของคำร้องเดียวกัน) ไม่มีชื่อ/ที่อยู่/ประเภท ใช้ข้อมูลแถวก่อนหน้า */
      if (prev && !rec.name && !rec.address && !rec.type) ['name', 'phone', 'address', 'type'].forEach(f => { rec[f] = prev[f]; });
      if (!rec.date && prev) rec.date = prev.date;
      prev = rec;
      if (rec.status) continue;                         /* แผนกมิเตอร์ดำเนินการแล้ว */
      if (/ยกเลิ/.test(rec.type)) continue;            /* คำร้องยกเลิก (ถอดคืน) ไม่ต้องจ่ายของ */
      rec.key = [tab, rec.date, ca, rec.type.replace(/\s+/g, '')].join('|');
      out.push(rec);
    }
  }
  return out;
}
/** สร้างใบสั่ง (รอจ่ายของ) จากคำร้องที่ยังไม่มีในระบบ */
function ordersSync_(user, p) {
  if (!petitionSyncOn_()) throw new Error('ปิดการดึงคำร้องจากชีต ผบส. แล้ว คำร้องใหม่ส่งผ่านเมนู "ส่งคำร้อง" (เปิดใหม่ได้ที่ชีต Config ของฐานข้อมูลพัสดุ PETITION_SYNC = TRUE)');
  ensureOrderSheets_();
  const pets = readPetitions_();
  return withLock_(() => {
    const have = {};
    table_('Orders').rows.forEach(o => { if (o.source_key) have[o.source_key] = 1; });
    const fresh = pets.filter(r => !have[r.key]);
    const prefix = 'ORD-' + today_() + '-';
    let n = table_('Orders').rows.filter(r => String(r.order_no).indexOf(prefix) === 0).length;
    const ts = now_();
    appendMany_('Orders', fresh.map(r => ({ order_no: prefix + ('00' + (++n)).slice(-3), source: 'ผบส.', source_key: r.key,
      received_date: r.date, ca_no: r.ca, customer_name: r.name, phone: r.phone, address: r.address, petition_type: r.type,
      amount: r.amount, source_note: r.note, status: ORDER_ST.WAITING, created_at: ts, created_by: 'ดึงจากคำร้อง ผบส. (' + user.name + ')',
      source_tab: r.tab, source_row: r.row })));
    CacheService.getScriptCache().put('ORD_SYNC', ts, 21600);
    PropertiesService.getScriptProperties().setProperty('ORD_SYNC_AT', String(Date.now()));
    PropertiesService.getScriptProperties().setProperty('ORD_SYNC_TS', ts);
    return { added: fresh.length, pending: pets.length, synced_at: ts };
  });
}
function listOrders_(user, p) {
  ensureOrderSheets_();
  /* ดึงคำร้องตามรอบเวลา (08:00 11:00 15:45 16:30) นอกนั้นแสดงจากข้อมูลที่เก็บไว้ */
  let sync = null;
  if (p.autoSync && petitionSyncOn_() && petitionDue_()) {
    try { sync = ordersSync_(user, {}); } catch (e) { sync = { error: String(e.message || e) }; }
  }
  const lines = table_('OrderLines').rows.filter(l => l.status !== 'REMOVED' && l.status !== 'RETURNED');
  const cnt = {};
  lines.forEach(l => { cnt[l.order_no] = (cnt[l.order_no] || 0) + (+l.qty || 1); });
  let rows = table_('Orders').rows;
  if (p.status) rows = rows.filter(r => r.status === p.status);
  return { syncOn: petitionSyncOn_(), canAck: canAck_(user), sync: sync, lastSync: PropertiesService.getScriptProperties().getProperty('ORD_SYNC_TS') || '', nextSync: nextPetitionSlot_(),
    rows: rows.slice().reverse().slice(0, 500).map(r => Object.assign(stripRow_(r), { itemCount: cnt[r.order_no] || 0, crStatus: r.source === CR_SRC ? crStatusOf_(r) : '' })) };
}
function getOrder_(user, p) {
  const o = order_(p.order_no);
  const lines = table_('OrderLines').rows.filter(l => l.order_no === o.order_no && l.status !== 'REMOVED' && l.status !== 'RETURNED').map(stripRow_);
  const history = table_('OrderLines').rows.filter(l => l.order_no === o.order_no && l.status === 'RETURNED').map(stripRow_);
  return { order: Object.assign(stripRow_(o), { crStatus: o.source === CR_SRC ? crStatusOf_(o) : '' }), canAck: canAck_(user), lines: lines, returned: history, canLabor: !!(CTX_ && CTX_.pmt), labor: laborOut_(o.order_no) };
}
function createOrderManual_(user, p) {
  ensureOrderSheets_();
  const ca = String(p.ca_no || '').trim(), name = clean_(p.customer_name);
  if (!ca && !name) throw new Error('กรุณาระบุหมายเลขผู้ใช้ไฟ หรือชื่อผู้ใช้ไฟ อย่างน้อย 1 อย่าง');
  return withLock_(() => {
    const no = newOrderNo_();
    append_('Orders', { order_no: no, source: 'MANUAL', source_key: '', received_date: p.received_date || Utilities.formatDate(new Date(), TZ, 'd/M/') + String(new Date().getFullYear() + 543).slice(-2),
      ca_no: ca, customer_name: name, phone: clean_(p.phone), address: clean_(p.address), petition_type: clean_(p.petition_type),
      amount: '', source_note: '', status: ORDER_ST.WAITING, created_at: now_(), created_by: user.name, note: clean_(p.note) });
    return { order_no: no };
  });
}
/** รายการพัสดุคงคลังแบบย่อ ใช้ทำคำแนะนำตอนพิมพ์เลขผลิตภัณฑ์ */
function stockList_(user, p) {
  return table_('Items').rows.filter(i => i.status === ITEM_STATUS.IN_STOCK)
    .map(i => [i.serial, i.material_code, i.category, i.description, i.brand, i.mfr_serial, i.user_status, i.storage_loc]);
}
function orderAddItem_(user, p) {
  return withLock_(() => {
    const o = order_(p.order_no);
    if (o.status !== ORDER_ST.WAITING) throw new Error('ใบสั่งนี้ไม่ได้อยู่ในสถานะรอจ่ายของ');
    const lines = table_('OrderLines').rows.filter(l => l.order_no === o.order_no);
    const lineId = 'L' + (lines.length + 1);
    if (p.serial) {
      const serial = normSerial_(p.serial);
      const it = findRow_('Items', 'serial', serial);
      if (!it) throw new Error('ไม่พบ ' + serial + ' ในทะเบียน IQ09 (กด "ลงทะเบียนอุปกรณ์ใหม่" ได้)');
      if (it.status === ITEM_STATUS.RESERVED) throw new Error(serial + ' ถูกจองไว้ในใบสั่ง/ใบเบิก ' + it.reserved_req);
      if (it.status === ITEM_STATUS.ISSUED) throw new Error(serial + ' จ่ายออกไปแล้ว');
      if (it.status !== ITEM_STATUS.IN_STOCK) throw new Error(serial + ' ไม่อยู่ในสถานะคงคลัง (' + it.status + ')');
      update_('Items', it._row, { status: ITEM_STATUS.RESERVED, reserved_req: o.order_no, updated_at: now_() });
      append_('OrderLines', { order_no: o.order_no, line_id: lineId, serial: it.serial, material_code: it.material_code, description: it.description,
        category: it.category, qty: 1, status: 'RESERVED', added_at: now_(), added_by: user.name, note: p.note || '' });
      return { line_id: lineId, serial: it.serial, description: it.description };
    }
    /* พัสดุที่ไม่มีเลขผลิตภัณฑ์ (ไม่ตัดคงคลังรายชิ้น) */
    const desc = clean_(p.description), qty = Number(p.qty);
    if (!desc || !(qty > 0)) throw new Error('กรุณาระบุรายการและจำนวน');
    append_('OrderLines', { order_no: o.order_no, line_id: lineId, serial: '', material_code: clean_(p.material_code), description: desc,
      category: '', qty: qty, status: 'RESERVED', added_at: now_(), added_by: user.name, note: p.note || '' });
    return { line_id: lineId, description: desc };
  });
}
function orderRemoveLine_(user, p) {
  return withLock_(() => {
    const o = order_(p.order_no);
    if (o.status !== ORDER_ST.WAITING) throw new Error('ลบรายการได้เฉพาะใบสั่งที่รอจ่ายของ');
    const l = table_('OrderLines').rows.find(x => x.order_no === o.order_no && x.line_id === p.line_id && x.status === 'RESERVED');
    if (!l) throw new Error('ไม่พบรายการ');
    if (l.serial) releaseSerial_(l.serial, o.order_no);
    update_('OrderLines', l._row, { status: 'REMOVED', note: (l.note ? l.note + ' | ' : '') + 'ลบโดย ' + user.name + ' ' + now_() });
    return true;
  });
}
function releaseSerial_(serial, orderNo) {
  const it = findRow_('Items', 'serial', serial);
  if (it && it.reserved_req === orderNo && (it.status === ITEM_STATUS.RESERVED || it.status === ITEM_STATUS.ISSUED))
    update_('Items', it._row, { status: ITEM_STATUS.IN_STOCK, reserved_req: '', updated_at: now_() });
}
/** บันทึกจ่ายของสมบูรณ์: ตัดออกจากคงคลัง + เก็บที่ฐานข้อมูลรายการเบิกจ่าย (IssuedItems) */
function orderComplete_(user, p) {
  /* ต้องเลือกจ่ายงานก่อน แล้วจึงบันทึกจ่ายของ (ผู้ใช้กำหนด 2026-11-30) */
  const to = p.to === 'SELF' ? 'SELF' : p.to === 'CONTRACTOR' ? 'CONTRACTOR' : '';
  if (!to) throw new Error('กรุณาเลือกจ่ายงาน: ผมต. ดำเนินการเอง หรือ ผู้รับเหมาดำเนินการ');
  return withLock_(() => {
    const o = order_(p.order_no);
    if (o.status !== ORDER_ST.WAITING) throw new Error('ใบสั่งนี้ไม่ได้อยู่ในสถานะรอจ่ายของ');
    const lines = table_('OrderLines').rows.filter(l => l.order_no === o.order_no && l.status === 'RESERVED');
    if (!lines.length) throw new Error('ยังไม่มีพัสดุในใบสั่ง');
    if (to === 'CONTRACTOR') needLaborLines_(o.order_no);
    kitCheckOrder_(o.order_no, lines);   /* 2026-12-19.9 ชุดอุปกรณ์ไม่เกินแบบมาตรฐาน */
    const ts = now_(), issued = [], tx = [];
    lines.forEach(l => {   /* ตรวจก่อนเขียนอะไร */
      if (!l.serial) return;
      const it = findRow_('Items', 'serial', l.serial);
      if (!it || it.reserved_req !== o.order_no || it.status !== ITEM_STATUS.RESERVED) throw new Error(l.serial + ' ไม่ได้ถูกจองไว้กับใบสั่งนี้แล้ว กรุณาลบรายการแล้วเพิ่มใหม่');
    });
    /* เขียนสถานะลงชีต ผบส. ก่อน ถ้าเขียนไม่ได้จะไม่ตัดคงคลัง */
    const value = dispatchValue_(to);
    let cell = null, written = '';
    if (o.source === 'ผบส.') {
      cell = petitionCell_(o);
      try { cell.sheet.getRange(cell.row, cell.col).setValue(value); }
      catch (e) { throw new Error('เขียนสถานะลงชีต ผบส. ไม่ได้: ' + (e.message || e) + ' (ตรวจว่าเจ้าของสคริปต์มีสิทธิ์แก้ไขชีต และค่าอยู่ในตัวเลือกของคอลัมน์)'); }
      written = cell.tab + ' แถว ' + cell.row;
    }
    try {
    lines.forEach(l => {
      let it = null;
      if (l.serial) {
        it = findRow_('Items', 'serial', l.serial);
        if (!it || it.reserved_req !== o.order_no || it.status !== ITEM_STATUS.RESERVED) throw new Error(l.serial + ' ไม่ได้ถูกจองไว้กับใบสั่งนี้แล้ว กรุณาลบรายการแล้วเพิ่มใหม่');
        update_('Items', it._row, { status: ITEM_STATUS.ISSUED, updated_at: ts });
        tx.push({ tx_id: txId_(), timestamp: ts, type: 'ISSUE', serial: l.serial, material_code: l.material_code, ref_no: o.order_no,
          user_id: user.id, user_name: user.name, input_method: 'order', note: ['CA ' + o.ca_no, o.customer_name, o.petition_type].filter(String).join(' ') });
      }
      issued.push({ issue_id: 'ISS-' + Utilities.getUuid().slice(0, 8), order_no: o.order_no, ca_no: o.ca_no, customer_name: o.customer_name,
        petition_type: o.petition_type, serial: l.serial, material_code: l.material_code, category: l.category, description: l.description, qty: l.qty,
        brand: it ? it.brand : '', mfr_serial: it ? it.mfr_serial : '', batch: it ? it.batch : '', stock_type: it ? it.stock_type : '',
        user_status: it ? it.user_status : '', asset_no: it ? it.asset_no : '', storage_loc: it ? it.storage_loc : '', sap_status: it ? it.sap_status : '',
        item_source: it ? (it.source || 'IQ09') : '', status: 'ISSUED', issued_at: ts, issued_by: user.name });
      update_('OrderLines', l._row, { status: 'ISSUED' });
    });
    appendMany_('IssuedItems', issued);
    appendMany_('Transactions', tx);
    update_('Orders', o._row, { status: ORDER_ST.ISSUED, issued_at: ts, issued_by: user.name,
      dispatch: to, dispatched_at: ts, dispatched_by: user.name, petition_status: o.source === 'ผบส.' ? value : '',
      note: (o.note ? o.note + ' | ' : '') + 'จ่ายพัสดุแล้วเสร็จ + ' + DISPATCH[to].label + ' ' + ts + ' โดย ' + user.name + (written ? ' (อัปเดตชีต ผบส. ' + written + ')' : '') });
    } catch (e) {   /* ตัดคงคลังไม่สำเร็จ: คืนค่าสถานะเดิมในชีต ผบส. */
      if (cell) try { cell.sheet.getRange(cell.row, cell.col).setValue(cell.current); } catch (e2) {}
      throw e;
    }
    try { notify_('ใบสั่ง ' + o.order_no + ' (' + (o.customer_name || o.ca_no) + ') จ่ายของแล้ว ' + issued.length + ' รายการ'); } catch (e) {}
    return { issued: issued.length, written: written, value: value, wo: woLink_(user, o, to) };
  });
}
/** ยกเลิกการจ่าย: พัสดุกลับเข้าคงคลัง ใบสั่งกลับเป็น รอจ่ายของ */
function orderCancelIssue_(user, p) {
  need_(user, [ROLE.ISSUER, ROLE.APPROVER]);
  return withLock_(() => {
    const o = order_(p.order_no);
    if (o.status !== ORDER_ST.ISSUED) throw new Error('ใบสั่งนี้ยังไม่ได้จ่ายของ');
    laborNotDone_(o);
    const ts = now_(), tx = [];
    table_('OrderLines').rows.filter(l => l.order_no === o.order_no && l.status === 'ISSUED').forEach(l => {
      if (l.serial) {
        releaseSerial_(l.serial, o.order_no);
        tx.push({ tx_id: txId_(), timestamp: ts, type: 'RETURN', serial: l.serial, material_code: l.material_code, ref_no: o.order_no,
          user_id: user.id, user_name: user.name, input_method: 'order', note: 'ยกเลิกการจ่าย ' + (p.reason || '') });
      }
      update_('OrderLines', l._row, { status: 'RETURNED', note: (l.note ? l.note + ' | ' : '') + 'คืนคลัง ' + ts + ' โดย ' + user.name });
    });
    table_('IssuedItems').rows.filter(r => r.order_no === o.order_no && r.status === 'ISSUED')
      .forEach(r => update_('IssuedItems', r._row, { status: 'CANCELLED', cancelled_at: ts, cancelled_by: user.name }));
    appendMany_('Transactions', tx);
    const cleared = clearPetitionStatus_(o);
    update_('Orders', o._row, { status: ORDER_ST.WAITING, issued_at: '', issued_by: '', dispatch: '', dispatched_at: '', dispatched_by: '', petition_status: '',
      note: (o.note ? o.note + ' | ' : '') + 'ยกเลิกการจ่าย ' + ts + ' โดย ' + user.name + (p.reason ? ' (' + p.reason + ')' : '') + (cleared ? ' · ' + cleared : '') });
    return { returned: tx.length, cleared: cleared, wo: woLink_(user, o, '') };
  });
}
/** ยกเลิกใบสั่ง: พัสดุที่จองไว้กลับคงคลัง ใบสั่งยังอยู่สถานะ รอจ่ายของ และเก็บประวัติการยกเลิกไว้ในหมายเหตุ */
function orderCancel_(user, p) {
  return withLock_(() => {
    const o = order_(p.order_no);
    if (o.status !== ORDER_ST.WAITING && o.status !== ORDER_ST.CANCELLED) throw new Error('ใบสั่งนี้จ่ายของแล้ว ให้กด ยกเลิกการจ่าย');
    if (isDmg_(o)) {   /* ใบเบิกจากมิเตอร์ชำรุด: ยกเลิกแล้วออกจากรายการรอจ่ายของ แม้ยังไม่มีพัสดุ (2026-12-22.6) */
      if (!canAck_(user)) throw new Error('เฉพาะเจ้าหน้าที่ ผมต. และผู้มีอำนาจอนุมัติ');
      if (o.status === ORDER_ST.CANCELLED) throw new Error('ใบเบิกนี้ถูกยกเลิกแล้ว');
      return { returned: dmgCancel_(user, o, clean_(p.reason) || 'ยกเลิกที่หน้า ผมต.จ่ายงาน').length, cancelled: true };
    }
    const back = [];
    table_('OrderLines').rows.filter(l => l.order_no === o.order_no && l.status === 'RESERVED').forEach(l => {
      if (l.serial) releaseSerial_(l.serial, o.order_no);
      back.push(l.serial || (l.description + ' x' + l.qty));
      update_('OrderLines', l._row, { status: 'REMOVED', note: (l.note ? l.note + ' | ' : '') + 'ยกเลิกใบสั่ง ' + now_() });
    });
    const memo = 'ยกเลิกใบสั่ง ' + now_() + ' โดย ' + user.name + (p.reason ? ' เหตุผล: ' + clean_(p.reason) : '') + (back.length ? ' (คืนพัสดุ: ' + back.join(', ') + ')' : '');
    update_('Orders', o._row, { status: ORDER_ST.WAITING, cancelled_at: now_(), cancelled_by: user.name, note: (o.note ? o.note + ' | ' : '') + memo });
    return { returned: back.length };
  });
}
function orderReopen_(user, p) {
  return withLock_(() => {
    const o = order_(p.order_no);
    if (o.status !== ORDER_ST.CANCELLED) throw new Error('ใบสั่งนี้ไม่ได้ถูกยกเลิก');
    update_('Orders', o._row, { status: ORDER_ST.WAITING, cancelled_at: '', cancelled_by: '', note: (o.note ? o.note + ' | ' : '') + 'เปิดใหม่โดย ' + user.name });
    return true;
  });
}
/* ===== จ่ายงาน หลังจ่ายของ → เขียนสถานะลงชีต ผบส. (v2026-11-30.14) =====
 * ค่าต้องตรงกับตัวเลือก (Data validation) ในคอลัมน์ "สถานะการดำเนินงานของแผนกมิเตอร์" */
const DISPATCH = {
  SELF: { label: 'จ่ายงานให้ ผมต. ดำเนินการเอง', cfg: 'PETITION_STATUS_SELF', def: 'จ่ายงานให้ ผมต.ดำเนินการเอง' },
  CONTRACTOR: { label: 'จ่ายงานให้ผู้รับเหมาดำเนินการ', cfg: 'PETITION_STATUS_CONTRACTOR', def: 'จ่ายมิเตอร์ให้ผู้รับจ้างแล้ว' }
};
const dispatchValue_ = k => String(config_()[DISPATCH[k].cfg] || DISPATCH[k].def).trim();
/** หาแถวของคำร้องในชีต ผบส. (แถวอาจเลื่อนเพราะมีการแทรก/ลบ จึงตรวจ CA + วันที่ทุกครั้ง) */
function petitionCell_(o) {
  const tab = o.source_tab || String(o.source_key || '').split('|')[0];
  if (!tab) return null;
  const ss = SpreadsheetApp.openById(String(config_().PETITION_SHEET_ID || PETITION_SHEET_DEFAULT).trim());
  const sh = ss.getSheetByName(tab);
  if (!sh) throw new Error('ไม่พบแท็บ ' + tab + ' ในชีตคำร้อง ผบส.');
  const v = sh.getRange(1, 1, sh.getLastRow(), Math.min(sh.getLastColumn(), 12)).getDisplayValues();
  const h = v[0].map(x => String(x).trim()), col = n => h.findIndex(x => x.indexOf(n) === 0);
  const cCa = col('หมายเลขผู้ใช้ไฟ'), cDate = col('วดป'), cSt = col('สถานะ');
  if (cCa < 0 || cSt < 0) throw new Error('ไม่พบคอลัมน์ หมายเลขผู้ใช้ไฟ / สถานะ ในแท็บ ' + tab);
  const ca = String(o.ca_no).replace(/\s+/g, ''), date = String(o.received_date || '').trim();
  const match = i => i >= 1 && i < v.length && String(v[i][cCa]).replace(/\s+/g, '') === ca && (!date || cDate < 0 || String(v[i][cDate]).trim() === date || !String(v[i][cDate]).trim());
  let i = +o.source_row - 1;
  if (!match(i)) {
    const cand = []; for (let k = 1; k < v.length; k++) if (match(k)) cand.push(k);
    if (!cand.length) throw new Error('ไม่พบคำร้อง CA ' + ca + ' วันที่ ' + date + ' ในแท็บ ' + tab);
    i = cand.find(k => !String(v[k][cSt]).trim()) || cand[0];
  }
  return { sheet: sh, row: i + 1, col: cSt + 1, current: String(v[i][cSt]).trim(), tab: tab };
}
function orderDispatch_(user, p) {
  need_(user, [ROLE.ISSUER, ROLE.APPROVER]);
  const to = p.to === 'SELF' ? 'SELF' : p.to === 'CONTRACTOR' ? 'CONTRACTOR' : '';
  if (!to) throw new Error('กรุณาเลือกการจ่ายงาน');
  return withLock_(() => {
    const o = order_(p.order_no);
    if (o.status !== ORDER_ST.ISSUED) throw new Error('ต้องบันทึกจ่ายของก่อน จึงจะจ่ายงานได้');
    laborNotDone_(o);
    if (to === 'CONTRACTOR') needLaborLines_(o.order_no);
    const value = dispatchValue_(to), ts = now_();
    let written = '';
    if (o.source === 'ผบส.') {
      const c = petitionCell_(o);
      try { c.sheet.getRange(c.row, c.col).setValue(value); }
      catch (e) { throw new Error('เขียนสถานะลงชีต ผบส. ไม่ได้: ' + (e.message || e) + ' (ตรวจว่าเจ้าของสคริปต์มีสิทธิ์แก้ไขชีต และค่าอยู่ในตัวเลือกของคอลัมน์)'); }
      written = c.tab + ' แถว ' + c.row;
    }
    update_('Orders', o._row, { dispatch: to, dispatched_at: ts, dispatched_by: user.name, petition_status: value,
      note: (o.note ? o.note + ' | ' : '') + DISPATCH[to].label + ' ' + ts + ' โดย ' + user.name + (written ? ' (อัปเดตชีต ผบส. ' + written + ')' : '') });
    return { value: value, written: written, wo: woLink_(user, order_(p.order_no), to) };
  });
}
/** จ่ายงานให้ ผมต. ดำเนินการเอง = เปิดใบสั่งงาน 4.4 รออนุมัติในระบบมอบหมายงาน (2026-12-19.4)
 *  เปลี่ยนเป็นผู้รับเหมา/ยกเลิกการจ่าย = ยกเลิกใบสั่งงานนั้นถ้ายังไม่อนุมัติ · คืน { wo_no, text } ให้หน้าเว็บแจ้งผู้ใช้ */
function woLink_(user, o, to) {
  if (typeof woFromRequest_ !== 'function') return null;   /* ใช้ระบบพัสดุแยกเดี่ยว: ไม่มีระบบมอบหมายงาน */
  try {
    ensureHeaders_('Orders', ['wo_no', 'self_wo']);
    const cur0 = findRow_('Orders', 'order_no', o.order_no) || o;
    /* ใบสั่งเบิกจากมิเตอร์ชำรุด: wo_no = ใบตรวจสอบเดิม → เก็บใบสั่งงานที่สร้างให้ไว้ที่ self_wo (2026-12-19.6) */
    const col = String(cur0.source_key || '').indexOf('DMG:') === 0 ? 'self_wo' : 'wo_no';
    const cur = Object.assign({}, cur0, { link: cur0[col] || '' });
    if (to === 'SELF') {
      const r = woFromRequest_(user, cur);
      if (r && r.wo_no !== cur.link) update_('Orders', cur0._row, { [col]: r.wo_no });
      return r ? { wo_no: r.wo_no, text: r.existed ? 'มีใบสั่งงาน ' + r.wo_no + ' อยู่แล้ว' : 'สร้างใบสั่งงาน ' + r.wo_no + ' (4.4) รอผู้อนุมัติมอบหมายงานแล้ว' } : null;
    }
    const r = woDropRequest_(user, cur, to === 'CONTRACTOR' ? 'เปลี่ยนเป็นจ่ายงานให้ผู้รับเหมา' : 'ยกเลิกการจ่ายพัสดุ');
    if (!r) return null;
    return { wo_no: r.wo_no, text: r.cancelled ? 'ยกเลิกใบสั่งงาน ' + r.wo_no + ' ที่รออนุมัติแล้ว' : 'ใบสั่งงาน ' + r.wo_no + ' อนุมัติไปแล้ว กรุณาแจ้งผู้อนุมัติให้ยกเลิก/แก้ไข' };
  } catch (e) {
    console.error('สร้าง/ยกเลิกใบสั่งงานจากคำร้อง: ' + (e && e.stack));
    return { text: 'จ่ายงานแล้ว แต่สร้างใบสั่งงานในระบบมอบหมายงานไม่สำเร็จ: ' + (e.message || e) };
  }
}
/** ยกเลิกการจ่าย: ล้างสถานะที่ระบบเคยเขียนในชีต ผบส. (เฉพาะถ้ายังเป็นค่าที่ระบบเขียน) */
function clearPetitionStatus_(o) {
  if (o.source !== 'ผบส.' || !o.petition_status) return '';
  try {
    const c = petitionCell_(o);
    if (c.current !== o.petition_status) return 'ไม่ได้ล้างสถานะในชีต ผบส. เพราะถูกแก้เป็น "' + c.current + '" แล้ว';
    c.sheet.getRange(c.row, c.col).clearContent();
    return 'ล้างสถานะในชีต ผบส. ' + c.tab + ' แถว ' + c.row;
  } catch (e) { return 'ล้างสถานะในชีต ผบส. ไม่ได้: ' + (e.message || e); }
}
/** ลงทะเบียนอุปกรณ์ใหม่ (รูปแบบ IQ09) กรณีไม่มีในฐานข้อมูล IQ09 ของระบบ */
function registerDevice_(user, p) {
  need_(user, [ROLE.ISSUER, ROLE.APPROVER]);
  const serial = normSerial_(p.serial), mat = String(p.material_code || '').trim();
  if (!serial) throw new Error('กรุณาระบุเลขที่ผลิตภัณฑ์');
  if (!mat) throw new Error('กรุณาระบุรหัสวัสดุ');
  ensureHeaders_('Items', ['source', 'registered_by']);
  return withLock_(() => {
    if (findRow_('Items', 'serial', serial)) throw new Error(serial + ' มีในทะเบียนอยู่แล้ว');
    const cats = table_('Categories').rows;
    const m = findRow_('Materials', 'material_code', mat);
    const desc = clean_(p.description) || (m ? m.description : '');
    if (!desc) throw new Error('กรุณาระบุคำอธิบาย (รหัสวัสดุนี้ยังไม่มีในระบบ)');
    const category = catOf_(mat, cats, desc);
    const c = cats.find(x => x.code === category);
    if (c && c.serial_regex && !new RegExp(c.serial_regex).test(serial) && !p.force) throw new Error('FORMAT:' + serial + ' ไม่ตรงรูปแบบ ' + (c.name_th || category) + ' (' + (c.hint_th || '') + ')');
    const ts = now_(), rec = { serial: serial, material_code: mat, category: category, description: desc, status: ITEM_STATUS.IN_STOCK,
      reserved_req: '', last_import_id: 'MANUAL', updated_at: ts, source: 'MANUAL', registered_by: user.name };
    SAP_FIELDS.forEach(f => { if (rec[f] === undefined) rec[f] = clean_(p[f]); });
    rec.description = desc; rec.material_code = mat;
    append_('Items', rec);
    if (!m) append_('Materials', { material_code: mat, description: desc, category: category, min_stock: '' });
    append_('Transactions', { tx_id: txId_(), timestamp: ts, type: 'REGISTER', serial: serial, material_code: mat, ref_no: 'MANUAL',
      user_id: user.id, user_name: user.name, input_method: 'type', note: 'ลงทะเบียนอุปกรณ์ใหม่ (ไม่มีใน IQ09)' });
    return stripRow_(findRow_('Items', 'serial', serial));
  });
}

function report_(user, p) {
  const from = p.from || '0000', to = (p.to || '9999') + ' 99';
  const tx = table_('Transactions').rows.filter(t => t.type === 'ISSUE' && t.timestamp >= from && t.timestamp <= to);
  const items = {};
  table_('Items').rows.forEach(i => { items[i.serial] = i; });
  return tx.reverse().map(t => {
    const o = stripRow_(t);
    o.description = (items[t.serial] || {}).description || '';
    return o;
  });
}

// ===================== อีเมล + ลืมรหัสผ่าน (ใช้ร่วมกับ Dashboard ผมต.) =====================
const OTP_MINUTES = 15;
/* หัวคอลัมน์ชีต Register (ชุดเดียวกับ REG_COLS ในโค้ด Dashboard) */
const REG_COLS = ['ชื่อ - สกุล', 'รหัสพนักงาน', 'Password', 'สังกัด',
                  'Username', 'ประเภทบุคลากร', 'สิทธิ์การเข้าถึง', 'วันที่ลงทะเบียน', 'ลำดับที่ลงทะเบียน',
                  'สถานะบัญชี', 'วันที่พิจารณา', 'รหัสอนุมัติ', 'อีเมล'];
const regKey_ = s => String(s || '').replace(/\s/g, '').toLowerCase();
/** อ่านชีต Register ของ Dashboard  addMissing=true จะเติมหัวคอลัมน์ที่ขาดให้ (ใช้ตอนลงทะเบียน) */
function reg_(addMissing) {
  const cfg = config_();
  const sheet = SpreadsheetApp.openById(String(cfg.REGISTER_SHEET_ID || REGISTER_SHEET_DEFAULT).trim()).getSheetByName(cfg.REGISTER_TAB || 'Register');
  if (!sheet) throw new Error('ไม่พบชีต Register ของ Dashboard ผมต.');
  const h = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1)).getValues()[0].map(String);
  const c = {};
  const want = REG_COLS.slice();
  if (cfg.REGISTER_EMAIL_COL && want.indexOf(cfg.REGISTER_EMAIL_COL) < 0) want.push(cfg.REGISTER_EMAIL_COL);
  want.forEach(w => {
    let i = h.findIndex(x => x && regKey_(x) === regKey_(w));
    if (i < 0 && addMissing) {
      i = h.findIndex(x => !x); if (i < 0) i = h.length;
      h[i] = w; sheet.getRange(1, i + 1).setValue(w).setFontWeight('bold');
    }
    c[w] = i;
  });
  const n = sheet.getLastRow() - 1;
  const values = n > 0 ? sheet.getRange(2, 1, n, h.length).getValues().map(row => row.map(v => v == null ? '' : String(v))) : [];
  return { sheet: sheet, h: h, c: c, values: values, emailCol: c[cfg.REGISTER_EMAIL_COL || 'อีเมล'] };
}
function regGet_(r, rec, col) { const i = r.c[col]; return i >= 0 ? String(rec[i] || '').trim() : ''; }
/** หาบัญชีจาก Username หรือรหัสพนักงาน (ไม่สนตัวพิมพ์ เหมือน Dashboard) */
function regFind_(r, username) {
  const u = String(username || '').trim().toLowerCase();
  if (!u) return null;
  const i = r.values.findIndex(v => regGet_(r, v, 'Username').toLowerCase() === u || regGet_(r, v, 'รหัสพนักงาน').toLowerCase() === u);
  if (i < 0) return null;
  const rec = r.values[i];
  return { row: i + 2, rec: rec, username: regGet_(r, rec, 'Username'),
    empId: regGet_(r, rec, 'รหัสพนักงาน') || regGet_(r, rec, 'Username'), name: regGet_(r, rec, 'ชื่อ - สกุล') };
}
/** อีเมล: ใช้คอลัมน์ "อีเมล" ในชีต Register ถ้ามี (ใช้ร่วม 2 ระบบ) ไม่มีก็ใช้ชีต Users ของระบบพัสดุ */
function getEmail_(r, f) {
  if (r.emailCol >= 0) return String(f.rec[r.emailCol] || '').trim().toLowerCase();
  ensureHeaders_('Users', ['email']);
  const u = findRow_('Users', 'emp_id', f.empId);
  return u ? String(u.email || '').trim() : '';
}
function setEmail_(r, f, email) {
  if (r.emailCol >= 0) { r.sheet.getRange(f.row, r.emailCol + 1).setValue(email); return 'Register'; }
  ensureHeaders_('Users', ['email']);
  const u = findRow_('Users', 'emp_id', f.empId);
  if (!u) throw new Error('ไม่พบผู้ใช้ในระบบพัสดุ');
  update_('Users', u._row, { email: email, updated_at: now_() });
  return 'Users';
}
function maskEmail_(e) { const p = String(e).split('@'); return p[0].slice(0, 2) + '***@' + (p[1] || ''); }
function validEmail_(e) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || '')); }
function newOtp_(key, data) {
  const c = CacheService.getScriptCache();
  if (c.get('T_' + key)) throw new Error('เพิ่งส่งรหัสไปแล้ว กรุณารอ 1 นาทีแล้วลองใหม่');
  const otp = String(Math.floor(100000 + Math.random() * 900000));
  c.put('O_' + key, JSON.stringify(Object.assign({ h: sha256Hex_(otp), tries: 0 }, data || {})), OTP_MINUTES * 60);
  c.put('T_' + key, '1', 60);
  return otp;
}
function checkOtp_(key, otp) {
  const c = CacheService.getScriptCache();
  const raw = c.get('O_' + key);
  if (!raw) throw new Error('รหัสยืนยันหมดอายุหรือยังไม่ได้ขอ กรุณาขอรหัสใหม่');
  const o = JSON.parse(raw);
  if (o.tries >= 5) { c.remove('O_' + key); throw new Error('กรอกรหัสผิดเกิน 5 ครั้ง กรุณาขอรหัสใหม่'); }
  if (sha256Hex_(String(otp || '').trim()) !== o.h) {
    o.tries++; c.put('O_' + key, JSON.stringify(o), OTP_MINUTES * 60);
    throw new Error('รหัสยืนยันไม่ถูกต้อง (เหลือ ' + (5 - o.tries) + ' ครั้ง)');
  }
  c.remove('O_' + key);
  return o;
}
function sendOtpMail_(to, name, otp, purpose) {
  const app = config_().APP_NAME || 'ระบบเบิกจ่ายพัสดุ ผมต.';
  MailApp.sendEmail({
    to: to, subject: 'รหัสยืนยัน ' + otp + ' : ' + purpose + ' (' + app + ')',
    htmlBody: '<div style="font-family:sans-serif;font-size:15px">เรียน ' + name + '<br><br>รหัสยืนยันสำหรับ<b>' + purpose + '</b> คือ<br>' +
      '<div style="font-size:30px;font-weight:bold;letter-spacing:6px;margin:12px 0">' + otp + '</div>' +
      'รหัสนี้ใช้ได้ ' + OTP_MINUTES + ' นาที หากคุณไม่ได้ขอ กรุณาเพิกเฉยอีเมลนี้<br><br>' + app + ' · แผนกมิเตอร์ กฟจ.ลำปาง</div>'
  });
}
function authLog_(username, action, email, result) {
  ensureSheet_('AuthLog', ['timestamp', 'username', 'action', 'email', 'result']);
  append_('AuthLog', { timestamp: now_(), username: username, action: action, email: email ? maskEmail_(email) : '', result: result });
}
/** ลืมรหัสผ่าน ขั้นที่ 1: ส่ง OTP ไปอีเมลที่ลงทะเบียน */
function requestReset_(username) {
  const r = reg_(), f = regFind_(r, username);
  if (!f) throw new Error('ไม่พบชื่อผู้ใช้หรือรหัสพนักงานนี้');
  const email = getEmail_(r, f);
  if (!validEmail_(email)) { authLog_(username, 'RESET_REQUEST', '', 'NO_EMAIL'); throw new Error('บัญชีนี้ยังไม่ได้ลงทะเบียนอีเมล กรุณาติดต่อผู้อนุมัติให้เพิ่มอีเมลให้'); }
  const otp = newOtp_('R_' + f.empId);
  sendOtpMail_(email, f.name, otp, 'ตั้งรหัสผ่านใหม่');
  authLog_(username, 'RESET_REQUEST', email, 'SENT');
  return { sentTo: maskEmail_(email), minutes: OTP_MINUTES };
}
/** ลืมรหัสผ่าน ขั้นที่ 2: ตรวจ OTP แล้วบันทึกรหัสใหม่ลงชีต Register (ใช้ได้ทั้ง Dashboard และระบบพัสดุ) */
function confirmReset_(username, otp, password) {
  password = String(password || '');
  if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) throw new Error('รหัสผ่านต้องยาวอย่างน้อย 8 ตัว และมีทั้งตัวอักษรภาษาอังกฤษและตัวเลข (เหมือน Dashboard)');
  return withLock_(() => {
    const r = reg_(), f = regFind_(r, username);
    if (!f) throw new Error('ไม่พบชื่อผู้ใช้');
    checkOtp_('R_' + f.empId, otp);
    const hash = makeHash_(password);
    r.sheet.getRange(f.row, r.c['Password'] + 1).setNumberFormat('@').setValue(hash);
    if (!verifyPassword_(password, hash)) throw new Error('บันทึกรหัสผ่านไม่สำเร็จ');
    authLog_(username, 'RESET_DONE', getEmail_(r, f), 'OK');
    return true;
  });
}
/** ข้อมูลบัญชีของฉัน */
function myAccount_(user) {
  const r = reg_(), f = regFind_(r, user.username) || regFind_(r, user.id);
  const email = f ? getEmail_(r, f) : '';
  return { name: user.name, id: user.id, username: user.username, role: user.role, email: email, storage: r.emailCol >= 0 ? 'Register' : 'Users' };
}
/** ตั้ง/เปลี่ยนอีเมล: ส่ง OTP ไปอีเมลใหม่เพื่อยืนยันว่าเป็นเจ้าของจริง */
function requestEmailVerify_(user, p) {
  const email = String(p.email || '').trim().toLowerCase();
  if (!validEmail_(email)) throw new Error('รูปแบบอีเมลไม่ถูกต้อง');
  const otp = newOtp_('E_' + user.id, { email: email });
  sendOtpMail_(email, user.name, otp, 'ยืนยันอีเมล');
  authLog_(user.username, 'EMAIL_VERIFY_REQUEST', email, 'SENT');
  return { sentTo: maskEmail_(email), minutes: OTP_MINUTES };
}
function confirmEmail_(user, p) {
  return withLock_(() => {
    const o = checkOtp_('E_' + user.id, p.otp);
    const r = reg_(), f = regFind_(r, user.username) || regFind_(r, user.id);
    if (!f) throw new Error('ไม่พบบัญชีในชีต Register');
    const where = setEmail_(r, f, o.email);
    authLog_(user.username, 'EMAIL_SET', o.email, 'OK');
    return { email: o.email, storage: where };
  });
}
/** ผู้อนุมัติเพิ่มอีเมลให้ผู้ใช้ที่ลืมรหัสผ่านและยังไม่มีอีเมล */
function setUserEmail_(user, p) {
  need_(user, [ROLE.APPROVER]);
  const email = String(p.email || '').trim().toLowerCase();
  if (email && !validEmail_(email)) throw new Error('รูปแบบอีเมลไม่ถูกต้อง');
  return withLock_(() => {
    const r = reg_(), f = regFind_(r, p.emp_id);
    if (!f) throw new Error('ไม่พบผู้ใช้ในชีต Register');
    setEmail_(r, f, email);
    authLog_(f.empId, 'EMAIL_SET_BY_APPROVER', email, user.name);
    return true;
  });
}

// ===================== ลงทะเบียนผู้ใช้ใหม่ (กระบวนการเดียวกับ Dashboard ผมต.) =====================
/* บันทึกลงชีต Register ของ Dashboard โดยตรง → บัญชีเดียวใช้ได้ทั้ง 2 ระบบ
   สถานะเริ่มต้น "รออนุมัติ" + อีเมลปุ่ม อนุมัติ/ไม่อนุมัติ ถึงผู้ดูแล (ปุ่มใช้ได้จากอีเมลของระบบใดก็ได้
   เพราะตรวจ "รหัสอนุมัติ" ในชีตเดียวกัน) หรือแก้คอลัมน์ "สถานะบัญชี" ในชีต Register เองก็ได้ */
const AFFILS = ['ผจก.', 'รจก.', 'ผมต.', 'ผปบ.', 'ผบร.', 'ผบส.', 'ผกส.', 'ผสน.', 'ผคพ.', 'กบห.'];
const FULL_ACCESS_AFFIL = ['ผมต.', 'ผจก.', 'รจก.'];
const ST_PENDING = 'รออนุมัติ', ST_OK = 'อนุมัติแล้ว', ST_NO = 'ไม่อนุมัติ';
function clean_(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }
function firstName_(full) {
  return clean_(full).replace(/^(นางสาว|นาง|นาย|น\.ส\.|ว่าที่\s*ร\.ต\.|ดร\.|Mr\.?|Mrs\.?|Ms\.?|Miss)\s*/i, '').split(' ')[0];
}
function access_(affil) { return FULL_ACCESS_AFFIL.indexOf(affil) >= 0 ? 'ทุกหัวข้อ' : 'หัวข้อ 1 (ใบสั่ง) และหัวข้อ 4 (พัสดุคลังย่อย)'; }
function stampTh_(d) {
  return Utilities.formatDate(d, TZ, 'dd/MM/') + (+Utilities.formatDate(d, TZ, 'yyyy') + 543) + Utilities.formatDate(d, TZ, ' HH:mm:ss');
}
function esc_(v) { return String(v == null ? '' : v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function register_(p) {
  const name = clean_(p.name), type = p.type === 'ลูกจ้าง' ? 'ลูกจ้าง' : 'พนักงาน', affil = String(p.affil || '');
  const empId = String(p.empId || '').replace(/[\s-]/g, ''), pw = String(p.password || '');
  const email = String(p.email || '').trim().toLowerCase();
  if (!validEmail_(email)) throw new Error('กรุณากรอกอีเมลให้ถูกต้อง (ใช้ตั้งรหัสผ่านใหม่เมื่อลืมรหัสผ่าน)');
  if (name.split(' ').length < 2) throw new Error('กรุณากรอกชื่อและนามสกุล');
  if (AFFILS.indexOf(affil) < 0) throw new Error('กรุณาเลือกสังกัดจากรายการ');
  if (pw.length < 8 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) throw new Error('รหัสผ่านต้องยาวอย่างน้อย 8 ตัว และมีทั้งตัวอักษรภาษาอังกฤษและตัวเลข');
  if (type === 'พนักงาน' && !/^\d{4,10}$/.test(empId)) throw new Error('รหัสพนักงานต้องเป็นตัวเลข 4–10 หลัก');
  return withLock_(() => {
    const r = reg_(true);
    const users = r.values.map(v => regGet_(r, v, 'Username').toLowerCase());
    let username;
    if (type === 'พนักงาน') {
      if (users.indexOf(empId.toLowerCase()) >= 0 || r.values.some(v => regGet_(r, v, 'รหัสพนักงาน') === empId))
        throw new Error('รหัสพนักงานนี้ลงทะเบียนแล้ว (ใช้ได้ทั้ง Dashboard และระบบพัสดุ) หากลืมรหัสผ่านให้กด "ลืมรหัสผ่าน?" ที่หน้าเข้าสู่ระบบ');
      username = empId;
    } else {
      const base = affil.replace(/\./g, '') + '_' + firstName_(name);
      const re = new RegExp('^' + base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(_\\d+)?$', 'i');
      const n = users.filter(u => re.test(u)).length;
      username = n === 0 ? base : base + '_' + String(n).padStart(2, '0');
      while (users.indexOf(username.toLowerCase()) >= 0) username = base + '_' + String(+username.split('_').pop() + 1).padStart(2, '0');
    }
    const row = Array(r.h.length).fill('');
    const put = (k, v) => { if (r.c[k] >= 0) row[r.c[k]] = String(v); };
    put('ชื่อ - สกุล', name);
    put('รหัสพนักงาน', type === 'พนักงาน' ? empId : '');
    put('Password', makeHash_(pw));
    put('สังกัด', affil);
    put('Username', username);
    put('ประเภทบุคลากร', type);
    put('สิทธิ์การเข้าถึง', access_(affil));
    put('วันที่ลงทะเบียน', stampTh_(new Date()));
    put('ลำดับที่ลงทะเบียน', r.values.length + 1);
    put('สถานะบัญชี', ST_PENDING);
    put('รหัสอนุมัติ', Utilities.getUuid().replace(/-/g, ''));
    put('อีเมล', email);
    r.sheet.getRange(r.sheet.getLastRow() + 1, 1, 1, row.length).setNumberFormat('@').setValues([row]);
    authLog_(username, 'REGISTER', email, 'PENDING');
    try { notifyAdmin_(r, row); } catch (err) { console.error('ส่งอีเมลแจ้งผู้ดูแลไม่สำเร็จ: ' + err); }
    return { username: username, type: type, pending: true };
  });
}
function adminEmails_() { return String(config_().REGISTER_ADMIN_EMAIL || '').trim() || Session.getEffectiveUser().getEmail(); }
function decideUrl_(u, tok, d) {
  const base = String(config_().PUBLIC_URL || '').trim() || ScriptApp.getService().getUrl();
  return base + '?decide=' + d + '&u=' + encodeURIComponent(u) + '&t=' + tok;
}
/** อีเมลขออนุมัติถึงผู้ดูแล (รูปแบบเดียวกับ Dashboard) */
function notifyAdmin_(r, row) {
  const v = k => r.c[k] >= 0 ? row[r.c[k]] : '', g = k => esc_(v(k));
  const u = v('Username'), tok = v('รหัสอนุมัติ');
  const btn = (href, bg, txt) => `<a href="${href}" style="display:inline-block;background:${bg};color:#fff;text-decoration:none;font-weight:bold;padding:12px 26px;border-radius:8px;margin:0 8px 8px 0">${txt}</a>`;
  const tr = (k, val) => `<tr><td style="padding:6px 14px 6px 0;color:#62717e">${k}</td><td style="padding:6px 0"><b>${val}</b></td></tr>`;
  const html = `<div style="font-family:Tahoma,sans-serif;font-size:15px;color:#1c2b39;max-width:560px">
    <h2 style="color:#5b2c83;margin:0 0 6px">มีผู้ลงทะเบียนผ่านระบบเบิกจ่ายพัสดุ ผมต.</h2>
    <p style="margin:0 0 12px;color:#62717e">บัญชีนี้ใช้ร่วมกับ Dashboard แผนกมิเตอร์ ผู้ใช้จะเข้าได้ทั้ง 2 ระบบหลังจากคุณกดอนุมัติ</p>
    <table style="border-collapse:collapse;margin-bottom:16px">
      ${tr('ชื่อ - สกุล', g('ชื่อ - สกุล'))}${tr('ประเภทบุคลากร', g('ประเภทบุคลากร'))}
      ${v('รหัสพนักงาน') ? tr('รหัสพนักงาน', g('รหัสพนักงาน')) : ''}
      ${tr('Username', g('Username'))}${tr('สังกัด', g('สังกัด'))}${tr('อีเมล', g('อีเมล'))}
      ${tr('สิทธิ์ Dashboard', g('สิทธิ์การเข้าถึง'))}${tr('สิทธิ์ระบบพัสดุ', 'ผู้เบิก (เปลี่ยนได้ที่เมนู ผู้ใช้)')}${tr('ลงทะเบียนเมื่อ', g('วันที่ลงทะเบียน'))}
    </table>
    ${btn(decideUrl_(u, tok, 'approve'), '#2b8a3e', '✔ อนุมัติ')}${btn(decideUrl_(u, tok, 'reject'), '#c92a2a', '✕ ไม่อนุมัติ')}
    <p style="font-size:13px;color:#62717e;margin-top:14px">หรือแก้คอลัมน์ "สถานะบัญชี" ในชีต Register ได้โดยตรง • อีเมลนี้ส่งอัตโนมัติจากระบบเบิกจ่ายพัสดุ ผมต. กฟจ.ลำปาง</p></div>`;
  MailApp.sendEmail({
    to: adminEmails_(),
    subject: '[ระบบพัสดุ / Dashboard แผนกมิเตอร์] คำขอลงทะเบียน: ' + v('ชื่อ - สกุล') + ' (' + v('สังกัด') + ')',
    htmlBody: html,
    body: 'มีผู้ลงทะเบียน: ' + v('ชื่อ - สกุล') + ' / ' + u + '\nอนุมัติ: ' + decideUrl_(u, tok, 'approve') + '\nไม่อนุมัติ: ' + decideUrl_(u, tok, 'reject'),
    name: 'ระบบเบิกจ่ายพัสดุ ผมต.'
  });
}
/** รันเองจากหน้า Apps Script: ส่งอีเมลขออนุมัติซ้ำ สำหรับทุกบัญชีที่ยัง "รออนุมัติ" */
function resendPending() {
  const r = reg_();
  const rows = r.values.filter(v => regGet_(r, v, 'สถานะบัญชี') === ST_PENDING);
  rows.forEach(v => notifyAdmin_(r, v));
  console.log('ส่งอีเมลขออนุมัติแล้ว ' + rows.length + ' รายการ ถึง ' + adminEmails_());
}
/** เปิดจากปุ่มในอีเมล: ?decide=approve|reject&u=<username>&t=<รหัสอนุมัติ> */
function decidePage_(p) {
  const page = (title, msg, color, extra) => HtmlService.createHtmlOutput(
    `<div style="font-family:Tahoma,sans-serif;max-width:480px;margin:60px auto;padding:28px;border:1px solid #d6dde3;border-radius:12px;text-align:center">
      <div style="font-size:42px;color:${color}">${title}</div><p style="font-size:17px;color:#1c2b39">${msg}</p>${extra || ''}</div>`)
    .setTitle('อนุมัติผู้ใช้ ระบบพัสดุ / Dashboard แผนกมิเตอร์').addMetaTag('viewport', 'width=device-width, initial-scale=1');
  const d = p.decide === 'approve' ? ST_OK : p.decide === 'reject' ? ST_NO : '';
  if (!d) return page('⚠', 'ลิงก์ไม่ถูกต้อง', '#c92a2a');
  return withLock_(() => {
    const r = reg_();
    const i = r.values.findIndex(v => regGet_(r, v, 'Username') === String(p.u));
    if (i < 0) return page('⚠', 'ไม่พบผู้ใช้ ' + esc_(p.u), '#c92a2a');
    const rec = r.values[i];
    if (!p.t || regGet_(r, rec, 'รหัสอนุมัติ') !== String(p.t)) return page('⚠', 'ลิงก์อนุมัติไม่ถูกต้องหรือหมดอายุ', '#c92a2a');
    const row = i + 2;
    r.sheet.getRange(row, r.c['สถานะบัญชี'] + 1).setValue(d);
    if (r.c['วันที่พิจารณา'] >= 0) r.sheet.getRange(row, r.c['วันที่พิจารณา'] + 1).setNumberFormat('@').setValue(stampTh_(new Date()));
    authLog_(p.u, d === ST_OK ? 'APPROVE' : 'REJECT', '', 'EMAIL_LINK');
    const who = esc_(regGet_(r, rec, 'ชื่อ - สกุล')) + ' (' + esc_(p.u) + ')';
    const other = `<p style="font-size:13px;color:#62717e">กดผิด? <a target="_top" href="${decideUrl_(p.u, p.t, d === ST_OK ? 'reject' : 'approve')}">เปลี่ยนเป็น${d === ST_OK ? 'ไม่อนุมัติ' : 'อนุมัติ'}</a></p>`;
    return d === ST_OK ? page('✔', 'อนุมัติ ' + who + ' เรียบร้อยแล้ว<br>ผู้ใช้เข้าได้ทั้ง Dashboard และระบบพัสดุทันที', '#2b8a3e', other)
                       : page('✕', 'ไม่อนุมัติ ' + who + ' แล้ว<br>ผู้ใช้จะเข้าสู่ระบบไม่ได้', '#c92a2a', other);
  });
}

// ===================== รูปตรวจนับ: โฟลเดอร์แยกประเภท + ชื่อไฟล์ =====================
const PHOTO_HEADER = ['serial', 'category', 'count_id', 'taken_at', 'latitude', 'longitude', 'accuracy_m', 'file_name', 'file_id', 'file_url', 'folder', 'taken_by', 'location'];
const CATEGORY_FOLDER = { METER: 'มิเตอร์', TR: 'หม้อแปลง', CT: 'ซีทีแรงต่ำ', CTHV: 'ซีทีแรงสูง', VT: 'วีที', MODEM: 'โมเด็ม', OTHER: 'อื่นๆ' };
function ensureSheet_(name, header) {
  if (MEMO_['ok_' + name]) return; MEMO_['ok_' + name] = 1;
  const ck = CacheService.getScriptCache(), k = 'IOK_' + name;
  if (ck.get(k)) return;
  if (ss_().getSheetByName(name)) { ck.put(k, '1', 21600); return; }
  const s = ss_().insertSheet(name);
  s.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
  s.setFrozenRows(1);
  bump_(name);
}
function ensureHeaders_(name, cols) {
  const h = headerOf_(name);
  const add = cols.filter(c => h.indexOf(c) < 0);
  if (add.length) { const s = sh_(name); s.getRange(1, h.length + 1, 1, add.length).setValues([add]).setFontWeight('bold'); bump_(name); }
}
/** ชื่อไฟล์: หมายเลขผลิตภัณฑ์-เดือน-ปี(พ.ศ.)-วันที่  เช่น TR42-006642-11-2569-28.jpg */
function countPhotoName_(serial, takenAt) {
  const d = String(takenAt).slice(0, 10).split('-'); // yyyy-MM-dd (ค.ศ.)
  return serial + '-' + d[1] + '-' + (Number(d[0]) + 543) + '-' + d[2];
}
function saveCountPhoto_(dataUrl, serial, category, takenAt) {
  const sub = CATEGORY_FOLDER[category] || CATEGORY_FOLDER.OTHER;
  const c = CacheService.getScriptCache(), rootId = config_().COUNT_PHOTO_FOLDER_ID || '', fk = 'FD_' + rootId + '_' + sub;
  let folder = null;
  try { if (rootId && c.get(fk)) folder = DriveApp.getFolderById(c.get(fk)); } catch (e) { folder = null; }
  if (!folder) {
    const root = folder_('COUNT_PHOTO_FOLDER_ID', 'รูปตรวจนับพัสดุ');
    const it = root.getFoldersByName(sub); folder = it.hasNext() ? it.next() : root.createFolder(sub);
    c.put('FD_' + root.getId() + '_' + sub, folder.getId(), 21600);
  }
  /* ชื่อซ้ำวันเดียวกัน: ดูจากชีต ItemPhotos (แคช) แทนการค้นใน Drive */
  ensureSheet_('ItemPhotos', PHOTO_HEADER);
  const base = countPhotoName_(serial, takenAt), used = {};
  table_('ItemPhotos').rows.forEach(r => { used[r.file_name] = 1; });
  let name = base + '.jpg';
  for (let n = 2; used[name]; n++) name = base + '_' + n + '.jpg';
  const m = String(dataUrl).match(/^data:([^;]+);base64,(.*)$/);
  if (!m) throw new Error('รูปไม่ถูกต้อง');
  const file = folder.createFile(Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], name));
  const id = file.getId();
  return { id: id, name: name, url: 'https://drive.google.com/file/d/' + id + '/view', folder: sub };
}

// ===================== ไฟล์/รูป =====================
function folder_(key, name) {
  const cfg = config_();
  if (cfg[key]) { try { return DriveApp.getFolderById(cfg[key]); } catch (e) { /* สร้างใหม่ */ } }
  const parent = DriveApp.getFileById(ss_().getId()).getParents();
  const base = parent.hasNext() ? parent.next() : DriveApp.getRootFolder();
  const f = base.createFolder(name);
  setConfig_(key, f.getId());
  return f;
}
/** dataUrl = "data:image/jpeg;base64,...." */
function savePhoto_(dataUrl, name) { return 'https://drive.google.com/file/d/' + saveFile_(dataUrl, name + '.jpg', 'PHOTO_FOLDER_ID', 'รูปหลักฐาน') + '/view'; }
function saveFile_(dataUrl, name, key, folderName) {
  const m = String(dataUrl).match(/^data:([^;]+);base64,(.*)$/);
  if (!m) throw new Error('ไฟล์ไม่ถูกต้อง');
  const blob = Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], name);
  return folder_(key, folderName).createFile(blob).getId();
}

// ===================== แจ้งเตือน (พร้อมต่อ LINE ในอนาคต) =====================
function notify_(message) {
  const cfg = config_();
  const channel = String(cfg.NOTIFY_CHANNEL || 'none').toLowerCase();
  let status = 'LOGGED', sentAt = '';
  try {
    if (channel === 'line' && cfg.LINE_TOKEN && cfg.LINE_TARGET_ID) {
      UrlFetchApp.fetch('https://api.line.me/v2/bot/message/push', {
        method: 'post', contentType: 'application/json',
        headers: { Authorization: 'Bearer ' + cfg.LINE_TOKEN },
        payload: JSON.stringify({ to: cfg.LINE_TARGET_ID, messages: [{ type: 'text', text: message }] })
      });
      status = 'SENT'; sentAt = now_();
    }
  } catch (e) { status = 'FAILED: ' + e.message; }
  append_('Notifications', { created_at: now_(), channel: channel, target: cfg.LINE_TARGET_ID || '', message: message, status: status, sent_at: sentAt });
}

/** รันครั้งเดียวหลังติดตั้ง เพื่อขอสิทธิ์และตรวจการเชื่อมต่อชีต Register */
function setupCheck() {
  ensureOrderSheets_();
  try { installPetitionTriggers(); } catch (e) { console.log('ตั้งเวลาดึงคำร้องไม่ได้: ' + e); }
  try { console.log('คำร้อง ผบส. ที่รอจ่ายของ: ' + readPetitions_().length + ' รายการ'); } catch (e) { console.log('อ่านชีตคำร้อง ผบส. ไม่ได้: ' + e); }
  ensureCtSplit_();
  const cfg = config_();
  const reg = reg_(true);
  console.log('Register rows: ' + reg.values.length + ' | ไม่มีสถานะ (ถือว่าอนุมัติแล้ว): ' + reg.values.filter(v => !regGet_(reg, v, 'สถานะบัญชี')).length +
    ' | รออนุมัติ: ' + reg.values.filter(v => regGet_(reg, v, 'สถานะบัญชี') === ST_PENDING).length);
  console.log('อีเมลขออนุมัติจะส่งถึง: ' + adminEmails_());
  console.log('Items rows: ' + (sh_('Items').getLastRow() - 1));
  folder_('PHOTO_FOLDER_ID', 'รูปหลักฐาน');
  folder_('IMPORT_FOLDER_ID', 'ไฟล์ IQ09 ที่นำเข้า');
  const root = folder_('COUNT_PHOTO_FOLDER_ID', 'รูปตรวจนับพัสดุ');
  Object.keys(CATEGORY_FOLDER).forEach(k => { if (!root.getFoldersByName(CATEGORY_FOLDER[k]).hasNext()) root.createFolder(CATEGORY_FOLDER[k]); });
  ensureSheet_('ItemPhotos', PHOTO_HEADER);
  ensureHeaders_('CountLines', ['photo_url', 'latitude', 'longitude']);
  console.log('อีเมลคงเหลือวันนี้: ' + MailApp.getRemainingDailyQuota());
  ensureSheet_('AuthLog', ['timestamp', 'username', 'action', 'email', 'result']);
  console.log('API_URL สำหรับ config.js (GitHub Pages): ' + ScriptApp.getService().getUrl());
  console.log('FRONTEND_URL (หน้าเว็บ GitHub Pages): ' + (frontendUrl_() || '(ยังไม่ได้ตั้ง)'));
  console.log('พร้อมใช้งาน');
}

// ===================== เชื่อมกับระบบมอบหมายงาน (ตั้งแต่ 2026-12-19.1) =====================
/* ผู้ใช้จากระบบมอบหมายงาน (w) = { id, username, name, affil, pmt, approver }
 *   pmt = เจ้าหน้าที่ ผมต. หรือผู้มีอำนาจอนุมัติของระบบมอบหมายงาน */
let CTX_ = null;
const EMBED_BLOCKED = ['logout', 'myAccount', 'requestEmailVerify', 'confirmEmail', 'setUserEmail'];   /* บัญชี/อีเมล จัดการที่ระบบมอบหมายงาน */
/** ผู้ใช้ระบบพัสดุจากชีต Users เดิม: เจ้าหน้าที่ ผมต. ที่ยังไม่มีแถว = สร้างเป็นผู้เบิกให้อัตโนมัติ (เหมือนเข้าระบบพัสดุครั้งแรก)
 *  สังกัดอื่นใช้ได้เฉพาะคนที่มีแถวใน Users อยู่แล้ว (ผู้อนุมัติระบบพัสดุเพิ่มได้ที่เมนู ผู้ใช้) */
function invUserOf_(w, create) {
  if (w.viewer) return { id: w.id, username: w.username, name: w.name, position: w.affil || '', role: ROLE.VIEWER };
  const local = findRow_('Users', 'emp_id', w.id);
  if (local && String(local.active).toUpperCase() === 'FALSE') return null;
  if (!local) {
    if (!w.pmt) return null;
    if (create) append_('Users', { emp_id: w.id, full_name: w.name, position: w.affil || '', role: ROLE.REQUESTER, active: 'TRUE',
      note: 'สร้างอัตโนมัติเมื่อเข้าเมนูพัสดุครั้งแรก (ระบบมอบหมายงาน)', updated_at: now_() });
  }
  /* 2026-12-21.1 prad: ผู้มีสิทธิ์อนุมัติของระบบมอบหมายงาน เข้าดูได้ทุกเมนู = ผู้อนุมัติระบบพัสดุด้วย */
  return { id: w.id, username: w.username, name: (local && local.full_name) || w.name,
    position: (local && local.position) || w.affil || '', role: w.approver ? ROLE.APPROVER : (local && local.role) || ROLE.REQUESTER };
}
/** จุดเรียกเดียวจากระบบมอบหมายงาน: action ของหน้าเว็บพัสดุเดิม (ส่งมาเป็น inv.<action>) */
function run_(w, action, p) {
  p = p || {};
  CTX_ = w;
  const user = invUserOf_(w, true);
  if (!user) throw new Error('บัญชีนี้ยังไม่มีสิทธิ์ใช้ระบบเบิกจ่ายพัสดุ (หรือถูกปิดการใช้งาน) ติดต่อผู้อนุมัติระบบพัสดุ');
  if (action === 'photoData') return photoData_(p);
  try { ensureCtSplit_(); } catch (e) { console.error('แยก CT: ' + e); }
  if (action === 'config') return Object.assign(publicConfig_(), { appUrl: woAppUrl_() });   /* ลิงก์เปิดนอกแอป = ระบบมอบหมายงาน */
  if (EMBED_BLOCKED.indexOf(action) >= 0) throw new Error('จัดการบัญชีได้ที่ระบบมอบหมายงาน');
  const fn = ACTIONS[action];
  if (!fn) throw new Error('ไม่รู้จักคำสั่ง: ' + action);
  if (user.role === ROLE.VIEWER && VIEWER_ACTIONS.indexOf(action) < 0) throw new Error('บัญชีนี้ดูสถานะการจ่ายงานได้อย่างเดียว');
  return fn(user, p);
}
/** ผบส. (VIEWER): เปิดดูรายการใบสั่ง/คำร้องและสถานะการจ่ายงานได้ แต่แก้ไขไม่ได้ */
const VIEWER_ACTIONS = ['me', 'listOrders', 'getOrder', 'kitOptions', 'stockList', 'laborGet', 'laborOptions', 'materials'];
/** ดึงคำร้องจากชีต ผบส. ตามรอบเวลา: ปิดไว้ (ใบสั่งมาจากเมนูส่งคำร้องแหล่งเดียว) เปิดได้ด้วย Config PETITION_SYNC = TRUE */
function petitionSyncOn_() { return String(config_().PETITION_SYNC || '').toUpperCase() === 'TRUE'; }
function canAck_(user) { return !!(CTX_ && CTX_.pmt) || [ROLE.ISSUER, ROLE.APPROVER].indexOf(user && user.role) >= 0; }

// ---------- คำร้องงานจ้างเหมาติดตั้ง/รื้อถอนมิเตอร์ = ใบสั่งในชีต Orders (source WEBAPP) ----------
const CR_SRC = 'WEBAPP';
const CR_COLS = ['req_seq', 'received_iso', 'req_type', 'req_type_other', 'group_id', 'created_by_id', 'created_affil', 'ack_at', 'ack_by', 'updated_at', 'updated_by'];
const CR_LABEL = { SUBMITTED: 'รอ ผมต.รับทราบ', ACKNOWLEDGED: 'ผมต.รับทราบแล้ว รอจ่ายพัสดุ', DISPATCHED: 'จ่ายพัสดุแล้วเสร็จ', CANCELLED: 'ยกเลิก' };
function crStatusOf_(o) {
  if (o.status === ORDER_ST.CANCELLED) return 'CANCELLED';
  if (o.status === ORDER_ST.ISSUED) return 'DISPATCHED';
  return o.ack_at ? 'ACKNOWLEDGED' : 'SUBMITTED';
}
function crRows_() { ensureOrderSheets_(); return table_('Orders').rows.filter(o => o.source === CR_SRC); }
function crFind_(no) {
  ensureOrderSheets_();
  const o = findRow_('Orders', 'order_no', String(no || '').trim());
  if (!o || o.source !== CR_SRC) throw new Error('ไม่พบคำร้อง ' + no);
  return o;
}
function crTypeTxt_(t, other) { return t === CR_OTHER ? CR_OTHER + (other ? ' (' + other + ')' : '') : t; }
function crThDate_(iso) { const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? (+m[3]) + '/' + (+m[2]) + '/' + (+m[1] + 543) : String(iso || ''); }
function crCanSee_(w, o) { return w.pmt || o.created_by_id === w.id || (!!o.created_affil && affilKey_(o.created_affil) === affilKey_(w.affil)); }
/** ผู้กรอกแก้ไขได้จนกว่า ผมต. รับทราบ / เจ้าหน้าที่ ผมต. และผู้อนุมัติแก้ไขได้ทุกสถานะ ยกเว้นยกเลิกแล้ว */
function crCanEdit_(w, o) {
  const st = crStatusOf_(o);
  if (st === 'CANCELLED') return false;
  return w.pmt || (st === 'SUBMITTED' && o.created_by_id === w.id);
}
function crCanCancel_(w, o) {
  const st = crStatusOf_(o);
  if (st === 'CANCELLED' || st === 'DISPATCHED') return false;
  return w.pmt || (st === 'SUBMITTED' && o.created_by_id === w.id);
}
function crLog_(o, txt, name) { return (o && o.note ? o.note + ' | ' : '') + txt + ' ' + now_() + (name ? ' โดย ' + name : ''); }
function crLines_(no) { return table_('OrderLines').rows.filter(l => l.order_no === no && l.status !== 'REMOVED' && l.status !== 'RETURNED'); }
function crOut_(o) {
  const st = crStatusOf_(o);
  return { req_no: o.order_no, seq: o.req_seq, received_date: o.received_iso, ca: o.ca_no, cust_name: o.customer_name, phone: o.phone, address: o.address,
    req_type: o.req_type, req_type_other: o.req_type_other, typeText: o.petition_type || crTypeTxt_(o.req_type, o.req_type_other), amount: o.amount,
    note: o.source_note, group_id: o.group_id, status: st, statusLabel: CR_LABEL[st], created_at: o.created_at, created_by_id: o.created_by_id,
    created_by_name: o.created_by, created_affil: o.created_affil, ack_at: o.ack_at, ack_by: o.ack_by, updated_at: o.updated_at, updated_by: o.updated_by,
    issued_at: o.issued_at, issued_by: o.issued_by, dispatch: o.dispatch, dispatchLabel: o.dispatch && DISPATCH[o.dispatch] ? DISPATCH[o.dispatch].label : '',
    cancelled_at: o.status === ORDER_ST.CANCELLED ? o.cancelled_at : '', cancelled_by: o.status === ORDER_ST.CANCELLED ? o.cancelled_by : '',
    log: o.note };
}
/** คำร้องใหม่: c = ข้อมูลร่วม (ตรวจแล้ว), items = [{type, other, amount}] → ใบสั่ง 1 ใบต่อ 1 ประเภท ลำดับที่ต่อจากวันที่รับคำร้องเดียวกัน */
function crCreate_(w, c, items) {
  return withLock_(() => {
    const rows = crRows_(), all = table_('Orders').rows, ts = now_();
    let seq = rows.filter(o => o.received_iso === c.received_date).reduce((m, o) => Math.max(m, +o.req_seq || 0), 0) + 1;
    const prefix = 'ORD-' + today_() + '-';
    let n = all.reduce((m, o) => String(o.order_no).indexOf(prefix) === 0 ? Math.max(m, +String(o.order_no).slice(prefix.length) || 0) : m, 0);
    const group = prefix + ('00' + (n + 1)).slice(-3);
    const objs = items.map(i => ({
      order_no: prefix + ('00' + (++n)).slice(-3), source: CR_SRC, source_key: '', received_date: crThDate_(c.received_date), received_iso: c.received_date,
      ca_no: c.ca, customer_name: c.cust_name, phone: c.phone, address: c.address, petition_type: crTypeTxt_(i.type, i.other),
      req_type: i.type, req_type_other: i.other, amount: i.amount, source_note: c.note, status: ORDER_ST.WAITING,
      created_at: ts, created_by: w.name, created_by_id: w.id, created_affil: w.affil || '', req_seq: seq++, group_id: items.length > 1 ? group : '',
      updated_at: ts, updated_by: w.name, note: 'ส่งคำร้องผ่านเว็บ ' + ts + ' โดย ' + w.name + (w.affil ? ' (' + w.affil + ')' : '')
    }));
    appendMany_('Orders', objs);
    return { saved: objs.map(o => o.order_no), seqs: objs.map(o => o.req_seq) };
  });
}
function crUpdate_(w, no, c, ty, amount) {
  return withLock_(() => {
    const o = crFind_(no);
    if (!crCanEdit_(w, o)) throw new Error(crStatusOf_(o) === 'CANCELLED' ? 'คำร้องนี้ถูกยกเลิกแล้ว' : 'ผมต. รับทราบคำร้องนี้แล้ว แก้ไขได้เฉพาะผู้มีอำนาจอนุมัติและเจ้าหน้าที่ ผมต.');
    const patch = { received_date: crThDate_(c.received_date), received_iso: c.received_date, ca_no: c.ca, customer_name: c.cust_name, phone: c.phone,
      address: c.address, source_note: c.note, req_type: ty.type, req_type_other: ty.other, petition_type: crTypeTxt_(ty.type, ty.other), amount: amount,
      updated_at: now_(), updated_by: w.name, note: crLog_(o, 'แก้ไขคำร้อง', w.name) };
    if (c.received_date !== o.received_iso)
      patch.req_seq = crRows_().filter(x => x.order_no !== o.order_no && x.received_iso === c.received_date).reduce((m, x) => Math.max(m, +x.req_seq || 0), 0) + 1;
    update_('Orders', o._row, patch);
    return { saved: [o.order_no] };
  });
}
function crList_(w, p) {
  p = p || {};
  const q = String(p.q || '').trim().toLowerCase(), month = String(p.month || '');
  let rows = crRows_().filter(o => crCanSee_(w, o));
  if (p.view === 'mine') rows = rows.filter(o => o.created_by_id === w.id);
  if (p.status) rows = rows.filter(o => String(p.status).split(',').indexOf(crStatusOf_(o)) >= 0);
  if (month) rows = rows.filter(o => String(o.received_iso).slice(0, 7) === month);
  if (q) rows = rows.filter(o => [o.order_no, o.ca_no, o.customer_name, o.phone, o.address, o.petition_type, o.source_note].join(' ').toLowerCase().indexOf(q) >= 0);
  rows.sort((a, b) => String(b.received_iso).localeCompare(String(a.received_iso)) || (+b.req_seq || 0) - (+a.req_seq || 0));
  const cnt = {};
  table_('OrderLines').rows.forEach(l => { if (l.status !== 'REMOVED' && l.status !== 'RETURNED') cnt[l.order_no] = (cnt[l.order_no] || 0) + (+l.qty || 1); });
  if (p.export) {   /* ส่งออก Excel (2026-12-22.5): ทุกรายการตามตัวกรองและสิทธิ์ของผู้ใช้ สถานะ ณ เวลาที่กด */
    return { at: now_(), labels: CR_LABEL, total: rows.length, rows: rows.map(o => { const x = crOut_(o); delete x.log; x.wo_no = o.self_wo || o.wo_no || ''; x.lines = cnt[o.order_no] || 0; return x; }) };
  }
  return { total: rows.length, rows: rows.slice(0, 500).map(o => Object.assign(crOut_(o), { canEdit: crCanEdit_(w, o), lines: cnt[o.order_no] || 0 })) };
}
function crGet_(w, p) {
  const o = crFind_(p.req_no);
  if (!crCanSee_(w, o)) throw new Error('ไม่มีสิทธิ์ดูคำร้องนี้');
  const x = crOut_(o);
  x.canEdit = crCanEdit_(w, o);
  x.canCancel = crCanCancel_(w, o);
  x.lines = crLines_(o.order_no).map(l => ({ serial: l.serial, material_code: l.material_code, description: l.description, category: l.category, qty: l.qty, status: l.status, added_by: l.added_by }));
  x.siblings = o.group_id ? crRows_().filter(s => s.group_id === o.group_id && s.order_no !== o.order_no)
    .map(s => ({ req_no: s.order_no, seq: s.req_seq, typeText: s.petition_type, status: crStatusOf_(s), statusLabel: CR_LABEL[crStatusOf_(s)] })) : [];
  return x;
}
/** ยกเลิกคำร้อง: พัสดุที่จองไว้กลับเป็นคงคลัง ใบสั่งเปลี่ยนเป็น ยกเลิก */
function crCancel_(w, p) {
  return withLock_(() => {
    const o = crFind_(p.req_no);
    if (crStatusOf_(o) === 'DISPATCHED') throw new Error('คำร้องนี้จ่ายพัสดุแล้ว ต้องให้ผู้จ่ายของกด "ยกเลิกการจ่าย" ก่อน');
    if (!crCanCancel_(w, o)) throw new Error('ยกเลิกคำร้องนี้ไม่ได้ (ผมต. รับทราบแล้ว ติดต่อเจ้าหน้าที่ ผมต.)');
    const why = clean_(p.reason);
    if (!why) throw new Error('กรุณาระบุเหตุผลที่ยกเลิก');
    const back = [];
    table_('OrderLines').rows.filter(l => l.order_no === o.order_no && l.status === 'RESERVED').forEach(l => {
      if (l.serial) releaseSerial_(l.serial, o.order_no);
      back.push(l.serial || (l.description + ' x' + l.qty));
      update_('OrderLines', l._row, { status: 'REMOVED', note: (l.note ? l.note + ' | ' : '') + 'ยกเลิกคำร้อง ' + now_() });
    });
    update_('Orders', o._row, { status: ORDER_ST.CANCELLED, cancelled_at: now_(), cancelled_by: w.name, updated_at: now_(), updated_by: w.name,
      note: crLog_(o, 'ยกเลิกคำร้อง เหตุผล: ' + why + (back.length ? ' (คืนพัสดุ: ' + back.join(', ') + ')' : ''), w.name) });
    return { returned: back.length };
  });
}
/** ผมต. กดรับทราบ (หลายใบพร้อมกันได้) หลังจากนี้ผู้กรอกแก้ไขเองไม่ได้ */
function crAck_(w, p) {
  if (!w || !w.pmt) throw new Error('เฉพาะเจ้าหน้าที่ ผมต. และผู้มีอำนาจอนุมัติ');
  const nos = [].concat(p.req_nos || p.req_no || p.order_no || []);
  if (!nos.length) throw new Error('กรุณาเลือกคำร้อง');
  return withLock_(() => {
    let n = 0;
    nos.forEach(no => {
      const o = crFind_(no);
      if (crStatusOf_(o) !== 'SUBMITTED') return;
      update_('Orders', o._row, { ack_at: now_(), ack_by: w.name, note: crLog_(o, 'ผมต. รับทราบคำร้อง', w.name) });
      n++;
    });
    return { acknowledged: n };
  });
}
function crAutoAck_(u, no) {
  const o = findRow_('Orders', 'order_no', no);
  if (!o || o.source !== CR_SRC || o.ack_at) return;
  update_('Orders', o._row, { ack_at: now_(), ack_by: u.name, note: crLog_(o, 'ผมต. รับทราบคำร้อง (อัตโนมัติเมื่อเพิ่มพัสดุ/จ่ายของ)', u.name) });
}
/** ผลตรวจสอบมิเตอร์ชำรุดจากระบบมอบหมายงาน → ใบสั่งเบิกอุปกรณ์ (รับทราบอัตโนมัติ รอจ่ายของ) 2026-12-19.5 */
function woDamaged_(w, d) {
  return withLock_(() => {
    ensureOrderSheets_(); ensureHeaders_('Orders', ['wo_no', 'wo_pea']);
    const ex = table_('Orders').rows.find(o => o.source_key === d.key && o.status !== ORDER_ST.CANCELLED);
    const ts = now_(), pt = 'เปลี่ยนมิเตอร์ชำรุด' + (d.cause ? ' (' + d.cause + ')' : '');
    if (d.on) {
      if (ex) {
        if (ex.status === ORDER_ST.WAITING && ex.petition_type !== pt)
          update_('Orders', ex._row, { petition_type: pt, source_note: d.note, updated_at: ts, updated_by: w.name, note: crLog_(ex, 'แก้ไขสาเหตุชำรุดตามผลตรวจสอบ', w.name) });
        return { order_no: ex.order_no, text: 'ใบสั่งเบิกอุปกรณ์ ' + ex.order_no + ' (มีอยู่แล้ว)' };
      }
      const today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'), all = table_('Orders').rows, prefix = 'ORD-' + today_() + '-';
      const seq = crRows_().filter(o => o.received_iso === today).reduce((m, o) => Math.max(m, +o.req_seq || 0), 0) + 1;
      const n = all.reduce((m, o) => String(o.order_no).indexOf(prefix) === 0 ? Math.max(m, +String(o.order_no).slice(prefix.length) || 0) : m, 0) + 1;
      const no = prefix + ('00' + n).slice(-3);
      append_('Orders', { order_no: no, source: CR_SRC, source_key: d.key, received_date: crThDate_(today), received_iso: today,
        ca_no: String(d.ca || '').replace(/\s/g, ''), customer_name: d.name, phone: '', address: d.addr, petition_type: pt, req_type: CR_OTHER, req_type_other: 'เปลี่ยนมิเตอร์ชำรุด',
        amount: '', source_note: d.note, status: ORDER_ST.WAITING, created_at: ts, created_by: w.name, created_by_id: w.id, created_affil: w.affil || '',
        req_seq: seq, group_id: '', ack_at: ts, ack_by: 'อัตโนมัติ (ใบสั่งงาน ' + d.wo_no + ')', updated_at: ts, updated_by: w.name,
        note: 'สร้างอัตโนมัติจากผลตรวจสอบมิเตอร์ชำรุด ใบสั่งงาน ' + d.wo_no + ' PEA ' + (d.pea || '-') + ' ' + ts + ' โดย ' + w.name, wo_no: d.wo_no, wo_pea: d.pea });
      return { order_no: no, created: true, text: 'สร้างใบสั่งเบิกอุปกรณ์ ' + no + ' ให้อัตโนมัติแล้ว (แนบแบบฟอร์มตรวจสอบมิเตอร์)' };
    }
    if (!ex) return null;
    if (ex.status === ORDER_ST.WAITING && !crLines_(ex.order_no).length) {
      update_('Orders', ex._row, { status: ORDER_ST.CANCELLED, cancelled_at: ts, cancelled_by: w.name, updated_at: ts, updated_by: w.name,
        note: crLog_(ex, 'ยกเลิกอัตโนมัติ: ผลตรวจสอบมิเตอร์เปลี่ยนเป็นไม่ชำรุด', w.name) });
      return { order_no: ex.order_no, cancelled: true, text: 'ยกเลิกใบสั่งเบิกอุปกรณ์ ' + ex.order_no + ' แล้ว (ผลไม่ใช่ชำรุด)' };
    }
    return { order_no: ex.order_no, text: 'ใบสั่งเบิกอุปกรณ์ ' + ex.order_no + ' มีพัสดุจอง/จ่ายแล้ว กรุณาแจ้ง ผมต. ให้ยกเลิกเอง' };
  });
}
/** พัสดุที่จองไว้ในใบสั่งกลับเป็นคงคลัง → รายชื่อที่คืน */
function releaseLines_(no, why) {
  const back = [];
  table_('OrderLines').rows.filter(l => l.order_no === no && l.status === 'RESERVED').forEach(l => {
    if (l.serial) releaseSerial_(l.serial, no);
    back.push(l.serial || (l.description + ' x' + l.qty));
    update_('OrderLines', l._row, { status: 'REMOVED', note: (l.note ? l.note + ' | ' : '') + why + ' ' + now_() });
  });
  return back;
}
const isDmg_ = o => String(o.source_key || '').indexOf('DMG:') === 0;
/** ยกเลิกใบเบิกจากผลมิเตอร์ชำรุดที่ยังไม่จ่ายของ → สถานะ ยกเลิก (ไม่ค้างในรายการรอจ่ายของ) */
function dmgCancel_(w, o, why) {
  const back = releaseLines_(o.order_no, 'ยกเลิกใบสั่ง'), ts = now_();
  update_('Orders', o._row, { status: ORDER_ST.CANCELLED, cancelled_at: ts, cancelled_by: w.name, updated_at: ts, updated_by: w.name,
    note: crLog_(o, 'ยกเลิกใบเบิก: ' + why + (back.length ? ' (คืนพัสดุ: ' + back.join(', ') + ')' : ''), w.name) });
  return back;
}
/** ใบสั่งงานถูกยกเลิก (peas = null) หรือใบสั่งย่อยถูกลบ (peas = หมายเลขที่ลบ) → ยกเลิกใบเบิกของงานนั้น 2026-12-22.6 */
function woDropReqs_(w, d) {
  return withLock_(() => {
    ensureOrderSheets_();
    const pre = 'DMG:' + d.wo_no + ':', out = { cancelled: [], issued: [] };
    table_('Orders').rows.filter(o => isDmg_(o) && o.source_key.indexOf(pre) === 0 && (!d.peas || d.peas.indexOf(o.source_key.slice(pre.length)) >= 0)).forEach(o => {
      if (o.status === ORDER_ST.WAITING) { dmgCancel_(w, o, d.why); out.cancelled.push(o.order_no); }
      else if (o.status === ORDER_ST.ISSUED) out.issued.push(o.order_no);
    });
    /* ใบสั่งงานที่สร้างจากคำร้อง: คำร้องของผู้ใช้ไฟคงไว้ แจ้งเฉพาะที่จ่ายของไปแล้ว */
    const cr = d.cr_order_no ? findRow_('Orders', 'order_no', d.cr_order_no) : null;
    if (cr && cr.status === ORDER_ST.ISSUED) out.issued.push(cr.order_no);
    return out;
  });
}
function woOpenDamaged_() {
  return table_('Orders').rows.filter(o => isDmg_(o) && o.status === ORDER_ST.WAITING).map(o => { const k = o.source_key.split(':'); return { wo_no: k[1], pea: k.slice(2).join(':') }; });
}
/* ===== สรุปคำร้องสำหรับหน้าภาพรวมการดำเนินการ (2026-12-26.8): นับจำนวนอย่างเดียว ไม่มีข้อมูลผู้ใช้ไฟ =====
 * แหล่งข้อมูล = ชีตรับส่งคำร้องของ ผบส. (แท็บรายเดือน + คอลัมน์สถานะของแผนกมิเตอร์ที่ ผมต. กรอก) รวมกับคำร้องจากเมนูส่งคำร้อง
 * ไม่ใช้แถว source "ผบส." ในชีต Orders เพราะดึงมาเฉพาะแถวที่สถานะว่าง และไม่อัปเดตเมื่อกรอกสถานะในชีตเอง */
const PET_DMG = 'เปลี่ยนมิเตอร์ชำรุด';
const PET_TYPES = [[/ยกเลิ/, 'ยกเลิกการใช้ไฟฟ้า'], [/ชำรุด/, PET_DMG], [/สาธารณะ/, 'ขอใช้ไฟสาธารณะ'], [/ชค|ชั่วคราว/, 'ขอใช้ไฟฟ้าชั่วคราว'], [/ใหม่/, 'ติดตั้งมิเตอร์ใหม่'],
  [/เพิ่ม/, 'เพิ่มขนาดมิเตอร์'], [/ต่อกลับ/, 'ขอต่อกลับมิเตอร์'], [/ย้าย/, 'ขอย้ายจุดติดตั้งมิเตอร์'], [/ประเภท|TOU/i, 'เปลี่ยนประเภทการคิดเงิน']];
/** ข้อความประเภทในชีต (พิมพ์เอง มีสระ/วรรณยุกต์ซ้ำ) → ประเภทมาตรฐาน ; หลายประเภทในแถวเดียว เช่น "เพิ่ม + TOU" นับ 1 รายในประเภทแรกที่ตรงตามลำดับข้างบน */
function petType_(txt, other) {
  const t = String(txt || '').replace(/\s+/g, '').replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]{2,}/g, m => m.split('').filter((c, i, l) => l.indexOf(c) === i).join('')), r = PET_TYPES.find(x => x[0].test(t));
  return r ? r[1] : other;
}
/** สถานะที่ ผมต. กรอกในชีต → C ผู้รับเหมา / S ผมต. (ตามด้วย D = แล้วเสร็จ) / N ยังไม่จ่ายงาน / U ไม่มีข้อมูลผู้ดำเนินการ */
function petState_(st) {
  if (!st) return 'N';
  const d = /แล้วเสร็จ|เรียบร้อย/.test(st) ? 'D' : '';
  return /ผู้รับจ้าง|ผู้รับเหมา/.test(st) ? 'C' + d : /ผมต/.test(st) ? 'S' + d : 'U';
}
/** นับคำร้องในแท็บของเดือน → { "ประเภท|สถานะ": จำนวน } แคช 10 นาที (เดือนก่อนหน้านั้น 6 ชม.) ; แท็บที่ไม่มีคอลัมน์สถานะ = U */
function petTab_(ss, sh, ym, other) {
  const c = CacheService.getScriptCache(), key = 'PETN_' + ym, hit = c.get(key);
  if (hit) return JSON.parse(hit);
  const out = {}, n = sh.getLastRow();
  if (n > 1) {
    const v = sh.getRange(1, 1, n, Math.min(sh.getLastColumn(), 12)).getDisplayValues(), h = v[0].map(x => String(x).trim()), col = t => h.findIndex(x => x.indexOf(t) === 0);
    const cs = [col('หมายเลขผู้ใช้ไฟ'), col('ชื่อผู้ใช้ไฟ'), col('ที่อยู่'), col('ประเภทคำร้อง')], cSt = col('สถานะ');
    if (cs[3] < 0) throw new Error('ไม่พบคอลัมน์ ประเภทคำร้อง ในแท็บ ' + sh.getName());
    let prev = '';
    for (let i = 1; i < v.length; i++) {
      const g = k => k >= 0 ? String(v[i][k] || '').trim() : '';
      if (!cs.some(g)) continue;
      const ty = g(cs[3]) || prev; prev = ty;   // แถวต่อเนื่อง (หลายจุด) ไม่ได้พิมพ์ประเภทซ้ำ
      const k = petType_(ty, other) + '|' + (cSt < 0 ? 'U' : petState_(g(cSt))); out[k] = (out[k] || 0) + 1;
    }
  }
  const age = (new Date().getFullYear() - +ym.slice(0, 4)) * 12 + new Date().getMonth() + 1 - +ym.slice(5);
  c.put(key, JSON.stringify(out), age > 1 ? 21600 : 600);
  return out;
}
function crOverview_(period, types, other) {
  ensureOrderSheets_();
  const zero = () => ({ total: 0, CONTRACTOR: 0, SELF: 0, UNKNOWN: 0, WAIT: 0, cDone: 0, sDone: 0 }), all = zero(), dmg = zero(), byType = {};
  let cancelled = 0, sheet = 0, web = 0, sheetErr = '';
  const add = (y, k, n) => { const f = k[0]; y.total += n; y[f === 'C' ? 'CONTRACTOR' : f === 'S' ? 'SELF' : f === 'N' ? 'WAIT' : 'UNKNOWN'] += n; if (k === 'CD') y.cDone += n; if (k === 'SD') y.sDone += n; };
  const both = (t, k, n) => { add(all, k, n); add(byType[t] = byType[t] || zero(), k, n); };
  try {
    const ss = SpreadsheetApp.openById(String(config_().PETITION_SHEET_ID || PETITION_SHEET_DEFAULT).trim());
    ss.getSheets().forEach(sh => {
      const m = String(sh.getName()).trim().match(/^(\S+) (\d{4})$/), mo = m ? TH_MONTHS.indexOf(m[1]) : -1; if (mo < 0) return;
      const ym = (+m[2] - 543) + '-' + ('0' + (mo + 1)).slice(-2);
      if (period !== 'all' && ym.indexOf(period) !== 0) return;
      const t = petTab_(ss, sh, ym, other); Object.keys(t).forEach(k => { const x = k.split('|'); sheet += t[k]; both(x[0], x[1], t[k]); });
    });
  } catch (e) { sheetErr = String(e && e.message || e); console.warn('อ่านชีตคำร้อง ผบส.: ' + sheetErr); }
  crRows_().forEach(o => {
    if (period !== 'all' && String(o.received_iso || o.created_at).indexOf(period) !== 0) return;
    const d = isDmg_(o), st = crStatusOf_(o);
    if (st === 'CANCELLED') { if (!d) cancelled++; return; }
    const k = st !== 'DISPATCHED' ? 'N' : o.dispatch === 'CONTRACTOR' ? (o.ct_done_date ? 'CD' : 'C') : o.dispatch === 'SELF' ? 'S' : 'U';
    if (d) return add(dmg, k, 1);
    web++; both(types.indexOf(o.req_type) >= 0 ? o.req_type : other, k, 1);
  });
  const order = types.filter(t => t !== other).concat(PET_DMG, other);
  return { all: all, dmg: dmg, cancelled: cancelled, sheet: sheet, web: web, sheetErr: sheetErr, types: order.filter(t => byType[t]).map(t => Object.assign({ type: t }, byType[t])) };
}
function crCounts_() {
  const rows = crRows_().map(crStatusOf_);
  return { crToAck: rows.filter(s => s === 'SUBMITTED').length, crToDispatch: rows.filter(s => s === 'ACKNOWLEDGED').length };
}

// ===================== ค่าแรงจ้างเหมาติดตั้ง/รื้อถอนมิเตอร์ (ตั้งแต่ 2026-12-19.7) =====================
/* ราคากลาง + Activity type + วงเงิน เก็บแยกตามปีสัญญา (Config CT_YEAR ในไฟล์พัสดุ ค่าเริ่มต้น 2570)
 *   LaborRates  1 แถว = 1 ลักษณะงาน (6 ช่อง: พื้นที่ปกติ/พิเศษ x 1 เฟส/3 เฟส/3 เฟส E) ช่องว่าง = ยังไม่มีข้อมูล
 *   LaborBudget 1 แถว = 1 ปี
 *   OrderLabor  ลักษณะงานที่เลือกในใบสั่ง (หน้า ผมต.จ่ายงาน)
 * ราคาในใบสั่งอิงตารางค่าแรงล่าสุดจนกว่าจะบันทึกผลงานผู้รับจ้าง ณ ตอนนั้นจึงล็อกรหัสและราคา แล้วหักจากวงเงิน */
const LABOR_JOBS = {"1": "ติดตั้งมิเตอร์ โดยใช้อุปกรณ์ลงทุนใหม่ทั้งหมด", "2": "ติดตั้งมิเตอร์ เครื่องที่ 2,3,4 โดยใช้อุปกรณ์เพิ่มเติมจากอุปกรณ์ลงทุนเดิม", "3": "ย้ายจุดติดตั้ง โดยใช้อุปกรณ์ลงทุนใหม่ทั้งหมด", "4": "ย้ายจุดติดตั้ง เครื่องที่ 2,3,4 โดยใช้อุปกรณ์เพิ่มเติมจากอุปกรณ์ลงทุนเดิม", "5": "สับเปลี่ยนมิเตอร์ โดยใช้อุปกรณ์ลงทุนเดิม", "6": "รื้อถอน - เลิกใช้ไฟ", "7": "งานปลดสาย/ต่อสาย และตัดกลับมิเตอร์/ต่อกลับมิเตอร์ อุปกรณ์ลงทุนเดิม", "8": "เชื่อมสาย/ปลดสาย กรณีเหมาจ่ายไม่ติดตั้งมิเตอร์ และกรณีสลับเฟส", "9": "งานสับเปลี่ยนอุปกรณ์ประกอบมิเตอร์ (กรณีจำเป็นเร่งด่วน/ไม่มีแผนงานรองรับ)", "10": "งานเพิ่มขนาด หรือลดขนาดที่จำเป็นต้องเปลี่ยนขนาดสาย", "11": "งานมิเตอร์และอุปกรณ์ประกอบชำรุดจำเป็นต้องรื้อถอนและติดตั้งใหม่ทั้งหมด", "12": "ติดตั้งกราวด์ ต่อจุดมิเตอร์ (มิเตอร์ 3 เฟส)", "13": "ค่าแรงในการรื้อถอนตู้มิเตอร์ 3 เฟส"};
const LABOR_SEED = [
  ["1-1", 1, "บนเสา", ["MI1101", "MI3101", "MIE103", "MI1201", "MI3201", "MIE123"], [211, 326, 269, 316, 489, 403], ""],
  ["1-2", 1, "เมนชายคา", ["MI1105", "MI3103", "", "MI1205", "MI3203", ""], [125, 197, "", 187, 295, ""], ""],
  ["1-3", 1, "อาคารชุด (คอนโดมิเนียม)", ["", "", "", "", "", ""], [67, 82, "", "", "", ""], "มีราคากลางพื้นที่ปกติ แต่ไม่มี Activity type รอกรอกรหัส และราคา/รหัสพื้นที่พิเศษ"],
  ["2-1", 2, "บนเสา", ["MI1102", "", "", "MI1202", "", ""], [159, "", "", 238, "", ""], ""],
  ["2-2", 2, "เมนชายคา / ตู้มิเตอร์ UG", ["MI1106", "", "", "MI1206", "", ""], [84, 116, "", 126, 174, ""], "3 เฟส: มีราคากลาง แต่ไฟล์ Activity type ไม่มีรหัส รอกรอกรหัส"],
  ["2-3", 2, "อาคารชุด", ["MI1109", "MI3105", "", "MI1209", "MI3205", ""], ["", "", "", "", "", ""], "มีรหัส แต่ไฟล์ราคากลางไม่มีราคาของรายการนี้ รอกรอกราคา"],
  ["3-1", 3, "บนเสา", ["MI1110", "MI3106", "MIE303", "MI1210", "MI3206", "MIE333"], [263, 413, 326, 394, 619, 489], ""],
  ["3-2", 3, "เมนชายคา", ["MI1111", "MI3107", "", "MI1211", "MI3207", ""], [151, 244, "", 226, 366, ""], ""],
  ["4-1", 4, "บนเสา", ["MI1115", "", "", "MI1215", "", ""], [171, "", "", 256, "", ""], ""],
  ["4-2", 4, "เมนชายคา / ตู้มิเตอร์ UG", ["MI1113", "", "", "MI1213", "", ""], [89, "", "", 133, "", ""], ""],
  ["5-1", 5, "บนเสา+เมนชายคา+อาคารชุด", ["MI1116", "MI3111", "", "MI1216", "MI3211", ""], [107, 154, "", 160, 231, ""], ""],
  ["6-1", 6, "บนเสา+เมนชายคา+อาคารชุด", ["MI1124", "MI3119", "", "MI1224", "MI3219", ""], [107, 154, "", 160, 231, ""], ""],
  ["7-1", 7, "ปลดสาย", ["MD1101", "MD3101", "", "MD1201", "MD3201", ""], [56, 87, "", 84, 130, ""], "งานแผนกบัญชี"],
  ["7-2", 7, "ต่อสาย", ["MD1102", "MD3102", "", "MD1202", "MD3202", ""], [56, 87, "", 84, 130, ""], "งานแผนกบัญชี"],
  ["7-3", 7, "ต่อกลับมิเตอร์", ["MD1104", "MD3104", "", "MD1204", "MD3204", ""], [56, 87, "", 84, 130, ""], "งานแผนกบัญชี"],
  ["7-4", 7, "ติดกลับมิเตอร์", ["MD1105", "MD3105", "", "MD1205", "MD3205", ""], [56, 87, "", 84, 130, ""], "งานแผนกบัญชี"],
  ["7-5", 7, "ต่อกลับ มิเตอร์ตัดฝาก", ["MI1126", "MI3121", "", "MI1226", "MI3221", ""], [56, 87, "", 84, 130, ""], "งานแผนกมิเตอร์"],
  ["8-1", 8, "เชื่อมสาย", ["MM1141", "", "", "MM1241", "", ""], ["", "", "", "", "", ""], "ไฟล์ราคากลางให้ราคาเดียวสำหรับ เชื่อมสาย/ปลดสาย 125 / 187 รอยืนยันว่าคิดแยกหรือรวม"],
  ["8-2", 8, "ปลดสาย", ["MM1142", "", "", "MM1242", "", ""], ["", "", "", "", "", ""], "ไฟล์ราคากลางให้ราคาเดียวสำหรับ เชื่อมสาย/ปลดสาย 125 / 187 รอยืนยันว่าคิดแยกหรือรวม"],
  ["9-1", 9, "สายเมนเข้ามิเตอร์ - บนเสา", ["MM1103", "MM3103", "", "MM1203", "MM3203", ""], [59, 73, "", 88, 109, ""], ""],
  ["9-2", 9, "สายเมนเข้ามิเตอร์ - เมนชายคา", ["MM1106", "MM3106", "", "MM1206", "MM3206", ""], [49, 57, "", 73, 85, ""], ""],
  ["9-3", 9, "ไม้แป้นรองสาย - บนเสา", ["MM1124", "MM3124", "", "MM1224", "MM3224", ""], ["", "", "", "", "", ""], "ไฟล์ราคากลางไม่ได้ระบุชื่อรายการนี้โดยตรง รอกรอกราคา (ราคาข้อ 9 บนเสา: 59, 73 / 88, 109)"],
  ["9-4", 9, "ไม้แป้นรองมิเตอร์ - บนเสา", ["MM1127", "MM3127", "", "MM1227", "MM3227", ""], [59, 73, "", 88, 109, ""], ""],
  ["9-5", 9, "ไม้แป้นรองมิเตอร์ - บนเสา (ไม้แป้น M4 ขนาด 120*20*2)", ["MM1130", "", "", "MM1230", "", ""], ["", "", "", "", "", ""], "ไฟล์ราคากลางไม่ได้ระบุชื่อรายการนี้โดยตรง รอกรอกราคา (ราคาข้อ 9 บนเสา: 59 / 88)"],
  ["9-6", 9, "ไม้แป้นรองมิเตอร์ - เมนชายคา", ["MM1133", "MM3130", "", "MM1233", "MM3230", ""], [49, 57, "", 73, 85, ""], ""],
  ["9-7", 9, "ตู้มิเตอร์ - บนเสา", ["", "MM3139", "", "", "MM3239", ""], ["", 73, "", "", 109, ""], ""],
  ["9-8", 9, "ตู้มิเตอร์ - เมนชายคา", ["", "MM3141", "", "", "", ""], ["", 57, "", "", 85, ""], "พื้นที่พิเศษ 3 เฟส: ต้นฉบับพิมพ์ MM3242 (ไม่เรียงตามรหัสอื่น) รอตรวจกับ SAP แล้วกรอก"],
  ["10-1", 10, "บนเสา", ["MI1119", "MI3114", "", "MI1219", "MI3214", ""], [280, 442, "", 420, 663, ""], ""],
  ["10-2", 10, "เมนชายคา", ["MI1120", "MI3115", "", "MI1220", "MI3215", ""], [194, 312, "", 291, 468, ""], ""],
  ["11-1", 11, "บนเสา", ["MM1138", "MM3135", "", "MM1238", "MM3235", ""], [280, 442, "", 420, 663, ""], ""],
  ["11-2", 11, "เมนชายคา", ["MM1140", "MM3136", "", "MM1240", "MM3236", ""], [194, 312, "", 291, 468, ""], ""],
  ["12-1", 12, "", ["", "MM3143", "", "", "", ""], ["", 100, "", "", 100, ""], "พื้นที่พิเศษ 3 เฟส: ต้นฉบับพิมพ์ MM3241 (ไม่เรียงตามรหัสอื่น) รอตรวจกับ SAP แล้วกรอก"],
  ["13-1", 13, "", ["", "MIE233", "", "", "MIE233", ""], ["", 25, "", "", 25, ""], "รหัสเดียวกันทั้งสองพื้นที่"]
];
const LABOR_SLOTS = ['n1', 'n3', 'ne', 's1', 's3', 'se'];
const LABOR_AREA = { n: 'พื้นที่ปกติ', s: 'พื้นที่พิเศษ' }, LABOR_PHASE = { 1: '1 เฟส', 3: '3 เฟส', e: '3 เฟส E' };
const LABOR_RATE_HEADER = ['year', 'row_id', 'job_no', 'job', 'sub'].concat(...LABOR_SLOTS.map(s => [s + '_code', s + '_price'])).concat(['note', 'updated_at', 'updated_by']);
const LABOR_BUDGET_HEADER = ['year', 'budget_ex', 'vat', 'budget_inc', 'updated_at', 'updated_by'];
const ORDER_LABOR_HEADER = ['id', 'order_no', 'rate_id', 'job', 'sub', 'area', 'phase', 'qty', 'status', 'added_at', 'added_by',
  'done_qty', 'act_code', 'price', 'amount', 'year', 'done_date', 'done_at', 'done_by', 'note'];
const LABOR_ORDER_COLS = ['ct_done_date', 'ct_done_at', 'ct_done_by', 'ct_note'];
const r2_ = n => Math.round((+n + Number.EPSILON) * 100) / 100;
function laborYear_() { const y = String(config_().CT_YEAR || '').trim(); return /^25\d\d$/.test(y) ? y : '2570'; }
function needLabor_() { if (!CTX_ || !CTX_.pmt) throw new Error('เฉพาะเจ้าหน้าที่ ผมต. และผู้มีอำนาจอนุมัติ'); }
function laborMoney_(v, label) {
  const s = String(v == null ? '' : v).replace(/[,\s฿]/g, '');
  if (s === '') return '';
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error(label + ' ไม่ถูกต้อง (กรอกเป็นตัวเลข ไม่ติดลบ)');
  return String(r2_(s));
}
/** เตรียมชีต และใส่ข้อมูลตั้งต้นของปีสัญญา (ปีใหม่ = คัดลอกจากปีล่าสุดที่มี ไม่คัดลอกวงเงิน) */
function laborReady_() {
  ensureSheet_('LaborRates', LABOR_RATE_HEADER); ensureSheet_('LaborBudget', LABOR_BUDGET_HEADER); ensureSheet_('OrderLabor', ORDER_LABOR_HEADER);
  const y = laborYear_();
  if (table_('LaborRates').rows.some(r => r.year === y)) return y;
  withLock_(() => {
    bump_('LaborRates');
    const all = table_('LaborRates').rows;
    if (all.some(r => r.year === y)) return;
    const last = all.map(r => r.year).sort().pop(), ts = now_();
    appendMany_('LaborRates', last ? all.filter(r => r.year === last).map(r => Object.assign(stripRow_(r), { year: y, updated_at: ts, updated_by: 'คัดลอกจากปี ' + last }))
      : LABOR_SEED.map(s => {
        const o = { year: y, row_id: s[0], job_no: s[1], job: LABOR_JOBS[s[1]], sub: s[2], note: s[5], updated_at: ts, updated_by: 'ข้อมูลตั้งต้น' };
        LABOR_SLOTS.forEach((k, i) => { o[k + '_code'] = s[3][i]; o[k + '_price'] = s[4][i]; });
        return o;
      }));
  });
  return y;
}
/** ตารางค่าแรงเป็นรายการเดี่ยว { id: 'row_id.slot' → {...} } */
function laborMap_(y) {
  const m = {};
  table_('LaborRates').rows.filter(r => r.year === y).forEach(r => LABOR_SLOTS.forEach(k => {
    const code = r[k + '_code'], price = r[k + '_price'];
    m[r.row_id + '.' + k] = { id: r.row_id + '.' + k, no: r.job_no, job: r.job, sub: r.sub, area: LABOR_AREA[k[0]], phase: LABOR_PHASE[k[1]], code: code, price: price };
  }));
  return m;
}
/** ลักษณะงานของใบสั่ง พร้อมราคา (ที่บันทึกผลงานแล้ว = ราคาที่ล็อกไว้) */
function laborLineOut_(l, map) {
  const r = map[l.rate_id] || {}, done = l.status === 'DONE', price = done ? l.price : (r.price || ''), qty = done ? +l.done_qty : +l.qty;
  return { id: l.id, order_no: l.order_no, rate_id: l.rate_id, no: l.rate_id.split('-')[0], job: l.job, sub: l.sub, area: l.area, phase: l.phase, qty: +l.qty, done_qty: done ? +l.done_qty : '',
    status: l.status, code: done ? l.act_code : (r.code || ''), price: price, amount: price === '' ? '' : r2_(qty * +price), added_by: l.added_by };
}
function orderLabor_(no) {
  const y = laborReady_(), map = laborMap_(y);
  return table_('OrderLabor').rows.filter(l => l.order_no === no && l.status !== 'REMOVED').map(l => laborLineOut_(l, map));
}
function laborOut_(no) {
  const lines = orderLabor_(no);
  return { lines: lines, total: r2_(lines.reduce((t, l) => t + (+l.amount || 0), 0)), unpriced: lines.filter(l => l.price === '').length, year: laborYear_() };
}
/** ต้องระบุลักษณะงานก่อนจ่ายให้ผู้รับเหมา เพราะใช้คำนวณค่าแรง */
function needLaborLines_(no) {
  laborReady_();
  if (!table_('OrderLabor').rows.some(l => l.order_no === no && l.status !== 'REMOVED')) throw new Error('กรุณาระบุลักษณะงาน (ค่าแรงจ้างเหมา) อย่างน้อย 1 รายการ ก่อนจ่ายงานให้ผู้รับเหมา');
}
function laborNotDone_(o) { if (o.ct_done_at) throw new Error('ใบสั่งนี้บันทึกผลงานผู้รับจ้างและหักวงเงินแล้ว ต้องยกเลิกผลงานผู้รับจ้างก่อน'); }
function laborUsage_(y) {
  ensureOrderSheets_(); ensureHeaders_('Orders', LABOR_ORDER_COLS);
  const map = laborMap_(y), by = {}, orders = {};
  table_('Orders').rows.forEach(o => { if (o.status === ORDER_ST.ISSUED && o.dispatch === 'CONTRACTOR') orders[o.order_no] = o; });
  table_('OrderLabor').rows.forEach(l => { if (l.status !== 'REMOVED' && orders[l.order_no]) (by[l.order_no] = by[l.order_no] || []).push(laborLineOut_(l, map)); });
  const u = { done: 0, pending: 0, doneN: 0, pendingN: 0, unpriced: 0, otherYear: 0, noLabor: 0, orders: [] };
  Object.keys(orders).forEach(no => {
    const o = orders[no], ls = by[no] || [], amt = r2_(ls.reduce((t, l) => t + (+l.amount || 0), 0)), done = !!o.ct_done_at;
    const inYear = !done || String(+String(o.ct_done_date).slice(0, 4) + 543) === y, miss = ls.filter(l => l.price === '').length;
    if (!ls.length) u.noLabor++;
    if (done) { if (inYear) { u.done += amt; u.doneN++; } else u.otherYear++; } else { u.pending += amt; u.pendingN++; u.unpriced += miss; }
    u.orders.push({ order_no: no, customer_name: o.customer_name, ca_no: o.ca_no, issued_at: o.issued_at, done: done, done_date: o.ct_done_date || '', inYear: inYear, amount: amt, unpriced: miss,
      work: ls.map(l => [l.job, l.sub, l.phase, l.area, l.code || 'ไม่มีรหัส'].filter(Boolean).join(' - ') + ' x' + (done ? l.done_qty : l.qty)).join(', ') });
  });
  u.done = r2_(u.done); u.pending = r2_(u.pending);
  u.orders = u.orders.sort((a, b) => (a.done - b.done) || String(b.done_date || b.issued_at).localeCompare(String(a.done_date || a.issued_at))).slice(0, 300);
  return u;
}
function laborBudget_(y) { const b = table_('LaborBudget').rows.find(r => r.year === y); return b ? stripRow_(b) : { year: y, budget_ex: '', vat: '', budget_inc: '', updated_at: '', updated_by: '' }; }
function laborGet_(user, p) {
  needLabor_();
  const y = laborReady_();
  return { year: y, slots: LABOR_SLOTS, rates: table_('LaborRates').rows.filter(r => r.year === y).map(stripRow_), budget: laborBudget_(y), usage: laborUsage_(y) };
}
/** บันทึกเฉพาะแถวที่แก้ · แต่ละแถวส่ง updated_at ที่เห็นตอนเปิดหน้า ถ้ามีคนอื่นแก้ไปแล้วจะไม่ทับ */
function laborSave_(user, p) {
  needLabor_();
  const rows = p.rows || [], b = p.budget;
  const y = laborReady_();
  if (p.year && p.year !== y) throw new Error('ปีสัญญาเปลี่ยนเป็น ' + y + ' แล้ว กรุณาโหลดหน้าใหม่');
  return withLock_(() => {
    const ts = now_() + '.' + Utilities.getUuid().slice(0, 4), cur = {};
    table_('LaborRates').rows.filter(r => r.year === y).forEach(r => { cur[r.row_id] = r; });
    /* ตรวจทั้งหมดก่อนเขียน */
    const todo = rows.map(x => {
      const r = cur[x.row_id], patch = {};
      if (!r) throw new Error('ไม่พบลักษณะงาน ' + x.row_id);
      const label = 'ข้อ ' + r.job_no + (r.sub ? ' ' + r.sub : '');
      if (String(r.updated_at) !== String(x.updated_at || '')) throw new Error(label + ' ถูกแก้ไขโดย ' + r.updated_by + ' ระหว่างที่เปิดหน้านี้ กรุณาโหลดข้อมูลใหม่แล้วแก้อีกครั้ง');
      LABOR_SLOTS.forEach(k => {
        if (x[k + '_code'] !== undefined) {
          const c = String(x[k + '_code']).replace(/\s+/g, '').toUpperCase();
          if (c && !/^[A-Z0-9]{3,12}$/.test(c)) throw new Error(label + ': Activity type "' + c + '" ไม่ถูกต้อง (ใช้ได้เฉพาะ A-Z และตัวเลข)');
          patch[k + '_code'] = c;
        }
        if (x[k + '_price'] !== undefined) patch[k + '_price'] = laborMoney_(x[k + '_price'], label + ': ราคากลาง');
      });
      cur[x.row_id] = Object.assign({}, r, patch);
      return { row: r._row, patch: Object.assign(patch, { updated_at: ts, updated_by: user.name }) };
    });
    /* รหัสซ้ำข้ามลักษณะงาน = น่าจะกรอกผิด (รหัสเดียวกันในแถวเดียวกันได้ เช่น MIE233 ใช้ทั้งสองพื้นที่) */
    const seen = {};
    Object.keys(cur).forEach(id => LABOR_SLOTS.forEach(k => {
      const c = cur[id][k + '_code']; if (!c) return;
      if (seen[c] && seen[c] !== id) throw new Error('Activity type ' + c + ' ซ้ำกัน 2 ลักษณะงาน (ข้อ ' + cur[seen[c]].job_no + ' ' + cur[seen[c]].sub + ' และข้อ ' + cur[id].job_no + ' ' + cur[id].sub + ')');
      seen[c] = id;
    }));
    let bp = null, br = null;
    if (b) {
      br = table_('LaborBudget').rows.find(r => r.year === y);
      if (String(br ? br.updated_at : '') !== String(b.updated_at || '')) throw new Error('วงเงินถูกแก้ไขโดย ' + (br ? br.updated_by : '') + ' ระหว่างที่เปิดหน้านี้ กรุณาโหลดข้อมูลใหม่');
      bp = { budget_ex: laborMoney_(b.budget_ex, 'วงเงินไม่รวมภาษีมูลค่าเพิ่ม'), vat: laborMoney_(b.vat, 'ภาษีมูลค่าเพิ่ม'), budget_inc: laborMoney_(b.budget_inc, 'วงเงินค่าจ้างรวม') };
      const n = [bp.budget_ex, bp.vat, bp.budget_inc].filter(v => v !== '').length;
      if (n && n < 3) throw new Error('กรุณากรอกวงเงินให้ครบทั้ง 3 ช่อง (ไม่มีภาษีให้ใส่ 0)');
      if (n && Math.abs(r2_(+bp.budget_ex + +bp.vat) - +bp.budget_inc) > 0.001) throw new Error('วงเงินไม่รวมภาษี + ภาษีมูลค่าเพิ่ม ไม่เท่ากับวงเงินค่าจ้างรวม');
    }
    todo.forEach(t => update_('LaborRates', t.row, t.patch));
    if (bp) { Object.assign(bp, { updated_at: ts, updated_by: user.name }); if (br) update_('LaborBudget', br._row, bp); else append_('LaborBudget', Object.assign({ year: y }, bp)); }
    return Object.assign(laborGet_(user, {}), { saved: todo.length, budgetSaved: !!bp });
  });
}
/** รายการให้เลือกในหน้าใบสั่ง: ช่องที่มีรหัสหรือราคาอย่างน้อย 1 อย่าง */
function laborOptions_(user, p) {
  needLabor_();
  const m = laborMap_(laborReady_());
  return Object.keys(m).map(k => m[k]).filter(r => r.code || r.price !== '');
}
function laborOrder_(no) {
  ensureOrderSheets_(); ensureHeaders_('Orders', LABOR_ORDER_COLS);
  const o = order_(no); laborNotDone_(o);
  if (o.status === ORDER_ST.CANCELLED) throw new Error('ใบสั่งนี้ถูกยกเลิกแล้ว');
  return o;
}
function laborQty_(v) { const n = Number(v); if (!(n > 0) || n > 999 || Math.round(n) !== n) throw new Error('จำนวนงานต้องเป็นจำนวนเต็ม 1-999'); return n; }
function orderLaborAdd_(user, p) {
  needLabor_();
  const y = laborReady_();
  return withLock_(() => {
    const o = laborOrder_(p.order_no), r = laborMap_(y)[p.rate_id], qty = laborQty_(p.qty === undefined ? 1 : p.qty);
    if (!r || (!r.code && r.price === '')) throw new Error('ไม่พบลักษณะงานที่เลือก');
    const ex = table_('OrderLabor').rows.find(l => l.order_no === o.order_no && l.rate_id === r.id && l.status === 'ACTIVE');
    if (ex) update_('OrderLabor', ex._row, { qty: laborQty_(+ex.qty + qty) });
    else append_('OrderLabor', { id: 'LB-' + Utilities.getUuid().slice(0, 8), order_no: o.order_no, rate_id: r.id, job: r.job, sub: r.sub, area: r.area, phase: r.phase,
      qty: qty, status: 'ACTIVE', added_at: now_(), added_by: user.name });
    return laborOut_(o.order_no);
  });
}
function laborLine_(no, id) {
  const l = table_('OrderLabor').rows.find(x => x.id === id && x.order_no === no && x.status === 'ACTIVE');
  if (!l) throw new Error('ไม่พบลักษณะงานนี้ในใบสั่ง');
  return l;
}
function orderLaborRemove_(user, p) {
  needLabor_(); laborReady_();
  return withLock_(() => {
    const o = laborOrder_(p.order_no), l = laborLine_(o.order_no, p.id);
    const left = table_('OrderLabor').rows.filter(x => x.order_no === o.order_no && x.status === 'ACTIVE').length;
    if (o.status === ORDER_ST.ISSUED && o.dispatch === 'CONTRACTOR' && left <= 1) throw new Error('จ่ายงานให้ผู้รับเหมาแล้ว ต้องมีลักษณะงานอย่างน้อย 1 รายการ (เพิ่มรายการที่ถูกต้องก่อน แล้วจึงลบ)');
    update_('OrderLabor', l._row, { status: 'REMOVED', note: 'ลบโดย ' + user.name + ' ' + now_() });
    return laborOut_(o.order_no);
  });
}
/** ผู้รับจ้างส่งงานคืน: ยืนยันจำนวนที่ทำจริง ล็อกรหัส/ราคา แล้วหักจากวงเงินของปีที่งานแล้วเสร็จ */
function laborDone_(user, p) {
  needLabor_();
  const y = laborReady_(), date = String(p.done_date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('กรุณาเลือกวันที่งานแล้วเสร็จ');
  if (date > Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd')) throw new Error('วันที่งานแล้วเสร็จต้องไม่เกินวันนี้');
  return withLock_(() => {
    const o = laborOrder_(p.order_no);
    if (o.status !== ORDER_ST.ISSUED || o.dispatch !== 'CONTRACTOR') throw new Error('ใบสั่งนี้ยังไม่ได้จ่ายงานให้ผู้รับเหมา');
    const map = laborMap_(y), want = {}, ts = now_();
    (p.lines || []).forEach(x => { want[x.id] = x.qty; });
    const rows = table_('OrderLabor').rows.filter(l => l.order_no === o.order_no && l.status === 'ACTIVE');
    if (!rows.length) throw new Error('กรุณาระบุลักษณะงานก่อนบันทึกผลงานผู้รับจ้าง');
    const todo = rows.map(l => {
      const r = map[l.rate_id] || {}, raw = want[l.id] === undefined ? l.qty : want[l.id], q = Number(raw);
      if (String(raw).trim() === '' || !(q >= 0) || q > 999 || Math.round(q) !== q) throw new Error('จำนวนที่ทำจริงต้องเป็นจำนวนเต็ม 0-999');
      if (q && (r.price === undefined || r.price === '')) throw new Error('ข้อ ' + l.rate_id.split('-')[0] + ' ' + l.sub + ' (' + l.area + ' ' + l.phase + ') ยังไม่มีราคากลาง กรุณากรอกที่เมนู "กรอกข้อมูลค่าแรงจ้างเหมา" ก่อน');
      return { l: l, q: q, code: r.code || '', price: q ? r.price : (r.price || 0), amount: q ? r2_(q * +r.price) : 0 };
    });
    if (!todo.some(t => t.q > 0)) throw new Error('ต้องมีงานที่ทำจริงอย่างน้อย 1 รายการ');
    const total = r2_(todo.reduce((t, x) => t + x.amount, 0)), by = String(+date.slice(0, 4) + 543);
    todo.forEach(t => update_('OrderLabor', t.l._row, { status: 'DONE', done_qty: t.q, act_code: t.code, price: t.price, amount: t.amount, year: by, done_date: date, done_at: ts, done_by: user.name }));
    update_('Orders', o._row, { ct_done_date: date, ct_done_at: ts, ct_done_by: user.name, ct_note: clean_(p.note), note: crLog_(o, 'บันทึกผลงานผู้รับจ้าง ค่าแรง ' + total.toFixed(2) + ' บาท', user.name) });
    const b = laborBudget_(y), u = laborUsage_(y);
    return { total: total, deducted: by === y, year: y, remain: b.budget_ex === '' ? '' : r2_(+b.budget_ex - u.done) };
  });
}
function laborUndo_(user, p) {
  needLabor_(); laborReady_();
  return withLock_(() => {
    ensureHeaders_('Orders', LABOR_ORDER_COLS);
    const o = order_(p.order_no), why = clean_(p.reason);
    if (!o.ct_done_at) throw new Error('ใบสั่งนี้ยังไม่ได้บันทึกผลงานผู้รับจ้าง');
    if (!why) throw new Error('กรุณาระบุเหตุผล');
    table_('OrderLabor').rows.filter(l => l.order_no === o.order_no && l.status === 'DONE').forEach(l =>
      update_('OrderLabor', l._row, { status: 'ACTIVE', done_qty: '', act_code: '', price: '', amount: '', year: '', done_date: '', done_at: '', done_by: '' }));
    update_('Orders', o._row, { ct_done_date: '', ct_done_at: '', ct_done_by: '', ct_note: '', note: crLog_(o, 'ยกเลิกผลงานผู้รับจ้าง (คืนวงเงิน) เหตุผล: ' + why, user.name) });
    return true;
  });
}

// ===================== ชุดอุปกรณ์ตามมาตรฐาน (แยกตามขนาดเสา) + ยอดพัสดุไม่มีเลขผลิตภัณฑ์ (2026-12-19.9) =====================
/* prad กำหนด 19/12/2569: เพิ่มมิเตอร์ (หรืออุปกรณ์ที่มีเลขผลิตภัณฑ์) เข้าใบสั่งแล้ว ระบบแนะนำชุดอุปกรณ์ตามขนาดเสา
 * ผู้ใช้เลือกเอารายการไว้/เอาออก/ลดจำนวนได้ แต่ไม่เกินจำนวนตามแบบมาตรฐาน (BILL OF MATERIAL FOR PEA)
 * ตัดยอดเมื่อจ่ายงาน (ใบสั่งเป็น ISSUED) แต่ไม่ตัดทันที: รวมตัดยอด/คืนยอดเป็นรอบ ทุก 2 ชม. 08.00-20.00 และ 07.50 ของวันถัดไป
 * ชีต KitSets = รายการในแต่ละชุด (แก้ไข/เพิ่มชุดในชีตได้) · BulkStock = ยอดคงเหลือ · BulkLedger = ประวัติเพิ่ม/ลดยอด
 * OrderLines.posted = จำนวนที่ตัดยอดไปแล้วของบรรทัดนั้น (รอบตัดยอดทำให้ posted = qty เมื่อจ่ายแล้ว และ = 0 เมื่อคืนคลัง/ลบ) */
const KIT_HEADER = ['kit_id', 'kit_name', 'pole', 'phase', 'assembly', 'line_key', 'item_no', 'description', 'material_code', 'stock_key', 'unit', 'q1', 'q2', 'q3', 'q4', 'alt', 'cond', 'active', 'note'];
const BULK_HEADER = ['stock_key', 'material_code', 'description', 'unit', 'on_hand', 'posted_at', 'updated_at', 'updated_by', 'note'];
const BULK_LOG_HEADER = ['ts', 'stock_key', 'change', 'balance', 'ref_no', 'line_id', 'kind', 'by', 'note'];
const KIT_LINE_COLS = ['kit_id', 'stock_key', 'posted'];
const BULK_SLOTS = ['07:50', '08:00', '10:00', '12:00', '14:00', '16:00', '18:00', '20:00'];
const KIT_SEED = [
  ["M1P-8", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 8 ม. (สายเข้ามิเตอร์ทองแดง)", "8 ม.", "1", "0524 A · SA4-015/37030", "1", 1, "สลักเกลียว M 16x200 มม.", "1-01-011-0202", "1-01-011-0202", "", 1, 1, 1, 1, "1", "", "TRUE", ""],
  ["M1P-8", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 8 ม. (สายเข้ามิเตอร์ทองแดง)", "8 ม.", "1", "0524 A · SA4-015/37030", "1-12", 1, "สลักเกลียว M 16x250 มม. สำหรับเสาคอนกรีต 12 ม.", "1-01-011-0203", "1-01-011-0203", "", 1, 1, 1, 1, "1", "POLE12", "TRUE", "ใช้แทนรายการลำดับเดียวกัน เมื่อเป็นเสาคอนกรีต 12 ม."],
  ["M1P-8", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 8 ม. (สายเข้ามิเตอร์ทองแดง)", "8 ม.", "1", "0524 A · SA4-015/37030", "2", 2, "สลักเกลียว M 16x250 มม.", "1-01-011-0203", "1-01-011-0203", "", 3, 3, 3, 3, "2", "", "TRUE", ""],
  ["M1P-8", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 8 ม. (สายเข้ามิเตอร์ทองแดง)", "8 ม.", "1", "0524 A · SA4-015/37030", "2-12", 2, "สลักเกลียว M 16x300 มม. สำหรับเสาคอนกรีต 12 ม.", "1-01-011-0204", "1-01-011-0204", "", 3, 3, 3, 3, "2", "POLE12", "TRUE", "ใช้แทนรายการลำดับเดียวกัน เมื่อเป็นเสาคอนกรีต 12 ม."],
  ["M1P-8", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 8 ม. (สายเข้ามิเตอร์ทองแดง)", "8 ม.", "1", "0524 A · SA4-015/37030", "3", 3, "แหวนสี่เหลี่ยมแบน 52x52x4.5 มม. รู Ø 18 มม. มอก. 258", "1-01-018-0100", "1-01-018-0100", "", 8, 8, 8, 8, "", "", "TRUE", ""],
  ["M1P-8", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 8 ม. (สายเข้ามิเตอร์ทองแดง)", "8 ม.", "1", "0524 A · SA4-015/37030", "4", 4, "คอนเนคเตอร์ชนิดบีบ แบบ H ขนาดตามต้องการ", "1-02-032-0004", "1-02-032-0004", "", 2, 4, 6, 8, "", "", "TRUE", ""],
  ["M1P-8", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 8 ม. (สายเข้ามิเตอร์ทองแดง)", "8 ม.", "1", "0524 A · SA4-015/37030", "5", 5, "PVC เทป กว้าง 19 มม. (ใช้ความยาว 2 ม. ต่อ 1 จุด) มอก. 386", "1-02-018-0001", "1-02-018-0001", "ม.", 4, 8, 12, 16, "", "", "TRUE", "แบบกำหนด 2 ม. ต่อ 1 จุด ไม่ระบุจำนวน: คิดจุดต่อเท่าจำนวนคอนเนคเตอร์ H"],
  ["M1P-8", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 8 ม. (สายเข้ามิเตอร์ทองแดง)", "8 ม.", "1", "0524 A · SA4-015/37030", "6-10", 6, "สายทองแดงหุ้มฉนวนเข้ามิเตอร์แรงต่ำ 600 V, 2x10 ต.มม.", "1-02-008-0501", "1-02-008-0501", "ม.", 5.5, 11, 16, 21, "", "", "TRUE", "ใช้กับมิเตอร์ทุกขนาด"],
  ["M1P-8", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 8 ม. (สายเข้ามิเตอร์ทองแดง)", "8 ม.", "1", "0524 A · SA4-015/37030", "8", 8, "แป้นไม้รองรับมิเตอร์ใสแล้ว ขนาด 60x20x2 ซม.", "1-06-010-0001", "1-06-010-0001", "", 1, 1, 0, 0, "", "", "TRUE", ""],
  ["M1P-8", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 8 ม. (สายเข้ามิเตอร์ทองแดง)", "8 ม.", "1", "0524 A · SA4-015/37030", "9", 9, "แป้นไม้รองรับมิเตอร์ใสแล้ว ขนาด 120x20x2 ซม.", "1-06-010-0002", "1-06-010-0002", "", 0, 0, 1, 1, "", "", "TRUE", ""],
  ["M1P-8", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 8 ม. (สายเข้ามิเตอร์ทองแดง)", "8 ม.", "1", "0524 A · SA4-015/37030", "10", 10, "แป้นไม้สำหรับยึดสายเข้า และออกจากมิเตอร์ ใสแล้ว ขนาด 20x20x2 ซม.", "1-06-010-0000", "1-06-010-0000", "", 2, 2, 2, 2, "", "", "TRUE", ""],
  ["M1P-8", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 8 ม. (สายเข้ามิเตอร์ทองแดง)", "8 ม.", "1", "0524 A · SA4-015/37030", "11", 11, "หมายเลขผู้ใช้ไฟ (ดูตัวอย่างข้างล่าง)", "", "NC-CUSTNO", "", 1, 2, 3, 4, "", "", "TRUE", ""],
  ["M1P-8", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 8 ม. (สายเข้ามิเตอร์ทองแดง)", "8 ม.", "1", "0524 A · SA4-015/37030", "12", 12, "เข็มขัดรัดสาย (ทำด้วยลวดอะลูมิเนียมแบน 1x10 มม.) ช่วงระยะ 50 ซม.", "1-02-020-0000", "1-02-020-0000", "ม.", 2, 3, 5, 5, "", "", "TRUE", ""],
  ["M1P-8", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 8 ม. (สายเข้ามิเตอร์ทองแดง)", "8 ม.", "1", "0524 A · SA4-015/37030", "13", 13, "ตะปูเกลียวชุบโครเมียม ขนาด 15-20 มม.", "", "NC-SCREW-15", "", 3, 6, 9, 12, "", "", "TRUE", ""],
  ["M1P-8", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 8 ม. (สายเข้ามิเตอร์ทองแดง)", "8 ม.", "1", "0524 A · SA4-015/37030", "14", 14, "ตะปูหัวกลมแบน ยาว 15-20 มม. Ø 1 มม. มอก. 113", "", "NC-NAIL-15", "", 24, 24, 40, 40, "", "", "TRUE", ""],
  ["M1P-9", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 9 ม. (สายเข้ามิเตอร์ทองแดง)", "9 ม.", "1", "0525 A · SA4-015/37033", "1", 1, "สลักเกลียว M 16x200 มม.", "1-01-011-0202", "1-01-011-0202", "", 1, 1, 1, 1, "1", "", "TRUE", ""],
  ["M1P-9", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 9 ม. (สายเข้ามิเตอร์ทองแดง)", "9 ม.", "1", "0525 A · SA4-015/37033", "1-12", 1, "สลักเกลียว M 16x250 มม. สำหรับเสาคอนกรีต 12 ม.", "1-01-011-0203", "1-01-011-0203", "", 1, 1, 1, 1, "1", "POLE12", "TRUE", "ใช้แทนรายการลำดับเดียวกัน เมื่อเป็นเสาคอนกรีต 12 ม."],
  ["M1P-9", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 9 ม. (สายเข้ามิเตอร์ทองแดง)", "9 ม.", "1", "0525 A · SA4-015/37033", "2", 2, "สลักเกลียว M 16x250 มม.", "1-01-011-0203", "1-01-011-0203", "", 3, 3, 3, 3, "2", "", "TRUE", ""],
  ["M1P-9", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 9 ม. (สายเข้ามิเตอร์ทองแดง)", "9 ม.", "1", "0525 A · SA4-015/37033", "2-12", 2, "สลักเกลียว M 16x300 มม. สำหรับเสาคอนกรีต 12 ม.", "1-01-011-0204", "1-01-011-0204", "", 3, 3, 3, 3, "2", "POLE12", "TRUE", "ใช้แทนรายการลำดับเดียวกัน เมื่อเป็นเสาคอนกรีต 12 ม."],
  ["M1P-9", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 9 ม. (สายเข้ามิเตอร์ทองแดง)", "9 ม.", "1", "0525 A · SA4-015/37033", "3", 3, "แหวนสี่เหลี่ยมแบน 52x52x4.5 มม. รู Ø 18 มม. มอก. 258", "1-01-018-0100", "1-01-018-0100", "", 8, 8, 8, 8, "", "", "TRUE", ""],
  ["M1P-9", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 9 ม. (สายเข้ามิเตอร์ทองแดง)", "9 ม.", "1", "0525 A · SA4-015/37033", "4", 4, "คอนเนคเตอร์ชนิดบีบ แบบ H ขนาดตามต้องการ", "1-02-032-0004", "1-02-032-0004", "", 2, 4, 6, 8, "", "", "TRUE", ""],
  ["M1P-9", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 9 ม. (สายเข้ามิเตอร์ทองแดง)", "9 ม.", "1", "0525 A · SA4-015/37033", "5", 5, "PVC เทป กว้าง 19 มม. (ใช้ความยาว 2 ม. ต่อ 1 จุด) มอก. 386", "1-02-018-0001", "1-02-018-0001", "ม.", 4, 8, 12, 16, "", "", "TRUE", "แบบกำหนด 2 ม. ต่อ 1 จุด ไม่ระบุจำนวน: คิดจุดต่อเท่าจำนวนคอนเนคเตอร์ H"],
  ["M1P-9", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 9 ม. (สายเข้ามิเตอร์ทองแดง)", "9 ม.", "1", "0525 A · SA4-015/37033", "6-10", 6, "สายทองแดงหุ้มฉนวนเข้ามิเตอร์แรงต่ำ 600 V, 2x10 ต.มม.", "1-02-008-0501", "1-02-008-0501", "ม.", 6.5, 13, 19, 25, "", "", "TRUE", "ใช้กับมิเตอร์ทุกขนาด"],
  ["M1P-9", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 9 ม. (สายเข้ามิเตอร์ทองแดง)", "9 ม.", "1", "0525 A · SA4-015/37033", "8", 8, "แป้นไม้รองรับมิเตอร์ใสแล้ว ขนาด 60x20x2 ซม.", "1-06-010-0001", "1-06-010-0001", "", 1, 1, 0, 0, "", "", "TRUE", ""],
  ["M1P-9", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 9 ม. (สายเข้ามิเตอร์ทองแดง)", "9 ม.", "1", "0525 A · SA4-015/37033", "9", 9, "แป้นไม้รองรับมิเตอร์ใสแล้ว ขนาด 120x20x2 ซม.", "1-06-010-0002", "1-06-010-0002", "", 0, 0, 1, 1, "", "", "TRUE", ""],
  ["M1P-9", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 9 ม. (สายเข้ามิเตอร์ทองแดง)", "9 ม.", "1", "0525 A · SA4-015/37033", "10", 10, "แป้นไม้สำหรับยึดสายเข้า และออกจากมิเตอร์ ใสแล้ว ขนาด 20x20x2 ซม.", "1-06-010-0000", "1-06-010-0000", "", 2, 2, 2, 2, "", "", "TRUE", ""],
  ["M1P-9", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 9 ม. (สายเข้ามิเตอร์ทองแดง)", "9 ม.", "1", "0525 A · SA4-015/37033", "11", 11, "หมายเลขผู้ใช้ไฟ (ดูตัวอย่างข้างล่าง)", "", "NC-CUSTNO", "", 1, 2, 3, 4, "", "", "TRUE", ""],
  ["M1P-9", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 9 ม. (สายเข้ามิเตอร์ทองแดง)", "9 ม.", "1", "0525 A · SA4-015/37033", "12", 12, "เข็มขัดรัดสาย (ทำด้วยลวดอะลูมิเนียมแบน 1x10 มม.) ช่วงระยะ 50 ซม.", "1-02-020-0000", "1-02-020-0000", "ม.", 2, 3, 5, 5, "", "", "TRUE", ""],
  ["M1P-9", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 9 ม. (สายเข้ามิเตอร์ทองแดง)", "9 ม.", "1", "0525 A · SA4-015/37033", "13", 13, "ตะปูเกลียวชุบโครเมียม ขนาด 15-20 มม.", "", "NC-SCREW-15", "", 3, 6, 9, 12, "", "", "TRUE", ""],
  ["M1P-9", "มิเตอร์ 1 เฟส 220 V 3-15 A บนเสาคอนกรีต 9 ม. (สายเข้ามิเตอร์ทองแดง)", "9 ม.", "1", "0525 A · SA4-015/37033", "14", 14, "ตะปูหัวกลมแบน ยาว 15-20 มม. Ø 1 มม. มอก. 113", "", "NC-NAIL-15", "", 24, 24, 40, 40, "", "", "TRUE", ""],
];

/* 2026-12-19.10 prad อัปเดต BOM เป็นรหัสพัสดุ SAP (1-xx-xxx-xxxx): แปลงรหัสเดิมในชีตที่สร้างไปแล้ว (ครั้งเดียว) ยอดคงเหลือ/ประวัติตามไปด้วย */
const KIT_CODE_MAP = { '01110202': '1-01-011-0202', '01110203': '1-01-011-0203', '01110204': '1-01-011-0204', '01180100': '1-01-018-0100', '02320002-6': '1-02-032-0004',
  '02180001': '1-02-018-0001', '02080500': '1-02-008-0500', '02080501': '1-02-008-0501', '02200000': '1-02-020-0000',
  'NC-PLATE-60': '1-06-010-0001', 'NC-PLATE-120': '1-06-010-0002', 'NC-PLATE-20': '1-06-010-0000' };
function kitMigrateCodes_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('KIT_CODES_V2')) return;
  withLock_(() => {
    ['KitSets', 'BulkStock', 'OrderLines', 'BulkLedger'].forEach(bump_);
    table_('KitSets').rows.forEach(r => {
      const nk = KIT_CODE_MAP[r.stock_key]; if (!nk) return;
      update_('KitSets', r._row, { stock_key: nk, material_code: nk });
    });
    const have = {}; table_('BulkStock').rows.forEach(r => { have[r.stock_key] = r; });
    table_('BulkStock').rows.forEach(r => {
      const nk = KIT_CODE_MAP[r.stock_key]; if (!nk) return;
      const dst = have[nk];
      if (dst && dst !== r) {   /* มีแถวรหัสใหม่อยู่แล้ว: รวมยอดแล้วปิดแถวเดิม */
        if (String(r.on_hand).trim() !== '') update_('BulkStock', dst._row, { on_hand: kitRound_(kitNum_(dst.on_hand) + kitNum_(r.on_hand)) });
        update_('BulkStock', r._row, { stock_key: 'OLD-' + r.stock_key, on_hand: '', note: 'รวมเข้ารหัส ' + nk });
      } else update_('BulkStock', r._row, { stock_key: nk, material_code: nk });
    });
    table_('OrderLines').rows.forEach(l => { const nk = KIT_CODE_MAP[l.stock_key]; if (nk) update_('OrderLines', l._row, { stock_key: nk, material_code: nk }); });
    table_('BulkLedger').rows.forEach(g => { const nk = KIT_CODE_MAP[g.stock_key]; if (nk) update_('BulkLedger', g._row, { stock_key: nk }); });
    props.setProperty('KIT_CODES_V2', now_());
  });
}
/* 2026-12-19.11 prad: ไม่ใช้สาย 2x6 แล้ว ซ่อนรายการนี้ในชีตที่สร้างไปแล้ว และให้สาย 2x10 ใช้ทุกขนาดมิเตอร์ (ครั้งเดียว) */
function kitDrop2x6_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('KIT_NO_2X6')) return;
  withLock_(() => {
    bump_('KitSets');
    table_('KitSets').rows.forEach(r => {
      if (r.line_key === '6-6' && String(r.active).toUpperCase() !== 'FALSE') update_('KitSets', r._row, { active: 'FALSE', note: 'ไม่ใช้สาย 2x6 แล้ว' });
      if (r.line_key === '6-10' && (r.cond || r.alt)) update_('KitSets', r._row, { cond: '', alt: '', note: 'ใช้กับมิเตอร์ทุกขนาด' });
    });
    props.setProperty('KIT_NO_2X6', now_());
  });
}
function kitReady_() {
  if (MEMO_.kitOk) return; MEMO_.kitOk = 1;
  ensureOrderSheets_();
  ensureHeaders_('OrderLines', KIT_LINE_COLS);
  ensureSheet_('KitSets', KIT_HEADER); ensureSheet_('BulkStock', BULK_HEADER); ensureSheet_('BulkLedger', BULK_LOG_HEADER);
  if (table_('KitSets').rows.length) { kitMigrateCodes_(); kitDrop2x6_(); } else { PropertiesService.getScriptProperties().setProperty('KIT_CODES_V2', now_()); PropertiesService.getScriptProperties().setProperty('KIT_NO_2X6', now_()); }
  if (!table_('KitSets').rows.length) withLock_(() => {
    bump_('KitSets');
    if (table_('KitSets').rows.length) return;
    appendMany_('KitSets', KIT_SEED.map(r => { const o = {}; KIT_HEADER.forEach((k, i) => { o[k] = r[i]; }); return o; }));
  });
  const have = {}; table_('BulkStock').rows.forEach(r => { have[r.stock_key] = 1; });
  const add = [];
  table_('KitSets').rows.slice().sort((a, b) => (a.cond === 'POLE12') - (b.cond === 'POLE12')).forEach(r => {   /* ชื่อจากรายการปกติก่อนรายการเสา 12 ม. */ if (r.stock_key && !have[r.stock_key]) { have[r.stock_key] = 1; add.push({ stock_key: r.stock_key, material_code: r.material_code, description: r.description, unit: r.unit, on_hand: '', note: 'เพิ่มจากชุดอุปกรณ์ ' + r.kit_id }); } });
  if (add.length) withLock_(() => appendMany_('BulkStock', add));
}
const kitNum_ = v => { const n = Number(String(v == null ? '' : v).replace(/,/g, '')); return isFinite(n) && String(v).trim() !== '' && String(v).trim() !== '-' ? n : 0; };
const kitRound_ = n => Math.round(n * 100) / 100;
/** จำนวนสูงสุดตามแบบ สำหรับมิเตอร์ n เครื่อง (แบบให้ 1-4 เครื่อง เกิน 4 = คิดเป็นชุดละ 4 เครื่องบวกเศษ) */
function kitCap_(r, n) {
  const q = [r.q1, r.q2, r.q3, r.q4].map(kitNum_);
  n = Math.max(1, n | 0);
  if (n <= 4) return q[n - 1];
  return kitRound_(q[3] * Math.floor(n / 4) + (n % 4 ? q[n % 4 - 1] : 0));
}
/** มิเตอร์ในใบสั่ง: จำนวนเครื่อง เฟส และขนาดกระแส (ตัวเลขแรก เช่น 5(15)A = 5) ของเครื่องแรก */
function kitMeters_(lines) {
  const ser = lines.filter(l => l.serial), m = ser.filter(l => l.category === 'METER');
  const d = String((m[0] || ser[0] || {}).description || '').toUpperCase();
  const ph = d.match(/(?:^|[^0-9])([13])\s*P(?![A-Z])/), amp = d.match(/(\d+)\s*\(\s*\d+\s*\)\s*A/) || d.match(/(\d+)\s*A\b/);
  return { n: m.length || (ser.length ? 1 : 0), meters: m.length, any: ser.length, phase: ph ? ph[1] : '', amp: amp ? +amp[1] : 0 };
}
function kitOn_(r, mt) {
  if (r.cond === 'POLE12') return false;
  if (r.cond === 'AMP_LE5') return !mt.amp || mt.amp <= 5;
  if (r.cond === 'AMP_GT5') return mt.amp > 5;
  return true;
}
function kitSets_() {
  const kits = {}, order = [];
  table_('KitSets').rows.filter(r => String(r.active).toUpperCase() !== 'FALSE').forEach(r => {
    if (!kits[r.kit_id]) { kits[r.kit_id] = { kit_id: r.kit_id, kit_name: r.kit_name, pole: r.pole, phase: r.phase, assembly: r.assembly, rows: [] }; order.push(r.kit_id); }
    kits[r.kit_id].rows.push(r);
  });
  return order.map(k => kits[k]);
}
function orderLinesAct_(no) { return table_('OrderLines').rows.filter(l => l.order_no === no && l.status !== 'REMOVED' && l.status !== 'RETURNED'); }
/** รอตัดยอด (+ = จะลดยอด, - = จะคืนยอด) ต่อ stock_key */
function bulkPending_() {
  const pend = {};
  table_('OrderLines').rows.forEach(l => {
    if (!l.stock_key) return;
    const d = kitRound_((l.status === 'ISSUED' ? kitNum_(l.qty) : 0) - kitNum_(l.posted));
    if (d) pend[l.stock_key] = kitRound_((pend[l.stock_key] || 0) + d);
  });
  return pend;
}
function bulkStockMap_() {
  const pend = bulkPending_(), m = {};
  table_('BulkStock').rows.forEach(r => {
    const has = String(r.on_hand).trim() !== '', p = pend[r.stock_key] || 0, oh = kitNum_(r.on_hand);
    m[r.stock_key] = { on_hand: has ? oh : '', pending: p, est: has ? kitRound_(oh - p) : '', posted_at: r.posted_at };
  });
  return m;
}
/** ชุดอุปกรณ์ที่แนะนำสำหรับใบสั่ง (+ จำนวนสูงสุดตามจำนวนมิเตอร์ในใบสั่ง + ยอดคงเหลือ) */
function kitOptions_(user, p) {
  kitReady_();
  const o = order_(p.order_no), lines = orderLinesAct_(o.order_no), mt = kitMeters_(lines), st = bulkStockMap_();
  let curKit = ''; lines.filter(l => l.kit_id).forEach(l => { curKit = l.kit_id; });
  const qty = {}; lines.filter(l => l.kit_id).forEach(l => { const k = String(l.note || '').match(/KIT:[^:]+:([^ |]+)/); if (k) qty[k[1]] = kitRound_((qty[k[1]] || 0) + kitNum_(l.qty)); });
  const all = kitSets_().map(k => ({
    kit_id: k.kit_id, kit_name: k.kit_name, pole: k.pole, phase: k.phase, assembly: k.assembly,
    lines: k.rows.map(r => ({ key: r.line_key, item_no: r.item_no, description: r.description, material_code: r.material_code, stock_key: r.stock_key, unit: r.unit,
      cap: kitCap_(r, mt.n), on: kitOn_(r, mt), alt: r.alt, cond: r.cond, note: r.note, stock: st[r.stock_key] || null }))
  }));
  const fit = all.filter(k => !mt.phase || String(k.phase) === mt.phase);
  return { meters: mt, kits: fit.length ? fit : all, phaseMatch: fit.length > 0, current: curKit ? { kit_id: curKit, qty: qty } : null,
    canEdit: o.status === ORDER_ST.WAITING, postedAt: PropertiesService.getScriptProperties().getProperty('BULK_POST_TS') || '', nextPost: nextBulkSlot_() };
}
/** ตรวจจำนวนต่อชุด: ไม่ติดลบ ไม่เกินจำนวนตามแบบ และรายการที่ใช้แทนกันได้ (alt เดียวกัน) รวมกันไม่เกินค่าสูงสุดของกลุ่ม */
function kitCheckQty_(kit, want, n) {
  const byAlt = {};
  kit.rows.forEach(r => {
    const q = kitNum_(want[r.line_key]); if (!q) return;
    const cap = kitCap_(r, n);
    if (q < 0) throw new Error('จำนวน ' + r.description + ' ไม่ถูกต้อง');
    if (q > cap + 1e-9) throw new Error(r.description + ' ใส่ได้ไม่เกิน ' + cap + (r.unit ? ' ' + r.unit : '') + ' ตามแบบมาตรฐาน (มิเตอร์ ' + n + ' เครื่อง)');
    if (r.alt) { const g = byAlt[r.alt] || (byAlt[r.alt] = { q: 0, cap: 0, name: r.description }); g.q += q; g.cap = Math.max(g.cap, cap); }
  });
  Object.keys(byAlt).forEach(a => { const g = byAlt[a]; if (g.q > g.cap + 1e-9) throw new Error('ลำดับที่ ' + a + ' ใช้แทนกันได้ รวมกันได้ไม่เกิน ' + g.cap + ' ตามแบบมาตรฐาน'); });
}
/** เลือกชุดอุปกรณ์ให้ใบสั่ง: แทนที่รายการชุดเดิมทั้งหมด (ส่งรายการว่าง = ไม่ใช้ชุด) */
function orderSetKit_(user, p) {
  kitReady_();
  return withLock_(() => {
    const o = order_(p.order_no);
    if (o.status !== ORDER_ST.WAITING) throw new Error('ใบสั่งนี้ไม่ได้อยู่ในสถานะรอจ่ายของ');
    const lines = orderLinesAct_(o.order_no), mt = kitMeters_(lines);
    const want = {}; (p.lines || []).forEach(l => { want[String(l.key)] = kitNum_(l.qty); });
    const any = Object.keys(want).some(k => want[k] > 0);
    let kit = null;
    if (any) {
      if (!mt.any) throw new Error('เพิ่มมิเตอร์หรืออุปกรณ์ที่มีเลขผลิตภัณฑ์ก่อน แล้วจึงเลือกชุดอุปกรณ์');
      kit = kitSets_().find(k => k.kit_id === p.kit_id);
      if (!kit) throw new Error('ไม่พบชุดอุปกรณ์ ' + p.kit_id);
      kitCheckQty_(kit, want, mt.n);
    }
    const ts = now_();
    lines.filter(l => l.kit_id && l.status === 'RESERVED').forEach(l => update_('OrderLines', l._row, { status: 'REMOVED', note: (l.note ? l.note + ' | ' : '') + 'เปลี่ยนชุดอุปกรณ์ ' + ts + ' โดย ' + user.name }));
    if (kit) {
      const n0 = table_('OrderLines').rows.filter(l => l.order_no === o.order_no).length;
      const add = kit.rows.filter(r => kitNum_(want[r.line_key]) > 0).map((r, i) => ({ order_no: o.order_no, line_id: 'L' + (n0 + i + 1), serial: '', material_code: r.material_code,
        description: r.description, category: 'KIT', qty: kitNum_(want[r.line_key]), status: 'RESERVED', added_at: ts, added_by: user.name,
        note: 'KIT:' + kit.kit_id + ':' + r.line_key + (r.unit ? ' ' + r.unit : ''), kit_id: kit.kit_id, stock_key: r.stock_key, posted: 0 }));
      appendMany_('OrderLines', add);
    }
    crAutoAck_(user, o.order_no);
    const r = { kit_id: kit ? kit.kit_id : '', lines: kit ? kit.rows.filter(x => kitNum_(want[x.line_key]) > 0).length : 0 };
    if (p.detail) r.detail = getOrder_(user, p);
    return r;
  });
}
/** ก่อนจ่ายของ: จำนวนชุดอุปกรณ์ยังไม่เกินแบบ (เช่น ลบมิเตอร์ออกหลังเลือกชุด) */
function kitCheckOrder_(no, lines) {
  const kl = lines.filter(l => l.kit_id);
  if (!kl.length) return;
  kitReady_();
  const mt = kitMeters_(lines), kit = kitSets_().find(k => k.kit_id === kl[0].kit_id);
  if (!kit) return;
  if (!mt.any) throw new Error('ใบสั่งมีชุดอุปกรณ์แต่ไม่มีมิเตอร์ กรุณาเพิ่มมิเตอร์ หรือเอาชุดอุปกรณ์ออก');
  const want = {}; kl.forEach(l => { const k = String(l.note || '').match(/KIT:[^:]+:([^ |]+)/); if (k) want[k[1]] = kitRound_((want[k[1]] || 0) + kitNum_(l.qty)); });
  try { kitCheckQty_(kit, want, mt.n); } catch (e) { throw new Error('ชุดอุปกรณ์เกินจำนวนตามแบบ (' + e.message + ') กรุณากด "แก้ไขชุดอุปกรณ์"'); }
}
/** รอบตัดยอด: posted ของทุกบรรทัดให้ตรงกับสถานะล่าสุด แล้วปรับยอดคงเหลือครั้งเดียวต่อรายการ */
function bulkPost_(by) {
  kitReady_();
  return withLock_(() => {
    bump_('OrderLines'); bump_('BulkStock');
    const ts = now_(), sum = {}, logs = [], lineUp = [];
    table_('OrderLines').rows.forEach(l => {
      if (!l.stock_key) return;
      const target = l.status === 'ISSUED' ? kitNum_(l.qty) : 0, d = kitRound_(target - kitNum_(l.posted));
      if (!d) return;
      sum[l.stock_key] = kitRound_((sum[l.stock_key] || 0) + d);
      lineUp.push({ row: l._row, posted: target });
      logs.push({ ts: ts, stock_key: l.stock_key, change: -d, ref_no: l.order_no, line_id: l.line_id, kind: d > 0 ? 'ISSUE' : 'RETURN', by: by, note: l.description });
    });
    const stock = {}; table_('BulkStock').rows.forEach(r => { stock[r.stock_key] = r; });
    const bal = {};
    Object.keys(sum).forEach(k => {
      let r = stock[k];
      if (!r) { append_('BulkStock', { stock_key: k, description: k, on_hand: '', note: 'สร้างจากรอบตัดยอด' }); r = findRow_('BulkStock', 'stock_key', k); }
      const nb = kitRound_(kitNum_(r.on_hand) - sum[k]); bal[k] = nb;
      update_('BulkStock', r._row, { on_hand: nb, posted_at: ts });
    });
    lineUp.forEach(u => update_('OrderLines', u.row, { posted: u.posted }));
    logs.forEach(g => { g.balance = bal[g.stock_key]; });
    appendMany_('BulkLedger', logs);
    PropertiesService.getScriptProperties().setProperty('BULK_POST_TS', ts);
    return { at: ts, lines: lineUp.length, items: Object.keys(sum).length };
  });
}
function nextBulkSlot_(now) {
  now = now || new Date();
  const day = Utilities.formatDate(now, TZ, 'yyyy-MM-dd');
  const nx = BULK_SLOTS.map(t => slotDate_(day, t)).find(d => d > now)
    || slotDate_(Utilities.formatDate(new Date(now.getTime() + 86400000), TZ, 'yyyy-MM-dd'), BULK_SLOTS[0]);
  return Utilities.formatDate(nx, TZ, 'yyyy-MM-dd HH:mm:ss');
}
/** หน้า "พัสดุไม่มีเลขผลิตภัณฑ์": ยอดตามรอบล่าสุด รอตัด และคงเหลือโดยประมาณ */
function bulkList_(user, p) {
  kitReady_();
  const st = bulkStockMap_(), used = {};
  table_('KitSets').rows.filter(r => String(r.active).toUpperCase() !== 'FALSE').forEach(r => { (used[r.stock_key] = used[r.stock_key] || []).indexOf(r.pole) < 0 && used[r.stock_key].push(r.pole); });
  return { rows: table_('BulkStock').rows.map(r => Object.assign(stripRow_(r), st[r.stock_key] || {}, { kits: (used[r.stock_key] || []).join(', ') })).filter(r => used[r.stock_key] || kitNum_(r.on_hand) || r.pending),   /* ซ่อนรายการที่ไม่อยู่ในชุดที่ใช้งานและไม่มียอด (เช่น สาย 2x6) */
    canEdit: [ROLE.ISSUER, ROLE.APPROVER].indexOf(user.role) >= 0, canPost: user.role === ROLE.APPROVER,
    postedAt: PropertiesService.getScriptProperties().getProperty('BULK_POST_TS') || '', nextPost: nextBulkSlot_(), slots: BULK_SLOTS,
    mb52: mb52Last_(), iq09: iq09Last_(), canImport: [ROLE.ISSUER, ROLE.APPROVER].indexOf(user.role) >= 0,
    log: table_('BulkLedger').rows.slice(-50).reverse().map(stripRow_) };
}
/** รับเข้า (+) หรือ ตั้งยอดจากการตรวจนับ: ปรับยอดทันที (ไม่รอรอบ) */
function bulkAdjust_(user, p) {
  need_(user, [ROLE.ISSUER, ROLE.APPROVER]);
  kitReady_();
  const q = Number(p.qty);
  if (!isFinite(q) || String(p.qty).trim() === '' || (p.mode === 'RECEIVE' && q <= 0) || q < 0) throw new Error('กรุณาระบุจำนวนให้ถูกต้อง');
  return withLock_(() => {
    bump_('BulkStock');
    const r = findRow_('BulkStock', 'stock_key', p.stock_key);
    if (!r) throw new Error('ไม่พบรายการ ' + p.stock_key);
    const ts = now_(), old = kitNum_(r.on_hand), nb = p.mode === 'COUNT' ? kitRound_(q) : kitRound_(old + q);
    update_('BulkStock', r._row, { on_hand: nb, updated_at: ts, updated_by: user.name });
    append_('BulkLedger', { ts: ts, stock_key: r.stock_key, change: kitRound_(nb - old), balance: nb, ref_no: '', line_id: '', kind: p.mode === 'COUNT' ? 'COUNT' : 'RECEIVE', by: user.name, note: clean_(p.note) });
    return { on_hand: nb };
  });
}
function bulkPostNow_(user) { need_(user, [ROLE.APPROVER]); return bulkPost_(user.name); }

// ===================== นำเข้า MB52 (2026-12-21.1) =====================
/* prad: เก็บข้อมูล MB52 (ยอดคงคลังตามรหัสพัสดุจาก SAP) ไว้ตัดยอดพัสดุที่ไม่มีหมายเลข PEA (ชุดอุปกรณ์) ที่จ่ายจากคำร้อง/ใบสั่งงาน
 *   และปรับยอดตาม IQ09 (รายชิ้น มีเลขผลิตภัณฑ์) และ MB52 (ตามรหัสพัสดุ) ที่อัปโหลดล่าสุด
 * ยอดใหม่ของรายการชุดอุปกรณ์ = ยอด "ไม่จำกัด" ใน MB52 (รวมทุกที่เก็บ/แบทช์ในไฟล์)
 *   + ความเคลื่อนไหวในระบบหลังเวลาข้อมูล MB52 (ตัดยอดจ่ายงาน/คืนยอด/รับเข้า ที่ SAP ยังไม่รวมไว้)
 *   ใบสั่งที่จ่ายแล้วแต่ยังไม่ถึงรอบตัดยอด ยังคงเป็น "รอตัด" และถูกตัดในรอบถัดไปตามปกติ */
const MB52_HEADER = ['import_id', 'report_at', 'material_code', 'material_key', 'description', 'plant', 'storage_loc', 'batch', 'unit', 'qty', 'value'];
const MB52_LOG_HEADER = ['import_id', 'imported_at', 'report_at', 'file_name', 'file_id', 'imported_by', 'total_rows', 'materials', 'matched', 'changed', 'note'];
const MB52_COLS = {
  material_code: ['วัสดุ', 'รหัสวัสดุ', 'รหัสพัสดุ', 'Material', 'Material Number'],
  description: ['คำอธิบายวัสดุ', 'คำอธิบาย', 'ข้อความสั้นวัสดุ', 'Material Description', 'Material description', 'Description'],
  plant: ['โรงงาน', 'Plant', 'Plnt'],
  storage_loc: ['ที่เก็บสินค้า', 'ที่เก็บ', 'Storage Location', 'Storage location', 'SLoc'],
  batch: ['แบทช์', 'Batch'],
  unit: ['หน่วยนับพื้นฐาน', 'หน่วยนับ', 'หน่วย', 'Base Unit of Measure', 'Base unit of measure', 'BUn', 'Unit'],
  qty: ['ไม่จำกัด', 'ใช้ได้ไม่จำกัด', 'สต็อคไม่จำกัด', 'สต็อกไม่จำกัด', 'สต็อคที่ไม่จำกัด', 'สต็อกที่ไม่จำกัด', 'Unrestricted', 'Unrestricted Stock', 'Unrestricted-Use Stock', 'Unrestr. Use'],
  value: ['มูลค่าไม่จำกัด', 'มูลค่าที่ไม่จำกัด', 'มูลค่าสต็อคไม่จำกัด', 'Value Unrestricted', 'Value of Unrestricted Stock']
};
const mbKey_ = s => String(s == null ? '' : s).toUpperCase().replace(/[^0-9A-Z]/g, '');
/* หน่วยนับ: ชุดอุปกรณ์ใช้ ม. หรือ (ว่าง = ชิ้น) ถ้า MB52 ใช้หน่วยอื่น (เช่น ม้วน) จะไม่ปรับยอดอัตโนมัติ */
const MB_UNIT_ = { M: 'M', 'ม': 'M', 'ม.': 'M', 'เมตร': 'M', MTR: 'M', '': 'EA', EA: 'EA', PC: 'EA', PCS: 'EA', ST: 'EA', 'ชิ้น': 'EA', 'ตัว': 'EA', 'อัน': 'EA', 'ชุด': 'SET', SET: 'SET', 'ม้วน': 'ROLL', ROL: 'ROLL', ROLL: 'ROLL', KG: 'KG', 'กก.': 'KG', 'กก': 'KG' };
const mbUnit_ = u => { const k = String(u == null ? '' : u).trim(), t = MB_UNIT_[k] || MB_UNIT_[k.toUpperCase()]; return t || k.toUpperCase(); };
const mbHead_ = s => String(s == null ? '' : s).toLowerCase().replace(/[\s._\-]/g, '');
/** หาแถวหัวตาราง (ไฟล์ SAP มักมีหัวรายงานก่อน) และคอลัมน์ตามชื่อไทย/อังกฤษ */
function mb52Cols_(aoa) {
  for (let r = 0; r < Math.min(aoa.length, 30); r++) {
    const h = (aoa[r] || []).map(mbHead_), c = {};
    Object.keys(MB52_COLS).forEach(k => { const al = MB52_COLS[k].map(mbHead_); const i = h.findIndex(x => x && al.indexOf(x) >= 0); if (i >= 0) c[k] = i; });
    if (c.qty === undefined) { const i = h.findIndex(x => x.indexOf('ไม่จำกัด') >= 0 && x.indexOf('มูลค่า') < 0); if (i >= 0) c.qty = i; }
    if (c.material_code !== undefined && c.qty !== undefined) return { row: r, c: c };
  }
  throw new Error('ไม่ใช่ไฟล์ MB52 (ไม่พบคอลัมน์ วัสดุ/Material และ ไม่จำกัด/Unrestricted)');
}
function mb52Num_(v) { const n = Number(String(v == null ? '' : v).replace(/[,\s]/g, '').replace(/^\((.*)\)$/, '-$1')); return isFinite(n) ? n : 0; }
/** p.aoa = ตารางจากไฟล์ (array of arrays) → แถวพัสดุ + ยอดรวมต่อรหัสพัสดุ */
function mb52Parse_(aoa) {
  if (!Array.isArray(aoa) || !aoa.length) throw new Error('ไฟล์ไม่มีข้อมูล');
  const f = mb52Cols_(aoa), c = f.c, get = (r, k) => c[k] === undefined ? '' : String(r[c[k]] == null ? '' : r[c[k]]).trim();
  const rows = [], byKey = {};
  aoa.slice(f.row + 1).forEach(r => {
    const code = get(r, 'material_code'), key = mbKey_(code);
    if (!key || !/\d/.test(key)) return;   /* แถวรวม/แถวว่าง */
    const o = { material_code: code, material_key: key, description: get(r, 'description'), plant: get(r, 'plant'), storage_loc: get(r, 'storage_loc'),
      batch: get(r, 'batch'), unit: get(r, 'unit'), qty: kitRound_(mb52Num_(get(r, 'qty'))), value: c.value === undefined ? '' : kitRound_(mb52Num_(get(r, 'value'))) };
    rows.push(o);
    const g = byKey[key] || (byKey[key] = { material_code: code, description: o.description, unit: o.unit, qty: 0, locs: [] });
    g.qty = kitRound_(g.qty + o.qty);
    if (o.storage_loc && g.locs.indexOf(o.storage_loc) < 0) g.locs.push(o.storage_loc);
  });
  if (!rows.length) throw new Error('ไม่พบรายการพัสดุในไฟล์ MB52');
  return { rows: rows, byKey: byKey };
}
function mb52ReportAt_(v) {
  const m = String(v || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
  if (!m) return now_();
  const y = +m[1] > 2400 ? +m[1] - 543 : +m[1];
  const t = y + '-' + m[2] + '-' + m[3] + ' ' + (m[4] || '23') + ':' + (m[5] || '59') + ':00';
  if (t > now_()) throw new Error('เวลาข้อมูล MB52 ต้องไม่เป็นเวลาในอนาคต');
  return t;
}
/** ผลต่างที่จะเกิดกับรายการชุดอุปกรณ์ (BulkStock) */
function mb52Diff_(p) {
  kitReady_();
  const d = mb52Parse_(p.aoa), at = mb52ReportAt_(p.report_at);
  const since = {};   /* ความเคลื่อนไหวในระบบหลังเวลาข้อมูล MB52 */
  table_('BulkLedger').rows.forEach(g => { if (String(g.ts) > at && ['ISSUE', 'RETURN', 'RECEIVE'].indexOf(g.kind) >= 0) since[g.stock_key] = kitRound_((since[g.stock_key] || 0) + kitNum_(g.change)); });
  const st = bulkStockMap_(), items = [], seen = {};
  table_('BulkStock').rows.forEach(r => {
    const key = mbKey_(r.material_code || r.stock_key);
    if (!key || !/\d/.test(key) || !d.byKey[key] || seen[r.stock_key]) return;
    seen[r.stock_key] = 1;
    const g = d.byKey[key], adj = since[r.stock_key] || 0, nv = kitRound_(g.qty + adj), has = String(r.on_hand).trim() !== '';
    const unitBad = !!g.unit && mbUnit_(g.unit) !== mbUnit_(r.unit);
    items.push({ stock_key: r.stock_key, material_code: r.material_code, description: r.description, unit: r.unit, mb52_unit: g.unit, unitBad: unitBad, mb52: g.qty, locs: g.locs.join(', '),
      since: adj, old: has ? kitNum_(r.on_hand) : '', next: nv, change: kitRound_(nv - (has ? kitNum_(r.on_hand) : 0)), pending: (st[r.stock_key] || {}).pending || 0, _row: r._row });
  });
  const matchedKeys = {}; items.forEach(i => { matchedKeys[mbKey_(i.material_code || i.stock_key)] = 1; });
  const kitNot = table_('BulkStock').rows.filter(r => /\d/.test(mbKey_(r.material_code)) && !matchedKeys[mbKey_(r.material_code)] && String(r.stock_key).indexOf('OLD-') !== 0)
    .map(r => ({ stock_key: r.stock_key, material_code: r.material_code, description: r.description }));
  return { d: d, at: at, items: items, missing: kitNot };
}
function mb52Preview_(user, p) {
  need_(user, [ROLE.ISSUER, ROLE.APPROVER]);
  const x = mb52Diff_(p);
  return { report_at: x.at, total: x.d.rows.length, materials: Object.keys(x.d.byKey).length, matched: x.items.length,
    items: x.items.map(i => { const o = Object.assign({}, i); delete o._row; return o; }), missing: x.missing, last: mb52Last_() };
}
function mb52Commit_(user, p) {
  need_(user, [ROLE.ISSUER, ROLE.APPROVER]);
  kitReady_();
  ensureSheet_('MB52', MB52_HEADER); ensureSheet_('MB52Imports', MB52_LOG_HEADER);
  return withLock_(() => {
    bump_('BulkStock'); bump_('BulkLedger');
    const x = mb52Diff_(p), ts = now_(), id = 'MB52-' + Utilities.formatDate(new Date(), TZ, 'yyyyMMdd-HHmmss');
    /* เก็บข้อมูล MB52 ทุกแถวของไฟล์ (ต่อท้าย แยกด้วย import_id) */
    const s = sh_('MB52'), at = s.getLastRow() + 1;
    const vals = x.d.rows.map(r => MB52_HEADER.map(k => k === 'import_id' ? id : k === 'report_at' ? x.at : String(r[k] == null ? '' : r[k])));
    s.getRange(at, 1, vals.length, MB52_HEADER.length).setNumberFormat('@').setValues(vals);
    bump_('MB52');
    ensureHeaders_('BulkStock', ['mb52_qty', 'mb52_at', 'mb52_import']);
    const logs = [];
    x.items.filter(i => !i.unitBad).forEach(i => {
      update_('BulkStock', i._row, { on_hand: i.next, mb52_qty: i.mb52, mb52_at: x.at, mb52_import: id, updated_at: ts, updated_by: user.name });
      logs.push({ ts: ts, stock_key: i.stock_key, change: i.change, balance: i.next, ref_no: id, line_id: '', kind: 'MB52', by: user.name,
        note: i.description + ' · MB52 ' + i.mb52 + (i.since ? ' ' + (i.since > 0 ? '+' : '') + i.since + ' (หลังเวลาข้อมูล)' : '') });
    });
    appendMany_('BulkLedger', logs);
    let fileId = '';
    if (p.fileBase64) { try { fileId = saveFile_(p.fileBase64, p.fileName || (id + '.xlsx'), 'IMPORT_FOLDER_ID', 'ไฟล์ IQ09 ที่นำเข้า'); } catch (e) { console.warn('เก็บไฟล์ MB52: ' + e); } }
    append_('MB52Imports', { import_id: id, imported_at: ts, report_at: x.at, file_name: p.fileName || '', file_id: fileId, imported_by: user.name,
      total_rows: x.d.rows.length, materials: Object.keys(x.d.byKey).length, matched: x.items.filter(i => !i.unitBad).length, changed: x.items.filter(i => i.change && !i.unitBad).length,
      note: [x.missing.length ? 'รายการชุดอุปกรณ์ไม่มีใน MB52 ' + x.missing.length + ' รายการ (คงยอดเดิม)' : '',
        x.items.some(i => i.unitBad) ? 'หน่วยนับไม่ตรง (ไม่ปรับยอด): ' + x.items.filter(i => i.unitBad).map(i => i.material_code + ' ' + i.mb52_unit + '≠' + (i.unit || 'ชิ้น')).join(', ') : ''].filter(String).join(' | ') });
    return { import_id: id, report_at: x.at, matched: x.items.filter(i => !i.unitBad).length, changed: x.items.filter(i => i.change && !i.unitBad).length,
      unitBad: x.items.filter(i => i.unitBad).length, missing: x.missing.length, total: x.d.rows.length };
  });
}
/** ข้อมูล IQ09 และ MB52 ที่อัปโหลดล่าสุด */
function mb52Last_() {
  const t = ss_().getSheetByName('MB52Imports') ? table_('MB52Imports').rows : [];
  const r = t[t.length - 1];
  return r ? { import_id: r.import_id, imported_at: r.imported_at, report_at: r.report_at, by: r.imported_by, file_name: r.file_name, matched: r.matched } : null;
}
function iq09Last_() {
  const t = ss_().getSheetByName('Imports') ? table_('Imports').rows : [];
  const r = t[t.length - 1];
  return r ? { import_id: r.import_id, imported_at: r.imported_at, by: r.imported_by, file_name: r.file_name, total: r.total_rows } : null;
}
function importStatus_(user) { return { iq09: iq09Last_(), mb52: mb52Last_(), canImport: [ROLE.ISSUER, ROLE.APPROVER].indexOf(user.role) >= 0 }; }

return {
  run: run_,
  /** บทบาทในระบบพัสดุ (ไม่สร้างแถวใหม่) null = ไม่มีเมนูพัสดุ */
  roleOf: w => { const u = invUserOf_(w, false); return u ? u.role : null; },
  cr: { create: crCreate_, update: crUpdate_, list: crList_, get: crGet_, cancel: crCancel_, ack: crAck_, counts: crCounts_, overview: crOverview_ },
  wo: { damaged: woDamaged_, drop: woDropReqs_, openDamaged: woOpenDamaged_ },
  bulk: { post: bulkPost_ },
  onEdit: e => bump_(e.range.getSheet().getName()),
  clearCache: clearCache,
  setup: () => { ensureOrderSheets_(); ensureCtSplit_(); laborReady_(); kitReady_(); return { items: sh_('Items').getLastRow() - 1, users: table_('Users').rows.length }; }
};
}
