# 段階 5〜8 W0 コードレビュー・セキュリティ監査 と 修正（2026-12-09）

対象: `pu/stages58-w0/finish`（e6c3a62）。判定: コードレビュー = Request changes ／ セキュリティ監査 = WITH COND。Lead の決定は最終（修正のみ・テストは弱めない）。

## 指摘と修正

| ID | 指摘（要約） | 修正 | 回帰テスト（tests/unit/） |
|---|---|---|---|
| M1 | stg58Aidiag.catalog の CAT-2 正規表現が空（バックスラッシュ欠落） | gen-ai-shared の `plan()` の写し先と `src/shared/diagnosis/` に Catalog が無いことを検査（別物の reqDocCatalog だけ許可）。項目表の export も禁止 | stg58Aidiag.catalog |
| M2 | registry.ts の `/// <reference types="node" />`・node:crypto が web の tsc に Node 型を持ち込む | 参照行と import を削除。純 JS の `sha256Hex`（TextEncoder）に置換。web `tsc` は参照なしで通る | stg58Hardening（node:crypto との一致・境界長） |
| M3 | G-7/AC-I08: IDENT_RE が英字＋数字の語を全て除外し、作り話の数字（CVR5%・PV3000・Top10・LCP4・No1）が通る | 除外は許可リストのみ（h1〜h6・項目 ID・R-C2・pageKey） | stg58Hardening（M3 ×3） |
| M4 | stage.ts が DATA §4 と食い違い（依頼中で done<total が pending 1） | 依頼中: done==total → 94・pending 1／done<total → pending 0・「品質チェック（N問）を進める」。下書き → 「品質チェックを依頼する」・pending 0 | stg58Hardening（M4 ×3）、stg58SharedStage |
| M5 | test-functions.mjs が引数を受けない／Storage の遅延 export が無い | ファイル引数（`tests/functions/*.test.mjs` だけ許可・ビルド前に検査・既定は全件）。`getStorageLazy()`（動的 import・初回呼び出しで getStorage） | stg58Hardening（M5 ×2） |
| Minor | 引用に連絡先・ドメインが残る（空白で割った形） | 引用にも `hasContactOrDomain`（空白を畳んだ形も）を適用して捨てる | stg58Hardening |
| Minor | checksHash の入力が緩い（監査 MEDIUM ST-14） | 素のオブジェクト・配列・有限数・文字列・boolean・null だけ。Date・undefined・クラス・非 ISO の `at` は throw | stg58Hardening（ST-14） |
| Minor | layout の `\btype=` が data-type に一致 | タグを字句解析し属性名が `type` のものだけを見る | stg58Hardening（nit） |
| H1 | layout の属性名・引用符取り違え・bogus comment で XSS（ST-03/T-08） | 引用符を見るタグ字句解析。置換先は text／title・textarea の中身／content・alt・title・aria-label の二重引用符値／JSON-LD 専用枠だけ。`<!`（`<!--`・DOCTYPE 以外）・`<?`・`</`+非英字・プレースホルダ直前の `<`・http-equiv の meta・noscript/iframe/xmp 等の中は拒否 | stg58Hardening（H1 ×5） |
| S-M | `{{content}}` が任意の文字列を受ける | 型 `RenderedCmsHtml`（renderCmsHtml の戻り値の印）だけを受ける。**型の印のみ（実行時の検査は無い）** | stg58SharedCms、stg58Hardening |
| S-M | robots.txt の `*` で ReDoS（8 個で 6 秒） | 正規表現をやめ線形の照合（`robotsPattern.ts`）。規則 512 文字・`*` 10 個を超えるものは無視 | stg58Hardening（50ms 未満） |
| LOW | doc.ts に marks 数の上限が無い | 1 ノード 8 個まで | stg58SharedCms 系 |
| LOW | names=[] で AI を呼ぶ | 既知名 0 件は取得失敗と同じ（fail-closed・呼ばない） | stg58Hardening |
| 追加テスト | T-07 乱数本文の出力／T-22 送信内容 | 乱数 200 件（属性は href/rel/src/alt のみ・on*・javascript: なし）／ホスト名・画像 URL・URL が payload に無い | stg58Hardening |

## 未実施・注意

- Top10 は設計上の閾値 10 が許可数字に入るため、回帰テストでは Top13 を使う。
- DATA §4 の 52 行（`全ページを構築する`）と build 行の文言はコード側（既存）のまま。Lead 指示は品質チェックの行のみ。
