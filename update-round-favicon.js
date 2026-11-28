// Run from the folder containing server.js: node update-round-favicon.js
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, 'public');
const tag = '<link rel="icon" type="image/png" href="/images/enriquez-favicon-round.png?v=2">';
if (!fs.existsSync(path.join(root,'images','enriquez-favicon-round.png'))) {
  console.error('First copy public/images/enriquez-favicon-round.png from the ZIP.');
  process.exit(1);
}
let updated=0;
function walk(dir) {
 for(const ent of fs.readdirSync(dir,{withFileTypes:true})) {
  const file=path.join(dir,ent.name);
  if(ent.isDirectory()) {walk(file);continue;}
  if(!ent.isFile() || !file.toLowerCase().endsWith('.html')) continue;
  let html=fs.readFileSync(file,'utf8');
  if(!/<head\b[^>]*>/i.test(html)) continue;
  html=html.replace(/<link\b(?=[^>]*\brel\s*=\s*["'](?:shortcut\s+)?icon["'])[^>]*>\s*/gi,'');
  html=html.replace(/<head\b[^>]*>/i, match=>match+'\n    '+tag);
  fs.writeFileSync(file,html,'utf8');updated++;
 }
}
walk(root);
console.log('Clean round favicon installed on '+updated+' HTML pages. Hard-refresh Chrome (Ctrl+Shift+R).');
