# デザイナー知識パック（Designer Knowledge Pack）— 形式と契約

- **Owner**: 形式 = ai-engineer ／ 中身 = ui-ux-designer（一般知識）・自社デザイナー（house）
- **使う所**: /present の「アートディレクション」段（PRM-PRES-ART-001。`docs/design/PLAN_0.61.0_ART_DIRECTION.md`）
- **大事なこと**: ここに書いた文章は **Anthropic（Claude）へ送られ**、それを元に Claude が書いた英文が **Google Stitch へ送られる**。お客様名・案件名・個人名・URL・連絡先・社外秘（NDA の資料）・画像を書かない（house も同じ。r1 S4）

## 1. ファイルの置き場所

| 置き場所 | scope | 誰が書く | 選ばれ方 |
|---|---|---|---|
| `docs/design/knowledge/*.md` | `general` | ui-ux-designer | 毎回ぜんぶ（予算を超えたら priority の低い節から落とす） |
| 同上 | `industry` | ui-ux-designer | 節ごと。brief の語が `keywords` に当たった業種だけ（最大 2 業種） |
| 同上 | `persona` | ui-ux-designer | 節ごと。`choosePresentPersona(brief)` の答えの節だけ |
| 同上 | `role` | ui-ux-designer | 節ごと。案1/2/3 の役割（`resemble` / `middle` / `bold`）の節。3 案分すべて入る |
| `docs/design/knowledge/house/*.md` | `house` | 自社のデザイナー | general と同じ（`industry` の鍵つきの節は industry と同じ規則）。**一般知識と食い違ったら house が優先** |

- ファイルを足す・直すのに **コードの変更は要らない**。手順は ①ファイルを足す ②`npm run knowledge:gen` ③**生成物 `functions/src/present/knowledgeGenerated.ts` も一緒にコミット** ④functions を再デプロイ。デプロイの前に `npm run knowledge:check`（生成物が最新でなければ止まる。`test:functions` からも呼ぶ）（r1 L9）
- **`house/` の追加・変更は code-review を通す**（外部 AI へ送る文が変わるため。r1 S4）
- `README.md` と `_` で始まるファイルは読まない（下書きは `_draft-*.md` か `status: draft`）

## 2. ファイルの形式

UTF-8 の Markdown。先頭に YAML front matter（`---` で囲む。値は 1 行で書ける形だけ）。

```markdown
---
id: industries            # 必須。英小文字・数字・- のみ。全ファイルで一意
version: 0.1.0            # 必須。semver。中身を変えたら上げる（評価の記録に残る）
scope: industry           # 必須。general | industry | persona | role | house
applies_to: [recruiting-childcare, clinic]   # 任意。人が読むための目印（選び方には使わない）
source: "AFRO compiled 2026-12-05"           # 必須。出典（社内資料名・書籍名など。URL は書かない）
token_estimate: 1300      # 任意。目安
priority: 60              # 任意。0〜100。既定 general 50 / role 55 / persona 55 / industry 60 / house 80。予算を超えたら低い方から節ごと落とす
status: active            # 任意。active（既定）| draft（読まない）
sendable_to: [anthropic, google-stitch]  # house だけに書く（必須）。house 以外で書くと生成でエラー（他の scope は常にこの 2 社へ送る）。「この 2 社へ送ってよい」ことを書いた人が確かめた印。house で欠ける・どちらかが無ければ生成でエラー
---
# 見出し（ファイルの題。送らない）

## 節の見出し
<!-- key: recruiting-childcare | keywords: 保育, 幼稚園, 保育士, こども園 -->
- Do: ...（Why: ...）
- Avoid: ...
```

### 節（`## `）の規則

| scope | `<!-- key: ... -->` の行 | key に使える値 |
|---|---|---|
| general / house | 任意（あれば引用の ID に使う。無ければ見出しから slug を作る） | 自由（英小文字・数字・-） |
| industry | **必須**（`##` の直後の行）。`keywords` も必須（1 語以上・日本語可。部分一致） | 自由（例 `recruiting-childcare`）。全ファイルで一意 |
| persona | **必須** | `dynamic` / `storybook` / `natural` / `luxe` |
| role | **必須** | `resemble`（案1）/ `middle`（案2）/ `bold`（案3） |
| house で業種に限る節 | `key: industry:<業種の key>` | 選ばれた業種のときだけ入る |

- 1 節 ≤ 2,500 字、1 ファイル ≤ 8,000 字（超えたら生成でエラー。分ける）
- 書き方: 箇条書き。`Do:` / `Avoid:` / `Why:` で始める。**英語推奨**（Claude が英語のアートディレクションを書き、Stitch へは英語で送るため。日本語の語・例は混ぜてよい）
- 数値は「型」の数値だけ（`8px スケール`・`1.25 倍`・`コントラスト 4.5:1`）。実績・料金・人数など**事実の数字を書かない**（Stitch が本文に写す恐れ）

### 生成（`npm run knowledge:gen`）が拒否するもの

`http` / `www.` / `@`（メール）/ 電話番号の形 / **節の本文（key の注釈の行を除く）の `<` と `>` すべて**（`<script`・`</design_knowledge>`・`</brief>`・`</current_site>`・`</persona>` などタグの偽装を含む。r1 S5）/ 画像（`![`）/ front matter の必須項目の欠け / 一意でない id・key / 上の字数超え / house の `sendable_to` 欠け / house の id・節の key・見出し・本文でお客様名・案件名の一覧（`docs/design/knowledge/_denylist.txt`。リポジトリ外の秘密は置かない）に当たる語（NFKC・大文字小文字を無視）/ house があるのに `_denylist.txt` が無い / house の `industry:<key>` の業種が industry の資料に無い。
→ エラーの行番号を出して止まる（黙って捨てない）。

## 3. 選ばれ方と予算（コードの規則。変えるのは ai-engineer）

1. 選ぶ鍵 = `{ role の 3 つ, persona = choosePresentPersona(brief), industry = brief の語で点数が上位の業種（0〜2 個） }`
   - 業種の点数 = `keywords` の部分一致の数（`impressions`・`audience`・`goal`・`summary`・`mustKeep`・`sections` を見る。outline 本文は見ない）。0 点なら業種の節は入れない
2. 入れる順: house → industry → role → persona → general（同じ scope の中は priority の高い順 → id → 節の順）
3. 予算 **12,000 字**（`PRESENT_ART_LIMITS.knowledgeChars`。r1 で 10,000 → 12,000。v0.2.0 の中身で最大約 10,500 字になるため。計画 §5.2-5）。超えたら priority の低い節から**節ごと**落とす（節の途中で切らない）。落とした節の数はログに出す。house を足すと general の低い節から落ちる
4. パックの版 = 選ばれた `id@version` の一覧 ＋ 本文の sha256 の先頭 12 桁（`kp-xxxxxxxxxxxx`）。run とログに残す（評価の再現用）

## 4. Claude への渡し方（参考）

system の**役割・色・事実を作らない規則の後ろ**に `<design_knowledge>` タグで、`[id#key]` の見出しつきで並べる（r1 S6）。Claude には「判断の根拠にする参考知識。brief・今のサイト・案の役割と矛盾したら役割と brief が優先」「引用した `[id#key]` を refs に書く」と指示する。知識は自社の資料なので参考として扱うが、**上の規則より上には置かない**。
