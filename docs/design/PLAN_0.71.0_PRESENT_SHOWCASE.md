# PLAN 0.71.0 — ライブ提案 ④ をデザインプレゼン画面へ（showcase）

- 日付: 2026-12-16 ／ 規模: **L**（画面・PDF・AI 指示文にまたがる。DB・認証・課金・Rules は変えない）
- 依頼: ユーザー（ChatGPT 作のモック `afro_handoff` v1.0。以下「モック」）。5 点: 高級感と先進性／AI デザイナーのコメント常時表示／Before・After スライダー／ホットスポット／プレゼンモード
- ユーザー決定（2026-12-16）:
  - D1 ホットスポットの位置は **AI に出させる**
  - D2 シーンごとの動画アバターは **作らない**（プレゼンモードは字幕と手動／自動送り。今の AI アバター＝After の中のチャットはそのまま）
  - D3 時期は「早めに」（12-24 プレゼンの必須条件にはしない）
- 既定（lead-architect）: 色は既存トークン（主色 `#6750A4`。モックの `#8065B6` は足さない。CLAUDE 1.13）。シアターの地は既存の濃色（`c.navy` 系）か `#10141E` 相当を tokens から選ぶ

## 1. 変えるもの

### 1.1 画面（`src/features/present/live/LiveSteps.tsx` の `BeforeAfterStep` を分割）
新ファイル `src/features/present/live/showcase/` に部品を置き、`BeforeAfterStep` は組み立てだけにする（1,000 行の LiveSteps をこれ以上太らせない）。

上から:
1. **見出し**（既存の SlideFrame。eyebrow「④ デザインのご提案」・見出し・案の説明 direction）
2. **3 案のカード**（`VariantButtons` を置き換え）: サムネイル（PC の screenshot。無ければ枠と案の名前）／ PLAN 01〜03 と役割名（ミニマル・クリエイティブ・リッチ＝`VARIANT_MOOD_LABEL`）／ 状態（作成中・失敗）。aria-pressed・順と位置は固定（0.60.0 の約束を維持）
3. **AI デザイナーのコメント**（常時表示。タブをやめる）: `DesignerNote`（rationale）を枠の外に出し、案を変えると差し替え。rationale が無い前の run は direction を出す（12-08「説明は 1 回だけ」を守り、見出しの lead と重ねない＝lead 側を出さない）。**作成中の案はコメントを出さず「作成中」**（完成扱いしない）
4. **比較ツールバー**: 表示（左右／スライダー／新デザインのみ）・PC／スマホ（既存 DeviceToggle）・AI アバター・確認メモ・全画面・PDF
5. **比較ステージ**
   - 左右: 今の 2 枠（Before 40% / After 60%。md 以上。xs は縦積み）
   - スライダー（PC・リニューアルのみ）: Before と After の iframe を同じ幅（1280 描画→同じ縮小率）で重ね、Before 側を `clip-path: inset(0 calc(100% - split) 0 0)` で切る。区切り線はドラッグ（pointer capture・touch-action:none）＋ `input[type=range]`（キーボード・0〜100）。スクロールは各枠の中で独立（sandbox="" でスクリプトが無く同期できない。§4 制約）。スマホ表示・新設（Before が無い）ではスライダーを出さない
   - 新デザインのみ: After の枠だけ（今の After と同じ）
6. **改善ポイント（ホットスポット）**: 番号つきの一覧（番号・見出し・理由）。番号を押すと選択を強調し、After の中の同じ番号を強調。データは §1.3。無い案（前の run・gemini/stitch の案）は今の `improvementPoints` を番号つきで出す（After 上の番号は出さない）
7. **既存の操作**（変えない）: 作り直し行・remakeNote・PDF エラー・保存せず削除／提案データを削除して終了・スライドに戻る・AvatarDialog・DeleteDialog・FullView

### 1.2 プレゼンモード（新規 `showcase/PresentTheater.tsx`）
- ツールバーの「▶ プレゼン」で開く。**MUI Dialog fullScreen の上に濃色の地**（既存 FullView と同じ土台。フォーカスを閉じ込める・Esc で閉じる）＋開いたときに `requestFullscreen`（拒否・非対応は画面内のまま続ける）。閉じたら `exitFullscreen` し、開く前の案・表示・端末へ戻す
- シーン（選んでいる案について組み立てる。データが無いシーンは飛ばす）: ① 現状（Before）→ ② コンセプト（コメント全文）→ ③ 新デザイン（After）→ ④ 比較（スライダー。出せないときは左右）→ ⑤ 改善点 1..N（After ＋その番号を強調）→ ⑥ まとめ（改善点の一覧）
- 字幕は常時表示（シーンの文。コメント・改善点の理由）。前へ／次へ（←→）・自動送り（字数に応じた秒数。最短 6 秒）と停止・閉じる。手動で動かしたら自動送りを止める（古いタイマーを無効化）。`prefers-reduced-motion` では切り替えの動きなし
- 音声・動画は出さない（D2）。AI アバター（agentId）は After の枠に今までどおり（見えている 1 枠にだけ渡す P-8 を守る: プレゼン中は通常画面の枠に渡さない）

### 1.3 ホットスポットのデータ（D1。**保存の形は変えない**）
- image2html の 2 段目（HTML を書く指示）に 1 項目足す: 「改善の要点 3〜4 か所の要素（section・div・a・button など、position を指定していない箱）に `data-hs="1"`〜`"4"`・`data-hs-title`（20 字以内）・`data-hs-reason`（80 字以内・です/ます・入力に無い事実を書かない）を付ける」。版 I2H-2.0.0 → **I2H-2.1.0**。gemini / stitch の出口は変えない
- 値は afterHtml の中にある（Firestore の項目を足さない・Rules を変えない）。サーバーの安全化で `data-hs*` が残ることをテストで確認。`data-hs` の値は 1〜4 の数字だけ有効、見出し・理由は表示前に長さを切る
- 画面: `afterHtml` から `data-hs*` を読み出す純関数（`showcase/hotspots.ts`。DOMParser。数字・重複・空を除く）。表示は React のテキスト（innerHTML を使わない）
- After の中の番号: `afterSrcDoc` の後に `<style>` を 1 つ足す（`[data-hs]{position:relative}` は付けない。`[data-hs]::before` は **outline と番号の小さな丸を `position:absolute` で置く方式を、static の箱だけで使う** — 実装で崩れが出たら outline だけに落とす）。選んだ番号は style を変えて枠を作り直す（スクロールは先頭へ戻る。§4 制約）。スクリプトは入れない（sandbox="" のまま）
- アバターの枠（frame-site）へ渡す HTML にも同じ style が入る（同じ html を渡しているため）

### 1.4 PDF（`pdf/presentPdfDoc.ts`）
- 各案のページに「AI デザイナーのコメント」（既存の rationale）に加え、改善ポイント（番号・見出し・理由）を足す。位置の画像は入れない

## 2. 変えないもの（宣言）
- Firestore のデータの形・Rules・functions のトリガー・費用の計算・提案の保存と削除の条件・ルート（スライドに戻る / おわりに / 新しいライブ提案）
- ① 〜 ③（intro / url / hearing / generating）の画面、生成の流れ、gemini / stitch の指示文、brief の指示文
- iframe の sandbox="" と PRESENT_AFTER_CSP、AI アバターの受け渡し（P-8・P-9）
- デモ（GitHub Pages）の `PresentPage.tsx`（今回は live の ④ だけ。デモとの差は TODO に積む＝ユーザー判断）

## 3. テスト
- 単体（`tests/unit/presentShowcase.test.mjs` 新規）: hotspots の読み出し（正常・数字以外・重複・5 以上・長すぎ・無し）／シーンの組み立て（データ有無で飛ばす）／スライダーの値の丸め（0〜100）／自動送りの秒数
- 既存の単体（presentLive*・presentWhyComment・presentPdf・presentBothDevices 等）を全件通す。前提が変わる assert（タブ ba-left-tabs）はタブ廃止に合わせて**意図を保ったまま**書き換え、理由を報告
- functions: image2html の指示文に data-hs の行があること・安全化で data-hs* が残ること（`npm run test:functions` の該当）
- `npm run typecheck`・`npm run build:live`・`npm run test:unit`・`node scripts/ai-verify.mjs`
- 画面確認: エミュレータ（`npm run dev:emulator`）の seed で ④ を開き、左右・スライダー（マウス／キーボード）・番号・プレゼン（前後・自動・Esc・全画面拒否）を PC 幅とスマホ幅で確認。E2E: L1 Focused 画面確認のみ／L2 Smoke NOT_REQUIRED／L3 DEFERRED_TO_RELEASE_GATE

## 4. 制約（お客様・ユーザーへの説明に使う）
- スライダーの左右のスクロール同期はしない（枠はスクリプトを止めた安全な iframe）。比較は同じ倍率・同じ先頭位置
- 番号を選んでも After の枠は自動でその位置まで動かない（スクリプト無し）。枠は先頭から表示し、番号は画面内に見える。プレゼンの改善点シーンでは字幕で説明する
- ホットスポットは 0.71.0 以降に作った image2html の案だけ。前の提案は番号の一覧だけ

## 5. 体制
- 実装: frontend-engineer（画面・PDF）、ai-engineer（指示文 I2H-2.1.0 とテスト）。並行（Write Scope が重ならない: functions/src/present/image2htmlPrompts.ts・functions のテスト ／ src/features/present/live/**・tests/unit）
- レビュー: 計画 = code-reviewer（1 回）／実装後 = code-reviewer ＋ ui-ux-designer（同時に 1 回）→ 統合 → 修正 1 回
- 本番反映（hosting ＋ functions）はユーザーの GO の後（releasing-to-production）

## 6. Plan Review の反映（code-reviewer r1: APPROVE WITH CONDITIONS。lead-architect 裁定）
- R1 HIGH（アバターの枠が作り直される）: agentId がある枠には **選択の強調なしの固定 style**（全番号の outline と番号）を渡し、key を変えない。選択の強調は agentId の無い枠（srcdoc）だけ
- R2 HIGH（12-08 決定「説明は見出しの lead」）: **lead（direction）は全 run で今のまま残す**。コメント欄は rationale がある run だけ常時表示（無い前の run は今までどおり出さない）。presentLiveBeforeAfter060 T-C-2・presentWhyComment :76-79 は変えない
- R3 HIGH（ソースを正規表現で見るテスト）: 部品名・属性を保つ（`VariantButtons`・aria-pressed・`<AfterDesign>` の数と agentId の式・frameKey の行・DesignerNote・ba-points・ba-why）。カードは `VariantButtons` の中身を変える。`AfterDesign` は LiveSteps に残す。壊れるテストは意図を保って直し、行ごとに理由を報告: siteAvatarUi :189-199・:240-243／presentAnswersLocked :56／presentLiveBeforeAfter060 :42-55・:98・:268／presentBothDevices :50-53／presentLiveUi :257・:321・:441。ba-left-tabs は廃止（左枠は Before だけ、コメントは枠の外で常時）→ 該当 assert は「コメントが常時見える」に置き換え
- R4 MEDIUM: hotspots の読み出しは DOMParser でなく `afterImages.ts` の scanTags / attrOf を使い、afterHtml ごとに memo
- R5 MEDIUM（番号の位置）: 指示文で `data-hs` を付けた要素の class に `relative` を付けさせる。CSS は `[data-hs]{outline:2px dashed …!important}`・選択は実線 4px、番号の丸は `[data-hs].relative::after` だけ（relative の無い箱は outline だけ）。style は afterSrcDoc の後・`</body>` の前に入れ、512 B 以内
- R6 MEDIUM（事実の確認を通らない文）: image2html の案は data-hs-title / data-hs-reason の文を visibleText に足して AI チェックへ通す（チェックの指示文は変えない）
- R7 LOW: スライダーは Before が LiveFrame の HTML・After が view.html のときだけ
- R8 LOW: 変えないものに追加: PRESENT_SIZE_LIMITS・frame-site/shell.js・スタジオ AI の出力。スタジオ AI が image2html の指示文を使うかを ai-engineer が確認し、使うなら data-hs の行を present の 2 段目だけに限定する
