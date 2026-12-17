const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const OUT = process.env.SHOTS || path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });
const css = fs.readFileSync(path.join(__dirname, 'tw.css'), 'utf8');
const URL = 'http://localhost:8787/';

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, geolocation: { latitude: 18.2888, longitude: 99.4908, accuracy: 8 }, permissions: ['geolocation'] });
  await ctx.route('https://cdn.tailwindcss.com/**', r => r.fulfill({ contentType: 'text/javascript', body: `document.head.insertAdjacentHTML('beforeend', ${JSON.stringify('<style>' + css + '</style>')});` }));
  if (!process.env.REAL_FONTS) await ctx.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));   // REAL_FONTS=1 โหลดฟอนต์ Sarabun จริง (ภาพแบบฟอร์ม)
  await ctx.route('https://cdn.sheetjs.com/**', r => r.fulfill({ contentType: 'text/javascript', path: require.resolve('xlsx/dist/xlsx.full.min.js') }));
  const page = await ctx.newPage(); global.__page = page;
  const errors = [];
  page.on('pageerror', e => errors.push(e.message)); global.__errs = errors;
  page.on('dialog', d => d.dismiss());
  const shot = n => page.screenshot({ path: path.join(OUT, n + '.png'), fullPage: true });
  const login = async (u, p) => {
    await page.goto(URL); await page.evaluate(() => localStorage.clear()); await page.goto(URL);
    await page.fill('#lU', u); await page.fill('#lP', p); await page.click('#lGo');
    await page.waitForSelector('#app:not(.hidden)'); await page.waitForTimeout(400);
  };
  const toastText = async () => (await page.textContent('#toast')).trim();
  // ใบสั่งย่อยย่อไว้: กดหัวการ์ดเพื่อเปิดชุดกรอกข้อมูล
  const openItem = async box => { if (await page.$eval(box + ' [data-ibody]', b => b.classList.contains('hidden'))) await page.click(box + ' [data-iedit]'); };
  const cardBg = box => page.$eval(box, b => (b.className.match(/bg-\S+/) || [''])[0]);
  const setV = (sel, v) => page.evaluate(([s, v]) => { const i = document.querySelector(s); i.value = v; i.dispatchEvent(new Event('input')); i.dispatchEvent(new Event('change')); }, [sel, v]);
  const navTo = async t => { await page.click(`#nav a[data-v="${t}"]`); await page.waitForTimeout(400); };

  // 1) pending account cannot log in
  await page.goto(URL);
  await page.fill('#lU', '111111'); await page.fill('#lP', 'Pend1234'); await page.click('#lGo');
  await page.waitForTimeout(300);
  if (!/รอ/.test(await toastText())) throw new Error('pending login should be blocked');
  await shot('01-login');

  // 2) worker opens order
  await login('509168', 'Work1234');
  const navW = await page.$$eval('#nav a', a => a.map(x => x.dataset.v));
  if (navW.join() !== 'calendar,new,mine,tr,master') throw new Error('worker nav ' + navW);
  const grpW = await page.$$eval('#nav .nav-h', a => a.map(x => x.textContent));
  if (grpW.join() !== 'ข้อมูลผู้บริหาร,ใบงานของฉัน,งานหม้อแปลง,ข้อมูลพนักงานและยานพาหนะ') throw new Error('worker groups ' + grpW);
  await shot('02-calendar-empty');
  await navTo('new');
  const tomorrow = await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() + 1); return ymd(d); });
  await page.fill('#oTitle', 'ติดตั้งมิเตอร์ 3 เฟส ผู้ใช้ไฟรายใหญ่');
  // ข้อมูลผู้ใช้ไฟฟ้า: ต้องกรอก CA/PEA และเลือกประเภทมิเตอร์
  await page.click('#oSave'); await page.waitForTimeout(500);
  if (!/CA/.test(await toastText())) throw new Error('customer required ' + await toastText());
  await page.fill('#cPea', '000000000022222222'); await page.press('#cPea', 'Enter');
  await page.waitForFunction(() => /พบข้อมูล/.test(document.querySelector('#cMsg').textContent), null, { timeout: 8000 });
  if (await page.inputValue('#cCa') !== '020000000002') throw new Error('CA filled from lookup');
  if (await page.inputValue('#cPea') !== '22222222') throw new Error('PEA leading zeros must be removed');
  if (await page.$('#cType')) throw new Error('meter type is chosen when recording, not when opening');
  const info = await page.textContent('#cInfo');
  if (!/นาง ทดสอบ สอง & ลูก/.test(info) || !/2 ม\.2/.test(info) || !/22222222/.test(info) || /0022222222/.test(info)) throw new Error('customer info ' + info);
  await page.waitForTimeout(200);
  await page.locator('#custBox').screenshot({ path: path.join(OUT, '03c-customer.png') });
  await page.selectOption('#oCat', '4.2');
  await setV('#oStart', tomorrow + 'T08:30');
  await setV('#oDue', tomorrow);
  if (await page.$('#oEnd')) throw new Error('end time field must not be shown');
  const shown = await page.$eval('#oStart + .thp', b => b.textContent);
  if (!/^\d{2}\/\d{2}\/25\d{2} 08\.30/.test(shown.trim())) throw new Error('thai datetime display ' + shown);
  // ตัวเลือกวันที่แบบไทย
  await page.click('#oDue + .thp'); await page.waitForSelector('#thPop');
  if (!/25\d\d/.test(await page.textContent('#thPop'))) throw new Error('picker shows BE year');
  await shot('03a-date-picker');
  await page.click('#thPop [data-x2]');
  await page.check('#oWorkers input[value="E01"]'); await page.check('#oWorkers input[value="9012497"]');
  await page.check('#oVeh input[value="บว 1615 ลป"]');
  await page.click('#addExtW');
  const ext = await page.$$('.extw input'); await ext[0].fill('นายสมหมาย ช่วยงาน'); await ext[1].fill('ผปบ.');
  await page.selectOption('#oItType', 'METER');
  await page.fill('#oPea', '1001001\n1001002\n1001003');
  await page.dispatchEvent('#oPea', 'input');
  await page.waitForTimeout(500);
  await shot('03-new-order');
  await page.click('#oSave');
  await page.waitForSelector('.modal-bg'); await page.waitForTimeout(500);
  const wo = (await page.textContent('.modal-bg .font-mono')).trim();
  if (!/^WO-\d{6}-001$/.test(wo)) throw new Error('wo ' + wo);
  if (!(await page.$('#bCancelTop'))) throw new Error('cancel button on pending order');
  await shot('04-order-pending');

  // 3) second order by another supervisor overlapping → E01 disabled in form
  await login('503679', 'Work1234');
  await navTo('new');
  await setV('#oStart', tomorrow + 'T10:00');
  await page.waitForTimeout(600);
  const dis = await page.$eval('#oWorkers input[value="E01"]', i => i.disabled);
  if (!dis) throw new Error('E01 should be disabled (busy with other supervisor)');
  await shot('05-availability');

  // 4) approver approves
  await login('487618', 'Appr1234');
  const badge = await page.textContent('#nav a[data-v="approve"]');
  if (!/1/.test(badge)) throw new Error('approve badge ' + badge);
  await navTo('approve'); await page.waitForTimeout(400);
  await page.click(`text=${wo}`); await page.waitForSelector('#aPr');
  await page.selectOption('#aPr', 'P2'); await page.waitForTimeout(100);
  const due = await page.inputValue('#aDue');
  await shot('06-approve');
  await page.click('#aOk'); await page.waitForTimeout(800);
  if (!/อนุมัติแล้ว/.test(await toastText())) throw new Error('approve toast ' + await toastText());

  // 5) calendar shows it; day panel
  await navTo('calendar'); await page.waitForTimeout(600);
  await page.click(`#calBody td[data-d="${tomorrow}"]`); await page.waitForTimeout(600);
  const panel = await page.textContent('#dayPanel');
  if (!/ติดตั้งมิเตอร์ 3 เฟส/.test(panel) || !/บว 1615 ลป/.test(panel)) throw new Error('day panel');
  await shot('07-calendar-day');

  // 6) worker reports with 5 photos
  await login('509168', 'Work1234');
  await navTo('mine'); await page.waitForTimeout(400);
  await page.click(`text=${wo}`); await page.waitForSelector('#rGo');
  const img = await page.screenshot({ type: 'jpeg', quality: 60, clip: { x: 0, y: 0, width: 800, height: 600 } });
  for (const k of ['BEFORE', 'DURING', 'AFTER', 'OTHER']) {
    await page.setInputFiles(`input[data-up="${k}"]`, { name: k + '.jpg', mimeType: 'image/jpeg', buffer: img });
    await page.waitForFunction(k => document.querySelector(`.slot[data-kind="${k}"].okk`), k, { timeout: 8000 });
    await page.waitForTimeout(300);
  }
  if (await page.$('input[data-up="OTHER"]')) throw new Error('OTHER should be limited to 1');
  await page.fill('#rDet', 'ติดตั้งมิเตอร์ครบ 3 เครื่อง ทดสอบการทำงานปกติ');
  await page.waitForTimeout(800);
  await shot('08-report');
  // show a stamped photo full size
  await page.click('.slot[data-kind="BEFORE"] img'); await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, '09-stamped-photo.png') });
  await page.click('.modal-bg:last-child [data-x]');
  // ใบสั่งย่อยต้องบันทึกครบก่อนส่ง
  await page.click('#rGo'); await page.waitForTimeout(800);
  if (!/ยังไม่ได้บันทึกผลใบสั่งย่อย/.test(await toastText())) throw new Error('items required toast ' + await toastText());
  const rec = async (pea, res, note, withPic) => {
    const box = `[data-item="${pea}"]`;
    await openItem(box);
    await page.click(`${box} [data-res="${res}"]`);
    if (res === 'DONE') {   // ทุกหมวดต้องเลือกผลตรวจสอบมิเตอร์ + ถ่ายรูปมิเตอร์
      if (!await page.isVisible(`${box} [data-inspbox]`)) throw new Error('inspection choices missing for non-4.5 order');
      await page.click(`${box} [data-ins="NORMAL"]`); withPic = true; }
    if (note) await page.fill(`${box} [data-note]`, note);
    if (withPic) { await page.setInputFiles(`${box} [data-iph]`, { name: 'p.jpg', mimeType: 'image/jpeg', buffer: img });
      await page.waitForFunction(b => /แนบรูปแล้ว/.test(document.querySelector(b + ' [data-imsg]').textContent), box, { timeout: 8000 }); }
    await page.click(`${box} [data-isave]`);
    await page.waitForFunction(b => /บันทึกแล้ว/.test((document.querySelector(b + ' [data-imsg]') || {}).textContent || ''), box, { timeout: 8000 });
  };
  // WeSafe (ทางเลือก) ของ PEA 1001001: ต้องมี 3 รูป
  if (await cardBg('[data-item="1001001"]') !== 'bg-zinc-100') throw new Error('unrecorded card collapsed gray');
  await page.click('[data-item="1001001"] [data-ihead] .font-mono');
  if (await cardBg('[data-item="1001001"]') !== 'bg-white' || !await page.isVisible('[data-item="1001001"] [data-res="DONE"]')) throw new Error('opened card white');
  await page.click('[data-item="1001001"] [data-wst]');
  await page.setInputFiles('[data-item="1001001"] input[data-up="WS_AREA"]', { name: 'a.jpg', mimeType: 'image/jpeg', buffer: img });
  await page.waitForFunction(() => document.querySelector('[data-item="1001001"] .slot[data-kind="WS_AREA"].okk'), null, { timeout: 8000 });
  await page.waitForTimeout(300);
  await page.fill('#rDet', 'ติดตั้งมิเตอร์ครบ 3 เครื่อง ทดสอบการทำงานปกติ');
  await page.click('#rGo'); await page.waitForTimeout(800);
  if (!/WeSafe ของ PEA 1001001 ยังขาดรูป/.test(await toastText())) throw new Error('wesafe required ' + await toastText());
  for (const k of ['WS_PLAN', 'WS_RISK']) {
    await page.setInputFiles(`[data-item="1001001"] input[data-up="${k}"]`, { name: k + '.jpg', mimeType: 'image/jpeg', buffer: img });
    await page.waitForFunction(k => document.querySelector(`[data-item="1001001"] .slot[data-kind="${k}"].okk`), k, { timeout: 8000 });
    await page.waitForTimeout(300);
  }
  await rec('1001001', 'DONE', '', true);
  await rec('1001002', 'DONE', '', false);
  await rec('1001003', 'FAIL', 'ผู้ใช้ไฟไม่อยู่ เข้าพื้นที่ไม่ได้', false);
  if (!/3\/3/.test(await page.textContent('#iCnt'))) throw new Error('item count');
  await page.waitForTimeout(500);
  await shot('08b-items');
  await page.click('#rGo'); await page.waitForTimeout(800);
  if (!/บันทึกปิดงานแล้ว/.test(await toastText())) throw new Error('submit toast ' + await toastText());

  // 7) approver closes; stats
  await login('487618', 'Appr1234');
  await navTo('approve'); await page.waitForTimeout(400);
  await page.click(`#lR >> text=${wo}`); await page.waitForSelector('#vOk'); await page.waitForTimeout(600);
  await shot('10-review');
  await page.click('#vOk'); await page.waitForTimeout(600);
  await navTo('stats'); await page.waitForTimeout(800);
  await page.selectOption('#sMode', 'all'); await page.waitForTimeout(800);
  await shot('11-dashboard');
  const stats = await page.textContent('#sBody');
  if (!/นายฉัตรชัย/.test(stats)) throw new Error('stats supervisor row');

  // 7b) approver opens a 4.5 order and approves it right away; supervisor records inspection results
  await login('487618', 'Appr1234');
  await navTo('new');
  await page.fill('#oTitle', 'ตรวจสอบมิเตอร์รายย่อย ร้องเรียนค่าไฟสูง');
  await page.fill('#cCa', '020000000001'); await page.press('#cCa', 'Enter');
  await page.waitForFunction(() => /พบข้อมูล/.test(document.querySelector('#cMsg').textContent), null, { timeout: 8000 });
  await page.selectOption('#oCat', '4.5');
  await setV('#oStart', tomorrow + 'T13:00');
  await page.selectOption('#oSup', '509168');
  await page.selectOption('#oItType', 'METER');
  await page.fill('#oPea', '2002001\n2002002\n2002003'); await page.dispatchEvent('#oPea', 'input');
  await page.selectOption('#saPr', 'P1'); await page.waitForTimeout(200);
  await shot('03b-new-order-self-approve');
  await page.click('#oSave');
  await page.waitForSelector('.modal-bg'); await page.waitForTimeout(800);
  const wo2 = (await page.textContent('.modal-bg .font-mono')).trim();
  if (!/อนุมัติแล้ว/.test(await page.textContent('.modal-bg'))) throw new Error('self-approve status');
  await login('509168', 'Work1234');
  await navTo('mine'); await page.waitForTimeout(400);
  await page.click(`text=${wo2}`); await page.waitForSelector('#rGo');
  const box1 = '[data-item="2002001"]', box2 = '[data-item="2002002"]';
  if (await page.isVisible(`${box1} [data-res="DONE"]`)) throw new Error('sub-item collapsed by default');
  await page.evaluate(() => document.querySelector('#toast').classList.add('hidden'));
  await shot('08j-items-collapsed');
  await openItem(box1); await page.click(`${box1} [data-res="DONE"]`); await page.click(`${box1} [data-isave]`); await page.waitForTimeout(300);
  if (!/ผลการตรวจสอบ/.test(await toastText())) throw new Error('inspect required ' + await toastText());
  await page.click(`${box1} [data-ins="NORMAL"]`); await page.waitForTimeout(100);
  // meter test: reading, V/I/PF, constant, stopwatch -> kW
  if (!await page.isVisible(`${box1} [data-meas]`)) throw new Error('meter measurement box missing');
  if ((await page.$$(`${box1} [data-m^="pf"]`)).length !== 1) throw new Error('1-phase meter: 1 phase row');
  await page.click(`${box1} [data-mtv="3P4W"]`);
  if ((await page.$$(`${box1} [data-m^="pf"]`)).length !== 3) throw new Error('3-phase type: 3 phase rows');
  await page.click(`${box1} [data-mtv="1P2W"]`);
  if ((await page.$$(`${box1} [data-m^="pf"]`)).length !== 1) throw new Error('back to 1 phase');
  await page.fill(`${box1} [data-m="reading"]`, '12345.6'); await page.fill(`${box1} [data-m="k"]`, '600');
  await page.fill(`${box1} [data-m="v0"]`, '230'); await page.fill(`${box1} [data-m="i0"]`, '5.2'); await page.fill(`${box1} [data-m="pf0"]`, '0.95');
  await page.click(`${box1} [data-sw]`); await page.waitForTimeout(1300); await page.click(`${box1} [data-sw]`);
  const swSec = +(await page.inputValue(`${box1} [data-m="sec"]`));
  if (!(swSec >= 1 && swSec < 3)) throw new Error('stopwatch seconds ' + swSec);
  await page.fill(`${box1} [data-m="sec"]`, '60'); await page.fill(`${box1} [data-m="revs"]`, '10');
  if (!/^1\.000 kW/.test(await page.textContent(`${box1} [data-kw]`))) throw new Error('kW calc ' + await page.textContent(`${box1} [data-kw]`));
  if (!/^1\.136 kW/.test(await page.textContent(`${box1} [data-pkw]`))) throw new Error('measured kW ' + await page.textContent(`${box1} [data-pkw]`));
  if (!/^-11\.99 %/.test(await page.textContent(`${box1} [data-err]`))) throw new Error('%Error ' + await page.textContent(`${box1} [data-err]`));
  await page.evaluate(() => document.querySelector('#toast').classList.add('hidden'));
  await page.locator(`${box1} [data-meas]`).screenshot({ path: path.join(OUT, '08f-meter-test.png') });
  if (!(await page.$eval(`${box1} [data-isave]`, b => b.disabled))) throw new Error('save must be disabled until meter photo');
  if (!/ต้องถ่ายรูปมิเตอร์/.test(await page.textContent(`${box1} [data-ipicmsg]`))) throw new Error('meter photo hint');
  // ข้อมูลเพิ่มเติมสำหรับแบบฟอร์มตรวจสอบมิเตอร์ (ไม่บังคับ)
  // ผลิตภัณฑ์/ขนาดมิเตอร์ บังคับ
  await page.setInputFiles(`${box1} [data-iph]`, { name: 'm0.jpg', mimeType: 'image/jpeg', buffer: img });
  await page.waitForFunction(b => /แนบรูปแล้ว/.test(document.querySelector(b + ' [data-imsg]').textContent), box1, { timeout: 8000 });
  await page.click(`${box1} [data-isave]`); await page.waitForTimeout(300);
  if (!/ผลิตภัณฑ์ของมิเตอร์ และ ขนาดของมิเตอร์/.test(await toastText())) throw new Error('brand/size required ' + await toastText());
  await page.click(`${box1} [data-mfx] summary`);
  for (const [k, v] of [['brand', 'ทดสอบมิเตอร์'], ['model', 'DD862'], ['amp', '5(15)'], ['volt', '230'], ['seal1', 'กฟภ.'], ['seal1no', 'A1234'], ['seal2', 'กฟภ.'], ['seal2no', 'B5678'], ['newseal', 'C9012']]) await page.fill(`${box1} [data-m="${k}"]`, v);
  await page.selectOption(`${box1} [data-m="seal1st"]`, 'NORMAL'); await page.selectOption(`${box1} [data-m="seal2st"]`, 'ABNORMAL'); await page.selectOption(`${box1} [data-m="lag"]`, 'LAG');
  await page.setInputFiles(`${box1} [data-iph]`, { name: 'm.jpg', mimeType: 'image/jpeg', buffer: img });
  await page.waitForFunction(b => /แนบรูปแล้ว/.test(document.querySelector(b + ' [data-imsg]').textContent), box1, { timeout: 8000 });
  await page.click(`${box1} [data-isave]`);
  await page.waitForFunction(b => /บันทึกแล้ว/.test((document.querySelector(b + ' [data-imsg]') || {}).textContent || ''), box1, { timeout: 8000 });
  // แบบฟอร์มการตรวจสอบมิเตอร์ ชนิด 1 เฟส 2 สาย จากค่าที่บันทึก
  await openItem(box1); await page.click(`${box1} [data-mform]`); await page.waitForSelector('.mf-page', { timeout: 8000 }); await page.waitForTimeout(400);
  const mf = await page.textContent('.mf-page');
  for (const t of ['2002001', '12,345.6', '600', 'DD862', '5(15)', 'A1234', 'B5678', 'C9012', '1.000', '1.136', '-11.99', 'มิเตอร์ทำงานปกติ', 'นายฉัตรชัย', 'มต.ทม.๕/๑ ป.๕๘'])
    if (!mf.includes(t)) throw new Error('meter form missing ' + t + ' :: ' + mf.slice(0, 400));
  await page.evaluate(() => { const s = document.querySelector('.mf-scale'); s.style.transform = 'none'; s.style.height = 'auto'; document.querySelector('#toast').classList.add('hidden'); });
  await page.locator('.mf-page').screenshot({ path: path.join(OUT, '16-meter-form.png') });
  await page.evaluate(() => { window.print = () => { window.__printed = true; }; });
  await page.click('.modal-bg:last-child [data-pr]'); await page.waitForTimeout(300);
  if (!(await page.evaluate(() => window.__printed && document.body.classList.contains('printing') && !!document.querySelector('#printArea .mf-page')))) throw new Error('print area');
  await page.waitForTimeout(1200);
  await page.evaluate(() => { const pa = document.getElementById('printArea'); pa.innerHTML = document.querySelector('.mf-scale').innerHTML; document.body.classList.add('printing'); });
  await page.pdf({ path: path.join(OUT, '16-meter-form.pdf'), format: 'A4', printBackground: true, preferCSSPageSize: true });
  await page.evaluate(() => { document.body.classList.remove('printing'); document.getElementById('printArea').innerHTML = ''; });
  await page.click('.modal-bg:last-child [data-x2]');
  await page.click(`${box1} [data-iedit]`); if (await cardBg(box1) !== 'bg-green-50' || await page.isVisible(`${box1} [data-mform]`)) throw new Error('recorded card light green');
  await openItem(box2); await page.click(`${box2} [data-res="DONE"]`); await page.click(`${box2} [data-ins="DAMAGED"]`);
  if (!await page.$eval(`${box2} [data-inspbox]`, b => { const c = b.querySelector('[data-causebox]'), m = b.querySelector('[data-meas]'); return !!(m.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING); })) throw new Error('damage cause after measurements');
  await page.locator('#iList').screenshot({ path: path.join(OUT, '08k-items-states.png') });
  if (!(await page.$eval(`${box2} [data-isave]`, b => b.disabled))) throw new Error('damaged: save disabled without photo');
  await page.selectOption(`${box2} [data-cause]`, 'หน้าจอดับ');
  await page.click(`${box2} [data-mtv="1P2W"]`); await page.fill(`${box2} [data-m="brand"]`, 'ยี่ห้อทดสอบ'); await page.fill(`${box2} [data-m="amp"]`, '15(45)');
  await page.setInputFiles(`${box2} [data-iph]`, { name: 'm2.jpg', mimeType: 'image/jpeg', buffer: img });
  await page.waitForFunction(b => /แนบรูปแล้ว/.test(document.querySelector(b + ' [data-imsg]').textContent), box2, { timeout: 8000 });
  await page.click(`${box2} [data-isave]`);
  await page.waitForFunction(b => /บันทึกแล้ว/.test((document.querySelector(b + ' [data-imsg]') || {}).textContent || ''), box2, { timeout: 8000 });
  if (!/มิเตอร์ชำรุด: หน้าจอดับ/.test(await page.textContent(box2))) throw new Error('damaged cause shown');
  // กรอกเฉพาะประเภท/ผลิตภัณฑ์/ขนาด ก็พิมพ์แบบฟอร์มได้ ค่าอื่นเว้นว่าง
  await openItem(box2); await page.click(`${box2} [data-mform]`); await page.waitForSelector('.mf-page', { timeout: 8000 });
  { const t = await page.textContent('.mf-page'); if (!t.includes('ยี่ห้อทดสอบ') || !t.includes('15(45)') || !t.includes('2002002') || /undefined|NaN/.test(t)) throw new Error('sparse meter form ' + t.slice(0, 300)); }
  await page.evaluate(() => { const s = document.querySelector('.mf-scale'); s.style.transform = 'none'; s.style.height = 'auto'; });
  await page.locator('.modal-bg:last-child .mf-prev').screenshot({ path: path.join(OUT, '16b-meter-form-sparse.png') });
  await page.click('.modal-bg:last-child [data-x2]');
  if (await page.$('.modal-bg .slot[data-kind="BEFORE"]')) throw new Error('inspection order must not ask for site photos');
  // WeSafe after the item was saved: open the editor again and add photos
  await openItem(box1); await page.click(`${box1} [data-wst]`);
  await page.setInputFiles(`${box1} input[data-up="WS_AREA"]`, { name: 'w.jpg', mimeType: 'image/jpeg', buffer: img });
  await page.waitForFunction(b => document.querySelector(b + ' .slot[data-kind="WS_AREA"].okk'), box1, { timeout: 8000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, '08d-wesafe-later.png') });
  await page.waitForTimeout(500);
  await shot('08c-inspection');
  // ส่งปิดงานโดย 2002003 ยังไม่ได้ทำ → ยืนยัน → ปิดงานส่วนที่ทำแล้ว และเปิดใบสั่งงานใหม่ให้งานคงค้าง
  for (const k of ['WS_PLAN', 'WS_RISK']) {
    await page.setInputFiles(`${box1} input[data-up="${k}"]`, { name: k + '.jpg', mimeType: 'image/jpeg', buffer: img });
    await page.waitForFunction(([b, k]) => document.querySelector(b + ` .slot[data-kind="${k}"].okk`), [box1, k], { timeout: 8000 });
  }
  if (!/ไม่บังคับ/.test(await page.textContent('.modal-bg'))) throw new Error('4.5 result detail optional');
  await page.click('#rGo'); await page.waitForSelector('text=ส่งปิดงานโดยมีงานคงค้าง', { timeout: 8000 });
  if (!/2002003/.test(await page.textContent('.modal-bg:last-child'))) throw new Error('pending list');
  await page.evaluate(() => document.querySelector('#toast').classList.add('hidden'));
  await shot('08g-carry-confirm');
  await page.click('.modal-bg:last-child [data-ok]'); await page.waitForTimeout(1500);
  const carryMsg = await toastText();
  const m2 = carryMsg.match(/งานคงค้าง 1 หมายเลข เปิดใบสั่งงานใหม่ (WO-\S+)/);
  if (!m2) throw new Error('carry toast ' + carryMsg);
  await page.evaluate(() => document.querySelector('#toast').classList.add('hidden'));
  await navTo('mine'); await page.waitForTimeout(800);
  await page.click(`#view >> text=${m2[1]}`); await page.waitForSelector('#rGo');
  if (!/งานคงค้างจาก/.test(await page.textContent('.modal-bg')) || !(await page.$('[data-item="2002003"]')) || (await page.$('[data-item="2002001"]'))) throw new Error('carried order content');
  await page.evaluate(() => document.querySelector('#toast').classList.add('hidden'));
  await shot('08h-carried-order');
  await page.click('.modal-bg [data-x]');

  // 7c) 4.5 order without sub-items: order-level inspection (same as a sub-item), no site photos
  await login('487618', 'Appr1234');
  await navTo('new');
  const day3 = await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() + 3); return ymd(d); });
  await page.fill('#oTitle', 'ตรวจสอบมิเตอร์ ไม่มีใบสั่งย่อย');
  await page.fill('#cPea', '55555555'); await page.press('#cPea', 'Enter');
  await page.waitForFunction(() => /ไม่พบข้อมูล/.test(document.querySelector('#cMsg').textContent), null, { timeout: 8000 });
  await page.fill('#cName', 'ผู้ใช้ไฟ ไม่อยู่ในไฟล์');
  await page.selectOption('#oCat', '4.5');
  await setV('#oStart', day3 + 'T09:00');
  await page.selectOption('#oSup', '509168');
  await page.selectOption('#oItType', 'NONE');
  await page.selectOption('#saPr', 'P2'); await page.waitForTimeout(200);
  await page.click('#oSave');
  await page.waitForSelector('.modal-bg'); await page.waitForTimeout(800);
  const wo3 = (await page.textContent('.modal-bg .font-mono')).trim();
  await login('509168', 'Work1234');
  await navTo('mine'); await page.waitForTimeout(400);
  await page.click(`text=${wo3}`); await page.waitForSelector('#rGo');
  if (await page.$('.modal-bg .slot[data-kind="BEFORE"]')) throw new Error('4.5 order without items must not ask for site photos');
  const ob = '#oIns [data-item=""]';
  if (!await page.$(ob)) throw new Error('order-level inspection card missing');
  await page.click('#rGo'); await page.waitForTimeout(800);
  if (!/ผลการตรวจสอบมิเตอร์/.test(await toastText())) throw new Error('order inspection required ' + await toastText());
  await page.click(`${ob} [data-res="DONE"]`); await page.click(`${ob} [data-ins="VIOLATION"]`);
  if (!(await page.$eval(`${ob} [data-isave]`, b => b.disabled))) throw new Error('order inspection: save disabled without photo');
  await page.fill(`${ob} [data-note]`, 'ต่อสายตรงก่อนเข้ามิเตอร์');
  if (await page.isVisible(`${ob} [data-isave]`)) throw new Error('single order: no separate card save button');
  if (await page.isVisible('#rDet')) throw new Error('single order: no result detail');
  await page.click(`${ob} [data-mtv="3P3W_CTVT"]`);
  if ((await page.$$(`${ob} [data-m^="pf"]`)).length !== 3) throw new Error('order-level 3 phases');
  if (await page.$(`${ob} [data-m="clip0"]`)) throw new Error('clip-on only for 3P4W');
  await page.fill(`${ob} [data-m="brand"]`, 'ยี่ห้อทดสอบ'); await page.fill(`${ob} [data-m="amp"]`, '5(100)');
  await page.setInputFiles(`${ob} [data-iph]`, { name: 'm3.jpg', mimeType: 'image/jpeg', buffer: img });
  await page.waitForFunction(b => /แนบรูปแล้ว/.test(document.querySelector(b + ' [data-imsg]').textContent), ob, { timeout: 8000 });
  // มิเตอร์ 3 เฟส 4 สาย: บังคับ V, I, cos θ, คลิปออน ทุกเฟส ; kW เฟส = V×I×cos θ ; Code 093 ใช้แทนค่าจับรอบ ; %Error เทียบคลิปออนรวม
  await page.click(`${ob} [data-mtv="3P4W"]`);
  if ((await page.$$(`${ob} [data-m^="clip"]`)).length !== 3) throw new Error('3P4W clip-on inputs');
  await page.click('#rGo'); await page.waitForTimeout(800);
  if (!/3 เฟส 4 สาย กรุณากรอก: แรงดัน เฟส A/.test(await toastText())) throw new Error('3P4W required ' + await toastText());
  await page.evaluate(() => document.querySelector('#toast').classList.add('hidden'));
  const P3 = [[230, 10, 0.9, 2.1], [231, 11, 0.92, 2.3], [229, 9, 0.88, 1.9]];
  for (let j = 0; j < 3; j++) { const [v, i, pf, c] = P3[j]; await page.fill(`${ob} [data-m="v${j}"]`, String(v)); await page.fill(`${ob} [data-m="i${j}"]`, String(i)); await page.fill(`${ob} [data-m="pf${j}"]`, String(pf)); await page.fill(`${ob} [data-m="clip${j}"]`, String(c)); await page.selectOption(`${ob} [data-m="lag${j}"]`, 'LAG'); }
  await page.fill(`${ob} [data-m="k"]`, '400'); await page.fill(`${ob} [data-m="revs"]`, '10'); await page.fill(`${ob} [data-m="sec"]`, '18.5'); await page.fill(`${ob} [data-m="reading"]`, '45678.9');
  if (!/^4\.865 kW \(จับรอบ\)/.test(await page.textContent(`${ob} [data-mkw]`))) throw new Error('meter kW from revs ' + await page.textContent(`${ob} [data-mkw]`));
  await page.fill(`${ob} [data-m="c093"]`, '6.25');
  const t3 = k => page.textContent(`${ob} [data-${k}]`);
  if (await page.textContent(`${ob} [data-pk="1"]`) !== '2.338' || await t3('pkt') !== '6.221' || await t3('ckt') !== '6.300') throw new Error('3P4W per phase kW ' + await t3('pkt') + ' ' + await t3('ckt'));
  if (!/^6\.250 kW \(Code 093\)/.test(await t3('mkw')) || !/^-0\.79 %/.test(await t3('err'))) throw new Error('3P4W meter kW / err ' + await t3('mkw') + ' ' + await t3('err'));
  await page.locator(`${ob} [data-meas]`).screenshot({ path: path.join(OUT, '08i-meter-3p4w.png') });
  await shot('08e-order-inspection');
  // ไม่กดปุ่มบันทึกของกรอบ: กดบันทึกปิดงานเลย ระบบต้องบันทึกกรอบให้ก่อน
  await page.click('#rGo'); await page.waitForTimeout(1500);
  if (!/บันทึกปิดงานแล้ว/.test(await toastText())) throw new Error('order inspection auto-save + submit ' + await toastText());
  // แบบฟอร์มการตรวจสอบมิเตอร์ 3 เฟส 4 สาย (มต.ทม.5 ป.58)
  await page.evaluate(() => document.querySelector('#toast').classList.add('hidden'));
  if (await page.$('.modal-bg [data-x]')) await page.click('.modal-bg [data-x]');
  await navTo('mine'); await page.waitForTimeout(600);
  await page.click(`#view >> text=${wo3}`); await page.waitForSelector('[data-mform]', { timeout: 8000 });
  await page.click('[data-mform]'); await page.waitForSelector('.mf3', { timeout: 8000 }); await page.waitForTimeout(400);
  { const t = await page.textContent('.mf3');
    for (const x of ['55555555', 'ยี่ห้อทดสอบ', '5(100)', '45,678.9', '400', '18.5', '4.865', '6.250', '2.070', '2.338', '1.814', '6.221', '2.100', '6.300', '-0.79', 'Code 093', 'มต.ทม.๕ ป.๕๘', 'ละเมิด'])
      if (!t.includes(x)) throw new Error('3P4W form missing ' + x + ' :: ' + t.slice(0, 300));
    if (/undefined|NaN/.test(t)) throw new Error('3P4W form undefined'); }
  await page.waitForTimeout(800);
  await page.evaluate(() => { const pa = document.getElementById('printArea') || Object.assign(document.body.appendChild(document.createElement('div')), { id: 'printArea' }); pa.innerHTML = document.querySelector('.mf-scale').innerHTML; document.body.classList.add('printing'); });
  await page.pdf({ path: path.join(OUT, '17-meter-form-3p4w.pdf'), format: 'A4', printBackground: true, preferCSSPageSize: true });
  await page.evaluate(() => { document.body.classList.remove('printing'); document.getElementById('printArea').innerHTML = ''; });
  await page.click('.modal-bg:last-child [data-x2]');
  await page.click('.modal-bg [data-x]');

  // 7c2) หลายหมายเลข (เว้นวรรค) → เปิดใบสั่งย่อยพร้อมข้อมูลผู้ใช้ไฟอัตโนมัติ
  await login('487618', 'Appr1234');
  await navTo('new');
  await page.fill('#oTitle', 'ตรวจสอบมิเตอร์หลายราย');
  await page.fill('#cPea', '11111111 22222222 99999999'); await page.press('#cPea', 'Enter');
  await page.waitForSelector('#cMulti', { timeout: 8000 });
  if ((await page.$$('#cMulti tbody tr')).length !== 3) throw new Error('multi rows');
  if (!/พบข้อมูล 2 จาก 3/.test(await page.textContent('#cMsg'))) throw new Error('multi msg ' + await page.textContent('#cMsg'));
  if (await page.inputValue('#oItType') !== 'METER' || (await page.inputValue('#oPea')).split('\n').length !== 3) throw new Error('auto sub-items');
  await page.fill('#cCa', '020000000003 020000000002'); await page.press('#cCa', 'Enter'); await page.waitForTimeout(500);
  if ((await page.$$('#cMulti tbody tr')).length !== 4 || !/33333333/.test(await page.inputValue('#oPea'))) throw new Error('multi with CA ' + await page.inputValue('#oPea'));
  await page.selectOption('#oCat', '4.5');
  await setV('#oStart', day3 + 'T13:00');
  await page.selectOption('#oSup', '509168');
  await page.selectOption('#saPr', 'P2'); await page.waitForTimeout(200);
  await page.evaluate(() => document.querySelector('#toast').classList.add('hidden'));
  await page.locator('#custBox').screenshot({ path: path.join(OUT, '03c-multi-customers.png') });
  await page.click('#oSave');
  await page.waitForSelector('.modal-bg'); await page.waitForTimeout(800);
  const om = await page.textContent('.modal-bg');
  if (!/นาง ทดสอบ สอง/.test(om) || !/น.ส. ทดสอบ สาม/.test(om) || !/99999999/.test(om)) throw new Error('items with customer names');
  await page.click('.modal-bg [data-x]');
  const woMulti = (await page.textContent('.modal-bg .font-mono').catch(() => '')).trim();
  // 7c3) ใบซ้ำ: ผู้ใช้ไฟ CA เดียวกัน วันเดียวกัน → ป๊อปอัพเลือก เพิ่มเข้าใบเดิม / ให้ทีมปัจจุบันทำ
  await navTo('new');
  await page.fill('#oTitle', 'ร้องเรียนไฟตก');
  await page.fill('#cCa', '020000000002'); await page.press('#cCa', 'Enter');
  await page.waitForFunction(() => /นาง ทดสอบ สอง/.test(document.querySelector('#custBox').innerText), null, { timeout: 8000 });
  await page.selectOption('#oCat', '4.5');
  await setV('#oStart', day3 + 'T15:00');
  await page.selectOption('#oSup', '503679'); await page.selectOption('#saPr', 'P3'); await page.waitForTimeout(200);
  await page.click('#oSave');
  await page.waitForSelector('[data-take]', { timeout: 8000 });
  { const t = await page.textContent('.modal-bg:last-child');
    if (!/ผู้ใช้ไฟรายเดียวกันในวันเดียวกัน/.test(t) || !/22222222/.test(t) || !/นายฉัตรชัย/.test(t) || !(await page.$('[data-merge]'))) throw new Error('dup dialog ' + t.slice(0, 300)); }
  await page.evaluate(() => document.querySelector('#toast').classList.add('hidden'));
  await page.locator('.modal-bg:last-child .card').screenshot({ path: path.join(OUT, '03d-duplicate-ca.png') });
  await page.click('[data-take]'); await page.waitForTimeout(1500);
  if (!/บันทึก/.test(await toastText())) throw new Error('take-over save ' + await toastText());
  await page.evaluate(() => document.querySelectorAll('.modal-bg').forEach(m => m.remove()));

  // 7d) transformer load measurement
  await navTo('tr'); await page.waitForTimeout(500);
  await page.click('[data-tt="list"]'); await page.waitForTimeout(400);
  await page.click('#tAdd');
  await page.fill('#fPea', '0060001'); await page.click('[data-grp="phase"] [data-v="1"]'); await page.click('[data-grp="kind"] [data-v="SEAL"]');
  await page.fill('#fKva', '50'); await page.fill('#fLoc', 'ซอยทดสอบ 1'); await page.fill('#fGrp', 'สายทดสอบ');
  await page.click('#fHere'); await page.waitForFunction(() => document.querySelector('#fLat').value !== '', null, { timeout: 8000 });
  await page.click('#fGo'); await page.waitForTimeout(700);
  if (!/บันทึกหม้อแปลง PEA 60001/.test(await toastText())) throw new Error('add transformer ' + await toastText());
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#tTpl')]);
  await dl.saveAs(path.join(OUT, 'tr-template.xlsx'));
  const XL = require('xlsx'), tplPath = path.join(OUT, 'tr-import.xlsx');
  const tpl = XL.read(require('fs').readFileSync(await dl.path()), { type: 'buffer' });
  const head = XL.utils.sheet_to_json(tpl.Sheets[tpl.SheetNames[0]], { header: 1 })[0];
  if (!/หมายเลข PEA หม้อแปลง/.test(head[0]) || !/Seal type/.test(head[2])) throw new Error('template header ' + head);   // (headless Chromium names blob downloads "download")
  const wb2 = XL.utils.book_new();
  XL.utils.book_append_sheet(wb2, XL.utils.aoa_to_sheet([head, ['0060002', '3 เฟส', 'Conservator type', '160', 'หน้าโรงเรียนทดสอบ', '', '', 'สายทดสอบ'], ['60003', '2 เฟส', 'Seal type', '30', 'ผิด']]), 'ข้อมูลหม้อแปลง');
  XL.writeFile(wb2, tplPath);
  await page.setInputFiles('#tImp', tplPath); await page.waitForSelector('text=ผลการนำเข้าข้อมูลหม้อแปลง', { timeout: 8000 });
  const impTxt = await page.textContent('.modal-bg:last-child');
  if (!/เพิ่มใหม่ 1/.test(impTxt) || !/แถว 3/.test(impTxt)) throw new Error('import result ' + impTxt);
  await page.click('.modal-bg:last-child [data-x]'); await page.waitForTimeout(400);
  await shot('14a-transformers');
  // measure tab: choosing a group lists every transformer in it as cards
  await page.click('[data-tt="measure"]'); await page.waitForTimeout(400);
  if (!/เพิ่มข้อมูลหม้อแปลงเครื่องใหม่/.test(await page.textContent('#tNew'))) throw new Error('prominent add button');
  await page.selectOption('#tGrp', 'สายทดสอบ'); await page.waitForTimeout(300);
  if ((await page.$$('[data-tc]')).length !== 2) throw new Error('group cards ' + (await page.$$('[data-tc]')).length);
  await page.click('[data-tc]:has-text("60002")'); await page.waitForTimeout(500);
  await page.click('#tHere'); await page.waitForTimeout(800);
  if (!/บันทึกพิกัดหม้อแปลงแล้ว/.test(await toastText())) throw new Error('tr location ' + await toastText());
  if (await page.$('#tNf')) throw new Error('entry form must wait for the new-measurement button');
  await page.click('#tOpen'); await page.waitForTimeout(300);
  await page.fill('#tNf', '2'); await page.dispatchEvent('#tNf', 'change'); await page.waitForTimeout(300);
  if ((await page.$$('[data-tv]')).length !== 24) throw new Error('3-phase x 2 feeders = 24 values, got ' + (await page.$$('[data-tv]')).length);
  await page.fill('#tNf', '1'); await page.dispatchEvent('#tNf', 'change'); await page.waitForTimeout(300);
  const cells = await page.$$eval('[data-tv]', a => a.map(x => x.dataset.tv));
  if (cells.length !== 12) throw new Error('3-phase x 1 feeder = 12 values');
  const val = { v: '230', i: '40', pf: '0.9', kw: '8.28' };
  for (const k of cells) await page.fill(`[data-tv="${k}"]`, val[k.split('_')[2]]);
  for (const k of cells.slice(0, 4)) {
    await page.setInputFiles(`[data-tp="${k}"]`, { name: k + '.jpg', mimeType: 'image/jpeg', buffer: img });
    await page.waitForFunction(k => /แนบรูปแล้ว/.test(document.querySelector(`[data-tps="${k}"]`).textContent), k, { timeout: 8000 });
  }
  if (!/24\.840 kW/.test(await page.textContent('#tSum'))) throw new Error('tr sum ' + await page.textContent('#tSum'));
  // F2 has no load: fill all zeros with one click; photos optional
  await page.fill('#tNf', '2'); await page.dispatchEvent('#tNf', 'change'); await page.waitForTimeout(300);
  if (await page.inputValue('[data-tv="0_0_v"]') !== '230') throw new Error('F1 values kept after feeder change');
  await page.click('[data-zero="1"]');
  await page.fill('[data-fd="0"]', 'หันหน้าเข้าหม้อแปลงด้านซ้ายมือ');
  const z = await page.$$eval('[data-tv^="1_"]', a => a.map(x => x.value));
  if (z.length !== 12 || z.some(v => v !== '0')) throw new Error('fill zeros ' + z);
  await page.evaluate(() => document.querySelector('#toast').classList.add('hidden'));
  await shot('14b-transformer-measure');
  await page.click('#tSave'); await page.waitForSelector('text=ผลการวัดโหลดหม้อแปลง PEA', { timeout: 8000 }); await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(OUT, '14c-transformer-result.png') });
  await page.click('.modal-bg:last-child [data-x]');
  // same transformer stays selected: record again (e.g. 18.00 then 18.30), times listed, tap to view
  await page.waitForFunction(() => document.querySelectorAll('#tHist [data-tl]').length === 1, null, { timeout: 8000 });
  await page.click('#tOpen'); await page.waitForTimeout(300);
  if (await page.inputValue('#tNf') !== '2') throw new Error('feeder count defaults to previous');
  if (await page.inputValue('[data-fd="0"]') !== 'หันหน้าเข้าหม้อแปลงด้านซ้ายมือ') throw new Error('feeder description remembered');
  await page.click('[data-zero="0"]'); await page.click('[data-zero="1"]'); await page.click('#tSave');
  await page.waitForSelector('text=ผลการวัดโหลดหม้อแปลง PEA', { timeout: 8000 }); await page.click('.modal-bg:last-child [data-x]');
  await page.waitForFunction(() => document.querySelectorAll('#tHist [data-tl]').length === 2, null, { timeout: 8000 });
  if (!/วัดแล้ว 2 ครั้ง/.test(await page.textContent('[data-tc]:has-text("60002")'))) throw new Error('card count');
  await page.evaluate(() => document.querySelector('#toast').classList.add('hidden'));
  await shot('14d-transformer-history');
  await page.click('#tHist [data-tl]:last-child'); await page.waitForSelector('text=ผลการวัดโหลดหม้อแปลง PEA', { timeout: 8000 });
  const old = await page.textContent('.modal-bg:last-child');
  if (!/24\.84 kW/.test(old) || !/หันหน้าเข้าหม้อแปลงด้านซ้ายมือ/.test(old)) throw new Error('older measurement detail');
  await page.click('.modal-bg:last-child [data-x]');
  // edit transformer from the measurement page
  await page.click('#tEdit'); await page.fill('#fLoc', 'หน้าโรงเรียนทดสอบ (แก้)'); await page.click('#fGo'); await page.waitForTimeout(700);
  if (!/หน้าโรงเรียนทดสอบ \(แก้\)/.test(await page.textContent('#tWork'))) throw new Error('edit from measure page');
  // delete the latest measurement
  await page.click('#tHist [data-tl]'); await page.waitForSelector('[data-dl]'); await page.click('[data-dl]'); await page.click('.modal-bg:last-child [data-ok]');
  await page.waitForFunction(() => document.querySelectorAll('#tHist [data-tl]').length === 1, null, { timeout: 8000 });
  await page.click('[data-tt="history"]'); await page.waitForTimeout(600);
  if (!/60002/.test(await page.textContent('#trBody')) || !/24\.84/.test(await page.textContent('#trBody')) || !/>2</.test(await page.innerHTML('#trBody'))) throw new Error('tr history');

  // 7b) สิทธิ์ตามสังกัด: ผมต. (ไม่ใช่ผู้อนุมัติ) = วัดโหลด + Dashboard kW, สังกัดอื่น = Dashboard kW อย่างเดียว
  await login('520001', 'Load1234');
  const navT = await page.$$eval('#nav a', a => a.map(x => x.dataset.v));
  if (navT.join() !== 'tr,trdash') throw new Error('ผมต. nav ' + navT);
  if (!(await page.$('#trBody'))) throw new Error('ผมต. home should be load measurement');
  const today = await page.evaluate(() => S.boot.today);
  const seed = [];
  [['60002', [[8, 18.2], [10, 26.5], [13, 31.4], [15, 22.1], [18, 35.8]]], ['60001', [[8, 9.4], [10, 12.6], [13, 15.9], [18, 19.3]]]].forEach(([pea, l]) =>
    l.forEach(([h, kw]) => seed.push({ pea: pea, at: today + ' ' + String(h).padStart(2, '0') + ':' + (pea === '60001' ? '15' : '40') + ':00', kw: kw })));
  await page.evaluate(rows => fetch('/__seed', { method: 'POST', body: JSON.stringify(rows) }), seed);
  const trsAll = await page.evaluate(() => call('listTransformers', {}, { silent: true }).then(d => d.list.map(t => t.pea_no)));
  if (!trsAll.includes('60001')) console.warn('transformer 60001 not found: ' + trsAll);
  await navTo('trdash'); await page.waitForSelector('#dHour svg', { timeout: 8000 }); await page.waitForTimeout(300);
  const bars = await page.$$eval('#dHour .b', a => a.length);
  if (bars < 5) throw new Error('hourly bars ' + bars);
  if ((await page.$$eval('#dHour [data-bi]', a => a.length)) !== 24) throw new Error('24 hourly slots');
  if ((await page.$$('#dTrs svg')).length < 2) throw new Error('per-transformer charts');
  await page.hover('#dHour [data-bi="13"]'); await page.waitForTimeout(200);
  const tipTxt = await page.textContent('#vizTip');
  if (!/13\.00–14\.00/.test(tipTxt) || !/kW รวม/.test(tipTxt) || !/47\.3 kW/.test(tipTxt) || !/หม้อแปลง 2 เครื่อง/.test(tipTxt)) throw new Error('tooltip ' + tipTxt);
  await page.click('#dMode [data-md="kwh"]'); await page.waitForTimeout(300);
  await page.hover('#dTrs [data-trc="1"] [data-bi="13"]'); await page.waitForTimeout(200);
  const tipH = await page.textContent('#vizTip');
  if (!/kWh/.test(tipH)) throw new Error('kWh tooltip ' + tipH);
  await shot('15a-dashboard-kwh');
  await page.mouse.move(0, 0);
  await page.click('#dMode [data-md="kw"]'); await page.waitForTimeout(300);
  await page.hover('#dHour [data-bi="18"]'); await page.waitForTimeout(200);
  await shot('15a-dashboard-kw');
  await page.mouse.move(0, 0);
  await page.click('#dTrs button[data-rd]'); await page.waitForSelector('text=ผลการวัดโหลดหม้อแปลง PEA', { timeout: 8000 }); await page.click('.modal-bg:last-child [data-x]');
  if (!/ผมต\./.test((await page.evaluate(() => call('listOrders', { view: 'mine' }, { silent: true }).then(() => 'no', e => e.message || String(e)))))) throw new Error('ผมต. must not list orders');
  await login('530001', 'Dash1234');
  const navD = await page.$$eval('#nav a', a => a.map(x => x.dataset.v));
  if (navD.join() !== 'trdash') throw new Error('dashboard-only nav ' + navD);
  await page.waitForSelector('#dHour svg', { timeout: 8000 });
  await page.evaluate(() => go('calendar')); await page.waitForTimeout(300);
  if (!(await page.$('#dHour'))) throw new Error('dashboard-only user redirected to dashboard');
  if (await page.$('#dTrs button[data-rd]')) throw new Error('dashboard-only user cannot open measurement detail');
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300);
  await page.evaluate(() => viewTrDash()); await page.waitForSelector('#dHour svg'); await page.waitForTimeout(300);
  await shot('15b-dashboard-only-mobile');
  await page.setViewportSize({ width: 1280, height: 900 });

  // 8) head: users & role management, master data
  await login('497379', 'Head1234');
  const navH = await page.$$eval('#nav a', a => a.map(x => x.dataset.v));
  if (navH.join() !== 'calendar,stats,trdash,all,new,mine,approve,users,tr,master') throw new Error('head nav ' + navH);
  await shot('12a-sidebar');
  await navTo('users'); await page.waitForTimeout(800);
  await shot('12-users');
  await page.click('#uP [data-ok="111111"]'); await page.waitForTimeout(600);
  // mobile calendar
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click('#navBtn'); await page.waitForTimeout(300);
  await shot('13a-mobile-menu');
  await navTo('calendar'); await page.waitForTimeout(800);
  if (await page.$eval('#side', e => e.classList.contains('open'))) throw new Error('sidebar should close after choosing');
  await shot('13-mobile-calendar');
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  if (sw > 400) console.warn('mobile horizontal overflow: ' + sw);

  if (errors.length) throw new Error('page errors: ' + errors.join(' | '));
  console.log('E2E PASSED, wo=' + wo + ' due=' + due);
  await browser.close();
})().catch(async e => { console.error('E2E FAILED:', e.message, await global.__page.textContent('#toast').catch(() => ''), (global.__errs || []).join(' | '), (e.stack || '').split('\n').find(l => l.includes('e2e.js')) || ''); try { await global.__page.screenshot({ path: path.join(OUT, 'zz-fail.png'), fullPage: true }); } catch (x) {} process.exit(1); });
