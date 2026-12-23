
- [ ] **U-R0 後、下書き・調整中で approvedRevision が社内確認用の版を指すとき、お客様の承認画面は「何も無い」、preview は「見つからない」になる**（以前は「社内で確認中」）。design.ts:196 designVersionDeniedView の対象を requested/approved 以外にも広げるか判断（ui-ux-designer / frontend）
- [ ] **品質チェックの代理の印（12-14）: お客様本人が完了したとき、承認記録に代理の印の件数が残らない**（CR Minor。proxy は hash に入らない。transition.ts の complete の record）: 監査用に `proxyClientCount` を記録へ足すか判断する（backend-engineer）
- [ ] **代理の印をお客様本人の印に付け直すには一度外す必要がある**（core.ts の applyOps。テストで固定）: 本人が付けたら代理の印を本人の印に置き換える仕様にするか、ユーザーに確認する（product-manager）
- [ ] **スタジオの手直し（STUDIO_HTML_IO。0.65.0）: HTML のドラッグ＆ドロップ取り込みは未実装**（ファイル選択と貼り付けだけ）。必要になったら取り込みダイアログへ足す（frontend-engineer）
- [ ] **【STUDIO_HTML_IO=on の前に必須】SO-SEC-HIO-19 の警報（`design.refine` の `unsafe-html` が 1 日 50 件超で WARN）をログベースで設定する**（担当: platform-engineer。未設定のまま on にしない。SECURITY.md「出す前の必須」・THREAT HIO-T-15・REQ §11。設定したら SECURITY.md に設定日・警報名を記録）
- [ ] **スタジオの手直しの画面（U9〜U12）は実ブラウザで確認していない**（単体テスト・型・ビルドのみ）。internal へ出す前に Playwright の Focused で取り込み・戻す・再承認・お客様の承認画面を一巡する（qa-engineer）
- [ ] **スタジオの手直し: `LiveDesignPreviewPage` の AI 版（再承認の版のプレビュー）は対象外のまま**（承認画面と全画面プレビューの手直し版の見せ方は U11 の範囲だけ）。必要なら別単位で扱う（ui-ux-designer / frontend）
- [ ] 手直し（HTML IO）E2E の軽微 3 点（12-15 QA）: 代理承認後も履歴に「承認のまま（第 0 版）」等が残る（系列を新しい承認版へ寄せる表示）／承認の履歴で手直しの依頼が「トップデザインの承認を依頼」と出る／デモの文言「お客様のポータルに…出ています」（デモは保存しない）
- [ ] live リリース画面（0.65.1）を demo の ReleasePage と揃える: ReleaseLiveView は複製（共通部品に寄せる）・納品予定日の行と SitePreviewButton・段階前の説明文が demo と違う／release.ts の siteLaunchedAt・releaseDate は判定に未使用（12-15 CR Minor）

- [ ] **アバターの枠が 5 秒で応えず srcdoc の After に戻ったとき、改善ポイントの番号が出ない**（2026-12-23 CR Minor。LiveSteps の inlineSel は avatarId があると null のまま。LiveFrame の fallback を親が知る手段が無い）。めったに起きないので記録のみ（frontend-engineer）

## 0.73.3（ログインしたままにする）の残り

- [x] 本体（hosting:app）の CSP に script-src を入れる → 2026-12-18 確認: すでに入っていた（index.html の CSP meta。vite.config.ts が build 時にインラインのハッシュつきで生成）。本番の HTML の script-src とインラインのハッシュが一致することを確認。ヘッダー（firebase.json）へ移すのは、ハッシュを build と二重管理になるため行わない

## 0.67.0（Gemini 出口）の残り

- [ ] **Gemini の精算を実費にする**（今は予約額＝最悪値 ¥29/案で精算。実費は約 ¥10〜15）。台帳（presentReservations）に精算の口を足して、ログの usageMetadata の見積りで戻す。担当: backend-engineer ＋ data-backend-architect（台帳の変更）
- [ ] **法務の記録に行「AI-SCOPE: present-gemini」が無い**: ユーザーの承認後に docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md へ書く。それまで provider=gemini のデプロイは関門が止める
- [ ] Cloud Functions 第 2 世代（Linux）での Chromium の起動・日本語フォント（Noto Sans JP の Google Fonts 読み込み）・コールドスタートの実機確認

## 0.70.0（image2html v0.3 の取り込み）の残り

- [ ] **作り直した写真・切り出し写真の保存先**: 今は HTML（≤300 KB。CSS の余白を引いた約 220 KB）に data URL で埋め込むため、AI の写真が多いと画質の段が下がる（1280px q78 → 360px q40）。presentParts に画像として保存し ID で参照する（afterHtml の印・画面 afterSrcDoc・PDF・スタジオの読み方が変わる。frontend-engineer と一緒に）
- [ ] **案3（リッチ）の忠実度**: thinkingLevel を medium にして画像との近さが上がるか実データで計測（IMAGE2HTML_THINKING_LEVELS）。時間（1 案 ≤150 秒の目標）も同時に見る
- [ ] **実費の確認**: 作り直し（gemini-3.1-flash-image）の単価と 2K の出力トークン数（予約は 2,520 トークンで保守的）。台帳は予約額で精算するので実費より多く出る（3 案で最大 約 ¥940）
- [ ] **今のサイトの画像の権利・利用許諾**（Gemini へ送る・提案に使う）: 法務確認（LEGAL REVIEW REQUIRED）
- [ ] サイトの画像の取り出しは案ごと（Before HTML を 3 案×最大 16 塊読む）。run 単位で 1 回にまとめる（読み取り回数だけの効果）
- [ ] サイト文章の操作ラベル除去は固定の語のリスト。取りこぼしは実データで見て足す
- [ ] 写真のヒアリング文言（freeDesignModel.ts photosHint「デザインAIへ画像を送り…」）は本番の provider=image2html 前提。gemini / stitch へ戻すなら文言も provider に合わせて戻す（画像は送られなくなる）
- [ ] 実サイト（リッチ案）でのスマホ案（device: mobile）の見え方は未検証

## 0.69.0（image2html）の残り

- [ ] **実費の確認**: 1 案の実費（画像モデル＋HTML 化）を Google Cloud の請求で確認する。プロトタイプの実測は約 ¥35/案だが公式の単価表は資料間で食い違う [UNKNOWN]（cost.ts の最悪値との差）。担当: platform-engineer
- [ ] **Cloud Functions 第 2 世代（Linux）での描画確認**: CSS アニメーション（animation-timeline: view() 等）を止めて描いたスクリーンショットが崩れないこと・日本語フォント。実機で 1 回通す（backend-engineer / qa-engineer）
- [ ] **エミュレータ試験**: loadPhotoImages（お客様の写真の読み出し）と、呼び出しごとの予約（reserveUnit 0/1 の settle）を Firestore エミュレータで通す。今は Stub のみ（backend-engineer）
- [ ] **Gemini 有料枠の保持・学習利用の規約（お客様の写真画像を送る）**: verifiedAt=未確認 [UNKNOWN]。公式の規約を確認して法務の記録 §1.3 に反映する（法務確認・ユーザー）
- [ ] 画像モデルの出力上限（maxOutputTokens）が画像モデルで使えるか未確認のため付けていない。最悪値は 4,000 トークンで予約（cost.ts）。実測後に見直す（backend-engineer）
- [ ] お客様の写真の読み出し（loadPhotoImages）は 1 案ごと（PC 3＋スマホ 3 で最大 6 回）。run 単位で 1 回にまとめる（backend-engineer。効果は読み取り回数だけ）
- [ ] sanitize.ts の TAG_RE は `<img/attr>`・引用符の直後の `/` 区切りを解析しない（素通り。CSP と unsafeAfterHtml で防御）。印だけは名前の置換で止めた。全体の解析の見直しは別単位（security-engineer）
- [ ] 画面（実ブラウザ）で img[data-i2h-crop] だけのページが iframe 表示になり CSS アニメーションが動くことの確認（frontend-engineer / qa-engineer）

## 0.66.0 の残り（2026-12-15 コードレビュー Minor）

- task.ts:466-469: brief が both 以外のとき m{i} を消すため、次の both で attempt 0 が再利用される（今は到達しない）。消さずに failed の墓標にする
- task.ts:473: スマホ案の lease が brief 時刻起点。同時 2 run（12 タスク）で着手前に lease が切れ「作り直し」を促しうる
- tests/functions/present-ai.test.mjs: 'BRF は変えない'・'ART は変えない' の文言を版上げに合わせて直す
- 実ブラウザ（Safari 含む）での写真の縮小・PDF の向き混在、本物の Stitch のスマホ版の出来は未確認

- [ ] ライブ提案 0.68.0 レビュー残り（12-15）: 削除中の行の「開く」を止める（LiveSteps.tsx:81）・「もっと見る」の失敗表示（LivePresentPage.tsx:261）・startAfter を (createdAt, id) に
- [ ] ライブ提案 0.68.1 レビュー残り（12-16）: ポップアップが止められて今のタブで開くときに toast で知らせる（PortalApprovalsPage.tsx:48 に合わせる）
- [ ] ライブ提案 0.68.2 レビュー残り（12-16）: shotAvatarDoc の HTML 連結を useMemo に・全画面と通常で同じ shot を2回変換しない。Gemini 描画用の置換は <style> 内 url() 未対応
- [ ] ライブ提案 I2H-2.1.0 レビュー（12-17・既存の挙動）: リニューアルの画像の指示文は、自由記述が約 8,000 字を超え添付が 12 枚（お客様 5＋今のサイト 7）だと 30,000 の上限（image2html.ts:227・cost.ts:165-167。字数＋1 枚 1,120）を超えて prompt-oversize で止まる。上限の見直しか自由記述の切り詰めを検討

- [ ] 診断の基本チェック: 合格の目安（title の字数・本文 800 字・ナビ 75%・外部ファイル 20 個・応答時間・1MB）を画面に出す。数値は functions の limits.ts／diagnosisCatalog.ts が正なので、保存時に写すか共有へ移すかを決めてから（2026-12-21 レビュー m2）
- [ ] 診断の worker `diagnosesitetask` の invoker を、functions を出し直しても外れないか確認する（2026-12-21 に手で付与。RUNBOOK の他の worker と同じ手順に載せる）

- [x] テスト tests/functions/present-site-style.test.mjs「色の種類は 5000 まで」が重いときだけ落ちる（2026-12-21 に単独 2 回で 35/35・34/35）。原因: extractSiteStyleWithStatus は実時間の締め切り（PRESENT_SITE_STYLE_LIMITS.deadlineMs）で打ち切り、このテストは時計（now）を差し替えていない。恒久対応: テストで now を固定の時計に差し替える（コードは変えない）→ 2026-12-21 対応済み（now: () => 0。単独 3 回 35/35）
