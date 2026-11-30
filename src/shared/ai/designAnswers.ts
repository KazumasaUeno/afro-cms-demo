/**
 * デザイン要件定義の回答の検査（LIVE_DESIGN_IMPL_PLAN Q-19・§3。U-S1）。純粋関数。
 * saveDesignAnswers（callable）とスタジオの入力表示が同じ関数を使う（Rules の生成区間は作らない）。
 * - キーは 6 問の id だけ（未知の id は拒否）。値は文字列だけ（配列・数値・null は拒否）。回答の無い質問はキーを省く
 * - 長さは trim 後（JS の trim。requirements の Rules の reMax* と同じ空白の集合）で text 1〜MAX_TEXT／longtext 1〜MAX_LONGTEXT。
 *   数え方はコードポイント（Rules の正規表現の `.` と同じ）。空文字・空白だけは拒否
 * - text: C0（U+0000〜001F。改行・タブを含む）・DEL・向き制御（U+202A〜202E・U+2066〜2069）は拒否（firestore.rules の reNoteControl と同じ範囲）
 * - longtext: 改行（LF）だけ許す。TAB・CR・ほかの C0・DEL・向き制御は拒否（reChatControl／cleanConsultText と同じ集合。
 *   CRLF→LF・TAB→空白の正規化は送る側＝U2）
 * エラーは {field, count} だけで、入力の文字列を入れない（ログ・HttpsError の details に出せる形）
 * 正はこのファイル。functions へは scripts/gen-ai-shared.mjs が写す（functions/src/ai/shared/。手で直さない）
 */
import { MAX_LONGTEXT, MAX_TEXT } from './answerValidation';
import { DESIGN_QUESTIONS } from './designQuestions';

export type DesignAnswersResult =
  | { ok: true; answers: Record<string, string> }
  | { ok: false; field: 'answers'; count: number };

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/;
/** longtext は LF（U+000A）だけ許す（reChatControl／cleanConsultText と同じ集合） */
// eslint-disable-next-line no-control-regex
const CONTROL_LONG = /[\u0000-\u0009\u000B-\u001F\u007F\u202A-\u202E\u2066-\u2069]/;

/** 1 問の回答が保存できるか（kind は text / longtext） */
function answerOk(kind: string, value: unknown): boolean {
  if (typeof value !== 'string') return false;
  if ((kind === 'longtext' ? CONTROL_LONG : CONTROL).test(value)) return false;
  const n = [...value.trim()].length;
  const max = kind === 'longtext' ? MAX_LONGTEXT : kind === 'text' ? MAX_TEXT : 0;
  return n >= 1 && n <= max;
}

/** 回答のまとまりを検査する。ok なら 6 問の id のキーだけを持つ写しを返す。count は不正なキー・値の数（形が不正なら 1） */
export function validateDesignAnswers(answers: unknown): DesignAnswersResult {
  if (typeof answers !== 'object' || answers === null || Array.isArray(answers) || Object.getPrototypeOf(answers) !== Object.prototype) {
    return { ok: false, field: 'answers', count: 1 };
  }
  const kinds = new Map(DESIGN_QUESTIONS.map((q) => [q.id, q.kind] as const));
  const out: Record<string, string> = {};
  let bad = 0;
  for (const [id, value] of Object.entries(answers as Record<string, unknown>)) {
    const kind = kinds.get(id);
    if (!kind || !answerOk(kind, value)) { bad++; continue; }
    out[id] = value as string;
  }
  return bad ? { ok: false, field: 'answers', count: bad } : { ok: true, answers: out };
}
