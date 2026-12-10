/**
 * run.mjs の出力から、案1〜3 を横に並べた比較の HTML（日本語）を書く（ネットワークなし）。
 *   node prototypes/present-layout-live/compare.mjs [--mode live|dry-run]
 * 出力: out/compare.html（画像は out/<mode>/<run>/ を相対で参照。out/ は gitignore＝お客様の画像をコミットしない）
 * 目視の判定は out/<mode>/verdicts.json（{ "<run>": { "a": "...", "b": "...", "c": "...", "d": "..." } }）があれば載せる
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const i = process.argv.indexOf('--mode');
const mode = i >= 0 ? process.argv[i + 1] : 'live';
const root = path.join(here, 'out', mode);
const RUNS = [['cafe', '架空のカフェ（リニューアル）'], ['recruit', '架空の採用サイト（新設）'], ['aigran', 'アイグラン（リニューアル・公開 URL のみ）']];
const ARCH = { 'full-bleed': '全幅（写真の上に文字）', split: '左右分割', centered: '中央の文字組み', other: 'その他' };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const verdicts = fs.existsSync(path.join(root, 'verdicts.json')) ? JSON.parse(fs.readFileSync(path.join(root, 'verdicts.json'), 'utf8')) : {};
const ledger = fs.existsSync(path.join(root, 'ledger.json')) ? JSON.parse(fs.readFileSync(path.join(root, 'ledger.json'), 'utf8')) : null;

const sections = [];
for (const [id, label] of RUNS) {
  const f = path.join(root, id, 'meta.json');
  if (!fs.existsSync(f)) { sections.push(`<section><h2>${esc(label)}</h2><p class="muted">未実行</p></section>`); continue; }
  const m = JSON.parse(fs.readFileSync(f, 'utf8'));
  const vs = m.variants;
  const arch = vs.map((v) => v.probe?.archetype ?? null);
  const h2 = vs.map((v) => JSON.stringify(v.probe?.h2 ?? null));
  const auto = {
    a: arch.every(Boolean) ? (new Set(arch).size === 3 ? '機械: 3 案とも型が違う' : `機械: 型が重なる（${arch.join(' / ')}）`) : '機械: 判定できない案あり',
    b: vs.every((v) => v.probe) ? (new Set(h2).size === 3 ? '機械: 3 案とも h2 の順が違う' : `機械: 同じ順の案あり（違う組 ${new Set(h2).size}/3）`) : '機械: 判定できない案あり',
    c: vs.map((v) => (v.probe ? `${v.name}: ${v.probe.mascot.heroRowAfterHero ? 'hero の直後の行' : v.probe.mascot.hplateInHero ? 'hero の中の台' : '台なし'}・写真に重なる台 ${v.probe.mascot.platesOnPhoto}/${v.probe.mascot.plates}` : `${v.name}: -`)).join('　'),
  };
  const cell = (v) => {
    const p = v.probe;
    const img = (n, cls) => (fs.existsSync(path.join(root, id, n)) ? `<a href="${mode}/${id}/${n}" target="_blank"><img class="${cls}" src="${mode}/${id}/${n}" alt=""></a>` : '<p class="muted">画像なし</p>');
    return `<td><h3>案${v.name.slice(1)} ${v.ok ? '' : `<span class="ng">失敗 ${esc(v.code)}</span>`}</h3>
<p class="layout">${esc(v.layoutLine ?? '（段組みの行なし＝今の段組み）')}</p>
<p><b>型（機械）:</b> ${esc(p ? ARCH[p.archetype] : '-')}　<b>撮影元:</b> ${esc(v.shotFrom ?? '-')}　<b>パック:</b> ${esc(v.pack?.key ?? '-')}</p>
<p><b>1 画面目（1280×800）</b></p>${img(`${v.name}-fv.png`, 'fv')}
<p><b>全体（1280）</b></p><div class="full">${img(`${v.name}-full-1280.png`, 'fullimg')}</div>
<p><b>h2 の順</b></p><ol>${(p?.h2 ?? []).map((t) => `<li>${esc(t)}</li>`).join('')}</ol></td>`;
  };
  const v = verdicts[id] ?? {};
  const row = (k, q) => `<tr><th>${k}</th><td>${esc(q)}</td><td>${esc(auto[k] ?? '')}</td><td>${esc(v[k] ?? '目視の判定は未記入')}</td></tr>`;
  sections.push(`<section><h2>${esc(label)}</h2>
<p class="muted">generate ${m.usage?.generates ?? '-'} 回・単位 ${m.usage?.units ?? '-'}・概算 ¥${m.usage?.estJpy ?? '-'}（${esc(m.promptVersions?.stitch)}）</p>
<table class="judge"><tr><th></th><th>観点</th><th>機械の目安</th><th>目視の判定</th></tr>
${row('a', '1 画面目の型が 3 案で違う（分割 / 全幅 / 中央）')}${row('b', 'h2 の順が違う')}${row('c', 'マスコットが写真の上に無い（重ねる hero は直後の行・分割の hero だけ台）')}${id === 'aigran' ? row('d', '案1 に青空と雲がある') : ''}</table>
<table class="grid"><tr>${vs.map(cell).join('')}</tr></table></section>`);
}

const html = `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><title>案ごとの段組み 比較（STC-001@1.8.0）</title>
<style>
body{font-family:system-ui,"Hiragino Sans","Yu Gothic UI",sans-serif;margin:24px;color:#1b1b1b;background:#f6f6f4}
h1{font-size:22px}h2{font-size:18px;margin-top:40px;border-bottom:2px solid #333;padding-bottom:4px}h3{font-size:15px;margin:0 0 6px}
.muted{color:#666;font-size:13px}.ng{color:#b00020}.layout{font-size:12px;color:#444;background:#fff;border:1px solid #ddd;padding:4px 6px}
table.grid{width:100%;border-collapse:collapse;table-layout:fixed}table.grid td{vertical-align:top;padding:8px;background:#fff;border:1px solid #ddd}
img.fv{width:100%;border:1px solid #ccc}.full{max-height:900px;overflow:auto;border:1px solid #ccc}img.fullimg{width:100%;display:block}
table.judge{border-collapse:collapse;margin:8px 0 12px;font-size:13px}table.judge th,table.judge td{border:1px solid #ccc;padding:4px 8px;background:#fff;text-align:left;vertical-align:top}
ol{font-size:12px;padding-left:20px}
</style></head><body>
<h1>案ごとの段組み 比較（STC-001@1.8.0・STC_VARIANT_LAYOUTS）</h1>
<p class="muted">モード: ${esc(mode)}。合計 generate ${ledger?.generates ?? '-'} 回・単位 ${ledger?.units ?? '-'}（1 単位 ¥50 の上限側の見積り）。マスコットの台は撮影のときだけピンクの点線で囲んだ（中身の画像は本番では画面側が入れる）。
「型（機械）」は描いたページの位置からの目安で、判定は撮影を見て付けた「目視の判定」を正とする。</p>
${sections.join('\n')}
</body></html>`;
fs.mkdirSync(path.join(here, 'out'), { recursive: true });
const outFile = path.join(here, 'out', mode === 'live' ? 'compare.html' : `compare-${mode}.html`);
fs.writeFileSync(outFile, html, 'utf8');
console.log(outFile);
