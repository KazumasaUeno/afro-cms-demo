/**
 * 0.62.0-quality の有料確認（quality.mjs）の検査部品。純粋な関数とページの中で動く関数だけ（副作用なし・ネットワークなし）。
 * - 文字の検査は本番の claude.ts validateCheck のルール層をそのまま通す（Claude の指摘は空で渡す＝費用 0。Claude の部分は確かめない）
 * - 見える文字・knownText は本番の task.ts と同じ組み方（knownText は task.ts で export されていないので同じ式をここに置く。task.ts:249-252）
 */
import { lib } from './common.mjs';

/** 確かめる 3 画面（12-07 の目視で問題が出た組。index は 0 始まり） */
export const QUALITY_PLAN = Object.freeze([
  { subject: 'S2', index: 2, why: '本文に「[医院名]」が出た（Q2 置き場所）' },
  { subject: 'S2', index: 1, why: '入力に無い診療時間の表が出た（Q4 時刻・曜日）' },
  { subject: 'S3', index: 2, why: '暗いページで文字が読めなかった（Q3 低コントラスト）' },
]);
/** 上限: 3 画面・¥350（1 単位 = PRESENT_STITCH_JPY_PER_SCREEN 円。通常 1 画面 2 単位 = create_project + generate）・1 画面 3 単位まで */
export const QUALITY_CAP = Object.freeze({ screens: 3, jpy: 350, units: 7, unitsPerVariant: 3, unitsPerScreenExpected: 2 });
export const QUALITY_USER_OK = '2026-12-07';
export const qualityName = (j) => `${j.subject}-v${j.index + 1}`;

/** 実行前の見積（通常 2 単位 × 3 画面）。上限を超えるなら呼ばない */
export function qualityEstimate(jpyPerUnit, cap = QUALITY_CAP) {
  const expectedJpy = cap.screens * cap.unitsPerScreenExpected * jpyPerUnit;
  return { expectedJpy, maxUnits: Math.min(cap.units, Math.floor(cap.jpy / jpyPerUnit)), ok: expectedJpy <= cap.jpy };
}

/** task.ts knownText と同じ式（outline の文字・回答の自由記述・brief の要約・残すもの・セクション。合成の題材に回答は無い） */
export const knownTextOf = (outlineText, brief, answerTexts = []) => [outlineText, ...answerTexts, brief.summary, ...brief.mustKeep, ...brief.sections].join('\n');

/** 本番で Claude チェックへ渡る見える文字（task.ts:704 の slice → claude.ts check の cleanText） */
export function prodVisible(visibleText) {
  const { PRESENT_TEXT_LIMITS } = lib('ai/shared/presentContract.js');
  const P = lib('present/prompts.js');
  return P.cleanText(String(visibleText ?? '').slice(0, PRESENT_TEXT_LIMITS.checkVisibleChars), P.PRESENT_PROMPT_CAPS.visibleChars);
}

const CONTACT = ['[電話]', '[メール]', '[URL]', '[郵便番号]', '[住所]'];

/** 文字の検査（本番の validateCheck のルール層）。schedule / placeholders が 1 件でもあれば FAIL */
export function textChecks(visibleText, knownText) {
  const C = lib('present/claude.js');
  const visible = prodVisible(visibleText);
  const v = C.validateCheck({ reflects: 'ok', concerns: [], unknownFacts: [] }, visible, knownText);
  if (!v) throw new Error('validateCheck returned null for the empty AI result');
  const facts = v.unknownFacts;
  const schedule = facts.filter((f) => /^(?:時刻 |日付 )/.test(f) || f === '曜日の表');
  const placeholders = facts.filter((f) => f.startsWith('置き場所 '));
  const numbers = facts.filter((f) => f.startsWith('数字 '));
  const brackets = [...new Set([...visible.matchAll(/[[［][^[\]［］]{1,24}[\]］]/g)].map((m) => m[0].replace('［', '[').replace('］', ']')))];
  return {
    facts,
    schedule,
    placeholders,
    numbers,
    contactMarks: brackets.filter((b) => CONTACT.includes(b)),
    // 本番の置き場所の印にならない [ ]（英字だけ・空白入り・17 字以上など）。合否には数えない（ヒント）
    otherBrackets: brackets.filter((b) => !CONTACT.includes(b) && !placeholders.includes(`置き場所 ${b}`)),
    visibleChars: visible.length,
  };
}

/**
 * 横のはみ出し（ページの中で動く）。scrollWidth と viewport の幅・html/body の overflow-x・右端へ scrollTo したときの scrollX。
 * 全体の撮影（fullPage）の画像の幅は、overflow-x:clip で切った飾りも含んだ幅になる（Chromium の content size）ので合否に使わない（参考）
 */
export function probeOverflow() {
  const de = document.documentElement;
  scrollTo(99999, scrollY);
  const scrollToX = scrollX;
  scrollTo(0, 0);
  return {
    vw: innerWidth,
    scrollToX,
    scrollWidth: de.scrollWidth,
    bodyScrollWidth: document.body ? document.body.scrollWidth : null,
    htmlOverflowX: getComputedStyle(de).overflowX,
    bodyOverflowX: document.body ? getComputedStyle(document.body).overflowX : null,
  };
}

/** 見出し（h1〜h3）の行（ページの中で動く）。1 字ずつの Range の位置で行を分け、助詞だけ・約物だけの行と 1 字だけの行を数える */
export function probeHeadings() {
  const CLOSE = '\\s、。，．,.!！?？」』）)】〉》・…ー〜';
  const PARTICLE = new RegExp(`^[${CLOSE}]*(?:[をがはにのへとでもやか]|から|まで|より|ので|など|には|では|とは|へと|にも|でも|への|との)[${CLOSE}]*$`);
  const PUNCT = new RegExp(`^[${CLOSE}「『（(]+$`);
  const out = [];
  for (const h of document.querySelectorAll('h1,h2,h3')) {
    const hr = h.getBoundingClientRect();
    const cs = getComputedStyle(h);
    if (hr.width < 2 || hr.height < 2 || cs.visibility === 'hidden' || cs.display === 'none') continue;
    const lines = [];
    let cur = null;
    const walker = document.createTreeWalker(h, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const t = node.textContent;
      for (let i = 0; i < t.length; i++) {
        if (/\s/.test(t[i])) continue;
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const r = range.getClientRects()[0];
        if (!r || r.width === 0) continue;
        if (!cur || r.top > cur.top + r.height * 0.5) {
          cur = { top: r.top, text: '' };
          lines.push(cur);
        }
        cur.text += t[i];
      }
    }
    const ls = lines.map((l) => l.text).filter(Boolean);
    if (!/[぀-ヿ一-鿿]/.test(ls.join(''))) continue; // 日本語の見出しだけ
    out.push({
      tag: h.tagName.toLowerCase(),
      lines: ls,
      particleOnly: ls.filter((l) => PARTICLE.test(l) || PUNCT.test(l)),
      singleChar: ls.filter((l) => l.replace(new RegExp(`[${CLOSE}「『（(]`, 'g'), '').length === 1),
    });
  }
  return out;
}

/** PNG の幅（IHDR） */
export function pngWidth(buf) {
  return buf && buf.length > 24 && buf.readUInt32BE(12) === 0x49484452 ? buf.readUInt32BE(16) : null;
}

/**
 * 1 画面の合否（事前に固定: 2026-12-07 依頼）。
 * shots: { [w]: { overflow, lowContrastTexts, headings, pngWidth } } / text: textChecks の結果
 */
export function judge(text, shots, widths = [375, 1280]) {
  const items = [];
  const it = (id, title, pass, detail) => items.push({ id, title, status: pass === null ? 'UNVERIFIED' : pass ? 'PASS' : 'FAIL', detail });
  it('T1', '入力に無い時刻・曜日の表・日付が無い（validateCheck の印）', text ? text.schedule.length === 0 : null, text ? text.schedule.join(', ') || 'なし' : '見える文字なし');
  it('T2', '連絡先以外の [ ] が無い（validateCheck の置き場所の印）', text ? text.placeholders.length === 0 : null, text ? text.placeholders.join(', ') || 'なし' : '見える文字なし');
  const has = (w) => shots && shots[w] && !shots[w].error;
  for (const w of widths) {
    const s = has(w) ? shots[w] : null;
    const ov = s ? s.overflow.scrollWidth <= s.overflow.vw + 1 && s.overflow.scrollToX === 0 && s.wheelScrollX === 0 : null;
    it(`V1-${w}`, `${w}px 横のはみ出しが無い（scrollWidth ≤ viewport・右端への scrollTo とホイールで横に動かない）`, ov, s ? `scrollWidth ${s.overflow.scrollWidth} / vw ${s.overflow.vw} / scrollTo ${s.overflow.scrollToX} / wheel ${s.wheelScrollX} / html ${s.overflow.htmlOverflowX}（参考: 全体の撮影の幅 ${s.pngWidth}）` : '撮影なし');
    it(`V2-${w}`, `${w}px 低コントラストの文字 0（地との比 < 1.5）`, s ? s.lowContrastTexts === 0 : null, s ? String(s.lowContrastTexts) : '撮影なし');
    const bad = s ? s.headings.flatMap((h) => h.particleOnly.map((l) => `${h.tag}「${l}」`)) : [];
    const single = s ? s.headings.flatMap((h) => h.singleChar.map((l) => `${h.tag}「${l}」`)) : [];
    it(`V3-${w}`, `${w}px 日本語の見出しに助詞・約物だけの行が無い`, s ? bad.length === 0 : null, s ? `${bad.join(' ') || 'なし'}${single.length ? `（参考: 1 字の行 ${single.join(' ')}）` : ''}` : '撮影なし');
  }
  const status = items.some((x) => x.status === 'FAIL') ? 'FAIL' : items.some((x) => x.status === 'UNVERIFIED') ? 'UNVERIFIED' : 'PASS';
  return { status, items };
}
