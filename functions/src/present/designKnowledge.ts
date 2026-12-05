/**
 * 0.61.0 デザイナー知識パックの選び方（docs/design/PLAN_0.61.0_ART_DIRECTION.md §5.2・docs/design/knowledge/README.md §2・§3）。
 * U0 は**型と署名だけ**（本体は Unit K が置き換える。署名は変えない）。本体が無い間は throw し、
 * task.ts はディレクションの段の try で受けて artDirection = null（0.60.0 の経路）に落ちる（AC-5）。
 * - 純粋関数・決定的（同じ入力 → 同じ text と hash）。Firestore・ネットワークを使わない
 * - files の既定は K が生成物 knowledge.generated.ts の DESIGN_KNOWLEDGE にする（U0 では空）
 */
import type { PresentBrief, PresentPersona } from '../ai/shared/presentContract';

/** front matter の scope（README §2） */
export type KnowledgeScope = 'general' | 'industry' | 'persona' | 'role' | 'house';

/** 1 節（`## ` から次の `## ` まで）。生成時に `<` `>`・URL・画像などを拒否済み */
export interface KnowledgeSection {
  /** `<!-- key: ... -->` の値（無ければ見出しの slug）。house で業種に限る節は `industry:<業種の key>` */
  key: string;
  /** 節の見出し（`## ` の後ろ） */
  heading: string;
  /** industry の節の `keywords`（部分一致。他の scope は []） */
  keywords: string[];
  /** 本文（key の注釈の行を除く） */
  body: string;
}

/** 1 ファイル（front matter ＋ 節）。knowledge.generated.ts の DESIGN_KNOWLEDGE の要素 */
export interface KnowledgeFile {
  id: string;
  version: string;
  scope: KnowledgeScope;
  /** 0〜100（省略時の既定は scope ごと: general 50 / role 55 / persona 55 / industry 60 / house 80） */
  priority: number;
  /** 送ってよい先（house では必須） */
  sendableTo: string[];
  sections: KnowledgeSection[];
}

/** 選んだ結果（run.artDirection.pack とログの元） */
export interface KnowledgeSelection {
  /** Claude の system の ⑤ に入れる本文（≤ PRESENT_ART_LIMITS.knowledgeChars） */
  text: string;
  /** 選ばれた `id@version` の一覧 */
  ids: string[];
  /** `kp-` ＋ text の sha256 の先頭 12 桁 */
  hash: string;
  /** 予算を超えて落とした節の数 */
  droppedSections: number;
  /** 選ばれた業種の key（点数の上位 0〜2） */
  industries: string[];
}

/** 業種の点数を数える brief の項目（outline の本文は見ない。README §3） */
export type KnowledgeBriefInput = Pick<PresentBrief, 'impressions' | 'audience' | 'goal' | 'summary' | 'mustKeep' | 'sections'>;

const notImplemented = (): never => {
  throw new Error('not-implemented');
};

/** brief の語から業種の key を上位 0〜2 個（同点は key の辞書順・0 点は除く） */
export function detectIndustries(brief: KnowledgeBriefInput, files: readonly KnowledgeFile[] = []): string[] {
  void brief;
  void files;
  return notImplemented();
}

/** house → industry → role → persona → general の順で選び、予算を超えたら priority の低い節から節ごと落とす */
export function selectDesignKnowledge(brief: KnowledgeBriefInput, persona: PresentPersona, files: readonly KnowledgeFile[] = []): KnowledgeSelection {
  void brief;
  void persona;
  void files;
  return notImplemented();
}
