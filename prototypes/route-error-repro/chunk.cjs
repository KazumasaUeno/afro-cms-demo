// Simulates "deployed while tab open": load app, delete a lazy chunk, navigate client-side to it.
// usage: node chunk.cjs <playwright-core> <distDir> <chunkFile> <route>
const { chromium } = require(process.argv[2]);
const http = require('http'); const fs = require('fs'); const path = require('path');
const [dist, chunk, route] = process.argv.slice(3);
let gone = false; const hits = [];
const srv = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  let f = path.join(dist, u);
  if (gone && u.endsWith(chunk)) hits.push(u);
  // Firebase Hosting rewrite: unknown path -> index.html (200 text/html)
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory() || (gone && u.endsWith(chunk))) f = path.join(dist, 'index.html');
  const t = f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : f.endsWith('.html') ? 'text/html' : 'application/octet-stream';
  res.writeHead(200, { 'content-type': t }); fs.createReadStream(f).pipe(res);
}).listen(4391, async () => {
  const b = await chromium.launch(); const p = await b.newPage();
  let loads = 0; p.on('load', () => { loads++; });
  await p.goto('http://127.0.0.1:4391/'); await p.waitForTimeout(1500);
  gone = true;
  await p.evaluate((r) => { history.pushState({}, '', r); dispatchEvent(new PopStateEvent('popstate')); }, route);
  await p.waitForTimeout(4000);
  const text = (await p.textContent('body')).replace(/\s+/g, ' ').slice(0, 300);
  console.log('page loads:', loads, '| chunk requests after delete:', hits.length);
  console.log('body:', text);
  await p.screenshot({ path: path.join(__dirname, 'chunk.png') });
  await b.close(); srv.close();
});
