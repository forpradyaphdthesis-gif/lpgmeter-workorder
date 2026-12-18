// สร้างหน้าเว็บสำหรับ GitHub Pages จาก apps-script/Index.html และ apps-script/Inv.html → _site/ (index.html + inv.html)
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), out = path.join(root, '_site');
fs.mkdirSync(out, { recursive: true });
const tag = '<script src="https://cdn.tailwindcss.com/3.4.5"></script>';
[['Index.html', 'index.html'], ['Inv.html', 'inv.html']].forEach(([src, dst]) => {
  let html = fs.readFileSync(path.join(root, 'apps-script', src), 'utf8');
  if (!html.includes(tag)) throw new Error('ไม่พบแท็ก tailwind ใน ' + src);
  html = html.replace(tag, '<script src="config.js"></script>\n' + tag);
  fs.writeFileSync(path.join(out, dst), html);
});
fs.copyFileSync(path.join(root, 'docs', 'config.js'), path.join(out, 'config.js'));
fs.writeFileSync(path.join(out, '.nojekyll'), '');
console.log('built _site/index.html + inv.html + config.js');
