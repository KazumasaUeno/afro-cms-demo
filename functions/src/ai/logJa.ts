/**
 * ローカル（エミュレータ）で流れるログを日本語の 1 行にする。本番（Cloud Logging）は今までどおり JSON（監視・集計が英語の名前を読むため）。
 * - 出すのはログに元々ある項目だけ（種別・状態・件数・円・時間・ID の先頭）。新しい情報は足さない
 * - 知らない名前は「名前 ＋ 主な項目」をそのまま出す（落とさない）
 */
type F = Record<string, unknown>;

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown) => (typeof v === 'string' ? v : null);
const sec = (f: F) => {
  const ms = num(f.durationMs) ?? num(f.ms);
  return ms === null ? '' : `（${(ms / 1000).toFixed(1)}秒）`;
};
const run = (f: F) => (str(f.runId) ? `[${str(f.runId)!.slice(0, 7)}]` : '');
/** taskKey present:<run>:v1:0 / m0 → 案2・スマホ */
const variant = (f: F) => {
  const i = num(f.index);
  if (i !== null) return `案${i + 1}${f.mobile ? '（スマホ）' : ''}`;
  const m = /:(v|m)(\d+):/.exec(str(f.taskKey) ?? str(f.callKey)?.replace(/_/g, ':') ?? '');
  return m ? `案${Number(m[2]) + 1}${m[1] === 'm' ? '（スマホ）' : ''}` : '';
};
const okNg = (f: F) => (f.ok === true ? '成功' : f.ok === false ? `失敗${str(f.code) ? `（${str(f.code)}）` : ''}` : '');

const CALL_JA: Record<string, string> = {
  brief: '要件整理', check: '文章の確認', image: '画像生成', art: '飾り', stitch: 'デザイン生成', 'gemini-review': '違和感チェック', review: '違和感チェック',
};
/** callKey の末尾（..._v1_0_image-2 → 画像生成2） */
const callOf = (f: F) => {
  const k = str(f.callKey) ?? '';
  const m = /_(claude-[a-z]+|gemini-[a-z]+|stitch-\d+|image-\d+|[a-z]+)$/.exec(k);
  if (!m) return '';
  const name = m[1];
  if (/^image-\d+$/.test(name)) return `画像生成${name.slice(6)}`;
  if (/^stitch-\d+$/.test(name)) return 'デザイン生成';
  if (name === 'gemini-review') return '違和感チェック';
  if (name.startsWith('claude-')) return CALL_JA[name.slice(7)] ?? name;
  return CALL_JA[name] ?? name;
};
const yen = (v: unknown) => (num(v) === null ? '' : `${num(v)}円`);

const FORMAT: Record<string, (f: F) => string> = {
  'present.start': (f) => `${run(f)} ライブ提案を開始`,
  'present.site': (f) => `${run(f)} 今のページを読み込み ${str(f.status) ?? ''}${sec(f)}`,
  'present.task.enqueued': (f) => `${run(f)} 作業を予約 ${str(f.kind) ?? ''} ${variant(f)}`,
  'present.task.done': (f) => `${run(f)} ${variant(f) || (str(f.kind) === 'brief' ? '要件整理' : str(f.kind)) || ''} 完了${sec(f)}`,
  'present.task.skip': (f) => `${run(f)} 作業を飛ばした ${variant(f)}（${str(f.reason) ?? str(f.code) ?? ''}）`,
  'present.task.error': (f) => `${run(f)} 作業でエラー ${variant(f)}（${str(f.errorCode) ?? str(f.code) ?? ''}）`,
  'present.ai.claude': (f) => `${run(f)} ${variant(f)} Claude ${CALL_JA[str(f.call) ?? ''] ?? str(f.call) ?? ''} ${okNg(f)}${sec(f)}`,
  'present.ai.stitch': (f) => `${run(f)} ${variant(f)} デザイン生成 ${okNg(f)}${sec(f)}`,
  'present.ai.image': (f) => `${run(f)} ${variant(f)} 画像生成（${str(f.kind) === 'bg' ? '背景' : str(f.kind) === 'photo' ? 'イメージ写真' : '挿絵'}） ${okNg(f)}${sec(f)}`,
  'present.ai.art': (f) => `${run(f)} ${variant(f)} 飾り ${okNg(f)}${sec(f)}`,
  'present.art': (f) => `${run(f)} ${variant(f)} 画像を配置: 国旗${num(f.flags) ?? 0}・挿絵${num(f.art) ?? 0}・背景${num(f.bg) ?? 0}${num(f.photo) ? `・イメージ写真${num(f.photo)}` : ''}${num(f.failed) ? `・失敗${num(f.failed)}` : ''}${num(f.custom) ? `（枠ごとの指示文${num(f.custom)}枚）` : ''}${num(f.hiddenEmpty) ? `・空き枠を隠した${num(f.hiddenEmpty)}` : ''}${sec(f)}`,
  'present.review': (f) =>
    str(f.status) === 'ok'
      ? `${run(f)} ${variant(f)} 違和感チェック: ${num(f.slots) ?? 0}枠を確認・差し替え${num(f.swapped) ?? 0}・外した${num(f.removed) ?? 0}${num(f.refilled) ? `（今の写真を入れ直し${num(f.refilled)}）` : ""}${sec(f)}`
      : `${run(f)} ${variant(f)} 違和感チェックできず（${str(f.code) ?? str(f.status) ?? ''}${str(f.finish) ? `・${str(f.finish)}` : ''}）→ チェック前のまま${sec(f)}`,
  'present.after': (f) => `${run(f)} ${variant(f)} 仕上げ（After）${str(f.status) ?? ''}${str(f.code) ? `（${str(f.code)}）` : ''}`,
  'present.ledger': (f) => `${run(f)} ${variant(f)} 費用 ${callOf(f)}: ${str(f.op) === 'settle' ? '精算' : str(f.op) === 'chargeWorst' ? '上限額で計上' : str(f.op) === 'release' ? '取り消し' : str(f.op) ?? ''} ${yen(f.jpy)}（予約 ${yen(f.worstJpy)}）`,
  'present.ledger.reserved': (f) => `${run(f)} ${variant(f)} 費用 ${callOf(f)}: 予約 ${yen(f.worstJpy)}`,
  'present.ledger.refused': (f) => `${run(f)} ${variant(f)} 費用 ${callOf(f)}: 上限のため予約できず（${str(f.code) ?? ''}）`,
  'present.ledger.reused': (f) => `${run(f)} ${variant(f)} 費用 ${callOf(f)}: 予約済みを再利用`,
  'present.ledger.chargeOpen': (f) => `${run(f)} 費用: 残っていた予約 ${num(f.charged) ?? 0}件を計上`,
  'present claude ok': (f) => `Claude ${CALL_JA[str(f.call) ?? ''] ?? str(f.call) ?? ''} 応答 入力${num(f.inputTokens) ?? '-'}・出力${num(f.outputTokens) ?? '-'}トークン${sec(f)}`,
  'present claude failed': (f) => `Claude ${CALL_JA[str(f.call) ?? ''] ?? str(f.call) ?? ''} 失敗（${str(f.code) ?? str(f.errorCode) ?? ''}）${sec(f)}`,
  'present stitch ok': (f) => `${variant(f)} デザイン生成（${str(f.provider) ?? ''}） 応答 HTML ${Math.round((num(f.htmlBytes) ?? 0) / 1024)}KB${num(f.outputTokens) !== null ? `・入力${num(f.promptTokens) ?? 0}・出力${num(f.outputTokens)}トークン・実費の見積り${num(f.estimatedJpy) ?? 0}円` : ''}${sec(f)}`,
  'present stitch failed': (f) => `${variant(f)} デザイン生成（${str(f.provider) ?? ''}） 失敗（${str(f.code) ?? ''}${num(f.httpStatus) ? `・HTTP ${num(f.httpStatus)}${num(f.httpStatus) === 429 ? '＝利用上限' : ''}` : ''}）${sec(f)}`,
  'present.provider': (f) => `デザインの AI: ${str(f.provider) ?? ''}`,
  'present render failed': (f) => `${run(f)} ${variant(f)} 描画に失敗（${str(f.code) ?? ''}）`,
  'present.retry': (f) => `${run(f)} やり直し ${str(f.stage) ?? ''}`,
  'present.delete': (f) => `${run(f)} 提案を削除`,
  'present.photo': (f) => `${run(f)} 写真 ${str(f.op) ?? ''}`,
};

const SKIP = new Set(['event', 'severity', 'message', 'runId', 'taskKey', 'callKey', 'monthKey']);

/** 1 行の日本語（知らない名前は名前と主な項目） */
export function jaLogLine(level: 'info' | 'warn' | 'error', msg: string, fields: F): string {
  const mark = level === 'error' ? '✖' : level === 'warn' ? '⚠' : '・';
  const fmt = FORMAT[msg];
  if (fmt) return `${mark} ${fmt(fields).replace(/\s+/g, ' ').trim()}`;
  const rest = Object.entries(fields)
    .filter(([k, v]) => !SKIP.has(k) && v !== null && v !== undefined && typeof v !== 'object')
    .slice(0, 8)
    .map(([k, v]) => `${k}=${String(v).slice(0, 40)}`)
    .join(' ');
  return `${mark} ${run(fields)} ${msg} ${rest}`.replace(/\s+/g, ' ').trim();
}

/** エミュレータで、日本語にする設定のとき（PRESENT_LOG_FORMAT=json で今までの JSON に戻せる） */
export function useJaLog(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.FUNCTIONS_EMULATOR === 'true' && env.PRESENT_LOG_FORMAT !== 'json';
}
