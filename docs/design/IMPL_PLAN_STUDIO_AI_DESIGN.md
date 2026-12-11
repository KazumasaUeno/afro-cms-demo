# 実装計画: デザインスタジオのページごと AI 3 案（段階 1）

- Status: **PLAN REVIEW 待ち**（作成 2026-12-11 lead-architect。実装者は自分で承認しない）
- 正本: 決定 `PLAN_STUDIO_AI_DESIGN.md` §4.1・§4.2 ／ 要件 `REQ_STUDIO_AI_DESIGN.md`（AC-01..50）／ 影響 `IMPACT_STUDIO_AI_DESIGN.md` ／ データ `DATA_STUDIO_AI_DESIGN.md` ／ 脅威 `THREAT_STUDIO_AI_DESIGN.md`（T-01..16・TEST-01..16）／ 法務 `docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md` §3（AI-SCOPE: design-studio。追記済み）
- 規模: XL。base: origin/main e8d7572。branch: feat/studio-ai-design

## 1. lead-architect の裁定（文書間の食い違い）

| # | 食い違い | 裁定 |
|---|---|---|
| L-1 | DATA は `generationAllowed('internal')` を使う／THREAT T-01 は「internal＝合成データだけ」の意味なので不可 | **新しいフラグ `STUDIO_AI_MODE`（off/internal）と `STUDIO_AI_PROJECT_ALLOWLIST`**。判定は admin（token）＋ assertActiveAccount ＋ 許可リスト。worker でも再判定。`on` は段階 1 では関門で拒否 |
| L-2 | REQ §4・AC は担当開発者も生成可／ユーザー決定は管理者だけ | **管理者だけ**。REQ の該当 AC（§4・C-01）と AC-25/26/28/29/49（月上限・内枠・保持日数）は DATA D-5 のとおり RA が直す（実装前） |
| L-3 | 保存は sanitizeStitchHtml の出力か | **buildAfterHtml 相当の出力だけ保存**し、書く前に unsafeAfterHtml で再検査（T-08）。`<a href>` は `#` へ。表示は LiveFrame kind="after" だけ |
| L-4 | sweep を日次ジョブに相乗りか別ジョブか（D-3） | **相乗り**（新しい Scheduler を作らない。運用費を増やさない） |
| L-5 | サイト本文（parts）を担当開発者が読めるか（D-4） | **admin だけ**（T-04 と同じ） |
| L-6 | 削除の関門（T-13・DATA） | ページ削除・案件一括削除（`purgeStudioAiProject`）を段階 1 に入れる。関門は保持日数ではなく削除の配線を見る |

## 2. 作業の単位（順番どおり。各単位は単独でテストが緑・コミット）

| U | 中身 | 主なファイル | 先に書くテスト |
|---|---|---|---|
| U0 | **present の費用帳簿の注入化（挙動を変えない）**。cost.ts に book（パス・上限）を注入、PRESENT_BOOK は同じ値。present から移す純関数は再 export を残す | functions/src/present/cost.ts ほか | present の既存 16 本＋unit を**変えずに**全件 pass |
| U1 | 共通の純関数: pageKey 検査・nodeHash・印の既定（kind）・3 案の方向の固定（minimal/creative/premium→色・書体） | src/shared/ai/studioAi*.ts（gen-ai-shared で functions へ） | unit（境界・旧データに印なし） |
| U2 | Rules・Index（studioAi* は client 拒否・書き込み false・studioUsage は admin だけ）・collectionGroup override | firestore.rules・firestore.indexes.json | rules テスト（T-04 の表を全部） |
| U3 | callable: getStudioAiStatus・saveStudioAiTargets（admin＋社内の担当開発者。partner 拒否）・startStudioAiRun（L-1）・deleteStudioAiPage・resetStudioAiStyle・purgeStudioAiProject | functions/src/studioAi/* | functions テスト（T-01・T-02・T-03・T-10・T-13。拒否時は外部呼び出し 0 回を spy で） |
| U4 | worker studioAiTask（新しい Cloud Tasks キュー・concurrency 1・max 3・retry なし・720s）: 本文取得（同一 origin・本文だけ・T-05）→ 伏せ字の 1 箇所（T-07）→ Claude ブリーフ（スキーマ検査・T-06）→ Stitch 3 回（1 回 ¥1,000 の予約・Stitch 共有 300 の合計で判定）→ buildAfterHtml → 再検査 → a/b スロットへ書く。lease と sweep（日次ジョブに 1 段） | functions/src/studioAi/task.ts ほか | functions テスト（モックの Stitch/Claude。部分成功・失敗・期限切れ・二重押し・古い runSeq の破棄） |
| U5 | 関門: checkDesignStudioGuard（mode の値・on 拒否・internal は AI-SCOPE: design-studio・許可リスト・費用 params・Secret・削除の配線） | scripts/deploy-firebase.mjs | deploy テスト（各欠けで止まる） |
| U6 | 画面: サイトマップの編集画面にページごとの「デザインを作る」（A1・承認の外。既定は kind から）／スタジオにページ選択・「AI でこのページの 3 案を作る」（admin だけ）・状態（実行中・失敗・古い）・3 案を LiveFrame で表示・AI 案が無いページは今のテンプレ | src/live/pages/LiveDesignStudioPage.tsx・サイトマップ編集・src/live/repositories | unit＋エミュレータでの画面確認 |
| U7 | 監視: ai.stitch.ceiling 50/80/100% の warn・日次の ai.stitch.monthly・ログはコードだけ（T-12） | functions | ログの canary テスト |

## 3. 変更しない部分

- サイトマップの文書・版・contentHash・検証（A1 なので触らない）。お客様ポータル・承認・版の形・メモ・ピンの鍵（案 id は minimal/creative/premium のまま）
- ライブ提案の挙動・上限・テスト（U0 は値を変えない注入だけ）
- AI_DESIGN_MODE（文言の AI）と既存の関門 checkAiDesignLegalClearance

- **例外（実質の変化）**: present のコードは変えないが、スタジオも Stitch の月 300 回（presentUsage/{m}.stitchUnits）を使うので、**present が月の上限に早く届く**。ユーザー決定 §4.2（スタジオの内枠なし・共有）による。デモ前にユーザーへ残りを伝える（§7.1）

## 4. 本番への出し方（ユーザーの GO を別に取る）

1. U0 だけ先に Functions（present の動作確認）
2. Rules＋Index → Functions（STUDIO_AI_MODE=off）→ Hosting
3. 新しいキュー・SA の enqueue 権限（platform。D-7）
4. STUDIO_AI_MODE=internal・許可リスト＝アイグランの pid
- 戻し: STUDIO_AI_MODE=off で再デプロイ（データは残る）。Hosting は前の版へ clone。U0 の不具合は U0 のコミットを revert → Functions 再デプロイ
- **Stitch・Anthropic へ送った内容は取り戻せない**（Stitch 側のプロジェクトは削除できない）

## 5. 未確定（実装中に測る／確認する）

- D-1: 本番の presentUsage/202612.stitchUnits の読み取り（**本番の読み取り。ユーザー確認が要る**）→ デモで作れるページ数
- D-2: 1 回 ¥1,000 で Stitch の待ち合わせ（poll）が単位を食い、3 案が揃わない可能性。エミュレータでは測れない → 本番で 1 ページ目を作ったときに測る
- D-6 worker のメモリ・D-8 作り直しの閾値
- ピンの枝（origin/feat/design-pins、未マージ）と firestore.rules・functions/src/index.ts・LiveDesignStudioPage.tsx が衝突する。**ピンが先に main へ入れば rebase、入らなければこちらが先**（ピンの作業は別セッション。こちらから触らない）

## 6. 12-15 の見込み（lead-architect）

U0〜U7 の実装・テストに 2〜3 日、レビュー（QA・CR・security・別系統）と修正に 1 日、本番反映に半日。**12-15（火）の朝までに本番で AI 案を出すのは困難**。12-15 は今のテンプレ＋ライブ提案の AI 案で見せ、プレゼン本番（12-17 か 12-24）を目標にするのが現実的。

## 7. Plan Review 1 回目（code-reviewer: APPROVE WITH CONDITIONS）への修正（2026-12-11）

| 指摘 | 修正 |
|---|---|
| H1 T-10 | U3 startStudioAiRun に **管理者 uid ごと 1 時間 10 回**（取得・送信の前に数える。C-10b）と **案件ごと同時 1 ページ**（studioAi/lock。C-10c）。キューは **concurrency 3**（DATA §16 に合わせる。案件ごとの直列は lock が担う）。U7 に **日次の円の合計が ¥5,000 を超えたら ERROR ログ＋アラート**（止めない。C-10e。値は lead 決定・ユーザーの「上限なし」と矛盾しない通知だけ）。TEST-10 の行を U3/U4/U7 へ |
| H2 T-08/T-09 | U4 に TEST-08（敵対的な Stitch HTML の fixture → 保存物に script・on*・外部 URL が無い・unsafeAfterHtml で拒否）、U6 に sandbox="" と PRESENT_AFTER_CSP の固定テスト。U1 に TEST-09（保存形の検査関数 C-09a。段階 2 で版へ写すときに使う）と FRAME_SANDBOX・PDF の sandbox 値の固定（C-09c）。U4 に TEST-01「実行中に管理者が無効化 → 何も書かない」 |
| H3 A1 の印 | U6: 印は**サイトマップが承認でロックされていても操作できる**別の部品。書き込みは **saveStudioAiTargets だけ**。setSitemap・sitemapSig・saveSitemapEdits を**通さない**。回帰テスト: 印の切り替えの前後でサイトマップの internal・版・contentHash が同じ、sitemapDemoSame・liveSitemapUi が緑 |
| M1 共有の上限 | §3 に追記: present のコードは変えないが、**スタジオの使用で present が月 300 の上限に早く届く**（実質の挙動の変化。ユーザー決定 §4.2「スタジオの内枠なし・共有」）。テスト: スタジオ使用後に present の予約が cap-stitch-month で拒否される |
| M2 SSRF | U4: fetchFollow はリダイレクト先のホストを比べない（functions/src/ai/site/fetch.ts:145-152）→ スタジオ側で各ホップを同一 origin に限定（C-05d） |
| M3 Secret | U4/U5: Stitch・Anthropic の Secret は worker（afro-cms-ai-worker）だけ。callable には付けない。U5 の関門に Anthropic Secret も（C-14b）。SECRETS_INVENTORY に行 |
| M4 demo | demo では印と AI の区画を**出さない**（DemoStore に足さない）。designDemoSame・sitemapDemoSame を緑のまま |
| M5 名前 | **`STUDIO_AI_MODE`・`STUDIO_AI_PROJECT_ALLOWLIST` に統一**（DATA §15 も直す）。U5 に DATA §12 ⑤（STUDIO_AI_PROJECT_COLLECTIONS の一致・DATA_RETENTION_DRAFT の STUDIO-AI-PURGE 行・sweep の段） |
| M6 戻し | §4 に「U0 のコミットを revert → Functions 再デプロイ」と「Stitch・Anthropic へ送った内容は取り戻せない」 |
| LOW | U1 の完了条件に `npm run ai:gen && npm run ai:check`（新しい src/shared/ai は @/・../ を import しない）。U6 に「Stitch 側のデータは消えない」の表示（C-13d） |
| L-1 の理由 | flags.ts:97-106 の internal は「合成データだけ」の意味。今回は実案件のデータを送るので別のフラグで区別する |

### 7.1 本番の使用量（2026-12-11 ユーザー許可の読み取り）[FACT: presentUsage/202612]

runs 22・spentJpy 7,674・stitchUnits 150/300。平均 ¥349・Stitch 6.8 回/回 [INFERENCE] → スタジオの 1 ページも同程度、共有の残り 150 回 ≒ 20 ページ。present の月 ¥10,000 の残りは ¥2,326（≒ 6 回）
