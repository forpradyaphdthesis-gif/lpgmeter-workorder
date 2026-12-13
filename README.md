# ระบบมอบหมายและติดตามงาน (ใบสั่งงาน) ผมต. กฟจ.ลำปาง

โครงสร้างเหมือนระบบเบิกจ่าย/ตรวจนับพัสดุ ผมต.
- **Backend**: Google Apps Script ผูกกับ Google Sheet "ฐานข้อมูลใบสั่งงาน ผมต." ใช้ชีต Register ร่วมกับ Dashboard ผมต. และระบบพัสดุ
- **หน้าเว็บ**: GitHub Pages ส่งคำขอไปที่ Apps Script `/exec` แบบ POST text/plain (เปิดผ่าน URL `/exec` ตรงๆ ก็ได้)

```
src/Index.html      หน้าเว็บ (ไฟล์ต้นฉบับ อ่าน/แก้ที่นี่)
apps-script/        โค้ดที่วางใน Apps Script (Code.gs, Index.html ที่ build แล้ว, appsscript.json)
tools/build-gas.js  สร้าง apps-script/Index.html จาก src/Index.html
docs/config.js      ตั้งค่า API_URL ของหน้าเว็บบน GitHub Pages
tools/build-pages.js  สร้างหน้าเว็บ GitHub Pages จาก apps-script/Index.html → _site/
.github/workflows/  pages.yml (เผยแพร่หน้าเว็บ), apps-script.yml (ทดสอบ + อัปโหลดโค้ดขึ้น Apps Script)
test/               ตัวจำลอง Apps Script + ชุดทดสอบ (node test/backend.test.js)
```

แก้หน้าเว็บที่ `src/Index.html` แล้วรัน `node tools/build-gas.js` เพื่อสร้าง `apps-script/Index.html` (ไฟล์ที่วางใน Apps Script และใช้กับ GitHub Pages)
เหตุผล: Apps Script ตัดข้อความที่ดูเหมือนคอมเมนต์ในสคริปต์ทิ้งโดยไม่สนว่าอยู่ในสตริง ทำให้โค้ดเสีย จึงเก็บสคริปต์หลักเป็น base64 แล้วถอดกลับตอนเปิดหน้า (วิธีเดียวกับระบบพัสดุ) ห้ามแก้ `apps-script/Index.html` โดยตรง

## 1. ติดตั้ง Backend (Apps Script) ครั้งแรก
1. สร้าง Google Sheet ใหม่ชื่อ **ฐานข้อมูลใบสั่งงาน ผมต.** โดยใช้บัญชีเจ้าของไฟล์ "BackEnd - ระบบสมาชิก Dashboard แผนกมิเตอร์"
2. ไปที่ **ส่วนขยาย → Apps Script** แล้ววาง `apps-script/Code.gs` จากนั้นกด ＋ → HTML ตั้งชื่อ `Index` แล้ววาง `apps-script/Index.html`
   (หรือใช้ clasp ตามข้อ 3)
3. ไปที่การตั้งค่าโปรเจกต์ ตั้งเขตเวลาเป็น Bangkok และติ๊ก "แสดงไฟล์ appsscript.json" ถ้าจะใช้ clasp
4. รันฟังก์ชัน **setup** หนึ่งครั้ง แล้วอนุญาตสิทธิ์
5. **Deploy → New deployment → Web app** โดยตั้ง Execute as: **Me** และ Who has access: **Anyone**
6. จดค่า 2 อย่าง:
   - URL ที่ลงท้าย `/exec` (ใช้เป็น API_URL)
   - **Deployment ID** (Deploy → Manage deployments)

## 2. หน้าเว็บบน GitHub Pages
1. สร้าง repo (Private ก็ได้ ถ้าบัญชีรองรับ Pages แบบ Private ไม่อย่างนั้นใช้ Public) แล้ว push ไฟล์ทั้งหมดในโฟลเดอร์นี้
2. แก้ `docs/config.js` ใส่ URL `/exec` ของข้อ 1.6 แล้ว commit
3. ไปที่ **Settings → Pages → Build and deployment → Source** แล้วเลือก **GitHub Actions**
4. workflow **Deploy หน้าเว็บ GitHub Pages** จะทำงานเอง (หรือสั่งที่แท็บ Actions → Run workflow) และได้ URL รูปแบบ `https://<ชื่อผู้ใช้>.github.io/<ชื่อ repo>/`
5. นำ URL นี้ไปใส่ในชีต **Config** ที่คีย์ `FRONTEND_URL` แล้วลิงก์ `/exec` เดิมจะพาผู้ใช้ไปหน้า GitHub Pages ให้เอง และลิงก์ในอีเมลแจ้งเตือนก็จะใช้ URL นี้ด้วย
   - ลิงก์ลงทะเบียนคือ `https://<ชื่อผู้ใช้>.github.io/<ชื่อ repo>/?page=register`
   - ปุ่มอนุมัติผู้ใช้ในอีเมลยังวิ่งไปที่ `/exec` เหมือนเดิม

## 3. (ไม่บังคับ) ให้ GitHub อัปโหลดโค้ดขึ้น Apps Script อัตโนมัติ
เมื่อ push ไฟล์ใน `apps-script/` เข้า main แล้ว workflow **Deploy Apps Script** จะรันชุดทดสอบ จากนั้น `clasp push` และอัปเดต Deployment เดิม URL `/exec` จึงไม่เปลี่ยน

ตั้งค่าครั้งเดียว:
1. เปิด Apps Script API ที่ https://script.google.com/home/usersettings
2. ในเครื่องตัวเองรัน `npm i -g @google/clasp@2.4.2` และ `clasp login` (ล็อกอินด้วยบัญชีเจ้าของสคริปต์) จะได้ไฟล์ `~/.clasprc.json`
3. ที่ repo → **Settings → Secrets and variables → Actions** ให้เพิ่ม 3 ค่า:
   - `CLASPRC_JSON` = เนื้อหาทั้งไฟล์ `~/.clasprc.json` (ข้อมูลนี้เป็นสิทธิ์เข้าบัญชี Google ห้ามใส่ลงในไฟล์ใน repo)
   - `SCRIPT_ID` = Script ID (ดูได้ที่การตั้งค่าโปรเจกต์ Apps Script)
   - `DEPLOYMENT_ID` = Deployment ID จากข้อ 1.6
4. แท็บ **Variables** เพิ่ม `CLASP_DEPLOY` = `true` เพื่อเปิดการอัปโหลดอัตโนมัติ (ถ้าไม่ตั้ง workflow จะรันแค่ชุดทดสอบ แล้วข้ามขั้นอัปโหลด ไม่ขึ้น error)

ถ้าจะใช้ clasp ในเครื่อง ให้คัดลอก `.clasp.json.example` เป็น `.clasp.json` ใส่ Script ID แล้วรัน `clasp push`

## ทดสอบในเครื่อง
```
node test/backend.test.js                 # ทดสอบ backend ด้วยตัวจำลอง Apps Script
cd test && npm i && npm run css           # สร้าง CSS ใช้ทดสอบหน้าเว็บ
node server.js & node e2e.js              # ทดสอบหน้าเว็บแบบเปิดใน Apps Script (ต้องมี Playwright)
HOSTED=1 node server.js & node e2e.js     # ทดสอบหน้าเว็บแบบ GitHub Pages
```

รายละเอียดการใช้งาน สิทธิ์ และวิธีคำนวณ Dashboard อยู่ในไฟล์ คู่มือติดตั้ง.md
