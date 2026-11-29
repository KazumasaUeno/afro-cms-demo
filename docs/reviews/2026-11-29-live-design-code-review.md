# コードレビュー: live のデザイン（feat/live-design @5d162c1 と origin/main の差分）

code-reviewer、2026-11-29。保存は lead-architect。**判定: Approve with comments（Blocker 0 / Major 0）**

- 差分は 119 ファイル・約 +13.9k 行。単位ごとに 37 コミットへ分かれているので分割は求めない。**マージ時に squash しない**ことを条件にする
- 共通の deploy 検査（`scripts/deploy-firebase.mjs` の checkAiLegalClearance が全プロジェクトで design の検査も呼ぶ。eaa4ca8）と `functions/.env.afro-cms-4a6ff`（フラグのみ）は platform-engineer の確認へ

## 確認した事実 [FACT]
- callable の TX（save.ts:254-276・submit.ts:64-144・transition.ts:110-175）: 認可・状態・editSeq・revision は TX 内の snapshot で判定。読み取りは書き込みより前。submit の再送は作り直したハッシュ・版・要約・記録（actorUid・copySource）が全一致のときだけ成功。transition の重複は記録と遷移後の要約の両方を照合。E-6 は transition.ts:143-145、contentHash の 3 者一致は :149
- 配線: functions/src/index.ts:250-256 で export。3 画面は LiveApp.tsx に登録。ログアウトの flushDesignSaves は LiveShell.tsx
- 共有: functions/src/ai/shared は gen-ai-shared.mjs が生成し test-functions.mjs:53 が古いと失敗。designs.ts・designRequirements.ts・validation.ts は re-export だけ
- demo: designDemoSame の BASELINE は ed61456 から不変（git log）
- テストの中身: design-*.test.mjs は書き込み・拒否・ログを確認。liveDesign.test.mjs:207-241 は応答消失の書き直し（基準 5→5→6）を実際に動かす

## Minor
1. repositories.tsx:963-967 `registerDesignEditorFlush` は呼び出し 0 件（designEditorFlushers は常に空。1013・1063・1087 の forEach は無意味）→ 消すか理由をコメント
2. design.ts:341-351 PRECONDITION_TEXT に `answers-missing`・`revision-limit`（common.ts:23-25）・`copy-exists`・`confirm-replace-required`（designRequest.ts:55-57）が無く汎用文になる
3. repositories.tsx:1023-1031 取り下げ・やり直しが確認直後の要約の revision で送る（画面で見ていた revision ではない）→ 見ていない新しい版を取り下げうる。応答消失後の押し直しはクライアントで失敗しサーバーの重複処理に届かない → 承認（:1039 の replay）と同じ形に
4. submit.ts:117-127 再送の判定で版を今の記録から作り直して比べるため、依頼後にサイト名・色が変わってから押し直すと `state` で失敗。記録の contentHash と要約・版の一致だけで判定できる。同じ理由で再送でも job-running（:75）・ai-copy-stale（:112）を先に判定してしまう
5. liveDesignUi.ts:179-202 と functions/src/design/version.ts:193-217 の版の組み立てが 2 か所（1.11）。accent の扱い（`accent || null` と `typeof === 'string'`）とヒアリングの入力元（requirements.useCurrent と承認記録の写し apr.answers）が違う → 共有の純関数 1 つか、突き合わせテスト
6. designRules.ts:227-229 と designAnswers.ts:30-32 で長さの数え方が違う（UTF-16・longtext 4 文字以上 と コードポイント・1 文字以上）→ 保存できるのに未回答と数えられる値がある。そろえる
7. save.ts:262 文書があり editSeq が無いと永久に conflict → `typeof === 'number' ? … : 0`（designTask.ts:229 と同じ）

## Nit
- liveDesignUi.ts:235 予備の ID が代理承認でも `-approve`（実 ID は `-proxyApprove`。サーバーが常に approvalId を書くので実害なし）
- portalSteps.ts・BuildFlowNavView の designAvailable は本番では常に true（テスト専用。後で整理）
- model.ts の SITEMAP_STAGE.approved は到達しない分岐
- サイトマップの承認状態の読み元が画面で違う（Studio は q.sitemap、Requirements は doc.sitemap）

## 未検証
- テストは再実行していない（件数は親の報告: unit 375・functions 480・rules 1287）。Lint・`git diff --check` は未実施。エミュレータの通し操作は範囲外（QA）
- 範囲外: Rules の判定・authz の妥当性（別監査）、worker の課金・quota の正しさは深く読んでいない
