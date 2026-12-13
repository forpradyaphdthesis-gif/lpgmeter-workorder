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
  await ctx.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
  await ctx.route('https://cdn.sheetjs.com/**', r => r.fulfill({ contentType: 'text/javascript', path: require.resolve('xlsx/dist/xlsx.full.min.js') }));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.dismiss());
  const shot = n => page.screenshot({ path: path.join(OUT, n + '.png'), fullPage: true });
  const login = async (u, p) => {
    await page.goto(URL); await page.evaluate(() => localStorage.clear()); await page.goto(URL);
    await page.fill('#lU', u); await page.fill('#lP', p); await page.click('#lGo');
    await page.waitForSelector('#app:not(.hidden)'); await page.waitForTimeout(400);
  };
  const toastText = async () => (await page.textContent('#toast')).trim();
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
  if (/ทดสอบ สอง/.test(await page.textContent('#cInfo'))) throw new Error('info must wait for meter type');
  await page.click('#cType [data-mt="3P4W_CT"]');
  const info = await page.textContent('#cInfo');
  if (!/นาง ทดสอบ สอง & ลูก/.test(info) || !/2 ม\.2/.test(info) || !/22222222/.test(info) || /0022222222/.test(info) || !/ประกอบ CT แรงต่ำ/.test(info)) throw new Error('customer info ' + info);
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
  await page.click(`text=${wo}`); await page.waitForSelector('#rDet');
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
  await page.click('#cType [data-mt="1P2W"]');
  await page.selectOption('#oCat', '4.5');
  await setV('#oStart', tomorrow + 'T13:00');
  await page.selectOption('#oSup', '509168');
  await page.selectOption('#oItType', 'METER');
  await page.fill('#oPea', '2002001\n2002002'); await page.dispatchEvent('#oPea', 'input');
  await page.selectOption('#saPr', 'P1'); await page.waitForTimeout(200);
  await shot('03b-new-order-self-approve');
  await page.click('#oSave');
  await page.waitForSelector('.modal-bg'); await page.waitForTimeout(800);
  const wo2 = (await page.textContent('.modal-bg .font-mono')).trim();
  if (!/อนุมัติแล้ว/.test(await page.textContent('.modal-bg'))) throw new Error('self-approve status');
  await login('509168', 'Work1234');
  await navTo('mine'); await page.waitForTimeout(400);
  await page.click(`text=${wo2}`); await page.waitForSelector('#rDet');
  const box1 = '[data-item="2002001"]', box2 = '[data-item="2002002"]';
  await page.click(`${box1} [data-res="DONE"]`); await page.click(`${box1} [data-isave]`); await page.waitForTimeout(300);
  if (!/ผลการตรวจสอบ/.test(await toastText())) throw new Error('inspect required ' + await toastText());
  await page.click(`${box1} [data-ins="NORMAL"]`); await page.waitForTimeout(100);
  // meter test: reading, V/I/PF, constant, stopwatch -> kW
  if (!await page.isVisible(`${box1} [data-meas]`)) throw new Error('meter measurement box missing');
  if ((await page.$$(`${box1} [data-m^="v"]`)).length !== 1) throw new Error('1-phase meter: 1 phase row');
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
  await page.setInputFiles(`${box1} [data-iph]`, { name: 'm.jpg', mimeType: 'image/jpeg', buffer: img });
  await page.waitForFunction(b => /แนบรูปแล้ว/.test(document.querySelector(b + ' [data-imsg]').textContent), box1, { timeout: 8000 });
  await page.click(`${box1} [data-isave]`);
  await page.waitForFunction(b => /บันทึกแล้ว/.test((document.querySelector(b + ' [data-imsg]') || {}).textContent || ''), box1, { timeout: 8000 });
  await page.click(`${box2} [data-res="DONE"]`); await page.click(`${box2} [data-ins="DAMAGED"]`);
  if (!(await page.$eval(`${box2} [data-isave]`, b => b.disabled))) throw new Error('damaged: save disabled without photo');
  await page.selectOption(`${box2} [data-cause]`, 'หน้าจอดับ');
  await page.setInputFiles(`${box2} [data-iph]`, { name: 'm2.jpg', mimeType: 'image/jpeg', buffer: img });
  await page.waitForFunction(b => /แนบรูปแล้ว/.test(document.querySelector(b + ' [data-imsg]').textContent), box2, { timeout: 8000 });
  await page.click(`${box2} [data-isave]`);
  await page.waitForFunction(b => /บันทึกแล้ว/.test((document.querySelector(b + ' [data-imsg]') || {}).textContent || ''), box2, { timeout: 8000 });
  if (!/มิเตอร์ชำรุด: หน้าจอดับ/.test(await page.textContent(box2))) throw new Error('damaged cause shown');
  if (await page.$('.modal-bg .slot[data-kind="BEFORE"]')) throw new Error('inspection order must not ask for site photos');
  // WeSafe after the item was saved: open the editor again and add photos
  await page.click(`${box1} [data-iedit]`); await page.click(`${box1} [data-wst]`);
  await page.setInputFiles(`${box1} input[data-up="WS_AREA"]`, { name: 'w.jpg', mimeType: 'image/jpeg', buffer: img });
  await page.waitForFunction(b => document.querySelector(b + ' .slot[data-kind="WS_AREA"].okk'), box1, { timeout: 8000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, '08d-wesafe-later.png') });
  await page.waitForTimeout(500);
  await shot('08c-inspection');
  await page.click('.modal-bg [data-x]');

  // 7c) 4.5 order without sub-items: order-level inspection (same as a sub-item), no site photos
  await login('487618', 'Appr1234');
  await navTo('new');
  const day3 = await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() + 3); return ymd(d); });
  await page.fill('#oTitle', 'ตรวจสอบมิเตอร์ ไม่มีใบสั่งย่อย');
  await page.fill('#cPea', '55555555'); await page.press('#cPea', 'Enter');
  await page.waitForFunction(() => /ไม่พบข้อมูล/.test(document.querySelector('#cMsg').textContent), null, { timeout: 8000 });
  await page.click('#cType [data-mt="3P3W_CTVT"]');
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
  await page.click(`text=${wo3}`); await page.waitForSelector('#rDet');
  if (await page.$('.modal-bg .slot[data-kind="BEFORE"]')) throw new Error('4.5 order without items must not ask for site photos');
  const ob = '#oIns [data-item=""]';
  if (!await page.$(ob)) throw new Error('order-level inspection card missing');
  await page.fill('#rDet', 'ตรวจสอบแล้ว');
  await page.click('#rGo'); await page.waitForTimeout(800);
  if (!/ผลการตรวจสอบมิเตอร์/.test(await toastText())) throw new Error('order inspection required ' + await toastText());
  await page.click(`${ob} [data-res="DONE"]`); await page.click(`${ob} [data-ins="VIOLATION"]`);
  if (!(await page.$eval(`${ob} [data-isave]`, b => b.disabled))) throw new Error('order inspection: save disabled without photo');
  await page.fill(`${ob} [data-note]`, 'ต่อสายตรงก่อนเข้ามิเตอร์');
  await page.setInputFiles(`${ob} [data-iph]`, { name: 'm3.jpg', mimeType: 'image/jpeg', buffer: img });
  await page.waitForFunction(b => /แนบรูปแล้ว/.test(document.querySelector(b + ' [data-imsg]').textContent), ob, { timeout: 8000 });
  await shot('08e-order-inspection');
  // ไม่กดปุ่มบันทึกของกรอบ: กดบันทึกปิดงานเลย ระบบต้องบันทึกกรอบให้ก่อน
  await page.click('#rGo'); await page.waitForTimeout(1500);
  if (!/บันทึกปิดงานแล้ว/.test(await toastText())) throw new Error('order inspection auto-save + submit ' + await toastText());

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
  const t2 = await page.getAttribute('tr:has-text("60002") [data-tm]', 'data-tm');
  await page.click(`[data-tm="${t2}"]`); await page.waitForTimeout(400);
  await page.click('#tHere'); await page.waitForTimeout(800);
  if (!/บันทึกพิกัดหม้อแปลงแล้ว/.test(await toastText())) throw new Error('tr location ' + await toastText());
  await page.fill('#tNf', '2'); await page.dispatchEvent('#tNf', 'change'); await page.waitForTimeout(300);
  if ((await page.$$('[data-tv]')).length !== 24) throw new Error('3-phase x 2 feeders = 24 values, got ' + (await page.$$('[data-tv]')).length);
  await page.fill('#tNf', '1'); await page.dispatchEvent('#tNf', 'change'); await page.waitForTimeout(300);
  const cells = await page.$$eval('[data-tv]', a => a.map(x => x.dataset.tv));
  if (cells.length !== 12) throw new Error('3-phase x 1 feeder = 12 values');
  const val = { v: '230', i: '40', pf: '0.9', kw: '8.28' };
  for (const k of cells) await page.fill(`[data-tv="${k}"]`, val[k.split('_')[2]]);
  await page.click('#tSave'); await page.waitForTimeout(700);
  if (!/ถ่ายรูปค่าที่วัด/.test(await toastText())) throw new Error('tr photos required ' + await toastText());
  for (const k of cells) {
    await page.setInputFiles(`[data-tp="${k}"]`, { name: k + '.jpg', mimeType: 'image/jpeg', buffer: img });
    await page.waitForFunction(k => /แนบรูปแล้ว/.test(document.querySelector(`[data-tps="${k}"]`).textContent), k, { timeout: 8000 });
  }
  if (!/24\.840 kW/.test(await page.textContent('#tSum'))) throw new Error('tr sum ' + await page.textContent('#tSum'));
  await page.evaluate(() => document.querySelector('#toast').classList.add('hidden'));
  await shot('14b-transformer-measure');
  await page.click('#tSave'); await page.waitForSelector('text=ผลการวัดโหลดหม้อแปลง PEA', { timeout: 8000 }); await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(OUT, '14c-transformer-result.png') });
  await page.click('.modal-bg:last-child [data-x]');
  await page.click('[data-tt="history"]'); await page.waitForTimeout(600);
  if (!/60002/.test(await page.textContent('#trBody')) || !/24\.84/.test(await page.textContent('#trBody'))) throw new Error('tr history');

  // 8) head: users & role management, master data
  await login('497379', 'Head1234');
  const navH = await page.$$eval('#nav a', a => a.map(x => x.dataset.v));
  if (navH.join() !== 'calendar,stats,all,new,mine,approve,users,tr,master') throw new Error('head nav ' + navH);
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
})().catch(e => { console.error('E2E FAILED:', e.message); process.exit(1); });
