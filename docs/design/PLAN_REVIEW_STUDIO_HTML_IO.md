# Plan Review — STUDIO_HTML_IO（2026-12-14）

対象: IMPL_PLAN_STUDIO_HTML_IO.md / DATA_STUDIO_HTML_IO.md（4596e11）。統合は lead-architect。

## Lead decisions（ユーザー「残課題を終わらせて」12-14 を受けて lead が安全側の既定で確定。変更可）
- D-1 協力会社の書き出し禁止は UI のみ（受容リスク。SECURITY.md に記録）
  - **r1 反映済み**: IMPL §10 の表のとおり
- D-2 再承認の画面で連絡先を伏せる
  - **r1 反映済み**: IMPL §10 の表のとおり
- D-3 `on` は法務の行 `AI-SCOPE: studio-html-io` 必須。今回は `internal` まで
  - **r1 反映済み**: IMPL §10 の表のとおり
- D-4 前の承認版をポータルで見せない
  - **r1 反映済み**: IMPL §10 の表のとおり

## security-engineer: APPROVE WITH CHANGES（BLOCKER なし）
1. U-R0 新設（HTML-IO と独立・R-A1 より前に出す）。firestore.rules:600 の client get が `dsgnVerVisible` だけ。修正（fail-closed）:
   - **r1 反映済み**: IMPL P-18・§2.0 U-R0・§5 R-0a/b／DATA §7
   `clientOf(pid) && dsgnVerVisible(proj(pid).design, vid) && (resource.data.get('customerVisible', false) == true || (!('source' in resource.data) && !('kind' in resource.data)))`。`source != 'studio-ai'` で判定しない
2. U-R0 はポータルを壊す: PortalApprovalPage.tsx:306-313 は目録を読んで internalOnly を決める。permission-denied を「社内で確認中」として扱う（エラーなし・承認ボタンなし・HTML を読まない）。出す順は Hosting → Rules。出す前に本番 Rules のドリフト確認（platform）
   - **r1 反映済み**: IMPL §2.0 U-R0 ②・出す前の確認・§5 R-0（Hosting → Rules）
3. U-R0 テスト（tests/rules/design.test.mjs に追記のみ）: studio-ai 目録 × {requested 現行, approved 現行, 前の approvedRevision} × customerVisible {true,false,無し,'true'} → true だけ通る／旧テンプレ（source 無し）は requested/approved で通る／source='x'・kind='refine' で customerVisible 無しは拒否／staff・admin 可、他案件・inactive・匿名は拒否／条件を外すとテストが落ちることを確認／UI 単体: denied で internalOnly・トースト無し
   - **r1 反映済み**: IMPL §2.0 U-R0 の先に書くテスト（Rules・UI 単体・条件を外すと落ちる）
4. U6 は全分岐で U-R0 の述語を使う。refine 目録で customerVisible 無しは refine.status=='requested' でも拒否のテスト
   - **r1 反映済み**: IMPL §2.2 U6／DATA §7（子にも dsgnVerClientOk）
5. U6 の明示行: client は designRefine/** 全拒否／partner dev は audit 拒否・series 可（D-1）／designRefineMeta は admin のみ
   - **r1 反映済み**: IMPL §2.2 U6 の明示の行／DATA §7
6. U2: HIO-TEST-12（requested 中の import/revert → refine-pending）をテスト一覧に明記
   - **r1 反映済み**: IMPL §2.2 U2 のテスト（HIO-TEST-12）
7. D-1 の受容リスクを docs/apps/afro-cms/SECURITY.md に記録（U7 の write scope に追加）。IMPL §7 の D-1..4 を決定済みに
   - **r1 反映済み**: IMPL §2.4 U7 ⑥（リポジトリ直下 `SECURITY.md`。`docs/apps/afro-cms/SECURITY.md` はアプリのリポジトリに無い）・§7 D-1〜4 決定済み
8. Rollback: `off` で withdraw も止まると依頼中の refine が制作を止め続ける → transitionDesignRefine の withdraw（社内/admin）は disabled の対象外にするか、refine 依頼中は guard が `off` を拒否
   - **r1 反映済み**: IMPL P-21（社内・admin の withdraw は off でも通る）・U0・U4・U10・§5 戻し方 1.／DATA §5
- [UNKNOWN] 本番 Rules のドリフト・本番 CSP ヘッダ（platform）
  - **r1 反映済み**: IMPL §2.0「出す前の確認」・§10 の残る UNKNOWN（platform・実装は止めない）

## code-reviewer: APPROVE WITH CHANGES（HIGH 4・MED 3）
- H1 番号の式（DBA H1 と同じ）: submit.ts:81・submitStudio.ts:118 の重複判定を `curRev === max(expectRevision, refine.revision ?? 0) + 1`、submitStudio.ts:136 doneSnap も nextDesignRevision。U3 テスト「refine 取り下げ後の 2 回目の送信が duplicate」
  - **r1 反映済み**: IMPL P-7・§2.2 U3（4 か所＋再送テスト）／DATA §3
- H2 P-3 の re-export: テスト design-submit-studio.test.mjs:66 が `pageMod.neutralizeLinks = …` と代入（commonjs）。`export {…} from` は getter → 代入 TypeError。page.ts は `export const neutralizeLinks = shared.neutralizeLinks`、versionCopy.ts は `../studioAi/page` から import（U1・U3 に明記）
  - **r1 反映済み**: IMPL P-3・§2.1 U1（`export const` で再公開・versionCopy は page から import）
- H3 U-R0 はポータルと useLiveDesign（repositories.tsx:928。dz.error→denied でデザイン欄全体が権限なし）と design-preview（LiveApp.tsx:134）を壊す。旧方式の版は source も customerVisible も無い（studioDesignVersion.ts:85）。画面側: お客様の版の読み取りが permission-denied（要約 requested/approved）なら「社内で確認中」。dz.error に混ぜない。Hosting → Rules（今のアイグランは社内確認用の版を代理承認済み）。tests/rules/design.test.mjs は期待値が変わる行を報告
  - **r1 反映済み**: IMPL §2.0 U-R0 ②（useLiveDesign の versionDenied・Portal・design-preview）・§6 K-10・§5 R-0
- H4 SUMMARY_KEYS の refineSubmit 等と型 `Record<DesignRecordAction,…>`（common.ts:79）: 要約 key 用の型を分けるか summaryUpdate の第 1 引数を分けるかを U0 で決める
  - **r1 反映済み**: IMPL P-20・U0 ④（DesignSummaryAction）／DATA §3
- M5 P-17 に quality/transition.ts:123（submit・complete の buildApproved）を加える（U5）
  - **r1 反映済み**: IMPL P-17・§2.2 U5（quality/transition.ts を範囲に追加）
- M6 U5「design-transition.test.mjs 無変更 green」と U-R0 の Rules テスト変更の扱いをそろえる
  - **r1 反映済み**: IMPL §2.0（U-R0 だけ期待値の変更可・行を報告）・U5・U6 の完了条件
- M7 internal で依頼ボタンが見える件: R-A2 に U3〜U5p を含める（推奨）
  - **r1 反映済み**: IMPL §2.4 統合の順・§5 R-A2・D-HIO-5 の段落

## Lead integration（決定）
- U-R0 の述語は security 案（`!('source' in) && !('kind' in)` で旧方式を通す。それ以外は customerVisible==true のみ）。U-R0 は独立ユニット・先に統合・出す順 Hosting → Rules
  - **r1 反映済み**: IMPL §10 の表のとおり
- R-A（internal）に U3〜U5p を含める（M7）。今回出すのは internal だけ（D-3）
  - **r1 反映済み**: IMPL §10 の表のとおり
- DBA/CR の H1 は同じ指摘として 1 つで直す
  - **r1 反映済み**: IMPL §10 の表のとおり

## data-backend-architect: APPROVE WITH CHANGES（HIGH 3・MED 5）
- H1 番号の式の変更で既存の依頼の冪等が壊れる: submitStudio.ts:118・submit.ts:81 の再送判定 `curRev === expectRevision+1` と submitStudio.ts:136 `designApprovalId(curRev+1)` も nextDesignRevision に揃える。U3 に「refine 履歴のある案件で 3 案の依頼を再送」テスト
  - **r1 反映済み**: IMPL P-7・§2.2 U3（CR-H1 と 1 つで）／DATA §3
- H2 取り下げ済みの refine が 1 件でもあれば Functions は戻せない（前へ直すだけ）を「戻せないもの」に追記（DATA:169・IMPL:161）
  - **r1 反映済み**: IMPL §5 戻し方 3.・6.・§6 K-11／DATA §10
- H3 DESIGN_MAX_REVISION=50（common.ts:28・transition.ts:77）を再承認が消費する: 依頼の上限チェック・残数表示・到達時の扱いを DATA に
  - **r1 反映済み**: IMPL P-19・U3・§6 K-9／DATA §3「版の上限」
- M4 正規化・検査・画像確認は TX の外（入力と根の版だけで決まる）。TX は読み直し・照合・書き込み。html/{sha} 存在確認は fieldMask。読み取り見積りを直す
  - **r1 反映済み**: IMPL §2.2 U2（TX の外／中）／DATA §9
- M5 冪等鍵に fingerprint（op・pageKey・htmlSha/toRev）。同じ requestId で中身が違えば拒否、判定は expectCurSha より先。unchanged で鍵を書くか AC-HIO-06 と整合を決める。q-/ack- は audit と別コレクションへ
  - **r1 反映済み**: IMPL §2.2 U2（fp・request-reuse・unchanged は鍵を書かない）／DATA §1・§2.7（req/・ack/ に分離）
- M6 changedPages/no-changes は写した後（連絡先置換後）の sha で比較。版は単独で描ける（REQ R-1）ので変わらないページも r{M}/aiHtml に置く
  - **r1 反映済み**: IMPL §2.2 U3／DATA §4
- M7 依頼の再送判定は `refine.status==='requested' && refine.revision===M && workHash 一致` のみ。取り下げ後の同じ組は新しい版
  - **r1 反映済み**: IMPL §2.2 U3／DATA §4
- M8 Rules は `design.get('refine', null)`。kind 無しの既存版は AI 版扱い。cur と last の不変条件を書くか統合。history-full（50 版）の戻り道が無いことを明記
  - **r1 反映済み**: IMPL §2.2 U6・§6 K-9／DATA §2.2（last を統合）・§4・§7
- 未計測: 取り込み時間・競合再試行率・月額（qa / platform）
  - **r1 反映済み**: IMPL §10 の未計測（qa / platform）

## 実装中の lead 決定（2026-12-14 放置モード）
- U3: 承認記録の `kind` は 'design' のまま（recordMatches と src/live/model.ts:389 が kind==='design' 前提）。再承認の印は `versionKind:'refine'`・`changedPageCount`。DATA §4 の `kind:'refine'` は統合時にこの形へ直す
- U3: `refineWorkHashOf` は U2 の status が同じ値を返すなら shared へ移す（統合で判断）
- U3: 画像の欠け・改ざんは `pages-not-ready`（details にページ名）。`images-missing` ではない
- U6: 子（aiHtml・aiImg・designPins）は親目録の customerVisible==true のみ（旧方式の例外なし）。目録 get は U-R0 の述語（旧方式は通す）
- U1: P-12 は `<` > 12,000 に加えて `<` 数 × 文字数 > 0.9e9 で too-complex。実データ（C-2）で密な承認ページが弾かれないか未確認
