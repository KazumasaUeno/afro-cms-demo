// Spike: swap Stitch stock images with current-page (Before) images. Pure functions, regex based (prototype only).
// Production should reuse sanitize.ts (mapBeforeImages) instead of regex.

/** Natural size from a data: URL (PNG IHDR / JPEG SOF / GIF / WebP VP8X|VP8). null if unknown. */
export function dataUrlSize(dataUrl) {
  const m = /^data:image\/([a-z+]+);base64,(.*)$/s.exec(dataUrl);
  if (!m) return null;
  const b = Buffer.from(m[2].slice(0, 200000), 'base64');
  if (b[0] === 0x89 && b[1] === 0x50) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), alpha: [4, 6].includes(b[25]) || b.includes(Buffer.from('tRNS')) };
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i < b.length - 9) {
      if (b[i] !== 0xff) { i++; continue; }
      const mk = b[i + 1];
      if (mk >= 0xc0 && mk <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mk)) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5), alpha: false };
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  if (b.slice(0, 3).toString() === 'GIF') return { w: b.readUInt16LE(6), h: b.readUInt16LE(8), alpha: true };
  return null;
}

const attr = (tag, name) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, 'i').exec(tag);
  return m ? m[1] : null;
};

/** Before images (data: only) with role: logo | mascot | photo | skip. */
export function beforeImages(html) {
  const out = [];
  const seen = new Set();
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const src = attr(tag, 'src');
    if (!src || !src.startsWith('data:image/') || seen.has(src)) continue;
    seen.add(src);
    const alt = attr(tag, 'alt') ?? '';
    const ctx = html.slice(Math.max(0, m.index - 400), m.index).replace(/data:[^"')]*/g, '');
    const size = dataUrlSize(src) ?? { w: Number(attr(tag, 'width')) || 0, h: Number(attr(tag, 'height')) || 0, alpha: false };
    out.push({ src, alt, ...size, bytes: src.length, logoCtx: /logo/i.test(ctx.slice(-250)), order: out.length });
  }
  const logo = out.find((i) => i.logoCtx || /logo|ロゴ/i.test(i.alt)) ?? out.find((i) => i.w / i.h >= 2 && i.h <= 120);
  const mascot = out.find((i) => i !== logo && /キャラ|マスコット|mascot|character/i.test(i.alt))
    ?? out.find((i) => i !== logo && i.alpha && Math.min(i.w, i.h) >= 200 && i.w / i.h < 2 && i.w / i.h > 0.5);
  for (const i of out) {
    const ar = i.w / (i.h || 1);
    i.role = i === logo ? 'logo' : i === mascot ? 'mascot' : (Math.min(i.w, i.h) >= 300 && ar <= 3 && ar >= 0.33) ? 'photo' : 'skip';
  }
  return out;
}

const imgStyle = (fit, extra = '') => `object-fit:${fit};${extra}`;

/**
 * Swap. Rules: logo slot (alt ロゴ/logo, or first non-avatar <img> in <header>) -> logo (inserted into header if no slot);
 * avatar (alt=Profile / rounded-full w-8..12 outside logo) -> hidden; photo slots (other <img> + inline background-image) in
 * document order -> photos by area desc; when photos run out -> mascot once, then reuse photos from the top.
 */
export function swapImages(stitchHtml, before) {
  const logo = before.find((i) => i.role === 'logo');
  const mascot = before.find((i) => i.role === 'mascot');
  const photos = before.filter((i) => i.role === 'photo').sort((a, b) => b.w * b.h - a.w * a.h || b.bytes - a.bytes);
  const hs = stitchHtml.search(/<header\b/i);
  const he = hs >= 0 ? stitchHtml.indexOf('</header>', hs) : -1;
  const report = [];
  let logoDone = false, mascotDone = false, p = 0;
  const nextPhoto = () => {
    if (p < photos.length) return { img: photos[p++], fit: 'cover', note: 'photo' };
    if (mascot && !mascotDone) { mascotDone = true; return { img: mascot, fit: 'contain', note: 'mascot(fill)' }; }
    if (!photos.length) return null;
    return { img: photos[(p++) % photos.length], fit: 'cover', note: 'photo(reuse)' };
  };
  // one pass over <img> and inline background-image, in document order
  let html = stitchHtml.replace(/<img\b[^>]*>|style="[^"]*background-image:\s*url\([^)]*\)[^"]*"/gi, (tok, off) => {
    if (tok.startsWith('style=')) {
      const pick = nextPhoto();
      if (!pick) return tok;
      report.push({ slot: 'bg', to: pick.note, alt: pick.img.alt });
      return tok.replace(/url\([^)]*\)/i, `url('${pick.img.src}')`).replace(/"$/, ';background-size:cover;background-position:center"');
    }
    const alt = attr(tok, 'alt') ?? attr(tok, 'data-alt') ?? '';
    const cls = attr(tok, 'class') ?? '';
    const inHeader = hs >= 0 && off > hs && off < he;
    const isAvatar = /^profile|avatar|user/i.test(alt) || (/rounded-full/.test(cls) && /\bw-(8|9|10|11|12)\b/.test(cls) && !/logo|ロゴ/i.test(alt) && (!inHeader || logoDone));
    const isLogo = /logo|ロゴ/i.test(alt) || (inHeader && !logoDone && !isAvatar);
    const setSrc = (t, src, style) => t.replace(/\ssrc\s*=\s*"[^"]*"/i, ` src="${src}"`).replace(/<img\b/i, `<img style="${style}"`);
    if (isLogo && logo && (inHeader ? !logoDone : true)) {
      if (inHeader) logoDone = true;
      report.push({ slot: 'logo', to: 'logo', alt: logo.alt });
      const t = tok.replace(/\sclass\s*=\s*"[^"]*"/i, ' class=""');
      return setSrc(t, logo.src, imgStyle('contain', 'height:40px;width:auto;max-width:220px;border-radius:0;'));
    }
    if (isAvatar) { report.push({ slot: 'avatar', to: 'hidden' }); return tok.replace(/<img\b/i, '<img hidden style="display:none"'); }
    const pick = nextPhoto();
    if (!pick) return tok;
    report.push({ slot: 'img', to: pick.note, alt: pick.img.alt });
    return setSrc(tok, pick.img.src, imgStyle(pick.fit, pick.fit === 'contain' ? 'background:#fff;' : ''));
  });
  if (logo && !logoDone && hs >= 0) {
    // no logo slot: put the logo at the start of the first link in <header> (or header itself)
    const h2 = html.search(/<header\b/i);
    const a = html.slice(h2).search(/<a\b[^>]*>/i);
    const at = a >= 0 ? h2 + a + /<a\b[^>]*>/i.exec(html.slice(h2 + a))[0].length : html.indexOf('>', h2) + 1;
    html = html.slice(0, at) + `<img alt="${logo.alt}" src="${logo.src}" style="height:40px;width:auto;max-width:220px;object-fit:contain;margin-right:8px;display:inline-block;vertical-align:middle">` + html.slice(at);
    report.push({ slot: 'logo(inserted)', to: 'logo', alt: logo.alt });
  }
  return { html, report, counts: { photos: photos.length, mascot: !!mascot, logo: !!logo } };
}

/** Strip every <script> (what a script-less render sees). */
export const stripScripts = (h) => h.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '');

/** Remove only the inline tailwind.config script (production sanitizeStitchHtml behaviour: CDN kept, config dropped). */
export const dropConfig = (h) => h.replace(/<script id="tailwind-config">[\s\S]*?<\/script\s*>/i, '');

/**
 * Parse `tailwind.config = {...}` WITHOUT eval: quote bare keys then JSON.parse. Returns null if it is not plain data.
 */
export function parseTailwindConfig(html) {
  const m = /<script id="tailwind-config">\s*tailwind\.config\s*=\s*([\s\S]*?);?\s*<\/script>/i.exec(html);
  if (!m) return null;
  const src = m[1].trim();
  // no eval: anything that is not a plain literal fails JSON.parse below (bare identifiers become harmless strings)
  // tiny tokenizer: '..'/".." strings -> JSON strings, bare keys -> "key", numbers/true/false/null kept, trailing commas dropped
  let json = '';
  for (let i = 0; i < src.length;) {
    const c = src[i];
    if (c === '"' || c === "'") {
      let j = i + 1, v = '';
      while (j < src.length && src[j] !== c) { if (src[j] === '\\') { v += src[j + 1]; j += 2; } else v += src[j++]; }
      json += JSON.stringify(v); i = j + 1;
    } else if (/[A-Za-z_$]/.test(c)) {
      const w = /^[A-Za-z_$][\w$]*/.exec(src.slice(i))[0];
      json += ['true', 'false', 'null'].includes(w) ? w : JSON.stringify(w); i += w.length;
    } else if (c === ',' && /^,\s*[}\]]/.test(src.slice(i))) { i++; }
    else { json += c; i++; }
  }
  try { return JSON.parse(json); } catch { return null; }
}
