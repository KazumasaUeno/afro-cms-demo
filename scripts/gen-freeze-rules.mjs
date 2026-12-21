#!/usr/bin/env node
// 移行の書き込み停止 F-3（PLAN_FIREBASE_PREP.md §9.4・migration-runbook.md §9）: 今の Rules から「書き込みを全部拒否する停止版」を**生成**する。手で書かない。
//   node scripts/gen-freeze-rules.mjs          firestore.rules → firestore.freeze.rules、storage.rules → storage.freeze.rules を書く（npm run rules:gen が呼ぶ）
//   node scripts/gen-freeze-rules.mjs --check  コミット済みの停止版が今の Rules から作った結果と一致するか確かめる（npm run rules:check が呼ぶ）
// 変換の規則（これだけ。条件の式には一切触れない）:
//   `allow <メソッド, ...>: if <条件>;` の文ごとに create・update・delete・write をメソッド一覧から外す。
//   get・list・read が 1 つでも残る文は、条件を元のまま残す（読み取りの結果は今と同じ）。残らない文（書き込み専用）は文ごと外す。
//   match の構造・関数・コメントはそのまま。Rules は「許可する文が無ければ拒否」なので、書き込みの許可が 1 つも無ければ全パスで書き込みが拒否される。
// 解析は字句（コメント・文字列を読み飛ばし、括弧の深さが 0 の `;` で文が終わる）。想定外の形（メソッドの一覧が読めない・文が閉じない）は throw する。
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const FREEZE_TARGETS = Object.freeze([
  { src: 'firestore.rules', out: 'firestore.freeze.rules' },
  { src: 'storage.rules', out: 'storage.freeze.rules' },
]);
const READ_METHODS = new Set(['get', 'list', 'read']);
const WRITE_METHODS = new Set(['create', 'update', 'delete', 'write']);
const ALL_METHODS = new Set([...READ_METHODS, ...WRITE_METHODS]);

/** text[i] から始まるコメント・文字列を読み飛ばした次の位置（コメント・文字列でなければ i） */
function skipTrivia(text, i) {
  if (text.startsWith('//', i)) { const e = text.indexOf('\n', i); return e === -1 ? text.length : e; }
  if (text.startsWith('/*', i)) { const e = text.indexOf('*/', i + 2); if (e === -1) throw new Error('閉じていないコメントがあります'); return e + 2; }
  const c = text[i];
  if (c === "'" || c === '"') {
    let j = i + 1;
    while (j < text.length && text[j] !== c) { if (text[j] === '\\') j++; if (text[j] === '\n') throw new Error(`閉じていない文字列があります（位置 ${i}）`); j++; }
    if (j >= text.length) throw new Error(`閉じていない文字列があります（位置 ${i}）`);
    return j + 1;
  }
  return i;
}

/** allow 文の一覧: { start, end（`;` の次）, methods, bodyStart（`:` の次）, text } */
export function parseAllows(text) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    const t = skipTrivia(text, i);
    if (t !== i) { i = t; continue; }
    if (text.startsWith('allow', i) && !/[\w$]/.test(text[i - 1] ?? ' ') && /[\s/]/.test(text[i + 5] ?? '')) {
      let colon = i + 5;
      while (colon < text.length && text[colon] !== ':' && text[colon] !== ';') { const t2 = skipTrivia(text, colon); colon = t2 !== colon ? t2 : colon + 1; }
      if (colon >= text.length) throw new Error(`allow の ':' が見つかりません（位置 ${i}）`);
      if (text[colon] === ';') throw new Error(`未対応の allow の形です（\`allow ${text.slice(i + 5, colon).replace(/\/\*[\s\S]*?\*\//g, ' ').trim()};\` のように「: if 条件」が無い。\`allow <メソッド>: if <条件>;\` に書き直してください）（位置 ${i}）`);
      const head = text.slice(i + 5, colon).replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
      const methods = head.split(',').map((s) => s.trim());
      if (methods.length === 0 || methods.some((m) => !ALL_METHODS.has(m))) throw new Error(`allow のメソッドを読めません: "${head.trim()}"（位置 ${i}）`);
      let j = colon + 1;
      let depth = 0;
      for (;;) {
        if (j >= text.length) throw new Error(`allow 文が ';' で閉じていません（位置 ${i}）`);
        const s = skipTrivia(text, j);
        if (s !== j) { j = s; continue; }
        const c = text[j];
        if (c === '(' || c === '[' || c === '{') depth++;
        else if (c === ')' || c === ']' || c === '}') depth--;
        else if (c === ';' && depth === 0) break;
        if (depth < 0) throw new Error(`allow 文の括弧が合いません（位置 ${i}）`);
        j++;
      }
      out.push({ start: i, end: j + 1, methods, bodyStart: colon + 1, text: text.slice(i, j + 1) });
      i = j + 1;
      continue;
    }
    i++;
  }
  return out;
}

/** コメントと文字列の中身を空白にした本文（字句の検査用。長さ・位置は変えない） */
function stripTrivia(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const t = skipTrivia(text, i);
    if (t !== i) { out += ' '.repeat(t - i).replace(/ /g, (_, k) => (text[i + k] === '\n' ? '\n' : ' ')); i = t; continue; }
    out += text[i++];
  }
  return out;
}

/** 生成結果の自己検査（エミュレータ不要）: コメント・文字列を除いた字句で allow を数え直し、(1) 数が parseAllows と一致 (2) どの allow 文にも create/update/delete/write が無い。違えば throw */
export function assertFreezeOutput(out, label = 'output') {
  const stripped = stripTrivia(out);
  const tokens = [...stripped.matchAll(/(?<![\w$])allow(?![\w$])/g)].length;
  const parsed = parseAllows(out);
  if (tokens !== parsed.length) throw new Error(`${label}: allow の字句 ${tokens} 個と解析した文 ${parsed.length} 個が一致しません（読み飛ばした allow がある）`);
  for (const s of parsed) {
    const body = stripTrivia(s.text);
    if (/(?<![\w$.])(?:create|update|delete|write)(?![\w$])/.test(body.slice(0, body.indexOf(':')))) throw new Error(`${label}: 書き込みの allow が残っています: ${s.text.slice(0, 80)}`);
    if (s.methods.some((m) => !READ_METHODS.has(m))) throw new Error(`${label}: 書き込みのメソッドが残っています: ${s.text.slice(0, 80)}`);
  }
}

/** 停止版の本文（先頭に生成の注意を足す） */
export function freezeRules(text, srcName) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const src = text.replace(/\r\n/g, '\n');
  let out = '';
  let pos = 0;
  for (const a of parseAllows(src)) {
    out += src.slice(pos, a.start);
    pos = a.end;
    const keep = a.methods.filter((m) => READ_METHODS.has(m));
    if (keep.length === 0) {
      out += `/* freeze: ${a.methods.join(', ')} は停止中は許可しない（文ごと外した） */`;
    } else {
      out += `allow ${keep.join(', ')}:${src.slice(a.bodyStart, a.end)}`;
    }
  }
  out += src.slice(pos);
  const header = `// GENERATED by scripts/gen-freeze-rules.mjs from ${srcName}. 手で編集しない（npm run rules:gen で作り直す）。\n`
    + '// 移行の書き込み停止版（PLAN_FIREBASE_PREP.md §9.4）: 読み取りの allow は元のまま・create/update/delete/write の allow はすべて外してある。\n';
  const result = (header + out).replace(/\n/g, eol);
  assertFreezeOutput(result, srcName);
  return result;
}

/** match の入れ子から、書き込みを試す具体的なパスの一覧を作る（{x} → k<n>・{x=**} → 2 段。Firestore のドキュメントのパスは偶数段にそろえる）。各要素はパスの段の配列 */
export function concreteMatchPaths(text) {
  const src = text.replace(/\r\n/g, '\n');
  const full = new Set();
  const stack = [];
  let i = 0;
  while (i < src.length) {
    const t = skipTrivia(src, i);
    if (t !== i) { i = t; continue; }
    if (src.startsWith('match', i) && !/[\w$]/.test(src[i - 1] ?? ' ') && /\s/.test(src[i + 5] ?? '')) {
      const m = /^match\s+(\/(?:[^\s{]|\{[^}]*\})*)\s*\{/.exec(src.slice(i, i + 400));
      if (!m) throw new Error(`match を読めません（位置 ${i}: ${src.slice(i, i + 40)}）`);
      stack.push(m[1]);
      full.add(stack.join(''));
      i += m[0].length;
      continue;
    }
    if (src[i] === '{') stack.push('');
    else if (src[i] === '}') stack.pop();
    i++;
  }
  const docs = [];
  for (const f of full) {
    const rel = f.replace(/^\/databases\/\{\w+\}\/documents/, '').replace(/^\/b\/\{bucket\}\/o/, '');
    if (rel === f && f.startsWith('/databases')) continue; // 'documents' の入れ物そのもの
    const segs = rel.split('/').filter(Boolean).flatMap((seg, n) => (/^\{\w+=\*\*\}$/.test(seg) ? [`r${n}a`, `r${n}b`] : [/^\{\w+\}$/.test(seg) ? `k${n}` : seg]));
    if (segs.length === 0) continue;
    docs.push(segs);
  }
  return docs;
}

export function buildAll(rootDir = root) {
  return FREEZE_TARGETS.map(({ src, out }) => ({ src, out, text: freezeRules(readFileSync(join(rootDir, src), 'utf8'), src) }));
}

function main() {
  const check = process.argv.includes('--check');
  const stale = [];
  for (const { src, out, text } of buildAll()) {
    const file = join(root, out);
    const current = existsSync(file) ? readFileSync(file, 'utf8') : null;
    if (check) { if (current !== text) stale.push(out); continue; }
    if (current === text) console.log(`${out} は最新です`);
    else { writeFileSync(file, text); console.log(`${out} を ${src} から生成しました`); }
  }
  if (check) {
    if (stale.length) {
      console.error(`freeze rules:check 失敗: ${stale.join(', ')} が今の Rules から作った結果と一致しません。npm run rules:gen を実行してコミットしてください`);
      process.exit(1);
    }
    console.log('freeze rules:check OK（停止版は今の Rules から作った結果と一致）');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (e) { console.error(`gen-freeze-rules: ${e.message}`); process.exit(1); }
}
