/**
 * 既知名マスク（docs/design/AI_SEND_REDACTION_POLICY.md §3.2・§5 U-2）。純関数。AI へ送る文の消毒の**最後**に掛ける。
 * 案件・承認・アカウントに登録済みの名前（サーバーが集める。functions/src/ai/knownNames.ts）だけを `[氏名]` に置き換える。
 * 人名の推定はしない（案 B は不採用。登録されていない人名・読み仮名・愛称は残る＝§3.2 の残余リスク）。
 * 規則（§5 U-2 の ①〜⑩）:
 *  ① 名前は NFKC・前後の空白除去 ② フルネームは「空白なし」「半角空白」「全角空白」の 3 形（部分の間に空白 0 個以上）
 *  ③ 空白で分けた各部分は 2 文字以上かつ keep（案件の clientName・siteName）に含まれないときだけ単独でも照合
 *  ④ 長い順 ⑤ 正規表現の特殊文字はエスケープ ⑥ ASCII は大文字小文字を無視し、英数字の境界で区切る ⑦ 置換は `[氏名]`
 *  ⑧ 名前 0 件なら入力をそのまま返す（NFKC もかけない）⑨ 2 回掛けても同じ ⑩ 名前は最大 50 件・各 40 字 [TARGET]（超える分は使わない）
 * 名前が 1 件以上あるときの戻り値は NFKC 済みの文字列（半角カナ等の表記ゆれを吸収して照合するため）。
 * 正はこのファイル。functions へは scripts/gen-ai-shared.mjs が写す（functions/src/ai/shared/。手で直さない）
 */

export const NAME_MASK = '[氏名]';
/** ⑩ [TARGET] 根拠なし（案件の登録者数の見込み）。案件で上書き */
export const NAME_MASK_LIMITS = { names: 50, nameChars: 40, minPartChars: 2 } as const;

/** buildNameMatchers の結果。re が null なら何もしない（⑧） */
export interface NameMatcher {
  readonly re: RegExp | null;
  /** 照合に使った名前の件数（ログに出してよいのは件数だけ） */
  readonly count: number;
}

/** 既に置き換え済みの印（redactText・stripBareDomains・このファイル）。中の文字を名前として置き換えない（⑨） */
const TOKEN_SRC = '\\[(?:氏名|URL|メール|電話|郵便番号)\\]';
const TOKEN_RE = new RegExp(`^${TOKEN_SRC}$`);
const ALNUM = /[A-Za-z0-9]/;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const norm = (s: unknown) => (typeof s === 'string' ? s.normalize('NFKC').trim() : '');
const lenCp = (s: string) => [...s].length;

/** 1 つの候補（部分の並び）→ 正規表現の断片。英数字で始まる・終わる側だけ英数字の境界を付ける（⑥） */
function patternOf(parts: string[]): string {
  const body = parts.map(escapeRe).join('[\\s\\u3000]*');
  const first = parts[0];
  const last = parts[parts.length - 1];
  const pre = ALNUM.test(first[0]) ? '(?<![A-Za-z0-9])' : '';
  const post = ALNUM.test(last[last.length - 1]) ? '(?![A-Za-z0-9])' : '';
  return `${pre}${body}${post}`;
}

export function buildNameMatchers(names: readonly unknown[], keep: readonly unknown[]): NameMatcher {
  const keepList = (Array.isArray(keep) ? keep : []).map(norm).filter(Boolean).map((k) => k.toLowerCase());
  const seen = new Set<string>();
  const used: string[] = [];
  for (const raw of Array.isArray(names) ? names : []) {
    if (used.length >= NAME_MASK_LIMITS.names) break;
    const n = norm(raw).replace(/\s+/g, ' ');
    if (!n || lenCp(n) > NAME_MASK_LIMITS.nameChars) continue;
    const key = n.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    used.push(n);
  }
  // 候補: フルネーム（2 文字以上）＋ 2 文字以上で keep に含まれない部分
  const cands = new Map<string, { parts: string[]; len: number }>();
  const add = (parts: string[]) => {
    const len = parts.reduce((a, p) => a + lenCp(p), 0);
    if (len < NAME_MASK_LIMITS.minPartChars) return;
    const k = parts.join(' ').toLowerCase();
    if (!cands.has(k)) cands.set(k, { parts, len });
  };
  for (const n of used) {
    const parts = n.split(' ').filter(Boolean);
    add(parts);
    if (parts.length < 2) continue;
    for (const p of parts) {
      if (lenCp(p) < NAME_MASK_LIMITS.minPartChars) continue;
      const lp = p.toLowerCase();
      if (keepList.some((k) => k.includes(lp))) continue;
      add([p]);
    }
  }
  if (cands.size === 0) return { re: null, count: 0 };
  // ④ 長い順（同じ位置では先の選択肢が勝つ）。同じ長さは部分の多い方（フルネーム）を先に
  const ordered = [...cands.values()].sort((a, b) => b.len - a.len || b.parts.length - a.parts.length);
  const re = new RegExp(`${TOKEN_SRC}|${ordered.map((c) => patternOf(c.parts)).join('|')}`, 'gi');
  return { re, count: used.length };
}

export function maskKnownNames(text: string, matcher: NameMatcher): string {
  const s = String(text ?? '');
  if (!matcher || !matcher.re || !s) return s;
  return s.normalize('NFKC').replace(matcher.re, (m) => (TOKEN_RE.test(m) ? m : NAME_MASK));
}
