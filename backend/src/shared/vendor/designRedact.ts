// @ts-nocheck
// VENDORED from afro-cms-demo functions/src/ai/shared/designRedact.ts @ 8e94c35afafce90b32d36bd75419b03b43b4c61c (pure, no Firebase). Do not edit by hand: re-copy from the source commit.
/**
 * デザインの AI の入力（payload）と出力（AI 文言）に掛ける裸のドメインの除去（LIVE_DESIGN_IMPL_PLAN U-S2・LIVE_DESIGN_AI §1.2・threat model DS-16・DT-26）。
 * 共用の redactText（redact.ts）は `http(s)://`・`www.` で始まらないドメインを拾わないが、要件定義書・サイトマップの payload が変わるので変えない
 * （lead-architect 判定 2026-11-29）。デザインの経路だけ redactText の後にこれを掛ける。
 * - NFKC で全角を半角にしてから、2 ラベル以上のドメイン（example.jp・EXAMPLE.JP・xn--….jp・shop.example.co.jp）を `[URL]` に置き換える
 * - メールの @ の直後は拾わない（redactText が先に [メール] にする）。`Node.js` のような語も置き換わるが、送る側の除去なので許す（DS-16）
 * 正はこのファイル。functions へは scripts/gen-ai-shared.mjs が写す（functions/src/ai/shared/。手で直さない）
 */

/** DS-16 の正規表現（固定。変えるときは security-engineer の判定） */
const BARE_DOMAIN_RE = /(?<![A-Za-z0-9@-])(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+(?:[A-Za-z]{2,63}|xn--[A-Za-z0-9-]{2,59})(?![A-Za-z0-9-])/g;

/** 裸のドメイン → [URL]（NFKC の後に置き換える。戻り値は NFKC 済みの文字列） */
export function stripBareDomains(text: string): string {
  return text.normalize('NFKC').replace(BARE_DOMAIN_RE, '[URL]');
}
