// 実在のお客様の入力（--cases-file）を送る前の消毒と、送信本文の canary 検査（prototypes/ だけ）。
// 消毒は本番の送信側と同じ部品・同じ順（functions/src/ai/designPayload.ts sendTextFor）:
//   sanitizeText（redactText を含む）→ stripBareDomains（designRedact）→ maskKnownNames（nameMask。案件の既知名）
// 部品は本番のビルド済み functions/lib/ai を読む（作り直さない。先に npm run build:functions）。
// 本番の §1.2 と同じく、実在の案件では clientName・siteUrl・q-design-ref を送らない（LIVE_DESIGN_AI.md P-3）。
// 名前・ドメインの値はログに出さない（件数だけ）。
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './clients.mjs';

const LIB = join(ROOT, 'functions', 'lib', 'ai');
const require = createRequire(import.meta.url);
function lib(p) {
  const f = join(LIB, p);
  if (!existsSync(f)) throw new Error(`${f} が無い。リポジトリのルートで npm run build:functions を 1 回実行（本番の消毒部品を使うため）`);
  return require(f);
}
const { sanitizeText } = lib('sitemapPayload.js');
const { stripBareDomains } = lib('shared/designRedact.js');
const { buildNameMatchers, maskKnownNames } = lib('shared/nameMask.js');
export { buildNameMatchers, maskKnownNames, stripBareDomains, sanitizeText };

/** 本番で送らない欄（実在の案件だけ。作り物の 6 件は従来どおり＝比較の基準を変えない） */
export const REAL_DROPPED = { project: ['clientName', 'siteUrl'], design: ['q-design-ref'] };

/** 実在の案件の既知名（cases ファイルの knownNames）を検査して返す。無い・空なら止める（fail-closed） */
export function knownNamesOf(c) {
  const k = c?.knownNames;
  const names = Array.isArray(k?.names) ? k.names.filter((x) => typeof x === 'string' && x.trim()) : [];
  const keep = Array.isArray(k?.keep) ? k.keep.filter((x) => typeof x === 'string' && x.trim()) : [];
  if (!names.length) throw new Error(`${c?.id}: knownNames.names が空（実在の案件は既知名を必ず登録する。fail-closed）`);
  if (!keep.length) throw new Error(`${c?.id}: knownNames.keep が空（clientName・siteName を入れる）`);
  return { names, keep };
}

/**
 * 実在の案件の形の検査（消毒は文字列にしか掛からないので、文字列以外は入れさせない）。違えば止める（fail-closed）。
 * project・hearing・design の値は文字列（accent は #RRGGBB）／sitemap は { id, label, path, kind, reason?, children? } の配列で各値は文字列
 */
const KNOWN_TOP = ['id', 'knownNames', 'project', 'hearing', 'design', 'sitemap'];
const NODE_KEYS = ['id', 'label', 'path', 'kind', 'reason', 'children'];
export function assertRealCaseShape(c) {
  const bad = (m) => { throw new Error(`${typeof c?.id === 'string' ? c.id : '(id なし)'}: ${m}（実在の案件の形が違う。fail-closed）`); };
  if (!c || typeof c !== 'object' || Array.isArray(c)) bad('案件がオブジェクトでない');
  if (typeof c.id !== 'string' || !/^r\d{2}-[a-z0-9-]+$/.test(c.id)) bad('id は r01-… の形');
  for (const k of Object.keys(c)) if (!KNOWN_TOP.includes(k)) bad(`知らない欄 ${k.length}文字`);
  const flat = (o, where) => {
    if (!o || typeof o !== 'object' || Array.isArray(o)) bad(`${where} がオブジェクトでない`);
    for (const [k, v] of Object.entries(o)) {
      if (!/^[A-Za-z][A-Za-z0-9-]{0,40}$/.test(k)) bad(`${where} の欄名が q-… / 英字の形でない`);
      if (typeof v !== 'string') bad(`${where}.${k} が文字列でない`);
    }
  };
  flat(c.project, 'project'); flat(c.hearing, 'hearing'); flat(c.design, 'design');
  if (!/^#[0-9A-Fa-f]{6}$/.test(c.project.accent ?? '')) bad('project.accent は #RRGGBB');
  const node = (n, depth) => {
    if (!n || typeof n !== 'object' || Array.isArray(n)) bad('sitemap の要素がオブジェクトでない');
    for (const [k, v] of Object.entries(n)) {
      if (!NODE_KEYS.includes(k)) bad(`sitemap の知らない欄 ${k.length}文字`);
      if (k === 'children') { if (!Array.isArray(v) || depth > 0) bad('sitemap.children は第 2 階層までの配列'); v.forEach((x) => node(x, depth + 1)); } else if (typeof v !== 'string') bad(`sitemap.${k} が文字列でない`);
    }
    if (typeof n.label !== 'string') bad('sitemap.label が無い');
  };
  if (!Array.isArray(c.sitemap) || !c.sitemap.length) bad('sitemap が空');
  c.sitemap.forEach((n) => node(n, 0));
}

/** 実在の案件 1 件 → 送ってよい形（全文字列に本番と同じ消毒。送らない欄は消す） */
export function redactRealCase(c) {
  assertRealCaseShape(c);
  const { names, keep } = knownNamesOf(c);
  const matcher = buildNameMatchers(names, keep);
  const send = (s, singleLine = false) => (typeof s === 'string' ? maskKnownNames(stripBareDomains(sanitizeText(s, { singleLine })), matcher) : s);
  const obj = (o, drop = []) => Object.fromEntries(Object.entries(o ?? {}).filter(([k]) => !drop.includes(k)).map(([k, v]) => [k, k === 'accent' || k === 'id' ? v : send(v)]));
  const node = (n) => ({ ...n, label: send(n.label, true), ...(n.path ? { path: send(n.path, true) } : {}), ...(n.reason ? { reason: send(n.reason, true) } : {}), ...(n.children ? { children: n.children.map(node) } : {}) });
  const { knownNames: _omit, ...rest } = c;
  return { ...rest, real: true, project: obj(c.project, REAL_DROPPED.project), hearing: obj(c.hearing), design: obj(c.design, REAL_DROPPED.design), sitemap: (c.sitemap ?? []).map(node) };
}

const BARE_DOMAIN_RE = /(?<![A-Za-z0-9@-])(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+(?:[A-Za-z]{2,63}|xn--[A-Za-z0-9-]{2,59})(?![A-Za-z0-9-])/g;
/** 値とキーの両方（形の検査で文字列以外は止めるが、canary は念のためキーも拾う） */
const allStrings = (v) => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(allStrings) : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [k, ...allStrings(x)]) : []);
const nf = (s) => s.normalize('NFKC').toLowerCase();

/**
 * canary（消毒前の入力から取る。送ってはいけない文字列）: 既知名のフルネーム 3 形＋2 文字以上で keep に含まれない部分／入力に現れる裸のドメイン
 * （URL のホスト・メールのドメインを含む。stripBareDomains と同じ正規表現で拾う）。値は返すが表示しない
 */
export function canariesOf(rawCase) {
  assertRealCaseShape(rawCase);
  const { names, keep } = knownNamesOf(rawCase);
  const keepN = keep.map(nf);
  const nameC = new Set();
  for (const n of names) {
    const ps = n.normalize('NFKC').trim().split(/\s+/).filter(Boolean);
    for (const f of [ps.join(''), ps.join(' '), ps.join('　')]) if ([...f].length >= 2) nameC.add(nf(f));
    if (ps.length > 1) for (const p of ps) if ([...p].length >= 2 && !keepN.some((k) => k.includes(nf(p)))) nameC.add(nf(p));
  }
  const { knownNames: _k, ...input } = rawCase;
  const domainC = new Set();
  for (const s of allStrings(input)) for (const m of s.normalize('NFKC').matchAll(BARE_DOMAIN_RE)) domainC.add(m[0].toLowerCase());
  return { names: [...nameC], domains: [...domainC] };
}

/** 送信本文（文字列）に canary が残っているか。戻り値は件数だけ（値は出さない） */
export function canaryHits(payloadText, canaries) {
  const t = nf(payloadText);
  return { names: canaries.names.filter((x) => t.includes(x)).length, domains: canaries.domains.filter((x) => t.includes(x)).length };
}
