// @ts-nocheck
// VENDORED from afro-cms-demo functions/src/ai/shared/studioNeutralize.ts @ 8e94c35afafce90b32d36bd75419b03b43b4c61c (pure, no Firebase). Do not edit by hand: re-copy from the source commit.
/**
 * デザイン案の HTML を飾りにする純関数（リンク・入力部品）。生成の経路（functions/src/studioAi/page.ts が再公開）と取り込み（studioRefineHtml.ts）が同じ関数を通る（IMPL_PLAN_STUDIO_HTML_IO P-3。中身は移しただけで変更なし）。
 * 正はこのファイル。functions へは scripts/gen-ai-shared.mjs が写す
 */

// ---------- 入力・送信の部品を飾りにする（12-14 ユーザー決定。求人一覧の検索欄・応募フォームの案が SO-SEC-06 で全部拒否されていた） ----------
// 検査（checkStudioAiHtml）は緩めない。この関数の後で必ず検査する: 置き換え漏れ・読み違いは今まで通り 'form' 等で拒否される（安全側に倒れる）。
// タグの読み方は検査と同じ正規表現（読み方の食い違いで「置き換えたつもり」を作らない）
const FC_TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const FC_ATTR_RE = /([^\s"'<>/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'=<>`]+))?/g;
/** 飾りに残す属性（見た目だけ）。name・value・action・form* 等の入力・送信の属性は落とす */
const FC_KEEP_ATTR = /^(class|style|id|role|aria-[a-z0-9-]+|data-[a-z0-9-]+)$/i;
/** 検査が許す input の type（studioAiSaved の SAFE_INPUT_TYPES と同じ。CSS だけの開閉・タブ切替） */
const FC_SAFE_INPUT = new Set(['checkbox', 'radio']);
/** 押すボタンの形の input（文字は value から） */
const FC_BUTTON_INPUT = new Set(['submit', 'button', 'reset', 'image']);

function fcRaw(v: string | undefined): string {
  if (v === undefined) return '';
  return v.startsWith('"') || v.startsWith("'") ? v.slice(1, -1) : v;
}
function fcAttrs(attrs: string): { name: string; text: string; raw: string }[] {
  return [...attrs.matchAll(FC_ATTR_RE)].map((a) => ({ name: a[1].toLowerCase(), text: a[0], raw: fcRaw(a[2]) }));
}
/** 見た目の属性だけを残す。addStyle があれば style の先頭に足す（span にしても幅・枠が効くように） */
function fcKeep(attrs: string, addStyle?: string): string {
  let style: string | null = null;
  const kept: string[] = [];
  for (const a of fcAttrs(attrs)) {
    if (!FC_KEEP_ATTR.test(a.name)) continue;
    if (a.name === 'style') { style = a.raw; continue; }
    kept.push(a.text);
  }
  if (addStyle) style = `${addStyle};${style ?? ''}`;
  if (style !== null) kept.push(`style="${style.replace(/"/g, '&quot;')}"`);
  return kept.length ? ` ${kept.join(' ')}` : '';
}
/** 属性の値を文字として出す（実体参照はそのまま。< > だけ逃がす） */
function fcText(s: string): string {
  return s.replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * textarea の中身は文字（RCDATA）。div にするとタグとして読まれるので、先に < > を逃がす。
 * 終わりはブラウザと同じく「</textarea」＋空白・/・> のどれか（属性つきの </textarea x> も終わり）。終わりが無ければ文書の最後まで中身（Codex forms-r1 P2）
 */
function fcEscapeTextareas(html: string): string {
  // 開始は検査と同じタグの読み方で探す（属性値の中の "<textarea>" を開始と読まない。CR forms-r1 Minor 2）
  const TAG = new RegExp(FC_TAG_RE.source, 'g');
  const CLOSE = /<\/textarea(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>/gi; // 閉じタグの属性値の中の > では終わらない（Codex forms-r1 r2）
  let out = '';
  let pos = 0;
  for (;;) {
    TAG.lastIndex = pos;
    let o: RegExpExecArray | null;
    while ((o = TAG.exec(html)) && !(o[1] === '' && o[2].toLowerCase() === 'textarea'));
    if (!o) return out + html.slice(pos);
    const bodyStart = o.index + o[0].length;
    CLOSE.lastIndex = bodyStart;
    const c = CLOSE.exec(html);
    const bodyEnd = c ? c.index : html.length;
    out += html.slice(pos, bodyStart) + fcText(html.slice(bodyStart, bodyEnd)) + (c ? '</textarea>' : '');
    pos = c ? c.index + c[0].length : html.length;
  }
}

/**
 * select の中は、選ばれた 1 つ（無ければ先頭）の option の文字だけにする（全部の選択肢が並ぶと選択欄に見えない。CR forms-r1 Minor 3）。
 * 文字はタグを外して < > を逃がす。閉じの無い select は触らない（後の置き換えで div になる）
 */
function fcCollapseSelects(html: string): string {
  return html.replace(/(<select(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>)([\s\S]*?)(<\/select(?=[\s/>])[^>]*>)/gi, (_m, open: string, body: string, close: string) => {
    const opts = [...body.matchAll(/<option\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)(?=<option\b|<\/option|<\/optgroup|$)/gi)];
    const pick = opts.find((o) => fcAttrs(o[1]).some((a) => a.name === 'selected')) ?? opts[0];
    const text = pick ? fcText(pick[2].replace(/<[^>]*>/g, '').trim()) : '';
    return `${open}<span>${text}</span>${close}`;
  });
}

/** button に残さない属性（送信・入力の属性。見た目には効かない） */
const FC_BUTTON_DROP = /^(type|name|value|form|formaction|formenctype|formmethod|formnovalidate|formtarget)$/i;

/**
 * form・select・textarea を div に、入力欄（checkbox・radio 以外の input）を中身の見えない span（placeholder か value の文字）に、
 * button を type="button" にする。hidden の input は消す。デザイン案は sandbox="" ＋ CSP form-action 'none' で描画されるが、
 * 保存の検査（SO-SEC-06）は入力の部品そのものを拒否するので、見た目を残したまま部品でなくする
 */
export function neutralizeFormControls(html: string): string {
  return fcCollapseSelects(fcEscapeTextareas(html)).replace(FC_TAG_RE, (m, close: string, tag: string, attrs: string) => {
    const t = tag.toLowerCase();
    if (t === 'form' || t === 'select' || t === 'textarea') return close ? '</div>' : `<div${fcKeep(attrs)}>`;
    if (t === 'button') return close ? m : `<button${fcAttrs(attrs).filter((a) => !FC_BUTTON_DROP.test(a.name)).map((a) => ` ${a.text}`).join('')} type="button">`;
    if (t !== 'input' || close) return m;
    const list = fcAttrs(attrs);
    const typeAttr = list.find((a) => a.name === 'type');
    const type = (typeAttr?.raw ?? '').toLowerCase();
    if (typeAttr && FC_SAFE_INPUT.has(type)) return m;
    if (type === 'hidden') return '';
    const val = (n: string): string | undefined => list.find((a) => a.name === n)?.raw;
    const label = FC_BUTTON_INPUT.has(type) ? (val('value') ?? val('alt') ?? '') : (val('placeholder') ?? val('value') ?? '');
    return `<span${fcKeep(attrs, 'display:inline-block')}>${fcText(label)}</span>`;
  });
}

/** <a href>・<area href> を # にし、form の action を消す（デザイン案に動くリンクは要らない。C-06d） */
export function neutralizeLinks(html: string): string {
  return html
    .replace(/<(a|area)\b([^>]*)>/gi, (_m, t: string, attrs: string) => `<${t}${attrs.replace(/\s+href\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')} href="#">`)
    .replace(/\s+(action|formaction|ping)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
}
