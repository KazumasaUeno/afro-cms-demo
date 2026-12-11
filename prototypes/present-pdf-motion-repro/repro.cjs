// Repro: After-style load/scroll animations captured by html2canvas-pro in a sandboxed (no scripts) iframe.
// usage: node repro.cjs <playwright-core dir> <html2canvas-pro.min.js>
const { chromium } = require(process.argv[2]);
const h2c = process.argv[3];
const KILL = '<style>*,*::before,*::after{animation:none!important;transition:none!important}</style>';
const after = (extra) => `<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'">
<style>
body{margin:0}section{height:600px;background:#000;margin:0 0 40px}
@media (prefers-reduced-motion:no-preference){
@keyframes pmotion-up{from{opacity:0;transform:translateY(16px)}}
:where(section){animation:pmotion-up .6s ease-out backwards}
:where(section:nth-of-type(2)){animation-delay:.08s}
@keyframes pw-settle{from{opacity:0}}
@supports (animation-timeline: view()){section.s{animation:pw-settle linear both;animation-timeline:view();animation-range:entry 0% cover 45%}}
}
</style>${extra}</head><body><section></section><section></section><section class="s"></section><section class="s"></section></body></html>`;
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  await p.setContent('<html><body></body></html>');
  await p.addScriptTag({ path: h2c });
  for (const [name, extra] of [['current', ''], ['fixed', KILL]]) {
    const dark = await p.evaluate(async (src) => {
      const f = document.createElement('iframe');
      f.setAttribute('sandbox', 'allow-same-origin');
      Object.assign(f.style, { position: 'fixed', left: '-30000px', top: 0, width: '800px', height: '800px' });
      const loaded = new Promise((r) => f.addEventListener('load', r, { once: true }));
      f.srcdoc = src; document.body.appendChild(f); await loaded;
      await new Promise((r) => setTimeout(r, 1500)); // let on-screen animation finish
      const d = f.contentDocument;
      const H = d.documentElement.scrollHeight;
      const c = await html2canvas(d.documentElement, { scale: 1, backgroundColor: '#ffffff', x: 0, y: 0, width: 800, height: H, windowWidth: 800, windowHeight: 800 });
      const ctx = c.getContext('2d');
      // fraction of dark pixels in the centre of each section
      return [0, 1, 2, 3].map((i) => { const px = ctx.getImageData(400, i * 640 + 300, 1, 1).data; return px[0] < 60 ? 'visible' : `faded(${px[0]})`; });
    }, after(extra));
    console.log(name, dark.join(' '));
  }
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
