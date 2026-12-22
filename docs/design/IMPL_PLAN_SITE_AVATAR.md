# 実装計画: AI 生成サイトへの AgentBase アバター（v1 = ライブ提案の After）

- 版: 0.1（2026-12-11 / lead-architect）。ブランチ `feat/site-avatar`。要件の正は `docs/design/REQ_SITE_AVATAR.md`（v0.2）
- 規模: **XL**（iframe sandbox・CSP の緩和、外部スクリプト、別オリジンの Hosting サイト追加、デプロイガードの変更）
- 期限: **12-15(火) のアイグランのデモで、本番のライブ提案の After の中でアバターが動く**（ユーザー 12-11 夜の回答）

## 1. 決定（lead-architect 2026-12-11。REQ の C-02・C-05・OQ-03・OQ-06 の解決）

| # | 決定 | 理由 |
|---|---|---|
| LA-1（C-02） | **1 層の受け渡しページ**。枠用の Hosting サイトは静的な `after.html` と `shell.js` の 2 ファイルだけを配る。shell.js が親から `postMessage` で `{ html, agentId }` を受け取り、安全化（R-04）した HTML で文書を置き換え、widget の `<script>` を DOM API で 1 つ足す | 2 層（外側＋内側の srcdoc）は CSP が継承で積み重なり、どちらにも abs を足す必要があって保護が増えない。1 層で CSP はヘッダの 1 本だけになり検査しやすい |
| LA-2（C-02） | 枠の CSP の `script-src` = **枠オリジンのホスト名を明示（`'self'` は使わない）＋ abs オリジン**。`'unsafe-inline'`・`'unsafe-eval'` なし | 枠オリジンが配るのは shell.js だけ（利用者のデータを置かない）ので、許すのは自前の 1 ファイル。sandbox で不透明オリジンになった文書で `'self'` が何に一致するかはブラウザ差がありうるため明示する |
| LA-3（OQ-06） | 親は枠を出してから **5 秒以内に `ready` が来なければ**、今の srcdoc の After（`sandbox=""`）へ戻す。`ready` の送り主は `event.source === iframe.contentWindow` で確かめる | 不透明オリジンなので onload では成否が分からない。shell が動いたことを shell 自身に言わせる |
| LA-4（OQ-03・C-05） | [FACT] widget.js・widget.css・widget-voice.js・標準アバター画像（`/avatar/*.webp`）・登録画像（`/api/public/assets/{publicId}/avatar`）は**すべて abs オリジンから配信**（`agent-base-single/src/widget/main.ts:118,333`、`avatar.ts:389`、`src/server/public/service.ts:173`）。枠の `img-src` は abs ＋ `data:` で足りる。案内カードの Shopify 画像（cdn.shopify.com）は**許可しない**（アイグランは商品なし） | 確認済み |
| LA-5 | abs オリジン = **`https://agent-base-single.vercel.app`**（[FACT] `curl -I /widget.js` → 200・`ACAO *`、2026-12-11）。コードの定数にし、データには持たない（C1） | REQ §2 |
| LA-6 | 枠オリジン = 本番プロジェクト `afro-cms-4a6ff` に **Hosting サイトを 1 つ追加**（候補名 `afro-cms-4a6ff-frame`。空きは作成時に確認）。CMS の `frame-src` にこの 1 オリジンだけ足す（C-01。ユーザー了承済み） | D3 |
| LA-7（範囲） | **v1 は run（ライブ提案）の紐づけだけ**。案件（projects）の紐づけ（F-02・AC-AV-03・04）は、使う画面（スタジオのページごとの AI デザイン。`feat/studio-ai-design`、未マージ）と一緒に v2 で入れる | **ユーザー了承（12-11 夜）**。今は案件の紐づけを表示する画面が無く、12-15 に要らない |

## 2. 変えないもの（Do Not Change）

- Before の枠（`sandbox=""`・`FRAME_CSP.before`）、紐づけなしの After（`sandbox=""`・srcdoc）、PDF の経路（`presentPdfDoc.ts`・`presentPdfRender.ts`）
- CMS 本体の CSP の `script-src`・`connect-src`（`vite.config.ts`）。変えるのは `frame-src` に枠オリジンを 1 つ足すことだけ
- AI の生成物（`afterHtml`・presentVariants）と、その生成処理。タグはどこにも保存しない（R-03）
- agent-base-single（読むだけ。変更しない）
- 既存の Hosting サイト（`afro-cms-4a6ff`）のヘッダ・rewrites
- スタジオの AI（`feat/studio-ai-*`。別セッションが作業中）

## 3. ユニット

| # | 内容 | 主なファイル | テスト |
|---|---|---|---|
| U1 | 共通の純関数: `ABS_ORIGIN`・`FRAME_ORIGIN`（プロジェクト ID → オリジン。エミュレータは `http://127.0.0.1:5180`）・`AVATAR_ID_RE`・`checkAvatarInput(raw)`（trim → 空なら解除／タグ貼り付け・全角・形式違いは V-06 の文言）・`avatarOf(run)`（描画時の再検査。壊れていれば null） | 新規 `src/shared/ai/siteAvatar.ts` | unit（AC-AV-05・06） |
| U2 | callable `setPresentAvatar({ runId, publicId: string \| null })`: 管理者かつ `run.by == uid`、形式検査、`run.avatar = { publicId, by, at }` を書く／null なら消す。run が無い・削除中は拒否。既存の present の callable と同じ形（App Check・CORS・エラー型） | `functions/src/present/avatar.ts`（新規）、`present/index.ts`、`functions/src/index.ts`、`presentContract.ts`（`PresentRunDoc.avatar?`） | functions（AC-AV-02・05・20。他の管理者・開発者・お客様・未ログインの拒否） |
| U3 | 枠サイト: `frame-site/after.html`（`<script src="/shell.js">` だけ）と `frame-site/shell.js`。受け取り: `event.source === parent` かつ `event.origin` が CMS の許可オリジン（本番 2 つ＋エミュレータ）。`agentId` を再検査。安全化は R-04 の全項目（DOMParser で `script`・`on*`・`javascript:`/`data:text/html` の URL 属性・`iframe`/`object`/`embed`/`base`/`form`/**すべての `meta[http-equiv]`**（AI の HTML の先頭にある `PRESENT_AFTER_CSP` の meta は `script-src` を持たないため、後から差し込むと widget まで止める。refresh も含む）・`link[rel=import]` を除去）→ `document.documentElement` を置き換え → widget の script を `createElement` で足す。2 回目の受け取りは無視（1 枠 1 回） | `frame-site/*`（新規） | unit（安全化の純関数を shell から export して node で検査）＋ E2E（AC-AV-10・11・15） |
| U4 | Hosting の設定: `firebase.json` の hosting を配列（target `app` = 今の設定そのまま、target `frame` = `frame-site/`）。`frame` のヘッダ: CSP（`default-src 'none'; script-src https://<frame> https://agent-base-single.vercel.app; connect-src <abs>; img-src <abs> data:; style-src <abs> 'unsafe-inline'; font-src data:; media-src <abs>; frame-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-ancestors https://afro-cms-4a6ff.web.app https://afro-cms-4a6ff.firebaseapp.com`）、`X-Content-Type-Options`、`Referrer-Policy: no-referrer`、`Permissions-Policy: microphone=(), camera=(), geolocation=()`。`.firebaserc` の targets。`deploy-firebase.mjs` は `hosting:app` と `hosting:frame` を受け付け、`hosting`（両方）は今の検査をそのまま app に掛ける。`frame` 単独のときは frame-site の CSP にある abs・CMS のオリジンが U1 の定数と一致することを検査 | `firebase.json`、`.firebaserc`、`scripts/deploy-firebase.mjs`、`scripts/firebase-projects.mjs` | deploy-guard のテスト（今ある `test:rules` 内の deploy-guard 系）に追加 |
| U5 | 画面: `LiveFrame kind="after"` に `agentId` を渡せるようにし、あれば `AvatarFrame`（`src=FRAME_ORIGIN/after.html`、`sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox"`、`referrerpolicy="no-referrer"`、`allow` 属性なし、`title` 維持）。`ready` → `postMessage({ type:'afro:after', html: frameSrcDoc 前の html, agentId }, '*')`。5 秒で ready が無ければ srcdoc へ（LA-3）。案・端末幅を変えたら枠ごと作り直す（key）。設定欄: After の見出しの右に「AI アバター」ボタン → 小さなダイアログ（入力・保存・解除・V-06 の文言）。`vite.config.ts` の `frame-src` に `FRAME_ORIGIN` を 1 つ | `LiveFrame.tsx`、`presentLiveModel.ts`（`FRAME_SANDBOX.afterAvatar`）、`LiveSteps.tsx`、`presentApi.ts`/`presentPort.ts`、`vite.config.ts` | unit（AC-AV-07・08・09・12・19）、E2E（AC-AV-01・13・14・16・17） |

順序: U1 → (U2 ‖ U3 ‖ U4) → U5 → 統合 → E2E → レビュー。

## 4. テスト

- 毎回: `npm run typecheck`・`npm run test:unit`・該当の functions / rules テスト
- 最終: `test:unit`・`test:functions`・`test:rules`（deploy-guard 含む）・`npm run build`（live）全件
- E2E（Playwright を scratchpad から。リポジトリに依存を足さない）: 枠サイトを `127.0.0.1:5180`、abs の役のスタブを `127.0.0.1:5181` で立て、エミュレータの live で After を開く。Chromium と WebKit。攻撃用 HTML（AC-AV-10）・abs 遮断（13）・404（14）・`parent.document`/Cookie/IndexedDB への到達（15）・通信先（16）・切り替えで 1 つ（17）
- 実機（本番反映後）: アイグランの run で AC-AV-01・18（Chrome・Safari・iPad）
- E2E 区分: L1 Focused = 上記 / L2 Smoke = 本番反映後に live の After を 1 回 / L3 Full = DEFERRED_TO_RELEASE_GATE

## 5. リリース順（ユーザーの GO が要る。すべて本番への操作）

1. Hosting サイト `afro-cms-4a6ff-frame` を作る（`firebase hosting:sites:create`。無料枠の見込み）
2. `--only functions:setPresentAvatar`（callable を先に）
3. `--only hosting:frame`
4. `--only hosting:app`（CMS の CSP に frame-src が入るのはここ）
- 戻し方: 4 を前の版へ戻す（Hosting の版の戻し）と、紐づけがあっても枠は使われない（frame-src が無いので 5 秒で srcdoc へ戻る）。2・3 は残っても害がない

## 6. ユーザーにお願いすること（実装と並行）

- agent-base-single の管理画面で、アイグランの求人の質問に答えるエージェントを作り、**音声入力・読み上げとも OFF**（OQ-02）にして、公開 ID（10 文字）を教えてもらう
- 12-15 に見せる run は **48 時間で消える**（`presentRuns.expireAt`・`ttlHours`）。デモの前日以降に作る（作り直したら紐づけも付け直す）

## 7. 未決・リスク

- 枠の中の会話は abs の履歴・学習に入る（REQ §6）。法務確認は不要とユーザー判断（OQ-07）
- 不透明オリジンの枠での widget の動作（sessionStorage 不可で毎回新しい会話、SRI 付き読み込み）は E2E と実機で確認（OQ-04）

- **受け入れるリスク（security-engineer 実装後監査 2026-12-13 PASS w/ cond。lead-architect が受け入れ）**
  - LOW-1: 枠の shell が読み込む abs の `widget.js` に SRI が無い（`frame-site/shell.js`）。abs は自社の別アプリで、widget.js はデプロイごとに中身が変わる。改ざんされても、オリジンを持たない sandbox の中で connect-src が abs だけなので、被害は枠の中に限られる
  - LOW-2: `allow-popups-to-escape-sandbox` で、AI 生成 HTML のリンクが新しいタブで任意の URL を開ける（`siteAvatar.ts` の AVATAR_FRAME_SANDBOX）。abs の案内カードに必要。`noopener noreferrer` を強制しており、CMS の画面は書き換えられない
  - MED-1 への対応: 枠のサイト `afro-cms-4a6ff-frame` を作る（§5 の 1）までは、app を本番に出さない。deploy の関門は `hosting:app` でも枠のサイトの存在を確かめる（`checkHostingSitesExist`）
- 計画からの逸脱（code-reviewer m-2・m-3）: P-11 は rebase ではなく merge（d1de669）で main を取り込んだ。衝突は `functions/src/index.ts` の 1 か所。auto-merge で `deploy-firebase.mjs` の `sameSet` が重複したので、スタジオ側を `sameSetSorted` に改名（09aabd7）。P-5 のテストは `tests/rules/deploy-frame.test.mjs` に置いた

## 8. Plan Review r1（2026-12-11。security-engineer・code-reviewer とも APPROVE w/ conditions、BLOCKER 0）→ 実装の条件

| # | 条件 | 出所 | ユニット |
|---|---|---|---|
| P-1 | 枠オリジンは**作るサイト ID をコードに直書き**: `https://afro-cms-4a6ff-frame.web.app`（[FACT] 2026-12-11 時点で `Site Not Found`＝未使用）。projectId から組み立てない。`firebase.json` の frame は `"site": "afro-cms-4a6ff-frame"`（.firebaserc は使わない）。デプロイガードは `firebase hosting:sites:list --project afro-cms-4a6ff` にこのサイトがあることを確かめてから frame を出す | sec HIGH-1・CR H3 | U1・U4 |
| P-2 | エミュレータ・E2E の枠オリジンは **`http://127.0.0.1:5182`**（5180 は vite dev と衝突）。firebase.json の frame のヘッダと同じヘッダで配る小さなサーバ `scripts/serve-frame.mjs`（依存なし。node:http）。shell の許可する CMS オリジン: 本番 2 つ。エミュレータ用（`http://localhost:5180`・`http://127.0.0.1:5180`・preview のポート）は **`?dev` ビルドではなく serve-frame が差し替えた shell だけ**に入れる（本番の shell.js に開発用オリジンを入れない） | CR H1・sec LOW | U3・U4 |
| P-3 | 安全化の追加: `<a>`/`<area>` は `target=_blank`・`rel="noopener noreferrer"` を強制し `ping` を消す。`link` は**すべて**消す（AI の HTML の CSS はインライン前提）。`meta[http-equiv]` はすべて消す | sec MED-1・LOW-1 | U3 |
| P-4 | 枠の `script-src` はパス指定: `https://afro-cms-4a6ff-frame.web.app/shell.js https://agent-base-single.vercel.app/widget.js https://agent-base-single.vercel.app/widget-voice.js https://agent-base-single.vercel.app/widget-voice.`（内容ハッシュ名はプレフィックスで不可 → **abs の widget-voice の実ファイル名を E2E で確認し、ハッシュ名なら `https://agent-base-single.vercel.app/` の 1 オリジンに戻して理由を記録**）。`worker-src 'none'` を明示。shell.js に nosniff。**確認結果（[FACT] 2026-12-12 確認）**: widget-voice は内容ハッシュ名（`widget-voice.ca8eb5d35e1343da.js`。`/widget-voice.js` は 404）→ 枠の `script-src` は `https://afro-cms-4a6ff-frame.web.app/shell.js` ＋ abs の 1 オリジン `https://agent-base-single.vercel.app` とした（firebase.json の frame）。**U4 の逸脱**: app 側の hosting 配列の要素にも `"site": "afro-cms-4a6ff"` を書いた（[INFERENCE] 既定サイト ID＝プロジェクト ID。デプロイガードが `hosting:sites:list` でデプロイ時に存在を確かめる） | sec MED-2・LOW-2 | U4 |
| P-5 | デプロイガード: `hosting` の判定を前方一致にする（`hosting`・`hosting:app` → 今の app の検査すべて、`hosting`・`hosting:frame` → frame の検査）。`functions` と `hosting*` の同時は拒否のまま。frame の検査 = public=frame-site・rewrites なし・XFO なし・CSP に P-4 の値と `frame-ancestors` の 2 オリジン・shell.js の定数（abs・CMS オリジン）が U1 の定数と一致。`--only` なしは拒否のまま。functions は `--only functions` で出す（関数名指定は足さない）。`firebase.json` を object として読む箇所をすべて Grep で直す。テストを `deploy-guard`・`deploy-build` に追加。`deploy-build.test.mjs:244` の文字列切り出しは**意図して**更新（弱めない） | CR H2・M4・sec MED-3 | U4 |
| P-6 | hosting を配列にしたあと、`test:rules`・`test:functions`・`test:storage`（emulators:exec）が今までどおり起動することを確認 | CR H3 | U4 |
| P-7 | shell は**クラシック script**（export なし）。安全化は E2E（Playwright。scratchpad から。リポジトリの依存は増やさない）で検査する。node の unit では検査しない | CR H4 | U3 |
| P-8 | `run.avatar` → `avatarOf` → `AfterDesign` を `LiveSteps.tsx` の 2 か所（インライン :693・全画面 :709）へ通す。**ウィジェットを付けるのは見えている 1 枠だけ**（全画面を開いている間は全画面、閉じていればインライン）。`mockPresentPort.ts` にも新しい port のメソッド | CR H5・M1 | U5 |
| P-9 | 紐づけありの枠は `loading="eager"`、5 秒の時計は iframe の `load` から始める。親は `ready` を**枠ごとに 1 回だけ**、`event.source === iframe.contentWindow` かつ `event.origin === 'null'` で受け、送ったら listener を外す。送る中身は `{ type, html, agentId }` だけ（runId・uid・URL を入れない）。`FRAME_SANDBOX` のキーは変えず、別の定数 `AVATAR_FRAME_SANDBOX` | CR M3・M4・sec MED-4 | U5 |
| P-10 | テストの割り当て追加: AC-AV-12（タグが afterHtml・Firestore・PDF の srcdoc に無い。unit）、AC-AV-21（frame-ancestors。E2E で別オリジンのページから開けない）、AC-AV-22（紐づけなしの After・Before・PDF の既存テストが無変更で通る） | sec MED-5 | U5・E2E |
| P-11 | `functions/src/ai/shared/*` の生成（`gen-ai-shared.mjs`）は統合時に 1 回。スタジオの AI のブランチと `functions/src/index.ts`・`deploy-firebase.mjs`・`presentContract.ts` が衝突する見込み → **後からマージする方を rebase**（同時に入れない） | CR (1)・M5 | 統合 |
| P-12 | `allow-popups-to-escape-sandbox` は残す（A-06。リンク先は普通のタブとして開くのが自然。P-3 で opener を切る）。`PRESENT_AI_MODE=off` のとき callable は feature-disabled で拒否される（既存の presentGate。仕様として記録） | CR L1・L2 | — |

Plan Review は r1 で閉じる（BLOCKER なし。HIGH は上の条件として実装後に確認）。
