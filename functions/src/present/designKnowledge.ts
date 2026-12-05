/**
 * 0.61.0 デザイナー知識パックの選び方（docs/design/PLAN_0.61.0_ART_DIRECTION.md §5.2・docs/design/knowledge/README.md §2・§3）。
 * - 純粋関数・決定的（同じ入力 → 同じ text と hash）。Firestore・ネットワークを使わない
 * - files の既定は生成物 knowledge.generated.ts の DESIGN_KNOWLEDGE（scripts/gen-design-knowledge.mjs が検査済み）
 * - 例外は task.ts のディレクションの段の try が受けて artDirection = null（0.60.0 の経路）に落ちる（AC-5）
 */
import { createHash } from 'node:crypto';
import { PRESENT_ART_LIMITS } from '../ai/shared/presentContract';
import type { PresentBrief, PresentPersona } from '../ai/shared/presentContract';
import { DESIGN_KNOWLEDGE } from './knowledge.generated';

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

/** 選ぶ業種の最大数（README §3） */
const MAX_INDUSTRIES = 2;
/** 入れる順（README §3-2） */
const SCOPE_ORDER: readonly KnowledgeScope[] = ['house', 'industry', 'role', 'persona', 'general'];
const ROLE_ORDER: readonly string[] = ['resemble', 'middle', 'bold'];
/** 節と節の間 */
const SEP = '\n\n';

/** 業種の点数を数える文（小文字。Latin の keywords〈SaaS 等〉は大文字小文字を無視） */
function briefTexts(brief: KnowledgeBriefInput | null | undefined): string[] {
  const out: string[] = [];
  const push = (v: unknown) => {
    if (typeof v === 'string' && v) out.push(v.toLowerCase());
  };
  const pushAll = (v: unknown) => {
    if (Array.isArray(v)) for (const x of v) push(x);
  };
  pushAll(brief?.impressions);
  push(brief?.audience);
  push(brief?.goal);
  push(brief?.summary);
  pushAll(brief?.mustKeep);
  pushAll(brief?.sections);
  return out;
}

/** brief の語から業種の key を上位 0〜2 個（同点は key の辞書順・0 点は除く）。点数 = brief のどこかに部分一致した keywords の数 */
export function detectIndustries(brief: KnowledgeBriefInput, files: readonly KnowledgeFile[] = DESIGN_KNOWLEDGE): string[] {
  const texts = briefTexts(brief);
  if (!texts.length) return [];
  const score = new Map<string, number>();
  for (const f of files) {
    if (f.scope !== 'industry') continue;
    for (const s of f.sections) {
      let n = 0;
      for (const k of s.keywords) {
        const kl = k.toLowerCase();
        if (kl && texts.some((t) => t.includes(kl))) n++;
      }
      if (n > (score.get(s.key) ?? 0)) score.set(s.key, n);
    }
  }
  return [...score.entries()]
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(0, MAX_INDUSTRIES)
    .map(([k]) => k);
}

interface Picked {
  file: KnowledgeFile;
  section: KnowledgeSection;
  block: string;
}

const blockOf = (f: KnowledgeFile, s: KnowledgeSection): string => `[${f.id}#${s.key}] ${s.heading}\n${s.body}`;

/** house → industry → role → persona → general の順で選び、予算を超えたら priority の低い節から節ごと落とす */
export function selectDesignKnowledge(brief: KnowledgeBriefInput, persona: PresentPersona, files: readonly KnowledgeFile[] = DESIGN_KNOWLEDGE): KnowledgeSelection {
  const industries = detectIndustries(brief, files);
  // 同じ scope の中は priority の高い順 → id → 節の順（README §3-2）
  const sorted = [...files].sort(
    (a, b) => SCOPE_ORDER.indexOf(a.scope) - SCOPE_ORDER.indexOf(b.scope) || b.priority - a.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const picked: Picked[] = [];
  for (const f of sorted) {
    let secs: KnowledgeSection[];
    if (f.scope === 'house') {
      secs = f.sections.filter((s) => !s.key.startsWith('industry:') || industries.includes(s.key.slice('industry:'.length)));
    } else if (f.scope === 'industry') {
      // 点数の高い業種から
      secs = industries.flatMap((k) => f.sections.filter((s) => s.key === k));
    } else if (f.scope === 'role') {
      secs = ROLE_ORDER.flatMap((k) => f.sections.filter((s) => s.key === k));
    } else if (f.scope === 'persona') {
      secs = f.sections.filter((s) => s.key === persona);
    } else {
      secs = [...f.sections];
    }
    for (const s of secs) picked.push({ file: f, section: s, block: blockOf(f, s) });
  }
  const budget = PRESENT_ART_LIMITS.knowledgeChars;
  const lengthOf = (ps: readonly Picked[]) => ps.reduce((n, p) => n + p.block.length, 0) + Math.max(0, ps.length - 1) * SEP.length;
  let droppedSections = 0;
  // 予算を超える間、priority の最も低い節を落とす（同じ priority なら順の後ろから。節の途中で切らない）
  while (picked.length && lengthOf(picked) > budget) {
    let at = picked.length - 1;
    for (let i = picked.length - 1; i >= 0; i--) if (picked[i].file.priority < picked[at].file.priority) at = i;
    picked.splice(at, 1);
    droppedSections++;
  }
  const text = picked.map((p) => p.block).join(SEP);
  const ids: string[] = [];
  for (const p of picked) {
    const v = `${p.file.id}@${p.file.version}`;
    if (!ids.includes(v)) ids.push(v);
  }
  const hash = `kp-${createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 12)}`;
  return { text, ids, hash, droppedSections, industries };
}
