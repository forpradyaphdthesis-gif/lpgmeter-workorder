// สร้างหน้าเว็บสำหรับ GitHub Pages จาก apps-script/Index.html (ไฟล์ต้นฉบับเดียว) → _site/
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), out = path.join(root, '_site');
fs.mkdirSync(out, { recursive: true });
let html = fs.readFileSync(path.join(root, 'apps-script', 'Index.html'), 'utf8');
const tag = '<script src="https://cdn.tailwindcss.com/3.4.5"></script>';
if (!html.includes(tag)) throw new Error('ไม่พบแท็ก tailwind ใน Index.html');
html = html.replace(tag, '<script src="config.js"></script>\n' + tag);
fs.writeFileSync(path.join(out, 'index.html'), html);
fs.copyFileSync(path.join(root, 'docs', 'config.js'), path.join(out, 'config.js'));
fs.writeFileSync(path.join(out, '.nojekyll'), '');
console.log('built _site/index.html + config.js');
