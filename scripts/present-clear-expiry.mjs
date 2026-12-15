#!/usr/bin/env node
// ライブ提案の既存 run を「期限なし」にする（一度きり。0.68.0 ユーザー判断 2026-12-15: 期限なし・削除ボタンで削除）。
// run と、その下のすべての文書（presentParts / presentVariants / presentBlobs / presentReservations）から expireAt を消す。
// 消えるのは expireAt だけ（ほかの項目は変えない）。TTL policy は expireAt の無い文書を消さない。
//
//   node scripts/present-clear-expiry.mjs --project <projectId>                    … 見るだけ（dry-run。何も書かない）
//   node scripts/present-clear-expiry.mjs --project <projectId> --apply            … 書く
//   node scripts/present-clear-expiry.mjs --project <projectId> --uid <uid> [--apply]  … その uid の run だけ
//
// - --project は必須（既定のプロジェクトを使わない。この PC の gcloud 既定は本番）。--apply が無ければ読み取りだけ
// - 先に functions を PRESENT_RUN_TTL_HOURS=none で再 deploy し、**その直後に** --apply する（deploy 前は新しい run に期限が付く。
//   deploy 後も startPresentRun の掃除（sweep）は期限切れの run を消すので、間が空くとその間に期限が来た run は失われる）。期限が過ぎても TTL の削除は遅れる（最大 24 時間前後）ので、その間なら救える
// - 何度流しても同じ結果（expireAt を消すだけ）。認証は ADC（gcloud auth application-default login）か GOOGLE_APPLICATION_CREDENTIALS
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIELD = 'expireAt';
const RUNS = 'presentRuns';

export function parseArgs(argv) {
  const out = { project: null, uid: null, apply: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') out.apply = true;
    else if (a === '--project') out.project = argv[++i] ?? null;
    else if (a === '--uid') out.uid = argv[++i] ?? null;
    else throw new Error(`知らない引数: ${a}`);
  }
  if (!out.project || out.project.startsWith('--')) throw new Error('--project <projectId> が必要です（既定のプロジェクトには書かない）');
  if (out.uid !== null && (out.uid === '' || out.uid.startsWith('--'))) throw new Error('--uid の値が不正です');
  return out;
}

/** run 以下のすべての文書の参照（再帰） */
async function* subtree(ref) {
  for (const col of await ref.listCollections()) {
    for (const d of await col.listDocuments()) {
      yield d;
      yield* subtree(d);
    }
  }
}

export async function run(argv) {
  const args = parseArgs(argv);
  const require = createRequire(join(root, 'functions', 'package.json'));
  const { initializeApp } = require('firebase-admin/app');
  const { getFirestore, FieldValue } = require('firebase-admin/firestore');
  initializeApp({ projectId: args.project });
  const db = getFirestore();
  console.log(`[present-clear-expiry] project=${args.project} uid=${args.uid ?? '(すべて)'} mode=${args.apply ? 'APPLY（書く）' : 'dry-run（読むだけ）'}`);

  // expireAt の有る run（期限切れでまだ消えていないものも含む）。by との複合 index は要らないよう、uid は手元で絞る
  const runs = await db.collection(RUNS).orderBy(FIELD).get();
  const targets = runs.docs.filter((d) => args.uid === null || d.get('by') === args.uid);
  console.log(`run: expireAt あり ${runs.size} 件 / 対象 ${targets.length} 件`);

  const writer = args.apply ? db.bulkWriter() : null;
  let docs = 0;
  let failed = 0;
  if (writer) writer.onWriteError((e) => { failed++; console.error(`失敗 ${e.documentRef.path}: ${e.message}`); return false; });
  for (const d of targets) {
    // レビュー Minor1: 先に run から消す（worker は子を書くとき run の expireAt を写すため、run を先に消せば後から書かれる子に期限が付かない）
    if (args.apply) {
      try { await d.ref.update({ [FIELD]: FieldValue.delete() }); } catch (e) { failed++; console.error(`失敗 ${d.ref.path}: ${e.message}`); continue; }
    }
    const paths = [];
    for await (const c of subtree(d.ref)) paths.push(c);
    docs += paths.length + 1;
    const exp = d.get(FIELD);
    console.log(`  ${d.id} 作成 ${d.get('createdAt') ?? '?'} 期限 ${exp?.toDate ? exp.toDate().toISOString() : exp} 文書 ${paths.length + 1} 件`);
    if (writer) for (const ref of paths) void writer.update(ref, { [FIELD]: FieldValue.delete() }).catch(() => undefined);
  }
  if (writer) await writer.close();
  console.log(args.apply ? `完了: 文書 ${docs} 件から ${FIELD} を消しました（失敗 ${failed} 件）` : `dry-run: 文書 ${docs} 件から ${FIELD} を消す予定（--apply で実行）`);
  if (failed) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(process.argv.slice(2)).catch((e) => { console.error(e.message ?? e); process.exitCode = 1; });
}
