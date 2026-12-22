/* ▼▼▼ お問い合わせ先。URL が決まったらここだけ書き換える（https://…）。
   空の間、すべての「お問い合わせ」は一番下の案内へ移動し、「準備中」と表示する ▼▼▼ */
const CONTACT_URL = '';
/* ▲▲▲ ここまで ▲▲▲ */

(() => {
  const $$ = (s) => [...document.querySelectorAll(s)];

  if (/^https:\/\//.test(CONTACT_URL)) {
    $$('[data-contact]').forEach((a) => { a.href = CONTACT_URL; });
    const go = document.getElementById('contact-go');
    go.href = CONTACT_URL;
    go.hidden = false;
    document.getElementById('contact-pending').hidden = true;
  }

  // 読めない画像は枠ごと外す（alt だけの空の枠を残さない）
  $$('img').forEach((img) => {
    const miss = () => {
      const f = img.closest('figure');
      if (!f) { img.style.visibility = 'hidden'; return; }
      f.hidden = true;
      // 画面の写真が1枚も無ければ、「実際の画面」の節とメニューごと出さない
      if (!document.querySelector('#screens figure:not([hidden])')) $$('#screens, [href="#screens"]').forEach((e) => { e.hidden = true; });
    };
    if (img.complete && !img.naturalWidth) miss();
    img.addEventListener('error', miss);
  });

  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const frame = document.querySelector('.fr');
  const steps = $$('.steps article');
  const layers = $$('[data-plx]').map((el) => ({ el, k: Number(el.dataset.plx), y: 0, h: 0 }));
  let queued = false;

  // 位置は動かす前の値で測る（transform 後の位置を読むと揺れる）
  const measure = () => {
    layers.forEach((l) => { l.el.style.transform = ''; });
    layers.forEach((l) => { const r = l.el.getBoundingClientRect(); l.y = r.top + scrollY; l.h = r.height; });
    draw();
  };

  const draw = () => {
    queued = false;
    const vh = innerHeight;
    // いま読んでいる段落。スマホは図が上に固定されるので、目線を下げる
    const eye = vh * (innerWidth < 900 ? 0.72 : 0.5);
    let now = steps[0];
    steps.forEach((s) => { if (s.getBoundingClientRect().top <= eye) now = s; });
    if (frame.dataset.step !== now.dataset.s) {
      frame.dataset.step = now.dataset.s;
      steps.forEach((s) => s.classList.toggle('on', s === now));
    }
    if (reduce.matches) return;
    const amp = innerWidth < 900 ? 0.5 : 1;
    layers.forEach((l) => {
      // 最初の画面にある物は 0 から、他は画面中央で 0 になるように動かす
      const base = l.y < vh ? scrollY : scrollY + vh / 2 - (l.y + l.h / 2);
      if (Math.abs(base) > vh * 1.5) return;
      l.el.style.transform = `translate3d(0,${(base * l.k * amp).toFixed(1)}px,0)`;
    });
  };

  const ask = () => { if (!queued) { queued = true; requestAnimationFrame(draw); } };
  addEventListener('scroll', ask, { passive: true });
  addEventListener('resize', measure);
  addEventListener('load', measure);
  reduce.addEventListener('change', measure);
  measure();
})();
