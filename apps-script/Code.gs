/**
 * ระบบมอบหมายและติดตามงาน (ใบสั่งงาน) ผมต. กฟจ.ลำปาง
 * Google Apps Script ผูกกับ Google Sheet "ฐานข้อมูลใบสั่งงาน ผมต."
 *
 * ไฟล์ในโปรเจกต์: Code.gs (ไฟล์นี้), Index.html
 * ติดตั้ง: ดูไฟล์ คู่มือติดตั้ง.md  (สรุป: วางโค้ด → รัน setup → Deploy เป็น Web app: Execute as Me, Anyone)
 *
 * บัญชีผู้ใช้: ใช้ชีต Register ชุดเดียวกับ Dashboard ผมต. และระบบเบิกจ่าย/ตรวจนับพัสดุ
 *   - รหัสผ่าน sha256$<salt>$<sha256(salt|pw)>  (สูตรเดียวกับ hash_ ของ Dashboard)
 *   - ลงทะเบียนใหม่ → สถานะ "รออนุมัติ" ต้องได้รับอนุมัติก่อนเข้าใช้ (อนุมัติที่เมนู อนุมัติผู้ใช้ หรือปุ่มในอีเมล)
 *   - ลืมรหัสผ่าน → OTP ทางอีเมลที่ลงทะเบียน (เหมือนระบบพัสดุ) รหัสใหม่ใช้ได้ทั้ง 3 ระบบ
 */

// ===================== ค่าคงที่ =====================
const TZ = 'Asia/Bangkok';
const SESSION_HOURS = 8;
const REGISTER_SHEET_DEFAULT = '1KjREpFptZSyCYMgCc2XnRCsMk0fGaztj2T2MCl8kP6Y';   // BackEnd - ระบบสมาชิก Dashboard แผนกมิเตอร์
const HEAD_EMP_DEFAULT = '497379';                                             // หผ.มต.

const ROLE = { HEAD: 'HEAD', ADMIN: 'ADMIN', APPROVER: 'APPROVER', WORKER: 'WORKER' };
const ROLE_LABEL = { HEAD: 'หผ.มต. (ผู้อนุมัติสูงสุด)', ADMIN: 'ผู้ควบคุมระบบ', APPROVER: 'ผู้อนุมัติงาน', WORKER: 'ผู้ปฏิบัติงาน' };

const ST = {
  PENDING: 'PENDING',       // รออนุมัติใบสั่งงาน
  RETURNED: 'RETURNED',     // ส่งกลับให้ผู้ควบคุมงานแก้ไขใบสั่ง (ก่อนอนุมัติ)
  APPROVED: 'APPROVED',     // อนุมัติแล้ว กำลังดำเนินการ (แสดงในปฏิทิน)
  SUBMITTED: 'SUBMITTED',   // ผู้ปฏิบัติงานบันทึกปิดงานแล้ว รอผู้อนุมัติตรวจ
  REWORK: 'REWORK',         // ผู้อนุมัติตีกลับให้แก้ไขงาน
  CLOSED: 'CLOSED',         // ปิดงานสมบูรณ์
  CANCELLED: 'CANCELLED'
};
const ST_LABEL = {
  PENDING: 'รออนุมัติใบสั่งงาน', RETURNED: 'ส่งกลับแก้ไขใบสั่งงาน', APPROVED: 'อนุมัติแล้ว / กำลังดำเนินการ',
  SUBMITTED: 'ส่งปิดงานแล้ว / รอตรวจ', REWORK: 'ตีกลับแก้ไขงาน', CLOSED: 'ปิดงานแล้ว', CANCELLED: 'ยกเลิก'
};
/** สถานะที่ถือว่าคน/รถ "ถูกจอง" ในช่วงเวลานั้น */
const BUSY_ST = [ST.PENDING, ST.RETURNED, ST.APPROVED, ST.SUBMITTED, ST.REWORK];
/** สถานะที่แสดงในปฏิทิน (ผ่านการอนุมัติแล้ว) */
const CAL_ST = [ST.APPROVED, ST.SUBMITTED, ST.REWORK, ST.CLOSED];

/** ลำดับความสำคัญ: rank น้อย = สำคัญกว่า */
const PRIORITY = {
  P1: { rank: 1, label: 'เร่งด่วนที่สุด', min: 1, max: 3 },
  P2: { rank: 2, label: 'เร่งด่วน', min: 4, max: 7 },
  P3: { rank: 3, label: 'งานปกติ', min: 8, max: 14 },
  P4: { rank: 4, label: 'งานไม่เร่งด่วน', min: 15, max: 30 }
};
const CATEGORIES = [
  { code: '4.1', label: 'งานคลังพัสดุย่อย', hint: 'เบิกพัสดุจาก ผคพ. / รับโอนพัสดุจากหน่วยงานอื่น / ขออนุมัติจำหน่ายพัสดุ / จัดการขาดพัสดุ / ตรวจนับคลังประจำเดือน-ปี' },
  { code: '4.2', label: 'งานติดตั้งมิเตอร์ผู้ใช้ไฟฟ้ารายใหญ่' },
  { code: '4.3', label: 'งานตรวจสอบมิเตอร์ผู้ใช้ไฟฟ้ารายใหญ่' },
  { code: '4.4', label: 'งานติดตั้งมิเตอร์ผู้ใช้ไฟฟ้ารายย่อย' },
  { code: '4.5', label: 'งานตรวจสอบมิเตอร์ผู้ใช้ไฟฟ้ารายย่อย' },
  { code: '4.6', label: 'งานติดตั้ง/สับเปลี่ยน หม้อแปลงไฟฟ้า' },
  { code: '4.7', label: 'งานตรวจสอบ/ปรับแรงดันหม้อแปลงไฟฟ้า' },
  { code: '4.8', label: 'งานบำรุงรักษาหม้อแปลงไฟฟ้า' },
  { code: '4.9', label: 'งานสอบสวนข้อเท็จจริงหม้อแปลงไฟฟ้า' },
  { code: '4.10', label: 'งานอ่านหน่วยไฟฟ้าประจำเดือน' },
  { code: '4.11', label: 'งานงดจ่ายกระแสไฟฟ้า' },
  { code: '4.12', label: 'งานอื่นๆ ที่ได้รับมอบหมาย', other: true }
];
const ITEM_TYPES = { NONE: 'ไม่มีใบสั่งย่อย', METER: 'มิเตอร์', TR: 'หม้อแปลง', OTHER: 'อื่นๆ' };
const PHOTO_KINDS = [
  { code: 'BEFORE', label: 'สภาพหน้างานก่อนปฏิบัติงาน', required: true },
  { code: 'DURING', label: 'ขณะปฏิบัติงาน', required: true },
  { code: 'AFTER', label: 'สภาพหน้างานหลังปฏิบัติงาน', required: true },
  { code: 'OTHER', label: 'รูปอื่นๆ (ไม่เกิน 1 รูป)', required: false }
];
/** WeSafe เป็นทางเลือก: ถ้าเลือกบันทึก (ของใบสั่งงาน หรือของใบสั่งย่อยแต่ละหมายเลข) ต้องมีรูป 3 หัวข้อแรก หัวข้อละ 1 รูป และรูปอื่นๆ ได้อีก 1 รูป */
const WESAFE_KINDS = [
  { code: 'WS_AREA', label: 'รูปพื้นที่โดยรวมของจุดปฏิบัติงาน', required: true },
  { code: 'WS_PLAN', label: 'รูปการวางแผนงาน', required: true },
  { code: 'WS_RISK', label: 'รูปจุดเสี่ยงในการปฏิบัติงาน', required: true },
  { code: 'WS_OTHER', label: 'รูปอื่นๆ (WeSafe)', required: false }
];
const MAX_PHOTOS_PER_KIND = { BEFORE: 3, DURING: 3, AFTER: 3, OTHER: 1, WS_AREA: 1, WS_PLAN: 1, WS_RISK: 1, WS_OTHER: 1,
  SW_BEFORE: 1, SW_AFTER: 1, SW_AMP: 1, SW_EXTRA: 1 };
/** งานติดตั้ง/สับเปลี่ยนมิเตอร์ (2026-12-22.1): ใบสั่งย่อยประเภท "มิเตอร์" ในหมวด 4.2 และ 4.4 เก็บรูปที่ใบสั่งย่อย + ค่าตรวจสอบมิเตอร์ + ใบอ่านหน่วย · หมวด 4.6 เก็บเฉพาะรูป
 *  ใบสั่งหลักไม่ต้องแนบรูปอีก · เปลี่ยนหมวดได้ที่ Config METER_SWAP_CATS · ตั้งชื่อรูปที่ 4 ที่ Config SWAP_PHOTO4 (ตั้งชื่อแล้ว = บังคับ, ว่าง = ไม่บังคับ) */
const SWAP_CATS_DEFAULT = '4.2,4.4';
const SWAP_PHOTO_CATS = ['4.6'];   // งานหม้อแปลง: ใช้เฉพาะรูปที่ใบสั่งย่อย (ทุกประเภทใบสั่งย่อย) ยังไม่มีแบบฟอร์ม
const SWAP_PHOTO4_BLANK = 'ภาพที่ 4 (อื่นๆ)';
function swapCats_() { return String(config_().METER_SWAP_CATS || SWAP_CATS_DEFAULT).split(/[\s,]+/).filter(Boolean); }
function swapKinds_() {
  const n4 = clean_(config_().SWAP_PHOTO4);
  return [
    { code: 'SW_BEFORE', label: 'ภาพก่อนติดตั้ง', required: true },
    { code: 'SW_AFTER', label: 'ภาพหลังติดตั้ง', required: true },
    { code: 'SW_AMP', label: 'ภาพการวัดค่ากระแสรวม (คล้องคู่)', required: true },
    { code: 'SW_EXTRA', label: n4 || SWAP_PHOTO4_BLANK, required: !!n4 }
  ];
}
function isSwapPhotoOnly_(o) { return SWAP_PHOTO_CATS.indexOf(o.category || o.sug_category) >= 0; }
function isSwapForm_(o, it) { return !isSwapPhotoOnly_(o) && swapCats_().indexOf(o.category || o.sug_category) >= 0 && (it.item_type || o.item_type) === 'METER'; }
function isSwapItem_(o, it) { return isSwapPhotoOnly_(o) || isSwapForm_(o, it); }
const PHOTO_ONLY_MARK = '{"photo":1}';   // readings ของงานที่เก็บเฉพาะรูป: แยกจากผลที่บันทึกแบบเดิม
/** ผลที่บันทึกก่อนเวอร์ชันนี้ (ไม่มีทั้ง meas และ readings): ใบนั้นใช้รูปหน้างานของใบสั่งหลักแบบเดิม */
function swapOrder_(o, items) { return items.length > 0 && items.every(i => isSwapItem_(o, i) && !(i.result === 'DONE' && !i.meas && !i.readings)); }
function swapMissing_(o, pea, photos) {
  return swapKinds_().filter(k => k.required && !photos.some(f => f.wo_no === o.wo_no && f.pea_no === pea && f.kind === k.code && f.active !== 'FALSE')).map(k => k.label);
}
/** ใบอ่านหน่วยมิเตอร์ AMR EDMI (FM-AMR-05 ป.58): รหัสที่แสดงใน Set C, Error, Warning */
const READ_CODES = [['888', 'ตรวจสอบ LCD'], ['090', 'วัน-เดือน-ปี ปัจจุบัน'], ['091', 'เวลาปัจจุบัน'], ['095', 'วัน-เดือน-ปี และเวลา ที่ Reset ครั้งสุดท้าย'], ['096', 'จำนวนครั้งที่ Reset'],
  ['111', 'กิโลวัตต์-ชั่วโมง รวม Reset ครั้งสุดท้าย'], ['010', 'กิโลวัตต์-ชั่วโมง Rate A Reset ครั้งสุดท้าย'], ['020', 'กิโลวัตต์-ชั่วโมง Rate B Reset ครั้งสุดท้าย'], ['030', 'กิโลวัตต์-ชั่วโมง Rate C Reset ครั้งสุดท้าย'],
  ['050', 'กิโลวัตต์สูงสุด Rate A Reset ครั้งสุดท้าย'], ['060', 'กิโลวัตต์สูงสุด Rate B Reset ครั้งสุดท้าย'], ['070', 'กิโลวัตต์สูงสุด Rate C Reset ครั้งสุดท้าย'],
  ['015', 'กิโลวัตต์สะสม Rate A ปัจจุบัน'], ['016', 'กิโลวัตต์สะสม Rate B ปัจจุบัน'], ['017', 'กิโลวัตต์สะสม Rate C ปัจจุบัน'],
  ['222', 'กิโลวาร์-ชั่วโมงรวม Reset ครั้งสุดท้าย'], ['280', 'กิโลวาร์สูงสุด Reset ครั้งสุดท้าย'], ['118', 'กิโลวาร์สะสม Reset ครั้งสุดท้าย']];
const READ_ERR = [['F', 'VT Failure'], ['C', 'Clock Failure'], ['L', 'Calibration Data Lost'], ['Y', 'Program Flash Failure'], ['Z', 'Data Flash Failure'], ['X', 'RAM/LCD Failure']];
const READ_WARN = [['V', 'Voltage Tolerance'], ['S', 'Asymmetrical Power'], ['R', 'Incorrect Phase Rotation'], ['H', 'Modem Fail'], ['N', 'Pulsing Output Overflow'], ['D', 'Battery Failure'], ['M', 'Reverse Power']];
/** ใบอ่านหน่วย 2 ชุด: old = มิเตอร์เดิม, new = มิเตอร์ใหม่ (ชุดที่ไม่ได้กรอกไม่เก็บ) */
function parseReadings_(raw) {
  raw = typeof raw === 'string' ? parseJson_(raw, {}) : (raw || {});
  const out = {}, txt = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
  ['old', 'new'].forEach(w => {
    const x = raw[w] || {}, r = { at: (normDT_(x.at) || '').slice(0, 16), method: txt(x.method, 60), v: {} };
    READ_CODES.forEach(c => { const t = txt((x.v || {})[c[0]], 30); if (t) r.v[c[0]] = t; });
    const pick = (list, def) => def.map(c => c[0]).filter(c => (Array.isArray(list) ? list : []).indexOf(c) >= 0);
    r.err = pick(x.err, READ_ERR); r.warn = pick(x.warn, READ_WARN);
    if (r.at || r.method || Object.keys(r.v).length || r.err.length || r.warn.length) out[w] = r;
  });
  return Object.keys(out).length ? JSON.stringify(out) : '';
}
/** งานตรวจสอบมิเตอร์รายย่อย: ใบสั่งย่อยที่ปฏิบัติงานแล้วเสร็จต้องระบุผลการตรวจสอบ */
const INSPECT_CATS = ['4.5'];
const INSPECT = { NORMAL: 'มิเตอร์ทำงานปกติ', DAMAGED: 'มิเตอร์ชำรุด', VIOLATION: 'ละเมิดการใช้ไฟฟ้า' };
/** รายการให้เลือกตอนบันทึกผลตรวจสอบมิเตอร์ (2026-12-22.5) ผลิตภัณฑ์นอกรายการเลือก "อื่นๆ" แล้วระบุชื่อ */
const METER_BRANDS = ['MAHAJAK', 'MITSUBISHI', 'TTC', 'HOLLEY', 'ENERGY MAX', 'EP', 'IPG', 'JAA', 'PRECISE', 'TC KAIFA', 'KY', 'FUJI', 'MAS', 'GUNKUL', 'IPOWER', 'VENINE', 'EDMI'];
const METER_AMPS = ['5(15)', '15(45)', '30(100)', '5(100)', '5(6)'];
const DAMAGE_CAUSES = ['หมุนติดขัด', 'ที่ต่อสายไหม้', 'ไหม้ทั้งเครื่อง', 'ฝาครอบแตก', 'ไม่หมุน', 'หน้าจอดับ', 'หมุนขณะไม่มีโหลด', 'ไฟรั่วลงดิน',
  'มิเตอร์หมุนย้อนกลับ/ติด Solar cell', 'ติดตั้งผิด/สลับสาย', 'ติดมิเตอร์ไม่ตรงกับข้อมูลผู้ใช้ไฟฟ้า', 'มิเตอร์หาย', 'มิเตอร์ถูกสับเปลี่ยนแล้ว ก่อนตรวจสอบ', 'อื่นๆ'];
/** ผลตรวจสอบมิเตอร์ระดับใบสั่งงาน (งาน 4.5 ที่ไม่มีใบสั่งย่อย) เก็บในคอลัมน์ ins_* ของ Orders */
const ORDER_INS_COLS = { result: 'ins_result', result_note: 'ins_note', done_at: 'ins_at', done_by: 'ins_by', inspect: 'ins_inspect',
  cause: 'ins_cause', file_id: 'ins_file_id', latitude: 'ins_lat', longitude: 'ins_lng', meas: 'ins_meas' };
function orderIns_(o) { const x = { pea_no: '' }; Object.keys(ORDER_INS_COLS).forEach(k => { x[k] = o[ORDER_INS_COLS[k]] == null ? '' : String(o[ORDER_INS_COLS[k]]); }); return x; }
/** ผลวัดค่ามิเตอร์ (งานตรวจสอบมิเตอร์รายย่อย 4.5): หน่วยปัจจุบัน, แรงดัน/กระแส/PF ต่อเฟส, ค่าคงที่ (รอบ/kWh), จับรอบ → kW
 *  kW = (รอบ / ค่าคงที่) / (วินาที / 3600) */
/** มิเตอร์อิเล็กทรอนิกส์ขนาด 5(100) และ 5(6): จับรอบการหมุนไม่ได้ ใช้ kW จาก Code 093 หรือ 097 แทน (2026-12-22.5) */
function isElecAmp_(a) { return /^5\((100|6)\)/.test(String(a == null ? '' : a).replace(/\s+/g, '')); }
function phaseCount_(o) { return o.meter_type && o.meter_type !== '1P2W' ? 3 : 1; }
function parseMeas_(o, p, required) {
  const raw = typeof p.meas === 'string' ? parseJson_(p.meas, {}) : (p.meas || {});
  const num = v => { const s = String(v == null ? '' : v).replace(/,/g, '').trim(); if (s === '') return ''; const n = Number(s); if (!isFinite(n)) throw new Error('ค่าที่วัดต้องเป็นตัวเลข: ' + v); return n; };
  const mtype = METER_TYPES[raw.mtype] ? String(raw.mtype) : (METER_TYPES[o.meter_type] ? o.meter_type : '');
  const n = phaseCount_({ meter_type: mtype }), ph = [];
  // ทุกประเภท 3 เฟสใช้แบบฟอร์ม มต.ทม.5 เดียวกัน (2026-12-22.3) ; 3 เฟส 3 สาย (CT/VT) วัด 2 ชุด: เฟส A = Vab·Ia·cos θab, เฟส C = Vcb·Ic·cos θcb (ช่อง B เก็บ Vca และ Ib)
  const w3 = mtype === '3P3W_CTVT', el = x => w3 ? [x[0], x[2]] : x;
  const p3 = n === 3 && !!mtype;   // 3 เฟส: เพิ่มคลิปออน kW และ Lag/Lead ต่อเฟส, kW ที่ Code 093
  for (let i = 0; i < n; i++) { const x = (raw.phases || [])[i] || {}, y = { v: num(x.v), i: num(x.i), pf: num(x.pf) };
    if (p3) { y.clip = num(x.clip); y.lag = ['LAG', 'LEAD'].indexOf(String(x.lag || '')) >= 0 ? String(x.lag) : ''; }
    ph.push(y); }
  const elec = isElecAmp_(raw.amp);
  const m = { mtype: mtype, reading: num(raw.reading), phases: ph, k: num(raw.k), revs: elec ? '' : num(raw.revs), sec: elec ? '' : num(raw.sec) };
  // มิเตอร์ไม่หมุน (2026-12-24.2, กติกาของ prad): ไม่ต้องจับรอบ kW จากการจับรอบ = 0 และ %Error = -100 ; kW จากการวัดคำนวณตามปกติ
  const stop = !elec && (raw.stop === true || raw.stop === '1');
  if (stop) { m.stop = true; m.revs = 0; m.sec = ''; }
  if (p3 || elec) { m.c093 = stop ? '' : num(raw.c093); m.ccode = String(raw.ccode) === '097' ? '097' : '093'; }   // c093 = kW ที่อ่านจากรหัส ccode
  if (w3) m.w3 = true;
  // ข้อมูลเพิ่มเติมสำหรับแบบฟอร์มการตรวจสอบมิเตอร์ (ไม่บังคับ): ผลิตภัณฑ์/แบบ/พิกัด, ตราตะกั่ว 2 จุด, Lag/Lead, ตราตะกั่วที่ตีใหม่
  const txt = k => String(raw[k] == null ? '' : raw[k]).replace(/\s+/g, ' ').trim().slice(0, 60);
  const opt = (k, list) => list.indexOf(String(raw[k] || '')) >= 0 ? String(raw[k]) : '';
  METER_FORM_TEXT.forEach(k => { m[k] = txt(k); });
  m.seal1st = opt('seal1st', SEAL_ST); m.seal2st = opt('seal2st', SEAL_ST); m.lag = opt('lag', ['LAG', 'LEAD']); if (/_CT/.test(mtype)) m.side = opt('side', ['PRI', 'SEC']);
  ph.forEach(x => { if (x.pf !== '' && (x.pf < -1 || x.pf > 1)) throw new Error('ค่า PF ต้องอยู่ระหว่าง -1 ถึง 1'); });
  if (required) {
    const miss = [];
    if (m.reading === '') miss.push('หน่วยปัจจุบัน');
    ph.forEach((x, i) => { const t = n > 1 ? ' เฟส ' + 'ABC'[i] : ''; if (x.v === '') miss.push('แรงดัน' + t); if (x.i === '') miss.push('กระแส' + t); if (x.pf === '') miss.push('PF' + t); });
    if (elec) { if (m.c093 === '') miss.push('kW ที่ Code 093 หรือ 097'); } else { if (m.k === '') miss.push('ค่าคงที่การหมุน'); if (m.revs === '') miss.push('จำนวนรอบ'); if (m.sec === '' && !stop) miss.push('ระยะเวลาที่จับได้'); }
    if (miss.length) throw new Error('กรุณากรอกค่าการตรวจสอบมิเตอร์: ' + miss.join(', '));
  }
  m.kw = m.k > 0 && m.sec > 0 && m.revs !== '' ? Math.round(m.revs / m.k / (m.sec / 3600) * 1000) / 1000 : '';
  // kW จากการวัด = ผลรวมของ แรงดันเฟส x กระแสเฟส x PF ทุกเฟส / 1000 ; %Error = (kW จับรอบ / kW วัด - 1) x 100
  const full = el(ph).every(x => x.v !== '' && x.i !== '' && x.pf !== '');
  const pw = full ? el(ph).reduce((t, x) => t + x.v * x.i * x.pf, 0) / 1000 : 0, kwRaw = m.kw !== '' ? m.revs / m.k / (m.sec / 3600) : 0;
  m.pkw = full ? Math.round(pw * 1000) / 1000 : '';
  m.err = m.kw !== '' && pw ? Math.round((kwRaw / pw - 1) * 10000) / 100 : '';
  if (elec && !p3) {   // 1 เฟส อิเล็กทรอนิกส์: %Error = (kW ที่ Code 093/097 / kW วัด - 1) x 100
    m.mkw = m.c093; m.ksrc = m.c093 !== '' ? 'C093' : '';
    m.err = m.c093 !== '' && pw ? Math.round((m.c093 / pw - 1) * 10000) / 100 : '';
  }
  if (p3) {
    // กิโลวัตต์แต่ละเฟส = Van x Ia x cos θ / 1000 ; รวม = A + B + C (m.pkw) ; คลิปออนรวม = ผลรวมคลิปออนทุกเฟส
    // kW มิเตอร์ = Code 093 ถ้ากรอก ไม่เช่นนั้นจากการจับรอบ ; %Error = (kW มิเตอร์ / kW คลิปออนรวม - 1) x 100
    ph.forEach(x => { x.kw = x.v !== '' && x.i !== '' && x.pf !== '' ? Math.round(x.v * x.i * x.pf) / 1000 : ''; });
    const cfull = el(ph).every(x => x.clip !== ''), cw = cfull ? el(ph).reduce((t, x) => t + x.clip, 0) : 0;
    m.ckw = cfull ? Math.round(cw * 1000) / 1000 : '';
    const mk = m.c093 !== '' ? m.c093 : (m.kw !== '' ? kwRaw : '');
    m.ksrc = m.c093 !== '' ? 'C093' : m.kw !== '' ? 'REV' : '';
    m.mkw = mk === '' ? '' : Math.round(mk * 1000) / 1000;
    m.err = mk !== '' && cw ? Math.round((mk / cw - 1) * 10000) / 100 : '';
  }
  if (stop) { m.kw = 0; m.ksrc = 'STOP'; m.err = -100; if (p3) m.mkw = 0; }
  const any = !!raw.mtype || (elec && m.c093 !== '') || (p3 && (m.c093 !== '' || ph.some(x => x.clip !== ''))) || METER_FORM_TEXT.some(k => m[k]) || m.seal1st || m.seal2st || m.lag || m.reading !== '' || m.k !== '' || m.revs !== '' || m.sec !== '' || ph.some(x => x.v !== '' || x.i !== '' || x.pf !== '');
  return any ? m : null;
}
const METER_FORM_TEXT = ['brand', 'model', 'amp', 'volt', 'seal1', 'seal1no', 'seal2', 'seal2no', 'newseal', 'ct', 'pt', 'mult', 'trva'];   // ct/pt/mult/trva: อัตราส่วน CT, PT, ตัวคูณ, หม้อแปลง (มิเตอร์ประกอบ CT)
const SEAL_ST = ['NORMAL', 'ABNORMAL', 'NONE'];
const CAUSE_OTHER = 'อื่นๆ';   // 2026-12-26.2: ต้องระบุข้อความ (cause_other) เก็บเป็น "อื่นๆ (ข้อความ)"
const METER_LOST = 'มิเตอร์หาย';
const METER_SWAPPED = 'มิเตอร์ถูกสับเปลี่ยนแล้ว ก่อนตรวจสอบ';   // 2026-12-26.2: ไม่สร้างใบสั่งเบิก (มีมิเตอร์ใหม่ติดตั้งแล้ว) และไม่บังคับข้อมูลมิเตอร์
const SIGNER_GROUPS = ['พนักงาน', 'ลูกจ้าง'];
function isInspect_(o) { return INSPECT_CATS.indexOf(o.category || o.sug_category) >= 0; }

const SHEETS = {
  Config: ['key', 'value', 'note'],
  Roles: ['emp_id', 'username', 'name', 'role', 'active', 'updated_at', 'updated_by'],
  Staff: ['staff_id', 'name', 'nickname', 'position', 'group', 'username', 'active'],
  Vehicles: ['plate', 'type', 'active', 'note'],
  Orders: ['wo_no', 'status', 'created_at', 'created_by_id', 'created_by_name', 'title', 'detail',
    'start_at', 'end_at', 'due_req', 'supervisor_id', 'supervisor_name', 'workers', 'vehicles',
    'approver_id', 'approver_name', 'sug_category', 'category', 'category_other', 'priority', 'due_date',
    'item_type', 'item_qty', 'approved_at', 'approved_by', 'result_detail', 'first_submitted_at', 'submitted_at',
    'rework_count', 'closed_at', 'closed_by', 'return_note', 'updated_at', 'edit_req',
    'ins_result', 'ins_note', 'ins_at', 'ins_by', 'ins_inspect', 'ins_cause', 'ins_file_id', 'ins_lat', 'ins_lng', 'ins_meas',
    'cust_ca', 'cust_name', 'cust_addr', 'cust_pea', 'meter_type', 'job_detail', 'note', 'cr_order_no', 'fwd_from', 'go_seq', 'open_affil', 'open_by_id', 'merged_to', 'reopen_at'],
  OrderItems: ['wo_no', 'seq', 'item_type', 'pea_no', 'note', 'added_by', 'added_at',
    'result', 'result_note', 'done_at', 'done_by', 'file_id', 'latitude', 'longitude', 'inspect', 'cause', 'meas',
    'cust_ca', 'cust_name', 'cust_addr', 'cust_lat', 'cust_lng', 'req_no', 'req_date', 'req_note', 'cust_mru', 'new_pea', 'readings', 'fwd_wo', 'go_seq', 're_st', 're_at', 're_by', 're_by_id', 're_note', 're_old'],
  Photos: ['photo_id', 'wo_no', 'kind', 'round', 'taken_at', 'latitude', 'longitude', 'accuracy_m', 'taken_by',
    'file_id', 'file_url', 'file_name', 'active', 'uploaded_at', 'pea_no'],
  Events: ['ts', 'wo_no', 'action', 'by_id', 'by_name', 'note'],
  Transformers: ['tr_id', 'pea_no', 'phase', 'tr_kind', 'kva', 'location', 'latitude', 'longitude', 'group', 'active', 'created_at', 'created_by', 'updated_at', 'updated_by', 'feeder_names'],
  TrLoads: ['load_id', 'tr_id', 'pea_no', 'location', 'phase', 'kva', 'measured_at', 'by_id', 'by_name', 'feeders', 'data', 'total_kw', 'load_pct', 'latitude', 'longitude', 'note', 'active', 'deleted_at', 'deleted_by'],
  TrPhotos: ['file_id', 'tr_id', 'pea_no', 'label', 'taken_at', 'latitude', 'longitude', 'taken_by', 'load_id'],
  BillAdj: ['wo_no', 'pea_no', 'status', 'ack_at', 'ack_by', 'adj_at', 'adj_by', 'res_sig', 'updated_at', 'updated_by'],
  AuthLog: ['timestamp', 'username', 'action', 'email', 'result']
};

// ===================== ติดตั้ง (รันครั้งเดียว) =====================
function setup() {
  const ss = ss_(true);
  console.log('ไฟล์ฐานข้อมูล: ' + ss.getUrl());
  Object.keys(SHEETS).forEach(n => ensureSheet_(n, SHEETS[n]));
  const cfg = config_();
  const defaults = [
    ['APP_NAME', 'ระบบมอบหมายและติดตามงาน ผมต. กฟจ.ลำปาง', ''],
    ['REGISTER_SHEET_ID', REGISTER_SHEET_DEFAULT, 'ชีตสมาชิก Dashboard ผมต. (ใช้ร่วม 3 ระบบ)'],
    ['REGISTER_TAB', 'Register', ''],
    ['HEAD_EMP_ID', HEAD_EMP_DEFAULT, 'รหัสพนักงาน หผ.มต. (เห็น/อนุมัติได้ทุกใบ และกำหนดสิทธิ์ผู้อื่นได้ เช่น ผู้ควบคุมระบบ)'],
    ['PHOTO_FOLDER_ID', '', 'โฟลเดอร์รูปปฏิบัติงาน (เว้นว่าง = สร้างให้อัตโนมัติ)'],
    ['CUSTOMER_FOLDER_ID', CUSTOMER_FOLDER_DEFAULT, 'โฟลเดอร์ไฟล์ข้อมูลผู้ใช้ไฟฟ้า (XLSX/Google Sheet/CSV ใช้ไฟล์ล่าสุด)'],
    ['REGISTER_ADMIN_EMAIL', '', 'อีเมลรับคำขอลงทะเบียน (เว้นว่าง = เจ้าของสคริปต์)'],
    ['NOTIFY_EMAIL', 'FALSE', 'TRUE = ส่งอีเมลแจ้งผู้อนุมัติ/ผู้ควบคุมงานเมื่อสถานะใบงานเปลี่ยน'],
    ['PUBLIC_URL', '', 'URL หน้าเว็บ (เว้นว่าง = URL /exec ของสคริปต์นี้)'],
    ['FRONTEND_URL', '', 'URL หน้าเว็บบน GitHub Pages (ถ้าตั้ง ลิงก์ /exec จะพาไปหน้านี้)'],
    ['PEA_OFFICE', 'กฟจ.ลำปาง', 'ชื่อการไฟฟ้าที่พิมพ์ในแบบฟอร์มการตรวจสอบมิเตอร์'],
    ['GOOGLE_MAPS_KEY', '', 'คีย์ Google Maps JavaScript API สำหรับแผนที่ท้ายใบสั่งงาน (เว้นว่าง = ใช้แผนที่ OpenStreetMap)'],
    ['METER_SWAP_CATS', SWAP_CATS_DEFAULT, 'หมวดงานที่ใบสั่งย่อยมิเตอร์ใช้หน้าบันทึกผลแบบสับเปลี่ยนมิเตอร์ (คั่นด้วย , และจัดรูปแบบช่องเป็นข้อความ)'],
    ['SWAP_PHOTO4', '', 'ชื่อรูปที่ 4 ของงานสับเปลี่ยนมิเตอร์ (ตั้งชื่อแล้ว = บังคับถ่าย, เว้นว่าง = ไม่บังคับ)'],
    ['INV_SHEET_ID', INV_SHEET_DEFAULT, 'ไฟล์ฐานข้อมูลเบิกจ่ายพัสดุ ผมต. (เมนูระบบเบิกจ่ายพัสดุ + คำร้องงานจ้างเหมา ใช้ไฟล์นี้เป็นฐานข้อมูล)'],
    ['WORKORDER_USERS', '', 'รหัสพนักงาน/Username ผู้ปฏิบัติงาน (ไม่ใช่ผู้อนุมัติ) ที่ยังใช้เมนูใบสั่งงานได้ คั่นด้วย , (เว้นว่าง = เฉพาะผู้อนุมัติ)']
  ];
  defaults.forEach(d => { if (!(d[0] in cfg)) append_('Config', { key: d[0], value: d[1], note: d[2] }); });

  if (!table_('Roles').rows.length) {
    const t = now_();
    appendMany_('Roles', [
      { emp_id: '497379', name: 'นายปรัชญา ปัญญาอิ่นแก้ว', role: ROLE.HEAD, active: 'TRUE', updated_at: t, updated_by: 'setup' },
      { emp_id: '487618', name: 'นายสุชาติ ใจงาม', role: ROLE.APPROVER, active: 'TRUE', updated_at: t, updated_by: 'setup' },
      { emp_id: '506619', name: 'นายพิชยา ณ ลำปาง', role: ROLE.APPROVER, active: 'TRUE', updated_at: t, updated_by: 'setup' }
    ]);
  }
  if (!table_('Staff').rows.length) {
    const S = (id, name, nick, pos, group) => ({ staff_id: id, name: name, nickname: nick || '', position: pos, group: group, active: 'TRUE' });
    appendMany_('Staff', [
      S('497379', 'นายปรัชญา ปัญญาอิ่นแก้ว', '', 'หผ.มต.', 'พนักงาน'),
      S('487618', 'นายสุชาติ ใจงาม', '', 'ชผ.มต.', 'พนักงาน'),
      S('462595', 'นายอานนท์ มุสิกะปาน', '', 'พชง.7', 'พนักงาน'),
      S('509168', 'นายฉัตรชัย ศรีตนชัย', '', 'พชง.5', 'พนักงาน'),
      S('506619', 'นายพิชยา ณ ลำปาง', '', 'นทน.6', 'พนักงาน'),
      S('503679', 'นายวราวุฒิ ปัญญาเก่ง', '', 'พชง.5', 'พนักงาน'),
      S('505575', 'นายวุฒิชัย โยริยะ', '', 'พชง.5', 'พนักงาน'),
      S('9005087', 'นายฤทธิพงศ์ ศรีไวย', '', 'ชชง.', 'ลูกจ้าง'),
      S('9005085', 'นายอารูธ์ จันทร์สืบ', '', 'ชชง.', 'ลูกจ้าง'),
      S('9012497', 'นายศักดิ์ดา ตาเมืองมูล', '', 'ชชง.', 'ลูกจ้าง'),
      S('E01', 'นายนรินทร์ อินศรี', 'บอย', 'ผู้ปฏิบัติงานระบบไฟฟ้า', 'ผู้ปฏิบัติงานระบบไฟฟ้า'),
      S('E02', 'นายวิรุจน์ ดวงมะวงค์', 'อู๊ด', 'ผู้ปฏิบัติงานระบบไฟฟ้า', 'ผู้ปฏิบัติงานระบบไฟฟ้า'),
      S('E03', 'นายสมภพ ปัญโญนัน', 'มล', 'ผู้ปฏิบัติงานระบบไฟฟ้า', 'ผู้ปฏิบัติงานระบบไฟฟ้า'),
      S('E04', 'นายสุรักษ์ อภิทนัง', 'อึ่ง', 'ผู้ปฏิบัติงานระบบไฟฟ้า', 'ผู้ปฏิบัติงานระบบไฟฟ้า'),
      S('E05', 'นายนนทวัฒน์ แสนคำอ้าย', 'ทิว', 'ผู้ปฏิบัติงานระบบไฟฟ้า', 'ผู้ปฏิบัติงานระบบไฟฟ้า'),
      S('E06', 'นายสมศักดิ์ โพชนา', 'ดาม', 'ผู้ปฏิบัติงานระบบไฟฟ้า', 'ผู้ปฏิบัติงานระบบไฟฟ้า'),
      S('E07', 'นายพงษ์สิทธิ์ วงศ์หาญ', 'ตุ๋ย', 'ผู้ปฏิบัติงานระบบไฟฟ้า', 'ผู้ปฏิบัติงานระบบไฟฟ้า'),
      S('E08', 'นายสุพจน์ พงษ์ก๋าแก้ว', 'บูม', 'ผู้ปฏิบัติงานระบบไฟฟ้า', 'ผู้ปฏิบัติงานระบบไฟฟ้า')
    ]);
  }
  if (!table_('Vehicles').rows.length) {
    const V = (plate, type) => ({ plate: plate, type: type, active: 'TRUE' });
    appendMany_('Vehicles', [
      V('1กฎ 4741', 'จักรยานยนต์ กฟภ.'), V('1กฎ 4740', 'จักรยานยนต์ กฟภ.'),
      V('บว 1615 ลป', 'รถยนต์ กฟภ.'), V('บว 392 ลป', 'รถยนต์ กฟภ.'), V('บว 4748 ลป', 'รถยนต์ กฟภ.'),
      V('กน 446 ลป', 'รถยนต์ กฟภ.'), V('บว 572 ลป', 'รถยนต์ กฟภ.')
    ]);
  }
  const def = ss.getSheetByName('Sheet1') || ss.getSheetByName('ชีต1');
  if (def && ss.getSheets().length > 1 && def.getLastRow() === 0) { try { ss.deleteSheet(def); } catch (e) {} }
  // ตรวจว่าอ่านชีต Register ได้
  const r = reg_(true);
  console.log('อ่านชีต Register ได้ ' + r.values.length + ' บัญชี');
  try { MailApp.getRemainingDailyQuota(); } catch (e) {}
  photoRoot_();
  console.log('ติดตั้งเสร็จ: ' + ss.getUrl());
}

// ===================== Web app =====================
function doGet(e) {
  const q = (e && e.parameter) || {};
  if (q.decide) return decidePage_(q);
  if (q.api === 'ping') { if (q.warm) regWarm_(); return json_({ ok: true, data: { app: 'workorder-api', time: now_() } }); }
  if (q.page === 'inv') return HtmlService.createHtmlOutputFromFile('Inv')     // หน้าระบบเบิกจ่ายพัสดุ (เปิดในกรอบของระบบมอบหมายงาน)
    .setTitle('ระบบเบิกจ่ายพัสดุ ผมต.').addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  const front = frontendUrl_();
  if (front && !q.legacy) return movedPage_(front + (q.page === 'register' ? '?page=register' : ''));
  // ใช้ไฟล์ตรงๆ ไม่ผ่าน template (หน้าเว็บอ่าน ?page=register เองผ่าน google.script.url)
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('ระบบใบสั่งงาน ผมต.')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}
/** เรียกจากหน้าเว็บ: google.script.run.api(token, action, payload) */
function api(token, action, payload) {
  MEMO_ = {}; INV_M_ = null; LOCK_DEPTH_ = 0; HOT_ = {}; AFTER_ = [];
  try {
    payload = payload || {};
    const pub = PUBLIC_ACTIONS[action];
    if (pub) return ok_(pub(payload));
    const user = getSession_(token);
    if (!user) return { ok: false, error: 'SESSION_EXPIRED', message: 'Session หมดอายุ กรุณาเข้าสู่ระบบใหม่' };
    if (action.indexOf('inv.') === 0) {   // หน้าเว็บระบบเบิกจ่ายพัสดุ
      if (!canInv_(user)) throw new Error(accessOf_(user) === ACCESS.PBR ? 'พนักงานสังกัด ผบร. ไม่มีสิทธิ์ใช้ระบบเบิกจ่ายพัสดุ' : 'บัญชีนี้ดูได้เฉพาะ Dashboard ข้อมูลผู้บริหาร');
      return ok_(inv_().run(woCtx_(user), action.slice(4), payload));
    }
    const fn = ACTIONS[action];
    if (!fn) throw new Error('ไม่รู้จักคำสั่ง: ' + action);
    needAction_(user, action);
    const ver = dataVer_();   // เวอร์ชันข้อมูลก่อนอ่าน: หน้าเว็บใช้ตัดสินว่าข้อมูลที่จำไว้ยังใหม่อยู่หรือไม่
    const out = ok_(fn(user, payload));
    out.ver = ver;
    return out;
  } catch (e) {
    console.error(action, e && e.stack);
    return { ok: false, error: 'ERROR', message: String(e && e.message || e) };
  }
}
/** สำหรับเปิดหน้าเว็บจากที่อื่น (เช่น GitHub Pages): POST text/plain {"token","action","payload"} */
function doPost(e) {
  let req;
  try { req = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (err) { return json_({ ok: false, error: 'BAD_REQUEST', message: 'รูปแบบคำขอไม่ถูกต้อง' }); }
  return json_(api(req.token || null, String(req.action || ''), req.payload || {}));
}
/** URL หน้าเว็บบน GitHub Pages (Config FRONTEND_URL) ถ้าตั้งไว้ ลิงก์ /exec จะพาไปหน้าใหม่ (?legacy=1 = เปิดหน้าเดิมใน Apps Script) */
function frontendUrl_() { return String(config_().FRONTEND_URL || '').trim().replace(/[?#].*$/, ''); }
function movedPage_(url) {
  const u = esc_(url);
  return HtmlService.createHtmlOutput(
    `<div style="font-family:Tahoma,sans-serif;max-width:480px;margin:60px auto;padding:28px;border:1px solid #d6dde3;border-radius:12px;text-align:center">
      <div style="font-size:40px">🗂️</div><p style="font-size:17px;color:#1c2b39">ระบบใบสั่งงาน ผมต. ย้ายไปที่อยู่ใหม่แล้ว</p>
      <a target="_top" href="${u}" style="display:inline-block;background:#5b2c83;color:#fff;text-decoration:none;font-weight:bold;padding:12px 26px;border-radius:8px">เปิดระบบ</a>
      <p style="font-size:13px;color:#62717e;margin-top:16px;word-break:break-all">${u}</p></div>`)
    .setTitle('ระบบใบสั่งงาน ผมต.').addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function ok_(data) { return { ok: true, data: JSON.parse(JSON.stringify(data === undefined ? null : data)) }; }

const PUBLIC_ACTIONS = {
  login: p => login_(p.username, p.password),
  register: p => register_(p),
  warm: () => { regWarm_(); return { ok: true }; },
  registerOptions: () => ({ affils: AFFILS }),
  requestReset: p => requestReset_(p.username),
  confirmReset: p => confirmReset_(p.username, p.otp, p.password)
};
const ACTIONS = {
  bootstrap: bootstrap_,
  calendar: calendar_,
  dayDetail: dayDetail_,
  availability: availability_,
  overlapCheck: overlapCheck_,
  saveOrder: saveOrder_, saveFlow: saveFlow_,
  getOrder: getOrder_,
  listOrders: listOrders_,
  custSearch: custSearch_, custIndex: custIndex_, billIndex: billIndex_,
  cancelOrder: cancelOrder_,
  requestEdit: requestEdit_,
  forwardItems: forwardItems_,
  saveItemSeq: saveItemSeq_,
  saveOrderSeq: saveOrderSeq_,
  approvalCheck: approvalCheck_,
  approveOrder: approveOrder_,
  returnOrder: returnOrder_,
  addItems: addItems_,
  dupCheck: dupCheck_,
  worklistCheck: worklistCheck_,
  mergeDup: mergeDup_,
  lookupCustomer: lookupCustomer_,
  lookupCustomers: lookupCustomers_, meterInfo: meterInfo_,
  customerData: customerData_,
  listTransformers: listTransformers_,
  saveTransformer: saveTransformer_,
  setTransformerLocation: setTransformerLocation_,
  removeTransformer: removeTransformer_,
  importTransformers: importTransformers_,
  uploadTrPhoto: uploadTrPhoto_,
  saveTrLoad: saveTrLoad_,
  listTrLoads: listTrLoads_,
  getTrLoad: getTrLoad_,
  removeTrLoad: removeTrLoad_,
  trDashboard: trDashboard_,
  removeItem: removeItem_,
  uploadPhoto: uploadPhoto_,
  removePhoto: removePhoto_,
  photoData: photoData_,
  photosData: photosData_,
  recordItem: (u, p) => once_(u, p, () => recordItem_(u, p)),
  itemReview: itemReview_,
  itemReviews: itemReviews_,
  reopenOrder: reopenOrder_,
  counts: counts_,
  sync: sync_,
  submitResult: submitResult_,
  closeOrder: closeOrder_,
  reworkOrder: reworkOrder_,
  stats: stats_,
  overview: overview_,
  billList: billList_,
  billSearch: billSearch_,
  billSet: billSet_,
  listUsers: listUsers_,
  setRole: setRole_,
  deleteUser: deleteUser_,
  pendingUsers: pendingUsers_,
  decideUser: decideUser_,
  saveStaff: saveStaff_,
  saveVehicle: saveVehicle_,
  myAccount: myAccount_,
  requestEmailVerify: requestEmailVerify_,
  confirmEmail: confirmEmail_,
  crList: crList_,
  crGet: crGet_,
  crSave: crSave_,
  crCancel: crCancel_,
  crAck: crAck_,
  crMeterForm: crMeterForm_,
  logout: (u, p) => { CacheService.getScriptCache().remove('WS_' + p.token); return true; }
};

// ===================== ตัวช่วยชีต =====================
var MEMO_ = {};
var SS_ = null;
/** ไฟล์ฐานข้อมูล: ถ้าสคริปต์ผูกกับชีตใช้ชีตนั้น ถ้าเป็นโปรเจกต์เดี่ยว (สร้างจาก script.google.com)
 *  ใช้ Script Property DB_SHEET_ID (setup สร้างไฟล์ "ฐานข้อมูลใบสั่งงาน ผมต." ให้อัตโนมัติ) */
function ss_(create) {
  if (SS_) return SS_;
  let ss = null;
  try { ss = SpreadsheetApp.getActive(); } catch (e) { ss = null; }
  if (!ss) {
    const props = PropertiesService.getScriptProperties();
    const id = props.getProperty('DB_SHEET_ID');
    if (id) ss = SpreadsheetApp.openById(id);
    else if (create) { ss = SpreadsheetApp.create('ฐานข้อมูลใบสั่งงาน ผมต.'); props.setProperty('DB_SHEET_ID', ss.getId()); }
    else throw new Error('ยังไม่ได้ติดตั้งฐานข้อมูล กรุณารันฟังก์ชัน setup ในหน้า Apps Script ก่อน');
  }
  return (SS_ = ss);
}
function sh_(name) {
  const s = ss_().getSheetByName(name);
  if (!s) throw new Error('ไม่พบชีต ' + name + ' (รันฟังก์ชัน setup ก่อน)');
  return s;
}
function ensureSheet_(name, header) {
  let s = ss_().getSheetByName(name);
  if (!s) { s = ss_().insertSheet(name); }
  const lastC = Math.max(s.getLastColumn(), 1);
  const h = s.getRange(1, 1, 1, lastC).getDisplayValues()[0];
  const add = header.filter(c => h.indexOf(c) < 0);
  if (add.length) {
    let at = h.filter(x => x !== '').length;
    s.getRange(1, at + 1, 1, add.length).setValues([add]).setFontWeight('bold');
  }
  s.setFrozenRows(1);
  bump_(name); headDrop_(name);
  return s;
}
/* ===== แคชตาราง: อ่านชีตครั้งเดียวแล้วเก็บใน CacheService ใช้ร่วมทุกคำขอ (ไม่ต้องเปิดไฟล์ชีตทุกครั้ง)
 * เขียนผ่าน append_/update_/deleteRow_ จะเปลี่ยนเวอร์ชันแคชของชีตนั้นทันที
 * แก้ข้อมูลในชีตด้วยมือ: ตัว onEdit ด้านล่างเปลี่ยนเวอร์ชันให้เอง (หรือรันฟังก์ชัน clearCache)
 * ตั้งแต่ 2026-12-19.3 เก็บแคชนานสุด 6 ชั่วโมง (เดิม 10 นาที) เพราะทุกการเขียนเปลี่ยนเวอร์ชันแคชอยู่แล้ว */
/* สคริปต์ผูกกับชีต = onEdit ทำงานเมื่อแก้ชีตด้วยมือ จึงเก็บได้นาน 6 ชม. / โปรเจกต์เดี่ยว (DB_SHEET_ID) ไม่มี onEdit ใช้ 10 นาทีเหมือนเดิม */
const TABLE_TTL = (() => { try { return SpreadsheetApp.getActive() ? 6 * 3600 : 10 * 60; } catch (e) { return 10 * 60; } })(), CHUNK = 30000;   // CacheService จำกัด 100KB ต่อค่า อักษรไทยใช้ 3 ไบต์ต่อตัว
function cacheGetBig_(key) {
  const c = CacheService.getScriptCache(), n = +(c.get(key) || 0);
  if (!n) return null;
  const keys = []; for (let i = 0; i < n; i++) keys.push(key + '_' + i);
  const got = c.getAll(keys), parts = [];
  for (let i = 0; i < n; i++) { if (got[keys[i]] == null) return null; parts.push(got[keys[i]]); }
  try { return JSON.parse(parts.join('')); } catch (e) { return null; }
}
function cachePutBig_(key, obj, ttl) {
  try {
    const str = JSON.stringify(obj), parts = {};
    let n = 0; for (let i = 0; i < str.length; i += CHUNK) parts[key + '_' + n++] = str.slice(i, i + CHUNK);
    if (n > 40) return;
    const c = CacheService.getScriptCache(); c.putAll(parts, ttl || TABLE_TTL); c.put(key, String(n), ttl || TABLE_TTL);
  } catch (e) { console.warn('cache put ' + key + ': ' + e); }
}
function values_(name) {
  if (MEMO_[name]) return MEMO_[name];
  const c = CacheService.getScriptCache();
  let ver = c.get('TV_' + name), v = ver ? cacheGetBig_('TB_' + name + '_' + ver) : null;
  if (!v) {
    v = sh_(name).getDataRange().getDisplayValues();
    if (!ver) { ver = String(Date.now()); c.put('TV_' + name, ver, TABLE_TTL); }
    cachePutBig_('TB_' + name + '_' + ver, v);
  }
  return (MEMO_[name] = v);
}
function bump_(name) {
  delete MEMO_[name];
  try { CacheService.getScriptCache().put('TV_' + name, String(Date.now()) + Math.random().toString(36).slice(2, 6), TABLE_TTL); } catch (e) {}
}
/* ----- เขียนแล้วไม่ต้องอ่านชีตใหม่ทั้งแผ่น (2026-12-26.4) -----
 * เดิมทุกการเขียนทิ้งแคชของชีตนั้น คำขอถัดไปต้องอ่านทั้งชีตใหม่ ยิ่งข้อมูลมากยิ่งช้า
 * ระหว่างถือล็อก (ไม่มีใครเขียนแทรกได้) แก้ค่าในหน่วยความจำให้ตรงกับที่เขียน แล้วเก็บลงแคชครั้งเดียวก่อนปล่อยล็อก */
let HOT_ = {};
/** fn(v) แก้ค่าในตาราง v ให้ตรงกับชีต ; ใช้ไม่ได้ (ไม่ได้ถือล็อก/ยังไม่ได้อ่านตาราง/ค่าที่ชีตอาจแปลง) = ทิ้งแคชแบบเดิม */
function wrote_(name, rows, fn) {
  const v = MEMO_[name], ok = LOCK_DEPTH_ > 0 && !!v && rows.every(r => r.every(x => !/^['=]|\r/.test(x))) && fn(v) !== false;
  bump_(name);
  if (ok) { MEMO_[name] = v; HOT_[name] = 1; } else delete HOT_[name];
}
function hotFlush_() {
  const names = Object.keys(HOT_); HOT_ = {}; if (!names.length) return;
  try {
    SpreadsheetApp.flush();   // ให้ชีตเขียนเสร็จก่อนประกาศเวอร์ชันใหม่
    const c = CacheService.getScriptCache();
    names.forEach(n => { const v = MEMO_[n]; if (!v) return; const ver = String(Date.now()) + Math.random().toString(36).slice(2, 6); cachePutBig_('TB_' + n + '_' + ver, v); c.put('TV_' + n, ver, TABLE_TTL); });
  } catch (e) { console.warn('hotFlush: ' + e); names.forEach(bump_); }
}
/** หัวตารางอย่างเดียว (เพิ่มแถวโดยไม่ต้องอ่านทั้งชีต เช่น Events ที่ยาวขึ้นเรื่อย ๆ) */
function head_(name) {
  if (MEMO_[name]) return MEMO_[name][0] || [];
  const c = CacheService.getScriptCache(), k = 'TH_' + name, got = c.get(k); if (got) return JSON.parse(got);
  const s = sh_(name), h = s.getRange(1, 1, 1, Math.max(s.getLastColumn(), 1)).getDisplayValues()[0];
  c.put(k, JSON.stringify(h), TABLE_TTL); return h;
}
function headDrop_(name) { try { CacheService.getScriptCache().remove('TH_' + name); } catch (e) {} }
/** รันเองเมื่อแก้ข้อมูลในชีตด้วยมือ แล้วอยากให้หน้าเว็บเห็นทันที */
function clearCache() { Object.keys(SHEETS).forEach(n => { bump_(n); headDrop_(n); }); CacheService.getScriptCache().remove('PENDING_USERS'); console.log('ล้างแคชแล้ว'); }
function onEdit(e) { try { const n = e.range.getSheet().getName(); bump_(n); headDrop_(n); } catch (err) {} }
/* ===== เวอร์ชันข้อมูลรวม (2026-12-19.3): หน้าเว็บถามเป็นรอบ ๆ ว่ามีข้อมูลใหม่หรือไม่ (คำสั่ง sync)
 * อ่านแค่เลขเวอร์ชันจาก CacheService ครั้งเดียว ไม่เปิดชีต จึงเร็วมาก
 * เลขเปลี่ยนเมื่อมีการเขียน/แก้ชีตใดก็ตามของระบบงาน หรือชีตใบสั่ง/พัสดุของระบบเบิกจ่ายพัสดุ */
const INV_VER_SHEETS = ['Orders', 'OrderLines', 'IssuedItems', 'Items', 'Users', 'LaborRates', 'LaborBudget', 'OrderLabor', 'BulkStock'];
function dataVer_() {
  try {
    const keys = Object.keys(SHEETS).filter(n => n !== 'AuthLog').map(n => 'TV_' + n).concat(INV_VER_SHEETS.map(n => 'ITV_' + n), INV_VER_SHEETS.map(n => 'ITW_' + n));
    const got = CacheService.getScriptCache().getAll(keys);
    const s = keys.map(k => got[k] || '').join('|');
    let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  } catch (e) { return ''; }
}
/** หน้าเว็บเรียกทุก ~1 นาที: ส่งเวอร์ชันข้อมูล + ตัวเลขบนเมนู (นับใหม่เฉพาะเมื่อข้อมูลเปลี่ยน หรือขอ full) */
function sync_(user, p) {
  const ver = dataVer_();
  return { ver: ver, changed: ver !== p.ver, counts: (ver !== p.ver || p.full) ? menuCounts_(user) : null };
}
function table_(name) {
  const v = values_(name), header = v[0] || [];
  const rows = [];
  for (let i = 1; i < v.length; i++) {
    const o = { _row: i + 1 };
    let any = false;
    header.forEach((h, j) => { if (h) { o[h] = v[i][j]; if (v[i][j] !== '') any = true; } });
    if (any) rows.push(o);
  }
  return { header: header, rows: rows };
}
function append_(name, obj) { appendMany_(name, [obj]); }
function appendMany_(name, objs) {
  if (!objs.length) return;
  const s = sh_(name), h = head_(name);
  const rows = objs.map(o => h.map(k => o[k] === undefined || o[k] === null ? '' : String(o[k])));
  const at = s.getLastRow() + 1;
  s.getRange(at, 1, rows.length, h.length).setNumberFormat('@').setValues(rows);
  wrote_(name, rows, v => { if (v.length !== at - 1) return false; rows.forEach(x => v.push(x)); });
}
function update_(name, rowNum, patch) {
  const s = sh_(name), h = values_(name)[0];
  const range = s.getRange(rowNum, 1, 1, h.length);
  const cur = range.getDisplayValues()[0];
  const cached = values_(name)[rowNum - 1];
  if (!cached || String(cached[0]) !== String(cur[0])) {   /* มีการแทรก/ลบแถวในชีตด้วยมือ แคชเลื่อน */
    bump_(name); throw new Error('ข้อมูลในชีต ' + name + ' เพิ่งถูกแก้ไขด้วยมือ กรุณากดทำรายการอีกครั้ง');
  }
  h.forEach((k, j) => { if (patch[k] !== undefined) cur[j] = patch[k] === null ? '' : String(patch[k]); });
  range.setNumberFormat('@').setValues([cur]);
  wrote_(name, [cur], v => { v[rowNum - 1] = cur; });
}
/** เขียนคอลัมน์เดียวหลายแถวในครั้งเดียว vals = { เลขแถว: ค่า } (เลขแถวต้องมาจากการอ่านชีตใหม่ เรียก bump_ ก่อนอ่าน) */
function setCol_(name, col, vals) {
  const rows = Object.keys(vals).map(Number); if (!rows.length) return;
  const lo = Math.min.apply(null, rows), hi = Math.max.apply(null, rows), c = values_(name)[0].indexOf(col) + 1;
  const range = sh_(name).getRange(lo, c, hi - lo + 1, 1), v = range.getDisplayValues();
  rows.forEach(r => { v[r - lo][0] = String(vals[r]); });
  range.setNumberFormat('@').setValues(v);
  bump_(name);
}
/** เขียนหลายแถวในครั้งเดียว recs = { เลขแถว: {คอลัมน์: ค่า} } (อ่าน/เขียนช่วงเดียวจากแถวแรกถึงแถวสุดท้าย ; เลขแถวต้องมาจากการอ่านชีตใหม่ เรียก bump_ ก่อนอ่าน) */
function setRows_(name, recs) {
  const rows = Object.keys(recs).map(Number); if (!rows.length) return;
  const lo = Math.min.apply(null, rows), hi = Math.max.apply(null, rows), h = values_(name)[0];
  const range = sh_(name).getRange(lo, 1, hi - lo + 1, h.length), v = range.getDisplayValues();
  rows.forEach(r => { h.forEach((k, j) => { if (recs[r][k] !== undefined) v[r - lo][j] = String(recs[r][k]); }); });
  range.setNumberFormat('@').setValues(v);
  wrote_(name, v, t => { v.forEach((x, i) => { t[lo - 1 + i] = x; }); });
}
function deleteRow_(name, rowNum) { sh_(name).deleteRow(rowNum); wrote_(name, [], v => { v.splice(rowNum - 1, 1); }); }
function config_() {
  const c = {};
  try { table_('Config').rows.forEach(r => { c[r.key] = r.value; }); } catch (e) {}
  return c;
}
/** ล็อกทั้งสคริปต์ เรียกซ้อนกันได้ (ระบบพัสดุใน Inventory.gs ใช้ล็อกเดียวกัน) */
let LOCK_DEPTH_ = 0;
function withLock_(fn) {
  if (LOCK_DEPTH_ > 0) return fn();
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  LOCK_DEPTH_++;
  Object.keys(SHEETS).forEach(n => { delete MEMO_[n]; });   // ค่าที่อ่านไว้ก่อนได้ล็อกอาจเก่าแล้ว
  HOT_ = {}; AFTER_ = [];
  try { return fn(); } finally { hotFlush_(); LOCK_DEPTH_--; lock.releaseLock(); const a = AFTER_; AFTER_ = []; a.forEach(f => f()); }
}
let AFTER_ = [];   // งานที่ทำหลังปล่อยล็อก (อีเมลแจ้งเตือน) คนอื่นไม่ต้องรอ
/** คำขอเดิมที่หน้าเว็บส่งซ้ำ (เน็ตหลุดหลังบันทึกสำเร็จแล้ว): คืนผลเดิม ไม่บันทึกซ้ำ ; p._rid = รหัสคำขอจากหน้าเว็บ */
function once_(user, p, fn, keep) {
  const id = String(p && p._rid || ''); if (!/^[\w-]{8,64}$/.test(id)) return fn();
  const c = CacheService.getScriptCache(), k = 'RID_' + user.id + '_' + id, old = c.get(k);
  if (old) return JSON.parse(old);
  const r = fn();
  if (!keep || keep(r)) { try { c.put(k, JSON.stringify(r === undefined ? null : r), 21600); } catch (e) { console.warn('rid: ' + e); } }
  return r;
}
function WO_LOCK_(fn) { return withLock_(fn); }
function now_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss'); }
function todayStr_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }
function strip_(o) { const c = Object.assign({}, o); delete c._row; return c; }
function clean_(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }
function esc_(v) { return String(v == null ? '' : v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function parseJson_(s, d) { try { return s ? JSON.parse(s) : d; } catch (e) { return d; } }
/** 'yyyy-MM-dd...' → เลขวัน (ใช้คำนวณจำนวนวัน) */
function dayNum_(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000) : NaN;
}
function dayStr_(n) { return new Date(n * 86400000).toISOString().slice(0, 10); }
/** 'yyyy-MM-dd HH:mm[:ss]' → ms (เวลาไทย) */
function ms_(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return NaN;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) - 7 * 3600000;
}
function normDT_(s) {
  const m = String(s || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}` : '';
}
function normDate_(s) { const m = String(s || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[1]}-${m[2]}-${m[3]}` : ''; }
/** กำหนดแล้วเสร็จ: 'yyyy-MM-dd HH:mm' (ตั้งแต่ 2026-12-21.9) หรือ 'yyyy-MM-dd' (ใบเดิม) */
const DUE_TIME = '16:30';
function normDue_(s) { return normDT_(s) || normDate_(s); }
function nameKey_(s) {
  return clean_(s).replace(/^(นางสาว|นาง|นาย|น\.ส\.|ว่าที่\s*ร\.ต\.)\s*/, '').replace(/\s/g, '').toLowerCase();
}

// ===================== ผู้ใช้ / สิทธิ์ =====================
function headId_() { return String(config_().HEAD_EMP_ID || HEAD_EMP_DEFAULT).trim(); }
function roleOf_(id, username) {
  if (id && id === headId_()) return ROLE.HEAD;
  const r = table_('Roles').rows.find(x => (id && x.emp_id === id) || (username && x.username && x.username.toLowerCase() === String(username).toLowerCase()));
  if (!r || String(r.active).toUpperCase() === 'FALSE') return ROLE.WORKER;
  return ROLE[r.role] ? r.role : ROLE.WORKER;
}
/** หา staff ที่ตรงกับผู้ใช้: รหัสพนักงาน → username → ชื่อ (และผูก username ให้ครั้งแรก) */
function staffOf_(user) {
  const rows = table_('Staff').rows;
  let s = rows.find(x => x.staff_id && x.staff_id === user.id) ||
    rows.find(x => x.username && x.username.toLowerCase() === user.username.toLowerCase());
  if (!s) {
    const k = nameKey_(user.name);
    s = rows.find(x => nameKey_(x.name) === k);
    if (s && !s.username) { try { update_('Staff', s._row, { username: user.username }); } catch (e) {} }
  }
  return s || null;
}
/** สิทธิ์ระดับ หผ.มต.: หผ.มต. และผู้ควบคุมระบบ (ADMIN, 2026-12-25.5) มีสิทธิ์เท่ากันทุกจุด */
function isHead_(u) { return u.role === ROLE.HEAD || u.role === ROLE.ADMIN; }
function isApprover_(u) { return isHead_(u) || u.role === ROLE.APPROVER; }
function needApprover_(u) { if (!isApprover_(u)) throw new Error('เฉพาะผู้มีสิทธิ์อนุมัติงาน'); }
/** ระดับการเข้าถึงเมนู (prad กำหนดใหม่ 2026-12-21.1)
 *  ALL  = ผู้มีสิทธิ์อนุมัติ / หผ.มต. และพนักงานสังกัด ผมต. ดูได้ทุกเมนู (งานอนุมัติ/กำหนดสิทธิ์ยังเฉพาะผู้อนุมัติ)
 *  2026-12-25.9 (prad): ทุกสังกัดเปิดใบสั่งงานได้ แต่สังกัดอื่นนอกจาก ผมต. (PBR/PBS/DASH) ทำได้แค่นำเข้าข้อมูล/สร้างใบสั่งย่อยแล้วบันทึก ผู้อนุมัติเป็นผู้มอบหมายช่าง (ดู canAssign_)
 *  PBR  = พนักงานสังกัด ผบร. (2026-12-25.3 แทนกติกา 24.2) ข้อมูลผู้บริหาร + ใบงานทั้งหมด + การปรับปรุงค่าไฟฟ้า
 *  PBS  = พนักงานสังกัด ผบส. ข้อมูลผู้บริหาร + คำร้องติดตั้งและการจ่ายงานติดตั้ง/รื้อถอน (ดูสถานะการจ่ายงานได้ แก้ไม่ได้)
 *  DASH = ผจก. รจก. และสังกัดอื่นทั้งหมด ดูได้เฉพาะ Dashboard ข้อมูลผู้บริหาร (ผจก. รจก. ดูเมนูการปรับปรุงค่าไฟฟ้าได้ด้วย) */
const PMT_AFFIL = 'ผมต.', PBS_AFFIL = 'ผบส.', PBR_AFFIL = 'ผบร.', BOSS_AFFILS = ['ผจก.', 'รจก.'];
const ACCESS = { ALL: 'ALL', PBR: 'PBR', PBS: 'PBS', DASH: 'DASH' };
const affilKey_ = a => String(a || '').replace(/[\s.]/g, '');
const isAffil_ = (u, a) => affilKey_(u.affil) === affilKey_(a);
/** Config WORKORDER_USERS: รหัสพนักงาน/Username ของผู้ปฏิบัติงานที่ไม่ใช่ผู้อนุมัติ แต่ยังต้องใช้เมนูใบสั่งงาน (คั่นด้วย , หรือเว้นวรรค) */
function workOrderUser_(u) {
  const l = String(config_().WORKORDER_USERS || '').split(/[\s,;]+/).map(regKey_).filter(Boolean);
  return l.length > 0 && (l.indexOf(regKey_(u.id)) >= 0 || l.indexOf(regKey_(u.username)) >= 0);
}
function accessOf_(u) {
  if (isApprover_(u) || workOrderUser_(u) || isAffil_(u, PMT_AFFIL)) return ACCESS.ALL;
  return isAffil_(u, PBR_AFFIL) ? ACCESS.PBR : isAffil_(u, PBS_AFFIL) ? ACCESS.PBS : ACCESS.DASH;
}
/** เลือกผู้ควบคุมงาน/ผู้ปฏิบัติงาน/รถ/วันเวลาตอนเปิดใบได้ ; สังกัดอื่นเปิดใบแบบรอผู้อนุมัติมอบหมาย (2026-12-25.9) */
function canAssign_(u) { return accessOf_(u) === ACCESS.ALL; }
/** เห็นใบสั่งงานทุกใบ */
function canOrder_(u) { const a = accessOf_(u); return a === ACCESS.ALL || a === ACCESS.PBR; }
function canInv_(u) { const a = accessOf_(u); return a === ACCESS.ALL || a === ACCESS.PBS; }
/** เมนูการปรับปรุงค่าไฟฟ้า: ดูได้ = ผจก. รจก. ผมต. (รวมผู้อนุมัติ) และ ผบร. ; เลือกรับทราบ/ปรับปรุงแล้วได้ = ผบร. */
function canBill_(u) { return canOrder_(u) || BOSS_AFFILS.some(a => isAffil_(u, a)); }
function canBillSet_(u) { return isAffil_(u, PBR_AFFIL); }
const ACCESS_COMMON = ['bootstrap', 'counts', 'sync', 'myAccount', 'requestEmailVerify', 'confirmEmail', 'logout'];
/* Dashboard ข้อมูลผู้บริหาร (ดูอย่างเดียว): ปฏิทินงาน, ติดตามการดำเนินงาน, ภาพรวมการดำเนินการ, Dashboard โหลดหม้อแปลง */
const ACCESS_DASH = ACCESS_COMMON.concat(['calendar', 'dayDetail', 'stats', 'overview', 'trDashboard']);
/* ทุกสังกัด (2026-12-25.9): เปิดใบสั่งงานแบบรอมอบหมาย และติดตามใบที่ตนเปิด (สิทธิ์ละเอียดตรวจในแต่ละฟังก์ชัน) */
const ACCESS_OPEN = ['saveOrder', 'saveFlow', 'getOrder', 'listOrders', 'custSearch', 'custIndex', 'cancelOrder', 'requestEdit', 'dupCheck', 'worklistCheck', 'lookupCustomer', 'lookupCustomers', 'meterInfo', 'customerData', 'photoData', 'photosData'];
/* ผบร.: เห็นใบงานทั้งหมด และทำงานต่อกับใบที่เปิดเองก่อน 2026-12-25.9 */
const ACCESS_PBR = ACCESS_DASH.concat(ACCESS_OPEN, ['forwardItems', 'saveItemSeq', 'saveOrderSeq', 'addItems', 'removeItem', 'uploadPhoto', 'removePhoto', 'recordItem', 'submitResult', 'itemReview', 'reopenOrder']);
/* เมนูการปรับปรุงค่าไฟฟ้า: อ่านใบสั่งงาน รูป และแบบฟอร์มได้ (billSet ตรวจสิทธิ์ ผบร. เอง) */
const ACCESS_BILL = ['billList', 'billSearch', 'billIndex', 'billSet', 'getOrder', 'photosData', 'customerData', 'lookupCustomer', 'lookupCustomers'];
function needAction_(u, action) {
  const a = accessOf_(u);
  if (a === ACCESS.ALL) return;
  if (ACCESS_BILL.indexOf(action) >= 0 && canBill_(u)) return;
  if (a === ACCESS.PBR) {
    if (ACCESS_PBR.indexOf(action) < 0) throw new Error('พนักงานสังกัด ผบร. ใช้ได้เฉพาะข้อมูลผู้บริหาร ใบสั่งงาน และการปรับปรุงค่าไฟฟ้า');
    return;
  }
  if (ACCESS_OPEN.indexOf(action) >= 0) return;
  if (a === ACCESS.PBS && CR_ACTIONS_ALL.indexOf(action) >= 0) return;               // ผบส.: ส่งคำร้อง/ติดตามคำร้อง
  if (ACCESS_DASH.indexOf(action) < 0)
    throw new Error(a === ACCESS.PBS ? 'พนักงานสังกัด ผบส. ใช้ได้เฉพาะข้อมูลผู้บริหาร เปิดใบสั่งงาน และคำร้องติดตั้ง/การจ่ายงานติดตั้ง-รื้อถอน' : 'บัญชีนี้ใช้ได้เฉพาะ Dashboard ข้อมูลผู้บริหาร และเปิดใบสั่งงาน');
}
function needTrEdit_(u) { if (accessOf_(u) !== ACCESS.ALL) throw new Error('เฉพาะพนักงานสังกัด ผมต. หรือผู้อนุมัติ จึงบันทึก/แก้ไขข้อมูลการวัดโหลดได้'); }
function needHead_(u) { if (!isHead_(u)) throw new Error('เฉพาะ หผ.มต. หรือผู้ควบคุมระบบ'); }
function getSession_(token) {
  if (!token) return null;
  const c = CacheService.getScriptCache(), raw = c.get('WS_' + token);
  if (!raw) return null;
  const u = JSON.parse(raw);
  if (c.get(delKey_(u.username))) { c.remove('WS_' + token); return null; }   // บัญชีถูกลบระหว่างที่ยังเข้าระบบอยู่
  u.role = roleOf_(u.id, u.username);          // อ่านสิทธิ์ล่าสุดทุกครั้ง
  u.token = token;
  c.put('WS_' + token, raw, SESSION_HOURS * 3600);
  return u;
}

// ===================== ชีต Register (ใช้ร่วมกับ Dashboard / ระบบพัสดุ) =====================
const AFFILS = ['ผจก.', 'รจก.', 'ผมต.', 'ผปบ.', 'ผบร.', 'ผบส.', 'ผกส.', 'ผสน.', 'ผคพ.', 'กบห.'];
const FULL_ACCESS_AFFIL = ['ผมต.', 'ผจก.', 'รจก.'];
const ST_PENDING = 'รออนุมัติ', ST_OK = 'อนุมัติแล้ว', ST_NO = 'ไม่อนุมัติ';
const REG_COLS = ['ชื่อ - สกุล', 'รหัสพนักงาน', 'Password', 'สังกัด', 'Username', 'ประเภทบุคลากร', 'สิทธิ์การเข้าถึง',
  'วันที่ลงทะเบียน', 'ลำดับที่ลงทะเบียน', 'สถานะบัญชี', 'วันที่พิจารณา', 'รหัสอนุมัติ', 'อีเมล'];
const regKey_ = s => String(s || '').replace(/\s/g, '').toLowerCase();
function reg_(addMissing) {
  const cfg = config_();
  const sheet = SpreadsheetApp.openById(cfg.REGISTER_SHEET_ID || REGISTER_SHEET_DEFAULT).getSheetByName(cfg.REGISTER_TAB || 'Register');
  if (!sheet) throw new Error('ไม่พบชีต Register ของ Dashboard ผมต.');
  const h = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1)).getValues()[0].map(String);
  const c = {};
  REG_COLS.forEach(w => {
    let i = h.findIndex(x => x && regKey_(x) === regKey_(w));
    if (i < 0 && addMissing) {
      i = h.findIndex(x => !x); if (i < 0) i = h.length;
      h[i] = w; sheet.getRange(1, i + 1).setValue(w).setFontWeight('bold');
    }
    c[w] = i;
  });
  const n = sheet.getLastRow() - 1;
  const values = n > 0 ? sheet.getRange(2, 1, n, h.length).getValues().map(row => row.map(v => v == null ? '' : String(v))) : [];
  // ผู้ที่หยิบ .sheet ไปใช้ = กำลังจะเขียน Register: ล้างดัชนีเข้าสู่ระบบทันที
  return { get sheet() { woRegBump_(); return sheet; }, h: h, c: c, values: values };
}
/* ===== ดัชนีบัญชีสำหรับเข้าสู่ระบบ (ตั้งแต่ 2026-12-19.4) =====
 * เดิมทุกครั้งที่เข้าสู่ระบบต้องเปิดไฟล์ Register แล้วอ่านทุกแถว (ช้า และช้าลงเมื่อมีผู้ลงทะเบียนมากขึ้น)
 * ตอนนี้อ่านทั้งชีตครั้งเดียว แล้วเก็บข้อมูลที่ใช้ตรวจรหัสผ่านของแต่ละคนแยกเป็นคีย์ละคนใน CacheService
 * การเข้าสู่ระบบจึงอ่านแค่คีย์ของคนนั้น (เวลาคงที่ ไม่ขึ้นกับจำนวนผู้ใช้)
 * ถ้าข้อมูลในดัชนีไม่ผ่าน (ไม่พบ/รหัสผิด/ยังไม่อนุมัติ) จะอ่านชีตจริงซ้ำอีกครั้งก่อนตอบ จึงไม่ติดข้อมูลเก่า
 * เมื่อระบบนี้เขียน Register (ลงทะเบียน/อนุมัติ/เปลี่ยนรหัสผ่าน) ดัชนีจะถูกล้างทันที ส่วนการแก้จากระบบอื่นมีผลภายใน 1 ชม. */
const REG_IDX_TTL = 3600;
function woRegBump_() { try { CacheService.getScriptCache().put('RU_GEN', String(Date.now()), 21600); } catch (e) {} }
function regGen_() { const c = CacheService.getScriptCache(); let g = c.get('RU_GEN'); if (!g) { g = String(Date.now()); c.put('RU_GEN', g, 21600); } return g; }
function regRec_(r, rec, row) {
  return { row: row, username: regGet_(r, rec, 'Username'), empId: regGet_(r, rec, 'รหัสพนักงาน') || regGet_(r, rec, 'Username'),
    name: regGet_(r, rec, 'ชื่อ - สกุล'), affil: regGet_(r, rec, 'สังกัด'), pw: regGet_(r, rec, 'Password'), st: regGet_(r, rec, 'สถานะบัญชี') };
}
/** สร้างดัชนีใหม่จากชีต Register (คืน r ที่อ่านมาเพื่อใช้ต่อ) */
function regIndexBuild_() {
  const r = reg_(), g = regGen_(), c = CacheService.getScriptCache();
  let batch = {}, n = 0;
  const flush = () => { if (n) { try { c.putAll(batch, REG_IDX_TTL); } catch (e) { console.warn('reg idx: ' + e); } } batch = {}; n = 0; };
  r.values.forEach((rec, i) => {
    const x = JSON.stringify(regRec_(r, rec, i + 2));
    [regGet_(r, rec, 'Username'), regGet_(r, rec, 'รหัสพนักงาน')].forEach(k => {
      k = k.toLowerCase(); if (!k) return;
      const key = 'RU_' + g + '_' + Utilities.base64EncodeWebSafe(k, Utilities.Charset.UTF_8).slice(0, 200);
      if (batch[key]) return;
      batch[key] = x; if (++n >= 400) flush();
    });
  });
  flush();
  try { c.put('RU_READY_' + g, '1', REG_IDX_TTL); } catch (e) {}
  return r;
}
/** หาบัญชีจากดัชนี: {rec} = พบ, {none:true} = ดัชนีพร้อมแต่ไม่มีชื่อนี้, null = ยังไม่มีดัชนี */
function regLookup_(username) {
  const u = String(username || '').trim().toLowerCase();
  if (!u) return { none: true };
  const c = CacheService.getScriptCache(), g = regGen_();
  const v = c.get('RU_' + g + '_' + Utilities.base64EncodeWebSafe(u, Utilities.Charset.UTF_8).slice(0, 200));
  if (v) { try { return { rec: JSON.parse(v) }; } catch (e) {} }
  return c.get('RU_READY_' + g) ? { none: true } : null;
}
/** เรียกตอนเปิดหน้าเข้าสู่ระบบ (ping): เตรียมดัชนีไว้ระหว่างที่ผู้ใช้พิมพ์รหัสผ่าน */
function regWarm_() {
  try { const c = CacheService.getScriptCache(); if (!c.get('RU_READY_' + regGen_())) regIndexBuild_(); } catch (e) { console.warn('regWarm: ' + e); }
}
/** สำหรับตั้งเวลา (ไม่บังคับ): ทุก 30 นาที เตรียมดัชนีบัญชีไว้เสมอ */
function warmLoginIndex() { regWarm_(); }
function regGet_(r, rec, col) { const i = r.c[col]; return i >= 0 ? String(rec[i] || '').trim() : ''; }
function regFind_(r, username) {
  const u = String(username || '').trim().toLowerCase();
  if (!u) return null;
  const i = r.values.findIndex(v => regGet_(r, v, 'Username').toLowerCase() === u || regGet_(r, v, 'รหัสพนักงาน').toLowerCase() === u);
  if (i < 0) return null;
  const rec = r.values[i];
  return { row: i + 2, rec: rec, username: regGet_(r, rec, 'Username'),
    empId: regGet_(r, rec, 'รหัสพนักงาน') || regGet_(r, rec, 'Username'), name: regGet_(r, rec, 'ชื่อ - สกุล') };
}
function stampTh_(d) {
  return Utilities.formatDate(d, TZ, 'dd/MM/') + (+Utilities.formatDate(d, TZ, 'yyyy') + 543) + Utilities.formatDate(d, TZ, ' HH:mm:ss');
}

// ---------- รหัสผ่าน (สูตรเดียวกับ Dashboard ผมต. และระบบพัสดุ) ----------
function sha256Hex_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8)
    .map(b => ('0' + (b & 0xff).toString(16)).slice(-2)).join('');
}
function makeHash_(pw) {
  const salt = Utilities.getUuid().replace(/-/g, '').slice(0, 16);
  return 'sha256$' + salt + '$' + sha256Hex_(salt + '|' + pw);
}
function verifyPassword_(pw, stored) {
  const p = String(stored || '').split('$');
  if (p.length !== 3 || p[0] !== 'sha256') return false;
  return sha256Hex_(p[1] + '|' + pw) === p[2].toLowerCase();
}

// ---------- เข้าสู่ระบบ ----------
const MAX_FAIL = 5, LOCK_SEC = 15 * 60;
function login_(username, password) {
  username = String(username || '').trim(); password = String(password || '');
  if (!username || !password) throw new Error('กรุณากรอกชื่อผู้ใช้และรหัสผ่าน');
  const cache = CacheService.getScriptCache(), fk = 'WF_' + username.toLowerCase();
  const fails = +(cache.get(fk) || 0);
  if (fails >= MAX_FAIL) throw new Error('บัญชีถูกล็อกชั่วคราว 15 นาที เนื่องจากกรอกรหัสผ่านผิดหลายครั้ง');
  const good = f => f && verifyPassword_(password, f.pw) && f.st !== ST_PENDING && f.st !== ST_NO;
  let hit = regLookup_(username), f = hit && hit.rec;
  if (!good(f)) {   // ไม่มีในดัชนี / ไม่ผ่าน: อ่านชีตจริงอีกครั้ง (กันข้อมูลเก่า) แล้วสร้างดัชนีใหม่
    const r = regIndexBuild_(), x = regFind_(r, username);
    f = x ? regRec_(r, x.rec, x.row) : null;
  }
  if (!f || !verifyPassword_(password, f.pw)) {
    cache.put(fk, String(fails + 1), LOCK_SEC);
    authLog_(username, 'LOGIN', '', f ? 'BAD_PASSWORD' : 'NO_USER');
    throw new Error('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' + (fails + 1 >= 3 ? ' (เหลือ ' + (MAX_FAIL - fails - 1) + ' ครั้งก่อนถูกล็อก)' : ''));
  }
  cache.remove(fk);
  const st = f.st;   // ว่าง = บัญชีเดิมก่อนมีระบบอนุมัติ → ใช้ได้
  if (st === ST_PENDING || st === ST_NO) {
    authLog_(username, 'LOGIN', '', 'STATUS_' + st);
    throw new Error(st === ST_PENDING ? 'บัญชีของคุณกำลังรอผู้มีสิทธิ์อนุมัติ กรุณาลองใหม่ภายหลัง' : 'บัญชีนี้ไม่ได้รับอนุมัติให้ใช้งาน กรุณาติดต่อผู้ดูแลระบบ');
  }
  const user = { id: f.empId, username: f.username, name: f.name, affil: f.affil };
  user.role = roleOf_(user.id, user.username);
  const rr = table_('Roles').rows.find(x => x.emp_id === user.id);
  if (rr && !rr.username) { try { update_('Roles', rr._row, { username: user.username }); } catch (e) {} }
  cache.remove(delKey_(user.username));   // ลงทะเบียนใหม่หลังถูกลบ และได้รับอนุมัติแล้ว
  const token = Utilities.getUuid() + Utilities.getUuid().slice(0, 8);
  CacheService.getScriptCache().put('WS_' + token, JSON.stringify(user), SESSION_HOURS * 3600);
  authLog_(f.username, 'LOGIN', '', 'OK');
  // ส่งข้อมูลหน้าแรกกลับไปพร้อมกันเลย (ไม่ต้องเรียก bootstrap อีกรอบ ประหยัดเวลา 1 รอบการเรียก)
  let boot = null, ver = '';
  try { user.token = token; ver = dataVer_(); boot = bootstrap_(user); } catch (e) { console.warn('login boot: ' + e); boot = null; }
  return { token: token, user: userOut_(user), boot: boot, ver: ver };
}
function userOut_(u) {
  const s = staffOf_(u);
  return { id: u.id, username: u.username, name: u.name, affil: u.affil, role: u.role, roleLabel: ROLE_LABEL[u.role], access: accessOf_(u),
    staffId: s ? s.staff_id : '', position: s ? s.position : '' };
}

// ---------- ลงทะเบียน ----------
function firstName_(full) {
  return clean_(full).replace(/^(นางสาว|นาง|นาย|น\.ส\.|ว่าที่\s*ร\.ต\.|ดร\.|Mr\.?|Mrs\.?|Ms\.?|Miss)\s*/i, '').split(' ')[0];
}
function access_(affil) { return FULL_ACCESS_AFFIL.indexOf(affil) >= 0 ? 'ทุกหัวข้อ' : 'หัวข้อ 1 (ใบสั่ง) และหัวข้อ 4 (พัสดุคลังย่อย)'; }
function validEmail_(e) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || '')); }
function register_(p) {
  const name = clean_(p.name), type = p.type === 'ลูกจ้าง' ? 'ลูกจ้าง' : 'พนักงาน', affil = String(p.affil || '');
  const empId = String(p.empId || '').replace(/[\s-]/g, ''), pw = String(p.password || '');
  const email = String(p.email || '').trim().toLowerCase();
  if (name.split(' ').length < 2) throw new Error('กรุณากรอกชื่อและนามสกุล');
  if (AFFILS.indexOf(affil) < 0) throw new Error('กรุณาเลือกสังกัดจากรายการ');
  if (!validEmail_(email)) throw new Error('กรุณากรอกอีเมลให้ถูกต้อง (ใช้ตั้งรหัสผ่านใหม่เมื่อลืมรหัสผ่าน)');
  if (pw.length < 8 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) throw new Error('รหัสผ่านต้องยาวอย่างน้อย 8 ตัว และมีทั้งตัวอักษรภาษาอังกฤษและตัวเลข');
  if (type === 'พนักงาน' && !/^\d{4,10}$/.test(empId)) throw new Error('รหัสพนักงานต้องเป็นตัวเลข 4–10 หลัก');
  return withLock_(() => {
    const r = reg_(true);
    const users = r.values.map(v => regGet_(r, v, 'Username').toLowerCase());
    let username;
    if (type === 'พนักงาน') {
      if (users.indexOf(empId.toLowerCase()) >= 0 || r.values.some(v => regGet_(r, v, 'รหัสพนักงาน') === empId))
        throw new Error('รหัสพนักงานนี้ลงทะเบียนแล้ว (บัญชีเดียวกับ Dashboard และระบบพัสดุ) หากลืมรหัสผ่านให้กด "ลืมรหัสผ่าน?"');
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
    put('ลำดับที่ลงทะเบียน', r.values.reduce((m, v) => Math.max(m, parseInt(regGet_(r, v, 'ลำดับที่ลงทะเบียน'), 10) || 0), r.values.length) + 1);   // ไม่ซ้ำแม้มีการลบบัญชี
    put('สถานะบัญชี', ST_PENDING);
    put('รหัสอนุมัติ', Utilities.getUuid().replace(/-/g, ''));
    put('อีเมล', email);
    r.sheet.getRange(r.sheet.getLastRow() + 1, 1, 1, row.length).setNumberFormat('@').setValues([row]);
    authLog_(username, 'REGISTER', email, 'PENDING');
    try { notifyAdmin_(r, row); } catch (err) { console.error('ส่งอีเมลแจ้งผู้ดูแลไม่สำเร็จ: ' + err); }
    return { username: username, type: type, pending: true };
  });
}
function adminEmails_() {
  const cfg = config_();
  let list = String(cfg.REGISTER_ADMIN_EMAIL || '').trim();
  if (!list) list = Session.getEffectiveUser().getEmail();
  return list;
}
function appUrl_() { return frontendUrl_() || String(config_().PUBLIC_URL || '').trim() || ScriptApp.getService().getUrl(); }
function decideUrl_(u, tok, d) { return ScriptApp.getService().getUrl() + '?decide=' + d + '&u=' + encodeURIComponent(u) + '&t=' + tok; }
function notifyAdmin_(r, row) {
  const v = k => r.c[k] >= 0 ? row[r.c[k]] : '', g = k => esc_(v(k));
  const u = v('Username'), tok = v('รหัสอนุมัติ');
  const btn = (href, bg, txt) => `<a href="${href}" style="display:inline-block;background:${bg};color:#fff;text-decoration:none;font-weight:bold;padding:12px 26px;border-radius:8px;margin:0 8px 8px 0">${txt}</a>`;
  const tr = (k, val) => `<tr><td style="padding:6px 14px 6px 0;color:#62717e">${k}</td><td style="padding:6px 0"><b>${val}</b></td></tr>`;
  const html = `<div style="font-family:Tahoma,sans-serif;font-size:15px;color:#1c2b39;max-width:560px">
    <h2 style="color:#5b2c83;margin:0 0 6px">มีผู้ลงทะเบียนผ่านระบบใบสั่งงาน ผมต.</h2>
    <p style="margin:0 0 12px;color:#62717e">บัญชีนี้ใช้ร่วมกับ Dashboard แผนกมิเตอร์และระบบพัสดุ ผู้ใช้จะเข้าได้หลังจากกดอนุมัติ</p>
    <table style="border-collapse:collapse;margin-bottom:16px">
      ${tr('ชื่อ - สกุล', g('ชื่อ - สกุล'))}${tr('ประเภทบุคลากร', g('ประเภทบุคลากร'))}
      ${v('รหัสพนักงาน') ? tr('รหัสพนักงาน', g('รหัสพนักงาน')) : ''}
      ${tr('Username', g('Username'))}${tr('สังกัด', g('สังกัด'))}${tr('อีเมล', g('อีเมล'))}${tr('ลงทะเบียนเมื่อ', g('วันที่ลงทะเบียน'))}
    </table>
    ${btn(decideUrl_(u, tok, 'approve'), '#2b8a3e', '✔ อนุมัติ')}${btn(decideUrl_(u, tok, 'reject'), '#c92a2a', '✕ ไม่อนุมัติ')}
    <p style="font-size:13px;color:#62717e;margin-top:14px">หรืออนุมัติที่เมนู "อนุมัติผู้ใช้" ในระบบใบสั่งงาน • อีเมลอัตโนมัติจากระบบใบสั่งงาน ผมต. กฟจ.ลำปาง</p></div>`;
  MailApp.sendEmail({
    to: adminEmails_(),
    subject: '[ระบบใบสั่งงาน ผมต.] คำขอลงทะเบียน: ' + v('ชื่อ - สกุล') + ' (' + v('สังกัด') + ')',
    htmlBody: html,
    body: 'มีผู้ลงทะเบียน: ' + v('ชื่อ - สกุล') + ' / ' + u + '\nอนุมัติ: ' + decideUrl_(u, tok, 'approve') + '\nไม่อนุมัติ: ' + decideUrl_(u, tok, 'reject'),
    name: 'ระบบใบสั่งงาน ผมต.'
  });
}
/** ปุ่มในอีเมล: ?decide=approve|reject&u=<username>&t=<รหัสอนุมัติ> */
function decidePage_(p) {
  const page = (title, msg, color) => HtmlService.createHtmlOutput(
    `<div style="font-family:Tahoma,sans-serif;max-width:480px;margin:60px auto;padding:28px;border:1px solid #d6dde3;border-radius:12px;text-align:center">
      <div style="font-size:42px;color:${color}">${title}</div><p style="font-size:17px;color:#1c2b39">${msg}</p></div>`)
    .setTitle('อนุมัติผู้ใช้ ระบบใบสั่งงาน ผมต.').addMetaTag('viewport', 'width=device-width, initial-scale=1');
  const d = p.decide === 'approve' ? ST_OK : p.decide === 'reject' ? ST_NO : '';
  if (!d) return page('⚠', 'ลิงก์ไม่ถูกต้อง', '#c92a2a');
  return withLock_(() => {
    const r = reg_();
    const i = r.values.findIndex(v => regGet_(r, v, 'Username') === String(p.u));
    if (i < 0) return page('⚠', 'ไม่พบผู้ใช้ ' + esc_(p.u), '#c92a2a');
    if (!p.t || regGet_(r, r.values[i], 'รหัสอนุมัติ') !== String(p.t)) return page('⚠', 'ลิงก์อนุมัติไม่ถูกต้องหรือหมดอายุ', '#c92a2a');
    setRegStatus_(r, i + 2, d);
    authLog_(p.u, d === ST_OK ? 'APPROVE' : 'REJECT', '', 'EMAIL_LINK');
    const who = esc_(regGet_(r, r.values[i], 'ชื่อ - สกุล')) + ' (' + esc_(p.u) + ')';
    return d === ST_OK ? page('✔', 'อนุมัติ ' + who + ' แล้ว<br>ผู้ใช้เข้าสู่ระบบได้ทันที', '#2b8a3e')
      : page('✕', 'ไม่อนุมัติ ' + who + ' แล้ว', '#c92a2a');
  });
}
function setRegStatus_(r, row, d) {
  r.sheet.getRange(row, r.c['สถานะบัญชี'] + 1).setValue(d);
  if (r.c['วันที่พิจารณา'] >= 0) r.sheet.getRange(row, r.c['วันที่พิจารณา'] + 1).setNumberFormat('@').setValue(stampTh_(new Date()));
}
/** รันเองจากหน้า Apps Script: ส่งอีเมลขออนุมัติซ้ำ สำหรับทุกบัญชีที่ยัง "รออนุมัติ" */
function resendPending() {
  const r = reg_();
  r.values.filter(v => regGet_(r, v, 'สถานะบัญชี') === ST_PENDING).forEach(v => notifyAdmin_(r, v));
}

// ---------- ลืมรหัสผ่าน (OTP ทางอีเมล เหมือนระบบพัสดุ) ----------
const OTP_MINUTES = 15;
function maskEmail_(e) { const p = String(e).split('@'); return p[0].slice(0, 2) + '***@' + (p[1] || ''); }
function newOtp_(key, data) {
  const c = CacheService.getScriptCache();
  if (c.get('WT_' + key)) throw new Error('เพิ่งส่งรหัสไปแล้ว กรุณารอ 1 นาทีแล้วลองใหม่');
  const otp = String(Math.floor(100000 + Math.random() * 900000));
  c.put('WO_' + key, JSON.stringify(Object.assign({ h: sha256Hex_(otp), tries: 0 }, data || {})), OTP_MINUTES * 60);
  c.put('WT_' + key, '1', 60);
  return otp;
}
function checkOtp_(key, otp) {
  const c = CacheService.getScriptCache(), raw = c.get('WO_' + key);
  if (!raw) throw new Error('รหัสยืนยันหมดอายุหรือยังไม่ได้ขอ กรุณาขอรหัสใหม่');
  const o = JSON.parse(raw);
  if (o.tries >= 5) { c.remove('WO_' + key); throw new Error('กรอกรหัสผิดเกิน 5 ครั้ง กรุณาขอรหัสใหม่'); }
  if (sha256Hex_(String(otp || '').trim()) !== o.h) {
    o.tries++; c.put('WO_' + key, JSON.stringify(o), OTP_MINUTES * 60);
    throw new Error('รหัสยืนยันไม่ถูกต้อง (เหลือ ' + (5 - o.tries) + ' ครั้ง)');
  }
  c.remove('WO_' + key);
  return o;
}
function sendOtpMail_(to, name, otp, purpose) {
  MailApp.sendEmail({
    to: to, subject: 'รหัสยืนยัน ' + otp + ' : ' + purpose + ' (ระบบใบสั่งงาน ผมต.)', name: 'ระบบใบสั่งงาน ผมต.',
    htmlBody: '<div style="font-family:sans-serif;font-size:15px">เรียน ' + esc_(name) + '<br><br>รหัสยืนยันสำหรับ<b>' + purpose + '</b> คือ<br>' +
      '<div style="font-size:30px;font-weight:bold;letter-spacing:6px;margin:12px 0">' + otp + '</div>' +
      'รหัสนี้ใช้ได้ ' + OTP_MINUTES + ' นาที หากคุณไม่ได้ขอ กรุณาเพิกเฉยอีเมลนี้<br><br>ระบบใบสั่งงาน · แผนกมิเตอร์ กฟจ.ลำปาง</div>'
  });
}
function authLog_(username, action, email, result) {
  try { append_('AuthLog', { timestamp: now_(), username: username, action: action, email: email ? maskEmail_(email) : '', result: result }); } catch (e) {}
}
function requestReset_(username) {
  const r = reg_(), f = regFind_(r, username);
  if (!f) throw new Error('ไม่พบชื่อผู้ใช้หรือรหัสพนักงานนี้');
  const email = r.c['อีเมล'] >= 0 ? regGet_(r, f.rec, 'อีเมล').toLowerCase() : '';
  if (!validEmail_(email)) { authLog_(username, 'RESET_REQUEST', '', 'NO_EMAIL'); throw new Error('บัญชีนี้ยังไม่ได้ลงทะเบียนอีเมล กรุณาติดต่อผู้มีสิทธิ์อนุมัติ หรือ หผ.มต. เพื่อเพิ่มอีเมล'); }
  const otp = newOtp_('R_' + f.empId);
  sendOtpMail_(email, f.name, otp, 'ตั้งรหัสผ่านใหม่');
  authLog_(username, 'RESET_REQUEST', email, 'SENT');
  return { sentTo: maskEmail_(email), minutes: OTP_MINUTES };
}
function confirmReset_(username, otp, password) {
  password = String(password || '');
  if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) throw new Error('รหัสผ่านต้องยาวอย่างน้อย 8 ตัว และมีทั้งตัวอักษรภาษาอังกฤษและตัวเลข');
  return withLock_(() => {
    const r = reg_(), f = regFind_(r, username);
    if (!f) throw new Error('ไม่พบชื่อผู้ใช้');
    checkOtp_('R_' + f.empId, otp);
    const hash = makeHash_(password);
    r.sheet.getRange(f.row, r.c['Password'] + 1).setNumberFormat('@').setValue(hash);
    authLog_(username, 'RESET_DONE', '', 'OK');
    return true;
  });
}
function myAccount_(user) {
  const r = reg_(), f = regFind_(r, user.username) || regFind_(r, user.id);
  return { name: user.name, id: user.id, username: user.username, roleLabel: ROLE_LABEL[user.role],
    email: f && r.c['อีเมล'] >= 0 ? regGet_(r, f.rec, 'อีเมล') : '' };
}
function requestEmailVerify_(user, p) {
  const email = String(p.email || '').trim().toLowerCase();
  if (!validEmail_(email)) throw new Error('รูปแบบอีเมลไม่ถูกต้อง');
  const otp = newOtp_('E_' + user.id, { email: email });
  sendOtpMail_(email, user.name, otp, 'ยืนยันอีเมล');
  return { sentTo: maskEmail_(email), minutes: OTP_MINUTES };
}
function confirmEmail_(user, p) {
  return withLock_(() => {
    const o = checkOtp_('E_' + user.id, p.otp);
    const r = reg_(true), f = regFind_(r, user.username) || regFind_(r, user.id);
    if (!f) throw new Error('ไม่พบบัญชีในชีต Register');
    r.sheet.getRange(f.row, r.c['อีเมล'] + 1).setValue(o.email);
    return { email: o.email };
  });
}

// ===================== ข้อมูลเริ่มต้นของหน้าเว็บ =====================
const APP_VERSION = '2026-12-26.10';
function bootstrap_(user) {
  const staff = table_('Staff').rows.filter(s => String(s.active).toUpperCase() !== 'FALSE').map(strip_);
  const vehicles = table_('Vehicles').rows.filter(v => String(v.active).toUpperCase() !== 'FALSE').map(strip_);
  return {
    user: userOut_(user),
    appName: config_().APP_NAME || 'ระบบมอบหมายและติดตามงาน ผมต.',
    staff: staff, vehicles: vehicles, approvers: approverList_(),
    priorities: PRIORITY, categories: CATEGORIES, itemTypes: ITEM_TYPES, photoKinds: PHOTO_KINDS,
    wesafeKinds: WESAFE_KINDS, meterTypes: METER_TYPES, inspectCats: INSPECT_CATS, inspect: INSPECT, damageCauses: DAMAGE_CAUSES, meterBrands: METER_BRANDS, meterAmps: METER_AMPS,
    swapCats: swapCats_(), swapPhotoCats: SWAP_PHOTO_CATS, swapKinds: swapKinds_(), readCodes: READ_CODES, readErr: READ_ERR, readWarn: READ_WARN,
    statusLabel: ST_LABEL, counts: menuCounts_(user), today: todayStr_(), version: APP_VERSION,
    peaOffice: config_().PEA_OFFICE || 'กฟจ.ลำปาง', mapsKey: String(config_().GOOGLE_MAPS_KEY || '').trim(),
    crTypes: CR_TYPES, crOther: CR_OTHER, crStatus: CR_ST_LABEL, pmt: isPmt_(user), invRole: invRoleOf_(user), bill: canBill_(user), billSet: canBillSet_(user),
    execUrl: (() => { try { return ScriptApp.getService().getUrl(); } catch (e) { return ''; } })()
  };
}
function approverList_() {
  const head = headId_();
  const out = [];
  const staff = table_('Staff').rows;
  const nameOf = id => { const s = staff.find(x => x.staff_id === id); return s ? s.name : ''; };
  out.push({ id: head, name: nameOf(head) || (table_('Roles').rows.find(x => x.emp_id === head) || {}).name || 'หผ.มต.', role: ROLE.HEAD });
  table_('Roles').rows.forEach(r => {
    if (r.emp_id === head || String(r.active).toUpperCase() === 'FALSE') return;
    if (isApprover_(r)) out.push({ id: r.emp_id, name: r.name || nameOf(r.emp_id), role: r.role });
  });
  return out;
}
/** จำนวนผู้ลงทะเบียนรออนุมัติ (แคช 5 นาที เพื่อไม่ต้องเปิดไฟล์ Register ทุกครั้ง) */
function pendingUserCount_() {
  const c = CacheService.getScriptCache(), v = c.get('PENDING_USERS');
  if (v != null) return +v;
  let n = 0;
  try { const r = reg_(); n = r.values.filter(x => regGet_(r, x, 'สถานะบัญชี') === ST_PENDING).length; } catch (e) {}
  c.put('PENDING_USERS', String(n), 300);
  return n;
}
function counts_(user) { return menuCounts_(user); }
function menuCounts_(user) {
  const orders = table_('Orders').rows;
  const me = staffOf_(user);
  const mine = o => (me && o.supervisor_id === me.staff_id) || isCreator_(user, o);
  const res = {
    myOpen: orders.filter(o => mine(o) && [ST.RETURNED, ST.APPROVED, ST.REWORK].indexOf(o.status) >= 0).length
  };
  const re = table_('OrderItems').rows.filter(i => i.re_st);   // ใบสั่งย่อยที่แก้ไขหลังปิดงาน (2026-12-26.1)
  if (re.some(i => i.re_st === RE.BACK)) res.myOpen += orders.filter(o => o.status === ST.CLOSED && mine(o) && re.some(i => i.wo_no === o.wo_no && i.re_st === RE.BACK)).length;
  if (canBillSet_(user)) { try { res.billNew = billRows_().filter(r => r.st === 'NEW').length; } catch (e) { console.warn('นับงานปรับปรุงค่าไฟฟ้า: ' + e); } }
  if (isPmt_(user)) {
    try { sweepDue_(); } catch (e) { console.warn('ปรับกำหนดเสร็จที่ค้าง: ' + e); }
    try { sweepFwd_(); } catch (e) { console.warn('คืนงานส่งต่อที่ไม่ได้อนุมัติทันกำหนด: ' + e); }
    try { sweepReqs_(); } catch (e) { console.warn('ยกเลิกใบเบิกที่ค้าง: ' + e); }
    try { Object.assign(res, inv_().cr.counts()); } catch (e) { console.warn('นับคำร้อง: ' + e); }
  }
  if (isApprover_(user)) {
    const mineAp = o => isHead_(user) || o.approver_id === user.id;
    res.toApprove = orders.filter(o => o.status === ST.PENDING).length;          // ผู้อนุมัติทุกคนเห็นใบรออนุมัติทั้งหมด
    res.toReview = orders.filter(o => o.status === ST.SUBMITTED && mineAp(o)).length;
    res.toReItem = re.filter(i => i.re_st === RE.WAIT).length;
    res.pendingUsers = pendingUserCount_();
  }
  return res;
}

// ===================== ใบสั่งงาน: อ่าน =====================
function orderOut_(o, items, full) {
  const x = strip_(o);
  x.workers = parseJson_(o.workers, []);
  x.vehicles = parseJson_(o.vehicles, []);
  // ผู้ลงนามแบบฟอร์มตรวจสอบมิเตอร์: ผู้ควบคุมงาน แล้วผู้ปฏิบัติงาน เฉพาะกลุ่มพนักงาน/ลูกจ้าง (ไม่รวมคนงาน/คนนอก) คนที่ 1 และ 2
  if (full) {
    const staff = table_('Staff').rows, ok = id => { const s = staff.find(r => r.staff_id === String(id)); return s && SIGNER_GROUPS.indexOf(String(s.group || '').trim()) >= 0 ? s.name : ''; };
    const names = [ok(o.supervisor_id)].concat(x.workers.filter(w => !w.ext && w.id).map(w => ok(w.id))).filter(Boolean);
    x.signers = names.filter((n, k) => names.indexOf(n) === k).slice(0, 2);
  }
  x.statusLabel = ST_LABEL[o.status] || o.status;
  x.priorityLabel = PRIORITY[o.priority] ? PRIORITY[o.priority].label : '';
  const cat = CATEGORIES.find(c => c.code === o.category);
  x.categoryLabel = cat ? cat.code + ' ' + cat.label : '';
  const sc = CATEGORIES.find(c => c.code === o.sug_category);
  x.sugCategoryLabel = sc ? sc.code + ' ' + sc.label : '';
  const its = items || table_('OrderItems').rows.filter(i => i.wo_no === o.wo_no);
  x.itemCount = its.length;
  x.pieces = pieces_(o, its.length);
  const t = timing_(o);
  x.lateDays = t.lateDays; x.lateHrs = t.lateHrs; x.workDays = t.workDays; x.overdue = t.overdue;
  if (full) x.items = its.map(strip_);
  return x;
}
function pieces_(o, itemCount) {
  if (itemCount > 0) return itemCount;
  const q = parseInt(o.item_qty, 10);
  return o.item_type && o.item_type !== 'NONE' && q > 0 ? q : 1;
}
/** ระยะเวลา: นับจากวันเริ่มดำเนินงานถึงวันที่ผู้ปฏิบัติงานบันทึกปิดงาน (ครั้งล่าสุด รวมช่วงที่ถูกตีกลับ)
 *  ล่าช้า = วันที่บันทึกปิดงาน − กำหนดแล้วเสร็จ (ยังไม่ปิด = นับถึงวันนี้) */
function timing_(o) {
  const res = { lateDays: 0, lateHrs: 0, workDays: 0, overdue: false };
  if (CAL_ST.indexOf(o.status) < 0 || !o.due_date) return res;
  const done = o.status === ST.SUBMITTED || o.status === ST.CLOSED || (o.status === ST.REWORK && !!o.reopen_at);   // เปิดแก้ไขหลังส่งงานแล้ว: ยังนับวันเสร็จเดิม
  const endAt = done && o.submitted_at ? o.submitted_at : now_();
  const endDay = dayNum_(endAt);
  res.workDays = Math.max(0, endDay - dayNum_(o.start_at) + 1);
  res.lateDays = Math.max(0, endDay - dayNum_(o.due_date));
  // กำหนดแล้วเสร็จมีเวลา: เลยเวลาในวันเดียวกัน → ล่าช้าเป็นชั่วโมง
  const dueMs = ms_(o.due_date), endMs = ms_(endAt);
  if (!res.lateDays && !isNaN(dueMs) && endMs > dueMs) res.lateHrs = Math.ceil((endMs - dueMs) / 3600000);
  res.overdue = !done && (res.lateDays > 0 || res.lateHrs > 0);
  return res;
}
function canView_(user, o) {
  if (canOrder_(user)) return true;   // ผู้อนุมัติ + พนักงาน ผมต. และ ผบร. เห็นใบสั่งงานทั้งหมด
  if (o.approver_id === user.id || o.created_by_id === user.id || isOpener_(user, o)) return true;
  const me = staffOf_(user);
  if (me && o.supervisor_id === me.staff_id) return true;
  if (me && parseJson_(o.workers, []).some(w => w.id === me.staff_id)) return true;
  return false;
}
/** ใบรออนุมัติ: ผู้อนุมัติคนใดก็รับไปอนุมัติได้ · หลังอนุมัติ: ติดตาม/ตรวจ/ปิดงานได้เฉพาะผู้ที่อนุมัติใบนั้น (และ หผ.มต.) */
function canApprove_(user, o) {
  if (isHead_(user)) return true;
  if (user.role !== ROLE.APPROVER) return false;
  return o.status === ST.PENDING ? true : o.approver_id === user.id;
}
/** ผู้แก้ไขใบสั่งงาน: ผู้อนุมัติ/หผ.มต. แก้ได้ตั้งแต่เปิดใบจนถึงระหว่างปฏิบัติงาน ส่วนผู้ปฏิบัติงานแก้เองได้เมื่อถูกส่งกลับ
    (กรณีอื่นผู้ปฏิบัติงานกด "ขอแก้ไขใบสั่งงาน" ให้ผู้อนุมัติแก้ให้) */
function canEditOrder_(user, o) {
  const ap = isApprover_(user);
  if ([ST.PENDING, ST.RETURNED].indexOf(o.status) >= 0 && ap) return true;
  if ([ST.APPROVED, ST.REWORK].indexOf(o.status) >= 0 && canApprove_(user, o)) return true;
  return o.status === ST.RETURNED && isSupervisor_(user, o);
}
/** ผู้เปิดใบสั่งงาน ; ใบส่งต่อ (fwd_from) ที่อนุมัติแล้วเป็นงานของผู้รับ ผู้ส่งต่อไม่ใช่เจ้าของใบอีก */
function isCreator_(user, o) { return o.created_by_id === user.id && !((o.fwd_from || isOpener_(user, o)) && o.approved_at); }
/** 2026-12-25.9: ผู้เปิดใบจากสังกัดอื่น (ใบรอผู้อนุมัติมอบหมาย) แก้ไข/ยกเลิกได้ก่อนอนุมัติ หลังอนุมัติติดตามได้อย่างเดียว รวมใบงานคงค้าง/ใบส่งต่อที่แตกออกจากใบนั้น */
function isOpener_(user, o) { return !!o.open_by_id && o.open_by_id === user.id; }
function isSupervisor_(user, o) {
  if (isCreator_(user, o)) return true;
  const me = staffOf_(user);
  return !!(me && o.supervisor_id === me.staff_id);
}
function findOrder_(wo) {
  const o = table_('Orders').rows.find(x => x.wo_no === String(wo || '').trim());
  if (!o) throw new Error('ไม่พบใบสั่งงาน ' + wo);
  return o;
}
function getOrder_(user, p) {
  const o = findOrder_(p.wo_no);
  if (!canView_(user, o) && !canBill_(user)) throw new Error('คุณไม่มีสิทธิ์ดูรายละเอียดใบสั่งงานนี้');
  const x = orderOut_(o, null, true);
  x.photos = table_('Photos').rows.filter(f => f.wo_no === o.wo_no && f.active !== 'FALSE').map(strip_);
  x.events = table_('Events').rows.filter(e => e.wo_no === o.wo_no).map(strip_);
  x.orderIns = orderIns_(o);
  // ใบสั่งย่อยที่ยังไม่มี CA หรือสายการจดหน่วย (MRU) เช่น ใบที่เปิดก่อนมีช่องนี้: แสดงจากไฟล์ข้อมูลผู้ใช้ไฟฟ้าตามหมายเลข PEA
  const lack = (x.items || []).filter(i => i.pea_no && (!String(i.cust_ca || '').trim() || !String(i.cust_mru || '').trim()));
  if (lack.length) {
    try {
      const byPea = custLookup_(lack.map(i => i.pea_no), []).pea;
      lack.forEach(i => { const r = byPea[custKey_(i.pea_no)]; if (r) custFill_(i, r); });
    } catch (e) {}
  }
  x.items = sortItems_(x.items || []);
  const left = x.items.filter(i => !i.result && !i.fwd), inTime = fwdInTime_(o);
  if (o.fwd_from && !o.approved_at && [ST.PENDING, ST.RETURNED].indexOf(o.status) >= 0) {
    x.fwdLate = !inTime; x.fwdWorkDate = fwdWorkDate_(o);
    x.fwdTargets = inTime ? fwdTargets_(o, o.sug_category, o.category_other).map(t => ({ wo_no: t.wo_no, title: t.title, start_at: t.start_at, due_date: t.due_date, itemCount: table_('OrderItems').rows.filter(i => i.wo_no === t.wo_no).length })) : [];
  }
  x.can = {
    edit: canEditOrder_(user, o),
    requestEdit: [ST.PENDING, ST.APPROVED, ST.REWORK].indexOf(o.status) >= 0 && (isSupervisor_(user, o) || isOpener_(user, o)) && !canEditOrder_(user, o),
    cancel: ([ST.PENDING, ST.RETURNED].indexOf(o.status) >= 0 && isSupervisor_(user, o)) || (isHead_(user) && [ST.CLOSED, ST.CANCELLED].indexOf(o.status) < 0),
    approve: o.status === ST.PENDING && canApprove_(user, o) && !x.fwdLate,
    report: [ST.APPROVED, ST.REWORK].indexOf(o.status) >= 0 && (isSupervisor_(user, o) || isHead_(user)),
    review: o.status === ST.SUBMITTED && canApprove_(user, o),
    close: o.status === ST.SUBMITTED && isApprover_(user),   // 2026-12-25.9 (prad): ผู้อนุมัติทุกคนปิดงานแทนกันได้ ; ตีกลับยังเป็นของผู้อนุมัติใบนั้น
    forward: canWork_(user, o) && left.length > 0 && inTime,
    forwardLate: canWork_(user, o) && left.length > 0 && !inTime,   // ถึงวันปฏิบัติงานแล้ว: แสดงปุ่มแบบกดไม่ได้พร้อมเหตุผล
    seq: canWork_(user, o) && x.items.length > 1,
    sendBack: o.status === ST.APPROVED && canApprove_(user, o),
    fixItem: x.items.length > 0 && canFix_(user, o),
    reopen: canReopen_(user, o, x.items.length),
    reOk: isApprover_(user),
    reBack: canApprove_(user, o)
  };
  return x;
}
/** 2026-12-22.10: เรียงใบสั่งย่อยตามสายการจดหน่วย (MRU เช่น ALPG0232 = สาย 232) น้อยไปมาก
    สายเดียวกันคงลำดับเดิม ; ไม่มีสายอยู่ท้ายสุด ; เรียงตอนแสดงผล ไม่แก้ลำดับในชีต จึงมีผลกับใบที่เปิดไว้แล้วด้วย */
function sortItemsByLine_(items) {
  const line = v => { const m = String(v || '').match(/(\d+)\D*$/); return m ? +m[1] : Number.MAX_SAFE_INTEGER; };
  return items.map((i, k) => ({ i: i, k: k, ln: line(i.cust_mru) })).sort((a, b) => a.ln - b.ln || a.k - b.k).map(x => x.i);
}
/** 2026-12-23.1: ลำดับที่ผู้ปฏิบัติงานเลือกไว้ (go_seq) มาก่อน เรียง 1, 2, 3 … ; ที่ไม่ได้เลือกเรียงตามสายการจดหน่วย ; รออนุมัติส่งต่ออยู่ท้ายสุด
    คืน go_seq เป็นลำดับต่อเนื่อง (รายการที่ย้ายออกไปแล้วไม่ทำให้เลขขาดช่วง) และ fwd = ใบส่งต่อที่รออนุมัติ */
function sortItems_(items) {
  items.forEach(i => { const f = fwdOrder_(i); if (f) i.fwd = { wo_no: f.wo_no, supervisor_name: f.supervisor_name, status: f.status }; });
  const sorted = sortItemsByLine_(items), free = sorted.filter(i => !i.fwd);
  const seq = free.filter(i => +i.go_seq > 0).sort((a, b) => a.go_seq - b.go_seq), rest = free.filter(i => !(+i.go_seq > 0));
  seq.forEach((i, k) => { i.go_seq = k + 1; });
  return seq.concat(rest, sorted.filter(i => i.fwd).map(i => Object.assign(i, { go_seq: '' })));
}
/** ผู้ปฏิบัติงานของใบนี้ (ผู้ควบคุมงาน/ผู้เปิดใบ หรือ หผ.มต.) ระหว่างปฏิบัติงาน */
function canWork_(user, o) { return [ST.APPROVED, ST.REWORK].indexOf(o.status) >= 0 && (isSupervisor_(user, o) || isHead_(user)); }
function needWork_(user, o) {
  if ([ST.APPROVED, ST.REWORK].indexOf(o.status) < 0) throw new Error('ทำรายการนี้ได้เมื่อใบสั่งงานอนุมัติแล้วและยังไม่ส่งปิดงาน');
  if (!canWork_(user, o)) throw new Error('เฉพาะผู้ควบคุมงานของใบสั่งงานนี้');
}
/** บันทึกลำดับการไปปฏิบัติงานของใบสั่งย่อย peas = หมายเลขตามลำดับที่เลือก (ว่าง = ล้างลำดับ) */
function saveItemSeq_(user, p) {
  ensureCols_('OrderItems', SHEETS.OrderItems);
  return withLock_(() => {
    MEMO_ = {}; bump_('OrderItems');
    const o = findOrder_(p.wo_no); needWork_(user, o);
    const pos = {}; [].concat(p.peas || []).map(String).forEach((x, k) => { if (!pos[x]) pos[x] = k + 1; });
    const vals = {};
    table_('OrderItems').rows.filter(i => i.wo_no === o.wo_no).forEach(i => { const v = String(pos[i.pea_no] || ''); if (v !== String(i.go_seq || '')) vals[i._row] = v; });
    setCol_('OrderItems', 'go_seq', vals);
    return getOrder_(user, { wo_no: o.wo_no }).items.map(i => ({ pea_no: i.pea_no, go_seq: i.go_seq }));
  });
}
/** บันทึกลำดับการไปปฏิบัติงานของใบสั่งงานในหน้า "ใบงานของฉัน" (เฉพาะใบที่ตนเป็นผู้ควบคุมงานและกำลังดำเนินการ) */
function mySeqOrder_(me, o) { return !!me && o.supervisor_id === me.staff_id && [ST.APPROVED, ST.REWORK].indexOf(o.status) >= 0; }
function saveOrderSeq_(user, p) {
  ensureCols_('Orders', SHEETS.Orders);
  return withLock_(() => {
    MEMO_ = {}; bump_('Orders');
    const me = staffOf_(user), pos = {}, vals = {};
    [].concat(p.wos || []).map(String).forEach((x, k) => { if (!pos[x]) pos[x] = k + 1; });
    table_('Orders').rows.filter(o => mySeqOrder_(me, o)).forEach(o => { const v = String(pos[o.wo_no] || ''); if (v !== String(o.go_seq || '')) vals[o._row] = v; });
    setCol_('Orders', 'go_seq', vals);
    return true;
  });
}

// ===================== ส่งต่อใบสั่งย่อยให้ช่างควบคุมงานคนอื่น (2026-12-23.1, กติกาของ prad) =====================
/* ผู้ควบคุมงานเลือกใบสั่งย่อยที่ยังไม่บันทึกผล + ช่างควบคุมงานผู้รับ → เปิดใบสั่งใหม่ "รออนุมัติ" (Orders.fwd_from = ใบเดิม) มีสำเนาใบสั่งย่อยเหล่านั้น
 * ระหว่างรออนุมัติ: ใบสั่งย่อยยังอยู่ในใบเดิมแต่บันทึกผลไม่ได้ (OrderItems.fwd_wo = ใบใหม่) ผู้ส่งยกเลิกใบใหม่ = ใบสั่งย่อยกลับมาทำต่อได้เอง
 * ผู้อนุมัติคนใดก็อนุมัติได้ เมื่ออนุมัติ → ใบสั่งย่อยหายจากใบเดิม (forwardDone_)
 * 2026-12-25.12 (prad): อนุมัติได้เฉพาะก่อนวันปฏิบัติงาน ไม่ทัน = งานกลับไปที่ใบเดิม (sweepFwd_)
 *   ผู้รับมีใบงานอยู่แล้ว → เพิ่มเป็นใบสั่งย่อยในใบนั้น (fwdTargets_, mergeFwd_) ไม่เปิดใบใหม่ */
/** วันปฏิบัติงานของงานที่โอน = วันเริ่มงานของใบเดิม (ไม่ใช้วันที่ในใบส่งต่อ เพราะผู้ส่งแก้ได้) ; o ที่ไม่ใช่ใบส่งต่อ = วันของใบนั้นเอง */
function fwdWorkDate_(o) {
  const src = o.fwd_from && !o.approved_at ? table_('Orders').rows.find(x => x.wo_no === o.fwd_from) : null;
  return String((src || o).start_at || '');
}
function fwdInTime_(o) { return dayNum_(todayStr_()) < dayNum_(fwdWorkDate_(o)); }
function needFwdInTime_(o, what) {
  if (!fwdInTime_(o)) throw new Error(what + 'ได้เฉพาะก่อนวันปฏิบัติงาน งานนี้มีกำหนดปฏิบัติงานวันที่ ' + thD_(fwdWorkDate_(o).slice(0, 10)));
}
/** ใบงานเดิมของช่างผู้รับที่ใช้รับงานโอนได้ (ใบแรก = ใบที่ระบบเลือกให้): อนุมัติแล้วและยังไม่ส่งปิดงาน หมวดงานและชนิดอุปกรณ์เดียวกัน (แบบบันทึกผลเหมือนกัน)
    ช่วงวันเริ่มงานถึงกำหนดเสร็จคาบเกี่ยวกับงานที่โอน ; เรียง วันเดียวกันก่อน → วันใกล้ที่สุด → ใบที่เปิดก่อน */
function fwdTargets_(nw, category, other) {
  const day = dayNum_(fwdWorkDate_(nw)), due = Math.max(day, dayNum_(nw.due_req) || day), type = nw.item_type || 'METER';
  const cat = CATEGORIES.find(c => c.code === category), cnt = {};
  if (!cat || !nw.supervisor_id) return [];
  table_('OrderItems').rows.forEach(i => { cnt[i.wo_no] = (cnt[i.wo_no] || 0) + 1; });
  const gap = o => Math.abs(dayNum_(o.start_at) - day);
  return table_('Orders').rows.filter(o => {
    if (o.supervisor_id !== nw.supervisor_id || o.status !== ST.APPROVED || o.wo_no === nw.wo_no || o.wo_no === nw.fwd_from || o.category !== cat.code) return false;
    if (cat.other && clean_(o.category_other) !== clean_(other)) return false;
    if (o.item_type && o.item_type !== 'NONE' && o.item_type !== type) return false;
    if (!cnt[o.wo_no] && (o.ins_result || !o.cust_pea)) return false;   // ใบที่ไม่มีใบสั่งย่อย: ต้องมีหมายเลข PEA ให้แปลงเป็นใบสั่งย่อยแรกได้ และยังไม่บันทึกผล
    return dayNum_(o.start_at) <= due && dayNum_(o.due_date || o.due_req || o.start_at) >= day;
  }).sort((a, b) => gap(a) - gap(b) || (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));
}
/** ใบส่งต่อที่ยังไม่อนุมัติเมื่อถึงวันปฏิบัติงาน → ยกเลิกอัตโนมัติ ใบสั่งย่อยกลับไปให้ผู้ควบคุมงานเดิมทำต่อ */
function sweepFwd_() {
  const late = () => table_('Orders').rows.filter(o => o.fwd_from && !o.approved_at && [ST.PENDING, ST.RETURNED].indexOf(o.status) >= 0 && !fwdInTime_(o));
  if (!late().length) return;
  withLock_(() => {
    MEMO_ = {}; bump_('Orders');
    const sys = { id: '', name: 'ระบบอัตโนมัติ' };
    late().forEach(o => {
      const why = 'ไม่ได้อนุมัติก่อนวันปฏิบัติงาน (' + thD_(fwdWorkDate_(o).slice(0, 10)) + ')', src = table_('Orders').rows.find(x => x.wo_no === o.fwd_from);
      update_('Orders', o._row, { status: ST.CANCELLED, updated_at: now_() });
      event_(o.wo_no, 'CANCEL', sys, why + ' งานกลับไปที่ใบเดิม ' + o.fwd_from);
      if (!src) return;
      event_(src.wo_no, 'FORWARD', sys, 'ใบส่งต่อ ' + o.wo_no + ' ให้ ' + o.supervisor_name + ' ' + why + ' ใบสั่งย่อยกลับมาอยู่ในใบนี้');
      notifyOrder_(src.wo_no, 'งานที่ขอส่งต่อไม่ได้อนุมัติทันกำหนด กลับมาอยู่ในใบเดิม', null, src.supervisor_id);
    });
  });
}
/** ใบส่งต่อที่ยังรออนุมัติของใบสั่งย่อยนี้ (ไม่มี/ถูกยกเลิก/อนุมัติไปแล้ว = null) */
function fwdOrder_(i) {
  if (!i.fwd_wo) return null;
  const f = table_('Orders').rows.find(o => o.wo_no === i.fwd_wo);
  return f && f.fwd_from === i.wo_no && [ST.PENDING, ST.RETURNED].indexOf(f.status) >= 0 && fwdInTime_(f) ? f : null;   // เลยกำหนดอนุมัติ = งานกลับมาที่ใบเดิม
}
function needNotFwd_(i) {
  const f = fwdOrder_(i);
  if (f) throw new Error('PEA ' + i.pea_no + ' อยู่ระหว่างรออนุมัติส่งต่อให้ ' + f.supervisor_name + ' (' + f.wo_no + ') ถ้าต้องการทำเอง ให้ยกเลิกใบส่งต่อก่อน');
}
/** ข้อมูลผู้ใช้ไฟของใบสั่งงานจากใบสั่งย่อย (รูปแบบเดียวกับหน้าเปิดใบสั่งงาน) */
function custOfItems_(its) {
  const one = its.length === 1 ? its[0] : null;
  const c = one ? { cust_ca: one.cust_ca, cust_name: one.cust_name, cust_addr: one.cust_addr, cust_pea: one.pea_no }
    : { cust_ca: its.map(i => i.cust_ca).filter(Boolean).join(', '), cust_name: 'ผู้ใช้ไฟ ' + its.length + ' ราย (ดูในใบสั่งย่อย)', cust_addr: '', cust_pea: its.map(i => i.pea_no).join(', ') };
  c.detail = ['ผู้ใช้ไฟ CA ' + (c.cust_ca || '-'), c.cust_name, c.cust_addr, 'PEA No. ' + (c.cust_pea || '-')].filter(Boolean).join(' · ');
  return c;
}
function forwardItems_(user, p) {
  ensureCols_('Orders', SHEETS.Orders); ensureCols_('OrderItems', SHEETS.OrderItems);
  return withLock_(() => {
    MEMO_ = {}; bump_('OrderItems');
    const o = findOrder_(p.wo_no); needWork_(user, o); needFwdInTime_(o, 'ส่งต่องาน');
    const sup = table_('Staff').rows.find(s => s.staff_id === String(p.supervisor_id || '') && String(s.active).toUpperCase() !== 'FALSE');
    if (!sup) throw new Error('กรุณาเลือกช่างควบคุมงานที่จะรับงาน');
    if (sup.staff_id === o.supervisor_id) throw new Error(sup.name + ' เป็นผู้ควบคุมงานของใบนี้อยู่แล้ว กรุณาเลือกช่างคนอื่น');
    const want = {}; [].concat(p.peas || []).forEach(x => { want[String(x)] = 1; });
    const its = table_('OrderItems').rows.filter(i => i.wo_no === o.wo_no && want[i.pea_no]);
    if (!its.length) throw new Error('กรุณาเลือกใบสั่งย่อยที่จะส่งต่ออย่างน้อย 1 รายการ');
    its.forEach(i => { if (i.result) throw new Error('PEA ' + i.pea_no + ' บันทึกผลแล้ว ส่งต่อไม่ได้'); needNotFwd_(i); });
    const list = sortItems_(its.map(strip_)), wo = newWoNo_(), t = now_(), why = clean_(p.note), cat = o.category || o.sug_category;
    const rec = {};
    ['title', 'start_at', 'category_other', 'item_type', 'job_detail', 'meter_type', 'priority', 'open_affil', 'open_by_id'].forEach(k => { rec[k] = o[k] || ''; });   // ชื่องาน/รายละเอียด/วันเวลา เหมือนใบเดิม
    Object.assign(rec, custOfItems_(list), {
      wo_no: wo, status: ST.PENDING, created_at: t, created_by_id: user.id, created_by_name: user.name, updated_at: t,
      due_req: o.due_date || o.due_req, supervisor_id: sup.staff_id, supervisor_name: sup.name, workers: '[]', vehicles: '[]',
      sug_category: cat, item_qty: list.length, rework_count: '0', fwd_from: o.wo_no,
      note: [o.note, why ? 'ส่งต่อโดย ' + user.name + ': ' + why : ''].filter(Boolean).join(' · ')
    });
    append_('Orders', rec);
    const mark = {}; its.forEach(i => { mark[i._row] = wo; });
    setCol_('OrderItems', 'fwd_wo', mark);
    appendMany_('OrderItems', list.map((i, k) => Object.assign({}, i, { wo_no: wo, seq: k + 1, fwd_wo: '', go_seq: '' })));
    const peas = list.map(i => i.pea_no).join(', ');
    event_(wo, 'CREATE', user, 'ส่งต่อจากใบสั่งงาน ' + o.wo_no + ' (' + o.supervisor_name + ') ' + list.length + ' รายการ ให้ ' + sup.name + (why ? ' · ' + why : ''));
    event_(o.wo_no, 'FORWARD', user, 'ส่งต่อ PEA ' + peas + ' ให้ ' + sup.name + ' (' + wo + ') รออนุมัติ' + (why ? ' · ' + why : ''));
    notifyOrder_(wo, 'มีใบสั่งงานส่งต่อรออนุมัติ', '*');
    return { wo_no: wo, count: list.length, supervisor_name: sup.name };
  });
}
/** อนุมัติใบส่งต่อแล้ว: เอาใบสั่งย่อยออกจากใบเดิม (รูปที่ถ่ายไว้ย้ายตาม) ใบเดิมไม่เหลืองาน = ปิดใบเดิม
    to = ใบสั่งงานที่รับงานไป (ใบส่งต่อเอง หรือใบงานเดิมของผู้รับเมื่อรวมใบ) */
function forwardDone_(user, wo, to) {
  const nw = findOrder_(wo), src = nw.fwd_from;
  bump_('OrderItems');
  const all = table_('OrderItems').rows, has = {}; all.filter(i => i.wo_no === wo).forEach(i => { has[i.pea_no] = 1; });
  const mine = all.filter(i => i.wo_no === src), marked = mine.filter(i => i.fwd_wo === wo);
  const move = marked.filter(i => has[i.pea_no] && !i.result), back = marked.filter(i => move.indexOf(i) < 0);
  const free = {}; back.forEach(i => { free[i._row] = ''; }); setCol_('OrderItems', 'fwd_wo', free);   // ผู้อนุมัติเอาออกจากใบส่งต่อ = ใบเดิมทำต่อ
  if (!move.length) return;
  move.map(i => i._row).sort((a, b) => b - a).forEach(r => deleteRow_('OrderItems', r));
  const peas = {}; move.forEach(i => { peas[i.pea_no] = 1; });
  bump_('Photos');
  const ph = {}; table_('Photos').rows.filter(f => f.wo_no === src && peas[f.pea_no]).forEach(f => { ph[f._row] = to; }); setCol_('Photos', 'wo_no', ph);
  const o = table_('Orders').rows.find(x => x.wo_no === src); if (!o) return;
  const left = mine.filter(i => move.indexOf(i) < 0), list = move.map(i => i.pea_no).join(', '), t = now_();
  const patch = { updated_at: t, item_qty: Math.max(left.length, (parseInt(o.item_qty, 10) || 0) - move.length) };
  if (left.length && /,/.test(o.cust_ca + o.cust_pea)) Object.assign(patch, custOfItems_(left));
  const closed = !left.length && OPEN_ST.indexOf(o.status) >= 0;
  if (closed) Object.assign(patch, { status: ST.CLOSED, end_at: t, closed_at: t, closed_by: user.name, item_qty: move.length,
    result_detail: [o.result_detail, 'ไม่ได้ดำเนินการ: ส่งต่องานทั้งหมดให้ ' + nw.supervisor_name + ' (ใบสั่งงาน ' + to + ') รับไปดำเนินการแล้ว (PEA ' + list + ')'].filter(Boolean).join('\n') });
  update_('Orders', o._row, patch);
  event_(src, 'TRANSFER', user, 'อนุมัติส่งต่อ PEA ' + list + ' ให้ ' + nw.supervisor_name + ' (' + to + ')' + (closed ? ' และปิดใบสั่งงาน เพราะไม่เหลือใบสั่งย่อย' : ''));
}
/** อนุมัติใบส่งต่อโดยเพิ่มใบสั่งย่อยเข้าใบงานเดิมของผู้รับ (tgt) ; ใบส่งต่อเป็นแค่คำขอ จึงยกเลิกและชี้ไปใบที่รับงาน (merged_to) */
function mergeFwd_(user, nw, tgt, note) {
  forwardDone_(user, nw.wo_no, tgt.wo_no);
  bump_('OrderItems');
  const t = now_(), all = table_('OrderItems').rows, inc = all.filter(i => i.wo_no === nw.wo_no), cur = all.filter(i => i.wo_no === tgt.wo_no);
  const have = {}; cur.forEach(i => { have[custKey_(i.pea_no)] = 1; });
  const own = !cur.length && !inc.some(i => custKey_(i.pea_no) === custKey_(tgt.cust_pea));   // ใบเดิมไม่มีใบสั่งย่อย: งานเดิมของใบเป็นใบสั่งย่อยแรก
  const type = nw.item_type || 'METER', add = inc.filter(i => !have[custKey_(i.pea_no)]), dup = inc.length - add.length;
  let seq = cur.reduce((m, i) => Math.max(m, +i.seq || 0), 0);
  const rows = (own ? [{ item_type: type, pea_no: tgt.cust_pea, cust_ca: tgt.cust_ca, cust_name: tgt.cust_name, cust_addr: tgt.cust_addr, added_by: user.name, added_at: t }] : [])
    .concat(add.map(strip_)).map(i => Object.assign({}, i, { wo_no: tgt.wo_no, seq: ++seq, fwd_wo: '', go_seq: '' }));
  inc.map(i => i._row).sort((a, b) => b - a).forEach(r => deleteRow_('OrderItems', r));
  appendMany_('OrderItems', rows);
  const peas = add.map(i => i.pea_no).join(', '), from = nw.fwd_from + (nw.created_by_name ? ' (' + nw.created_by_name + ')' : '');
  const patch = { updated_at: t, item_type: type, item_qty: Math.max(cur.length, cur.length ? parseInt(tgt.item_qty, 10) || 0 : 0) + rows.length };
  if (tgt.cust_ca || tgt.cust_pea) { Object.assign(patch, custOfItems_(cur.concat(rows))); patch.detail = [tgt.detail, 'รับโอนงาน: ' + custOfItems_(inc).detail].filter(Boolean).join(' · '); }
  patch.note = [tgt.note, 'รับโอนจาก ' + from + ': ' + [nw.title, nw.job_detail, nw.meter_type ? 'มิเตอร์ ' + METER_TYPES[nw.meter_type] : '', nw.note].filter(Boolean).join(' · ') + ' (PEA ' + (peas || '-') + ')'].filter(Boolean).join('\n');
  update_('Orders', tgt._row, patch);
  update_('Orders', nw._row, { status: ST.CANCELLED, merged_to: tgt.wo_no, approved_at: t, approved_by: user.name, approver_id: user.id, approver_name: user.name, return_note: '', updated_at: t });
  event_(nw.wo_no, 'APPROVE', user, 'อนุมัติส่งต่อ โดยเพิ่มเป็นใบสั่งย่อยในใบสั่งงาน ' + tgt.wo_no + ' ที่ ' + nw.supervisor_name + ' มีอยู่แล้ว' + (note ? ' · ' + note : ''));
  event_(tgt.wo_no, 'ADD_ITEMS', user, 'รับโอนงานจาก ' + from + ' ' + add.length + ' รายการ' + (peas ? ': PEA ' + peas : '') + (dup ? ' (อีก ' + dup + ' รายการมีในใบนี้อยู่แล้ว)' : '') + (note ? ' · ' + note : ''));
  notifyOrder_(tgt.wo_no, 'มีงานรับโอนเพิ่มเป็นใบสั่งย่อยในใบสั่งงานของท่าน', null, tgt.supervisor_id);
  return { wo_no: nw.wo_no, merged_into: tgt.wo_no, added: add.length, due_date: tgt.due_date };
}
/** ใบงานของฉัน: ใบที่ผู้ใช้เปิด เป็นผู้ควบคุมงาน หรือเป็นผู้ปฏิบัติงาน (me = staffOf_(user)) */
function isMine_(user, me, o) { return isCreator_(user, o) || isOpener_(user, o) || (!!me && (o.supervisor_id === me.staff_id || parseJson_(o.workers, []).some(w => w.id === me.staff_id))); }
/** รายการใบสั่งงานตามมุมมอง: mine | approve | review | all */
function listOrders_(user, p) {
  const view = p.view || 'mine';
  const rows = table_('Orders').rows;
  const items = table_('OrderItems').rows;
  const cnt = {}, re = {}, fin = {}; items.forEach(i => { cnt[i.wo_no] = (cnt[i.wo_no] || 0) + 1; if (i.result) fin[i.wo_no] = (fin[i.wo_no] || 0) + 1; if (i.re_st) { const r = re[i.wo_no] = re[i.wo_no] || { wait: 0, back: 0 }; r[i.re_st === RE.BACK ? 'back' : 'wait']++; } });
  const me = staffOf_(user);
  let list;
  if (view === 'mine') {
    list = rows.filter(o => isMine_(user, me, o) && !o.merged_to);   // ใบส่งต่อที่รวมเข้าใบเดิมแล้ว ดูได้ที่ใบงานทั้งหมด
  } else {
    if (view === 'all') { if (!canOrder_(user)) throw new Error('ไม่มีสิทธิ์'); }   // ใบงานทั้งหมด: ผู้อนุมัติ + พนักงาน ผมต. และ ผบร.
    else needApprover_(user);
    const mineAp = o => isHead_(user) || o.approver_id === user.id;
    if (view === 'approve') list = rows.filter(o => o.status === ST.PENDING);                          // ใบรออนุมัติทั้งหมด
    else if (view === 'review') list = rows.filter(o => o.status === ST.SUBMITTED && mineAp(o));       // รอตรวจ เฉพาะใบที่ตนอนุมัติ
    else if (view === 'tracking') list = rows.filter(o => o.approver_id === user.id && [ST.APPROVED, ST.REWORK, ST.RETURNED].indexOf(o.status) >= 0);
    else list = rows;   // all
  }
  // ใบงานของฉัน: ใบที่ผู้ใช้จัดลำดับไว้อยู่บนสุดตามลำดับ (เลือกลำดับได้เมื่อไม่ได้กรองรายการ)
  const rank = {};
  if (view === 'mine') list.filter(o => mySeqOrder_(me, o) && +o.go_seq > 0).sort((a, b) => a.go_seq - b.go_seq).forEach((o, k) => { rank[o.wo_no] = k + 1; });
  if (p.status) list = list.filter(o => o.status === p.status);
  if (p.month) list = list.filter(o => String(o.start_at).slice(0, 7) === p.month);
  return list.map(o => {
    const x = orderOut_(o, Array(cnt[o.wo_no] || 0).fill({}), false);
    x.canOpen = canView_(user, o);
    x.go_seq = rank[o.wo_no] || '';
    if (re[o.wo_no]) x.re = re[o.wo_no];
    if (fin[o.wo_no] && (o.status === ST.APPROVED || o.status === ST.REWORK)) x.prog = { done: fin[o.wo_no], all: cnt[o.wo_no] };   // บันทึกผลแล้วแต่ยังไม่ส่งปิดงาน (2026-12-26.2)
    if (view === 'mine' && !p.status && !p.month && mySeqOrder_(me, o)) x.canSeq = true;
    return x;
  }).sort((a, b) => (a.go_seq || 1e9) - (b.go_seq || 1e9) || (b.created_at < a.created_at ? -1 : 1));
}

// ===================== ค้นหาใบสั่งงานตามผู้ใช้ไฟ (2026-12-25.8) =====================
/* ช่องค้นหาในหน้า "ใบงานของฉัน" และ "ใบงานทั้งหมด": พิมพ์บางส่วนของ CA / หมายเลข PEA (เดิมหรือใหม่) / ชื่อ → ผู้ใช้ไฟรายนั้นอยู่ในใบสั่งไหน สถานะอะไร
 * ผลจัดกลุ่มตามผู้ใช้ไฟ และแสดงทุกใบของรายนั้น (รวมใบของทีมอื่น) เพราะงานอาจถูกย้ายไปใบใหม่ (งานคงค้าง/ส่งต่อ) หรือเปลี่ยนหมายเลข PEA แล้ว */
const CUST_SEARCH_MAX = 50;
/** 1 แถว = ผู้ใช้ไฟ 1 รายในใบสั่งงาน 1 ใบ */
function custRows_() {
  const by = {}, seen = {}, out = [];
  table_('OrderItems').rows.forEach(i => {
    (by[i.wo_no] = by[i.wo_no] || []).push(i);
    [i.cust_ca, i.pea_no].map(custKey_).filter(Boolean).forEach(k => { seen[k] = 1; });
  });
  table_('Orders').rows.filter(o => !o.merged_to).forEach(o => {   // ใบส่งต่อที่รวมเข้าใบเดิมแล้ว: ใบสั่งย่อยอยู่ที่ใบปลายทาง
    const its = by[o.wo_no] || [], many = /,/.test(o.cust_ca + '' + o.cust_pea);   // ใบหลายราย: ข้อมูลที่ใบหลักเป็นของหลายคน ใช้แทนรายใดรายหนึ่งไม่ได้
    const ck = custKey_(o.cust_ca), pk = custKey_(o.cust_pea), known = !!((ck && seen[ck]) || (pk && seen[pk]));   // มีใบสั่งย่อยของรายนี้อยู่แล้ว (ใบงานคงค้างคัดลอกข้อมูลใบหลักของใบเดิมมาด้วย)
    let used = false;
    its.forEach(i => {
      const own = !many && ((pk && custKey_(i.pea_no) === pk) || (its.length === 1 && !known));
      if (own) used = true;
      const cu = k => String(i[k] || '').trim() || (own ? String(o[k] || '') : '');
      out.push({ o: o, i: i, key: String(i.pea_no), pea: String(i.pea_no), new_pea: String(i.new_pea || ''), ca: cu('cust_ca'), name: cu('cust_name'), addr: cu('cust_addr') });
    });
    if (!its.length && many)   // ใบหลายรายที่ใบสั่งย่อยถูกย้ายไปหมดแล้ว: แยกเป็นรายตาม CA
      return String(o.cust_ca || '').split(',').map(x => x.trim()).filter(Boolean).forEach(c => out.push({ o: o, i: orderIns_(o), key: '', pea: '', new_pea: '', ca: c, name: '', addr: '' }));
    if (!its.length || (!many && !used && !known && (ck || pk)))
      out.push({ o: o, i: orderIns_(o), key: '', pea: String(o.cust_pea || ''), new_pea: '', ca: String(o.cust_ca || ''), name: String(o.cust_name || ''), addr: String(o.cust_addr || ''), whole: !its.length });
  });
  return out;
}
/** ทุกคำที่พิมพ์ต้องพบใน CA, หมายเลข PEA หรือชื่อ ; เลข 0 นำหน้าและขีดไม่มีผล */
function custHit_(r, words) {
  const nums = [r.ca, r.pea, r.new_pea].filter(x => x && !/^CA-/i.test(x)).map(x => x.toLowerCase().replace(/[\s-]/g, '')), name = r.name.toLowerCase();
  return words.every(t => {
    const n = t.replace(/-/g, ''), z = /^0+\d+$/.test(n) ? n.replace(/^0+/, '') : '';
    return name.indexOf(t) >= 0 || (!!n && nums.some(x => x.indexOf(n) >= 0 || (!!z && x.replace(/^0+/, '').indexOf(z) === 0)));
  });
}
/** p = {view: mine|all, q} → {total, other, groups: [{ca, name, addr, open, rows}]} ; other = จำนวนรายที่พบแต่ไม่มีในใบงานของฉัน */
function custSearch_(user, p) {
  if (p.view === 'all' && !canOrder_(user)) throw new Error('ไม่มีสิทธิ์');
  const words = String(p.q || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (words.join('').length < 2) throw new Error('กรุณาพิมพ์อย่างน้อย 2 ตัวอักษร');
  const G = custGroups_(user);
  let hit = G.list.filter(l => l.some(r => custHit_(r, words))), other = 0;
  if (p.view !== 'all') { const m = hit.filter(l => l.some(r => r.mine)); other = hit.length - m.length; hit = m; }
  return { total: hit.length, other: other, groups: hit.slice(0, CUST_SEARCH_MAX).map(G.out) };
}
/** ผู้ใช้ไฟทุกรายที่ผู้ใช้คนนี้ค้นได้ จัดกลุ่มและเรียงแล้ว → {list, out} ; out(กลุ่ม) = ข้อมูลที่ส่งให้หน้าเว็บ */
function custGroups_(user) {
  const me = staffOf_(user), caOf = {}, g = {}, can = canOrder_(user);
  const all = custRows_().filter(r => can || isMine_(user, me, r.o));   // สังกัดอื่น: ค้นได้เฉพาะใบงานของตน
  all.forEach(r => { const c = custKey_(r.ca); if (c) [r.pea, r.new_pea].map(custKey_).filter(Boolean).forEach(k => { caOf[k] = caOf[k] && caOf[k] !== c ? '-' : c; }); });
  all.forEach((r, n) => {   // กลุ่ม = CA ; แถวที่ไม่มี CA ใช้ CA ที่เคยคู่กับหมายเลข PEA นั้น (ถ้ามีรายเดียว)
    const k = custKey_(r.pea), c = custKey_(r.ca) || (caOf[k] && caOf[k] !== '-' ? caOf[k] : ''), key = c ? 'C' + c : k ? 'P' + k : 'N' + (r.name || n);
    r.mine = isMine_(user, me, r.o); (g[key] = g[key] || []).push(r);
  });
  const hit = Object.keys(g).map(k => g[k]);
  const rank = r => r.o.status === ST.CANCELLED ? 2 : r.o.status === ST.CLOSED && !r.i.re_st ? 1 : 0;   // ยังไม่ปิด (รวมที่แก้ไขแล้วรออนุมัติใหม่) → ปิดแล้ว → ยกเลิก
  const desc = (a, b) => (a < b ? 1 : a > b ? -1 : 0);
  hit.forEach(l => l.sort((a, b) => rank(a) - rank(b) || desc(a.o.created_at, b.o.created_at) || desc(a.o.wo_no, b.o.wo_no)));
  hit.sort((a, b) => rank(a[0]) - rank(b[0]) || desc(a[0].o.created_at, b[0].o.created_at));
  /* สิทธิ์และใบส่งต่อคำนวณใบละครั้งเดียว (ดัชนีมีหลายพันแถว) */
  const perm = {}, fwOf = {};
  const may = o => perm[o.wo_no] || (perm[o.wo_no] = { work: canWork_(user, o), fix: canFix_(user, o), re0: canReopen_(user, o, 0), sup: isSupervisor_(user, o) || isHead_(user) });
  const fwd = i => !i.fwd_wo ? null : i.fwd_wo in fwOf && fwOf[i.fwd_wo].from === i.wo_no ? fwOf[i.fwd_wo].f : (fwOf[i.fwd_wo] = { from: i.wo_no, f: fwdOrder_(i) }).f;
  return { list: hit, out: l => {
    const f = k => (l.find(r => r[k]) || {})[k] || '';
    // แก้ไขได้เฉพาะใบสั่งย่อยล่าสุดของมิเตอร์นั้นในงานประเภทเดียวกัน (ตรวจสอบ กับ สับเปลี่ยน เป็นคนละงาน) ใบที่เปิดภายหลังแทนใบก่อน
    const last = {}; l.filter(r => rank(r) < 2).slice().sort((a, b) => desc(a.o.created_at, b.o.created_at) || desc(a.o.wo_no, b.o.wo_no)).forEach(r => { const k = (r.o.category || r.o.sug_category) + '|' + custKey_(r.pea); if (!last[k]) last[k] = r; });
    const editOf = (r, fw) => {
      const o = r.o; if (fw || last[(o.category || o.sug_category) + '|' + custKey_(r.pea)] !== r || (!r.key && !r.whole)) return '';
      const m = may(o); return m.work ? 'WORK' : r.key && m.fix ? 'FIX' : !r.key && m.re0 ? 'REOPEN' : [ST.APPROVED, ST.REWORK, ST.SUBMITTED, ST.CLOSED].indexOf(o.status) >= 0 && !m.sup ? 'NO' : '';
    };
    return { ca: f('ca'), name: f('name'), addr: f('addr'), open: l.filter(r => !rank(r)).length, rows: l.map(r => {
      const o = r.o, i = r.i, code = o.category || o.sug_category, cat = CATEGORIES.find(c => c.code === code), fw = r.key ? fwd(i) : null;
      return { wo_no: o.wo_no, key: r.key, pea: r.pea, new_pea: r.new_pea, status: o.status, title: o.title, cat: cat ? cat.code + ' ' + cat.label : '', start_at: o.open_by_id && !o.supervisor_id ? '' : o.start_at, closed_at: o.status === ST.CLOSED ? o.closed_at || '' : '',
        supervisor: o.supervisor_name || '', mine: r.mine, result: i.result || '', inspect: i.inspect || '', cause: i.cause || '', done_at: i.done_at || '', detail: r.key ? '' : String(o.result_detail || '').slice(0, 200),
        re: i.re_st || '', re_note: i.re_note || '', edit: editOf(r, fw), fwd: fw ? { wo_no: fw.wo_no, supervisor: fw.supervisor_name } : null };
    }) };
  } };
}
/* ===== ดัชนีค้นหา (2026-12-26.3, prad: ค้นหาให้เจอเร็วที่สุด) =====
 * ส่งข้อมูลที่ใช้ค้นทั้งหมดครั้งเดียว หน้าเว็บจำไว้และค้นในเครื่องทันทีที่พิมพ์ ไม่ต้องถาม server ทุกครั้ง
 * โหลดใหม่เมื่อเวอร์ชันข้อมูล (ver) เปลี่ยน ; ใหญ่เกิน INDEX_MAX ตัวอักษร = {big: true} หน้าเว็บกลับไปค้นที่ server
 * ข้อมูลของใบสั่งงานเก็บครั้งเดียวใน o ส่วน g/r เป็นแถวแบบ array (ช่องว่างท้ายแถวตัดออก) ลำดับช่องต้องตรงกับ custIx / billIx ใน Index.html */
const INDEX_MAX = 4000000;
function packRow_(a) { let n = a.length; while (n && (a[n - 1] === '' || a[n - 1] == null)) n--; return a.slice(0, n); }
function indexOut_(x) { return JSON.stringify(x).length > INDEX_MAX ? { big: true } : x; }
function custIndex_(user) {
  const G = custGroups_(user), o = {};
  const g = G.list.map(G.out).map(c => [c.ca, c.name, c.addr, c.open, c.rows.map(r => {
    if (!o[r.wo_no]) o[r.wo_no] = [r.status, r.title, r.cat, r.start_at, r.closed_at, r.supervisor, r.mine ? 1 : 0];
    return packRow_([r.wo_no, r.key, r.pea, r.new_pea, r.result, r.inspect, r.cause, r.done_at, r.detail, r.re, r.re_note, r.edit, r.fwd ? r.fwd.wo_no : '', r.fwd ? r.fwd.supervisor : '']);
  })]);
  return indexOut_({ o: o, g: g });
}
/** เมนูการปรับปรุงค่าไฟฟ้า: ใบที่ปิดแล้วทุกรายการที่ไม่อยู่ในรายการต้องปรับปรุง (รายการนั้นหน้าเว็บมีครบแล้วจาก billList) */
function billIndex_(user) {
  needBill_(user);
  const o = {}, r = billAll_().filter(x => !isBill_(x)).map(billOut_).sort((a, b) => (a.start_at < b.start_at ? 1 : a.start_at > b.start_at ? -1 : a.wo_no < b.wo_no ? 1 : a.wo_no > b.wo_no ? -1 : 0)).map(x => {
    if (!o[x.wo_no]) o[x.wo_no] = [x.title, x.cat, x.catLabel, x.status, x.closed_at, x.start_at, x.supervisor];
    return packRow_([x.wo_no, x.key, x.pea, x.new_pea, x.ca, x.name, x.addr, x.mru, x.req_no, x.result, x.inspect, x.cause, x.note, x.at, x.by]);
  });
  return indexOut_({ o: o, r: r });
}

// ===================== แก้ไขใบสั่งย่อยหลังส่งงาน/ปิดงาน (2026-12-26.1, กติกาของ prad) =====================
/* เปิดจากผลค้นหาผู้ใช้ไฟ แล้วแก้ไขผลของใบสั่งย่อยล่าสุดได้ แม้ใบสั่งงานส่งตรวจหรือปิดแล้ว
 *  ใบส่งตรวจ (SUBMITTED): แก้ได้เลย ผู้อนุมัติตรวจทั้งใบอยู่แล้ว
 *  ใบปิดแล้ว (CLOSED): เฉพาะใบสั่งย่อยนั้นกลับไปรออนุมัติ (OrderItems.re_st) ใบสั่งงานและใบสั่งย่อยอื่นยังปิดเหมือนเดิม
 *    re_old = ผลและรูปที่อนุมัติไว้ครั้งก่อน ใช้เทียบและคืนค่าได้ ; ระหว่างรออนุมัติไม่ขึ้นในเมนูปรับปรุงค่าไฟฟ้า และใบสั่งเบิกอุปกรณ์เปลี่ยนตามเมื่ออนุมัติแล้ว
 *  ใบที่ไม่มีใบสั่งย่อย: งานเดียวทั้งใบ จึงเปิดทั้งใบกลับมาแก้ไข (reopenOrder_) แล้วส่งตรวจใหม่ตามขั้นตอนปกติ
 *  ผู้แก้ไข = ผู้บันทึกผลได้ตามสิทธิ์เดิม (ผู้ควบคุมงาน/ผู้เปิดใบ หผ.มต. ผู้ควบคุมระบบ) */
const RE = { WAIT: 'PENDING', BACK: 'RETURNED' };
const RE_COLS = ['result', 'result_note', 'done_at', 'done_by', 'file_id', 'latitude', 'longitude', 'inspect', 'cause', 'meas', 'new_pea', 'readings'];
const RE_CLEAR = { re_st: '', re_at: '', re_by: '', re_by_id: '', re_note: '', re_old: '' };
function canFix_(user, o) { return [ST.SUBMITTED, ST.CLOSED].indexOf(o.status) >= 0 && (isSupervisor_(user, o) || isHead_(user)); }
function canReopen_(user, o, itemCount) { return !itemCount && canFix_(user, o) && !!o.submitted_at && !/(^|\n)ไม่ได้ดำเนินการ: /.test(String(o.result_detail || '')); }   // ใบที่ปิดเพราะโอนงานไปแล้ว งานอยู่ที่ใบอื่น
/** ตรวจสิทธิ์บันทึกผล/รูป ; fix = หน้าเว็บเปิดมาเพื่อแก้ไขใบสั่งย่อยหลังส่งงาน → คืน true เมื่อเป็นการแก้ไขแบบนี้ */
function workOrFix_(user, o, fix, msg) {
  if ([ST.APPROVED, ST.REWORK].indexOf(o.status) >= 0) {
    if (!isSupervisor_(user, o) && !isHead_(user)) throw new Error('เฉพาะผู้ควบคุมงานของใบสั่งงานนี้');
    return false;
  }
  if (!fix || [ST.SUBMITTED, ST.CLOSED].indexOf(o.status) < 0) throw new Error(msg);
  if (!canFix_(user, o)) throw new Error('แก้ไขได้เฉพาะผู้ควบคุมงานของใบสั่งงานนี้ หรือ หผ.มต.');
  return true;
}
function rePhotos_(it) { return table_('Photos').rows.filter(f => f.wo_no === it.wo_no && f.pea_no === it.pea_no); }
/** เรียกใน lock ก่อนเขียนค่าใหม่: ใบปิดแล้ว = ค่าที่ต้องเขียนเพิ่มให้ใบสั่งย่อยกลับไปรออนุมัติ ; ใบส่งตรวจ = ประทับเวลาแก้ไขที่ใบสั่งงาน */
function fixPatch_(user, o, it) {
  const t = now_();
  if (o.status === ST.SUBMITTED) { update_('Orders', o._row, { updated_at: t }); return {}; }
  const snap = {}; RE_COLS.forEach(k => { snap[k] = it[k] == null ? '' : String(it[k]); });
  snap.ph = rePhotos_(it).filter(f => f.active !== 'FALSE').map(f => f.photo_id);
  if (it.re_st !== RE.WAIT) {
    event_(o.wo_no, 'RE_EDIT', user, 'แก้ไข PEA ' + it.pea_no + ' หลังปิดงาน รอผู้อนุมัติอนุมัติใหม่เฉพาะใบสั่งย่อยนี้');
    notifyOrder_(o.wo_no, 'ใบสั่งย่อย PEA ' + it.pea_no + ' ถูกแก้ไขหลังปิดงาน รออนุมัติใหม่', o.approver_id || '*');
  }
  return { re_st: RE.WAIT, re_at: t, re_by: user.name, re_by_id: user.id, re_note: '', re_old: it.re_st ? it.re_old : JSON.stringify(snap) };
}
/** รูปที่ยังต้องเก็บไว้เผื่อคืนผลเดิม */
function reKeeps_(it, id) { return !!it.re_st && String(it.re_old || '').indexOf(JSON.stringify(String(id))) >= 0; }
function trash_(id) { if (id) try { DriveApp.getFileById(id).setTrashed(true); } catch (e) {} }
/** รายละเอียดที่ระบบสรุปให้อัตโนมัติ: สรุปใหม่ตามผลที่แก้ (รายการอื่นที่ยังรออนุมัติใช้ผลเดิม) ; ข้อความที่พิมพ์เองไม่แตะ */
function reSummary_(wo) {
  const o = findOrder_(wo), re = /^ตรวจสอบ \d+ รายการ: [^\n]*/, d = String(o.result_detail || '');
  if (!isInspect_(o) || !re.test(d)) return;
  const done = table_('OrderItems').rows.filter(i => i.wo_no === wo).map(i => i.re_st ? Object.assign({}, i, parseJson_(i.re_old, {})) : i).filter(i => i.result);
  const n = d.replace(re, () => inspectSummary_(o, done));
  if (done.length && n !== d) update_('Orders', o._row, { result_detail: n });
}
/** p = {wo_no, pea_no, act, note, seen} ; act: OK อนุมัติ (ผู้อนุมัติทุกคน เหมือนการปิดงาน) | BACK ตีกลับ (ผู้อนุมัติของใบ/หผ.มต.) | UNDO คืนผลเดิมที่เคยอนุมัติ
 *  seen = re_at ที่ผู้กดเห็นบนหน้าจอ ถูกแก้ไขอีกหลังจากนั้น = ให้เปิดดูใหม่ก่อน */
function itemReview_(user, p) {
  const act = String(p.act || ''), note = clean_(p.note);
  if (['OK', 'BACK', 'UNDO'].indexOf(act) < 0) throw new Error('คำสั่งไม่ถูกต้อง');
  if (act === 'BACK' && !note) throw new Error('กรุณาระบุสิ่งที่ต้องแก้ไข');
  const res = withLock_(() => {
    MEMO_ = {}; bump_('OrderItems');
    const o = findOrder_(p.wo_no), it = table_('OrderItems').rows.find(i => i.wo_no === o.wo_no && i.pea_no === String(p.pea_no));
    if (act === 'OK') needApprover_(user);
    if (act === 'BACK' && !canApprove_(user, o)) throw new Error('คุณไม่ใช่ผู้อนุมัติของใบสั่งงานนี้');
    if (act === 'UNDO' && !canApprove_(user, o) && !canFix_(user, o)) throw new Error('ไม่มีสิทธิ์');
    if (!it || !it.re_st || (act !== 'UNDO' && it.re_st !== RE.WAIT)) throw new Error('ใบสั่งย่อยนี้ไม่ได้รออนุมัติแล้ว กรุณาเปิดใบสั่งงานใหม่อีกครั้ง');
    if (String(p.seen || '') !== it.re_at) throw new Error('ใบสั่งย่อยนี้ถูกแก้ไขอีกครั้งหลังจากที่ท่านเปิดดู กรุณาเปิดใบสั่งงานใหม่เพื่อตรวจค่าล่าสุด');
    const old = parseJson_(it.re_old, {}), keep = {}; (old.ph || []).forEach(x => { keep[x] = 1; });
    if (act === 'BACK') {
      update_('OrderItems', it._row, { re_st: RE.BACK, re_note: note });
      event_(o.wo_no, 'RE_BACK', user, 'PEA ' + it.pea_no + ': ' + note);
      notifyOrder_(o.wo_no, 'ใบสั่งย่อย PEA ' + it.pea_no + ' ที่แก้ไขถูกตีกลับ: ' + note, null, o.supervisor_id);
      return {};
    }
    bump_('Photos');
    const ph = rePhotos_(it), act1 = ph.filter(f => f.active !== 'FALSE');
    if (act === 'UNDO') {
      const patch = Object.assign({}, RE_CLEAR); RE_COLS.forEach(k => { patch[k] = old[k] || ''; });
      update_('OrderItems', it._row, patch);
      const v = {}; ph.forEach(f => { const on = !!keep[f.photo_id]; if ((f.active !== 'FALSE') !== on) v[f._row] = on ? 'TRUE' : 'FALSE'; });
      setCol_('Photos', 'active', v);
      act1.filter(f => !keep[f.photo_id]).forEach(f => trash_(f.file_id));
      if (it.file_id !== old.file_id) trash_(it.file_id);
      event_(o.wo_no, 'RE_UNDO', user, 'PEA ' + it.pea_no + ' ใช้ผลเดิมที่เคยอนุมัติ' + (note ? ' · ' + note : ''));
      return {};
    }
    if (!it.result) throw new Error('ยังไม่ได้บันทึกผลของใบสั่งย่อยนี้');
    const ms = it.result === 'DONE' && isSwapItem_(o, it) && (it.meas || it.readings) ? swapMissing_(o, it.pea_no, ph) : [];
    const ws = act1.filter(f => WESAFE_KINDS.some(k => k.code === f.kind)).map(f => f.kind);
    if (ws.length) WESAFE_KINDS.filter(k => k.required && ws.indexOf(k.code) < 0).forEach(k => ms.push('WeSafe: ' + k.label));
    if (ms.length) throw new Error('PEA ' + it.pea_no + ' ยังขาดรูป: ' + ms.join(', ') + ' กรุณาตีกลับให้แก้ไข');
    update_('OrderItems', it._row, Object.assign({}, RE_CLEAR));
    ph.filter(f => f.active === 'FALSE' && keep[f.photo_id]).forEach(f => trash_(f.file_id));
    if (it.file_id !== old.file_id) trash_(old.file_id);
    reSummary_(o.wo_no);
    event_(o.wo_no, 'RE_OK', user, 'อนุมัติผลที่แก้ไข PEA ' + it.pea_no + (note ? ' · ' + note : ''));
    notifyOrder_(o.wo_no, 'อนุมัติใบสั่งย่อย PEA ' + it.pea_no + ' ที่แก้ไขแล้ว', null, o.supervisor_id);
    return { rec: strip_(it), changed: ['result', 'inspect', 'cause'].some(k => String(it[k] || '') !== String(old[k] || '')) };
  });
  return { invReq: res.changed ? damagedReq_(user, findOrder_(p.wo_no), res.rec, String(p.pea_no)) : null };
}
/** หน้าอนุมัติใบงาน: ใบสั่งย่อยที่แก้ไขหลังปิดงาน รออนุมัติใหม่ (ผู้อนุมัติทุกคนเห็นทั้งหมด) */
function itemReviews_(user) {
  needApprover_(user);
  const by = {}; table_('Orders').rows.forEach(o => { by[o.wo_no] = o; });
  return table_('OrderItems').rows.filter(i => i.re_st === RE.WAIT && by[i.wo_no]).sort((a, b) => (a.re_at < b.re_at ? -1 : 1)).map(i => {
    const o = by[i.wo_no], old = parseJson_(i.re_old, {}), pick = x => ({ result: x.result || '', inspect: x.inspect || '', cause: x.cause || '' });
    return { wo_no: i.wo_no, pea_no: i.pea_no, ca: i.cust_ca || '', name: i.cust_name || '', title: o.title, supervisor: o.supervisor_name, approver: o.approver_name, at: i.re_at, by: i.re_by, now: pick(i), old: pick(old) };
  });
}
/** ใบที่ไม่มีใบสั่งย่อย: เปิดกลับมาแก้ไขทั้งใบ แล้วผู้ควบคุมงานส่งตรวจใหม่ ; วันที่ส่งงานเดิมไม่เปลี่ยน จึงไม่ถูกนับว่าล่าช้าเพิ่ม */
function reopenOrder_(user, p) {
  ensureCols_('Orders', SHEETS.Orders);
  return withLock_(() => {
    MEMO_ = {}; bump_('Orders');
    const o = findOrder_(p.wo_no), n = table_('OrderItems').rows.filter(i => i.wo_no === o.wo_no).length;
    if (!canReopen_(user, o, n)) throw new Error('เปิดใบสั่งงานนี้กลับมาแก้ไขไม่ได้ (เฉพาะผู้ควบคุมงานหรือ หผ.มต. และเป็นใบที่ส่งงานแล้วซึ่งไม่มีใบสั่งย่อย)');
    const t = now_();
    update_('Orders', o._row, { status: ST.REWORK, reopen_at: t, return_note: '', updated_at: t });
    event_(o.wo_no, 'REOPEN', user, o.status === ST.CLOSED ? 'เปิดใบที่ปิดแล้วกลับมาแก้ไข ต้องส่งให้ผู้อนุมัติตรวจใหม่' : 'ดึงใบที่ส่งตรวจกลับมาแก้ไข');
    return true;
  });
}

// ===================== ปฏิทิน / ว่าง-ไม่ว่าง =====================
function calendar_(user, p) {
  const month = String(p.month || todayStr_().slice(0, 7));
  const first = dayNum_(month + '-01');
  const y = +month.slice(0, 4), m = +month.slice(5, 7);
  const last = dayNum_(dayStr_(Math.round(Date.UTC(y, m, 1) / 86400000) - 1));
  // ส่งทั้งใบที่อนุมัติแล้ว (แสดงในปฏิทิน) และใบที่รออนุมัติ (ใช้คำนวณคน/รถไม่ว่างในหน้าเว็บ โดยไม่ต้องเรียก server อีก)
  const rows = table_('Orders').rows.filter(o => BUSY_ST.concat([ST.CLOSED]).indexOf(o.status) >= 0 && dayNum_(o.start_at) <= last && dayNum_(o.end_at || o.start_at) >= first);
  const cnt = {}; table_('OrderItems').rows.forEach(i => { cnt[i.wo_no] = (cnt[i.wo_no] || 0) + 1; });
  return {
    month: month,
    orders: rows.map(o => {
      const x = orderOut_(o, Array(cnt[o.wo_no] || 0).fill({}), false);
      x.canOpen = canView_(user, o);
      return x;
    })
  };
}
/** รายละเอียดวัน: งานในวันนั้น + เวลาที่พนักงาน/ยานพาหนะไม่ว่าง */
function dayDetail_(user, p) {
  const day = normDate_(p.date);
  if (!day) throw new Error('วันที่ไม่ถูกต้อง');
  const d0 = ms_(day + ' 00:00'), d1 = d0 + 86400000;
  const orders = table_('Orders').rows.filter(o => BUSY_ST.concat([ST.CLOSED]).indexOf(o.status) >= 0 && ms_(o.start_at) < d1 && ms_(endOf_(o)) > d0);
  const clip = o => {
    const a = Math.max(ms_(o.start_at), d0), b = Math.min(ms_(endOf_(o)), d1);
    const f = t => Utilities.formatDate(new Date(t), TZ, 'HH:mm');
    return f(a) + '–' + (b >= d1 ? '24:00' : f(b));
  };
  const staff = table_('Staff').rows.filter(s => String(s.active).toUpperCase() !== 'FALSE');
  const vehicles = table_('Vehicles').rows.filter(v => String(v.active).toUpperCase() !== 'FALSE');
  const busyP = {}, busyV = {};
  orders.forEach(o => {
    const slot = { wo_no: o.wo_no, time: clip(o), title: o.title, status: o.status, approved: CAL_ST.indexOf(o.status) >= 0 };
    peopleOf_(o).forEach(k => { (busyP[k] = busyP[k] || []).push(slot); });
    parseJson_(o.vehicles, []).forEach(v => { const k = plateKey_(v.plate); (busyV[k] = busyV[k] || []).push(slot); });
  });
  return {
    date: day,
    orders: orders.filter(o => CAL_ST.indexOf(o.status) >= 0).map(o => { const x = orderOut_(o, [], false); x.time = clip(o); x.canOpen = canView_(user, o); return x; }),
    staff: staff.map(s => ({ staff_id: s.staff_id, name: s.name, nickname: s.nickname, position: s.position, busy: busyP[s.staff_id] || [] })),
    vehicles: vehicles.map(v => ({ plate: v.plate, type: v.type, busy: busyV[plateKey_(v.plate)] || [] }))
  };
}
function plateKey_(s) { return String(s || '').replace(/[\s.]/g, '').toLowerCase(); }
/** คนในใบงาน = ผู้ควบคุมงาน + ผู้ปฏิบัติงาน (คนนอกใช้ชื่อเป็นกุญแจ) */
function peopleOf_(o) {
  const set = {};
  if (o.supervisor_id) set[o.supervisor_id] = 1;
  parseJson_(o.workers, []).forEach(w => { set[w.id ? w.id : 'X:' + nameKey_(w.name)] = 1; });
  return Object.keys(set);
}
/** ตรวจช่วงเวลาซ้อน: คืนรายการใบที่คน/รถซ้อนเวลากับช่วงที่กำหนด */
/** เวลาสิ้นสุดที่ใช้ตรวจเวลาซ้อน: เวลาสิ้นสุดที่ระบุไว้ (ถ้ามี) ไม่อย่างนั้นถือว่าติดงานถึงสิ้นวันที่เริ่มงาน
    (เวลาสิ้นสุดจริง = เวลาที่ผู้ปฏิบัติงานกดบันทึกปิดงาน) */
function endOf_(o) { return o.end_at || String(o.start_at || '').slice(0, 10) + ' 23:59'; }
/** วันที่/เวลาสำหรับแสดงผล: dd/mm/yyyy (พ.ศ.) และ dd/mm/yyyy hh.mm */
function thD_(s) { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/); return m ? m[3] + '/' + m[2] + '/' + (+m[1] + 543) + (m[4] ? ' ' + m[4] + '.' + m[5] : '') : String(s || ''); }
function overlaps_(startAt, endAt, excludeWo) {
  const a = ms_(startAt), b = ms_(endAt || endOf_({ start_at: startAt })), ex = [].concat(excludeWo || []);
  return table_('Orders').rows.filter(o => ex.indexOf(o.wo_no) < 0 && BUSY_ST.indexOf(o.status) >= 0 && ms_(o.start_at) < b && a < ms_(endOf_(o)));
}
function availability_(user, p) {
  const s = normDT_(p.start_at), e = normDT_(p.end_at) || endOf_({ start_at: s });
  if (!s || ms_(e) <= ms_(s)) return { people: {}, vehicles: {} };
  const people = {}, vehicles = {};
  overlaps_(s, e, p.wo_no || '').forEach(o => {
    const info = { wo_no: o.wo_no, title: o.title, supervisor_id: o.supervisor_id, supervisor_name: o.supervisor_name,
      time: thD_(o.start_at) + ' – ' + (o.end_at ? thD_(o.end_at) : 'ยังไม่ระบุเวลาสิ้นสุด'), status: o.status };
    peopleOf_(o).forEach(k => { (people[k] = people[k] || []).push(info); });
    parseJson_(o.vehicles, []).forEach(v => { const k = plateKey_(v.plate); (vehicles[k] = vehicles[k] || []).push(info); });
  });
  return { people: people, vehicles: vehicles };
}

// ===================== ใบสั่งงาน: เปิด / แก้ไข =====================
/** เลขที่ใบสั่งงาน: WO-ปปดดวว-ลำดับของวัน  เช่น WO-691201-003 = ใบที่ 3 ที่เปิดวันที่ 1 ธ.ค. 2569 */
function newWoNo_() {
  const d = new Date();
  const be = (+Utilities.formatDate(d, TZ, 'yyyy') + 543) % 100;
  const prefix = 'WO-' + String(be).padStart(2, '0') + Utilities.formatDate(d, TZ, 'MMdd') + '-';
  let max = 0;
  table_('Orders').rows.forEach(o => { if (o.wo_no.indexOf(prefix) === 0) max = Math.max(max, +o.wo_no.slice(prefix.length) || 0); });
  return prefix + String(max + 1).padStart(3, '0');
}
/** ทีมจากฟอร์มใบสั่งงาน: ผู้ควบคุมงาน + ผู้ปฏิบัติงาน (ในสังกัด id / คนนอก ext:true ชื่อ+หน่วยงาน) + ยานพาหนะ (ตัดรายการซ้ำ) */
function parseTeam_(p, staff) {
  const sup = staff.find(s => s.staff_id === String(p.supervisor_id || ''));
  if (!sup) throw new Error('กรุณาเลือกผู้ควบคุมงาน');
  const workers = [], seen = {};
  (p.workers || []).forEach(w => {
    if (w.ext) {
      const nm = clean_(w.name); if (!nm) return;
      const k = 'X:' + nameKey_(nm); if (seen[k]) return; seen[k] = 1;
      workers.push({ ext: true, name: nm, dept: clean_(w.dept) });
    } else {
      const s = staff.find(x => x.staff_id === String(w.id)); if (!s || seen[s.staff_id] || s.staff_id === sup.staff_id) return;
      seen[s.staff_id] = 1; workers.push({ id: s.staff_id, name: s.name, position: s.position });
    }
  });
  const vehicles = [], vseen = {};
  (p.vehicles || []).forEach(v => {
    const plate = clean_(v.plate); if (!plate || vseen[plateKey_(plate)]) return; vseen[plateKey_(plate)] = 1;
    vehicles.push({ plate: plate, ext: !!v.ext, note: clean_(v.note) });
  });
  return { sup: sup, workers: workers, vehicles: vehicles };
}
/** ใบที่เวลาซ้อนกับทีมนี้ (ใบที่ยังไม่ปิดงานถือว่าติดงานถึงสิ้นวันที่เริ่มงาน)
 *  people = ใบที่มีคนซ้ำ (names) พร้อมรถที่ซ้ำในใบเดียวกัน (cars: ทีมเดิมใช้รถคันเดิม ยืนยันพร้อมกันได้)
 *  cars   = รถที่ใบอื่นใช้อยู่โดยไม่มีคนซ้ำกันเลย (รถอยู่กับทีมอื่น) ใช้ซ้ำไม่ได้ */
function teamConflicts_(team, startAt, endAt, exclude, staff) {
  const mine = peopleOf_({ supervisor_id: team.sup.staff_id, workers: JSON.stringify(team.workers) }), myCars = team.vehicles.map(v => plateKey_(v.plate));
  const people = [], cars = [];
  overlaps_(startAt, endAt, exclude).forEach(o => {
    const theirs = peopleOf_(o), names = mine.filter(k => theirs.indexOf(k) >= 0).map(k => personName_(k, staff, team.workers));
    const plates = parseJson_(o.vehicles, []).map(v => myCars.indexOf(plateKey_(v.plate))).filter(i => i >= 0).map(i => team.vehicles[i].plate);
    if (!names.length && !plates.length) return;
    const time = thD_(o.start_at) + ' – ' + (o.end_at ? thD_(o.end_at) : 'ยังไม่ปิดงาน (ถึงสิ้นวัน)');
    (names.length ? people : cars).push({ wo_no: o.wo_no, title: o.title, status: o.status, time: time, supervisor_name: o.supervisor_name, names: names, cars: plates,
      when: ' (' + o.title + ') เวลา ' + time + ' ผู้ควบคุมงาน ' + o.supervisor_name });
  });
  return { people: people, cars: cars };
}
function carErr_(cars) {
  return 'ไม่สามารถใช้ยานพาหนะได้ เนื่องจากทีมอื่นใช้งานในช่วงเวลาเดียวกัน:\n• ' + cars.map(c => c.cars.map(x => x + ' ใช้งาน ' + c.wo_no + c.when).join('\n• ')).join('\n• ')
    + '\n(เลือกรถคันอื่น เปลี่ยนเวลาเริ่มงาน หรือปิดงานใบเดิมก่อน)';
}
/** ก่อนบันทึกใบสั่งงาน: หน้าเว็บใช้ถามยืนยันว่าจะจ่ายงานให้คนเดิมซ้ำในช่วงเวลาเดียวกันหรือไม่ */
function overlapCheck_(user, p) {
  const s = normDT_(p.start_at);
  if (!s) throw new Error('กรุณาระบุวัน-เวลาเริ่มปฏิบัติงาน');
  const staff = table_('Staff').rows, c = teamConflicts_(parseTeam_(p, staff), s, normDT_(p.end_at), [p.wo_no || ''].concat(p.take_over || []).map(String), staff);
  if (c.cars.length) throw new Error(carErr_(c.cars));
  return { people: c.people };
}
function saveOrder_(user, p) {
  // 2026-12-25.9 สังกัดอื่น: เปิดใบได้ถึงขั้นนำเข้าข้อมูล/ใบสั่งย่อย ผู้อนุมัติเป็นผู้กำหนดทีมและวันเวลา
  // วันเริ่ม/กำหนดเสร็จเป็นค่าชั่วคราว (วันถัดไป) ; แก้ไขใบเดิมที่ถูกส่งกลับ = คงทีมและวันเวลาเดิม ค่าที่ส่งมาจากหน้าเว็บไม่ถูกใช้
  const intake = !canAssign_(user), prev = intake && p.wo_no ? findOrder_(p.wo_no) : null;
  if (intake) {
    const nx = dayStr_(dayNum_(todayStr_()) + 1);
    p = Object.assign({}, p, { start_at: prev ? prev.start_at : nx + ' 08:30', end_at: prev ? prev.end_at : '', due_req: prev ? prev.due_req : nx + ' ' + DUE_TIME, take_over: [], allow_overlap: [] });
  }
  const title = clean_(p.title);
  // ข้อมูลผู้ใช้ไฟฟ้า (แทนช่องรายละเอียดงาน): CA และ/หรือ PEA No. + ประเภทมิเตอร์
  // p.multi: กรอกหลายหมายเลข (เว้นวรรค) → ใบสั่งย่อยหนึ่งรายการต่อหนึ่งหมายเลข ข้อมูลผู้ใช้ไฟของแต่ละรายการอยู่ที่ใบสั่งย่อย
  const cust = { cust_ca: clean_(p.cust_ca), cust_name: clean_(p.cust_name), cust_addr: clean_(p.cust_addr), cust_pea: p.multi ? clean_(p.cust_pea) : peaNo_(p.cust_pea), meter_type: METER_TYPES[p.meter_type] ? p.meter_type : '' };
  let detail = String(p.detail || '').trim();
  if (cust.cust_ca || cust.cust_pea || !detail) {
    if (!cust.cust_ca && !cust.cust_pea) throw new Error('กรุณากรอกหมายเลขผู้ใช้ไฟฟ้า (CA) หรือหมายเลขมิเตอร์ (PEA No.)');
    // ประเภทมิเตอร์เลือกตอนบันทึกผล (ตั้งแต่ 2026-12-16.4) ใบเดิมที่ระบุไว้แล้วยังเก็บไว้
    detail = ['ผู้ใช้ไฟ CA ' + (cust.cust_ca || '-'), cust.cust_name, cust.cust_addr, 'PEA No. ' + (cust.cust_pea || '-'), cust.meter_type ? 'มิเตอร์ ' + METER_TYPES[cust.meter_type] : ''].filter(Boolean).join(' · ');
  }
  const startAt = normDT_(p.start_at), endAt = normDT_(p.end_at), dueReq = normDue_(p.due_req);
  if (!title) throw new Error('กรุณากรอกชื่องาน');
  if (!startAt) throw new Error('กรุณาระบุวัน-เวลาเริ่มปฏิบัติงาน');
  if (endAt && ms_(endAt) <= ms_(startAt)) throw new Error('เวลาสิ้นสุดต้องหลังเวลาเริ่ม');
  if (!dueReq) throw new Error('กรุณาระบุกำหนดการแล้วเสร็จ');
  if (dayNum_(dueReq) < dayNum_(startAt)) throw new Error('กำหนดแล้วเสร็จต้องไม่ก่อนวันเริ่มงาน');
  if (dueReq.length > 10 && ms_(dueReq) <= ms_(startAt)) throw new Error('เวลากำหนดแล้วเสร็จต้องหลังเวลาเริ่มปฏิบัติงาน');
  if (p.sug_category === '4.12' && !clean_(p.category_other)) throw new Error('งานอื่นๆ (4.12) กรุณาระบุรายละเอียดประเภทงาน');

  const staff = table_('Staff').rows, team = !intake ? parseTeam_(p, staff) : { sup: { staff_id: prev ? prev.supervisor_id : '', name: prev ? prev.supervisor_name : '' }, workers: prev ? parseJson_(prev.workers, []) : [], vehicles: prev ? parseJson_(prev.vehicles, []) : [] }, sup = team.sup, workers = team.workers, vehicles = team.vehicles;
  const itemType = ITEM_TYPES[p.item_type] ? p.item_type : 'NONE';
  const peas = itemType === 'NONE' ? [] : splitPea_(p.pea_list);
  const qty = itemType === 'NONE' ? '' : Math.max(parseInt(p.item_qty, 10) || 0, peas.length);
  if (itemType !== 'NONE' && !qty) throw new Error('กรุณาระบุจำนวนเครื่อง หรือหมายเลข PEA อย่างน้อย 1 รายการ');
  const custMap = itemCustMap_(p.items_cust);

  ensureCols_('Orders', SHEETS.Orders); ensureCols_('OrderItems', SHEETS.OrderItems);
  return withLock_(() => once_(user, p, () => {
    MEMO_ = {};
    const existing = p.wo_no ? findOrder_(p.wo_no) : null;
    if (existing) {
      if (!canEditOrder_(user, existing)) throw new Error('คุณไม่มีสิทธิ์แก้ไขใบสั่งงานนี้ (ผู้ปฏิบัติงานกด "ขอแก้ไขใบสั่งงาน" ให้ผู้อนุมัติแก้ไขให้)');
    }
    // ตรวจเวลาซ้อน: คนซ้ำจ่ายงานได้เมื่อผู้จ่ายงานยืนยันจากป๊อบอัพแล้ว (allow_overlap = เลขที่ใบที่ยืนยัน, ตั้งแต่ 2026-12-22.5) ; รถที่ทีมอื่นใช้อยู่ยังใช้ซ้ำไม่ได้
    // ใบเดิมของผู้ใช้ไฟรายเดียวกันที่ทีมนี้รับไปทำแทน (take_over) ไม่นับว่าซ้อน เพราะจะปิด/โอนงานหลังบันทึก
    const takeOver = existing ? [] : [].concat(p.take_over || []).map(String);
    const conf = intake ? { people: [], cars: [] } : teamConflicts_(team, startAt, endAt, (existing ? [existing.wo_no] : []).concat(takeOver), staff);
    const okWo = [].concat(p.allow_overlap || []).map(String);
    const block = conf.people.filter(c => okWo.indexOf(c.wo_no) < 0), dupNote = conf.people.length ? 'ยืนยันจ่ายงานซ้ำช่วงเวลาเดียวกัน: ' + conf.people.map(c => c.names.join(', ') + ' (' + c.wo_no + ')').join(' · ') : '';
    if (block.length || conf.cars.length) throw new Error((block.length ? 'ผู้ควบคุมงาน/ผู้ปฏิบัติงานติดงานในช่วงเวลาเดียวกัน ต้องยืนยันการจ่ายงานซ้ำก่อน:\n• ' + block.map(c => c.names.map(n => n + ' ติดงาน ' + c.wo_no + c.when).join('\n• ')).join('\n• ') : '')
      + (block.length && conf.cars.length ? '\n' : '') + (conf.cars.length ? carErr_(conf.cars) : ''));

    const rec = {
      title: title, detail: detail, cust_ca: cust.cust_ca, cust_name: cust.cust_name, cust_addr: cust.cust_addr, cust_pea: cust.cust_pea, meter_type: cust.meter_type,
      start_at: startAt, end_at: endAt, due_req: dueReq,
      supervisor_id: sup.staff_id, supervisor_name: sup.name,
      workers: JSON.stringify(workers), vehicles: JSON.stringify(vehicles),
      sug_category: CATEGORIES.some(c => c.code === p.sug_category) ? p.sug_category : '',
      category_other: clean_(p.category_other),
      item_type: itemType, item_qty: qty, status: ST.PENDING, updated_at: now_(),
      // 2026-12-19.4: รายละเอียดงานที่สั่ง (ใช้ร่วมกันทุกใบสั่งย่อย) + หมายเหตุ
      job_detail: String(p.job_detail || '').trim().slice(0, 2000), note: String(p.note || '').trim().slice(0, 1000)
    };
    let wo;
    if (existing) {
      wo = existing.wo_no;
      const keep = [ST.APPROVED, ST.REWORK].indexOf(existing.status) >= 0;   // ผู้อนุมัติแก้ไขใบที่อนุมัติแล้ว: คงสถานะเดิม
      if (keep) rec.status = existing.status;
      // ใบที่อนุมัติแล้ว: ประเภทงานที่แก้ไขใช้เป็นหมวดหมู่ของใบสั่งงานทันที (รูปแบบการบันทึกผลเปลี่ยนตาม เช่น 4.5 ตรวจสอบมิเตอร์)
      if (keep && rec.sug_category) rec.category = rec.sug_category;
      // กำหนดแล้วเสร็จที่ใช้คิดความล่าช้าคือ due_date (ตั้งตอนอนุมัติ) → ต้องเปลี่ยนตามกำหนดการที่แก้ไข (ตั้งแต่ 2026-12-22.7)
      let dueNote = '';
      if (keep) {
        rec.due_date = PRIORITY[existing.priority] ? dueFor_(startAt, existing.priority, dueReq) : dueReq;
        if (rec.due_date !== existing.due_date) dueNote = 'กำหนดเสร็จ ' + (existing.due_date || '-') + ' → ' + rec.due_date;
      }
      if (existing.edit_req !== undefined) rec.edit_req = '';
      update_('Orders', existing._row, rec);
      // ใบสั่งย่อย: คงรายการเดิม (และผลที่บันทึกแล้ว) ที่ยังอยู่ในฟอร์ม ลบที่เอาออก เพิ่มที่เพิ่มใหม่
      const gone = mergeItems_(wo, itemType, peas, user, custMap);
      event_(wo, existing.status === ST.RETURNED ? 'RESUBMIT' : 'EDIT', user, [dueNote, dupNote].filter(Boolean).join(' · '));
      const invReq = gone.length ? dropReqs_(user, wo, gone, 'ลบใบสั่งย่อยออกจากใบสั่งงาน ' + wo) : null;
      if (keep) return { wo_no: wo, invReq: invReq };
      notifyOrder_(wo, 'มีใบสั่งงานรออนุมัติ', '*');
      return { wo_no: wo, invReq: invReq };
    } else {
      wo = newWoNo_();
      append_('Orders', Object.assign(rec, {
        wo_no: wo, created_at: now_(), created_by_id: user.id, created_by_name: user.name, rework_count: '0'
      }, intake ? { open_affil: clean_(user.affil) || 'สังกัดอื่น', open_by_id: user.id } : {}));
      replaceItems_(wo, itemType, peas, user, custMap);
      event_(wo, 'CREATE', user, intake ? 'เปิดโดยสังกัด ' + (clean_(user.affil) || 'อื่น') + ' รอผู้อนุมัติมอบหมายผู้ควบคุมงาน' : dupNote);
      if (takeOver.length) {
        const cas = caList_(cust.cust_ca).concat(Object.keys(custMap).map(k => custMap[k].cust_ca)).filter(Boolean);
        takeOver.forEach(t => transferDup_(user, t, cas, peas.concat(cust.cust_pea ? [cust.cust_pea] : []), wo, sup.name));
      }
    }
    notifyOrder_(wo, intake ? 'มีใบสั่งงานจากสังกัด ' + (clean_(user.affil) || 'อื่น') + ' รอมอบหมายผู้ควบคุมงาน' : 'มีใบสั่งงานรออนุมัติ', '*');
    return { wo_no: wo };
  }));
}
/** บันทึกใบสั่งงานในคำขอเดียว (2026-12-26.4): ตรวจงานซ้ำ → ตรวจคนซ้ำ → บันทึก → อนุมัติ (ถ้าเลือก) → ส่งใบกลับ (เดิมหน้าเว็บถามทีละรอบ 3-6 รอบ)
 *  ต้องถามผู้ใช้ก่อน = {need: 'dup'|'overlap', …} ยังไม่บันทึก ; ยืนยันแล้วส่งมาใหม่พร้อม dup_ok / allow_overlap */
function saveFlow_(user, p) {
  return once_(user, p, () => {
    const full = canAssign_(user), q = Object.assign({}, p, { _rid: p._rid ? p._rid + '-s' : '' }), okWo = [].concat(p.allow_overlap || []).map(String); delete q.ap;
    const saved = q._rid && CacheService.getScriptCache().get('RID_' + user.id + '_' + q._rid);   // บันทึกไปแล้วแต่ยังไม่จบ: ทำต่อ ไม่ตรวจซ้ำกับใบของตัวเอง
    if (!saved) {
      if (!p.wo_no && !p.dup_ok) { const d = dupCheck_(user, p).dups; if (d.length) return { need: 'dup', dups: d }; }
      if (full) { const c = overlapCheck_(user, p).people; if (c.some(x => okWo.indexOf(x.wo_no) < 0)) return { need: 'overlap', people: c }; }
    }
    const out = Object.assign({}, saveOrder_(user, q)), ap = p.ap;
    if (ap) {
      try {
        const c = approvalCheck_(user, { wo_no: out.wo_no, priority: ap.priority }).conflicts.filter(x => okWo.indexOf(x.wo_no) < 0);
        if (c.length) out.conflicts = c;
        else { out.ap = approveOrder_(user, Object.assign({}, ap, { wo_no: out.wo_no })); if (out.ap.merged_into) out.wo_no = out.ap.merged_into; }
      } catch (e) { out.apErr = String(e && e.message || e); }
    }
    return out;
  }, r => !!r.wo_no);
}
function personName_(k, staff, workers, o) {
  if (k.indexOf('X:') === 0) {
    const w = workers.find(x => x.ext && 'X:' + nameKey_(x.name) === k);
    return w ? w.name : k.slice(2);
  }
  const s = staff.find(x => x.staff_id === k);
  return s ? s.name : k;
}
function splitPea_(s) {
  const out = [], seen = {};
  String(s || '').split(/[\n,;\t]+/).map(x => x.trim().replace(/\s+/g, '')).filter(Boolean).forEach(x => {
    const k = x.toUpperCase(); if (!seen[k]) { seen[k] = 1; out.push(x); }
  });
  return out;
}
/** ข้อมูลผู้ใช้ไฟของใบสั่งย่อย: จากหน้าเว็บ (items_cust) หรือค้นจากไฟล์ข้อมูลผู้ใช้ไฟฟ้าตามหมายเลข PEA */
function itemCustMap_(list) {
  const m = {};
  (Array.isArray(list) ? list : []).forEach(x => {
    const k = custKey_(x && x.pea); if (!k) return;
    m[k] = { cust_ca: clean_(x.ca), cust_name: clean_(x.name), cust_addr: clean_(x.addr) };
    // 2026-12-21.2 นำเข้าจากไฟล์ใบงานตรวจสอบมิเตอร์ (WorklistCheckMeter): พิกัดจุดติดตั้ง + เลขที่ใบงาน (REQ_NO) + รายละเอียด
    const lat = llNum_(x.lat, 90), lng = llNum_(x.lng, 180);
    if (lat !== '' && lng !== '') { m[k].cust_lat = lat; m[k].cust_lng = lng; }
    if (x.mru) m[k].cust_mru = clean_(x.mru).slice(0, 20);
    if (x.req || x.rnote) { m[k].req_no = clean_(x.req).slice(0, 40); m[k].req_date = normDate_(x.jdate) || ''; m[k].req_note = String(x.rnote || '').trim().slice(0, 500); }
    if (x.inote) m[k].result_note = clean_(x.inote).slice(0, 300);   // 2026-12-25.1 สาเหตุที่กา x ในรายงาน PTC_REP06 → ช่องหมายเหตุ
  });
  return m;
}
/** เติมช่องที่ว่างของใบสั่งย่อยจากฐานข้อมูลผู้ใช้ไฟ r = [ca, name, addr, pea, mru] ; สายใช้เฉพาะเมื่อเป็นผู้ใช้ไฟรายเดียวกัน (CA ตรงกัน) */
function custFill_(i, r) {
  const has = f => !!String(i[f] || '').trim(), hadCa = has('cust_ca');
  if (!hadCa) { i.cust_ca = r[0]; if (!has('cust_name')) i.cust_name = r[1]; if (!has('cust_addr')) i.cust_addr = r[2]; }
  if (!has('cust_mru') && r[4] && custKey_(i.cust_ca) === custKey_(r[0])) i.cust_mru = r[4];
  return i;
}
function itemCust_(pea, map) {
  const k = custKey_(pea);
  const own = map && map[k] && (map[k].cust_ca || map[k].cust_name || map[k].req_note) ? Object.assign({}, map[k]) : null;
  // 2026-12-21.4: ไม่มี CA (เช่น นำเข้าจากไฟล์ใบงานตรวจสอบมิเตอร์) → ค้น CA จากไฟล์ข้อมูลผู้ใช้ไฟฟ้าตามหมายเลข PEA
  if (own && own.cust_ca && own.cust_mru) return own;
  try {
    const r = custLookup_([k], []).pea[k];
    if (r) return custFill_(own || { cust_ca: '', cust_name: '', cust_addr: '' }, r);
  } catch (e) {}
  return own || { cust_ca: '', cust_name: '', cust_addr: '' };
}
function replaceItems_(wo, itemType, peas, user, custMap) {
  const t = table_('OrderItems');
  t.rows.filter(i => i.wo_no === wo).map(i => i._row).sort((a, b) => b - a).forEach(r => deleteRow_('OrderItems', r));
  appendMany_('OrderItems', peas.map((pea, i) => Object.assign({ wo_no: wo, seq: i + 1, item_type: itemType, pea_no: pea, added_by: user.name, added_at: now_() }, itemCust_(pea, custMap))));
}
function mergeItems_(wo, itemType, peas, user, custMap) {
  const cur = table_('OrderItems').rows.filter(i => i.wo_no === wo), want = {};
  peas.forEach(x => { want[x.toUpperCase()] = 1; });
  const gone = cur.filter(i => !want[i.pea_no.toUpperCase()]);
  gone.map(i => i._row).sort((a, b) => b - a).forEach(r => deleteRow_('OrderItems', r));
  // รายการเดิมที่ยังอยู่: เติมข้อมูลที่ยังว่าง (เช่น นำเข้าไฟล์ใบงานตรวจสอบมิเตอร์ในหน้าแก้ไข → MRU พิกัด เลขที่ใบงาน)
  const FILL = ['cust_ca', 'cust_name', 'cust_addr', 'cust_lat', 'cust_lng', 'cust_mru', 'req_no', 'req_date', 'req_note', 'result_note'];
  cur.filter(i => want[i.pea_no.toUpperCase()]).forEach(i => {
    if (!(custMap && custMap[custKey_(i.pea_no)]) && String(i.cust_ca || '').trim()) return;
    const c = itemCust_(i.pea_no, custMap);   // รวม CA ที่ค้นจากไฟล์ข้อมูลผู้ใช้ไฟฟ้า
    const patch = {}; FILL.forEach(f => { if (f === 'result_note' && i.result) return; if (c[f] && !String(i[f] || '').trim()) patch[f] = c[f]; });
    if (Object.keys(patch).length) update_('OrderItems', i._row, patch);
  });
  const have = {}; cur.forEach(i => { have[i.pea_no.toUpperCase()] = 1; });
  let seq = cur.reduce((m, i) => Math.max(m, +i.seq || 0), 0);
  appendMany_('OrderItems', peas.filter(x => !have[x.toUpperCase()]).map(pea => Object.assign({ wo_no: wo, seq: ++seq, item_type: itemType, pea_no: pea, added_by: user.name, added_at: now_() }, itemCust_(pea, custMap))));
  return gone.map(i => i.pea_no);
}
/** ผู้ปฏิบัติงานขอให้ผู้อนุมัติแก้ไขใบสั่งงาน */
function requestEdit_(user, p) {
  const note = clean_(p.note);
  if (!note) throw new Error('กรุณาระบุสิ่งที่ต้องการให้แก้ไข');
  ensureCols_('Orders', SHEETS.Orders);
  return withLock_(() => {
    MEMO_ = {};
    const o = findOrder_(p.wo_no);
    if (!isSupervisor_(user, o) && !isOpener_(user, o)) throw new Error('เฉพาะผู้ควบคุมงาน/ผู้เปิดใบสั่งงาน');
    if ([ST.PENDING, ST.APPROVED, ST.REWORK].indexOf(o.status) < 0) throw new Error('ใบสั่งงานนี้ไม่อยู่ในสถานะที่ขอแก้ไขได้');
    update_('Orders', o._row, { edit_req: note + ' (' + user.name + ' ' + thD_(now_()) + ')', updated_at: now_() });
    event_(o.wo_no, 'EDIT_REQ', user, note);
    notifyOrder_(o.wo_no, (isOpener_(user, o) ? 'ผู้เปิดใบ' : 'ผู้ปฏิบัติงาน') + 'ขอแก้ไขใบสั่งงาน: ' + note, o.approver_id || '*');
    return true;
  });
}
/** ผู้ปฏิบัติงานเพิ่มหมายเลข PEA ภายหลัง (ระหว่างปฏิบัติงาน) */
// ===================== ใบสั่งงานซ้ำ: ผู้ใช้ไฟรายเดียวกัน (CA) วันเดียวกัน =====================
const OPEN_ST = [ST.PENDING, ST.RETURNED, ST.APPROVED, ST.REWORK];
function caList_(s) { return String(s || '').split(/[\s,;]+/).map(custKey_).filter(Boolean); }
/** ใบสั่งงานวันเดียวกันที่มีผู้ใช้ไฟ CA ตรงกัน (ทั้ง CA ของใบ และ CA ของใบสั่งย่อย) */
function dupOrders_(cas, startAt, excludeWo, anyDay) {
  const keys = {}; cas.map(custKey_).filter(Boolean).forEach(k => { keys[k] = 1; });
  const day = String(startAt || '').slice(0, 10), out = [];
  if ((!day && !anyDay) || !Object.keys(keys).length) return out;
  const items = table_('OrderItems').rows;
  table_('Orders').rows.forEach(o => {
    if (o.wo_no === excludeWo || o.status === ST.CANCELLED || (anyDay ? o.status === ST.CLOSED : String(o.start_at || '').slice(0, 10) !== day)) return;
    const its = items.filter(i => i.wo_no === o.wo_no), hit = its.filter(i => keys[custKey_(i.cust_ca)]);
    const orderHit = caList_(o.cust_ca).some(k => keys[k]);
    if (!orderHit && !hit.length) return;
    out.push({ wo_no: o.wo_no, title: o.title, status: o.status, statusLabel: ST_LABEL[o.status] || o.status, start_at: o.start_at,
      supervisor_id: o.supervisor_id, supervisor_name: o.supervisor_name, cust_name: o.cust_name,
      matches: hit.length ? hit.map(i => ({ ca: i.cust_ca, name: i.cust_name, pea: i.pea_no, done: !!i.result }))
        : [{ ca: o.cust_ca, name: o.cust_name, pea: o.cust_pea, done: !!o.ins_result }],
      open: OPEN_ST.indexOf(o.status) >= 0,
      whole: its.length ? hit.length === its.length : true });
  });
  return out;
}
function llNum_(v, lim) { const n = parseFloat(v); return isFinite(n) && n !== 0 && Math.abs(n) <= lim ? String(Math.round(n * 1e7) / 1e7) : ''; }
/** ไฟล์ใบงานตรวจสอบมิเตอร์: เลขที่ใบงาน (REQ_NO) ที่เปิดใบสั่งงานแล้ว และ PEA ที่อยู่ในใบสั่งงานที่ยังไม่ปิด */
function worklistCheck_(user, p) {
  const reqs = {}, peas = {};
  [].concat(p.reqs || []).forEach(r => { const k = String(r || '').trim().toUpperCase(); if (k) reqs[k] = 1; });
  [].concat(p.peas || []).forEach(x => { const k = custKey_(x); if (k) peas[k] = 1; });
  // 2026-12-25.1 รายงานมิเตอร์รหัสผิดปกติ (PTC_REP06) ไม่มีเลขที่ใบงาน: ตรวจจาก PEA + วันที่พบเหตุ (อยู่ใน req_note)
  const reps = {}; [].concat(p.reps || []).forEach(x => { const k = custKey_(x && x.pea), d = normDate_(x && x.date); if (k && d) reps[k + '|' + d] = 1; });
  const orders = {}; table_('Orders').rows.forEach(o => { orders[o.wo_no] = o; });
  const out = { reqs: {}, peas: {}, reps: {} };
  table_('OrderItems').rows.forEach(i => {
    const o = orders[i.wo_no]; if (!o || o.status === ST.CANCELLED) return;
    const info = { wo_no: o.wo_no, status: o.status, title: o.title, done: !!i.result };
    const rk = String(i.req_no || '').trim().toUpperCase();
    if (rk && reqs[rk] && !out.reqs[rk]) out.reqs[rk] = info;
    const pk = custKey_(i.pea_no), rd = String(i.req_note || '').match(/พบเหตุ (\d{2})\/(\d{2})\/(\d{4})/), dk = rd ? pk + '|' + (rd[3] - 543) + '-' + rd[2] + '-' + rd[1] : '';
    if (dk && reps[dk] && !out.reps[dk]) out.reps[dk] = info;
    if (pk && peas[pk] && !i.result && OPEN_ST.indexOf(o.status) >= 0 && !out.peas[pk]) out.peas[pk] = info;
  });
  return out;
}
function dupCheck_(user, p) {
  // สังกัดอื่นยังไม่รู้วันปฏิบัติงาน: เตือนทุกใบที่ยังไม่ปิดของผู้ใช้ไฟรายเดียวกัน
  return { dups: dupOrders_(caList_(p.cust_ca).concat((p.items_cust || []).map(x => x && x.ca)), normDT_(p.start_at), String(p.wo_no || ''), !canAssign_(user)) };
}
/** เลือก "เพิ่มใบสั่งให้คนก่อนหน้า": เพิ่มหมายเลข PEA ของงานใหม่เป็นใบสั่งย่อยในใบเดิม (ไม่เปิดใบใหม่) */
function mergeDup_(user, p) {
  return withLock_(() => {
    MEMO_ = {};
    const o = findOrder_(p.wo_no);
    if (OPEN_ST.indexOf(o.status) < 0) throw new Error('ใบสั่งงาน ' + o.wo_no + ' ส่งปิดงาน/ปิดงานแล้ว เพิ่มงานไม่ได้');
    ensureCols_('OrderItems', SHEETS.OrderItems);
    const custMap = itemCustMap_(p.items_cust);
    const cur = table_('OrderItems').rows.filter(i => i.wo_no === o.wo_no);
    const have = {}; cur.forEach(i => { have[custKey_(i.pea_no)] = 1; });
    let want = splitPea_(p.pea_list).map(peaNo_).filter(Boolean);
    if (!cur.length && o.cust_pea && want.some(x => custKey_(x) !== custKey_(o.cust_pea)))   // ใบเดิมไม่มีใบสั่งย่อย: ใส่หมายเลขเดิมเป็นใบสั่งย่อยด้วย
      want = [o.cust_pea].concat(want);
    const add = []; want.forEach(x => { const k = custKey_(x); if (k && !have[k]) { have[k] = 1; add.push(x); } });
    let seq = cur.reduce((m, i) => Math.max(m, +i.seq || 0), 0);
    const type = o.item_type && o.item_type !== 'NONE' ? o.item_type : 'METER';
    const own = { cust_ca: o.cust_ca, cust_name: o.cust_name, cust_addr: o.cust_addr };
    appendMany_('OrderItems', add.map(x => Object.assign({ wo_no: o.wo_no, seq: ++seq, item_type: type, pea_no: x, added_by: user.name, added_at: now_() },
      custKey_(x) === custKey_(o.cust_pea) && !cur.length ? own : itemCust_(x, custMap))));
    const patch = { updated_at: now_(), detail: [o.detail, 'งานเพิ่ม (' + user.name + '): ' + clean_(p.title)].filter(Boolean).join(' · ') };
    if (add.length) { patch.item_type = type; patch.item_qty = Math.max(parseInt(o.item_qty, 10) || 0, cur.length + add.length); }
    update_('Orders', o._row, patch);
    event_(o.wo_no, 'MERGE', user, 'เพิ่มงานซ้ำผู้ใช้ไฟรายเดียวกัน: ' + clean_(p.title) + (add.length ? ' (+' + add.length + ' หมายเลข)' : ''));
    notifyOrder_(o.wo_no, 'มีงานเพิ่มในใบสั่งงาน', null, o.supervisor_id);
    return { wo_no: o.wo_no, added: add.length };
  });
}
/** เลือก "ให้ทีมปัจจุบันดำเนินการ": ใบเดิมเอาหมายเลขของผู้ใช้ไฟรายนั้นออก ถ้าไม่เหลืองานแล้ว ปิดใบเดิม พร้อมบันทึกว่าใครรับไปทำ */
function transferDup_(user, wo, cas, peas, newWo, newSup) {
  const o = findOrder_(wo);
  if (!o || OPEN_ST.indexOf(o.status) < 0) return;
  const d = dupOrders_(cas, o.start_at, '').find(x => x.wo_no === wo); if (!d) return;
  const pk = {}; peas.forEach(x => { pk[custKey_(x)] = 1; }); const ck = {}; cas.forEach(x => { ck[custKey_(x)] = 1; });
  const its = table_('OrderItems').rows.filter(i => i.wo_no === wo);
  const move = its.filter(i => !i.result && (ck[custKey_(i.cust_ca)] || pk[custKey_(i.pea_no)]));
  move.map(i => i._row).sort((a, b) => b - a).forEach(r => deleteRow_('OrderItems', r));
  const left = its.length - move.length, who = newSup + ' (ใบสั่งงาน ' + newWo + ')';
  const list = move.map(i => i.pea_no).join(', ');
  if (left === 0 && (d.whole || move.length)) {
    const t = now_();
    update_('Orders', o._row, { status: ST.CLOSED, end_at: t, closed_at: t, closed_by: user.name, updated_at: t,
      result_detail: [o.result_detail, 'ไม่ได้ดำเนินการ: งานซ้ำผู้ใช้ไฟรายเดียวกัน ' + who + ' รับใบสั่งไปดำเนินการแล้ว' + (list ? ' (PEA ' + list + ')' : '')].filter(Boolean).join('\n') });
    event_(wo, 'TRANSFER', user, 'โอนงานให้ ' + who + ' และปิดใบสั่งงาน');
    notifyOrder_(wo, 'ใบสั่งงานถูกโอนให้ทีมอื่นดำเนินการ', null, o.supervisor_id);
  } else if (move.length) {
    update_('Orders', o._row, { updated_at: now_(), detail: [o.detail, 'โอน PEA ' + list + ' ให้ ' + who + ' รับไปดำเนินการแล้ว'].filter(Boolean).join(' · ') });
    event_(wo, 'TRANSFER', user, 'โอน PEA ' + list + ' ให้ ' + who + ' รับไปดำเนินการแล้ว');
  }
}
function addItems_(user, p) {
  return withLock_(() => {
    const o = findOrder_(p.wo_no);
    if (!(isSupervisor_(user, o) || canApprove_(user, o))) throw new Error('ไม่มีสิทธิ์');
    if ([ST.CLOSED, ST.CANCELLED].indexOf(o.status) >= 0) throw new Error('ใบสั่งงานปิดแล้ว');
    const cur = table_('OrderItems').rows.filter(i => i.wo_no === o.wo_no);
    const have = {}; cur.forEach(i => { have[i.pea_no.toUpperCase()] = 1; });
    const add = splitPea_(p.pea_list).filter(x => !have[x.toUpperCase()]);
    let seq = cur.reduce((m, i) => Math.max(m, +i.seq || 0), 0);
    const type = o.item_type && o.item_type !== 'NONE' ? o.item_type : (ITEM_TYPES[p.item_type] ? p.item_type : 'OTHER');
    ensureCols_('OrderItems', SHEETS.OrderItems);
    appendMany_('OrderItems', add.map(x => Object.assign({ wo_no: o.wo_no, seq: ++seq, item_type: type, pea_no: x, added_by: user.name, added_at: now_() }, itemCust_(x, null))));
    const total = cur.length + add.length;
    const patch = { updated_at: now_() };
    if (!o.item_type || o.item_type === 'NONE') patch.item_type = type;
    if ((parseInt(o.item_qty, 10) || 0) < total) patch.item_qty = total;
    update_('Orders', o._row, patch);
    if (add.length) event_(o.wo_no, 'ADD_ITEMS', user, add.length + ' รายการ');
    return { added: add.length, skipped: splitPea_(p.pea_list).length - add.length };
  });
}
function removeItem_(user, p) {
  return withLock_(() => {
    const o = findOrder_(p.wo_no);
    if (!(isSupervisor_(user, o) || canApprove_(user, o))) throw new Error('ไม่มีสิทธิ์');
    if ([ST.SUBMITTED, ST.CLOSED, ST.CANCELLED].indexOf(o.status) >= 0) throw new Error('แก้ไขรายการไม่ได้ในสถานะนี้');
    const it = table_('OrderItems').rows.find(i => i.wo_no === o.wo_no && i.pea_no === p.pea_no);
    if (!it) return { invReq: null };
    needNotFwd_(it);
    deleteRow_('OrderItems', it._row);
    return { invReq: dropReqs_(user, o.wo_no, [it.pea_no], 'ลบใบสั่งย่อยออกจากใบสั่งงาน ' + o.wo_no) };
  });
}
function cancelOrder_(user, p) {
  return withLock_(() => {
    const o = findOrder_(p.wo_no);
    const ok = ([ST.PENDING, ST.RETURNED].indexOf(o.status) >= 0 && isSupervisor_(user, o)) || (isHead_(user) && [ST.CLOSED, ST.CANCELLED].indexOf(o.status) < 0);
    if (!ok) throw new Error('ยกเลิกใบสั่งงานนี้ไม่ได้');
    update_('Orders', o._row, { status: ST.CANCELLED, updated_at: now_() });
    event_(o.wo_no, 'CANCEL', user, clean_(p.note));
    // ใบส่งต่อของงานนี้ที่ยังไม่อนุมัติ ยกเลิกตามใบเดิม
    table_('Orders').rows.filter(x => x.fwd_from === o.wo_no && !x.approved_at && [ST.PENDING, ST.RETURNED].indexOf(x.status) >= 0).forEach(x => {
      update_('Orders', x._row, { status: ST.CANCELLED, updated_at: now_() });
      event_(x.wo_no, 'CANCEL', user, 'ใบสั่งงานเดิม ' + o.wo_no + ' ถูกยกเลิก');
    });
    return { invReq: dropReqs_(user, o.wo_no, null, 'ยกเลิกใบสั่งงาน ' + o.wo_no, o.cr_order_no) };
  });
}
/** 2026-12-22.6 (กติกาของ prad): ยกเลิกใบสั่งงาน/ลบใบสั่งย่อย → ยกเลิกใบเบิกที่สร้างจากผลมิเตอร์ชำรุดของงานนั้นที่ยังไม่จ่ายของ (คืนพัสดุที่จองไว้)
 *  peas = null คือทั้งใบ · ใบเบิกที่จ่ายของแล้วคงไว้และแจ้งผู้ใช้ · ใบเบิกยกเลิกไม่สำเร็จไม่ทำให้การยกเลิกใบสั่งงานล้ม */
function dropReqs_(user, wo, peas, why, crNo) {
  try {
    const r = inv_().wo.drop(woCtx_(user), { wo_no: wo, peas: peas, why: why, cr_order_no: crNo || '' });
    r.text = [r.cancelled.length ? 'ยกเลิกใบเบิกพัสดุ ' + r.cancelled.join(', ') + ' ด้วยแล้ว' : '',
      r.issued.length ? 'ใบเบิก ' + r.issued.join(', ') + ' จ่ายพัสดุไปแล้ว ถ้าต้องคืนให้กด "ยกเลิกการจ่าย" ที่หน้า ผมต.จ่ายงาน' : ''].filter(Boolean).join(' · ');
    if (r.text) event_(wo, 'INV_CANCEL', user, r.text);
    return r;
  } catch (e) {
    console.error('ยกเลิกใบเบิกตามใบสั่งงาน: ' + (e && e.stack));
    return { cancelled: [], issued: [], text: 'แต่ยกเลิกใบเบิกพัสดุไม่สำเร็จ: ' + (e.message || e) + ' กรุณายกเลิกที่หน้า ผมต.จ่ายงาน' };
  }
}
/** เก็บงานเก่าครั้งเดียวหลังอัปเดตเป็น 22.6: ใบเบิกจากมิเตอร์ชำรุดที่ยังรอจ่ายของ แต่ใบสั่งงานถูกยกเลิกหรือใบสั่งย่อยถูกลบไปแล้ว */
function sweepReqs_() {
  const P = PropertiesService.getScriptProperties();
  if (P.getProperty('REQ_SWEEP_22_6')) return;
  withLock_(() => {
    if (P.getProperty('REQ_SWEEP_22_6')) return;
    MEMO_ = {};
    const st = {}, have = {}, sys = { id: '', name: 'ระบบอัตโนมัติ' };
    table_('Orders').rows.forEach(o => { st[o.wo_no] = o.status; });
    table_('OrderItems').rows.forEach(i => { have[i.wo_no + ':' + i.pea_no] = 1; });
    inv_().wo.openDamaged().forEach(r => {
      if (!st[r.wo_no]) return;   // ไม่พบใบสั่งงาน: ไม่แตะ
      const why = st[r.wo_no] === ST.CANCELLED ? 'ใบสั่งงาน ' + r.wo_no + ' ถูกยกเลิกแล้ว'
        : r.pea && !have[r.wo_no + ':' + r.pea] ? 'ใบสั่งย่อย PEA ' + r.pea + ' ถูกลบออกจากใบสั่งงาน ' + r.wo_no + ' แล้ว' : '';
      if (!why) return;
      const d = inv_().wo.drop({ id: '', name: sys.name }, { wo_no: r.wo_no, peas: [r.pea], why: why });
      if (d.cancelled.length) event_(r.wo_no, 'INV_CANCEL', sys, 'ยกเลิกใบเบิกพัสดุ ' + d.cancelled.join(', ') + ' อัตโนมัติ');
    });
    P.setProperty('REQ_SWEEP_22_6', now_());
  });
}

/** ครั้งเดียว (2026-12-22.7): ใบที่แก้กำหนดการหลังอนุมัติก่อนอัปเดต กำหนดเสร็จยังเป็นค่าเดิมซึ่งอยู่ก่อนวันเริ่มงาน → ใช้กำหนดการที่แก้ไขล่าสุด */
function sweepDue_() {
  const P = PropertiesService.getScriptProperties();
  if (P.getProperty('DUE_SWEEP_22_7')) return;
  withLock_(() => {
    if (P.getProperty('DUE_SWEEP_22_7')) return;
    MEMO_ = {};
    table_('Orders').rows.forEach(o => {
      if ([ST.APPROVED, ST.REWORK].indexOf(o.status) < 0 || !o.due_date || !o.due_req) return;
      if (!(dayNum_(o.due_date) < dayNum_(o.start_at)) || !(dayNum_(o.due_req) >= dayNum_(o.start_at))) return;
      update_('Orders', o._row, { due_date: o.due_req, updated_at: now_() });
      event_(o.wo_no, 'EDIT', { id: '', name: 'ระบบอัตโนมัติ' }, 'ปรับกำหนดเสร็จตามกำหนดการที่แก้ไข ' + o.due_date + ' → ' + o.due_req);
    });
    P.setProperty('DUE_SWEEP_22_7', now_());
  });
}

// ===================== อนุมัติใบสั่งงาน =====================
/** ตรวจก่อนอนุมัติ: ใบที่อนุมัติแล้วซึ่งใช้คนหรือรถซ้อนเวลา → แจ้งให้แก้ใบที่ลำดับความสำคัญต่ำกว่า */
function approvalCheck_(user, p) {
  const o = findOrder_(p.wo_no);
  if (!canApprove_(user, o)) throw new Error('คุณไม่ใช่ผู้อนุมัติของใบสั่งงานนี้');
  if (o.fwd_from && !o.approved_at && o.status === ST.PENDING) {
    needFwdInTime_(o, 'อนุมัติการโอนย้ายงาน');
    if (fwdTargets_(o, p.category || o.sug_category, p.category_other || o.category_other).length) return { conflicts: [] };   // เพิ่มเข้าใบเดิมของผู้รับ ไม่มีใบใหม่ให้ซ้อนเวลา
  }
  const pr = PRIORITY[p.priority];
  const mine = peopleOf_(o), myV = parseJson_(o.vehicles, []).map(v => plateKey_(v.plate));
  const staff = table_('Staff').rows;
  const out = [];
  overlaps_(o.start_at, endOf_(o), o.wo_no).forEach(x => {
    if ([ST.APPROVED, ST.REWORK].indexOf(x.status) < 0) return;
    const theirs = peopleOf_(x);
    const who = mine.filter(k => theirs.indexOf(k) >= 0).map(k => personName_(k, staff, parseJson_(o.workers, []), x));
    const cars = parseJson_(x.vehicles, []).filter(v => myV.indexOf(plateKey_(v.plate)) >= 0).map(v => v.plate);
    if (!who.length && !cars.length) return;
    const xr = PRIORITY[x.priority] ? PRIORITY[x.priority].rank : 9;
    out.push({
      wo_no: x.wo_no, title: x.title, start_at: x.start_at, end_at: x.end_at, supervisor_name: x.supervisor_name,
      approver_name: x.approver_name, priority: x.priority, priorityLabel: PRIORITY[x.priority] ? PRIORITY[x.priority].label : '-',
      people: who, vehicles: cars,
      lower: pr ? xr > pr.rank : false,           // ใบเดิมสำคัญน้อยกว่า → ต้องแก้ใบเดิมทันที
      canSendBack: canApprove_(user, x)
    });
  });
  return { conflicts: out };
}
function dueFor_(startAt, priority, chosen) {
  const pr = PRIORITY[priority];
  const s = dayNum_(startAt);
  const maxDue = s + pr.max - 1;     // วันเริ่มงาน = วันที่ 1
  if (chosen) {
    const c = dayNum_(chosen);
    if (isNaN(c)) throw new Error('กำหนดแล้วเสร็จไม่ถูกต้อง');
    if (c < s) throw new Error('กำหนดแล้วเสร็จต้องไม่ก่อนวันเริ่มงาน');
    if (c > maxDue) throw new Error(pr.label + ' ต้องแล้วเสร็จภายใน ' + pr.max + ' วัน (ไม่เกิน ' + thD_(dayStr_(maxDue)) + ')');
    const t = normDT_(chosen);   // มีเวลา → ใช้เวลาที่เลือก ไม่มี → 16.30 น.
    if (t && ms_(t) <= ms_(startAt)) throw new Error('เวลากำหนดแล้วเสร็จต้องหลังเวลาเริ่มปฏิบัติงาน');
    return t || dayStr_(c) + ' ' + DUE_TIME;
  }
  return dayStr_(maxDue) + ' ' + DUE_TIME;
}
function approveOrder_(user, p) {
  if (!PRIORITY[p.priority]) throw new Error('กรุณากำหนดลำดับความสำคัญของงาน');
  const cat = CATEGORIES.find(c => c.code === p.category);
  if (!cat) throw new Error('กรุณากำหนดหมวดหมู่ของงาน');
  return withLock_(() => {
    MEMO_ = {};
    const o = findOrder_(p.wo_no);
    if (o.status !== ST.PENDING) throw new Error('ใบสั่งงานนี้ไม่ได้อยู่ในสถานะรออนุมัติ');
    if (!canApprove_(user, o)) throw new Error('คุณไม่ใช่ผู้อนุมัติของใบสั่งงานนี้');
    if (!o.supervisor_id) throw new Error('ใบสั่งงานนี้ยังไม่ได้มอบหมายผู้ควบคุมงาน กรุณากด "แก้ไขใบสั่งงาน" เพื่อเลือกผู้ควบคุมงาน/ผู้ปฏิบัติงาน แล้วอนุมัติ');
    const other = clean_(p.category_other || o.category_other);
    if (cat.other && !other) throw new Error('งานอื่นๆ (4.12) ต้องมีรายละเอียดประเภทงาน');
    if (o.fwd_from && !o.approved_at) {   // approved_at มีแล้ว = โอนเสร็จไปแล้ว เป็นการอนุมัติซ้ำหลังส่งกลับแก้ไข
      ensureCols_('Orders', SHEETS.Orders); ensureCols_('OrderItems', SHEETS.OrderItems);
      needFwdInTime_(o, 'อนุมัติการโอนย้ายงาน');
      const tg = fwdTargets_(o, cat.code, other), to = p.merge_to ? tg.find(x => x.wo_no === p.merge_to) : tg[0];
      if (p.merge_to && !to) throw new Error('ใบสั่งงาน ' + p.merge_to + ' เพิ่มงานไม่ได้แล้ว (อาจส่งปิดงานหรือถูกแก้ไข) กรุณาเปิดใบนี้ใหม่อีกครั้ง');
      if (to) return mergeFwd_(user, o, to, clean_(p.note));
    }
    const due = dueFor_(o.start_at, p.priority, normDue_(p.due_date));
    update_('Orders', o._row, {
      status: ST.APPROVED, priority: p.priority, category: cat.code, category_other: other, due_date: due,
      approved_at: now_(), approved_by: user.name, approver_id: user.id, approver_name: user.name,
      return_note: '', updated_at: now_()
    });
    event_(o.wo_no, 'APPROVE', user, PRIORITY[p.priority].label + ' · ' + cat.code + ' · กำหนดเสร็จ ' + due + (clean_(p.note) ? ' · ' + clean_(p.note) : ''));
    if (o.fwd_from) forwardDone_(user, o.wo_no, o.wo_no);
    notifyOrder_(o.wo_no, 'ใบสั่งงานได้รับอนุมัติแล้ว', null, o.supervisor_id);
    return { wo_no: o.wo_no, due_date: due };
  });
}
/** ส่งใบสั่งงานกลับให้ผู้ควบคุมงานแก้ไข (ก่อนอนุมัติ หรือใบที่อนุมัติแล้วแต่ต้องแก้เพราะชนกับงานสำคัญกว่า) */
function returnOrder_(user, p) {
  const note = clean_(p.note);
  if (!note) throw new Error('กรุณาระบุเหตุผล/สิ่งที่ต้องแก้ไข');
  return withLock_(() => {
    const o = findOrder_(p.wo_no);
    if ([ST.PENDING, ST.APPROVED].indexOf(o.status) < 0) throw new Error('ส่งกลับได้เฉพาะใบที่รออนุมัติหรืออนุมัติแล้ว');
    if (!canApprove_(user, o)) throw new Error('คุณไม่ใช่ผู้อนุมัติของใบสั่งงานนี้');
    update_('Orders', o._row, { status: ST.RETURNED, return_note: note, updated_at: now_() });
    event_(o.wo_no, 'RETURN', user, note);
    notifyOrder_(o.wo_no, 'ใบสั่งงานถูกส่งกลับให้แก้ไข', o.supervisor_id ? null : o.open_by_id, o.supervisor_id);
    return true;
  });
}

// ===================== บันทึกผลการปฏิบัติงาน + รูป =====================
function photoRoot_() {
  const cfg = config_();
  if (cfg.PHOTO_FOLDER_ID) { try { return DriveApp.getFolderById(cfg.PHOTO_FOLDER_ID); } catch (e) {} }
  const parents = DriveApp.getFileById(ss_().getId()).getParents();
  const base = parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
  const f = base.createFolder('รูปปฏิบัติงาน ใบสั่งงาน ผมต.');
  const r = table_('Config').rows.find(x => x.key === 'PHOTO_FOLDER_ID');
  if (r) update_('Config', r._row, { value: f.getId() }); else append_('Config', { key: 'PHOTO_FOLDER_ID', value: f.getId() });
  return f;
}
function woFolder_(wo) {
  const c = CacheService.getScriptCache(), k = 'WF_' + wo, id = c.get(k);
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const root = photoRoot_(), it = root.getFoldersByName(wo);
  const f = it.hasNext() ? it.next() : root.createFolder(wo);
  c.put(k, f.getId(), 21600);
  return f;
}
function decodeImage_(dataUrl) {
  const m = String(dataUrl || '').match(/^data:(image\/[a-z]+);base64,(.*)$/);
  if (!m) throw new Error('รูปไม่ถูกต้อง');
  return m;
}
/** เพิ่มคอลัมน์ที่ขาดในชีต (สำหรับระบบที่ติดตั้งไว้ก่อนอัปเดต) */
function ensureCols_(name, cols) {
  const h = values_(name)[0] || [];
  const add = cols.filter(c => h.indexOf(c) < 0);
  if (!add.length) return;
  const s = sh_(name), lastC = s.getRange(1, 1, 1, Math.max(s.getLastColumn(), 1)).getDisplayValues()[0].filter(x => x !== '').length;
  s.getRange(1, lastC + 1, 1, add.length).setValues([add]).setFontWeight('bold');
  bump_(name); headDrop_(name);
}
/** บันทึกผลใบสั่งย่อยทีละรายการ (หมายเลข PEA) พร้อมรูปประกอบ 1 รูป (ถ้ามี) */
function recordItem_(user, p) {
  const result = p.result === 'DONE' || p.result === 'FAIL' ? p.result : '';
  if (!result) throw new Error('กรุณาเลือกผล: ปฏิบัติงานแล้วเสร็จ / ดำเนินการไม่ได้');
  if (result === 'FAIL' && !clean_(p.note)) throw new Error('กรุณาระบุสาเหตุที่ดำเนินการไม่ได้');
  const byOrder = !!p.order;   // บันทึกผลตรวจสอบมิเตอร์ของใบสั่งงาน (ไม่มีใบสั่งย่อย)
  if (byOrder) ensureCols_('Orders', SHEETS.Orders); else ensureCols_('OrderItems', SHEETS.OrderItems);
  const o = findOrder_(p.wo_no);
  const fix = workOrFix_(user, o, p.fix && !byOrder, 'บันทึกได้เมื่อใบสั่งงานอนุมัติแล้วและยังไม่ส่งปิดงาน');   // แก้ไขใบสั่งย่อยหลังส่งงาน/ปิดงาน (2026-12-26.1)
  if (!byOrder) needNotFwd_(table_('OrderItems').rows.find(i => i.wo_no === o.wo_no && i.pea_no === String(p.pea_no)) || {});
  // หมายเหตุที่ระบบใส่ให้จากรายงาน (สาเหตุที่กา x) ไม่นับเป็นเหตุผลที่ทำไม่ได้/รายละเอียดการละเมิด ต้องพิมพ์เพิ่ม
  if (!byOrder && (result === 'FAIL' || p.inspect === 'VIOLATION') && clean_(p.note)) {
    const src = table_('OrderItems').rows.find(i => i.wo_no === o.wo_no && i.pea_no === String(p.pea_no));
    if (src && String(src.req_note || '').indexOf('สาเหตุ: ' + clean_(p.note) + ' · ') >= 0) throw new Error('หมายเหตุยังเป็นสาเหตุจากรายงานเดิม กรุณาพิมพ์เพิ่ม' + (result === 'FAIL' ? 'สาเหตุที่ดำเนินการไม่ได้' : 'รายละเอียดการละเมิดที่ตรวจพบ'));
  }
  let inspect = '', cause = '', meas = '', readings = '', newPea = '';
  const swap = !byOrder && isSwapItem_(o, table_('OrderItems').rows.find(i => i.wo_no === o.wo_no && i.pea_no === String(p.pea_no)) || {}), swapForm = swap && !isSwapPhotoOnly_(o);   // งานติดตั้ง/สับเปลี่ยนมิเตอร์
  if (result === 'DONE') {   // ใบสั่งย่อยทุกหมวด: ต้องระบุผลตรวจสอบมิเตอร์
    inspect = INSPECT[p.inspect] ? p.inspect : '';
    if (!inspect) throw new Error('กรุณาเลือกผลการตรวจสอบ: มิเตอร์ทำงานปกติ / ชำรุด / ละเมิดการใช้ไฟฟ้า');
    if (inspect === 'DAMAGED') { cause = DAMAGE_CAUSES.indexOf(p.cause) >= 0 ? p.cause : ''; if (!cause) throw new Error('กรุณาเลือกสาเหตุการชำรุด');
      if (cause === CAUSE_OTHER) { const tx = clean_(p.cause_other).slice(0, 200); if (!tx) throw new Error('กรุณาระบุสาเหตุการชำรุดอื่นๆ'); cause = CAUSE_OTHER + ' (' + tx + ')'; } }
    if (inspect === 'VIOLATION' && !clean_(p.note)) throw new Error('กรุณาระบุรายละเอียดการละเมิดการใช้ไฟฟ้า');
    if (swapForm) { readings = parseReadings_(p.readings); newPea = peaNo_(p.new_pea); } else if (swap) readings = PHOTO_ONLY_MARK;
    if (isInspect_(o) || swapForm) {
      // ตั้งแต่ 2026-12-16.4: บังคับเฉพาะประเภท ผลิตภัณฑ์ และขนาดมิเตอร์ (ทุกผล ยกเว้นมิเตอร์หาย/ถูกสับเปลี่ยนแล้ว) ค่าการวัดอื่นกรอกเท่าที่มี
      const m = parseMeas_(o, p, false); meas = m ? JSON.stringify(m) : '';
      if (swapForm || (cause !== METER_LOST && cause !== METER_SWAPPED)) {
        const miss = [!(m && m.mtype) ? 'ประเภทมิเตอร์' : '',   // ใบเดิมที่เลือกประเภทไว้ตอนเปิดใบ ใช้ค่านั้น
          !(m && m.brand) ? 'ผลิตภัณฑ์ของมิเตอร์' : '', !(m && m.amp) ? 'ขนาดของมิเตอร์ (กระแส)' : ''].filter(Boolean);
        if (miss.length) throw new Error('กรุณากรอก' + miss.join(' และ '));
        if (m.mtype === '3P4W') {   // มิเตอร์ 3 เฟส 4 สาย (สำคัญ): บังคับ V, I, cos θ, คลิปออน ครบทุกเฟส ; ผลปกติต้องมี kW มิเตอร์ (จับรอบ หรือ Code 093)
          const ms = [];
          m.phases.forEach((x, i) => { const t = ' เฟส ' + 'ABC'[i]; if (x.v === '') ms.push('แรงดัน' + t); if (x.i === '') ms.push('กระแส' + t); if (x.pf === '') ms.push('cos θ' + t); if (x.clip === '') ms.push('คลิปออนกิโลวัตต์' + t); });
          if (inspect === 'NORMAL' && m.mkw === '') ms.push('kW มิเตอร์ ' + (isElecAmp_(m.amp) ? '(kW ที่ Code 093 หรือ 097)' : '(จำนวนรอบ ระยะเวลา และค่าคงที่การหมุน หรือ kW ที่ Code 093/097)'));
          if (ms.length) throw new Error('มิเตอร์ 3 เฟส 4 สาย กรุณากรอก: ' + ms.join(', '));
        }
      }
    }
    if (swap) {   // รูปของงานสับเปลี่ยนมิเตอร์อัปโหลดแยกเป็นหัวข้อ (uploadPhoto) แทนรูปมิเตอร์ 1 รูป
      const ms = swapMissing_(o, String(p.pea_no), table_('Photos').rows);
      if (ms.length) throw new Error('PEA ' + p.pea_no + ' ยังขาดรูป: ' + ms.join(', '));
    }
    const prev = byOrder ? orderIns_(o) : table_('OrderItems').rows.find(i => i.wo_no === o.wo_no && i.pea_no === String(p.pea_no));
    if (!swap && !p.dataUrl && !(prev && prev.file_id && prev.result === 'DONE' && prev.inspect === inspect)) throw new Error('กรุณาถ่ายรูปมิเตอร์ 1 รูป');
  }
  let fileId = null;
  if (p.dataUrl) {
    const m = decodeImage_(p.dataUrl);
    const name = o.wo_no + (byOrder ? '_METER' : '_PEA_' + String(p.pea_no).replace(/[^\w-]/g, '')) + '_' + now_().replace(/[-: ]/g, '').slice(0, 14) + '.jpg';
    fileId = woFolder_(o.wo_no).createFile(Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], name)).getId();
  }
  const saved = withLock_(() => {
    MEMO_ = {};
    if (byOrder) {
      const oo = findOrder_(o.wo_no), cur = orderIns_(oo);
      const pt = { result: result, result_note: clean_(p.note), done_at: now_(), done_by: user.name, inspect: inspect, cause: cause, meas: meas };
      if (fileId) {
        if (cur.file_id) { try { DriveApp.getFileById(cur.file_id).setTrashed(true); } catch (e) {} }
        Object.assign(pt, { file_id: fileId, latitude: p.lat == null ? '' : p.lat, longitude: p.lng == null ? '' : p.lng });
      }
      const op = { updated_at: now_() }; Object.keys(pt).forEach(k => { op[ORDER_INS_COLS[k]] = pt[k]; });
      update_('Orders', oo._row, op);
      return Object.assign(cur, pt);
    }
    const it = table_('OrderItems').rows.find(i => i.wo_no === o.wo_no && i.pea_no === String(p.pea_no));
    if (!it) throw new Error('ไม่พบรายการ ' + p.pea_no);
    needNotFwd_(it);
    const patch = { result: result, result_note: clean_(p.note), done_at: now_(), done_by: user.name, inspect: inspect, cause: cause, meas: meas };
    if (swap) { patch.readings = readings; patch.new_pea = newPea; }
    if (fix) {
      const oo = findOrder_(o.wo_no); workOrFix_(user, oo, true, 'สถานะใบสั่งงานเปลี่ยนไปแล้ว กรุณาเปิดใบใหม่อีกครั้ง');   // ผู้อนุมัติอาจเพิ่งปิดงาน/ตีกลับ
      if (oo.status === ST.SUBMITTED) event_(oo.wo_no, 'RE_EDIT', user, 'แก้ไขผล PEA ' + it.pea_no + ' ระหว่างรอตรวจ');
      if ([ST.SUBMITTED, ST.CLOSED].indexOf(oo.status) >= 0) Object.assign(patch, fixPatch_(user, oo, it));
    }
    if (fileId) {
      if (it.file_id && !reKeeps_(patch, it.file_id)) trash_(it.file_id);
      Object.assign(patch, { file_id: fileId, latitude: p.lat == null ? '' : p.lat, longitude: p.lng == null ? '' : p.lng });
    }
    update_('OrderItems', it._row, patch);
    if (fix && !patch.re_st) reSummary_(o.wo_no);
    return Object.assign(strip_(it), patch);
  });
  if (saved.re_st) return saved;   // รออนุมัติใหม่: ใบสั่งเบิกอุปกรณ์เปลี่ยนตามเมื่ออนุมัติแล้ว (itemReview_)
  // 2026-12-19.5 (กติกาของ prad): งานตรวจสอบมิเตอร์ที่ผลเป็น "ชำรุด" → สร้างใบสั่งเบิกอุปกรณ์ในระบบเบิกจ่ายพัสดุให้อัตโนมัติ
  saved.invReq = damagedReq_(user, findOrder_(o.wo_no), saved, byOrder ? '' : String(p.pea_no));
  return saved;
}
const DMG_TYPE = 'เปลี่ยนมิเตอร์ชำรุด';
/** ผลชำรุด = มีใบสั่งเบิก (1 ใบต่อมิเตอร์ 1 เครื่อง อ้างอิง source_key DMG:<WO>:<PEA>) / เปลี่ยนผลเป็นอย่างอื่น = ยกเลิกใบสั่งเบิกที่ยังไม่มีพัสดุ
 *  หน้าใบสั่งเบิกมีปุ่มเปิดแบบฟอร์มตรวจสอบมิเตอร์ของเครื่องนั้น (คำสั่ง crMeterForm) */
function damagedReq_(user, o, rec, pea) {
  try {
    if (!isInspect_(o)) return null;
    const it = pea ? table_('OrderItems').rows.find(i => i.wo_no === o.wo_no && i.pea_no === pea) || {} : {};
    const on = rec.result === 'DONE' && rec.inspect === 'DAMAGED' && rec.cause !== METER_SWAPPED;
    const ca = it.cust_ca || (pea && pea !== o.cust_pea && /,/.test(o.cust_ca || '') ? '' : o.cust_ca);
    const r = inv_().wo.damaged(woCtx_(user), {
      key: 'DMG:' + o.wo_no + ':' + (pea || ''), on: on, wo_no: o.wo_no, pea: pea || o.cust_pea || '', cause: rec.cause || '',
      ca: ca || '', name: it.cust_name || (pea && /ราย \(ดูในใบสั่งย่อย\)/.test(o.cust_name) ? '' : o.cust_name) || '', addr: it.cust_addr || o.cust_addr || '',
      note: ['จากผลตรวจสอบมิเตอร์ชำรุด ใบสั่งงาน ' + o.wo_no, 'PEA ' + (pea || o.cust_pea || '-'), rec.cause ? 'สาเหตุ ' + rec.cause : '', rec.result_note || ''].filter(Boolean).join(' · ')
    });
    if (r && r.cancelled && rec.inspect === 'DAMAGED') r.text = 'ยกเลิกใบสั่งเบิกอุปกรณ์ ' + r.order_no + ' แล้ว (มิเตอร์ถูกสับเปลี่ยนไปแล้ว)';
    return r;
  } catch (e) {
    console.error('ใบสั่งเบิกอัตโนมัติ: ' + (e && e.stack));
    return { text: 'บันทึกผลแล้ว แต่สร้างใบสั่งเบิกอุปกรณ์อัตโนมัติไม่สำเร็จ: ' + (e.message || e) };
  }
}
/** ข้อมูลสำหรับแบบฟอร์มตรวจสอบมิเตอร์ที่แนบในใบสั่งเบิก (เจ้าหน้าที่ ผมต. ทุกคนเปิดได้ แม้ไม่มีเมนูใบสั่งงาน) */
function crMeterForm_(user, p) {
  needPmt_(user);
  const o = findOrder_(p.wo_no);
  const x = orderOut_(o, null, true);
  x.orderIns = orderIns_(o);
  return x;
}
/** รูปถูกย่อและประทับ วันเวลา/พิกัด/ชื่อผู้ใช้ จากหน้าเว็บแล้ว (แบบเดียวกับระบบตรวจนับพัสดุ) */
function uploadPhoto_(user, p) {
  const pea = clean_(p.pea_no);
  const kind = (pea ? swapKinds_() : PHOTO_KINDS).concat(WESAFE_KINDS).find(k => k.code === p.kind);
  if (!kind) throw new Error('ประเภทรูปไม่ถูกต้อง');
  ensureCols_('Photos', SHEETS.Photos);
  const m = decodeImage_(p.dataUrl);
  const o = findOrder_(p.wo_no);
  if (pea) {
    const it = table_('OrderItems').rows.find(i => i.wo_no === o.wo_no && i.pea_no === pea);
    if (!it) throw new Error('ไม่พบใบสั่งย่อย ' + pea);
    if (/^SW_/.test(kind.code) && !isSwapItem_(o, it)) throw new Error('ประเภทรูปไม่ถูกต้อง');
  }
  const fix = workOrFix_(user, o, p.fix && pea, 'แนบรูปได้เมื่อใบสั่งงานอนุมัติแล้วและยังไม่ส่งปิดงาน');
  if (fix) ensureCols_('OrderItems', SHEETS.OrderItems);
  const countActive = () => table_('Photos').rows.filter(f => f.wo_no === o.wo_no && (f.pea_no || '') === pea && f.kind === kind.code && f.active !== 'FALSE').length;
  if (countActive() >= MAX_PHOTOS_PER_KIND[kind.code]) throw new Error(kind.label + ' แนบได้ไม่เกิน ' + MAX_PHOTOS_PER_KIND[kind.code] + ' รูป (ลบรูปเดิมก่อน)');
  const takenAt = normDT_(p.taken_at) ? String(p.taken_at).slice(0, 19) : now_();
  const name = o.wo_no + (pea ? '_' + pea.replace(/[^\w-]/g, '') : '') + '_' + kind.code + '_' + takenAt.replace(/[-: ]/g, '').slice(0, 14) + '.jpg';
  const file = woFolder_(o.wo_no).createFile(Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], name));   // นอก lock: อัปโหลดพร้อมกันได้
  const id = file.getId();
  return withLock_(() => {
    MEMO_ = {};
    if (countActive() >= MAX_PHOTOS_PER_KIND[kind.code]) { file.setTrashed(true); throw new Error(kind.label + ' แนบได้ไม่เกิน ' + MAX_PHOTOS_PER_KIND[kind.code] + ' รูป'); }
    const rec = {
      photo_id: 'PH-' + Utilities.getUuid().slice(0, 8), wo_no: o.wo_no, kind: kind.code, round: String((+o.rework_count || 0) + 1),
      taken_at: takenAt, latitude: p.lat == null ? '' : p.lat, longitude: p.lng == null ? '' : p.lng, accuracy_m: p.acc == null ? '' : p.acc,
      taken_by: user.name, file_id: id, file_url: 'https://drive.google.com/file/d/' + id + '/view', file_name: name, active: 'TRUE', uploaded_at: now_(), pea_no: pea
    };
    if (fix) {   // อ่านใบใหม่ใน lock: ผู้อนุมัติอาจเพิ่งปิดงาน
      const oo = findOrder_(o.wo_no), it = table_('OrderItems').rows.find(i => i.wo_no === o.wo_no && i.pea_no === pea);
      if (!it) throw new Error('ไม่พบใบสั่งย่อย ' + pea);
      const pt = fixPatch_(user, oo, it); if (pt.re_st) { update_('OrderItems', it._row, pt); rec.re = pt; }
    }
    append_('Photos', Object.assign({}, rec, { re: undefined }));
    return rec;
  });
}
function removePhoto_(user, p) {
  return withLock_(() => {
    const f = table_('Photos').rows.find(x => x.photo_id === p.photo_id);
    if (!f) throw new Error('ไม่พบรูป');
    const o = findOrder_(f.wo_no);
    const fix = workOrFix_(user, o, p.fix && f.pea_no, 'ลบรูปไม่ได้ในสถานะนี้'), it = fix ? table_('OrderItems').rows.find(i => i.wo_no === o.wo_no && i.pea_no === f.pea_no) : null;
    if (fix && !it) throw new Error('ไม่พบใบสั่งย่อย ' + f.pea_no);
    let pt = {};
    if (fix) { ensureCols_('OrderItems', SHEETS.OrderItems); pt = fixPatch_(user, o, it); if (pt.re_st) update_('OrderItems', it._row, pt); }
    update_('Photos', f._row, { active: 'FALSE' });
    if (!reKeeps_(pt, f.photo_id)) trash_(f.file_id);
    return pt.re_st ? { re: pt } : true;
  });
}
/** โหลดรูปหลายรูปในครั้งเดียว (ลดจำนวนครั้งที่เรียก server) */
function photosData_(user, p) {
  const ids = (p.file_ids || []).slice(0, 15);
  const photos = table_('Photos').rows, items = table_('OrderItems').rows, ok = {}, out = {};
  ids.forEach(id => {
    const ref = photos.find(x => x.file_id === id) || items.find(x => x.file_id === id || reKeeps_(x, id)) || table_('Orders').rows.find(x => x.ins_file_id && x.ins_file_id === id);
    if (!ref) { if (trPhoto_(id)) { try { const b = DriveApp.getFileById(id).getBlob(); out[id] = 'data:' + b.getContentType() + ';base64,' + Utilities.base64Encode(b.getBytes()); } catch (e) {} } return; }
    if (ok[ref.wo_no] === undefined) ok[ref.wo_no] = canBill_(user) || canView_(user, findOrder_(ref.wo_no));
    if (!ok[ref.wo_no]) return;
    try { const b = DriveApp.getFileById(id).getBlob(); out[id] = 'data:' + b.getContentType() + ';base64,' + Utilities.base64Encode(b.getBytes()); } catch (e) {}
  });
  return out;
}
/** รูปค่าที่วัดโหลดหม้อแปลง: ผู้ใช้ที่เข้าสู่ระบบทุกคนดูได้ */
function trPhoto_(id) { try { return table_('TrPhotos').rows.some(f => f.file_id === id); } catch (e) { return false; } }
function photoData_(user, p) {
  const f = table_('Photos').rows.find(x => x.file_id === p.file_id);
  if (!f) throw new Error('ไม่พบรูป');
  if (!canView_(user, findOrder_(f.wo_no))) throw new Error('ไม่มีสิทธิ์ดูรูปนี้');
  const b = DriveApp.getFileById(f.file_id).getBlob();
  return { file_id: f.file_id, dataUrl: 'data:' + b.getContentType() + ';base64,' + Utilities.base64Encode(b.getBytes()) };
}
/** ส่งปิดงาน
 *  - งานตรวจสอบมิเตอร์ (4.5): รายละเอียดการปฏิบัติงานไม่บังคับ (ว่าง = สรุปจากผลตรวจสอบให้อัตโนมัติ)
 *  - มีใบสั่งย่อยที่ยังไม่บันทึกผล: ส่ง p.carry = true เพื่อปิดงานส่วนที่ทำแล้ว และย้ายรายการคงค้างไปใบสั่งงานใหม่อัตโนมัติ */
function submitResult_(user, p) {
  let detail = String(p.result_detail || '').trim();
  return withLock_(() => {
    MEMO_ = {};
    const o = findOrder_(p.wo_no);
    const fw = table_('OrderItems').rows.filter(i => i.wo_no === o.wo_no && fwdOrder_(i));
    if (fw.length) throw new Error('มีใบสั่งย่อย ' + fw.length + ' รายการรออนุมัติส่งต่อ (' + fw.map(i => i.fwd_wo).filter((x, k, a) => a.indexOf(x) === k).join(', ') + ') ส่งปิดงานได้เมื่อผู้อนุมัติอนุมัติแล้ว หรือยกเลิกใบส่งต่อก่อน');
    if (!detail && !isInspect_(o)) throw new Error('กรุณากรอกรายละเอียดการปฏิบัติงาน');
    if ([ST.APPROVED, ST.REWORK].indexOf(o.status) < 0) throw new Error('ใบสั่งงานไม่อยู่ในสถานะที่บันทึกปิดงานได้');
    if (!isSupervisor_(user, o) && !isHead_(user)) throw new Error('เฉพาะผู้ควบคุมงานของใบสั่งงานนี้');
    const ph = table_('Photos').rows.filter(f => f.wo_no === o.wo_no && f.active !== 'FALSE');
    const main = ph.filter(f => !f.pea_no);
    const items0 = table_('OrderItems').rows.filter(i => i.wo_no === o.wo_no);
    // งานตรวจสอบมิเตอร์ที่มีใบสั่งย่อย: ใช้รูปมิเตอร์ของแต่ละหมายเลขแทนรูปหน้างาน ก่อน/ขณะ/หลัง
    // งานตรวจสอบมิเตอร์ (4.5): ไม่ต้องแนบรูปหน้างาน ใช้ผลตรวจสอบ + รูปมิเตอร์ (ของใบสั่งย่อย หรือของใบสั่งงานถ้าไม่มีใบสั่งย่อย)
    if (isInspect_(o) && !items0.length) {
      const oi = orderIns_(o);
      if (!oi.result) throw new Error('ยังไม่ได้บันทึกผลการตรวจสอบมิเตอร์ของใบสั่งงานนี้');
      if (oi.result === 'DONE' && !INSPECT[oi.inspect]) throw new Error('ยังไม่ได้ระบุผลการตรวจสอบมิเตอร์');
    }
    // งานติดตั้ง/สับเปลี่ยนมิเตอร์ที่มีใบสั่งย่อย: รูปอยู่ที่ใบสั่งย่อยครบแล้ว ไม่ต้องแนบที่ใบสั่งหลักอีก
    const swapO = swapOrder_(o, items0);
    if (swapO) items0.filter(i => i.result === 'DONE').forEach(i => { const ms = swapMissing_(o, i.pea_no, ph); if (ms.length) throw new Error('PEA ' + i.pea_no + ' ยังขาดรูป: ' + ms.join(', ')); });
    const missing = isInspect_(o) || swapO ? [] : PHOTO_KINDS.filter(k => k.required && !main.some(f => f.kind === k.code)).map(k => k.label);
    if (missing.length) throw new Error('ยังขาดรูป: ' + missing.join(', '));
    if (main.filter(f => f.kind === 'OTHER').length > 1) throw new Error('รูปอื่นๆ แนบได้ไม่เกิน 1 รูป');
    // WeSafe: ขอบเขตใดที่เริ่มบันทึก WeSafe แล้ว ต้องมีรูปบังคับครบ
    const wsCodes = WESAFE_KINDS.map(k => k.code), scopes = {};
    ph.filter(f => wsCodes.indexOf(f.kind) >= 0).forEach(f => { (scopes[f.pea_no || ''] = scopes[f.pea_no || ''] || []).push(f.kind); });
    const carryPea = {}; if (p.carry) items0.filter(i => !i.result).forEach(i => { carryPea[i.pea_no] = 1; });   // ย้ายไปใบใหม่พร้อมรูป: ไม่ตรวจที่ใบนี้
    Object.keys(scopes).filter(sc => !carryPea[sc]).forEach(sc => {
      const miss = WESAFE_KINDS.filter(k => k.required && scopes[sc].indexOf(k.code) < 0).map(k => k.label);
      if (miss.length) throw new Error('WeSafe' + (sc ? ' ของ PEA ' + sc : '') + ' ยังขาดรูป: ' + miss.join(', '));
    });
    const items = table_('OrderItems').rows.filter(i => i.wo_no === o.wo_no);
    const pend = items.filter(i => !i.result);
    if (pend.length && pend.length === items.length) throw new Error('ยังไม่ได้บันทึกผลใบสั่งย่อยเลย กรุณากด "บันทึกผล" ที่หมายเลข PEA อย่างน้อย 1 รายการก่อนส่งปิดงาน');
    if (pend.length && !p.carry) throw new Error('ยังไม่ได้บันทึกผลใบสั่งย่อย ' + pend.length + ' รายการ: ' + pend.slice(0, 5).map(i => i.pea_no).join(', ') + (pend.length > 5 ? ' …' : ''));
    {
      const noRes = items.filter(i => i.result === 'DONE' && !INSPECT[i.inspect]);
      if (noRes.length) throw new Error('ยังไม่ได้ระบุผลการตรวจสอบมิเตอร์: ' + noRes.slice(0, 5).map(i => i.pea_no).join(', '));
    }
    const t = now_();
    const done = items.filter(i => i.result);
    if (!detail) detail = inspectSummary_(o, done);
    const carried = pend.length ? carryOver_(user, o, pend) : null;
    if (carried) detail += '\nงานคงค้าง ' + pend.length + ' รายการ ย้ายไปใบสั่งงาน ' + carried;
    // เวลาสิ้นสุดการปฏิบัติงาน = เวลาที่กดบันทึกปิดงาน
    const up = { status: ST.SUBMITTED, result_detail: detail, submitted_at: t, first_submitted_at: o.first_submitted_at || t, end_at: t.slice(0, 16), updated_at: t };
    if (carried) up.item_qty = done.length;
    if (o.reopen_at && o.submitted_at) { up.submitted_at = o.submitted_at; up.end_at = o.end_at || up.end_at; }   // แก้ไขหลังส่งงานแล้ว: วันเสร็จงานจริงไม่เปลี่ยน
    update_('Orders', o._row, up);
    event_(o.wo_no, 'SUBMIT', user, (o.status === ST.REWORK ? 'ส่งงานที่แก้ไขแล้ว' + (+o.rework_count ? ' (ครั้งที่ ' + (+o.rework_count + 1) + ')' : '') : '') + (carried ? (o.status === ST.REWORK ? ' · ' : '') + 'งานคงค้าง ' + pend.length + ' รายการ → ' + carried : ''));
    notifyOrder_(o.wo_no, 'ผู้ปฏิบัติงานบันทึกปิดงานแล้ว รอตรวจสอบ', o.approver_id);
    return carried ? { carried_wo: carried, carried: pend.length } : true;
  });
}
/** สรุปผลการตรวจสอบมิเตอร์เป็นรายละเอียดการปฏิบัติงาน (เมื่อผู้ปฏิบัติงานไม่ได้กรอก) */
function inspectSummary_(o, done) {
  const list = done.length ? done : [orderIns_(o)].filter(x => x.result);
  if (!list.length) return 'ปฏิบัติงานแล้ว';
  if (!done.length) { const x = list[0]; return x.result === 'FAIL' ? 'ดำเนินการไม่ได้: ' + (x.result_note || x.note || '') : (INSPECT[x.inspect] || 'ปฏิบัติงานแล้วเสร็จ') + (x.cause ? ': ' + x.cause : '') + (x.result_note || x.note ? ' · ' + (x.result_note || x.note) : ''); }
  const c = {}; list.forEach(x => { const k = x.result === 'FAIL' ? 'ดำเนินการไม่ได้' : INSPECT[x.inspect] || 'ปฏิบัติงานแล้วเสร็จ'; c[k] = (c[k] || 0) + 1; });
  return 'ตรวจสอบ ' + list.length + ' รายการ: ' + Object.keys(c).map(k => k + ' ' + c[k]).join(', ');
}
/** งานคงค้าง: เปิดใบสั่งงานใหม่ (อนุมัติแล้ว ลำดับความสำคัญ/หมวด/ผู้ควบคุมงาน/ผู้ปฏิบัติงาน/รถ เดิม) เริ่มวันถัดไป 08.30
 *  ย้ายใบสั่งย่อยที่ยังไม่บันทึกผลและรูป WeSafe ของหมายเลขนั้นไปด้วย ผู้อนุมัติแก้ไขผู้ปฏิบัติงาน/รถในใบใหม่ได้ */
/* ===== คำร้องที่ ผมต.จ่ายงานให้ ผมต. ดำเนินการเอง → ใบสั่งงาน 4.4 รออนุมัติ (2026-12-19.4, กติกาของ prad) =====
 * เรียกจากระบบเบิกจ่ายพัสดุ (Inventory.gs) ตอนเลือก "จ่ายงานให้ ผมต. ดำเนินการเอง"
 * ชื่องาน = ประเภทคำร้อง + ชื่อผู้ยื่นคำร้อง · CA จากคำร้อง · ข้อมูลผู้ใช้ไฟจากฐานข้อมูลผู้ใช้ไฟฟ้าถ้าพบ CA ไม่พบใช้ข้อมูลในคำร้อง
 * เบอร์โทรผู้ยื่นคำร้องอยู่ที่หมายเหตุ · ไม่มีผู้ควบคุมงาน: ผู้อนุมัติกด "แก้ไขใบสั่งงาน" เพื่อมอบหมายแล้วอนุมัติ */
function woFromRequest_(user, r) {
  ensureCols_('Orders', SHEETS.Orders);
  return withLock_(() => {
    MEMO_ = {};
    // r.link = ใบสั่งงานที่คำร้องนี้สร้างไว้แล้ว (ใบสั่งเบิกจากมิเตอร์ชำรุด: wo_no คือใบตรวจสอบเดิม ไม่ใช่ใบที่สร้างให้)
    const live = table_('Orders').rows.find(x => (r.link && x.wo_no === r.link || x.cr_order_no === r.order_no) && x.status !== ST.CANCELLED);
    if (live) return { wo_no: live.wo_no, existed: true };
    const ca = clean_(r.ca_no).replace(/\s/g, ''), dmg = String(r.source_key || '').indexOf('DMG:') === 0, dpea = dmg ? peaNo_(r.wo_pea) : '';
    let c = null;
    try {
      const lk = custLookup_(dpea ? [dpea] : [], ca ? [ca] : []);
      if (ca) c = (lk.ca[custKey_(ca)] || [])[0] || null;
      if (!c && dpea) c = lk.pea[custKey_(dpea)] || null;
    } catch (e) { console.warn('ค้นผู้ใช้ไฟจากคำร้อง: ' + e); }
    const type = clean_(r.req_type_other ? r.petition_type + ' ' + r.req_type_other : r.petition_type) || 'คำร้อง';
    const name = clean_(r.customer_name);
    const cust = c ? { cust_ca: c[0] || ca, cust_name: c[1] || '', cust_addr: c[2] || '', cust_pea: peaNo_(c[3]) }
      : { cust_ca: ca, cust_name: name, cust_addr: clean_(r.address), cust_pea: dpea };
    if (dmg && dpea) cust.cust_pea = dpea;   // มิเตอร์ที่ชำรุดเครื่องนั้น
    const detail = ['ผู้ใช้ไฟ CA ' + (cust.cust_ca || '-'), cust.cust_name, cust.cust_addr, 'PEA No. ' + (cust.cust_pea || '-')].filter(Boolean).join(' · ');
    const t = now_(), d = new Date(ms_(t)); d.setTime(d.getTime() + 86400000);
    const day = Utilities.formatDate(d, TZ, 'yyyy-MM-dd'), wo = newWoNo_();
    const phone = clean_(r.phone);
    const rec = {};
    SHEETS.Orders.forEach(k => { rec[k] = ''; });
    Object.assign(rec, cust, {
      wo_no: wo, status: ST.PENDING, created_at: t, created_by_id: user.id, created_by_name: user.name,
      title: type + (name ? ' - ' + name : ''), detail: detail, start_at: day + ' 08:30', due_req: day + ' ' + DUE_TIME,
      workers: '[]', vehicles: '[]', sug_category: '4.4', item_type: 'NONE', rework_count: '0', updated_at: t,
      note: [phone ? 'เบอร์โทรผู้ยื่นคำร้อง ' + phone : '', dmg && r.wo_no ? 'เปลี่ยนมิเตอร์ชำรุดจากผลตรวจสอบใบสั่งงาน ' + r.wo_no : ''].filter(Boolean).join(' · '), cr_order_no: r.order_no
    });
    append_('Orders', rec);
    event_(wo, 'CREATE', user, 'สร้างอัตโนมัติจากคำร้อง ' + r.order_no + ' (จ่ายงานให้ ผมต. ดำเนินการเอง) รอผู้อนุมัติมอบหมายงาน');
    notifyOrder_(wo, 'มีใบสั่งงานรออนุมัติ (จากคำร้อง ' + r.order_no + ')', '*');
    return { wo_no: wo, found: !!c };
  });
}
/** เปลี่ยนเป็นผู้รับเหมา / ยกเลิกการจ่าย: ใบสั่งงานที่สร้างจากคำร้องและยังรออนุมัติ → ยกเลิก (อนุมัติแล้วคงไว้ แจ้งให้ผู้อนุมัติจัดการ) */
function woDropRequest_(user, r, why) {
  return withLock_(() => {
    MEMO_ = {};
    const o = table_('Orders').rows.find(x => (r.link && x.wo_no === r.link || x.cr_order_no === r.order_no) && x.status !== ST.CANCELLED);
    if (!o) return null;
    if ([ST.PENDING, ST.RETURNED].indexOf(o.status) < 0) return { wo_no: o.wo_no, kept: true };
    update_('Orders', o._row, { status: ST.CANCELLED, updated_at: now_() });
    event_(o.wo_no, 'CANCEL', user, 'ยกเลิกอัตโนมัติ: ' + why + ' (คำร้อง ' + r.order_no + ')');
    return { wo_no: o.wo_no, cancelled: true };
  });
}
function carryOver_(user, o, pend) {
  const wo = newWoNo_(), t = now_();
  const d = new Date(ms_(t)); d.setTime(d.getTime() + 86400000);
  const start = Utilities.formatDate(d, TZ, 'yyyy-MM-dd') + ' 08:30';
  const base = String(o.title).replace(/\s*\(งานคงค้างจาก WO-[^)]*\)$/, '');
  const rec = {};
  SHEETS.Orders.forEach(k => { rec[k] = o[k] === undefined ? '' : o[k]; });
  Object.assign(rec, {
    wo_no: wo, status: ST.APPROVED, created_at: t, created_by_id: user.id, created_by_name: user.name,
    title: base + ' (งานคงค้างจาก ' + o.wo_no + ')', start_at: start, end_at: '', due_req: '', due_date: o.priority ? dueFor_(start, o.priority, '') : '',
    item_qty: pend.length, approved_at: t, approved_by: 'อัตโนมัติ (งานคงค้างจาก ' + o.wo_no + ')',
    result_detail: '', first_submitted_at: '', submitted_at: '', rework_count: '0', closed_at: '', closed_by: '', return_note: '', updated_at: t, edit_req: '', fwd_from: '', go_seq: '',
    ins_result: '', ins_note: '', ins_at: '', ins_by: '', ins_inspect: '', ins_cause: '', ins_file_id: '', ins_lat: '', ins_lng: '', ins_meas: ''
  });
  if (!rec.due_req) rec.due_req = rec.due_date || start.slice(0, 10) + ' ' + DUE_TIME;
  append_('Orders', rec);
  pend.forEach((i, k) => update_('OrderItems', i._row, { wo_no: wo, seq: k + 1 }));
  const peas = {}; pend.forEach(i => { peas[i.pea_no] = 1; });
  table_('Photos').rows.filter(f => f.wo_no === o.wo_no && f.pea_no && peas[f.pea_no]).forEach(f => update_('Photos', f._row, { wo_no: wo }));
  event_(wo, 'CREATE', user, 'งานคงค้าง ' + pend.length + ' รายการ จากใบสั่งงาน ' + o.wo_no);
  event_(wo, 'APPROVE', user, 'อนุมัติอัตโนมัติ (งานคงค้างจาก ' + o.wo_no + ')' + (rec.due_date ? ' · กำหนดเสร็จ ' + rec.due_date : ''));
  notifyOrder_(wo, 'เปิดใบสั่งงานใหม่สำหรับงานคงค้างจาก ' + o.wo_no, o.approver_id, o.supervisor_id);
  return wo;
}
function closeOrder_(user, p) {
  return withLock_(() => {
    const o = findOrder_(p.wo_no);
    if (o.status !== ST.SUBMITTED) throw new Error('ปิดงานได้เฉพาะใบที่ผู้ปฏิบัติงานส่งปิดงานแล้ว');
    if (p.seen && p.seen !== o.updated_at) throw new Error('ใบสั่งงานนี้ถูกแก้ไขหลังจากที่ท่านเปิดดู กรุณาเปิดใบใหม่เพื่อตรวจค่าล่าสุดก่อนปิดงาน');
    needApprover_(user);
    update_('Orders', o._row, { status: ST.CLOSED, closed_at: now_(), closed_by: user.name, updated_at: now_() });
    event_(o.wo_no, 'CLOSE', user, [canApprove_(user, o) ? '' : 'ปิดงานแทน ' + (o.approver_name || 'ผู้อนุมัติของใบนี้'), clean_(p.note)].filter(Boolean).join(' · '));
    notifyOrder_(o.wo_no, 'ใบสั่งงานปิดงานเรียบร้อย', null, o.supervisor_id);
    return true;
  });
}
/** ตีกลับให้แก้ไขงาน: นับจำนวนวันทำงานต่อจากเดิม (ใช้วันที่ส่งปิดงานครั้งสุดท้ายในการคำนวณ) */
function reworkOrder_(user, p) {
  const note = clean_(p.note);
  if (!note) throw new Error('กรุณาระบุสิ่งที่ต้องแก้ไข');
  return withLock_(() => {
    const o = findOrder_(p.wo_no);
    if (o.status !== ST.SUBMITTED) throw new Error('ตีกลับได้เฉพาะใบที่ส่งปิดงานแล้ว');
    if (!canApprove_(user, o)) throw new Error('คุณไม่ใช่ผู้อนุมัติของใบสั่งงานนี้');
    update_('Orders', o._row, { status: ST.REWORK, return_note: note, rework_count: (+o.rework_count || 0) + 1, updated_at: now_() });
    event_(o.wo_no, 'REWORK', user, note);
    notifyOrder_(o.wo_no, 'ใบสั่งงานถูกตีกลับให้แก้ไขงาน', null, o.supervisor_id);
    return true;
  });
}
function event_(wo, action, user, note) {
  append_('Events', { ts: now_(), wo_no: wo, action: action, by_id: user.id, by_name: user.name, note: note || '' });
}
/** อีเมลแจ้งเตือน (เปิดด้วย Config NOTIFY_EMAIL = TRUE) */
function notifyOrder_(wo, subject, approverId, supervisorId) {
  try {
    if (String(config_().NOTIFY_EMAIL).toUpperCase() !== 'TRUE') return;
    if (LOCK_DEPTH_ > 0) { AFTER_.push(() => notifyOrder_(wo, subject, approverId, supervisorId)); return; }
    const r = reg_();
    if (r.c['อีเมล'] < 0) return;
    let to = '';
    if (approverId === '*') to = approverList_().map(a => { const f = regFind_(r, a.id); return f ? regGet_(r, f.rec, 'อีเมล') : ''; }).filter(validEmail_).join(',');
    else if (approverId) { const f = regFind_(r, approverId); if (f) to = regGet_(r, f.rec, 'อีเมล'); }
    if (supervisorId) {
      const s = table_('Staff').rows.find(x => x.staff_id === supervisorId);
      const f = s ? (regFind_(r, s.staff_id) || (s.username && regFind_(r, s.username))) : null;
      if (f) to = regGet_(r, f.rec, 'อีเมล');
    }
    if (!to || !to.split(',').every(validEmail_)) return;
    const o = findOrder_(wo);
    MailApp.sendEmail({ to: to, name: 'ระบบใบสั่งงาน ผมต.', subject: '[ใบสั่งงาน ' + wo + '] ' + subject,
      htmlBody: '<div style="font-family:Tahoma,sans-serif;font-size:15px"><b>' + esc_(subject) + '</b><br>' + esc_(wo) + ' : ' + esc_(o.title) +
        '<br>สถานะ: ' + esc_(ST_LABEL[o.status] || o.status) + '<br><br><a href="' + appUrl_() + '">เปิดระบบใบสั่งงาน</a></div>' });
  } catch (e) { console.warn('notify: ' + e); }
}

// ===================== Dashboard สถิติ =====================
/** period: 'YYYY-MM' | 'YYYY' | 'all' (กรองตามวันเริ่มงาน) */
function stats_(user, p) {   /* ทุกบัญชีที่เห็นเมนูข้อมูลผู้บริหาร (ตรวจสิทธิ์ที่ needAction_) */
  const period = String(p.period || todayStr_().slice(0, 7));
  const inP = s => period === 'all' || String(s).indexOf(period) === 0;
  const orders = table_('Orders').rows.filter(o => inP(o.start_at) && o.status !== ST.CANCELLED);
  const cnt = {}, rec = {}; table_('OrderItems').rows.forEach(i => { cnt[i.wo_no] = (cnt[i.wo_no] || 0) + 1; if (i.result) rec[i.wo_no] = (rec[i.wo_no] || 0) + 1; });
  const sup = {};
  // 2026-12-25.1 สถานะ/งานที่ปิด/งานคงเหลือ นับเป็นชิ้น (ใบสั่งย่อย) ใบที่ไม่มีใบสั่งย่อย = ตามจำนวนที่ระบุ หรือ 1 ชิ้น
  const pByStatus = {}; let pTotal = 0, recorded = 0;
  const byStatus = {}, byCat = {}, byPr = {};
  orders.forEach(o => {
    byStatus[o.status] = (byStatus[o.status] || 0) + 1;
    const pcs = pieces_(o, cnt[o.wo_no] || 0), isDone = o.status === ST.SUBMITTED || o.status === ST.CLOSED;
    pByStatus[o.status] = (pByStatus[o.status] || 0) + pcs; pTotal += pcs;
    if (CAL_ST.indexOf(o.status) < 0) return;
    byCat[o.category || '-'] = (byCat[o.category || '-'] || 0) + pcs;
    byPr[o.priority || '-'] = (byPr[o.priority || '-'] || 0) + 1;
    const s = sup[o.supervisor_id] = sup[o.supervisor_id] || { supervisor_id: o.supervisor_id, name: o.supervisor_name, jobs: 0, pieces: 0, done: 0, lateJobs: 0, lateSum: 0, workSum: 0, overdue: 0, rework: 0,
      donePieces: 0, leftPieces: 0, recPieces: 0, latePieces: 0, overduePieces: 0 };
    const t = timing_(o);
    s.jobs++; s.pieces += pcs; s.rework += +o.rework_count || 0;
    if (isDone) { s.done++; s.workSum += t.workDays; s.donePieces += pcs; }
    else { const rc = cnt[o.wo_no] ? rec[o.wo_no] || 0 : o.ins_result ? 1 : 0; s.leftPieces += pcs; s.recPieces += rc; recorded += rc; }   // recPieces = บันทึกผลแล้วแต่ยังไม่ส่งปิดงาน
    if (t.lateDays > 0 || t.lateHrs > 0) { s.lateJobs++; s.lateSum += t.lateDays; s.latePieces += pcs; }
    if (t.overdue) { s.overdue++; s.overduePieces += pcs; }
  });
  const supervisors = Object.keys(sup).map(k => {
    const s = sup[k];
    s.avgLate = s.lateJobs ? Math.round(s.lateSum / s.lateJobs * 10) / 10 : 0;
    s.avgWork = s.done ? Math.round(s.workSum / s.done * 10) / 10 : 0;
    return s;
  }).sort((a, b) => b.lateJobs - a.lateJobs || b.avgLate - a.avgLate || b.pieces - a.pieces);

  // ผู้อนุมัติ: เวลาตรวจสอบ = จากผู้ปฏิบัติงานส่งปิดงาน → ผู้อนุมัติปิดงาน/ตีกลับ, เวลาอนุมัติใบสั่ง = เปิด/ส่งใบ → อนุมัติ/ส่งกลับ
  const woSet = {}; orders.forEach(o => { woSet[o.wo_no] = o; });
  const ev = {}; table_('Events').rows.forEach(e => { if (woSet[e.wo_no]) (ev[e.wo_no] = ev[e.wo_no] || []).push(e); });
  const ap = {};
  const apRec = (name) => ap[name] = ap[name] || { name: name, reviews: 0, reviewSum: 0, approvals: 0, approveSum: 0, waiting: 0, oldestWait: 0 };
  Object.keys(ev).forEach(wo => {
    const list = ev[wo].sort((a, b) => a.ts < b.ts ? -1 : 1);
    let sub = null, open = null;
    list.forEach(e => {
      if (e.action === 'SUBMIT') sub = e;
      if ((e.action === 'CLOSE' || e.action === 'REWORK') && sub) {
        const a = apRec(e.by_name); a.reviews++; a.reviewSum += (ms_(e.ts) - ms_(sub.ts)) / 86400000; sub = null;
      }
      if (e.action === 'CREATE' || e.action === 'RESUBMIT' || e.action === 'EDIT') open = open || e;
      if ((e.action === 'APPROVE' || e.action === 'RETURN') && open) {
        const a = apRec(e.by_name); a.approvals++; a.approveSum += (ms_(e.ts) - ms_(open.ts)) / 86400000; open = null;
      }
    });
    const o = woSet[wo];
    if (o.status === ST.SUBMITTED && sub) {
      const a = apRec(o.approver_name); a.waiting++;
      a.oldestWait = Math.max(a.oldestWait, Math.round((Date.now() - ms_(sub.ts)) / 86400000 * 10) / 10);
    }
  });
  const approvers = Object.keys(ap).map(k => {
    const a = ap[k];
    a.avgReview = a.reviews ? Math.round(a.reviewSum / a.reviews * 10) / 10 : 0;
    a.avgApprove = a.approvals ? Math.round(a.approveSum / a.approvals * 10) / 10 : 0;
    return a;
  });
  return {
    period: period, total: orders.length, byStatus: byStatus, pieces: pTotal, piecesByStatus: pByStatus, recorded: recorded, byCategory: byCat, byPriority: byPr,
    supervisors: supervisors, approvers: approvers,
    overdueList: orders.filter(o => timing_(o).overdue).map(o => orderOut_(o, Array(cnt[o.wo_no] || 0).fill({}), false))
  };
}

// ===================== ภาพรวมการดำเนินการ (2026-12-26.8, prad) =====================
/** period เหมือน stats_ ; ใบสั่งงานกรองตามวันเริ่มงาน คำร้องกรองตามวันที่รับคำร้อง
 *  นับเป็นชิ้น (ใบสั่งย่อย) เฉพาะใบที่อนุมัติแล้ว สถานะของชิ้นงานตามใบสั่งงาน เหมือนหน้าติดตามการดำเนินงาน
 *    ON เสร็จตามกำหนด / LATE เสร็จเกินกำหนด (ส่งปิดงานหรือปิดงานแล้ว) / WIP ยังไม่แล้วเสร็จ ยังไม่ถึงกำหนด / OVER ยังไม่แล้วเสร็จ เกินกำหนด
 *  ใบที่โอน/ส่งต่องานให้ผู้อื่นทั้งใบ ระบบปิดให้โดยไม่มีวันส่งงาน: ไม่นับ เพราะงานไปนับที่ใบของผู้รับแล้ว */
function overview_(user, p) {
  const period = String(p.period || todayStr_().slice(0, 7));
  const inP = s => period === 'all' || String(s).indexOf(period) === 0;
  const by = {}; table_('OrderItems').rows.forEach(i => { (by[i.wo_no] = by[i.wo_no] || []).push(i); });
  const orders = table_('Orders').rows.filter(o => inP(o.start_at) && o.status !== ST.CANCELLED);
  const rows = {}, sups = {}, pend = { orders: 0, pieces: 0 };
  const insp = { orders: 0, pieces: 0, cats: {} }, INS_KEYS = ['NORMAL', 'DAMAGED', 'VIOLATION', 'FAIL', 'NONE'];
  BILL_CATS.forEach(c => { insp.cats[c] = { orders: 0, pieces: 0 }; INS_KEYS.forEach(k => { insp.cats[c][k] = 0; }); });
  const bill = { adj: { NEW: 0, ACK: 0, DONE: 0 }, ok: 0, waitAdj: 0, waitOk: 0 }, mine = {};
  orders.forEach(o => {
    const its = by[o.wo_no] || [], pcs = pieces_(o, its.length);
    if (CAL_ST.indexOf(o.status) < 0) { pend.orders++; pend.pieces += pcs; return; }
    const done = o.status === ST.SUBMITTED || o.status === ST.CLOSED;
    if (o.status === ST.CLOSED && !o.submitted_at) return;
    mine[o.wo_no] = 1;
    const t = timing_(o), late = t.lateDays > 0 || t.lateHrs > 0, cat = o.category || o.sug_category || '-', day = s => String(s || '').slice(0, 10);
    const r = [cat, o.supervisor_id || '-', done ? (late ? 'LATE' : 'ON') : (late ? 'OVER' : 'WIP'), day(o.start_at), done ? day(o.submitted_at) : '', day(o.due_date)], k = r.join('|');
    sups[r[1]] = o.supervisor_name || 'ไม่ระบุ';
    const x = rows[k] = rows[k] || r.concat([0, 0, 0]);   // + ชิ้นงาน, ใบสั่งงาน, บันทึกผลแล้วแต่ยังไม่ส่งปิดงาน
    x[6] += pcs; x[7]++; if (!done) x[8] += its.length ? its.filter(i => i.result).length : o.ins_result ? 1 : 0;
    if (BILL_CATS.indexOf(cat) < 0) return;
    // ผลตรวจสอบมิเตอร์รายใบสั่งย่อย (ใบที่ไม่มีใบสั่งย่อย = ผลระดับใบสั่งงาน)
    const c = insp.cats[cat], list = its.length ? its : [orderIns_(o)];
    c.orders++; c.pieces += list.length; insp.orders++; insp.pieces += list.length;
    list.forEach(i => {
      const ins = i.result === 'DONE' && INSPECT[i.inspect] ? i.inspect : '';
      c[i.result === 'FAIL' ? 'FAIL' : ins || 'NONE']++;
      if (ins && (o.status !== ST.CLOSED || i.re_st)) bill[ins === 'NORMAL' ? 'waitOk' : 'waitAdj']++;   // ยังไม่ขึ้นเมนูการปรับปรุงค่าไฟฟ้า จนกว่าผู้อนุมัติปิดงาน
    });
  });
  // ใช้รายการชุดเดียวกับเมนูการปรับปรุงค่าไฟฟ้า ตัวเลขจึงตรงกัน
  billRows_().forEach(r => { if (mine[r.wo_no]) bill.adj[r.st]++; });
  billAll_().forEach(x => { if (mine[x.o.wo_no] && isBillOk_(x)) bill.ok++; });
  let req = null, reqErr = '';
  try {
    const cr = inv_().cr;
    if (!cr.overview) throw new Error('ต้องอัปเดตไฟล์ Inventory.gs เป็นเวอร์ชันเดียวกับ Code.gs');
    req = cr.overview(period, CR_TYPES, CR_OTHER);
  } catch (e) { reqErr = String(e && e.message || e); console.warn('ภาพรวมคำร้อง: ' + reqErr); }
  return { period: period, today: todayStr_(), rows: Object.keys(rows).map(k => rows[k]), sups: sups, pending: pend, insp: insp, bill: bill, req: req, reqErr: reqErr };
}

// ===================== ผู้ใช้ / สิทธิ์ / ข้อมูลพื้นฐาน =====================
function listUsers_(user) {
  needApprover_(user);
  const r = reg_();
  const roles = table_('Roles').rows;
  return r.values.map(v => {
    const id = regGet_(r, v, 'รหัสพนักงาน') || regGet_(r, v, 'Username');
    const username = regGet_(r, v, 'Username');
    return { id: id, username: username, name: regGet_(r, v, 'ชื่อ - สกุล'), affil: regGet_(r, v, 'สังกัด'),
      type: regGet_(r, v, 'ประเภทบุคลากร'), status: regGet_(r, v, 'สถานะบัญชี') || ST_OK,
      email: regGet_(r, v, 'อีเมล') ? maskEmail_(regGet_(r, v, 'อีเมล')) : '', role: roleOf_(id, username) };
  }).filter(u => u.username);
}
/** หผ.มต./ผู้ควบคุมระบบ กำหนดสิทธิ์ (ผู้ปฏิบัติงาน / ผู้อนุมัติงาน / ผู้ควบคุมระบบ) ให้ผู้ที่ลงทะเบียนแล้ว */
function setRole_(user, p) {
  needHead_(user);
  const role = [ROLE.APPROVER, ROLE.ADMIN].indexOf(p.role) >= 0 ? p.role : ROLE.WORKER;
  const id = String(p.id || '').trim();
  if (!id) throw new Error('ไม่พบผู้ใช้');
  if (id === headId_()) throw new Error('เปลี่ยนสิทธิ์ หผ.มต. ไม่ได้ (แก้ HEAD_EMP_ID ในชีต Config)');
  return withLock_(() => {
    const r = reg_(), f = regFind_(r, id);
    if (!f) throw new Error('ไม่พบผู้ใช้ในชีต Register');
    if (f.empId === headId_()) throw new Error('เปลี่ยนสิทธิ์ หผ.มต. ไม่ได้ (แก้ HEAD_EMP_ID ในชีต Config)');
    if (f.empId === user.id) throw new Error('เปลี่ยนสิทธิ์ของตัวเองไม่ได้');
    const ex = table_('Roles').rows.find(x => x.emp_id === f.empId);
    const rec = { emp_id: f.empId, username: f.username, name: f.name, role: role, active: 'TRUE', updated_at: now_(), updated_by: user.name };
    if (ex) update_('Roles', ex._row, rec); else append_('Roles', rec);
    return true;
  });
}
function delKey_(username) { return 'WDEL_' + Utilities.base64EncodeWebSafe(String(username || '').toLowerCase(), Utilities.Charset.UTF_8).slice(0, 200); }
/** ลบบัญชีผู้ใช้ออกจากชีต Register (2026-12-25.5) เฉพาะ หผ.มต./ผู้ควบคุมระบบ
 *  Register ใช้ร่วมกัน 3 ระบบ บัญชีจึงใช้ไม่ได้ทั้ง Dashboard และระบบพัสดุด้วย · ใบสั่งงานเดิมไม่ถูกแก้
 *  p.check = true: ยังไม่ลบ คืนจำนวนใบสั่งงานที่ยังไม่ปิดของผู้ใช้นี้ ให้หน้าเว็บแสดงก่อนยืนยัน */
function deleteUser_(user, p) {
  needHead_(user);
  const key = String(p.username || '').trim().toLowerCase();
  if (!key) throw new Error('ไม่พบผู้ใช้');
  return withLock_(() => {
    const r = reg_(), hits = [];
    r.values.forEach((v, i) => { if (regGet_(r, v, 'Username').toLowerCase() === key) hits.push(i); });
    if (!hits.length) throw new Error('ไม่พบผู้ใช้ในชีต Register (อาจถูกลบไปแล้ว)');
    if (hits.length > 1) throw new Error('มี Username นี้ซ้ำกัน ' + hits.length + ' แถวในชีต Register กรุณาลบแถวที่ไม่ใช้ในชีตเอง');
    const rec = r.values[hits[0]], row = hits[0] + 2;
    const username = regGet_(r, rec, 'Username'), empId = regGet_(r, rec, 'รหัสพนักงาน') || username, name = regGet_(r, rec, 'ชื่อ - สกุล');
    if (empId === headId_()) throw new Error('ลบบัญชี หผ.มต. ไม่ได้');
    if (empId === user.id || key === String(user.username).toLowerCase()) throw new Error('ลบบัญชีของตัวเองไม่ได้');
    const same = x => String(x.username || '').toLowerCase() === key;
    if (p.check) {
      const s = table_('Staff').rows.find(x => x.staff_id === empId || same(x));
      const open = table_('Orders').rows.filter(o => [ST.CLOSED, ST.CANCELLED].indexOf(o.status) < 0);
      return { name: name, username: username, own: open.filter(o => o.created_by_id === empId || (s && o.supervisor_id === s.staff_id)).length,
        approving: open.filter(o => o.approver_id === empId && o.status !== ST.PENDING).length };
    }
    const sheet = r.sheet;
    // ระบบอื่นเขียนชีตนี้ได้โดยไม่ผ่านล็อกของเรา: อ่านแถวซ้ำก่อนลบ กันลบผิดคน
    if (String(sheet.getRange(row, r.c['Username'] + 1, 1, 1).getValues()[0][0]).trim() !== username) throw new Error('ชีต Register เพิ่งถูกแก้ไข กรุณาลองอีกครั้ง');
    sheet.deleteRow(row);
    // ถอนสิทธิ์พิเศษ: ถ้าลงทะเบียนใหม่จะเริ่มที่ผู้ปฏิบัติงาน
    table_('Roles').rows.filter(x => x.emp_id === empId || same(x))
      .forEach(x => update_('Roles', x._row, { role: ROLE.WORKER, active: 'FALSE', updated_at: now_(), updated_by: user.name }));
    const c = CacheService.getScriptCache();
    c.put(delKey_(username), '1', 21600);   // หลุดจากระบบทันทีถ้ากำลังใช้งานอยู่
    c.remove('PENDING_USERS');
    authLog_(username, 'DELETE_USER', '', name + ' BY ' + user.name);
    return { name: name, username: username };
  });
}
function pendingUsers_(user) {
  needApprover_(user);
  const r = reg_();
  return r.values.filter(v => regGet_(r, v, 'สถานะบัญชี') === ST_PENDING).map(v => ({
    username: regGet_(r, v, 'Username'), name: regGet_(r, v, 'ชื่อ - สกุล'), empId: regGet_(r, v, 'รหัสพนักงาน'),
    affil: regGet_(r, v, 'สังกัด'), type: regGet_(r, v, 'ประเภทบุคลากร'), registeredAt: regGet_(r, v, 'วันที่ลงทะเบียน'),
    email: regGet_(r, v, 'อีเมล') ? maskEmail_(regGet_(r, v, 'อีเมล')) : ''
  }));
}
function decideUser_(user, p) {
  needApprover_(user);
  const d = p.decision === 'approve' ? ST_OK : p.decision === 'reject' ? ST_NO : '';
  if (!d) throw new Error('คำสั่งไม่ถูกต้อง');
  return withLock_(() => {
    const r = reg_();
    const i = r.values.findIndex(v => regGet_(r, v, 'Username') === String(p.username));
    if (i < 0) throw new Error('ไม่พบผู้ใช้');
    setRegStatus_(r, i + 2, d);
    authLog_(p.username, d === ST_OK ? 'APPROVE' : 'REJECT', '', 'BY ' + user.name);
    return true;
  });
}
function saveStaff_(user, p) {
  needHead_(user);
  const name = clean_(p.name);
  if (!name) throw new Error('กรุณากรอกชื่อ');
  return withLock_(() => {
    const rows = table_('Staff').rows;
    let id = clean_(p.staff_id);
    const ex = id ? rows.find(x => x.staff_id === id) : null;
    if (!id) { let n = rows.filter(x => /^E\d+$/.test(x.staff_id)).reduce((m, x) => Math.max(m, +x.staff_id.slice(1)), 0); id = 'E' + String(n + 1).padStart(2, '0'); }
    const rec = { staff_id: id, name: name, nickname: clean_(p.nickname), position: clean_(p.position), group: clean_(p.group), active: p.active === false ? 'FALSE' : 'TRUE' };
    if (ex) update_('Staff', ex._row, rec); else append_('Staff', rec);
    return rec;
  });
}
function saveVehicle_(user, p) {
  needHead_(user);
  const plate = clean_(p.plate);
  if (!plate) throw new Error('กรุณากรอกทะเบียน');
  return withLock_(() => {
    const ex = table_('Vehicles').rows.find(x => plateKey_(x.plate) === plateKey_(plate));
    const rec = { plate: plate, type: clean_(p.type) || 'รถยนต์ กฟภ.', active: p.active === false ? 'FALSE' : 'TRUE', note: clean_(p.note) };
    if (ex) update_('Vehicles', ex._row, rec); else append_('Vehicles', rec);
    return rec;
  });
}

// ===================== ข้อมูลผู้ใช้ไฟฟ้า (ค้นจาก CA / PEA No.) =====================
/* อ่านไฟล์ล่าสุดในโฟลเดอร์ CUSTOMER_FOLDER_ID (XLSX ที่ export จากระบบ, Google Sheet หรือ CSV)
 * หัวตารางที่ใช้: หมายเลขผู้ใช้ไฟ, ชื่อ, ที่อยู่, หมายเลข PEA  อัปโหลดไฟล์ใหม่ทับ/เพิ่มในโฟลเดอร์ ระบบใช้ไฟล์ที่แก้ไขล่าสุด */
const CUSTOMER_FOLDER_DEFAULT = '1iueAoQAQC-iuc0NVVLhm_XdofAkosT4r';   // 2026-12-21.5: โฟลเดอร์ไฟล์ TXT (เดิม 1hXHM4P72D5GQhQbjfQF7iVhr7cj0K0vj = EXPORT.XLSX)
const METER_TYPES = { '1P2W': '1 เฟส 2 สาย', '3P4W': '3 เฟส 4 สาย', '3P4W_CT': '3 เฟส 4 สาย ประกอบ CT แรงต่ำ', '3P3W_CTVT': '3 เฟส 3 สาย ประกอบ CT/VT แรงสูง' };
const CUST_TTL = 6 * 60 * 60, CUST_VER = 'v2';   // เปลี่ยน CUST_VER เมื่อรูปแบบข้อมูลเปลี่ยน
function peaNo_(s) { const t = clean_(s).replace(/\s+/g, ''); return /^\d+$/.test(t) ? t.replace(/^0+(?=\d)/, '') : t; }
function custKey_(s) { return String(s == null ? '' : s).toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^0+/, ''); }
function xmlText_(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (m, h) => String.fromCharCode(parseInt(h, 16))).replace(/&#(\d+);/g, (m, d) => String.fromCharCode(+d)).replace(/&amp;/g, '&');
}
/** อ่าน XLSX (ชีตแรก) เป็นตาราง 2 มิติ ด้วย Utilities.unzip ไม่ต้องแปลงไฟล์ ไม่ต้องเปิดบริการเพิ่ม */
function readXlsx_(blob) {
  const parts = {};
  Utilities.unzip(blob.setContentType('application/zip')).forEach(b => { parts[b.getName()] = b; });
  const sst = [];
  if (parts['xl/sharedStrings.xml']) {
    const x = parts['xl/sharedStrings.xml'].getDataAsString('UTF-8');
    const re = /<si>([\s\S]*?)<\/si>/g; let m;
    while ((m = re.exec(x))) { let t = ''; const r2 = /<t[^>]*>([\s\S]*?)<\/t>/g; let n; while ((n = r2.exec(m[1]))) t += n[1]; sst.push(xmlText_(t)); }
  }
  const name = Object.keys(parts).filter(k => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort()[0];
  if (!name) throw new Error('ไฟล์ XLSX ไม่มีชีตข้อมูล');
  const x = parts[name].getDataAsString('UTF-8'), rows = [];
  const colN = ref => { let n = 0; for (let i = 0; i < ref.length; i++) n = n * 26 + ref.charCodeAt(i) - 64; return n - 1; };
  const rr = /<row[^>]*>([\s\S]*?)<\/row>/g; let m;
  while ((m = rr.exec(x))) {
    const row = [], cr = /<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g; let c;
    while ((c = cr.exec(m[1]))) {
      const attrs = c[1], body = c[2] || '', ref = (attrs.match(/r="([A-Z]+)\d+"/) || [])[1];
      const t = (attrs.match(/t="(\w+)"/) || [])[1], v = (body.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      let val = '';
      if (t === 's') val = sst[+v] || '';
      else if (t === 'inlineStr') { const r2 = /<t[^>]*>([\s\S]*?)<\/t>/g; let n; while ((n = r2.exec(body))) val += xmlText_(n[1]); }
      else if (v != null) val = xmlText_(v);
      row[ref ? colN(ref) : row.length] = val;
    }
    rows.push(Array.from(row, v => v == null ? '' : v));
  }
  return rows;
}
function custFile_() {
  const id = custFolderId_();
  let folder;
  try { folder = DriveApp.getFolderById(id); } catch (e) { throw new Error('เปิดโฟลเดอร์ข้อมูลผู้ใช้ไฟฟ้าไม่ได้ (ตรวจสอบ CUSTOMER_FOLDER_ID ในชีต Config และสิทธิ์ของบัญชีที่ Deploy)'); }
  const it = folder.getFiles(); let best = null;
  while (it.hasNext()) {
    const f = it.next(), mt = f.getMimeType(), nm = f.getName();
    if (f.isTrashed && f.isTrashed()) continue;
    if (!(mt === MimeType.GOOGLE_SHEETS || /\.xlsx$/i.test(nm) || /\.csv$/i.test(nm) || /spreadsheetml|csv/.test(mt))) continue;
    if (!best || f.getLastUpdated() > best.getLastUpdated()) best = f;
  }
  if (!best) throw new Error('ไม่พบไฟล์ข้อมูลผู้ใช้ไฟฟ้า (XLSX/Google Sheet/CSV) ในโฟลเดอร์');
  return best;
}
/* ===================== ฐานข้อมูลผู้ใช้ไฟฟ้าจากไฟล์ TXT (รายงาน ZDMR101 หลายไฟล์ในโฟลเดอร์) — 2026-12-21.5 =====================
 * โฟลเดอร์ CUSTOMER_FOLDER_ID มีไฟล์ .txt (001.txt, 002.txt, …) → ระบบอ่านทุกไฟล์ แปลงเป็นตารางดัชนีใน Google Sheet
 * "ฐานข้อมูลผู้ใช้ไฟฟ้า (ระบบสร้างจากไฟล์ TXT)" ในโฟลเดอร์เดียวกัน (สร้างครั้งแรกด้วยฟังก์ชัน rebuildCustomerIndex)
 * ข้อมูลมีราวแสนราย จึงไม่ส่งทั้งชุดให้หน้าเว็บ ค้นที่ server ทีละหมายเลข/ทีละชุด (แคชเป็นกลุ่มตามเลข 2 หลักท้าย)
 * ถ้าโฟลเดอร์ไม่มี .txt ใช้แบบเดิม (ไฟล์ XLSX/Google Sheet/CSV ล่าสุด ไฟล์เดียว) */
const CIX_HEAD = ['bucket', 'pea_key', 'ca_key', 'ca', 'name', 'addr', 'pea', 'mru', 'meter'];
/* กลุ่ม = เลข 2 หลักท้ายของหมายเลข (00-99, ไม่มีตัวเลข = '--') ตารางดัชนีเรียงตามกลุ่ม → ค้นแต่ละครั้งอ่านแค่ช่วงแถวของกลุ่มนั้น (~1,000 แถว) */
const CIX_B = k => { const d = String(k || '').replace(/\D/g, ''); return d ? ('0' + d).slice(-2) : '--'; };
/** โฟลเดอร์ข้อมูลผู้ใช้ไฟ: Config CUSTOMER_FOLDER_ID ; ค่าเดิม (โฟลเดอร์ EXPORT.XLSX) เปลี่ยนเป็นโฟลเดอร์ไฟล์ TXT ให้อัตโนมัติ (prad 2026-12-21) */
function custFolderId_() { const v = String(config_().CUSTOMER_FOLDER_ID || '').trim(); return !v || v === '1hXHM4P72D5GQhQbjfQF7iVhr7cj0K0vj' ? CUSTOMER_FOLDER_DEFAULT : v; }
function custTxtFiles_() {
  const c = CacheService.getScriptCache(), k = 'CTXT_LIST';
  const got = c.get(k); if (got) return JSON.parse(got);
  const id = custFolderId_();
  let folder; try { folder = DriveApp.getFolderById(id); } catch (e) { return []; }
  const it = folder.getFiles(), out = [];
  while (it.hasNext()) {
    const f = it.next(), nm = f.getName();
    if (f.isTrashed && f.isTrashed()) continue;
    if (/\.txt$/i.test(nm)) out.push({ id: f.getId(), name: nm, t: f.getLastUpdated().getTime() });
  }
  out.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  c.put(k, JSON.stringify(out), 10 * 60);
  return out;
}
function custTxtMode_() { return custTxtFiles_().length > 0; }
function custTxtSig_(files) { return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, files.map(f => f.id + ':' + f.t).join('|'))).slice(0, 16); }
/** อ่านข้อความไฟล์: UTF-8 ถ้าอ่านได้ ไม่งั้นภาษาไทย TIS-620 / windows-874 (ไฟล์จาก SAP) */
function custTxtText_(blob) {
  let s = blob.getDataAsString('UTF-8');
  if (s.charCodeAt(0) === 0xFEFF) s = s.slice(1);
  if ((s.slice(0, 50000).match(/\uFFFD/g) || []).length > 3) {
    for (const cs of ['TIS-620', 'windows-874', 'x-windows-874']) { try { s = blob.getDataAsString(cs); break; } catch (e) {} }
  }
  return s;
}
/** แยกรายงานเป็นแถว [pea_key, ca_key, ca, name, addr, pea, mru, meter]
 *  บรรทัดหลัก: ลำดับ MRU ลำดับในสาย CA เลขที่สัญญา ชื่อ ที่อยู่ PEA ยี่ห้อ ผลิตภัณฑ์ METER … ; บรรทัดต่อ (ไม่มีลำดับ) = มิเตอร์ตัวที่ 2 ของรายเดิม (CT/VT ข้าม) */
function custTxtParse_(text, stat) {
  const rows = []; let last = null;
  // 2026-12-21.6: หา PEA จากคำที่มีตัวเลข (ยาว 5 ตัวขึ้นไป) ที่ตามด้วยชื่อยี่ห้อภาษาอังกฤษ (MAHAJAK, K.Y., TC KAIFA…) หรือคำว่า มิเตอร์
  // ไม่พึ่งคำว่า METER เพราะรายงานตัดท้ายบรรทัดตามความกว้างคอลัมน์ (METE, MET, มิเตอร์ Elect…) และมีคำอังกฤษ Electronic คั่น
  const isPea = w => /\d/.test(w) && /^[0-9A-Z\-]{5,14}$/i.test(w);
  const afterPea = w => /^[A-Za-z]/.test(w || '') || /^มิเตอร/.test(w || '');
  const findPea = (toks, from) => { for (let i = from; i < toks.length - 1; i++) if (isPea(toks[i]) && afterPea(toks[i + 1])) return i; return -1; };
  const isCtVt = toks => toks.some(w => /^(CT|VT)\.?$/i.test(w)) || toks.some(w => /^หม้อแปลง/.test(w));
  const ADDR_START = /^(\d|ม\.|หมู่|ซ\.|ซอย|ถ\.|ถนน|ต\.|ตำบล|อ\.|อำเภอ|จ\.|เลขที่|บ้านเลขที่)/;
  String(text).split(/\r?\n/).forEach(line => {
    const t = line.replace(/\t/g, ' ').trim(); if (!t) return;
    const m = t.match(/^(\d{1,7})\s+([A-Z]{2,6}\d{2,6})\s+(\d{3,8})\s+(\d{9,13})\s+(\d{6,13})\s+(.+)$/);
    if (m) {
      stat.lines++;
      const toks = m[6].split(/\s+/), pi = findPea(toks, 1);
      if (pi < 0) stat.failed++;   // ไม่พบ PEA: เก็บไว้ค้นตาม CA ได้ และเก็บตัวอย่างไว้ตรวจรูปแบบ
      if (pi < 0 && stat.sample.length < 5) stat.sample.push(t.slice(0, 160));
      const na = pi >= 0 ? toks.slice(0, pi) : toks;
      let ai = na.findIndex((w, k) => k > 0 && ADDR_START.test(w)); if (ai < 0) ai = na.length;
      const ad = na.slice(ai); if (pi >= 0 && ad.length > 1 && /^\d{1,4}$/.test(ad[ad.length - 1])) ad.pop();   // รหัสไปรษณีย์ที่ถูกตัด (52, 521)
      const r = { ca: m[4], name: na.slice(0, ai).join(' '), addr: ad.join(' '), mru: m[2], meter: pi >= 0 ? toks.slice(pi + 1).join(' ') : '' };
      rows.push([pi >= 0 ? custKey_(toks[pi]) : '', custKey_(r.ca), r.ca, r.name, r.addr, pi >= 0 ? peaNo_(toks[pi]) : '', r.mru, r.meter]);
      last = r; last.peas = pi >= 0 ? [custKey_(toks[pi])] : [];
      return;
    }
    if (!last) return;
    const toks = t.split(/\s+/);   // บรรทัดต่อ: มิเตอร์ตัวเพิ่มของผู้ใช้ไฟรายเดิม (CT/VT ข้าม)
    if (!isPea(toks[0]) || !afterPea(toks[1]) || isCtVt(toks)) return;
    const k = custKey_(toks[0]); if (last.peas.indexOf(k) >= 0) return;
    last.peas.push(k);
    rows.push([k, custKey_(last.ca), last.ca, last.name, last.addr, peaNo_(toks[0]), last.mru, toks.slice(1).join(' ')]);
  });
  return rows;
}
function custIdxBook_(create) {
  const P = PropertiesService.getScriptProperties();
  let id = P.getProperty('CUST_IDX_ID'), ss = null;
  if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; } }
  if (!ss && create) {
    ss = SpreadsheetApp.create('ฐานข้อมูลผู้ใช้ไฟฟ้า (ระบบสร้างจากไฟล์ TXT ห้ามแก้ไข)');
    P.setProperty('CUST_IDX_ID', ss.getId());
    try { DriveApp.getFileById(ss.getId()).moveTo(DriveApp.getFolderById(custFolderId_())); } catch (e) { console.warn('ย้ายไฟล์ดัชนีเข้าโฟลเดอร์ไม่ได้: ' + e); }
  }
  return ss;
}
/** สร้าง/อัปเดตดัชนีผู้ใช้ไฟจากไฟล์ TXT ทั้งหมด (รันเองจากเมนู Run ครั้งแรก หลังจากนั้นระบบรันต่อเองเมื่อไฟล์ในโฟลเดอร์เปลี่ยน)
 *  ทำต่อจากที่ค้างได้: ถ้าใกล้หมดเวลา 6 นาที จะตั้ง Trigger ให้รันต่อใน 1 นาที */
function rebuildCustomerIndex() { MEMO_ = {}; CacheService.getScriptCache().remove('CTXT_LIST'); const r = custIdxBuild_(true); console.log(JSON.stringify(r)); return r; }
function custIndexContinue() {
  try { ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction && t.getHandlerFunction() === 'custIndexContinue').forEach(t => ScriptApp.deleteTrigger(t)); } catch (e) {}
  MEMO_ = {}; custIdxBuild_(false);
}
function custIdxBuild_(fresh) {
  const P = PropertiesService.getScriptProperties(), files = custTxtFiles_(), t0 = Date.now();
  if (!files.length) return { ok: false, msg: 'โฟลเดอร์ข้อมูลผู้ใช้ไฟฟ้าไม่มีไฟล์ .txt' };
  const sig = custTxtSig_(files);
  let st = JSON.parse(P.getProperty('CUST_BUILD') || 'null');
  if (fresh || !st || st.sig !== sig) st = { sig: sig, i: 0, rows: 0, failed: 0, lines: 0, sample: [] };
  const ss = custIdxBook_(true);
  // build = เรียงตามกลุ่ม PEA (ค้นตาม PEA) ; buildc = เรียงตามกลุ่ม CA (ค้นตาม CA)
  let sh = ss.getSheetByName('build'), shc = ss.getSheetByName('buildc');
  if (st.i === 0 || !sh || !shc) {
    st.i = 0; st.rows = 0; st.failed = 0; st.lines = 0; st.sample = [];
    [sh, shc].forEach(x => { if (x) ss.deleteSheet(x); });
    sh = ss.insertSheet('build'); shc = ss.insertSheet('buildc');
    [sh, shc].forEach(x => x.getRange(1, 1, 1, CIX_HEAD.length).setValues([CIX_HEAD]));
  }
  const put = (x, rows) => { for (let k = 0; k < rows.length; k += 5000) { const part = rows.slice(k, k + 5000), at = x.getLastRow() + 1; x.getRange(at, 1, part.length, CIX_HEAD.length).setNumberFormat('@').setValues(part); } };
  for (; st.i < files.length; st.i++) {
    if (Date.now() - t0 > 4 * 60 * 1000) {
      P.setProperty('CUST_BUILD', JSON.stringify(st));
      try { ScriptApp.newTrigger('custIndexContinue').timeBased().after(60 * 1000).create(); } catch (e) { console.warn(e); }
      return { ok: false, partial: true, done: st.i, files: files.length, rows: st.rows };
    }
    const stat = { lines: 0, failed: 0, sample: st.sample };
    const rows = custTxtParse_(custTxtText_(DriveApp.getFileById(files[st.i].id).getBlob()), stat);
    st.lines += stat.lines; st.failed += stat.failed;
    put(sh, rows.filter(r => r[0]).map(r => [CIX_B(r[0])].concat(r)));
    put(shc, rows.filter(r => r[1]).map(r => [CIX_B(r[1])].concat(r)));
    st.rows += rows.length;
  }
  // เรียงตามกลุ่ม แล้วจำช่วงแถวของแต่ละกลุ่ม
  const ranges = { P: {}, C: {} };
  [[sh, 'P'], [shc, 'C']].forEach(([x, kind]) => {
    const n = x.getLastRow() - 1; if (n <= 0) return;
    x.getRange(2, 1, n, CIX_HEAD.length).sort({ column: 1, ascending: true });
    const col = x.getRange(2, 1, n, 1).getDisplayValues();
    let cur = null, start = 0;
    for (let i = 0; i <= n; i++) { const b = i < n ? String(col[i][0]) : null; if (b !== cur) { if (cur !== null) ranges[kind][cur] = [start + 2, i - start]; cur = b; start = i; } }
  });
  ['idx', 'cax'].forEach(nm => { const old = ss.getSheetByName(nm); if (old) ss.deleteSheet(old); });
  sh.setName('idx'); shc.setName('cax');
  P.deleteProperty('CUST_BUILD');
  P.setProperty('CUST_IDX_RANGES', JSON.stringify(ranges));
  const info = { sig: sig, rows: st.rows, lines: st.lines, failed: st.failed, sample: st.sample.slice(0, 5), files: files.map(f => f.name).join(', '), built: now_() };
  P.setProperty('CUST_IDX_INFO', JSON.stringify(info));
  P.deleteProperty('CUST_IDX_KICK');
  // อุ่นแคชทุกกลุ่มไว้ล่วงหน้า (ไม่ให้ผู้ใช้คนแรกรอ)
  try { MEMO_ = {}; custWarmAll_(info); } catch (e) { console.warn('อุ่นแคช: ' + e); }
  return Object.assign({ ok: true, sec: Math.round((Date.now() - t0) / 1000) }, info);
}
function custIdxInfo_() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('CUST_IDX_INFO') || 'null'); } catch (e) { return null; } }
/** ไฟล์ในโฟลเดอร์เปลี่ยน → ใช้ดัชนีเดิมไปก่อน แล้วตั้ง Trigger ให้สร้างใหม่เบื้องหลัง (ครั้งเดียว) */
function custIdxKick_(info) {
  const files = custTxtFiles_(); if (!files.length) return;
  const sig = custTxtSig_(files), P = PropertiesService.getScriptProperties();
  if (info && info.sig === sig) return;
  if (P.getProperty('CUST_IDX_KICK') === sig || (JSON.parse(P.getProperty('CUST_BUILD') || 'null') || {}).sig === sig) return;
  P.setProperty('CUST_IDX_KICK', sig);
  try { ScriptApp.newTrigger('custIndexContinue').timeBased().after(30 * 1000).create(); } catch (e) { console.warn('ตั้ง Trigger สร้างดัชนีไม่ได้: ' + e); }
}
/** แถวของกลุ่มหนึ่ง (kind P = ตาม PEA, C = ตาม CA) → {key: row | [rows]} : หน่วยความจำ → CacheService → อ่านเฉพาะช่วงแถวของกลุ่มในชีต */
function custBucket_(info, kind, b) {
  MEMO_.__cix = MEMO_.__cix || {};
  const id = kind + b; if (MEMO_.__cix[id]) return MEMO_.__cix[id];
  const key = 'CIX_' + info.sig + String(info.built || '').replace(/\D/g, '') + '_' + id;
  let m = cacheGetBig_(key);
  if (!m) {
    if (!MEMO_.__cixR) MEMO_.__cixR = JSON.parse(PropertiesService.getScriptProperties().getProperty('CUST_IDX_RANGES') || '{"P":{},"C":{}}');
    const rg = (MEMO_.__cixR[kind] || {})[b];
    m = {};
    if (rg && rg[1] > 0) {
      if (!MEMO_.__cixS) { const ss = custIdxBook_(false); MEMO_.__cixS = { P: ss && ss.getSheetByName('idx'), C: ss && ss.getSheetByName('cax') }; }
      const sh = MEMO_.__cixS[kind];
      if (!sh) throw new Error('ไม่พบตารางดัชนีผู้ใช้ไฟฟ้า ให้ผู้ดูแลรันฟังก์ชัน rebuildCustomerIndex');
      sh.getRange(rg[0], 1, rg[1], CIX_HEAD.length).getDisplayValues().forEach(r => {
        const row = [r[3], r[4], r[5], r[6], r[7], r[8]];
        if (kind === 'P') { if (r[1] && !m[r[1]]) m[r[1]] = row; } else if (r[2]) (m[r[2]] = m[r[2]] || []).push(row);
      });
    }
    cachePutBig_(key, m, CUST_TTL);
  }
  return (MEMO_.__cix[id] = m);
}
/** อุ่นแคชทุกกลุ่ม: หลังสร้างดัชนี และ Trigger warmCustomerCache (แนะนำทุก 5 ชม. แคชอยู่ได้ 6 ชม.) */
function custWarmAll_(info) {
  const R = JSON.parse(PropertiesService.getScriptProperties().getProperty('CUST_IDX_RANGES') || '{"P":{},"C":{}}');
  ['P', 'C'].forEach(kind => Object.keys(R[kind] || {}).forEach(b => custBucket_(info, kind, b)));
}
/** ค้นผู้ใช้ไฟชุดหนึ่ง → { pea: {key: row}, ca: {key: [rows]} } row = [ca, name, addr, pea, mru, meter] */
function custLookup_(peas, cas) {
  const P = [].concat(peas || []).map(custKey_).filter(Boolean), C = [].concat(cas || []).map(custKey_).filter(Boolean);
  const out = { pea: {}, ca: {} };
  if (!P.length && !C.length) return out;
  if (!custTxtMode_()) {
    const d = customers_(), ps = {}, cs = {}; P.forEach(k => { ps[k] = 1; }); C.forEach(k => { cs[k] = 1; });
    d.rows.forEach(r => { const pk = custKey_(r[3]), ck = custKey_(r[0]);
      if (ps[pk] && !out.pea[pk]) out.pea[pk] = [r[0], r[1], r[2], r[3], '', ''];
      if (cs[ck]) (out.ca[ck] = out.ca[ck] || []).push([r[0], r[1], r[2], r[3], '', '']); });
    return out;
  }
  const info = custIdxInfo_();
  custIdxKick_(info);
  if (!info) throw new Error('ฐานข้อมูลผู้ใช้ไฟฟ้า (ไฟล์ TXT) ยังไม่ได้สร้างดัชนี ให้ผู้ดูแลรันฟังก์ชัน rebuildCustomerIndex ใน Apps Script หนึ่งครั้ง');
  P.forEach(k => { const r = custBucket_(info, 'P', CIX_B(k))[k]; if (r) out.pea[k] = r; });
  C.forEach(k => { const r = custBucket_(info, 'C', CIX_B(k))[k]; if (r) out.ca[k] = r; });
  return out;
}
/** ค้นทีละชุดจากหน้าเว็บ (เช่น นำเข้าไฟล์ใบงาน): {peas:[…]} → {map: {pea_key: {ca,name,addr,pea,mru,meter}}} */
function lookupCustomers_(user, p) {
  const r = custLookup_([].concat(p.peas || []).slice(0, 2000), [].concat(p.cas || []).slice(0, 2000)), map = {}, byCa = {};
  const o = x => ({ ca: x[0], name: x[1], addr: x[2], pea: x[3], mru: x[4], meter: x[5] });
  Object.keys(r.pea).forEach(k => { map[k] = o(r.pea[k]); });
  Object.keys(r.ca).forEach(k => { byCa[k] = r.ca[k].map(o); });
  return { map: map, byCa: byCa };
}
/* ----- ข้อมูลมิเตอร์ที่มีอยู่แล้ว เติมให้ในช่องบันทึกผล (2026-12-26.3, prad) ----- */
/** ข้อความมิเตอร์จากทะเบียนผู้ใช้ไฟฟ้า เช่น "MAHAJAK มิเตอร์ METER 1 P 2 W 220 V. 15(45) A." → {brand, mtype, volt, amp}
 *  รายงานตัดท้ายบรรทัดตามความกว้างคอลัมน์ จึงใส่เฉพาะส่วนที่อ่านได้ครบ ส่วนที่ขาดหรือกำกวมเว้นว่างไว้ให้ผู้ใช้กรอก */
function meterText_(text) {
  const t = clean_(text).replace(/\s+/g, ' ').toUpperCase(), out = {};
  if (!t || /หม้อแปลง|(^|\s)(CT|VT)\.?(\s|$)/.test(t)) return out;
  const raw = t.split(/มิเตอ|\sMETER|\sELEC/)[0].trim(), key = x => x.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (/[A-Z]/.test(raw) && raw.length <= 40) out.brand = METER_BRANDS.find(b => key(b) === key(raw)) || raw;
  const w = t.match(/(\d) ?P\.? ?(\d) ?W/), a = t.match(/(\d+) ?\( ?(\d+) ?\)/) || t.match(/V\.? (\d+) ?A\b/), v = t.match(/W\.? ?([\d\/]+) ?V/);
  if (a) out.amp = a[2] ? a[1] + '(' + a[2] + ')' : a[1];
  if (v) out.volt = v[1];
  if (w) { const k = w[1] + 'P' + w[2] + 'W';
    if (k === '1P2W' || k === '3P3W') out.mtype = k === '1P2W' ? k : '3P3W_CTVT';
    else if (k === '3P4W' && a) out.mtype = !a[2] || out.amp === '5(6)' ? '3P4W_CT' : '3P4W'; }   // 5 A และ 5(6) = ต่อผ่าน CT ; ไม่ทราบขนาด = ไม่เดา
  return out;
}
const METER_KEEP = ['mtype', 'brand', 'amp', 'volt', 'model', 'k'];   // ข้อมูลประจำตัวมิเตอร์ (ไม่รวมค่าที่วัดแต่ละครั้งและตราตะกั่ว)
/** {wo_no} → {หมายเลข PEA: {mtype, brand, amp, volt, model, k, src: [ที่มา]}} เฉพาะรายการที่ยังไม่มีผลตรวจ
 *  ใช้ผลตรวจครั้งล่าสุดของมิเตอร์ตัวเดียวกันในระบบก่อน ช่องที่ยังว่างใช้ทะเบียนผู้ใช้ไฟฟ้า (ไฟล์ TXT) */
function meterInfo_(user, p) {
  const o = findOrder_(p.wo_no);
  if (!canView_(user, o)) throw new Error('คุณไม่มีสิทธิ์ดูรายละเอียดใบสั่งงานนี้');
  const all = table_('OrderItems').rows, mine = all.filter(i => i.wo_no === o.wo_no), out = {}, want = {};
  const add = pea => { const k = custKey_(pea); if (k && !/^CA-/i.test(String(pea))) (want[k] = want[k] || []).push(String(pea)); };
  mine.filter(i => !i.meas && !isSwapItem_(o, i)).forEach(i => add(i.pea_no));   // งานสับเปลี่ยน: ช่องตรวจสอบเป็นของมิเตอร์ใหม่ ไม่ใช้ข้อมูลตัวเดิม
  if (!mine.length && !o.ins_meas) add(o.cust_pea);
  const keys = Object.keys(want); if (!keys.length) return out;
  const last = {}, seen = (k, meas, at) => { if (!want[k] || !meas) return; if (!last[k] || String(at) > last[k].at) last[k] = { at: String(at), meas: meas }; };
  const ord = {}; table_('Orders').rows.forEach(x => { ord[x.wo_no] = x; if (x.ins_meas && x.wo_no !== o.wo_no) seen(custKey_(x.cust_pea), x.ins_meas, x.ins_at); });
  all.forEach(i => { if (!i.meas || i.wo_no === o.wo_no) return; const x = ord[i.wo_no] || {};
    if (isSwapItem_(x, i)) seen(custKey_(i.new_pea), i.meas, i.done_at); else seen(custKey_(i.pea_no), i.meas, i.done_at); });
  let reg = {}; try { reg = custLookup_(keys, []).pea; } catch (e) { console.warn('ทะเบียนผู้ใช้ไฟฟ้า: ' + e); }
  keys.forEach(k => {
    const a = last[k] ? parseJson_(last[k].meas, {}) : {}, b = reg[k] ? meterText_(reg[k][5]) : {}, r = { src: [] };
    const from = (x, name) => { let n = 0; METER_KEEP.forEach(f => { if ((r[f] === undefined) && x[f] !== undefined && x[f] !== null && x[f] !== '') { r[f] = x[f]; n++; } }); if (n) r.src.push(name); };
    from(a, 'ผลตรวจครั้งก่อน'); from(b, 'ทะเบียนผู้ใช้ไฟฟ้า');
    if (r.src.length) want[k].forEach(pea => { out[pea] = r; });
  });
  return out;
}
/** ตารางผู้ใช้ไฟ [ca, name, addr, pea] แคชไว้ 6 ชม. เปลี่ยนไฟล์ในโฟลเดอร์แล้วจะอ่านใหม่อัตโนมัติ (เช็กทุก 10 นาที) */
function customers_() {
  if (MEMO_.__cust) return MEMO_.__cust;
  const c = CacheService.getScriptCache();
  let sig = c.get('CUST_SIG'), f = null;
  if (!sig) { f = custFile_(); sig = f.getId() + '_' + f.getLastUpdated().getTime(); c.put('CUST_SIG', sig, 10 * 60); }
  let data = cacheGetBig_('CUST_' + CUST_VER + sig);
  if (!data) {
    f = f || custFile_();
    const mt = f.getMimeType();
    const rows = mt === MimeType.GOOGLE_SHEETS ? SpreadsheetApp.openById(f.getId()).getSheets()[0].getDataRange().getDisplayValues()
      : /\.csv$/i.test(f.getName()) || /csv/.test(mt) ? Utilities.parseCsv(f.getBlob().getDataAsString('UTF-8')) : readXlsx_(f.getBlob());
    const hi = rows.findIndex(r => r.some(v => /หมายเลขผู้ใช้ไฟ/.test(v)) && r.some(v => /หมายเลข\s*PEA/i.test(v)));
    if (hi < 0) throw new Error('ไฟล์ข้อมูลผู้ใช้ไฟฟ้าต้องมีหัวคอลัมน์ "หมายเลขผู้ใช้ไฟ" และ "หมายเลข PEA"');
    const h = rows[hi].map(v => String(v).trim());
    const ix = re => h.findIndex(v => re.test(v));
    const iCa = ix(/หมายเลขผู้ใช้ไฟ/), iPea = ix(/หมายเลข\s*PEA/i), iName = ix(/^ชื่อ/), iAddr = ix(/^ที่อยู่/);
    data = { sig: sig, file: f.getName(), updated: Utilities.formatDate(f.getLastUpdated(), TZ, 'yyyy-MM-dd HH:mm'), rows: [] };
    for (let r = hi + 1; r < rows.length; r++) {
      const x = rows[r], ca = String(x[iCa] || '').trim(), pea = String(x[iPea] || '').trim();
      if (!ca && !pea) continue;
      data.rows.push([ca, iName >= 0 ? clean_(x[iName]) : '', iAddr >= 0 ? clean_(x[iAddr]) : '', peaNo_(pea)]);
    }
    cachePutBig_('CUST_' + CUST_VER + sig, data, CUST_TTL);
  }
  return (MEMO_.__cust = data);
}
/** ค้นหาผู้ใช้ไฟจาก CA และ/หรือ PEA No. (ไม่สนเลข 0 นำหน้า ช่องว่าง ขีด) */
function lookupCustomer_(user, p) {
  const ca = custKey_(p.ca), pea = custKey_(p.pea);
  if (!ca && !pea) throw new Error('กรุณากรอกหมายเลขผู้ใช้ไฟฟ้า (CA) หรือหมายเลขมิเตอร์ (PEA No.)');
  if (custTxtMode_()) {
    const r = custLookup_(pea ? [pea] : [], ca ? [ca] : []), info = custIdxInfo_() || {};
    const byCa = ca ? r.ca[ca] || [] : [], byPea = pea && r.pea[pea] ? [r.pea[pea]] : [];
    let rows = ca && pea ? byCa.filter(x => custKey_(x[3]) === pea) : ca ? byCa : byPea, partial = false;
    if (!rows.length && ca && pea) { rows = byCa.concat(byPea); partial = rows.length > 0; }
    return { matches: rows.slice(0, 20).map(x => ({ ca: x[0], name: x[1], addr: x[2], pea: x[3], mru: x[4] })), partial: partial, file: 'ไฟล์ TXT ' + (info.files || ''), updated: info.built || '', total: info.rows || 0 };
  }
  const d = customers_();
  const hit = r => (!ca || custKey_(r[0]) === ca) && (!pea || custKey_(r[3]) === pea);
  let rows = d.rows.filter(hit), partial = false;
  if (!rows.length && ca && pea) { rows = d.rows.filter(r => custKey_(r[0]) === ca || custKey_(r[3]) === pea); partial = rows.length > 0; }
  return { matches: rows.slice(0, 20).map(r => ({ ca: r[0], name: r[1], addr: r[2], pea: r[3] })), partial: partial, file: d.file, updated: d.updated, total: d.rows.length };
}
/** ส่งข้อมูลผู้ใช้ไฟทั้งชุดให้หน้าเว็บเก็บไว้ในเครื่อง (ค้นหาได้ทันทีโดยไม่ต้องเรียก server ทุกครั้ง)
 *  ถ้าหน้าเว็บมีชุดเดิมอยู่แล้ว (sig ตรงกัน) ตอบแค่ same:true */
function customerData_(user, p) {
  // ฐานข้อมูลจากไฟล์ TXT มีราวแสนราย: ไม่ส่งทั้งชุด หน้าเว็บค้นที่ server (big:true)
  if (custTxtMode_()) { const info = custIdxInfo_() || {}; custIdxKick_(info.sig ? info : null); return { big: true, sig: 'TXT_' + (info.sig || ''), file: 'ไฟล์ TXT ' + (info.files || ''), updated: info.built || '', total: info.rows || 0 }; }
  const d = customers_();
  if (p && p.sig && p.sig === d.sig) return { same: true, sig: d.sig };
  return { sig: d.sig, file: d.file, updated: d.updated, rows: d.rows };
}
/** ตั้ง Trigger รายชั่วโมงให้ฟังก์ชันนี้ เพื่อให้แคชข้อมูลผู้ใช้ไฟพร้อมเสมอ (ไม่ต้องรออ่านไฟล์ตอนมีคนค้นครั้งแรก) */
function warmCustomerCache() { MEMO_ = {}; if (custTxtMode_()) { const t = Date.now(), info = custIdxInfo_(); if (info) custWarmAll_(info); console.log('อุ่นแคชดัชนีผู้ใช้ไฟ ' + (Date.now() - t) + ' ms'); console.log('ดัชนีผู้ใช้ไฟ (TXT) ' + JSON.stringify(custIdxInfo_())); return; } const d = customers_(); console.log('ข้อมูลผู้ใช้ไฟ ' + d.rows.length + ' ราย จาก ' + d.file); }
/** รันเองหลังอัปโหลดไฟล์ข้อมูลผู้ใช้ไฟใหม่ ถ้าต้องการให้ใช้ทันที */
function clearCustomerCache() { CacheService.getScriptCache().remove('CUST_SIG'); CacheService.getScriptCache().remove('CTXT_LIST'); console.log('ล้างแคชข้อมูลผู้ใช้ไฟแล้ว'); }

// ===================== การปรับปรุงค่าไฟฟ้า (2026-12-25.3, กติกาของ prad) =====================
/* ใบสั่งตรวจสอบมิเตอร์รายใหญ่ (4.3) และรายย่อย (4.5) ที่ผลเป็น มิเตอร์ชำรุด (รวมไฟรั่วลงดิน) หรือละเมิดการใช้ไฟฟ้า ขึ้นในเมนูนี้เองเมื่อผู้อนุมัติปิดงานแล้ว
 * ทั้งเมนู (สองแถบ ตัวเลขนับ และตัวเลขที่เมนู) ใช้เฉพาะใบสถานะ CLOSED (2026-12-25.10) ; สถานะที่ ผบร. เลือกไว้ก่อนใบปิดยังอยู่ในชีต BillAdj และแสดงเมื่อใบปิด
 * 1 รายการ = 1 ใบสั่งย่อย (ใบที่ไม่มีใบสั่งย่อย = 1 รายการ pea_no ว่างในชีต BillAdj)
 * สถานะ: NEW (แดง) ยังไม่รับทราบ → ACK (เหลือง) รับทราบแล้ว → DONE (เขียว) ปรับปรุงค่าไฟแล้ว ; ผบร. เป็นผู้เลือก */
const BILL_CATS = ['4.3', '4.5'], BILL_INS = ['DAMAGED', 'VIOLATION'], BILL_ST = { NEW: 'ยังไม่รับทราบ', ACK: 'รับทราบแล้ว รอปรับปรุงค่าไฟ', DONE: 'ปรับปรุงค่าไฟแล้ว' };
const BILL_LEAK = 'ไฟรั่วลงดิน', BILL_SEARCH_MAX = 100;
function billReady_() {
  const c = CacheService.getScriptCache();
  if (c.get('BILL_SHEET_OK') === APP_VERSION) return;
  withLock_(() => ensureSheet_('BillAdj', SHEETS.BillAdj));
  c.put('BILL_SHEET_OK', APP_VERSION, 21600);
}
/** ลายเซ็นของผลตรวจสอบ: ผลถูกแก้ไขหลัง ผบร. เลือกสถานะไว้ = แจ้งเตือนให้ตรวจทาน */
function billSig_(i) {
  const s = [i.inspect, i.cause, i.result_note, i.meas].map(x => String(x || '')).join('|');
  let h = 0; for (let k = 0; k < s.length; k++) h = (h * 31 + s.charCodeAt(k)) | 0;
  return 'S' + (h >>> 0).toString(36);
}
/** งานตรวจสอบมิเตอร์รายใหญ่/รายย่อย (BILL_CATS) ที่ผู้อนุมัติปิดแล้ว ; หมวดอื่น เช่น หม้อแปลง ติดตั้งมิเตอร์ ไม่แสดงทั้งเมนู (2026-12-26.5, prad): ใบสั่งย่อยละ 1 รายการ, ใบที่ไม่มีใบสั่งย่อย 1 รายการ (ผลระดับใบสั่งงาน) */
function billAll_() {
  const by = {}; table_('OrderItems').rows.forEach(i => { (by[i.wo_no] = by[i.wo_no] || []).push(i); });
  const out = [];
  table_('Orders').rows.filter(o => o.status === ST.CLOSED && BILL_CATS.indexOf(o.category || o.sug_category) >= 0).forEach(o => { const its = by[o.wo_no] || [];
    if (its.length) its.filter(i => !i.re_st).forEach(i => out.push({ o: o, i: i, pea: String(i.pea_no), one: its.length === 1 })); else out.push({ o: o, i: orderIns_(o), pea: '', one: true }); });   // re_st = แก้ไขหลังปิดงาน รออนุมัติใหม่
  return out;
}
function isBill_(x) { return x.i.result === 'DONE' && BILL_INS.indexOf(x.i.inspect) >= 0; }
/** ไม่ต้องปรับปรุงค่าไฟฟ้า (2026-12-25.11): ตรวจสอบมิเตอร์รายใหญ่/รายย่อยแล้วผลเป็นมิเตอร์ทำงานปกติ */
function isBillOk_(x) { return x.i.result === 'DONE' && x.i.inspect === 'NORMAL'; }
function billOut_(x) {
  const o = x.o, i = x.i, code = o.category || o.sug_category, cat = CATEGORIES.find(c => c.code === code);
  const own = x.one || (!!o.cust_pea && custKey_(x.pea) === custKey_(o.cust_pea));   // ข้อมูลผู้ใช้ไฟของใบสั่งหลักใช้แทนได้เมื่อเป็นรายเดียวกัน
  const cu = k => String(i[k] || '').trim() || (own ? o[k] || '' : '');
  return { wo_no: o.wo_no, key: x.pea, pea: x.pea || o.cust_pea || '', new_pea: i.new_pea || '', title: o.title, cat: code, catLabel: cat ? cat.label : '', status: o.status, open_at: o.created_at || '', closed_at: o.closed_at || '', start_at: o.start_at, supervisor: o.supervisor_name,
    ca: cu('cust_ca'), name: cu('cust_name'), addr: cu('cust_addr'), mru: i.cust_mru || '', req_no: i.req_no || '',
    result: i.result, inspect: i.inspect, cause: i.cause, leak: i.cause === BILL_LEAK, note: i.result_note || '', meas: i.meas || '', at: i.done_at || '', by: i.done_by || '' };
}
function billKey_(wo, pea) { return wo + '|' + pea; }
function billRows_() {
  billReady_();
  const st = {}; table_('BillAdj').rows.forEach(b => { st[billKey_(b.wo_no, b.pea_no)] = b; });
  return billAll_().filter(isBill_).map(x => {
    const r = billOut_(x), b = st[billKey_(r.wo_no, x.pea)] || {};
    r.st = BILL_ST[b.status] ? b.status : 'NEW';
    if (r.st !== 'NEW') { r.ack_at = b.ack_at; r.ack_by = b.ack_by; r.changed = b.res_sig !== billSig_(x.i); }
    if (r.st === 'DONE') { r.adj_at = b.adj_at; r.adj_by = b.adj_by; }
    return r;
  }).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}
function needBill_(u) { if (!canBill_(u)) throw new Error('เมนูการปรับปรุงค่าไฟฟ้าใช้ได้เฉพาะ ผจก. รจก. ผมต. และ ผบร.'); }
function billList_(user) {
  needBill_(user);
  const rows = billRows_(), lack = rows.filter(r => !r.ca && r.pea);
  if (lack.length) {   // ใบเดิมที่ไม่ได้เก็บข้อมูลผู้ใช้ไฟไว้: เติมจากฐานข้อมูลผู้ใช้ไฟตามหมายเลข PEA
    try { const m = custLookup_(lack.map(r => r.pea), []).pea; lack.forEach(r => { const c = m[custKey_(r.pea)]; if (c) { r.ca = c[0]; r.name = r.name || c[1]; r.addr = r.addr || c[2]; } }); } catch (e) {}
  }
  return rows;
}
/** ข้อความที่ใช้ค้นหา (หน้าเว็บใช้หลักเดียวกันใน billHit) */
function billHay_(r) {
  return [r.wo_no, r.title, r.catLabel, r.pea, r.new_pea, r.ca, r.name, r.addr, r.mru, r.req_no, r.supervisor, r.by, r.cause, r.note, INSPECT[r.inspect] || '', ST_LABEL[r.status] || ''].join(' ').toLowerCase();
}
/** ค้นบางส่วน: ทุกคำที่พิมพ์ (คั่นด้วยเว้นวรรค) ต้องพบในรายการ ; PEA ที่พิมพ์เลข 0 นำหน้ามาก็พบ */
function billHit_(r, q) {
  const h = billHay_(r), tight = h.replace(/[\s-]/g, ''), pea = ' ' + r.pea + ' ' + r.new_pea;
  return String(q || '').toLowerCase().split(/\s+/).filter(Boolean).every(t => {
    const n = t.replace(/-/g, '');
    return h.indexOf(t) >= 0 || (n && tight.indexOf(n) >= 0) || (/^0+\d+$/.test(n) && pea.indexOf(' ' + n.replace(/^0+/, '')) >= 0);
  });
}
/** ช่วงวันที่ผู้ตรวจสอบปิดใบงาน 'yyyy-MM-dd' รวมวันแรกและวันสุดท้าย ว่าง = ไม่จำกัด (หลักเดียวกับ billIn ในหน้าเว็บ) */
function billIn_(r, from, to) { const d = String(r.closed_at).slice(0, 10); return (!from && !to) || (!!d && (!from || d >= from) && (!to || d <= to)); }
/** แถบ "ใบสั่งงานอื่น": งานตรวจสอบมิเตอร์ที่ปิดแล้วซึ่งไม่อยู่ในสองแถบแรก (ดำเนินการไม่ได้ หรือไม่มีผลตรวจสอบ) ล่าสุดก่อน ส่งครั้งละ 100 รายการ (กดแสดงเพิ่ม = ส่ง limit มากขึ้น)
 *  p.kind: 'ok' = แถบไม่ต้องปรับปรุงค่าไฟฟ้า, 'other' = ใบอื่นที่ไม่อยู่ในสองแถบแรก, ไม่ระบุ (หน้าเว็บรุ่นก่อน) = ทั้งสองแบบรวมกัน */
function billSearch_(user, p) {
  needBill_(user);
  const from = normDate_(p.from), to = normDate_(p.to), max = Math.min(Math.max(parseInt(p.limit, 10) || 0, BILL_SEARCH_MAX), 5000);
  const rows = billAll_().filter(x => p.kind === 'ok' ? isBillOk_(x) : !isBill_(x) && !(p.kind === 'other' && isBillOk_(x))).map(billOut_).filter(r => billIn_(r, from, to) && billHit_(r, p.q)).sort((a, b) => (a.start_at < b.start_at ? 1 : a.start_at > b.start_at ? -1 : a.wo_no < b.wo_no ? 1 : a.wo_no > b.wo_no ? -1 : 0));
  return { total: rows.length, rows: rows.slice(0, max) };
}
/** ผบร. เลือกสถานะ p = {status, items: [{wo_no, pea_no}]} หลายรายการเขียนชีตครั้งเดียว ; ส่งสถานะเดิมซ้ำ = ตรวจทานผลที่ถูกแก้ไขแล้ว
 *  คืน {rows, skipped} ; skipped = รายการที่ไม่อยู่ในงานปรับปรุงค่าไฟฟ้าแล้ว (หน้าเว็บรุ่นก่อนส่ง {wo_no, pea_no, status} ทีละรายการ ได้ผลรายการเดียว) */
const BILL_SET_MAX = 1000;
function billSet_(user, p) {
  if (!canBillSet_(user)) throw new Error('เฉพาะพนักงานสังกัด ผบร. เลือกสถานะการปรับปรุงค่าไฟฟ้าได้');
  if (!BILL_ST[p.status]) throw new Error('สถานะไม่ถูกต้อง');
  const many = Array.isArray(p.items), want = many ? p.items : [p];
  if (!want.length) throw new Error('กรุณาเลือกใบสั่งงานอย่างน้อย 1 รายการ');
  if (want.length > BILL_SET_MAX) throw new Error('เปลี่ยนสถานะได้ครั้งละไม่เกิน ' + BILL_SET_MAX + ' รายการ');
  billReady_();
  const res = withLock_(() => {
    MEMO_ = {}; bump_('BillAdj');
    const all = {}, old = {}, seen = {}, t = now_(), on = p.status !== 'NEW', done = p.status === 'DONE';
    billAll_().forEach(x => { all[billKey_(x.o.wo_no, x.pea)] = x; });
    table_('BillAdj').rows.forEach(b => { old[billKey_(b.wo_no, b.pea_no)] = b; });
    const out = { rows: [], skipped: [] }, upd = {}, add = [], ev = [];
    want.forEach(w => {
      const wo = String((w && w.wo_no) || ''), pea = String((w && w.pea_no) || ''), k = billKey_(wo, pea), x = all[k], b = old[k];
      if (seen[k]) return; seen[k] = 1;
      if (!x || !isBill_(x)) { out.skipped.push({ wo_no: wo, key: pea }); return; }
      const was = b && BILL_ST[b.status] ? b.status : 'NEW', keep = (c, use, v) => !use ? '' : (b && b[c]) || v;
      const rec = { wo_no: wo, pea_no: pea, status: p.status, ack_at: keep('ack_at', on, t), ack_by: keep('ack_by', on, user.name), adj_at: keep('adj_at', done, t), adj_by: keep('adj_by', done, user.name),
        res_sig: on ? billSig_(x.i) : '', updated_at: t, updated_by: user.name };
      if (b) upd[b._row] = rec; else add.push(rec);
      if (was !== p.status) ev.push({ ts: t, wo_no: wo, action: 'BILL', by_id: user.id, by_name: user.name, note: 'PEA ' + (pea || x.o.cust_pea || '-') + ': ' + BILL_ST[p.status] });
      out.rows.push({ wo_no: wo, key: pea, st: p.status, ack_at: rec.ack_at, ack_by: rec.ack_by, adj_at: rec.adj_at, adj_by: rec.adj_by, changed: false });
    });
    setRows_('BillAdj', upd); appendMany_('BillAdj', add); appendMany_('Events', ev);
    return out;
  });
  if (many) return res;
  if (!res.rows.length) throw new Error('รายการนี้ไม่อยู่ในงานปรับปรุงค่าไฟฟ้า (ใบสั่งงานยังไม่ปิด หรือผลตรวจสอบถูกแก้ไข) กรุณาโหลดหน้าใหม่');
  return res.rows[0];
}

// ===================== บันทึกผลการวัดโหลดหม้อแปลง =====================
/* ข้อมูลหม้อแปลง (Transformers): สร้างทีละเครื่อง หรือนำเข้าจาก Excel (หน้าเว็บอ่านไฟล์แล้วส่งเป็นแถว)
 * จัดกลุ่มด้วยช่อง group, พิกัดติดตั้งเว้นว่างได้ แล้วบันทึกจากตำแหน่งมือถือตอนไปหน้างาน
 * ผลการวัด (TrLoads): จำนวน Feeder x เฟส (1 หรือ A/B/C) x ค่า V, I, PF, kW พร้อมรูปของทุกค่า (TrPhotos) */
const TR_PHASE = { '1': '1 เฟส', '3': '3 เฟส' };
const TR_KIND = { SEAL: 'Seal type', CONSERVATOR: 'Conservator type' };
const TR_VALS = [['v', 'แรงดันไฟฟ้า', 'V'], ['i', 'กระแสไฟฟ้า', 'A'], ['pf', 'PF', ''], ['kw', 'กิโลวัตต์', 'kW']];
const TR_MAX_FEEDERS = 12;
function trReady_() {
  const c = CacheService.getScriptCache();
  if (c.get('TR_SHEETS_OK') === APP_VERSION) return;
  ['Transformers', 'TrLoads', 'TrPhotos'].forEach(n => ensureSheet_(n, SHEETS[n]));
  c.put('TR_SHEETS_OK', APP_VERSION, 21600);
}
function trPhase_(v) { const s = String(v || '').replace(/\s/g, ''); return /^3|3เฟส|3P/i.test(s) ? '3' : /^1|1เฟส|1P/i.test(s) ? '1' : ''; }
function trKind_(v) { const s = String(v || '').toUpperCase(); return /SEAL|ซีล/.test(s) ? 'SEAL' : /CONSERV|คอนเซอร์/.test(s) ? 'CONSERVATOR' : ''; }
function trNum_(v) { const s = String(v == null ? '' : v).replace(/,/g, '').trim(); if (s === '') return ''; const n = Number(s); return isFinite(n) ? n : NaN; }
function trLatLng_(lat, lng) {
  const a = trNum_(lat), b = trNum_(lng);
  if (a === '' && b === '') return { lat: '', lng: '' };
  if (a === '' || b === '' || isNaN(a) || isNaN(b) || a < -90 || a > 90 || b < -180 || b > 180) throw new Error('พิกัด Lat/Long ไม่ถูกต้อง');
  return { lat: a, lng: b };
}
function trOut_(t) { const x = strip_(t); x.phaseLabel = TR_PHASE[t.phase] || ''; x.kindLabel = TR_KIND[t.tr_kind] || ''; x.feeder_names = parseJson_(t.feeder_names, []); return x; }
function trList_() { return table_('Transformers').rows.filter(t => String(t.active).toUpperCase() !== 'FALSE'); }
/** ตรวจและจัดรูปข้อมูลหม้อแปลง 1 เครื่อง (ใช้ทั้งฟอร์มและนำเข้า Excel) */
function trClean_(p) {
  const pea = peaNo_(p.pea_no);
  if (!pea) throw new Error('กรุณากรอกหมายเลข PEA ของหม้อแปลง');
  const phase = trPhase_(p.phase); if (!phase) throw new Error('กรุณาเลือกประเภทหม้อแปลง 1 เฟส หรือ 3 เฟส');
  const kind = trKind_(p.tr_kind); if (!kind) throw new Error('กรุณาเลือกชนิดหม้อแปลง Seal type หรือ Conservator type');
  const kva = trNum_(p.kva); if (kva === '' || isNaN(kva) || kva <= 0) throw new Error('กรุณาระบุขนาดพิกัดหม้อแปลง (kVA) เป็นตัวเลข');
  const loc = clean_(p.location); if (!loc) throw new Error('กรุณาระบุชื่อจุดติดตั้งหม้อแปลง');
  const ll = trLatLng_(p.latitude, p.longitude);
  return { pea_no: pea, phase: phase, tr_kind: kind, kva: kva, location: loc, latitude: ll.lat, longitude: ll.lng, group: clean_(p.group) };
}
function listTransformers_(user) {
  trReady_();
  const rows = trList_().map(trOut_);
  const last = {}, cnt = {};
  trLoads_().forEach(l => { cnt[l.tr_id] = (cnt[l.tr_id] || 0) + 1; if (!last[l.tr_id] || l.measured_at > last[l.tr_id].measured_at) last[l.tr_id] = l; });
  rows.forEach(t => { const l = last[t.tr_id]; t.last_measured = l ? l.measured_at : ''; t.last_kw = l ? l.total_kw : ''; t.last_pct = l ? l.load_pct : ''; t.load_count = cnt[t.tr_id] || 0; t.last_feeders = l ? +l.feeders || '' : ''; });
  rows.sort((a, b) => (a.group || '').localeCompare(b.group || '') || a.pea_no.localeCompare(b.pea_no));
  return { list: rows, groups: Array.from(new Set(rows.map(t => t.group).filter(Boolean))).sort(), phases: TR_PHASE, kinds: TR_KIND, vals: TR_VALS, maxFeeders: TR_MAX_FEEDERS };
}
function saveTransformer_(user, p) {
  needTrEdit_(user);
  trReady_();
  const t = trClean_(p);
  return withLock_(() => {
    MEMO_ = {};
    const all = table_('Transformers').rows;
    const cur = p.tr_id ? all.find(x => x.tr_id === String(p.tr_id)) : null;
    const dup = all.find(x => x.pea_no === t.pea_no && String(x.active).toUpperCase() !== 'FALSE' && (!cur || x.tr_id !== cur.tr_id));
    if (dup) throw new Error('มีหม้อแปลงหมายเลข PEA ' + t.pea_no + ' อยู่แล้ว (' + dup.location + ')');
    if (cur) { update_('Transformers', cur._row, Object.assign({}, t, { updated_at: now_(), updated_by: user.name })); return trOut_(Object.assign({}, cur, t)); }
    const rec = Object.assign({ tr_id: 'TR' + Utilities.getUuid().slice(0, 8).toUpperCase(), active: 'TRUE', created_at: now_(), created_by: user.name }, t);
    append_('Transformers', rec);
    return trOut_(rec);
  });
}
/** บันทึกพิกัดหม้อแปลงจากตำแหน่งมือถือ ณ หน้างาน */
function setTransformerLocation_(user, p) {
  needTrEdit_(user);
  trReady_();
  const ll = trLatLng_(p.lat, p.lng);
  if (ll.lat === '') throw new Error('ไม่ได้รับพิกัดจากมือถือ กรุณาอนุญาตการเข้าถึงตำแหน่งแล้วลองใหม่');
  return withLock_(() => {
    MEMO_ = {};
    const t = table_('Transformers').rows.find(x => x.tr_id === String(p.tr_id));
    if (!t) throw new Error('ไม่พบหม้อแปลง');
    update_('Transformers', t._row, { latitude: ll.lat, longitude: ll.lng, updated_at: now_(), updated_by: user.name });
    return trOut_(Object.assign({}, t, { latitude: ll.lat, longitude: ll.lng }));
  });
}
function removeTransformer_(user, p) {
  needTrEdit_(user);
  return withLock_(() => {
    MEMO_ = {};
    const t = table_('Transformers').rows.find(x => x.tr_id === String(p.tr_id));
    if (!t) throw new Error('ไม่พบหม้อแปลง');
    update_('Transformers', t._row, { active: 'FALSE', updated_at: now_(), updated_by: user.name });
    return true;
  });
}
/** นำเข้าจาก Excel: แถวที่หมายเลข PEA ซ้ำของเดิม = ปรับปรุงข้อมูล, ใหม่ = เพิ่ม; แถวผิดรายงานกลับ ไม่บันทึก */
function importTransformers_(user, p) {
  needTrEdit_(user);
  trReady_();
  const rows = (p.rows || []).slice(0, 2000), errors = [], ok = [], seen = {};
  rows.forEach((r, i) => {
    const line = r._line || i + 2;
    try {
      const t = trClean_(r);
      if (seen[t.pea_no]) throw new Error('หมายเลข PEA ซ้ำในไฟล์ (แถว ' + seen[t.pea_no] + ')');
      seen[t.pea_no] = line; ok.push(t);
    } catch (e) { errors.push('แถว ' + line + ': ' + e.message); }
  });
  if (!ok.length) return { added: 0, updated: 0, errors: errors.length ? errors : ['ไม่พบข้อมูลในไฟล์'] };
  return withLock_(() => {
    MEMO_ = {};
    const all = table_('Transformers').rows, add = [];
    let updated = 0;
    ok.forEach(t => {
      const cur = all.find(x => x.pea_no === t.pea_no);
      if (cur) {
        const patch = Object.assign({}, t, { active: 'TRUE', updated_at: now_(), updated_by: user.name });
        if (t.latitude === '' && cur.latitude) { delete patch.latitude; delete patch.longitude; }   // ไฟล์ไม่มีพิกัด: คงพิกัดเดิม
        update_('Transformers', cur._row, patch); updated++;
      } else add.push(Object.assign({ tr_id: 'TR' + Utilities.getUuid().slice(0, 8).toUpperCase(), active: 'TRUE', created_at: now_(), created_by: user.name }, t));
    });
    appendMany_('Transformers', add);
    return { added: add.length, updated: updated, errors: errors };
  });
}
function trFolder_(pea) {
  const c = CacheService.getScriptCache(), k = 'TRF_' + pea, id = c.get(k);
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const root = photoRoot_(), it0 = root.getFoldersByName('หม้อแปลง');
  const base = it0.hasNext() ? it0.next() : root.createFolder('หม้อแปลง');
  const it = base.getFoldersByName(pea), f = it.hasNext() ? it.next() : base.createFolder(pea);
  c.put(k, f.getId(), 21600);
  return f;
}
/** อัปโหลดรูปค่าที่วัด 1 รูป (หน้าเว็บย่อและประทับ ชื่อ/วันเวลา/พิกัด แล้ว) ตอบ file_id ไว้ผูกตอนบันทึกผล */
function uploadTrPhoto_(user, p) {
  needTrEdit_(user);
  trReady_();
  const t = trList_().find(x => x.tr_id === String(p.tr_id));
  if (!t) throw new Error('ไม่พบหม้อแปลง');
  const m = decodeImage_(p.dataUrl);
  const name = 'TR_' + t.pea_no + '_' + String(p.label || '').replace(/[^\w-]/g, '') + '_' + now_().replace(/[-: ]/g, '').slice(0, 14) + '.jpg';
  const fid = trFolder_(t.pea_no).createFile(Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], name)).getId();
  append_('TrPhotos', { file_id: fid, tr_id: t.tr_id, pea_no: t.pea_no, label: clean_(p.label), taken_at: clean_(p.taken_at) || now_(),
    latitude: p.lat == null ? '' : p.lat, longitude: p.lng == null ? '' : p.lng, taken_by: user.name, load_id: '' });
  return { file_id: fid };
}
/** บันทึกผลการวัดโหลด: ต้องกรอกครบทุก Feeder ทุกเฟส ทุกค่า (รูปเป็นทางเลือก) */
function saveTrLoad_(user, p) {
  needTrEdit_(user);
  trReady_();
  const t = trList_().find(x => x.tr_id === String(p.tr_id));
  if (!t) throw new Error('กรุณาเลือกหมายเลข PEA หม้อแปลง');
  const nf = parseInt(p.feeders, 10);
  if (!(nf >= 1 && nf <= TR_MAX_FEEDERS)) throw new Error('กรุณาระบุจำนวน Feeder (1-' + TR_MAX_FEEDERS + ')');
  const phs = t.phase === '3' ? ['A', 'B', 'C'] : [''];
  const mine = {};
  table_('TrPhotos').rows.forEach(f => { if (f.tr_id === t.tr_id) mine[f.file_id] = f; });
  const miss = [], data = [];
  let total = 0;
  for (let f = 0; f < nf; f++) {
    const src = ((p.data || [])[f] || {}).phases || [], out = [];
    phs.forEach((ph, j) => {
      const x = src[j] || {}, o = { phase: ph };
      TR_VALS.forEach(([k, lb]) => {
        const nm = 'F' + (f + 1) + ' ' + lb + (ph ? ' เฟส ' + ph : '');
        const n = trNum_(x[k]);
        if (n === '' || isNaN(n)) miss.push(nm); else o[k] = n;
        const pic = (x.photos || {})[k];   // รูปเป็นทางเลือก: แนบเฉพาะรูปของหม้อแปลงเครื่องนี้
        if (pic && mine[pic]) (o.photos = o.photos || {})[k] = pic;
      });
      if (o.pf !== undefined && (o.pf < -1 || o.pf > 1)) throw new Error('F' + (f + 1) + (ph ? ' เฟส ' + ph : '') + ': ค่า PF ต้องอยู่ระหว่าง -1 ถึง 1');
      if (o.kw !== undefined) total += o.kw;
      out.push(o);
    });
    data.push({ feeder: f + 1, desc: clean_((p.descs || [])[f]), phases: out });
  }
  if (miss.length) throw new Error('กรุณากรอกค่าที่วัดให้ครบ: ' + miss.slice(0, 6).join(', ') + (miss.length > 6 ? ' และอีก ' + (miss.length - 6) + ' ค่า' : ''));
  const ll = trLatLng_(p.lat, p.lng);
  return withLock_(() => {
    MEMO_ = {};
    const id = 'LD' + Utilities.formatDate(new Date(), TZ, 'yyMMddHHmmss') + Utilities.getUuid().slice(0, 4).toUpperCase();
    const rec = { load_id: id, tr_id: t.tr_id, pea_no: t.pea_no, location: t.location, phase: t.phase, kva: t.kva, measured_at: now_(),
      by_id: user.id, by_name: user.name, feeders: nf, data: JSON.stringify(data), total_kw: Math.round(total * 1000) / 1000,
      load_pct: +t.kva > 0 ? Math.round(total / +t.kva * 10000) / 100 : '', latitude: ll.lat, longitude: ll.lng, note: clean_(p.note) };
    append_('TrLoads', rec);
    // คำอธิบาย Feeder (เช่น F1 หันหน้าเข้าหม้อแปลงด้านซ้ายมือ) จำไว้ที่ข้อมูลหม้อแปลง ใช้เป็นค่าเริ่มต้นครั้งถัดไป
    const names = data.map(x => x.desc), tt = table_('Transformers').rows.find(x => x.tr_id === t.tr_id);
    if (tt && JSON.stringify(names) !== JSON.stringify(parseJson_(tt.feeder_names, []))) update_('Transformers', tt._row, { feeder_names: JSON.stringify(names) });
    const used = {}; data.forEach(d => d.phases.forEach(x => Object.keys(x.photos || {}).forEach(k => { used[x.photos[k]] = 1; })));
    table_('TrPhotos').rows.forEach(f => { if (used[f.file_id]) update_('TrPhotos', f._row, { load_id: id }); });
    return trLoadOut_(rec);
  });
}
/** ลบผลการวัด 1 ครั้ง (เก็บแถวไว้ในชีต TrLoads โดยตั้ง active = FALSE กู้คืนได้จากชีต) */
function removeTrLoad_(user, p) {
  needTrEdit_(user);
  trReady_();
  return withLock_(() => {
    MEMO_ = {};
    const l = table_('TrLoads').rows.find(x => x.load_id === String(p.load_id));
    if (!l || String(l.active).toUpperCase() === 'FALSE') throw new Error('ไม่พบผลการวัด');
    update_('TrLoads', l._row, { active: 'FALSE', deleted_at: now_(), deleted_by: user.name });
    return true;
  });
}
/** Dashboard ผลการวัดโหลดหม้อแปลง รายวัน 24 ชั่วโมง (00.00–24.00): p.date = yyyy-mm-dd (ค่าเริ่มต้นวันนี้), p.group = กลุ่ม (ว่าง = ทุกกลุ่ม)
 *  kW ของชั่วโมง = ค่า kW สูงสุดที่วัดได้ในชั่วโมงนั้น (ไม่ว่าจะวัดกี่ครั้ง)
 *  kWh ของชั่วโมง = ถ่วงน้ำหนักตามช่วงเวลา: ค่าที่วัดแต่ละครั้งใช้ต่อไปจนถึงการวัดครั้งถัดไปในชั่วโมงเดียวกัน
 *    ค่าแรกของชั่วโมงใช้ตั้งแต่ต้นชั่วโมง ค่าสุดท้ายใช้จนสิ้นชั่วโมง เช่น 18.00 = 20 kW, 18.20 = 20.5 kW → 20×20/60 + 20.5×40/60 = 20.33 kWh
 *    ชั่วโมงที่ไม่มีการวัด ไม่คำนวณ (ไม่ประมาณค่า) และไม่นับรวม
 *  ภาพรวม: kW ของชั่วโมง = ผลรวม kW สูงสุดของแต่ละเครื่องในชั่วโมงนั้น, kWh = ผลรวม kWh ของทุกเครื่อง */
function trHourKwh_(rs) {
  const m = rs.map(r => { const t = String(r.at).match(/(\d{2}):(\d{2})(?::(\d{2}))?$/) || String(r.at).match(/(\d{2}):(\d{2})/); return +t[2] + (+(t[3] || 0)) / 60; });
  return rs.reduce((a, r, i) => a + r.kw * ((i === rs.length - 1 ? 60 : m[i + 1]) - (i === 0 ? 0 : m[i])) / 60, 0);
}
function trDashboard_(user, p) {
  trReady_();
  p = p || {};
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(p.date || '')) ? String(p.date) : todayStr_();
  const group = clean_(p.group);
  const trs = {}; trList_().map(trOut_).forEach(t => { trs[t.tr_id] = t; });
  const groups = Array.from(new Set(Object.keys(trs).map(k => trs[k].group).filter(Boolean))).sort();
  const loads = trLoads_().filter(l => String(l.measured_at).slice(0, 10) === date && trs[l.tr_id] && (!group || trs[l.tr_id].group === group))
    .sort((a, b) => String(a.measured_at).localeCompare(String(b.measured_at)));
  const r3 = v => Math.round(v * 1000) / 1000;
  const per = {};
  loads.forEach(l => {
    const t = trs[l.tr_id];
    const x = per[l.tr_id] = per[l.tr_id] || { tr_id: t.tr_id, pea_no: t.pea_no, location: t.location, group: t.group, kva: t.kva, phase: t.phase, phaseLabel: t.phaseLabel, readings: [] };
    x.readings.push({ load_id: l.load_id, at: String(l.measured_at).slice(0, 19), kw: +l.total_kw || 0, pct: l.load_pct === '' ? '' : +l.load_pct, by: l.by_name });
  });
  const overall = Array.from({ length: 24 }, () => ({ kw: null, kwh: null, n: 0, pea: [] }));
  const list = Object.keys(per).map(k => {
    const x = per[k];
    x.hours = Array.from({ length: 24 }, (_, h) => {
      const rs = x.readings.filter(r => +r.at.slice(11, 13) === h);
      if (!rs.length) return { kw: null, kwh: null, n: 0 };
      const kw = Math.max.apply(null, rs.map(r => r.kw)), kwh = trHourKwh_(rs), o = overall[h];
      o.kw = (o.kw || 0) + kw; o.kwh = (o.kwh || 0) + kwh; o.n++; o.pea.push(x.pea_no);
      return { kw: r3(kw), kwh: r3(kwh), n: rs.length };
    });
    const hs = x.hours.filter(h => h.n);
    x.kwh = r3(hs.reduce((a, h) => a + h.kwh, 0));
    x.maxKw = r3(Math.max.apply(null, hs.map(h => h.kw)));
    x.maxHour = x.hours.findIndex(h => h.n && h.kw === x.maxKw);
    x.hoursMeasured = hs.length;
    x.maxPct = +x.kva > 0 ? Math.round(x.maxKw / +x.kva * 10000) / 100 : '';
    return x;
  }).sort((a, b) => (a.group || '').localeCompare(b.group || '') || String(a.pea_no).localeCompare(String(b.pea_no)));
  overall.forEach(o => { if (o.n) { o.kw = r3(o.kw); o.kwh = r3(o.kwh); } });
  const peakH = overall.reduce((m, o, h) => o.n && (m < 0 || o.kw > overall[m].kw) ? h : m, -1);
  const top = list.reduce((m, t) => !m || t.maxKw > m.maxKw ? t : m, null);
  return { date: date, group: group, groups: groups, transformers: list, overall: overall,
    summary: { transformers: list.length, measurements: loads.length, kwh: r3(list.reduce((a, t) => a + t.kwh, 0)),
      peakKw: peakH >= 0 ? overall[peakH].kw : 0, peakHour: peakH, hoursMeasured: overall.filter(o => o.n).length,
      topPea: top ? top.pea_no : '', topKw: top ? top.maxKw : 0, topHour: top ? top.maxHour : -1 } };
}
function trLoads_() { return table_('TrLoads').rows.filter(l => String(l.active).toUpperCase() !== 'FALSE'); }
function trLoadOut_(l) { const x = strip_(l); x.data = parseJson_(l.data, []); return x; }
function listTrLoads_(user, p) {
  trReady_();
  let rows = trLoads_();
  if (p && p.tr_id) rows = rows.filter(l => l.tr_id === String(p.tr_id));
  rows = rows.slice().sort((a, b) => b.measured_at.localeCompare(a.measured_at)).slice(0, +((p && p.limit) || 100));
  return rows.map(l => { const x = strip_(l); delete x.data; return x; });
}
function getTrLoad_(user, p) {
  trReady_();
  const l = trLoads_().find(x => x.load_id === String(p.load_id));
  if (!l) throw new Error('ไม่พบผลการวัด');
  return trLoadOut_(l);
}

// ===================== งานจ้างเหมาบุคคลภายนอกติดตั้ง/รื้อถอนมิเตอร์ + ระบบเบิกจ่ายพัสดุ (ตั้งแต่ 2026-12-19.1) =====================
/* ส่งคำร้อง: ผู้ใช้ทุกสังกัด (ผบส. ผมต. ฯลฯ) กรอกคำร้องผ่านหน้าเว็บแทนการกรอกชีต ผบส. เลือกได้หลายประเภท = 1 ใบสั่งต่อ 1 ประเภท
 *   ผู้กรอกแก้ไขได้จนกว่า ผมต. จะกดรับทราบ หลังรับทราบแก้ไขได้เฉพาะผู้มีอำนาจอนุมัติและเจ้าหน้าที่ ผมต.
 * คำร้องเก็บเป็นใบสั่งในชีต Orders ของฐานข้อมูลเบิกจ่ายพัสดุเดิม (source = WEBAPP) จึงเป็นแหล่งใบสั่งเบิกแหล่งเดียว
 * ผมต.จ่ายงาน = หน้าใบสั่งของระบบเบิกจ่ายพัสดุ (Inventory.gs + Inv.html) รับทราบ → เพิ่มพัสดุ (จอง) → เลือกจ่ายงาน + บันทึกจ่ายของ */
const CR_TYPES = ['เพิ่มขนาดมิเตอร์', 'ติดตั้งมิเตอร์ใหม่', 'เปลี่ยนประเภทการคิดเงิน', 'ขอย้ายจุดติดตั้งมิเตอร์', 'ขอใช้ไฟฟ้าชั่วคราว',
  'ขอใช้ไฟสาธารณะ', 'ยกเลิกการใช้ไฟฟ้า', 'ขอต่อกลับมิเตอร์', 'อื่น ๆ'];
const CR_OTHER = 'อื่น ๆ';
const CR_ST_LABEL = { SUBMITTED: 'รอ ผมต.รับทราบ', ACKNOWLEDGED: 'ผมต.รับทราบแล้ว รอจ่ายพัสดุ', DISPATCHED: 'จ่ายพัสดุแล้วเสร็จ', CANCELLED: 'ยกเลิก' };
const INV_SHEET_DEFAULT = '1INk1Zz8_Ddn7FjbwZtdoS60DVDa47f4jlhC1M0_DEps';   // ฐานข้อมูลเบิกจ่ายพัสดุ ผมต.
const CR_ACTIONS_ALL = ['crList', 'crGet', 'crSave', 'crCancel'];   // ทุกสังกัดใช้ได้ (สิทธิ์ละเอียดตรวจในแต่ละฟังก์ชัน)

/** เจ้าหน้าที่ ผมต. (สังกัด ผมต. ในชีต Register) หรือผู้มีอำนาจอนุมัติ */
function isPmt_(u) { return isApprover_(u) || isAffil_(u, PMT_AFFIL); }
function needPmt_(u) { if (!isPmt_(u)) throw new Error('เฉพาะเจ้าหน้าที่ ผมต. และผู้มีอำนาจอนุมัติ'); }

// ---------- ระบบเบิกจ่ายพัสดุ (Inventory.gs) ----------
function invId_() { const v = config_().INV_SHEET_ID; return v === undefined ? INV_SHEET_DEFAULT : String(v || '').trim(); }
let INV_M_ = null;
/** โมดูลระบบพัสดุ สร้างใหม่ทุกคำขอ (แคชในคำขอเดียวกัน) */
function inv_() {
  const id = invId_();
  if (!id) throw new Error('ยังไม่ได้ตั้งค่า INV_SHEET_ID (ไฟล์ฐานข้อมูลเบิกจ่ายพัสดุ) ในชีต Config');
  if (!INV_M_ || INV_M_.id !== id) INV_M_ = { id: id, m: INV_MODULE_(id) };
  return INV_M_.m;
}
/** URL หน้าเว็บระบบมอบหมายงาน (ใช้ในหน้าระบบพัสดุ) */
function woAppUrl_() { try { return frontendUrl_() || String(config_().PUBLIC_URL || '').trim() || ScriptApp.getService().getUrl(); } catch (e) { return ''; } }
/** ผู้ใช้ที่ส่งให้ระบบพัสดุ */
function woCtx_(u) { const a = accessOf_(u); return { id: u.id, username: u.username, name: u.name, affil: u.affil || '', pmt: isPmt_(u), approver: isApprover_(u), access: a, viewer: a === ACCESS.PBS }; }
/** บทบาทในระบบพัสดุ (APPROVER/ISSUER/REQUESTER) หรือ null = ไม่มีเมนูพัสดุ */
function invRoleOf_(u) {
  const a = accessOf_(u);
  if (!canInv_(u)) return null;                // ผบร. และสังกัดอื่น: ไม่มีเมนูพัสดุ
  if (a === ACCESS.PBS) return 'VIEWER';       // ผบส.: ดูสถานะการจ่ายงาน (หน้า ผมต.จ่ายงาน แบบอ่านอย่างเดียว)
  try { return inv_().roleOf(woCtx_(u)) || (isPmt_(u) || a === ACCESS.ALL ? 'REQUESTER' : null); } catch (e) { console.warn('ระบบพัสดุ: ' + e); return null; }
}
/** ตัวตั้งเวลา onEdit ของไฟล์พัสดุ: แก้ชีตพัสดุด้วยมือ = ล้างแคชของชีตนั้น (ติดตั้งด้วย installInventoryTriggers) */
function invOnEdit(e) { try { INV_M_ = null; MEMO_ = {}; inv_().onEdit(e); } catch (err) {} }
/** รันครั้งเดียวจากหน้า Apps Script หลังวางไฟล์ Inventory.gs: ตรวจฐานข้อมูลพัสดุ + ตั้งตัวล้างแคชเมื่อแก้ชีตพัสดุด้วยมือ */
function installInventoryTriggers() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'invOnEdit').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('invOnEdit').forSpreadsheet(invId_()).onEdit().create();
  console.log('ตั้งตัวล้างแคชเมื่อแก้ไฟล์พัสดุแล้ว');
  console.log('ฐานข้อมูลพัสดุ: ' + JSON.stringify(inv_().setup()));
}
/** 2026-12-19.9 รอบตัดยอดพัสดุไม่มีเลขผลิตภัณฑ์ (ชุดอุปกรณ์): ทุก 2 ชม. 08.00-20.00 และ 07.50 (ติดตั้งด้วย installBulkStockTriggers) */
function bulkStockJob() { try { console.log('ตัดยอดพัสดุ: ' + JSON.stringify(inv_().bulk.post('ระบบอัตโนมัติ'))); } catch (e) { console.error('ตัดยอดพัสดุ: ' + e); throw e; } }
/** รันครั้งเดียวจากหน้า Apps Script: ตั้งรอบตัดยอด 07.50 08.00 10.00 12.00 14.00 16.00 18.00 20.00 (Google อาจคลาดเคลื่อน ±15 นาที) */
function installBulkStockTriggers() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'bulkStockJob').forEach(t => ScriptApp.deleteTrigger(t));
  [[7, 50], [8, 0], [10, 0], [12, 0], [14, 0], [16, 0], [18, 0], [20, 0]].forEach(hm =>
    ScriptApp.newTrigger('bulkStockJob').timeBased().atHour(hm[0]).nearMinute(hm[1]).everyDays(1).inTimezone(TZ).create());
  console.log('ตั้งรอบตัดยอดพัสดุแล้ว 8 รอบต่อวัน');
}
/** รันเองเมื่อแก้ข้อมูลในไฟล์พัสดุด้วยมือ แล้วอยากให้หน้าเว็บเห็นทันที (ถ้ายังไม่ได้ติดตั้งตัวตั้งเวลา) */
function invClearCache() { inv_().clearCache(); }

// ---------- ตรวจข้อมูลคำร้อง ----------
function crCa_(s) {
  const t = String(s == null ? '' : s).trim();
  if (!t) throw new Error('กรุณากรอกหมายเลขผู้ใช้ไฟ');
  if (/\s/.test(t)) throw new Error('หมายเลขผู้ใช้ไฟต้องไม่มีช่องว่าง');
  if (!/^[0-9A-Za-z]+$/.test(t)) throw new Error('หมายเลขผู้ใช้ไฟใช้ได้เฉพาะตัวเลขและตัวอักษรภาษาอังกฤษ');
  if (t.length > 20) throw new Error('หมายเลขผู้ใช้ไฟยาวเกินไป');
  return t.toUpperCase();
}
function crPhone_(s) {
  const parts = String(s || '').split(/[,/]/).map(x => x.replace(/[\s\-().]/g, '')).filter(Boolean);
  if (!parts.length) throw new Error('กรุณากรอกเบอร์โทร');
  parts.forEach(x => { if (!/^\+?\d{9,10}$/.test(x)) throw new Error('เบอร์โทรไม่ถูกต้อง: ' + x + ' (ตัวเลข 9-10 หลัก)'); });
  return parts.join(', ');
}
function crAmount_(v) {
  const s = String(v == null ? '' : v).replace(/[,\s฿]/g, '');
  if (s === '') return '';
  const n = Number(s);
  if (!isFinite(n) || n < 0) throw new Error('จำนวนเงินไม่ถูกต้อง');
  return String(Math.round(n * 100) / 100);
}
function crType_(t, other) {
  t = clean_(t);
  if (CR_TYPES.indexOf(t) < 0) throw new Error('ประเภทคำร้องไม่ถูกต้อง: ' + t);
  other = clean_(other);
  if (t === CR_OTHER && !other) throw new Error('เลือกประเภท "อื่น ๆ" ต้องระบุประเภทคำร้อง');
  return { type: t, other: t === CR_OTHER ? other : '' };
}
function crCommon_(p) {
  const d = normDate_(p.received_date);
  if (!d) throw new Error('กรุณาเลือกวันที่รับคำร้อง');
  const name = clean_(p.cust_name), addr = clean_(p.address);
  if (!name) throw new Error('กรุณากรอกชื่อผู้ใช้ไฟ');
  if (!addr) throw new Error('กรุณากรอกที่อยู่');
  return { received_date: d, ca: crCa_(p.ca), cust_name: name, phone: crPhone_(p.phone), address: addr, note: String(p.note || '').trim() };
}

/** บันทึกคำร้อง: ใหม่ = p.items [{type, other, amount}] / แก้ไข = p.req_no (เลขใบสั่ง) + p.type/other/amount */
function crSave_(user, p) {
  const c = crCommon_(p), w = woCtx_(user);
  if (p.req_no) return inv_().cr.update(w, p.req_no, c, crType_(p.type, p.other), crAmount_(p.amount));
  const items = (p.items || []).map(i => Object.assign(crType_(i.type, i.other), { amount: crAmount_(i.amount) }));
  if (!items.length) throw new Error('กรุณาเลือกประเภทคำร้องอย่างน้อย 1 ประเภท');
  const keys = items.map(i => i.type + '|' + i.other.toLowerCase());
  keys.forEach((k, i) => { if (keys.indexOf(k) !== i) throw new Error('เลือกประเภทคำร้องซ้ำ: ' + items[i].type + (items[i].other ? ' (' + items[i].other + ')' : '')); });
  return inv_().cr.create(w, c, items);
}
function crList_(user, p) { return inv_().cr.list(woCtx_(user), p || {}); }
function crGet_(user, p) { return inv_().cr.get(woCtx_(user), p || {}); }
function crCancel_(user, p) { return inv_().cr.cancel(woCtx_(user), p || {}); }
function crAck_(user, p) { needPmt_(user); return inv_().cr.ack(woCtx_(user), p || {}); }
