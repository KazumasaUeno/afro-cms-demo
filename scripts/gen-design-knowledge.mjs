#!/usr/bin/env node
// デザイナー知識パック（docs/design/knowledge/**/*.md）を検査して functions/src/present/knowledgeGenerated.ts を作る
// （PLAN_0.61.0_ART_DIRECTION.md §5.2・AC-1・docs/design/knowledge/README.md §2）。新しい依存は足さない（YAML は小さな解析だけ）。
//   node scripts/gen-design-knowledge.mjs          … 生成（npm run knowledge:gen）
//   node scripts/gen-design-knowledge.mjs --check  … 生成物が最新でなければ exit 1（npm run knowledge:check。test:functions の前に走る）
//   --dir <dir> --out <file> --denylist <file>      … テスト用（既定は docs/design/knowledge・生成物・<dir>/_denylist.txt）
// 形式違反は「相対パス:行: 理由」をすべて出して exit 1（黙って捨てない）。理由の文に違反した値そのものは出さない（denylist の語など）。
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_DIR = join(root, 'docs', 'design', 'knowledge');
export const DEFAULT_OUT = join(root, 'functions', 'src', 'present', 'knowledgeGenerated.ts');

export const SCOPES = ['general', 'industry', 'persona', 'role', 'house'];
/** priority の既定（README §2） */
export const DEFAULT_PRIORITY = { general: 50, role: 55, persona: 55, industry: 60, house: 80 };
/** PRESENT_PERSONAS（src/shared/ai/presentContract.ts）と同じ。テストで一致を確かめる */
export const PERSONA_KEYS = ['dynamic', 'storybook', 'natural', 'luxe'];
export const ROLE_KEYS = ['resemble', 'middle', 'bold'];
export const REQUIRED_SENDABLE = ['anthropic', 'google-stitch'];
export const LIMITS = { sectionChars: 2_500, fileChars: 8_000 };

const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const KEY_LINE_RE = /^<!--\s*(.*?)\s*-->\s*$/;

/** 1 行の中の禁止の形（README §2 の拒否条件）。返すのは理由だけ（値は出さない） */
function forbiddenIn(line) {
  const out = [];
  if (/https?:|\bhttp|www\./i.test(line)) out.push('URL は書かない');
  if (/[@＠]/.test(line)) out.push('メールアドレス（@）は書かない');
  if (
    /(?<![\d.])(?:\+\d{1,3}[-\s]?)?\(?0\d{1,4}\)?[-\s]\d{1,4}[-\s]\d{3,4}(?!\d)/.test(line) ||
    /(?<![\d.])\d{2,4}-\d{2,4}-\d{4}(?!\d)/.test(line) ||
    /(?<![\d.])0\d{9,10}(?!\d)/.test(line) ||
    /\+\d{1,3}[-\s]\d{1,4}[-\s]\d{3,4}/.test(line)
  ) out.push('電話番号の形は書かない');
  if (/<\/\s*(?:brief|current_site|design_knowledge|persona)\s*>/i.test(line)) out.push('タグの偽装（閉じタグ）は書かない');
  if (/[<>]/.test(line)) out.push('本文に < と > は書かない');
  if (/!\[/.test(line)) out.push('画像（![）は書かない');
  return out;
}

/** front matter の値（`[a, b]`・"..."・そのまま。値の後ろの `# 注釈` は落とす） */
function parseValue(raw) {
  let v = raw.trim();
  if (v.startsWith('"')) {
    const end = v.indexOf('"', 1);
    return end > 0 ? v.slice(1, end) : v.slice(1);
  }
  const hash = v.search(/\s#/);
  if (hash >= 0) v = v.slice(0, hash).trim();
  if (v.startsWith('[') && v.endsWith(']')) {
    return v
      .slice(1, -1)
      .split(',')
      .map((s) => s.trim().replace(/^"(.*)"$/, '$1'))
      .filter(Boolean);
  }
  return v;
}

function slugOf(heading, n) {
  const s = heading.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s || `s${n}`;
}

/** denylist（1 行 1 語・# は注釈）。NFKC ＋ 小文字で比べる。ファイルが無ければ []（house があるときの欠けは collectKnowledge がエラーにする） */
export function readDenylist(path) {
  if (!path || !existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => l.normalize('NFKC').toLowerCase());
}

/** dir 以下の .md（README.md と `_` で始まるファイルを除く）。パスの辞書順 */
export function listKnowledgeFiles(dir) {
  const out = [];
  const walk = (d) => {
    for (const ent of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (ent.isFile() && ent.name.endsWith('.md') && ent.name !== 'README.md' && !ent.name.startsWith('_')) out.push(p);
    }
  };
  walk(dir);
  return out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * 1 ファイルを解析する。返り値 { file: KnowledgeFile | null（draft）, errors: string[] }
 * @param {string} text ファイルの中身
 * @param {string} rel 相対パス（`/` 区切り。エラーの表示と house の判定に使う）
 * @param {string[]} denylist 正規化済みの語（house だけに使う）
 */
export function parseKnowledgeFile(text, rel, denylist = []) {
  const errors = [];
  const err = (line, msg) => errors.push(`${rel}:${line}: ${msg}`);
  /** 送るもの（id・節の key・見出し・本文）が denylist の語を含むか。NFKC ＋ 小文字。id・key は区切り（- _ : . 空白）を除いても比べる */
  const denied = (s, collapse = false) => {
    if (!denylist.length || typeof s !== 'string') return false;
    const norm = s.normalize('NFKC').toLowerCase();
    const flat = collapse ? norm.replace(/[\s\-_:.]+/g, '') : null;
    return denylist.some((w) => norm.includes(w) || (flat !== null && flat.includes(w.replace(/[\s\-_:.]+/g, ''))));
  };
  const DENIED_MSG = 'お客様名・案件名の一覧（_denylist.txt）の語が入っています';
  /** house の `industry:<key>` 節（collectKnowledge が業種の key の存在を確かめる） */
  const industryRefs = [];
  const src = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const lines = src.split('\n');
  if (src.length > LIMITS.fileChars) err(1, `ファイルが ${src.length} 字（上限 ${LIMITS.fileChars}。分ける）`);
  if (lines[0]?.trim() !== '---') {
    err(1, 'front matter（--- で始まる）がありません');
    return { file: null, errors };
  }
  const fmEnd = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
  if (fmEnd < 0) {
    err(1, 'front matter が閉じていません（---）');
    return { file: null, errors };
  }
  const fm = {};
  const fmLine = {};
  for (let i = 1; i < fmEnd; i++) {
    const l = lines[i];
    if (!l.trim() || l.trim().startsWith('#')) continue;
    for (const why of forbiddenIn(l)) err(i + 1, why);
    const m = /^([a-z_]+)\s*:\s*(.*)$/.exec(l);
    if (!m) {
      err(i + 1, 'front matter は `key: value` の形だけ');
      continue;
    }
    if (m[1] in fm) err(i + 1, `front matter の ${m[1]} が重複しています`);
    fm[m[1]] = parseValue(m[2]);
    fmLine[m[1]] = i + 1;
  }
  const status = fm.status ?? 'active';
  if (status !== 'active' && status !== 'draft') err(fmLine.status, 'status は active | draft');
  if (status === 'draft') return { file: null, errors };

  const isHouseDir = rel.split('/').includes('house');
  const id = fm.id;
  if (typeof id !== 'string' || !id) err(1, 'id がありません（必須）');
  else if (!ID_RE.test(id)) err(fmLine.id, 'id は英小文字・数字・- だけ');
  const version = fm.version;
  if (typeof version !== 'string' || !version) err(1, 'version がありません（必須）');
  else if (!SEMVER_RE.test(version)) err(fmLine.version, 'version は semver（例 0.1.0）');
  const scope = fm.scope;
  if (typeof scope !== 'string' || !scope) err(1, 'scope がありません（必須）');
  else if (!SCOPES.includes(scope)) err(fmLine.scope, `scope は ${SCOPES.join(' | ')}`);
  else if ((scope === 'house') !== isHouseDir) err(fmLine.scope, 'scope: house は house/ の下だけ（house/ の下は scope: house だけ）');
  if (typeof fm.source !== 'string' || !fm.source) err(1, 'source がありません（必須）');
  let priority = SCOPES.includes(scope) ? DEFAULT_PRIORITY[scope] : 50;
  if (fm.priority !== undefined) {
    const n = Number(fm.priority);
    if (typeof fm.priority !== 'string' || !/^\d+$/.test(fm.priority) || n > 100) err(fmLine.priority, 'priority は 0〜100 の整数');
    else priority = n;
  }
  let sendableTo = [...REQUIRED_SENDABLE];
  if (fm.sendable_to !== undefined) {
    if (!Array.isArray(fm.sendable_to)) err(fmLine.sendable_to, 'sendable_to は [a, b] の形');
    else sendableTo = fm.sendable_to;
  }
  if (scope !== 'house' && fm.sendable_to !== undefined && SCOPES.includes(scope)) {
    err(fmLine.sendable_to, 'sendable_to は house だけに書く（他の scope は常に anthropic・google-stitch へ送る。選ぶ側は見ない）');
  }
  if (scope === 'house' && denied(id, true)) err(fmLine.id ?? 1, DENIED_MSG);
  if (scope === 'house') {
    const ok = Array.isArray(fm.sendable_to) && REQUIRED_SENDABLE.every((s) => fm.sendable_to.includes(s));
    if (!ok) err(fmLine.sendable_to ?? 1, `house は sendable_to: [${REQUIRED_SENDABLE.join(', ')}] が必須（送ってよいことを確かめた印）`);
  }

  // 本文（front matter の後ろ）。節 = `## ` から次の `## ` まで
  const sections = [];
  let cur = null;
  const keysSeen = new Map();
  const closeSection = () => {
    if (!cur) return;
    while (cur.raw.length > 1 && !cur.raw[cur.raw.length - 1].trim()) cur.raw.pop();
    const chars = cur.raw.join('\n').length;
    if (chars > LIMITS.sectionChars) err(cur.line, `節が ${chars} 字（上限 ${LIMITS.sectionChars}。分ける）`);
    while (cur.body.length && !cur.body[cur.body.length - 1].trim()) cur.body.pop();
    while (cur.body.length && !cur.body[0].trim()) cur.body.shift();
    if (!cur.body.length) err(cur.line, '節の本文が空です');
    sections.push({ key: cur.key, heading: cur.heading, keywords: cur.keywords, body: cur.body.join('\n') });
    cur = null;
  };
  for (let i = fmEnd + 1; i < lines.length; i++) {
    const l = lines[i];
    const ln = i + 1;
    if (l.startsWith('## ')) {
      closeSection();
      const heading = l.slice(3).trim();
      for (const why of forbiddenIn(heading)) err(ln, why);
      cur = { line: ln, heading, key: null, keywords: [], body: [], raw: [l] };
      const next = lines[i + 1];
      const km = next !== undefined ? KEY_LINE_RE.exec(next) : null;
      if (km) {
        cur.raw.push(next);
        i++;
        const parts = km[1].split('|').map((p) => p.trim());
        for (const p of parts) {
          const pm = /^(key|keywords)\s*:\s*(.*)$/.exec(p);
          if (!pm) err(ln + 1, 'key の注釈は `<!-- key: x | keywords: a, b -->` の形だけ');
          else if (pm[1] === 'key') cur.key = pm[2].trim();
          else cur.keywords = pm[2].split(',').map((s) => s.trim()).filter(Boolean);
        }
        for (const k of cur.keywords) for (const why of forbiddenIn(k)) err(ln + 1, `keywords: ${why}`);
      }
      const n = sections.length + 1;
      if (scope === 'industry') {
        if (!cur.key) err(ln, 'industry の節は `<!-- key: ... | keywords: ... -->` が見出しの直後に必須');
        if (!cur.keywords.length) err(ln, 'industry の節は keywords が 1 語以上必須');
      } else if (scope === 'persona' || scope === 'role') {
        const allowed = scope === 'persona' ? PERSONA_KEYS : ROLE_KEYS;
        if (!cur.key) err(ln, `${scope} の節は key が見出しの直後に必須（${allowed.join(' / ')}）`);
        else if (!allowed.includes(cur.key)) err(ln + 1, `${scope} の key は ${allowed.join(' / ')} のどれか`);
      }
      if (!cur.key) cur.key = slugOf(heading, n);
      else {
        const keyOk = scope === 'house' ? /^(?:industry:)?[a-z0-9]+(?:-[a-z0-9]+)*$/.test(cur.key) : ID_RE.test(cur.key);
        if (!keyOk) err(ln + 1, 'key は英小文字・数字・- だけ（house で業種に限る節は industry:<業種の key>）');
      }
      if (scope === 'house' && denied(cur.key, true)) err(km ? ln + 1 : ln, DENIED_MSG);
      if (scope === 'house' && cur.key.startsWith('industry:')) industryRefs.push({ key: cur.key.slice('industry:'.length), line: km ? ln + 1 : ln });
      if (scope !== 'industry') cur.keywords = [];
      if (keysSeen.has(cur.key)) err(ln, `key が同じファイルの ${keysSeen.get(cur.key)} 行目と重複しています`);
      else keysSeen.set(cur.key, ln);
      continue;
    }
    for (const why of forbiddenIn(l)) err(ln, why);
    if (scope === 'house' && denied(l)) err(ln, DENIED_MSG);
    if (cur) {
      cur.raw.push(l);
      cur.body.push(l);
    } else if (l.trim() && !l.startsWith('# ')) {
      err(ln, '節（## ）の外に本文があります（ファイルの題 `# ` だけ書ける）');
    }
  }
  closeSection();
  // house の見出しも denylist の対象（見出しは送る。slug の key もここから作る）
  if (scope === 'house') {
    for (let i = fmEnd + 1; i < lines.length; i++) {
      if (lines[i].startsWith('## ') && denied(lines[i])) err(i + 1, DENIED_MSG);
    }
  }
  if (!sections.length) err(fmEnd + 2, '節（## ）が 1 つもありません');
  const file = { id, version, scope, priority, sendableTo, sections };
  return { file: errors.length ? null : file, errors, industryRefs };
}

/** dir 全体を解析する。返り値 { files: KnowledgeFile[], errors: string[] } */
export function collectKnowledge({ dir = DEFAULT_DIR, denylistPath } = {}) {
  const dlPath = denylistPath ?? join(dir, '_denylist.txt');
  const denylist = readDenylist(dlPath);
  /** house の `industry:<key>`（全ファイルを読んでから業種の key と突き合わせる） */
  const houseRefs = [];
  const files = [];
  const errors = [];
  const idAt = new Map();
  const industryKeyAt = new Map();
  for (const p of listKnowledgeFiles(dir)) {
    const rel = relative(dir, p).split('\\').join('/');
    // house があるのに denylist が無い → 検査できないのでエラー（黙って素通りさせない）
    if (rel.split('/').includes('house') && !existsSync(dlPath)) {
      errors.push(`${rel}:1: house の資料があるのに _denylist.txt（お客様名・案件名の一覧）がありません（空でもよいので置く）`);
    }
    const r = parseKnowledgeFile(readFileSync(p, 'utf8'), rel, denylist);
    errors.push(...r.errors);
    for (const x of r.industryRefs ?? []) houseRefs.push({ ...x, rel });
    if (!r.file) continue;
    if (idAt.has(r.file.id)) {
      errors.push(`${rel}:1: id が ${idAt.get(r.file.id)} と重複しています`);
      continue;
    }
    idAt.set(r.file.id, rel);
    if (r.file.scope === 'industry') {
      for (const s of r.file.sections) {
        if (industryKeyAt.has(s.key)) errors.push(`${rel}:1: industry の key「${s.key}」が ${industryKeyAt.get(s.key)} と重複しています`);
        else industryKeyAt.set(s.key, rel);
      }
    }
    files.push(r.file);
  }
  for (const x of houseRefs) {
    if (!industryKeyAt.has(x.key)) errors.push(`${x.rel}:${x.line}: house の industry:<業種の key> の業種が industry の資料にありません`);
  }
  return { files, errors };
}

/** 生成物の本文（LF・決定的） */
export function renderGenerated(files) {
  return [
    '// GENERATED by scripts/gen-design-knowledge.mjs — 手で直さない。正は docs/design/knowledge/**/*.md（npm run knowledge:gen で作り直す）',
    '// 資料を足す・直す: ファイルを足す → npm run knowledge:gen → この生成物も一緒にコミット → functions を再デプロイ（README §1）',
    "import type { KnowledgeFile } from './designKnowledge';",
    '',
    `export const DESIGN_KNOWLEDGE: readonly KnowledgeFile[] = ${JSON.stringify(files, null, 2)};`,
    '',
  ].join('\n');
}

/** 生成または検査。返り値 { ok, errors, changed } */
export function run({ dir = DEFAULT_DIR, out = DEFAULT_OUT, denylistPath, check = false } = {}) {
  const { files, errors } = collectKnowledge({ dir, denylistPath });
  if (errors.length) return { ok: false, errors, changed: false };
  const text = renderGenerated(files);
  const cur = existsSync(out) ? readFileSync(out, 'utf8').replace(/\r\n/g, '\n') : null;
  const changed = cur !== text;
  if (check) return { ok: !changed, errors: changed ? [`${relative(root, out).split('\\').join('/')} が古い（npm run knowledge:gen で作り直してコミットする）`] : [], changed };
  if (changed) writeFileSync(out, text);
  return { ok: true, errors: [], changed, files };
}

function parseArgs(argv) {
  const o = { check: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--check') o.check = true;
    else if (a === '--dir') o.dir = resolve(argv[++i]);
    else if (a === '--out') o.out = resolve(argv[++i]);
    else if (a === '--denylist') o.denylistPath = resolve(argv[++i]);
    else throw new Error(`知らない引数: ${a}`);
  }
  return o;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const r = run(opts);
    if (!r.ok) {
      for (const e of r.errors) console.error(e);
      console.error(`knowledge:${opts.check ? 'check' : 'gen'} を中止しました（${r.errors.length} 件）`);
      process.exit(1);
    }
    console.log(opts.check ? '[knowledge] check ok（生成物は最新）' : `[knowledge] ${r.changed ? '生成しました' : '変更なし'}（${r.files.length} ファイル）`);
  } catch (e) {
    console.error(`knowledge を中止しました: ${e.message}`);
    process.exit(1);
  }
}
