const assert = require('assert');
const { makeEnv, hashPw } = require('./gas-mock');

const REGID = '1KjREpFptZSyCYMgCc2XnRCsMk0fGaztj2T2MCl8kP6Y';
const H = ['ชื่อ - สกุล', 'รหัสพนักงาน', 'Password', 'สังกัด', 'Username', 'ประเภทบุคลากร', 'สิทธิ์การเข้าถึง', 'วันที่ลงทะเบียน', 'ลำดับที่ลงทะเบียน', 'สถานะบัญชี', 'วันที่พิจารณา', 'รหัสอนุมัติ', 'อีเมล'];
const U = (name, id, pw, user, st, email) => [name, id, hashPw(pw), 'ผมต.', user || id, id ? 'พนักงาน' : 'ลูกจ้าง', 'ทุกหัวข้อ', '', '', st || '', '', 'tok' + (user || id), email || ''];
function freshEnv() {
  return makeEnv({ customerXlsx: require('path').join(__dirname, 'fixtures', 'customers.xlsx'), registerId: REGID, registerData: [H,
    U('นายปรัชญา ปัญญาอิ่นแก้ว', '497379', 'Head1234'),
    U('นายสุชาติ ใจงาม', '487618', 'Appr1234', null, 'อนุมัติแล้ว', 'suchat@example.com'),
    U('พิชยา ณ ลำปาง', '506619', 'Appr1234', null, 'อนุมัติแล้ว'),
    U('นายฉัตรชัย ศรีตนชัย', '509168', 'Work1234', null, 'อนุมัติแล้ว', 'chat@example.com'),
    U('วราวุฒิ ปัญญาเก่ง', '503679', 'Work1234', null, 'อนุมัติแล้ว'),
    U('นาย ศักดิ์ดา ตาเมืองมูล', '9012497', 'Work1234', 'ผมต_ศักดิ์ดา', 'อนุมัติแล้ว'),
    U('รอ อนุมัติ', '111111', 'Pend1234', null, 'รออนุมัติ')
  ] });
}
const env = freshEnv();
env.setup();
const call = (tok, a, p) => { const r = env.api(tok, a, p || {}); return r; };
const ok = (tok, a, p) => { const r = call(tok, a, p); if (!r.ok) throw new Error(a + ': ' + r.message); return r.data; };
const fail = (tok, a, p, re) => { const r = call(tok, a, p); assert(!r.ok, a + ' should fail'); if (re) assert(re.test(r.message), a + ' msg: ' + r.message); return r.message; };
const login = (u, p) => ok(null, 'login', { username: u, password: p });

// ---------- auth ----------
fail(null, 'login', { username: '497379', password: 'wrong' }, /ไม่ถูกต้อง/);
fail(null, 'login', { username: '111111', password: 'Pend1234' }, /รอ/);
const head = login('497379', 'Head1234'); assert.equal(head.user.role, 'HEAD');
const ap1 = login('487618', 'Appr1234'); assert.equal(ap1.user.role, 'APPROVER');
const ap2 = login('506619', 'Appr1234'); assert.equal(ap2.user.role, 'APPROVER');
const w1 = login('509168', 'Work1234'); assert.equal(w1.user.role, 'WORKER'); assert.equal(w1.user.staffId, '509168');
const w2 = login('503679', 'Work1234');
const w3 = login('ผมต_ศักดิ์ดา', 'Work1234'); assert.equal(w3.user.staffId, '9012497', 'match by emp id');
const T = { head: head.token, ap1: ap1.token, ap2: ap2.token, w1: w1.token, w2: w2.token, w3: w3.token };

// register + approve user (shared Register sheet)
const reg = ok(null, 'register', { name: 'นายทดสอบ ใหม่', type: 'พนักงาน', affil: 'ผมต.', empId: '777777', email: 'new@example.com', password: 'Newpass12' });
assert.equal(reg.username, '777777');
assert(env.__mails.some(m => /คำขอลงทะเบียน/.test(m.subject)), 'admin mail');
fail(null, 'login', { username: '777777', password: 'Newpass12' }, /รอ/);
assert(ok(T.ap1, 'pendingUsers').some(u => u.username === '777777'));
fail(T.w1, 'pendingUsers', {}, /เฉพาะ/);
ok(T.ap1, 'decideUser', { username: '777777', decision: 'approve' });
const nu = login('777777', 'Newpass12'); assert.equal(nu.user.role, 'WORKER');
// hash stored in Register uses salt|pw formula
const regSheet = env.__books[REGID].getSheetByName('Register');
const row = regSheet.data.find(r => r[4] === '777777');
const [, salt, hex] = row[2].split('$');
assert.equal(require('crypto').createHash('sha256').update(salt + '|Newpass12').digest('hex'), hex);

// forgot password
ok(null, 'requestReset', { username: '509168' });
const otpMail = env.__mails.filter(m => /ตั้งรหัสผ่านใหม่/.test(m.subject)).pop();
const otp = otpMail.subject.match(/\d{6}/)[0];
fail(null, 'confirmReset', { username: '509168', otp: '000000', password: 'Brandnew1' }, /ไม่ถูกต้อง/);
ok(null, 'confirmReset', { username: '509168', otp: otp, password: 'Brandnew1' });
login('509168', 'Brandnew1');
fail(null, 'requestReset', { username: '503679' }, /อีเมล/);

// role management by HEAD
fail(T.ap1, 'setRole', { id: '503679', role: 'APPROVER' }, /หผ/);
ok(T.head, 'setRole', { id: '503679', role: 'APPROVER' });
assert.equal(ok(T.w2, 'bootstrap').user.role, 'APPROVER');
ok(T.head, 'setRole', { id: '503679', role: 'WORKER' });
assert.equal(ok(T.w2, 'bootstrap').user.role, 'WORKER');

// ---------- orders ----------
const boot = ok(T.w1, 'bootstrap');
assert.equal(boot.staff.length, 18); assert.equal(boot.vehicles.length, 7);
assert.deepEqual(boot.approvers.map(a => a.id), ['497379', '487618', '506619']);
const today = boot.today;
const d = n => { const t = new Date(today + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

const base = { title: 'ติดตั้งมิเตอร์ราย ก', detail: 'ติดตั้ง 3 เครื่อง', start_at: d(1) + ' 08:30', end_at: d(1) + ' 12:00', due_req: d(2),
  supervisor_id: '509168', approver_id: '487618', workers: [{ id: '9012497' }, { id: 'E01' }, { ext: true, name: 'นายคนนอก หนึ่ง', dept: 'ผปบ.' }],
  vehicles: [{ plate: 'บว 1615 ลป' }], item_type: 'METER', item_qty: 2, pea_list: '1234567\n7654321,1111111', sug_category: '4.4' };
const o1 = ok(T.w1, 'saveOrder', base).wo_no;
assert(/^WO-\d{6}-001$/.test(o1), o1);
const g1 = ok(T.w1, 'getOrder', { wo_no: o1 });
assert.equal(g1.items.length, 3); assert.equal(g1.pieces, 3); assert.equal(g1.item_qty, '3');
assert.equal(g1.status, 'PENDING'); assert(!g1.can.edit && g1.can.requestEdit); assert(!g1.can.approve);

// conflict: same worker, overlapping time, different supervisor → blocked
const msg = fail(T.w2, 'saveOrder', Object.assign({}, base, { title: 'งานซ้อน', supervisor_id: '503679', workers: [{ id: 'E01' }], start_at: d(1) + ' 10:00', end_at: d(1) + ' 15:00', pea_list: '', item_type: 'NONE' }), /ไม่สามารถเพิ่มผู้ปฏิบัติงาน/);
assert(/นายนรินทร์/.test(msg));
// external worker by name also conflicts
fail(T.w2, 'saveOrder', Object.assign({}, base, { title: 'งานซ้อน2', supervisor_id: '503679', workers: [{ ext: true, name: 'นายคนนอก  หนึ่ง' }], item_type: 'NONE' }), /คนนอก/);
// same supervisor overlapping → allowed
const o1b = ok(T.w1, 'saveOrder', Object.assign({}, base, { title: 'งานทีมเดียวกัน', workers: [{ id: 'E01' }], item_type: 'NONE', start_at: d(1) + ' 11:00', end_at: d(1) + ' 13:00' })).wo_no;
assert(/-002$/.test(o1b));
// non-overlapping time, different supervisor → allowed
const o2 = ok(T.w2, 'saveOrder', Object.assign({}, base, { title: 'งานบ่าย', supervisor_id: '503679', approver_id: '506619', workers: [{ id: 'E01' }], item_type: 'NONE', start_at: d(1) + ' 13:00', end_at: d(1) + ' 16:00' })).wo_no;
// availability endpoint
const av = ok(T.w2, 'availability', { start_at: d(1) + ' 09:00', end_at: d(1) + ' 10:00' });
assert(av.people.E01 && av.people.E01.length === 1);
assert(av.vehicles['บว1615ลป']);

// approver visibility: every approver sees & can approve all pending orders (no approver chosen at creation)
assert.equal(ok(T.w1, 'getOrder', { wo_no: o1 }).approver_id, '');
assert(ok(T.ap2, 'getOrder', { wo_no: o1 }).can.approve, 'any approver can approve pending');
assert(ok(T.head, 'getOrder', { wo_no: o1 }).can.approve, 'head can approve any');
assert.equal(ok(T.ap1, 'listOrders', { view: 'approve' }).length, 3);
assert.equal(ok(T.ap2, 'listOrders', { view: 'approve' }).length, 3);
assert.equal(ok(T.ap1, 'counts').toApprove, 3);
const allForAp2 = ok(T.ap2, 'listOrders', { view: 'all' });
assert.equal(allForAp2.length, 3); assert.equal(allForAp2.filter(o => o.canOpen).length, 3);
fail(T.w2, 'getOrder', { wo_no: o1 }, /สิทธิ์/);
fail(T.w1, 'listOrders', { view: 'all' }, /เฉพาะ/);

// return → edit → resubmit
fail(T.ap1, 'returnOrder', { wo_no: o1b }, /เหตุผล/);
ok(T.ap1, 'returnOrder', { wo_no: o1b, note: 'แก้เวลา' });
assert.equal(ok(T.w1, 'getOrder', { wo_no: o1b }).status, 'RETURNED');
ok(T.w1, 'saveOrder', Object.assign({}, base, { wo_no: o1b, title: 'งานทีมเดียวกัน (แก้)', workers: [{ id: 'E01' }], item_type: 'NONE', start_at: d(3) + ' 08:00', end_at: d(3) + ' 12:00', due_req: d(3) }));
assert.equal(ok(T.w1, 'getOrder', { wo_no: o1b }).status, 'PENDING');

// approve: validation of priority window
fail(T.ap1, 'approveOrder', { wo_no: o1, category: '4.4' }, /ลำดับความสำคัญ/);
fail(T.ap1, 'approveOrder', { wo_no: o1, priority: 'P1', category: '4.4', due_date: d(10) }, /ภายใน 3 วัน/);
const ap = ok(T.ap1, 'approveOrder', { wo_no: o1, priority: 'P3', category: '4.4' });
assert.equal(ap.due_date, d(1 + 13));
const a1 = ok(T.ap1, 'getOrder', { wo_no: o1 });
assert.equal(a1.status, 'APPROVED'); assert.equal(a1.approved_by, 'นายสุชาติ ใจงาม'); assert.equal(a1.approver_id, '487618');
assert.equal(a1.approver_name, 'นายสุชาติ ใจงาม');
assert(!ok(T.ap2, 'getOrder', { wo_no: o1 }).can.sendBack, 'only claiming approver tracks it');
assert(ok(T.ap1, 'listOrders', { view: 'tracking' }).some(o => o.wo_no === o1));
assert(!ok(T.ap2, 'listOrders', { view: 'tracking' }).some(o => o.wo_no === o1));
// approve o2 (P4) by ap2
ok(T.ap2, 'approveOrder', { wo_no: o2, priority: 'P4', category: '4.12', category_other: 'งานพิเศษ' });
fail(T.ap2, 'approveOrder', { wo_no: o2, priority: 'P4', category: '4.5' }, /สถานะ/);

// priority conflict: new urgent order overlapping o2's worker & vehicle with ap1 → warn that o2 (P4) is lower
const o3 = ok(T.w1, 'saveOrder', Object.assign({}, base, { title: 'งานด่วนมาก', workers: [], vehicles: [{ plate: 'บว 1615 ลป' }], item_type: 'NONE', start_at: d(1) + ' 14:00', end_at: d(1) + ' 15:00', approver_id: '487618' })).wo_no;
const chk = ok(T.ap1, 'approvalCheck', { wo_no: o3, priority: 'P1' });
const c2 = chk.conflicts.find(c => c.wo_no === o2);
assert(c2 && c2.lower === true && c2.vehicles.length === 1, JSON.stringify(chk));
assert.equal(c2.canSendBack, false);
const c1 = chk.conflicts.find(c => c.wo_no === o1);
assert(!c1, 'o1 ends 12:00 → no overlap with 14:00');
// head can send back lower-priority approved order
ok(T.head, 'returnOrder', { wo_no: o2, note: 'ชนกับงานด่วน' });
assert.equal(ok(T.head, 'getOrder', { wo_no: o2 }).status, 'RETURNED');
ok(T.ap1, 'approveOrder', { wo_no: o3, priority: 'P1', category: '4.11' });

// calendar + day detail
const cal = ok(T.w2, 'calendar', { month: d(1).slice(0, 7) });
assert(cal.orders.some(o => o.wo_no === o1) && cal.orders.find(o => o.wo_no === o2).status === 'RETURNED', 'calendar carries busy orders too');
const dd = ok(T.w2, 'dayDetail', { date: d(1) });
const e01 = dd.staff.find(s => s.staff_id === 'E01');
assert(e01.busy.length >= 1 && /08:30–12:00/.test(e01.busy[0].time), JSON.stringify(e01));
assert(dd.vehicles.find(v => v.plate === 'บว 1615 ลป').busy.length >= 2);

// ---------- report / submit ----------
const IMG = 'data:image/jpeg;base64,' + Buffer.from('fakejpeg').toString('base64');
fail(T.w2, 'uploadPhoto', { wo_no: o1, kind: 'BEFORE', dataUrl: IMG }, /ผู้ควบคุมงาน/);
fail(T.w1, 'submitResult', { wo_no: o1, result_detail: 'เสร็จ' }, /ขาดรูป/);
for (const k of ['BEFORE', 'DURING']) ok(T.w1, 'uploadPhoto', { wo_no: o1, kind: k, dataUrl: IMG, taken_at: today + ' 10:00:00', lat: 18.29, lng: 99.49, acc: 5 });
fail(T.w1, 'submitResult', { wo_no: o1, result_detail: 'เสร็จ' }, /หลังปฏิบัติงาน/);
ok(T.w1, 'uploadPhoto', { wo_no: o1, kind: 'AFTER', dataUrl: IMG });
const oth = ok(T.w1, 'uploadPhoto', { wo_no: o1, kind: 'OTHER', dataUrl: IMG });
fail(T.w1, 'uploadPhoto', { wo_no: o1, kind: 'OTHER', dataUrl: IMG }, /ไม่เกิน 1/);
ok(T.w1, 'removePhoto', { photo_id: oth.photo_id });
ok(T.w1, 'uploadPhoto', { wo_no: o1, kind: 'OTHER', dataUrl: IMG });
const pd = ok(T.ap1, 'photoData', { file_id: oth.file_id });
assert(pd.dataUrl.startsWith('data:image/jpeg;base64,'));
fail(T.w2, 'photoData', { file_id: oth.file_id }, /สิทธิ์/);
ok(T.w1, 'addItems', { wo_no: o1, pea_list: '1234567\n9999999' });
assert.equal(ok(T.w1, 'getOrder', { wo_no: o1 }).items.length, 4);
fail(T.w1, 'submitResult', { wo_no: o1 }, /รายละเอียด/);
fail(T.w1, 'submitResult', { wo_no: o1, result_detail: 'ติดตั้งเรียบร้อย' }, /ใบสั่งย่อย 4 รายการ/);
fail(T.w1, 'recordItem', { wo_no: o1, pea_no: '1234567' }, /เลือกผล/);
fail(T.w1, 'recordItem', { wo_no: o1, pea_no: '1234567', result: 'FAIL' }, /สาเหตุ/);
fail(T.w2, 'recordItem', { wo_no: o1, pea_no: '1234567', result: 'DONE' }, /ผู้ควบคุมงาน/);
fail(T.w1, 'recordItem', { wo_no: o1, pea_no: '1234567', result: 'DONE' }, /ผลการตรวจสอบ/);   // หมวดอื่น (4.4) ก็ต้องระบุผลตรวจสอบ
const rItem = ok(T.w1, 'recordItem', { wo_no: o1, pea_no: '1234567', result: 'DONE', inspect: 'NORMAL', note: 'ติดตั้งแล้ว', dataUrl: IMG, lat: 18.2, lng: 99.4 });
assert(rItem.file_id && rItem.result === 'DONE');
const pds = ok(T.ap1, 'photosData', { file_ids: [rItem.file_id, oth.file_id] });
assert(pds[rItem.file_id], 'batch photo');
ok(T.w1, 'recordItem', { wo_no: o1, pea_no: '7654321', result: 'FAIL', note: 'ลูกค้าไม่อยู่' });
ok(T.w1, 'recordItem', { wo_no: o1, pea_no: '1111111', result: 'DONE', inspect: 'NORMAL', dataUrl: IMG });
fail(T.w1, 'submitResult', { wo_no: o1, result_detail: 'ติดตั้งเรียบร้อย' }, /9999999/);
ok(T.w1, 'recordItem', { wo_no: o1, pea_no: '9999999', result: 'DONE', inspect: 'NORMAL', dataUrl: IMG });
fail(T.w1, 'uploadPhoto', { wo_no: o1, pea_no: '1234567', kind: 'BEFORE', dataUrl: IMG }, /ประเภทรูป/);
fail(T.w1, 'uploadPhoto', { wo_no: o1, pea_no: '0000000', kind: 'WS_AREA', dataUrl: IMG }, /ไม่พบใบสั่งย่อย/);
ok(T.w1, 'uploadPhoto', { wo_no: o1, pea_no: '1234567', kind: 'WS_AREA', dataUrl: IMG });
fail(T.w1, 'uploadPhoto', { wo_no: o1, pea_no: '1234567', kind: 'WS_AREA', dataUrl: IMG }, /ไม่เกิน 1/);
fail(T.w1, 'submitResult', { wo_no: o1, result_detail: 'ติดตั้งเรียบร้อย' }, /WeSafe ของ PEA 1234567 ยังขาดรูป: รูปการวางแผนงาน, รูปจุดเสี่ยง/);
ok(T.w1, 'uploadPhoto', { wo_no: o1, pea_no: '1234567', kind: 'WS_PLAN', dataUrl: IMG });
ok(T.w1, 'uploadPhoto', { wo_no: o1, pea_no: '1234567', kind: 'WS_RISK', dataUrl: IMG });
ok(T.w1, 'uploadPhoto', { wo_no: o1, pea_no: '1234567', kind: 'WS_OTHER', dataUrl: IMG });
assert.equal(ok(T.w1, 'getOrder', { wo_no: o1 }).photos.filter(f => f.pea_no === '1234567').length, 4);
const its = ok(T.w1, 'getOrder', { wo_no: o1 }).items;
assert.equal(its.filter(i => i.result).length, 4); assert.equal(its.find(i => i.pea_no === '7654321').result_note, 'ลูกค้าไม่อยู่');
ok(T.w1, 'submitResult', { wo_no: o1, result_detail: 'ติดตั้งเรียบร้อย' });
const s1 = ok(T.ap1, 'getOrder', { wo_no: o1 });
assert.equal(s1.end_at, s1.submitted_at.slice(0, 16), 'end time = time of submitting');
assert.equal(s1.status, 'SUBMITTED'); assert(s1.can.review); assert.equal(s1.lateDays, 0);
assert.equal(ok(T.ap1, 'listOrders', { view: 'review' }).length, 1);
// rework → resubmit → close
fail(T.ap1, 'reworkOrder', { wo_no: o1 }, /แก้ไข/);
ok(T.ap1, 'reworkOrder', { wo_no: o1, note: 'รูปไม่ชัด' });
const rw = ok(T.w1, 'getOrder', { wo_no: o1 });
assert.equal(rw.status, 'REWORK'); assert.equal(rw.rework_count, '1'); assert(rw.can.report);
ok(T.w1, 'submitResult', { wo_no: o1, result_detail: 'แก้รูปแล้ว' });
fail(T.ap2, 'closeOrder', { wo_no: o1 }, /ไม่ใช่ผู้อนุมัติ/);
ok(T.ap1, 'closeOrder', { wo_no: o1 });
assert.equal(ok(T.w1, 'getOrder', { wo_no: o1 }).status, 'CLOSED');

// ---------- late calculation ----------
// simulate an old order: approved with due date in the past, submitted late
const ords = env.__books.ACTIVE.getSheetByName('Orders');
const late = ok(T.w1, 'saveOrder', Object.assign({}, base, { title: 'งานเก่า', workers: [], vehicles: [], item_type: 'NONE', start_at: d(20) + ' 08:00', end_at: d(20) + ' 09:00', due_req: d(20) })).wo_no;
ok(T.ap1, 'approveOrder', { wo_no: late, priority: 'P1', category: '4.10' });
const hdr = ords.data[0]; const ri = ords.data.findIndex(r => r[0] === late);
ords.data[ri][hdr.indexOf('start_at')] = d(-10) + ' 08:00'; ords.data[ri][hdr.indexOf('end_at')] = d(-10) + ' 09:00';
ords.data[ri][hdr.indexOf('due_date')] = d(-8);
const lo = ok(T.ap1, 'getOrder', { wo_no: late });
assert.equal(lo.lateDays, 8); assert(lo.overdue); assert.equal(lo.workDays, 11);
for (const k of ['BEFORE', 'DURING', 'AFTER']) ok(T.w1, 'uploadPhoto', { wo_no: late, kind: k, dataUrl: IMG });
ok(T.w1, 'submitResult', { wo_no: late, result_detail: 'ok' });
const lo2 = ok(T.ap1, 'getOrder', { wo_no: late });
assert.equal(lo2.lateDays, 8); assert(!lo2.overdue);

// ---------- stats ----------
const st = ok(T.head, 'stats', { period: 'all' });
const sup = st.supervisors.find(s => s.supervisor_id === '509168');
assert(sup.jobs >= 3, JSON.stringify(sup));
assert.equal(sup.lateJobs, 1); assert.equal(sup.avgLate, 8);
assert(sup.pieces >= 4 + 1 + 1, 'pieces counts sub-items');
const apS = st.approvers.find(a => a.name === 'นายสุชาติ ใจงาม');
assert.equal(apS.reviews, 2); assert(apS.approvals >= 3); assert.equal(apS.waiting, 1);
fail(T.w1, 'stats', {}, /เฉพาะ/);

// ---------- no end time + meter inspection (4.5) ----------
const oi = ok(T.w1, 'saveOrder', Object.assign({}, base, { title: 'ตรวจสอบมิเตอร์รายย่อย', workers: [], vehicles: [], end_at: '', start_at: d(6) + ' 08:00', due_req: d(6),
  item_type: 'METER', item_qty: 3, pea_list: '5550001\n5550002\n5550003', sug_category: '4.5' })).wo_no;
assert.equal(ok(T.w1, 'getOrder', { wo_no: oi }).end_at, '');
const avI = ok(T.w2, 'availability', { start_at: d(6) + ' 15:00' });
assert.deepEqual(Object.keys(avI.vehicles), []);
ok(T.ap1, 'approveOrder', { wo_no: oi, priority: 'P2', category: '4.5' });
fail(T.w1, 'recordItem', { wo_no: oi, pea_no: '5550001', result: 'DONE' }, /ผลการตรวจสอบ/);
const MEAS = { reading: '12,345.6', phases: [{ v: '230', i: '5.2', pf: '0.95' }], k: '600', revs: '10', sec: '60' };
fail(T.w1, 'recordItem', { wo_no: oi, pea_no: '5550001', result: 'DONE', inspect: 'NORMAL', dataUrl: IMG }, /ค่าการตรวจสอบมิเตอร์: หน่วยปัจจุบัน/);
fail(T.w1, 'recordItem', { wo_no: oi, pea_no: '5550001', result: 'DONE', inspect: 'NORMAL', dataUrl: IMG, meas: Object.assign({}, MEAS, { sec: '' }) }, /ระยะเวลา/);
fail(T.w1, 'recordItem', { wo_no: oi, pea_no: '5550001', result: 'DONE', inspect: 'NORMAL', dataUrl: IMG, meas: Object.assign({}, MEAS, { phases: [{ v: '230', i: '5', pf: '1.5' }] }) }, /PF/);
fail(T.w1, 'recordItem', { wo_no: oi, pea_no: '5550001', result: 'DONE', inspect: 'NORMAL', meas: MEAS }, /รูปมิเตอร์/);
const r45 = ok(T.w1, 'recordItem', { wo_no: oi, pea_no: '5550001', result: 'DONE', inspect: 'NORMAL', dataUrl: IMG, meas: MEAS });
const m45 = JSON.parse(r45.meas);
assert.equal(m45.kw, 1); assert.equal(m45.pkw, 1.136); assert.equal(m45.err, -11.99); assert.equal(m45.reading, 12345.6); assert.equal(m45.phases.length, 1);   // 10/600/(60/3600) = 1 kW
fail(T.w1, 'recordItem', { wo_no: oi, pea_no: '5550002', result: 'DONE', inspect: 'DAMAGED', dataUrl: IMG }, /สาเหตุการชำรุด/);
fail(T.w1, 'recordItem', { wo_no: oi, pea_no: '5550002', result: 'DONE', inspect: 'DAMAGED', cause: 'อะไรก็ได้', dataUrl: IMG }, /สาเหตุการชำรุด/);
const dm = ok(T.w1, 'recordItem', { wo_no: oi, pea_no: '5550002', result: 'DONE', inspect: 'DAMAGED', cause: 'หน้าจอดับ', dataUrl: IMG });
assert.equal(dm.cause, 'หน้าจอดับ');
fail(T.w1, 'recordItem', { wo_no: oi, pea_no: '5550003', result: 'DONE', inspect: 'VIOLATION', dataUrl: IMG }, /ละเมิด/);
ok(T.w1, 'recordItem', { wo_no: oi, pea_no: '5550003', result: 'DONE', inspect: 'VIOLATION', note: 'ต่อสายตรงก่อนเข้ามิเตอร์', dataUrl: IMG });
fail(T.w1, 'recordItem', { wo_no: oi, pea_no: '5550001', result: 'DONE', inspect: 'DAMAGED', cause: 'ไม่หมุน' }, /รูปมิเตอร์/);
ok(T.w1, 'recordItem', { wo_no: oi, pea_no: '5550001', result: 'DONE', inspect: 'NORMAL', note: 'แก้หมายเหตุ', meas: MEAS });
ok(T.w1, 'submitResult', { wo_no: oi, result_detail: 'ตรวจครบ 3 เครื่อง' });
const oiG = ok(T.ap1, 'getOrder', { wo_no: oi });
assert(oiG.end_at, 'end set on submit');
assert.deepEqual(oiG.items.map(i => i.inspect), ['NORMAL', 'DAMAGED', 'VIOLATION']);

// ---------- customer info (CA / PEA No.) replaces job detail ----------
fail(T.w1, 'lookupCustomer', {}, /CA/);
const lc1 = ok(T.w1, 'lookupCustomer', { pea: '22222222' });
assert.equal(lc1.matches.length, 1); assert.equal(lc1.matches[0].ca, '020000000002'); assert.equal(lc1.matches[0].pea, '22222222');
const cd = ok(T.w1, 'customerData', {}); assert.equal(cd.rows.length, 3); assert(cd.sig);
assert(ok(T.w1, 'customerData', { sig: cd.sig }).same); assert.equal(lc1.matches[0].name, 'นาง ทดสอบ สอง & ลูก');
assert.equal(ok(T.w1, 'lookupCustomer', { ca: '0200-0000-0003' }).matches[0].pea, '33333333');
assert.equal(ok(T.w1, 'lookupCustomer', { ca: '020000000001', pea: '000000000011111111' }).matches.length, 1);
const lcp = ok(T.w1, 'lookupCustomer', { ca: '020000000001', pea: '22222222' });
assert(lcp.partial && lcp.matches.length === 2);
assert.equal(ok(T.w1, 'lookupCustomer', { pea: '99999999' }).matches.length, 0);
const cBase = Object.assign({}, base, { title: 'ตรวจมิเตอร์ลูกค้า', detail: '', workers: [], vehicles: [], end_at: '', start_at: d(12) + ' 08:00', due_req: d(12), item_type: 'NONE', pea_list: '' });
fail(T.w1, 'saveOrder', cBase, /CA/);
fail(T.w1, 'saveOrder', Object.assign({}, cBase, { cust_pea: '000000000022222222' }), /ประเภทมิเตอร์/);
const oc1 = ok(T.w1, 'saveOrder', Object.assign({}, cBase, { cust_ca: '020000000002', cust_name: 'นาง ทดสอบ สอง & ลูก', cust_addr: '2 ม.2', cust_pea: '000000000022222222', meter_type: '3P4W_CT' })).wo_no;
const gc1 = ok(T.w1, 'getOrder', { wo_no: oc1 });
assert.equal(gc1.meter_type, '3P4W_CT'); assert.equal(gc1.cust_ca, '020000000002'); assert(/3 เฟส 4 สาย ประกอบ CT แรงต่ำ/.test(gc1.detail));
assert.equal(ok(T.w1, 'bootstrap', {}).meterTypes['1P2W'], '1 เฟส 2 สาย');

// ---------- 4.5 order without sub-items: order-level inspection, no site photos ----------
const o45 = ok(T.w1, 'saveOrder', Object.assign({}, base, { title: 'ตรวจมิเตอร์ไม่มีใบสั่งย่อย', workers: [], vehicles: [], end_at: '', start_at: d(11) + ' 08:00', due_req: d(11), item_type: 'NONE', pea_list: '', sug_category: '4.5', detail: '', cust_pea: '000000000011111111', meter_type: '3P4W' })).wo_no;
assert.equal(ok(T.w1, 'getOrder', { wo_no: o45 }).cust_pea, '11111111');   // ตัดเลข 0 หน้า PEA No.
ok(T.ap1, 'approveOrder', { wo_no: o45, priority: 'P2', category: '4.5' });
fail(T.w1, 'submitResult', { wo_no: o45, result_detail: 'x' }, /ผลการตรวจสอบมิเตอร์ของใบสั่งงาน/);
fail(T.w1, 'recordItem', { wo_no: o45, order: true, pea_no: '', result: 'DONE' }, /ผลการตรวจสอบ/);
fail(T.w1, 'recordItem', { wo_no: o45, order: true, pea_no: '', result: 'DONE', inspect: 'NORMAL' }, /ค่าการตรวจสอบมิเตอร์/);
fail(T.w2, 'recordItem', { wo_no: o45, order: true, pea_no: '', result: 'DONE', inspect: 'NORMAL', dataUrl: IMG }, /ผู้ควบคุมงาน/);
const oIns = ok(T.w1, 'recordItem', { wo_no: o45, order: true, pea_no: '', result: 'DONE', inspect: 'DAMAGED', cause: 'ไม่หมุน', dataUrl: IMG });
assert(oIns.file_id && oIns.inspect === 'DAMAGED');
ok(T.w1, 'recordItem', { wo_no: o45, order: true, pea_no: '', result: 'DONE', inspect: 'DAMAGED', cause: 'ไม่หมุน', note: 'แก้หมายเหตุ' });
const g45 = ok(T.w1, 'getOrder', { wo_no: o45 });
assert.equal(g45.orderIns.cause, 'ไม่หมุน'); assert.equal(g45.orderIns.result_note, 'แก้หมายเหตุ'); assert.equal(g45.items.length, 0);
assert(ok(T.ap1, 'photosData', { file_ids: [oIns.file_id] })[oIns.file_id], 'order meter photo viewable');
const M3 = { reading: '500', phases: [{ v: 230, i: 10, pf: 0.9 }, { v: 231, i: 11, pf: 0.9 }, { v: 229, i: 9, pf: 0.9 }], k: 300, revs: 5, sec: 30 };
fail(T.w1, 'recordItem', { wo_no: o45, order: true, pea_no: '', result: 'DONE', inspect: 'NORMAL', dataUrl: IMG, meas: Object.assign({}, M3, { phases: M3.phases.slice(0, 1) }) }, /แรงดัน เฟส B/);
const n45 = ok(T.w1, 'recordItem', { wo_no: o45, order: true, pea_no: '', result: 'DONE', inspect: 'NORMAL', dataUrl: IMG, meas: M3 });
assert.equal(JSON.parse(n45.meas).kw, 2); assert.equal(JSON.parse(n45.meas).pkw, 6.212); assert.equal(JSON.parse(n45.meas).err, -67.8);   // 5/300/(30/3600) = 2 kW
ok(T.w1, 'submitResult', { wo_no: o45, result_detail: 'ตรวจแล้ว มิเตอร์ไม่หมุน' });   // ไม่ต้องมีรูปก่อน/ขณะ/หลัง

// ---------- edit requests: worker asks, approver edits (keeps status and recorded sub-items) ----------
const oe = ok(T.w1, 'saveOrder', Object.assign({}, base, { title: 'งานขอแก้ไข', workers: [], vehicles: [], end_at: '', start_at: d(8) + ' 08:00', due_req: d(8), pea_list: '8880001\n8880002', sug_category: '4.4' })).wo_no;
fail(T.w1, 'saveOrder', Object.assign({}, base, { wo_no: oe, title: 'แก้เอง', workers: [], vehicles: [], end_at: '', start_at: d(8) + ' 08:00', due_req: d(8), pea_list: '8880001' }), /ขอแก้ไข/);
assert(ok(T.w1, 'getOrder', { wo_no: oe }).can.requestEdit);
fail(T.w1, 'requestEdit', { wo_no: oe }, /ระบุ/);
ok(T.w1, 'requestEdit', { wo_no: oe, note: 'เปลี่ยนชื่องาน' });
const oeA = ok(T.ap2, 'getOrder', { wo_no: oe });
assert(oeA.can.edit && /เปลี่ยนชื่องาน/.test(oeA.edit_req));
ok(T.ap2, 'approveOrder', { wo_no: oe, priority: 'P2', category: '4.4' });
ok(T.w1, 'recordItem', { wo_no: oe, pea_no: '8880001', result: 'DONE', inspect: 'NORMAL', dataUrl: IMG, note: 'ok' });
fail(T.ap1, 'saveOrder', Object.assign({}, base, { wo_no: oe, title: 'x', workers: [], vehicles: [], end_at: '', start_at: d(8) + ' 08:00', due_req: d(8), pea_list: '8880001' }), /ไม่มีสิทธิ์/);
ok(T.ap2, 'saveOrder', Object.assign({}, base, { wo_no: oe, title: 'งานขอแก้ไข (แก้แล้ว)', workers: [], vehicles: [], end_at: '', start_at: d(8) + ' 08:00', due_req: d(8), pea_list: '8880001\n8880003', sug_category: '4.4' }));
const oeB = ok(T.w1, 'getOrder', { wo_no: oe });
assert.equal(oeB.status, 'APPROVED'); assert.equal(oeB.title, 'งานขอแก้ไข (แก้แล้ว)'); assert.equal(oeB.edit_req, '');
assert.deepEqual(oeB.items.map(i => i.pea_no + ':' + (i.result || '-')), ['8880001:DONE', '8880003:-']);
// add sub-items later to an order that had none
const on = ok(T.w1, 'saveOrder', Object.assign({}, base, { title: 'ไม่มีใบสั่งย่อย', workers: [], vehicles: [], end_at: '', start_at: d(9) + ' 08:00', due_req: d(9), item_type: 'NONE', pea_list: '', sug_category: '4.5' })).wo_no;
ok(T.ap1, 'approveOrder', { wo_no: on, priority: 'P2', category: '4.5' });
ok(T.w1, 'addItems', { wo_no: on, pea_list: '7770001', item_type: 'METER' });
const onG = ok(T.w1, 'getOrder', { wo_no: on });
assert.equal(onG.item_type, 'METER'); assert.equal(onG.items.length, 1);
fail(T.w1, 'recordItem', { wo_no: on, pea_no: '7770001', result: 'DONE' }, /ผลการตรวจสอบ/);

// cancel
const oc = ok(T.w2, 'saveOrder', Object.assign({}, base, { title: 'ยกเลิก', supervisor_id: '503679', workers: [], vehicles: [], item_type: 'NONE', start_at: d(5) + ' 08:00', end_at: d(5) + ' 09:00', due_req: d(5) })).wo_no;
fail(T.w1, 'cancelOrder', { wo_no: oc }, /ไม่ได้/);
ok(T.w2, 'cancelOrder', { wo_no: oc });

// ---------- transformer load measurement ----------
fail(T.w1, 'saveTransformer', { pea_no: '', phase: '3', tr_kind: 'SEAL', kva: 100, location: 'x' }, /PEA/);
fail(T.w1, 'saveTransformer', { pea_no: '0050001', phase: '', tr_kind: 'SEAL', kva: 100, location: 'x' }, /1 เฟส หรือ 3 เฟส/);
fail(T.w1, 'saveTransformer', { pea_no: '0050001', phase: '3', tr_kind: '', kva: 100, location: 'x' }, /Seal/);
fail(T.w1, 'saveTransformer', { pea_no: '0050001', phase: '3', tr_kind: 'SEAL', kva: 'abc', location: 'x' }, /kVA/);
fail(T.w1, 'saveTransformer', { pea_no: '0050001', phase: '3', tr_kind: 'SEAL', kva: 100, location: '' }, /จุดติดตั้ง/);
fail(T.w1, 'saveTransformer', { pea_no: '0050001', phase: '3', tr_kind: 'SEAL', kva: 100, location: 'x', latitude: '18.2' }, /พิกัด/);
const tr3 = ok(T.w1, 'saveTransformer', { pea_no: '0050001', phase: '3', tr_kind: 'CONSERVATOR', kva: '160', location: 'หน้าวัดทดสอบ', group: 'สายป่าตัน' });
assert.equal(tr3.pea_no, '50001'); assert.equal(tr3.latitude, '');
fail(T.w2, 'saveTransformer', { pea_no: '50001', phase: '1', tr_kind: 'SEAL', kva: 30, location: 'ซ้ำ' }, /มีหม้อแปลง/);
const tr1 = ok(T.w2, 'saveTransformer', { pea_no: '50002', phase: '1', tr_kind: 'SEAL', kva: 30, location: 'ซอย 2', latitude: '18.3', longitude: '99.5', group: 'สายป่าตัน' });
const imp = ok(T.w1, 'importTransformers', { rows: [
  { _line: 2, pea_no: '50003', phase: '3 เฟส', tr_kind: 'Seal type', kva: '250', location: 'ตลาด', group: 'สายเมือง' },
  { _line: 3, pea_no: '50002', phase: '1 เฟส', tr_kind: 'Conservator type', kva: '50', location: 'ซอย 2 (ปรับ)' },
  { _line: 4, pea_no: '50004', phase: '2', tr_kind: 'Seal type', kva: '50', location: 'ผิด' },
  { _line: 5, pea_no: '50003', phase: '3', tr_kind: 'Seal', kva: '250', location: 'ซ้ำ' }] });
assert.equal(imp.added, 1); assert.equal(imp.updated, 1); assert.equal(imp.errors.length, 2); assert(/แถว 4/.test(imp.errors[0]) && /แถว 5/.test(imp.errors[1]));
let trl = ok(T.w1, 'listTransformers', {});
assert.equal(trl.list.length, 3); assert.deepEqual(trl.groups, ['สายป่าตัน', 'สายเมือง']);
const t2 = trl.list.find(t => t.pea_no === '50002'); assert.equal(t2.kva, '50'); assert.equal(t2.tr_kind, 'CONSERVATOR'); assert.equal(t2.latitude, '18.3');
fail(T.w1, 'setTransformerLocation', { tr_id: tr3.tr_id }, /พิกัด/);
assert.equal(ok(T.w1, 'setTransformerLocation', { tr_id: tr3.tr_id, lat: 18.25, lng: 99.48 }).latitude, 18.25);
// 3-phase, 2 feeders: 24 values + 24 photos
const pic = lb => ok(T.w1, 'uploadTrPhoto', { tr_id: tr3.tr_id, label: lb, dataUrl: IMG, lat: 18.25, lng: 99.48 }).file_id;
const feeder = (withPics) => ({ phases: ['A', 'B', 'C'].map(() => ({ v: 230, i: 50, pf: 0.9, kw: 10.35, photos: withPics ? { v: pic('v'), i: pic('i'), pf: pic('pf'), kw: pic('kw') } : {} })) });
fail(T.w1, 'saveTrLoad', { tr_id: tr3.tr_id }, /Feeder/);
fail(T.w1, 'saveTrLoad', { tr_id: tr3.tr_id, feeders: 2, data: [feeder(true)] }, /F2 แรงดันไฟฟ้า เฟส A/);
fail(T.w1, 'saveTrLoad', { tr_id: tr3.tr_id, feeders: 2, data: [feeder(true), feeder(false)] }, /ถ่ายรูป.*F2 แรงดันไฟฟ้า เฟส A/);
const ld = ok(T.w1, 'saveTrLoad', { tr_id: tr3.tr_id, feeders: 2, data: [feeder(true), feeder(true)], lat: 18.25, lng: 99.48, note: 'ทดสอบ' });
assert.equal(ld.total_kw, 62.1); assert.equal(ld.load_pct, 38.81); assert.equal(ld.data.length, 2); assert.equal(ld.data[1].phases[2].phase, 'C');
const ldl = ok(T.w2, 'listTrLoads', {}); assert.equal(ldl.length, 1); assert.equal(ldl[0].data, undefined);
const ldg = ok(T.w2, 'getTrLoad', { load_id: ld.load_id }); const fid0 = ldg.data[0].phases[0].photos.v;
assert(ok(T.w2, 'photosData', { file_ids: [fid0] })[fid0], 'transformer photo viewable');
// 1-phase, 1 feeder: 4 values
const p1 = { v: pic('v'), i: pic('i'), pf: pic('pf'), kw: pic('kw') };
fail(T.w2, 'saveTrLoad', { tr_id: tr1.tr_id, feeders: 1, data: [{ phases: [{ v: 230, i: 20, pf: 0.95, kw: 4.37, photos: p1 }] }] }, /ถ่ายรูป/);   // photos of another transformer
const tp = lb => ok(T.w2, 'uploadTrPhoto', { tr_id: tr1.tr_id, label: lb, dataUrl: IMG }).file_id;
const ld1 = ok(T.w2, 'saveTrLoad', { tr_id: tr1.tr_id, feeders: 1, data: [{ phases: [{ v: 230, i: 20, pf: 0.95, kw: 4.37, photos: { v: tp('v'), i: tp('i'), pf: tp('pf'), kw: tp('kw') } }] }] });
assert.equal(ld1.data[0].phases.length, 1); assert.equal(ld1.total_kw, 4.37);
fail(T.w1, 'removeTransformer', { tr_id: tr1.tr_id }, /เฉพาะ/);
ok(T.ap1, 'removeTransformer', { tr_id: tr1.tr_id });
assert.equal(ok(T.w1, 'listTransformers', {}).list.length, 2);

// master data
ok(T.head, 'saveStaff', { name: 'นายใหม่ เข้ามา', position: 'ผู้ปฏิบัติงานระบบไฟฟ้า', group: 'ผู้ปฏิบัติงานระบบไฟฟ้า' });
assert(ok(T.head, 'bootstrap').staff.some(s => s.staff_id === 'E09'));
fail(T.ap1, 'saveVehicle', { plate: 'กข 1' }, /หผ/);
ok(T.head, 'saveVehicle', { plate: 'กข 1234 ลป', type: 'รถยนต์ กฟภ.' });

// session expiry
const r = env.api('bad-token', 'bootstrap', {});
assert.equal(r.error, 'SESSION_EXPIRED');
// Apps Script ตัดคอมเมนต์ /* */ ออกจากสคริปต์ในหน้าเว็บแบบไม่ดูสตริง: สคริปต์ต้องยังทำงานได้หลังตัด
{
  const fs = require('fs'), path = require('path');
  const f = [path.join(__dirname, '..', 'Index.html'), path.join(__dirname, '..', 'apps-script', 'Index.html')].find(x => fs.existsSync(x));
  const html = fs.readFileSync(f, 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  scripts.forEach(js => { new Function(js); new Function(js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')); });
}
console.log('backend tests: ALL PASSED');
