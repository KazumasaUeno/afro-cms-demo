# PLAN 0.66.0 ライブ提案: device=both で PC＋スマホのデザインを作る（バックエンド）

状態: バックエンド実装済み（2026-12-15・未レビュー・未デプロイ）。画面側は別担当（src/features 配下）。
**デプロイ順の注意**: 画面の watchVariants（presentApi.ts）はコレクションを丸ごと読むため、m{i} を除く修正（presentVariantDocKind）より先にバックエンドを出さない。

## 目的
ヒアリング d5 が「両方（both）」のとき、PC 3 案に加えてスマホ 3 案を Stitch で作る。

## 設計（lead 承認済み）
1. 別ドキュメント `presentVariants/m{i}`（PresentMobileDoc: by, expireAt, index, status queued|generating|ready|failed,
   attempt, errorCode, execToken, leaseUntil, html, afterHtml, screenshot{mime,bytes,chunks}）。画像は `presentBlobs/m{i}-{n}`。
   Contract: presentMobilePath / presentMobileBlobPath / presentMobileTaskKey `present:{runId}:m{i}:{attempt}` / payload kind 'mobile' /
   presentWantsMobile(brief) = device==='both'。
2. runMobile タスクは runVariant と同じ形（claim・execToken・lease は PRESENT_LEASE_MS.variant）。Stitch 入力の組み立てと
   予約→精算ループは共通化（PC の挙動は不変）。StitchInput.deviceType（任意）で MOBILE を指定。Claude チェックはしない。
   claim 時に run が失敗・期限切れなら Stitch を呼ばずに m を failed にする。
3. run の ready 判定は PC 3 案のみ（finalizePatch は不変）。runBrief: both なら m0..m2 を queued で作り 3 件 enqueue、
   それ以外は古い m を消す。expireStale は lease 切れの m も失効させ予約を charge。retry('variants') は失敗した m も
   attempt+1 で再投入。run を generating に戻すのは PC 案を再投入したときだけ（スマホのみの再試行は run=ready のまま動く）。
4. 費用: runJpy 1000 → 2000（ユーザー承認: both は Stitch が約 2 倍）。monthJpy / stitchMonthUnits は不変。
   Worker maxInstances 4 → 6。
5. mock: createMockStitch は MOBILE で縦長 PNG、fail.stitchMobile で失敗させられる。

## 変更しない部分
- ヒアリング質問・designPick・プロンプト本文・Rules（ownerFields を持つので既存の汎用ルールで足りる）・削除処理（recursiveDelete）。
- PC 案の生成・Claude チェック・run の完了判定。

## 実装メモ（バックエンド）
- runVariant を PC 案・スマホ案の共通の道にした（kind で分岐: 実行権・書き込み先・画像の塊・Claude チェックの有無）。PC 案の挙動は不変。
- スマホ案の実行権 mobileClaimOf: run が generating / ready・stage variants・brief が both なら取る。run が failed 等なら Stitch を呼ばずに failed（run の errorCode を写す）。
- After のログは スマホ案だけ mobile: true。retry の戻り値に mobiles（任意）。
- 検証: test:unit 1538/1538・test:functions 1278/1278（新規 present-mobile 8 件＋present-ai 1 件）・typecheck・build。
