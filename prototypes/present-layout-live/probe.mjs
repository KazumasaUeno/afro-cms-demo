/**
 * 1 画面目の段組みの型・h2 の順・マスコットの位置を、描いたページ（1280×800）から数える（page.evaluate で実行。外へ何も送らない）。
 * 型の判定（機械の目安。最終の判定は撮影を見て人が付ける）:
 *   full-bleed … 1 画面目で幅 90% 以上・高さ 50% 以上の写真（img か背景画像）が h1 と重なる
 *   split      … 1 画面目に h1 と横に並ぶ（重ならない）幅 25〜75% の写真がある
 *   centered   … h1 の中心が画面の 40〜60%・文字が中央揃えで、h1 と重なる写真も横に並ぶ写真も無い
 *   other      … どれでもない
 */
export function probeLayout() {
  const vw = innerWidth;
  const vh = innerHeight;
  const box = (e) => {
    const r = e.getBoundingClientRect();
    return { l: r.left, t: r.top + scrollY, r: r.right, b: r.bottom + scrollY, w: r.width, h: r.height };
  };
  const shown = (e) => {
    const cs = getComputedStyle(e);
    const r = e.getBoundingClientRect();
    return r.width > 1 && r.height > 1 && cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05;
  };
  const overlap = (a, b) => Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
  const isMascot = (e) => !!e.closest('.pw-plate, .pw-mascot');
  // 写真 = マスコット以外の img（20×20 超）と、background-image に url( を持つ要素
  const photos = [];
  for (const e of document.body.querySelectorAll('*')) {
    if (!shown(e) || isMascot(e)) continue;
    const bi = getComputedStyle(e).backgroundImage;
    const isImg = e.tagName === 'IMG' && e.getBoundingClientRect().width > 20;
    if (isImg || (bi && bi.includes('url('))) photos.push({ e, b: box(e), kind: isImg ? 'img' : 'bg' });
  }
  const h1 = [...document.querySelectorAll('h1')].find(shown) ?? null;
  const hero = document.querySelector('.pw-hero');
  const out = { vw, vh, hero: !!hero, h1: null, archetype: 'other', firstViewPhotos: [] };
  if (h1) {
    const b = box(h1);
    out.h1 = { cx: +((b.l + b.w / 2) / vw).toFixed(2), top: Math.round(b.t), w: +(b.w / vw).toFixed(2), align: getComputedStyle(h1).textAlign };
    const fv = photos.filter((p) => p.b.t < vh && p.b.b > 0);
    out.firstViewPhotos = fv.map((p) => ({ kind: p.kind, w: +(p.b.w / vw).toFixed(2), h: +(p.b.h / vh).toFixed(2), overH1: overlap(p.b, b) > 0.5 * b.w * b.h, l: +(p.b.l / vw).toFixed(2) })).slice(0, 8);
    const bleed = fv.some((p) => p.b.w >= 0.9 * vw && p.b.h >= 0.5 * vh && overlap(p.b, b) > 0.5 * b.w * b.h);
    const side = fv.some((p) => p.b.w >= 0.25 * vw && p.b.w <= 0.75 * vw && p.b.h >= 0.2 * vh && overlap(p.b, b) === 0 && (p.b.l >= b.r - 4 || p.b.r <= b.l + 4));
    const centered = out.h1.cx >= 0.4 && out.h1.cx <= 0.6 && (out.h1.align === 'center' || out.h1.align === '-webkit-center');
    out.archetype = bleed ? 'full-bleed' : side ? 'split' : centered ? 'centered' : 'other';
  }
  out.h2 = [...document.querySelectorAll('h2')].filter(shown).map((e) => e.textContent.replace(/\s+/g, ' ').trim().slice(0, 30)).slice(0, 12);
  // マスコット: hero の直後の行（pw-mrow + pw-m-hero）か、hero の中の台（pw-hplate）か。台が写真の上に重なるか
  const heroRow = hero && hero.nextElementSibling && hero.nextElementSibling.classList.contains('pw-mrow') ? hero.nextElementSibling : null;
  const anyHeroRow = [...document.querySelectorAll('.pw-mrow')].find((r) => r.querySelector('.pw-m-hero')) ?? null;
  const hplate = document.querySelector('.pw-hplate');
  const plates = [...document.querySelectorAll('.pw-plate')].filter(shown);
  out.mascot = {
    heroRowAfterHero: !!heroRow,
    heroRowAnywhere: !!anyHeroRow,
    hplateInHero: !!(hplate && hero && hero.contains(hplate)),
    plates: plates.length,
    platesOnPhoto: plates.filter((pl) => { const pb = box(pl); return photos.some((p) => p.e !== document.body && p.e !== document.documentElement && overlap(p.b, pb) > 0.3 * pb.w * pb.h); }).length,
  };
  return out;
}

/** 撮影のときだけ、マスコットの台を見えるようにする（中身の画像は本番では画面側が入れる。ここでは枠だけ） */
export const MARK_CSS = '.pw-plate{outline:3px dashed #E0218A !important;outline-offset:2px}';
