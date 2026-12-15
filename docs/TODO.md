
- [x] **U-R0 後、下書き・調整中で approvedRevision が社内確認用の版を指すとき、お客様の承認画面は「何も無い」、preview は「見つからない」になる**（以前は「社内で確認中」）。design.ts:196 designVersionDeniedView の対象を requested/approved 以外にも広げるか判断（ui-ux-designer / frontend） → 12-15 improve/non-present-1215: 下書きも「社内で確認中」に（designVersionDeniedView に draft を追加）
- [x] **品質チェックの代理の印（12-14）: お客様本人が完了したとき、承認記録に代理の印の件数が残らない**（CR Minor。proxy は hash に入らない。transition.ts の complete の record）: 監査用に `proxyClientCount` を記録へ足すか判断する（backend-engineer） → 12-15 improve/non-present-1215: 完了の承認記録に proxyClientCount（1 件以上のときだけ）
- [ ] **代理の印をお客様本人の印に付け直すには一度外す必要がある**（core.ts の applyOps。テストで固定）: 本人が付けたら代理の印を本人の印に置き換える仕様にするか、ユーザーに確認する（product-manager）
- [x] **スタジオの手直し（STUDIO_HTML_IO。0.65.0）: HTML のドラッグ＆ドロップ取り込みは未実装**（ファイル選択と貼り付けだけ）。必要になったら取り込みダイアログへ足す（frontend-engineer） → 12-15 improve/non-present-1215: 取り込みダイアログに追加（1 ファイルだけ。検査はファイル選択と同じ）
- [ ] **【STUDIO_HTML_IO=on の前に必須】SO-SEC-HIO-19 の警報（`design.refine` の `unsafe-html` が 1 日 50 件超で WARN）をログベースで設定する**（担当: platform-engineer。未設定のまま on にしない。SECURITY.md「出す前の必須」・THREAT HIO-T-15・REQ §11。設定したら SECURITY.md に設定日・警報名を記録）
- [ ] **スタジオの手直しの画面（U9〜U12）は実ブラウザで確認していない**（単体テスト・型・ビルドのみ）。internal へ出す前に Playwright の Focused で取り込み・戻す・再承認・お客様の承認画面を一巡する（qa-engineer）
- [ ] **スタジオの手直し: `LiveDesignPreviewPage` の AI 版（再承認の版のプレビュー）は対象外のまま**（承認画面と全画面プレビューの手直し版の見せ方は U11 の範囲だけ）。必要なら別単位で扱う（ui-ux-designer / frontend）
- [x] 手直し（HTML IO）E2E の軽微 3 点（12-15 QA）: 代理承認後も履歴に「承認のまま（第 0 版）」等が残る（系列を新しい承認版へ寄せる表示）／承認の履歴で手直しの依頼が「トップデザインの承認を依頼」と出る／デモの文言「お客様のポータルに…出ています」（デモは保存しない） → 12-15 improve/non-present-1215: 3 点とも対応（履歴は「最初の承認版」＋「今の承認版」の印、承認の履歴は「デザインの変更の確認を依頼」等、デモは「保存していません」）
- [x] live リリース画面（0.65.1）を demo の ReleasePage と揃える: ReleaseLiveView は複製（共通部品に寄せる）・納品予定日の行と SitePreviewButton・段階前の説明文が demo と違う／release.ts の siteLaunchedAt・releaseDate は判定に未使用（12-15 CR Minor） → 12-15 improve/non-present-1215: 共通部品 ReleaseView に統一（ReleaseLiveView は削除）。納品予定日の行・段階前の説明文も demo と同じ。release.ts の未使用の入力は削除。SitePreviewButton は demo 専用のまま（live は「制作中のサイト」の URL を出す）

## 0.67.0（Gemini 出口）の残り

- [ ] **Gemini の精算を実費にする**（今は予約額＝最悪値 ¥29/案で精算。実費は約 ¥10〜15）。台帳（presentReservations）に精算の口を足して、ログの usageMetadata の見積りで戻す。担当: backend-engineer ＋ data-backend-architect（台帳の変更）
- [ ] **法務の記録に行「AI-SCOPE: present-gemini」が無い**: ユーザーの承認後に docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md へ書く。それまで provider=gemini のデプロイは関門が止める
- [ ] Cloud Functions 第 2 世代（Linux）での Chromium の起動・日本語フォント（Noto Sans JP の Google Fonts 読み込み）・コールドスタートの実機確認

## 0.66.0 の残り（2026-12-15 コードレビュー Minor）

- task.ts:466-469: brief が both 以外のとき m{i} を消すため、次の both で attempt 0 が再利用される（今は到達しない）。消さずに failed の墓標にする
- task.ts:473: スマホ案の lease が brief 時刻起点。同時 2 run（12 タスク）で着手前に lease が切れ「作り直し」を促しうる
- tests/functions/present-ai.test.mjs: 'BRF は変えない'・'ART は変えない' の文言を版上げに合わせて直す
- 実ブラウザ（Safari 含む）での写真の縮小・PDF の向き混在、本物の Stitch のスマホ版の出来は未確認
