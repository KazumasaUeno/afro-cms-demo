/**
 * デザインの AI 文言の生成（LIVE_DESIGN_AI.md §2〜§4。generateSitemap.ts と同じ流れ・同じ失敗の型）。worker（designTask.ts）が注入で呼ぶ。
 * - Anthropic へ 1 回だけ（再要求・自動再試行なし。SDK maxRetries 0 は anthropicClient）。ツールなし・fallbacks なし・構造化出力（json_schema）
 * - プロンプトは PRM-DSGN-001（本文はレジストリにだけある）。max_tokens は AI_MAX_TOKENS.design
 * - 出力は validateDesignCopy（形）→ postprocessDesignCopy（§3.3）を通したものだけ返す（AI の生テキストは返さない・保存しない）
 * - 返すのは種別・HTTP 状態・request-id・使用量・件数だけ（本文はログに出さない）
 */
import type Anthropic from '@anthropic-ai/sdk';
import { createAnthropicDraftClient, classifyError, type DraftClient } from './anthropicClient';
import { DESIGN_COPY_SCHEMA, validateDesignCopy } from './designCopySchema';
import { postprocessDesignCopy, type DesignCopyFlags, type DesignCopyStats, type DesignNote } from './designCopyPostprocess';
import type { DesignPayload, DesignSlots } from './designPayload';
import { DEFAULT_AI_CONFIG, type AiConfig, type AiUsage, type GenerateDraftErrorCode } from './generateDraft';
import { AI_MAX_TOKENS } from './limits';
import { costMicroUsd, PRICED_MODELS } from './pricing';
import { buildUserMessage, PROMPT_VERSION, SYSTEM_PROMPT } from './prompts/PRM-DSGN-001';
import type { AiConfigKey } from './shared/answersHash';
import type { DesignCopy } from './shared/designVersion';

/** [PENDING 評価 §6] モデル・effort は要件定義書の既定と同じ（ユーザー決定 N2: Sonnet 5.5・effort low）。max_tokens だけデザイン用（変更はユーザー確認） */
export const DESIGN_AI_CONFIG: AiConfig = { model: DEFAULT_AI_CONFIG.model, effort: 'low', maxTokens: AI_MAX_TOKENS.design };

export interface GenerateDesignCopyInput { payload: DesignPayload; rule: DesignCopy; slots: DesignSlots; config: AiConfig }
export interface GenerateDesignCopyDeps { client: DraftClient; now: () => number }

export interface DesignCopyGenerated { copy: DesignCopy; notes: DesignNote[]; flags: DesignCopyFlags; stats: DesignCopyStats }

export type GenerateDesignCopyResult =
  | { ok: true; result: DesignCopyGenerated; usage: AiUsage; anthropicRequestId?: string; durationMs: number }
  | { ok: false; code: GenerateDraftErrorCode; httpStatus?: number; anthropicRequestId?: string; usage?: AiUsage; stats?: DesignCopyStats; durationMs: number };

export function designConfigKey(config: AiConfig = DESIGN_AI_CONFIG): AiConfigKey {
  return { model: config.model, promptVersion: PROMPT_VERSION, effort: config.effort };
}

/** 送る要求（ツール・fallbacks を持たない。未知のモデルは throw＝設定の誤り） */
export function buildDesignRequest(payload: DesignPayload, config: AiConfig = DESIGN_AI_CONFIG): Anthropic.MessageStreamParams {
  if (!PRICED_MODELS.includes(config.model)) throw new Error(`unknown model: ${config.model}`);
  return {
    model: config.model,
    max_tokens: Math.min(config.maxTokens, AI_MAX_TOKENS.design),
    system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: buildUserMessage(payload) }],
    thinking: { type: 'adaptive' },
    output_config: { effort: config.effort, format: { type: 'json_schema', schema: DESIGN_COPY_SCHEMA } },
  };
}

function usageOf(model: string, m: Anthropic.Message): AiUsage {
  const u = m.usage;
  const t = { input: u.input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, output: u.output_tokens ?? 0 };
  return { input: t.input + t.cacheWrite, output: t.output, cacheRead: t.cacheRead, costMicroUsd: costMicroUsd(model, t) };
}

export async function generateDesignCopy(input: GenerateDesignCopyInput, deps: GenerateDesignCopyDeps): Promise<GenerateDesignCopyResult> {
  const started = deps.now();
  let params: Anthropic.MessageStreamParams;
  try {
    params = buildDesignRequest(input.payload, input.config);
  } catch {
    return { ok: false, code: 'config', durationMs: deps.now() - started };
  }
  let res;
  try {
    res = await deps.client.create(params);
  } catch (e) {
    return { ok: false, ...classifyError(e), durationMs: deps.now() - started };
  }
  const durationMs = deps.now() - started;
  const rid = res.requestId ? { anthropicRequestId: res.requestId } : {};
  const usage = usageOf(input.config.model, res.message);
  const fail = (code: GenerateDraftErrorCode, stats?: DesignCopyStats): GenerateDesignCopyResult => ({ ok: false, code, ...rid, usage, ...(stats ? { stats } : {}), durationMs });
  const stop = res.message.stop_reason;
  if (stop === 'refusal') return fail('refusal');
  if (stop === 'max_tokens' || stop === 'model_context_window_exceeded') return fail('max_tokens');
  if (stop !== 'end_turn') return fail('schema');
  const text = res.message.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fail('schema');
  }
  const raw = validateDesignCopy(parsed);
  if (!raw) return fail('schema');
  const pp = postprocessDesignCopy(raw, { rule: input.rule, slots: input.slots, inputText: JSON.stringify(input.payload) });
  if (!pp.ok) return fail('schema', pp.stats);
  return { ok: true, result: { copy: pp.copy, notes: pp.notes, flags: pp.flags, stats: pp.stats }, usage, ...rid, durationMs };
}

/** worker が使う生成器（configHash の元と、生成の口） */
export interface DesignCopyGenerator {
  config: AiConfigKey;
  model: string;
  generateDesignCopy: (input: Omit<GenerateDesignCopyInput, 'config'>) => Promise<GenerateDesignCopyResult>;
}

export function designGeneratorFromClient(client: DraftClient, config: AiConfig = DESIGN_AI_CONFIG, now: () => number = Date.now): DesignCopyGenerator {
  return {
    config: designConfigKey(config),
    model: config.model,
    generateDesignCopy: (input) => generateDesignCopy({ ...input, config }, { client, now }),
  };
}

/**
 * 本番の生成器（worker だけが呼ぶ。apiKey は Secret の値。ログ・文書へ出さない）。
 * makeClient はテストで Stub を差すための口（既定は Anthropic の本物）
 */
export function createDesignCopyGenerator(
  apiKey: string,
  opts: { makeClient?: (o: { apiKey: string }) => DraftClient; config?: AiConfig; now?: () => number } = {},
): DesignCopyGenerator {
  const client = (opts.makeClient ?? createAnthropicDraftClient)({ apiKey });
  return designGeneratorFromClient(client, opts.config ?? DESIGN_AI_CONFIG, opts.now ?? Date.now);
}
