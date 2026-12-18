/* สร้าง apps-script/Index.html (ไฟล์ที่วางใน Apps Script) จาก src/Index.html (ไฟล์ต้นฉบับที่อ่าน/แก้ได้)
   Apps Script ตัดข้อความที่ดูเหมือนคอมเมนต์ (เครื่องหมาย สแลช-ดอกจัน และ สแลช-สแลช) ออกจากสคริปต์ในหน้าเว็บ
   โดยไม่สนว่าอยู่ในสตริงหรือไม่ ทำให้โค้ดเสีย จึงแปลงสคริปต์หลักเป็น base64url แล้วให้หน้าเว็บถอดกลับตอนเปิด
   (วิธีเดียวกับระบบเบิกจ่าย/ตรวจนับพัสดุ)
   ใช้: node tools/build-gas.js [ต้นฉบับ] [ปลายทาง] */
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
/* ไม่ระบุไฟล์ = สร้างทั้ง 2 หน้า: Index (ระบบมอบหมายงาน) และ Inv (ระบบเบิกจ่ายพัสดุ ที่เปิดเป็นเมนูหนึ่ง) */
const jobs = process.argv[2] ? [[process.argv[2], process.argv[3] || path.join(root, 'apps-script', 'Index.html')]]
  : ['Index', 'Inv'].map(n => [path.join(root, 'src', n + '.html'), path.join(root, 'apps-script', n + '.html')]);
jobs.forEach(([src, out]) => build(src, out));
function build(src, out) {
const html = fs.readFileSync(src, 'utf8');
const OPEN = '<script id="app-main">';
const i = html.indexOf(OPEN);
if (i < 0) throw new Error('ไม่พบ ' + OPEN + ' ในไฟล์ต้นฉบับ');
const j = html.indexOf('</script>', i);
const js = html.slice(i + OPEN.length, j);
const b64 = Buffer.from(js, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const lines = b64.match(/.{1,120}/g).join('\n');
const loader = `<script id="appcode" type="text/plain">
${lines}
</script>
<script>
(function () {
  var t = document.getElementById("appcode").textContent.replace(/\\s+/g, "").replace(/-/g, "+").replace(/_/g, "\\u002f");
  while (t.length % 4) t += "=";
  var bin = atob(t), bytes = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  var s = document.createElement("script");
  s.textContent = new TextDecoder("utf-8").decode(bytes);
  document.body.appendChild(s);
})();
</script>`;
const built = html.slice(0, i) + loader + html.slice(j + '</script>'.length);
/* ตรวจ: สคริปต์ที่เหลือแบบ inline ต้องไม่มีอะไรที่ Apps Script จะตัด */
const rest = built.replace(/<script id="appcode"[\s\S]*?<\/script>/, '');
[...rest.matchAll(/<script>([\s\S]*?)<\/script>/g)].forEach(m => {
  if (/\/\*|\*\/|\/\//.test(m[1])) throw new Error('สคริปต์ inline มีเครื่องหมายคอมเมนต์ ให้ย้ายเข้าไปในสคริปต์หลัก:\n' + m[1].slice(0, 200));
});
fs.writeFileSync(out, built);
console.log('built ' + path.relative(process.cwd(), out) + ' (' + Math.round(built.length / 1024) + ' KB)');
}
