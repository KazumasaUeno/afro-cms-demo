# 脅威分析（設計段階・XL）: 採用デザインの HTML 書き出し → 手直し → 取り込み ＋ お客様の再承認

- **Status: DRAFT r1**。作成 2026-12-14 / security-engineer（reviewing-security の設計段階）。コードは変更していない
- 入力: `REQ_STUDIO_HTML_IO.md` r3（commit d5a6bb4、以下 REQ）。**`THREAT_STUDIO_AI_ONLY.md`（SO-SEC-01..28）・`THREAT_STUDIO_IMAGES_PINS.md`（SO2-SEC-01..26）は引き続き有効**。この文書は差分だけを書く（再掲しない）
- 対象: worktree wt-html-io（branch feat/studio-html-io）。本番 Firestore・Hosting のヘッダの実物・Cloud Logging は見ていない（§7）
- **判定: APPROVED WITH CONDITIONS（Plan へ進んでよい）**。BLOCKER なし。§3 の HIGH 統制が Plan のタスクに入り、§4 のテストが qa-engineer へ渡ることが条件
- ラベル: [FACT]（確認方法つき）/ [INFERENCE] / [UNKNOWN] / [DECISION]（security-engineer の判定。方式の確定は lead-architect）

---

## 1. 確認した事実（この文書で新しく使うものだけ）

| # | 事実 | 確認方法 |
|---|---|---|
| H-1 | `dsgnVerVisible(g, vid)` は「`status ∈ {requested, approved}` かつ `vid == r{revision}`」または「`vid == r{approvedRevision}`」だけ。`design.refine` を見る分岐は無い＝**今の Rules では依頼中の再承認の版 r{N+k} をお客様は読めない**（REQ §9A.2 は依頼中 `revision` を変えない） | `firestore.rules:587-590` |
| H-2 | 版の目録の get は `dsgnVerVisible` だけで、**`customerVisible` を見ない**。`customerVisible` を見るのは子（`aiHtml` 608-610・`aiImg` 617-619・`designPins` 626-627）だけ | `firestore.rules:600,606-627` |
| H-3 | お客様の画面の版の選び方は `designVersionToRead`（REQ の `clientVersionToRead` は誤記）。`refine` の分岐は無い | `src/live/design.ts:183-187` |
| H-4 | project 文書はお客様が get できる（`clientOf(pid)`）。**`design.refine` の全項目がお客様に見える**。クライアントからの update は `hasOnly` の許可リストで、`design` は入っていない（誰も書けない） | `firestore.rules:472,281-294` |
| H-5 | 描画は `frameAttrs`: `sandbox=""`（after）・srcdoc の DOCTYPE 直後に `FRAME_CSP` の meta・`referrerPolicy: no-referrer` | `src/features/present/live/presentLiveModel.ts:398-415` |
| H-6 | `PRESENT_AFTER_CSP` = `default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'`。Hosting のヘッダに `frame-src 'none'`（SO-SEC-07） | `src/shared/ai/presentContract.ts:652-653`、`firebase.json:43` |
| H-7 | `checkStudioAiHtml` は `data:image/`（svg 以外）と `<style>` 内の **`data:font/`** を許す。CSP の meta は `includes` で見る（位置は見ない）。読めない `<` の検出は `rest.replace(m[0],'')` をタグ数だけ繰り返す（**入力長×タグ数の二乗**） | `functions/src/ai/shared/studioAiSaved.ts:45,72-75,92,96-97` |
| H-8 | 生成の経路は data:font を埋め込まない（Grep `data:font` は検査の正規表現 1 件だけ）＝**承認版に data:font は無い** [INFERENCE: 生成側の Grep 0 件] | Grep `functions/src` |
| H-9 | 版へ写すとき: 検査 → `neutralizeLinks` → `replaceContactsInHtml` → 再検査。画像は sha・先頭バイト・画素を再検査 | `functions/src/design/submitStudio.ts:373-417` |
| H-10 | Rules に `assignedInternal(pid)`（社内の担当だけ）がある＝協力会社を読み取りから外す式は既存 | `firestore.rules:34-35` |
| H-11 | サーバー側で HTML を描画する部品（puppeteer・chromium）は無い（PDF はクライアント） | Grep `functions/src src` 0 件 |

**クライアントが決められる値**: `projectId`・`pageKey`・`html`・`expectCurSha`・`requestId`・`confirmReviewed`・`toRev`（REQ §5.2）、再承認では `revision`・`contentHash`・`variant`・ack の対象。**安全判定に使ってよいのは「サーバーの値と一致するか」の照合だけ**。版の番号・origin・作成者・画像の目録・`changedPages`・`customerVisible` はサーバーが決める。書き出しの印（`afro-studio-export`）は**照合にも権限にも使わない**（画面の確認だけ）。

---

## 2. 判定（依頼された 2 件と NC-HIO-10）

### 2.1 (a) 手直しのページは Claude の点検を通らず ack だけで再承認へ → **SO-SEC-23 の例外として許容する（条件つき）** [DECISION security-engineer]

理由: SO-SEC-23 が防ぐのは **AI が作った**虚偽・連絡先・他社名（SO-T-09）。手直しの本文は社内の担当者が書いたもので、内容の責任は担当者と社内の確認にある（AI の幻覚の層ではない）。費用 0 円の要件（REQ §7.4）とも合う。ただし「人が確認した」を形だけにしないため、次をすべて満たすこと:

1. **ack は内容に結びつける**（SO-SEC-HIO-14）: 依頼の入力の ack は `{pageKey, sha}` の組。サーバーは `changedPages` の各ページについて、写す直前の今の手直しの sha と一致する ack があることを確かめる。1 つでも欠ける・sha が違う → `checks-unacknowledged`。ack は uid・時刻・組と一緒に社内の記録へ（お客様が読む承認記録には置かない）
2. **例外の範囲は変わったページだけ**: 変わっていないページ（sha が根の版と同じ）は、根の版の依頼のときの SO-SEC-23 の結果がそのまま効く。サーバーが sha の一致で判定する（画面の申告を使わない）
3. **連絡先の置き換え（SO-SEC-22）と再検査（SO-SEC-02・05）は省かない**（NC-HIO-10 の判定 2.3）
4. 依頼の画面で、ページごとに「AI の点検はありません」「連絡先の形 n 件」と承認版との比較を出す（ack の前に見せる）
5. 受容リスクとして `SECURITY.md` に記録（§6）。職業安定法・景表法（REQ §15-4）は **LEGAL REVIEW REQUIRED** のまま（結論は出さない）
6. 段階 2 で変わったページだけ Claude の点検を任意で掛けるのは妨げない（必須にはしない）

### 2.2 (b) お客様の読み取りの経路と Rules の分岐 [DECISION security-engineer。式の確定は backend と同期]

**Rules**（`dsgnVerVisible` は子の `aiHtml`・`aiImg`・`designPins` も使うので、ここ 1 か所に足す）:

```
function dsgnVerVisible(g, vid) {
  return (今の 2 分岐のまま)
    || (g.get('status', '') == 'approved'
        && g.get('refine', null) is map
        && g.refine.get('status', '') == 'requested'
        && vid == 'r' + string(g.refine.get('revision', 0)));
}
```

- `is map` で `refine` が無い・`null`・型違いのときに式のエラーにせず false にする（SO-SEC-HIO-10）
- `status == 'approved'` を条件に入れる（あり得ない組み合わせ＝REQ §9A.7 で開かない）
- **目録の get にも `customerVisible` を要求する（この分岐だけ）**: H-2 のとおり今は目録が `customerVisible` を見ないため、internal（アイグラン）の再承認の版の目録（ページ名・`changedPages`・`contentHash`）がお客様に読める。`designVersions/{vid}` の get のお客様の部分を「今の 2 分岐」または「refine の分岐 かつ `resource.data.get('customerVisible', false) == true`」に分ける（旧版・テンプレ版は `customerVisible` を持たないので今の 2 分岐には足さない）
- 取り下げ後（`refine` が空）・下書きに戻した後: refine の分岐は閉じる。承認後は `revision`・`approvedRevision` が r{N+k} になり今の分岐で読める
- **A-HIO-14（承認後に前の承認版を「前の版」として読む）は今の Rules では読めない**。段階 1 では出さない（推奨）。出すなら、サーバーが書く `design.prevApprovedRevision` の 1 項目に対する 4 つ目の分岐で、版の目録の `prevApprovedRevision` を Rules から辿らない。→ product-manager / lead-architect が選ぶ
- **系列（作業中の手直し）は `designVersions/{vid}` の下に置かない**（子の match・将来の `{document=**}` で `dsgnVerVisible` の分岐に入る事故を避ける）。別コレクション（例 `projects/{pid}/designRefine/{rootRev}/…`）に置き、read は `isAdmin() || assigned(pid)`、**監査の記録は `isAdmin() || assignedInternal(pid)`**、write はすべて false（INV-HIO-5 への回答。形は DBA）

**読み取りの経路（画面）**:

- `design.ts` に純関数 `refineVersionToRead(summary)` を足す: `status === 'approved'` かつ `refine?.status === 'requested'` のときだけ `refine.revision`。`designVersionToRead` は変えない（今の承認版の表示を壊さない）
- ポータルは承認版（`approvedRevision`）と再承認の版（`refine.revision`）の 2 つを読み、**どちらも `LiveFrame kind="after"` で、表示の前に毎回 `validateStudioSavedVariant`＋sha の再計算**（SO-SEC-01・03 をそのまま適用。新しい描画部品を作らない）
- 承認の callable はクライアントの `revision` を「`design.refine.revision` と一致するか」の照合にだけ使い、`refine.status === 'requested'`・`contentHash` 一致・`variant === selected`・`customerVisible === true`（本人の承認）を TX で読み直す
- `design.refine` はお客様に見える（H-4）ので、中身は `status`・`revision`・`requestedAt`・`changedPages`（pageKey）・`contentHash` に限る。**`requestedBy`（uid）・ack・系列の版の番号・取り込んだ人は入れない**（社内の記録へ）。今の要約に依頼者の uid がある場合は同じ扱いでよいが、増やさない

### 2.3 NC-HIO-10 → **SAFE 既定として採る: 再承認の版でも `[連絡先]` に置き換える（SO-SEC-22 を変えない）** [DECISION security-engineer。ユーザーが逆を選ぶ場合は SO-SEC-22 の例外として再判定が要る]

- 理由: 再承認の版はお客様に見え、承認後は制作の基準になる。人が入れた番号と AI が作った番号を版の上で区別できない。置き換えないと、承認の画面の「見えている連絡先」が誰の確認も通らずに社外へ出る経路が残る
- 制作は承認版ではなく系列（置き換え前）を書き出して使える（REQ C-02）ので、本当の連絡先は失われない
- 画面: 依頼のときに「n 件はお客様の確認画面では伏せて表示されます」（SO-SEC-HIO-15）

---

## 3. 脅威と統制（HIO-T-NN ↔ HIO-TEST-NN は §4 で 1:1）

### 3.1 取り込み（新しい HTML の入口）

| ID | 脅威 | 重大度 | 統制 SO-SEC-HIO-NN |
|---|---|---|---|
| HIO-T-01 | **保存型 XSS（社内）**: 担当者（または乗っ取られた担当者の端末・他のツールが混ぜた内容）が script・on*・`javascript:`・SVG の能動要素を入れ、admin のスタジオで実行させて権限を奪う | **HIGH** | **SO-SEC-HIO-01** サーバーは画面の処理を信用せず REQ §7.2 S-1〜S-9 を**この順で**全部行う。検査（`checkStudioAiHtml`・`unsafeAfterHtml`）は**関数の差分 0**、自動で消すのは S-2 の列挙だけ。**SO-SEC-HIO-02** 系列の HTML の表示（スタジオの一覧・比較・履歴・プレビューを含む全部）は `LiveFrame kind="after"` だけ。表示の前に sha の再計算と `checkStudioAiHtml` を通し、落ちたら「表示できません」（SO-SEC-03 を系列へ拡張）。系列の文書は Admin SDK の create だけ・Rules の write は false |
| HIO-T-02 | **取り込み前のプレビューでの実行・外部送信**: §7.1 のプレビューは**サーバーの検査の前**の生のファイルを描く。meta refresh・外部画像で担当者の IP・閲覧を外へ知らせる | MEDIUM | **SO-SEC-HIO-03** プレビューは画面で S-2〜S-7 と同じ共有関数（`src/shared/ai` の `checkStudioAiHtml`）を通した後の HTML だけを `LiveFrame`（sandbox=""・`FRAME_CSP` の meta）で描く。検査に落ちたら描かずに codes を出す。`dangerouslySetInnerHTML`・`DOMParser` の結果の DOM 挿入・`window.open`・Blob URL での表示をしない（Grep 0 件） |
| HIO-T-03 | **CSP の無効化・弱化**: ファイル内の別の CSP meta・body の中の CSP meta（効かない位置）で `includes` の検査を通す | MEDIUM | **SO-SEC-HIO-04** S-2 で `meta http-equiv` を全部消してから `PRESENT_AFTER_CSP` の meta を `<head>` の先頭に 1 つだけ入れる。保存の直前に「CSP の meta がちょうど 1 つ・`<head>` の最初の要素・値が完全一致」を確かめる（違えば `no-csp`）。`<head>` が無い文書は拒否か `<head>` を作るかを INV-HIO-1 で決める（どちらでも上の不変条件をテストする）。描画側の sandbox=""・親の `frame-src 'none'` が一次の統制で、これは多層の一つ（SO-SEC-07 のテストを残す） |
| HIO-T-04 | **埋め込みバイト列の持ち込み**: 新しい写真（人物・他社素材）・ポリグロット・巨大画素を `data:image`、任意のフォントを `data:font` で入れ、お客様のブラウザに解析させる | HIGH | **SO-SEC-HIO-05** サーバーは**埋め込みのバイト列を受け取らない**: 正規化後に `data:` が `data:,` 以外で 1 つでも残れば拒否（`image-new`。**`data:font/` も含む**＝H-8 のとおり承認版に無いので AC-HIO-06 を壊さない）。画像は `data-pimg`/`data-pbg` の sha の参照だけで、各 sha が**根の版の `aiImg/{sha}` に存在し**、写すときに SO2-SEC-06〜08・10・11 の再検査（sha・先頭バイト・画素）を通る。**SO-SEC-HIO-06** 画面の B-5（バイト列 → sha）は使いやすさのためだけ: 1 枚 ≤ `STUDIO_IMAGE_LIMITS.eachBytes`、`image/(png|jpeg|webp)` だけ、base64 の文字種を厳密に、デコード後の sha が根の版の目録（`imgHashes`）にあるものだけ参照に戻す。それ以外は戻さずにサーバーで `image-new` になる（デコード・sharp をサーバーで新しく行わない） |
| HIO-T-05 | **解析の DoS**: 300KB の中にタグを大量に置き、検査の二乗（H-7）・正規表現で callable の CPU・時間を使い切る。10MB の元ファイルで画面が固まる | MEDIUM | **SO-SEC-HIO-07** S-1 で `html` の UTF-8 長 ≤ 300KB を**正規化の前に**確かめる（callable の 10MB の上限に頼らない）。最悪形（`<b>` を 300KB 分・属性 1 万個・未閉じの引用符・`<` の連続）で S-2〜S-8 の合計が [TARGET] 2 秒以内に終わることをテストで固定。超えるなら検査の実装を線形にする（**検査の結果は変えない**＝差分のテストで確認）。callable の `timeoutSeconds`・メモリは既存の値を明記。レート制限（REQ §5.1-8）は uid ではなく**案件と uid の両方**で数える |
| HIO-T-06 | **文字コード・正規化のすり抜け**: UTF-16・Shift_JIS・不正な UTF-8・NUL・全角の `＜` などで、画面と検査とブラウザの解釈を食い違わせる | MEDIUM | **SO-SEC-HIO-08** サーバーは受け取った文字列に U+FFFD（デコード失敗の印）・NUL・孤立サロゲートがあれば拒否（`shape`）。`<meta charset>` は S-2 で `utf-8` に固定。検査は正規化の**後の**文字列に掛け、保存するのも同じ文字列（検査した物＝保存した物＝sha の対象） |
| HIO-T-07 | **認可の抜け（IDOR・協力会社・状態）**: 他案件の pid・承認版に無い pageKey・協力会社の uid・お客様のトークンで callable を直接呼ぶ。`affiliation` を自分で書き換える | HIGH | **SO-SEC-HIO-09** 取り込み・戻す・再承認の依頼・取り下げの callable は TX で `accounts/{uid}`（role・status・`affiliation`）と project（`memberUids`・archived・`design`・`build.status`）を読み直し、admin か「`affiliation == 'internal'` の担当」だけ。拒否はすべて `permission-denied`（存在を区別しない）。`affiliation` は Rules でクライアントから変えられないこと（`firestore.rules:132`）をテストで固定。`callableOpts`（App Check）を引き継ぐ。REQ §5.1 の条件 1〜6 は同じ TX |

### 3.2 再承認（お客様に見える経路）

| ID | 脅威 | 重大度 | 統制 |
|---|---|---|---|
| HIO-T-08 | **お客様の読み取りの漏れ**: internal の再承認の版の目録・取り下げた版・系列・監査の記録・`design.refine` の社内向けの値をお客様が読む | **HIGH** | **SO-SEC-HIO-10** §2.2 の Rules（refine の分岐・目録の `customerVisible`・`is map`）。系列は別コレクションでお客様の分岐を書かない。監査の記録は `assignedInternal`。**SO-SEC-HIO-11** `design.refine` の項目は §2.2 の許可リスト（サーバーで組む。テストで項目の集合を固定） |
| HIO-T-09 | **承認の完全性**: お客様が見た物と承認した物が違う（依頼の後に系列が動く・他の revision を指定・variant を変える）／依頼中に制作が進む | HIGH | **SO-SEC-HIO-12** 再承認の版は依頼の TX で作る不変の写し（SO-SEC-04）。承認は `refine.revision`・`contentHash`・`variant === selected` を TX で照合（SO-SEC-19 と同じ型）。依頼中の取り込み・戻すは `refine-pending`、制作の declare/submit/approve は `design-refine-pending`（REQ §9A.5。各 callable の TX で `design.refine` を読む） |
| HIO-T-10 | **写すときの改ざんのすり抜け**: 系列の HTML を（Admin 権限の誤用・将来のバグで）書き換え、検査を通さずにお客様へ出す | HIGH | **SO-SEC-HIO-13** 依頼のときに `copyOne` と同じ順序・同じ関数（検査 → `neutralizeLinks` → `replaceContactsInHtml` → 再検査）で全ページを写す。系列の HTML の sha を再計算して系列の記録と照合（違えば `pages-not-ready`）。画像は根の版の `aiImg` から SO2-SEC-10/11 の再検査を通して写す |
| HIO-T-11 | **AI の点検の欠落による虚偽・連絡先の表示**（§2.1） | MEDIUM（LEGAL REVIEW REQUIRED REQ §15-4） | **SO-SEC-HIO-14** §2.1 の条件 1・2（ack は `{pageKey, sha}`・変わったページ全部・サーバーで照合・社内の記録）。**SO-SEC-HIO-15** 写すときの連絡先の置き換え（SO-SEC-22）を再承認の版にも掛け、件数を依頼の画面に出す（§2.3） |

### 3.3 書き出し（社外へ出るファイル）

| ID | 脅威 | 重大度 | 統制 |
|---|---|---|---|
| HIO-T-12 | **個人情報の持ち出し**: 書き出したファイル（今のサイトの本文由来の氏名・連絡先・人物写真の埋め込み）が担当者の PC・クラウドのエディタ・外部 AI へ出る。既知名マスク（SO-SEC-12）を通らない | MEDIUM（LEGAL REVIEW REQUIRED REQ §15-1） | **SO-SEC-HIO-16** ファイルに pid・会社名・uid・メール・案件名を入れない（印は `v1;r{N};{pageKey};{版};{sha}` だけ。ファイル名も同じ）。画面の注意書き（REQ §12-5）。協力会社には書き出しのボタンを出さない。**受容**: 書き出しはサーバーを通らないので記録は残らず（A-HIO-5）、系列を読める協力会社は同じ HTML を読める＝「協力会社は書き出さない」は UI だけで強制できない（§6） |
| HIO-T-13 | **書き出したファイルを開いたときの実行**: 担当者が自分の PC でファイルを開き、（他のツールで混ざった）script が file:// で動く | LOW | **SO-SEC-HIO-17** 書き出す前に保存物を `checkStudioAiHtml` で再検査し、落ちる版は書き出さない（REQ §8.1）。CSP の meta を先頭に保つ。取り込みで戻ってきた物は HIO-T-01 の統制で止まる |

### 3.4 監査・ログ

| ID | 脅威 | 重大度 | 統制 |
|---|---|---|---|
| HIO-T-14 | **ログ・記録への本文の混入**: HTML・本文・ファイル名・連絡先・ack の自由文がログ・監査の記録・エラーの詳細へ出る | MEDIUM | **SO-SEC-HIO-18** ログと監査の記録は REQ §11 の項目だけ（pid・rev・pageKey・uid・op・result・codes・bytes・refs・fixed の種類・連絡先の件数・durationMs）。`HttpsError` の details も codes と件数だけ。canary（本文・ファイル名・`03-1234-5678`・`a@example.com` を含む HTML で取り込み・拒否・依頼を実行し、ログと記録の全文に出ない）。SO-SEC-27 のテストを拡張 |
| HIO-T-15 | **拒否の多発・総当たりの見逃し** | LOW | **SO-SEC-HIO-19** `unsafe-html` の 1 日 50 件超で WARN（REQ §11.1。設定は platform-engineer）。拒否のログに uid を残す |

---

## 4. 脅威 ↔ テスト（qa-engineer へ。偽申告テストを含む）

置き場は REQ §13（REF / IO / RUL / E2E）に合わせる。**各テストは「わざと違反させて落ちる」側を必ず持つ**。

| テスト | 脅威 | 内容（偽申告・境界） |
|---|---|---|
| HIO-TEST-01 | T-01 | REF: script・`onclick`・`<svg><animate>`・`javascript:`・`<iframe srcdoc>`・`<base>`・`<meta http-equiv=refresh>`・大文字/空白/実体参照で崩した形をそれぞれ取り込み → `unsafe-html`・何も書かれない。画面の検査を通った体で直接 callable に送っても同じ。`checkStudioAiHtml`・`unsafeAfterHtml` の差分 0（Git diff を確認条件に） |
| HIO-TEST-02 | T-01 | REF+E2E: 系列の文書を Admin SDK で script 入りに書き換え → スタジオは「表示できません」、`LiveFrame` 以外の描画が 0（Grep `dangerouslySetInnerHTML`・`innerHTML =` 0 件）、iframe の `sandbox` 属性が `""` |
| HIO-TEST-03 | T-02 | IO+E2E: 外部画像・meta refresh を含むファイルを選ぶ → プレビューは描かれず codes が出る。ネットワークのログに外部への要求 0 件 |
| HIO-TEST-04 | T-03 | REF: CSP meta 2 つ・弱い CSP・body 内の CSP・`<head>` 無し → 保存された HTML の CSP meta がちょうど 1 つ・head の最初・`PRESENT_AFTER_CSP` と完全一致。不変条件を壊した HTML を保存直前の関数に渡すと `no-csp` |
| HIO-TEST-05 | T-04 | REF: 根の版に無い sha の `data-pimg` → `image-missing`。`data:image/png`・`data:image/svg+xml`・`data:font/woff2`・`data:text/html` が残る → 拒否。根の版の sha だけ → 成功し、目録の sha の集合が一致。別の案件の版の sha → `image-missing` |
| HIO-TEST-06 | T-04 | IO: 承認版の画像を埋め込み・`data-pimg` を消したファイル → 参照に戻る。1 バイト違う画像・GIF・SVG・上限超・不正な base64 → 戻さない |
| HIO-TEST-07 | T-05 | REF（性能）: 最悪形 4 種（300KB）で S-2〜S-8 が [TARGET] 2 秒以内。300KB+1 バイト → 正規化の前に `too-large`。11 件目のレート → `rate-limited` |
| HIO-TEST-08 | T-06 | REF: U+FFFD・NUL・孤立サロゲートを含む → `shape`。保存した HTML の sha = 検査した文字列の sha |
| HIO-TEST-09 | T-07 | REF: 協力会社（`affiliation` 無しも）・担当外・お客様・未ログイン・inactive・他案件の pid・承認版に無い pageKey → すべて `permission-denied`（文言が同じ）。RUL: 開発者が自分の `affiliation` を `internal` に変える → 拒否 |
| HIO-TEST-10 | T-08 | RUL: お客様が refine の版（目録・aiHtml・aiImg・pins）を読む: requested＋customerVisible true → 可／customerVisible false → 目録も子も拒否／refine 無し・`null`・文字列・status 違い・`status != 'approved'` → 拒否／取り下げ後 → 拒否。系列・監査の記録 → お客様と担当外は拒否、協力会社は系列可・監査拒否。誰も `design.refine` を書けない |
| HIO-TEST-11 | T-08 | REF: `design.refine` の項目の集合が §2.2 の許可リストと一致（uid・ack・系列の番号が無い） |
| HIO-TEST-12 | T-09 | REF: 依頼の後に系列を変えても版は変わらない。`revision` 違い・`contentHash` 違い・variant 違い・refine が requested でない → 承認を拒否。依頼中の取り込み → `refine-pending`、制作の declare/submit/approve → `design-refine-pending` |
| HIO-TEST-13 | T-10 | REF: 系列の HTML を script 入りに改ざん → `pages-not-ready`（ページ名つき）・版を作らない。系列の記録の sha と中身が違う → 同じ |
| HIO-TEST-14 | T-11 | REF: ack 無し・変わったページの 1 つ欠け・古い sha の ack・変わっていないページだけの ack → `checks-unacknowledged`。正しい ack → 社内の記録に uid・時刻・組が残り、お客様が読む承認記録には無い |
| HIO-TEST-15 | T-11 | REF: 手直しで本物の電話・メールを入れたページ → 再承認の版では `[連絡先]`、系列は元のまま、依頼の応答に件数 |
| HIO-TEST-16 | T-12 | IO: 書き出したファイルに pid・会社名・uid・メール・案件名が無い（文字列の検索）。ファイル名も同じ |
| HIO-TEST-17 | T-13 | IO: 検査に落ちる保存物は書き出されない |
| HIO-TEST-18 | T-14 | REF: canary（§3.4）でログ・監査の記録・エラーの details の全文に canary が 0 件。**canary を一度わざとログへ出す実装にして検出が落ちること**を確認してから戻す |
| HIO-TEST-19 | T-15 | 監視の設定の存在（platform-engineer の確認。リリース前） |

---

## 5. OWASP Top 10（差分）

| 分類 | 判定 |
|---|---|
| A01 アクセス制御 | 確認済み（設計）: SO-SEC-HIO-09・10・11 |
| A02 暗号 | 該当なし（sha256 は完全性の照合だけ。新しい鍵なし） |
| A03 インジェクション（XSS） | 確認済み（設計）: SO-SEC-HIO-01〜05・08・13 |
| A04 安全でない設計 | 確認済み（設計）: §2.1 の例外の条件・SO-SEC-HIO-12 |
| A05 設定 | **未確認**: 本番 Hosting のヘッダ（`frame-src 'none'`）の実物。`firebase.json:43` はリポジトリの値 |
| A06 脆弱な部品 | 該当なし（依存の追加なし。追加するなら `npm audit` を Plan の確認条件に） |
| A07 認証 | 該当なし（既存の Firebase Auth・App Check） |
| A08 完全性 | 確認済み（設計）: SO-SEC-HIO-12・13・14 |
| A09 ログ | 確認済み（設計）: SO-SEC-HIO-18・19 |
| A10 SSRF | 該当なし（サーバーは URL を取りに行かない。画像は根の版から写すだけ。H-11 でサーバー描画なし） |

---

## 6. 受容リスク（`SECURITY.md` へ記録する候補）

| リスク | 受容の理由 | 判断者 |
|---|---|---|
| 手直しの本文の正確さは人の確認（ack）だけ | AI の幻覚の層ではなく社内の担当者の責任。ack は内容（sha）に結びつけ、お客様の再承認がもう一度の確認になる | security-engineer（本書）→ lead-architect 確認。法的な扱いは LEGAL REVIEW REQUIRED |
| 協力会社の「書き出さない」は UI だけ | 系列を読める以上、同じ HTML を手元に写せる。防ぐなら系列の読み取りから協力会社を外す（`assignedInternal`）しかなく、D-HIO-7「見るだけ」と衝突 | **ユーザー**（lead-architect が持ち込む。SO2-SEC-13 と同じ型） |
| 書き出しの記録が残らない（A-HIO-5） | 読み取りの記録は Firestore に無い。必要なら書き出しを callable 経由にして監査を残す（費用・手間が増える） | lead-architect |
| 連絡先の置き換えの残余（要素をまたぐ・CSS content） | SO-SEC-22 の既受容（THREAT_STUDIO_AI_ONLY §6）と同じ。手直しでは人が書くので頻度は上がりうる → ack の画面で件数を見せる | lead-architect |

## 7. 未確認（取り寄せ先）

- 本番 Hosting の CSP ヘッダの実物（`curl -I` の結果）→ platform-engineer
- 本番 Firestore Rules と `firestore.rules` のドリフト（console 編集の有無）→ platform-engineer
- callable の `timeoutSeconds`・メモリの本番値 → backend-engineer（`functions/src` の定義）
- INV-HIO-1（`<head>` が無い文書）・INV-HIO-2（承認版に S-2〜S-4 を掛けて変化が無いか）→ backend のテスト

## 8. 引き渡し

- lead-architect: §2.1 の例外の承認、§2.2 の A-HIO-14 の扱い（段階 1 で出さない推奨）、§6 の受容（協力会社の書き出し）をユーザーへ
- data-backend-architect: 系列は `designVersions` の外（§2.2）、監査の記録の read は `assignedInternal`、`design.refine` の項目の許可リスト、ack の置き場（社内）
- backend-engineer: SO-SEC-HIO-01・04〜09・12〜15・18、Rules の §2.2
- frontend: SO-SEC-HIO-02・03・06・16・17、`refineVersionToRead`
- qa-engineer: §4（HIO-TEST-01〜19。偽申告側を必ず含む）
