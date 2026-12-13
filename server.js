// เซิร์ฟเวอร์ทดสอบ: เสิร์ฟ Index.html + จำลอง google.script.run ด้วย Code.gs ใน gas-mock
const http = require('http');
const fs = require('fs');
const path = require('path');
const { makeEnv, hashPw } = require('./gas-mock');

const REGID = '1KjREpFptZSyCYMgCc2XnRCsMk0fGaztj2T2MCl8kP6Y';
const H = ['ชื่อ - สกุล', 'รหัสพนักงาน', 'Password', 'สังกัด', 'Username', 'ประเภทบุคลากร', 'สิทธิ์การเข้าถึง', 'วันที่ลงทะเบียน', 'ลำดับที่ลงทะเบียน', 'สถานะบัญชี', 'วันที่พิจารณา', 'รหัสอนุมัติ', 'อีเมล'];
const U = (name, id, pw, st) => [name, id, hashPw(pw), 'ผมต.', id, 'พนักงาน', 'ทุกหัวข้อ', '', '', st || 'อนุมัติแล้ว', '', 'tok' + id, ''];
const env = makeEnv({ customerXlsx: path.join(__dirname, 'fixtures', 'customers.xlsx'), registerId: REGID, registerData: [H,
  U('นายปรัชญา ปัญญาอิ่นแก้ว', '497379', 'Head1234'), U('นายสุชาติ ใจงาม', '487618', 'Appr1234'),
  U('พิชยา ณ ลำปาง', '506619', 'Appr1234'), U('นายฉัตรชัย ศรีตนชัย', '509168', 'Work1234'),
  U('วราวุฒิ ปัญญาเก่ง', '503679', 'Work1234'), U('ผู้ใช้ รออนุมัติ', '111111', 'Pend1234', 'รออนุมัติ')] });
env.setup();

const shim = `<script>window.google={script:{run:(function(){function R(ok,ko){this.ok=ok;this.ko=ko;}
R.prototype.withSuccessHandler=function(f){return new R(f,this.ko)};R.prototype.withFailureHandler=function(f){return new R(this.ok,f)};
R.prototype.api=function(t,a,p){var s=this;fetch('/api',{method:'POST',body:JSON.stringify({token:t,action:a,payload:p})}).then(function(r){return r.json()}).then(function(j){s.ok&&s.ok(j)},function(e){s.ko&&s.ko(e)})};
return new R();})(),url:{getLocation:function(cb){var p={};new URLSearchParams(location.search).forEach(function(v,k){p[k]=v});setTimeout(function(){cb({parameter:p})},50)}}}};</script>`;
http.createServer((req, res) => {
  if (req.url === '/api' && req.method === 'POST') {
    let b = ''; req.on('data', c => b += c); req.on('end', () => {
      const q = JSON.parse(b);
      const out = env.api(q.token, q.action, q.payload);
      res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(out));
    });
    return;
  }
  let html = fs.readFileSync(path.join(__dirname, '..', 'Index.html'), 'utf8');
  /* จำลอง Apps Script: ตัดข้อความที่ดูเหมือนคอมเมนต์ออกจากสคริปต์ inline แบบไม่สนสตริง */
  html = html.replace(/(<script(?: id="[\w-]+")?>)([\s\S]*?)<\/script>/g, (m, tag, js) => tag + js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '') + '</script>');
  html = html.replace('<head>', '<head>' + shim);
  res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(html);
}).listen(process.env.PORT || 8787, () => console.log('test server on ' + (process.env.PORT || 8787)));
