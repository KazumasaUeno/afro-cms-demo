# AI の外部送信に関する法務の判断の記録

> この文書は **ユーザーの判断の記録**であり、AI が法的結論を出したものではない（LEGAL REVIEW REQUIRED の扱いは各計画書に従う）。
> deploy の関門（`scripts/deploy-firebase.mjs`）は、行頭の `AI-SCOPE:` 行で対象ごとに判断の有無を確かめる。**この文書に書かれていない対象は、判断されていない。**

## 1. ライブ営業プレゼン（`/present`。`docs/design/PRESENT_LIVE_PLAN.md` §11 NC-3）

AI-SCOPE: present

- 判断日: **2026-12-02**
- 判断者: **ユーザー**（記録: lead-architect）
- 判断の内容: ライブ営業プレゼン機能（`PRESENT_AI_MODE=on`）で、**見込み客のサイトの内容**と**ヒアリングの回答**を **Google Stitch** と **Anthropic** へ送ることを受け入れる
- 前提として受け入れた未確認事項・制約:
  - Stitch の規約上の**学習利用・保持期間は未確認**（[UNKNOWN]。事実の記録は `docs/design/AI_ROUTER.md` の Google Stitch の節、verifiedAt 2026-12-01）
  - **Stitch 側のプロジェクトは削除できない**（削除 API が無い）。画面の「履歴削除」が消すのは**当社のシステム内のデータだけ**であり、Stitch 側に送った内容は残りうる
- 費用の上限: **1 回あたり 1,000 円**、**月 10,000 円**（`src/shared/ai/presentContract.ts` の `PRESENT_CAPS.runJpy` / `PRESENT_CAPS.monthJpy`。変更はユーザー確認）

## 2. この記録が対象にしないもの

次の AI 機能は、**この記録では法務の判断が済んでいない**（それぞれ別の判断と、対応する `AI-SCOPE:` 行が要る）:

- 要件定義書の AI 下書き（`AI_REQUIREMENTS_MODE`。対象名 `requirements`）
- サイトマップの AI 下書き（`AI_SITEMAP_MODE`。対象名 `sitemap`）
- デザインの AI 文言（`AI_DESIGN_MODE`。対象名 `design`）

注意: 現在の deploy の関門 `checkAiLegalClearance` は、`AI_REQUIREMENTS_MODE=on` について**このファイルの存在だけ**を見ている（`docs/TODO.md` に修正を記録）。この記録の存在を、要件定義書の AI のお客様公開の判断として扱わないこと。
