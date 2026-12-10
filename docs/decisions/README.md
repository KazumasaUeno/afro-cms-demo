---
doc_id: DOC-ADR-SYSTEM
doc_type: adr
title: アフロCMS 設計判断の記録（ADR）索引
features: [SYSTEM]
version: 0.1.0
status: draft
owner: lead-architect
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-README-SYSTEM, DOC-DOCREG-SYSTEM]
code: []
tests: []
prs: []
superseded_by: null
---
# 設計判断の記録（ADR）

> このアプリでだけ有効な判断を 1 件 1 ファイル（`ADR-NNNN-<件名>.md`）で残します。
> 2026-12-09 より前の判断は、各設計メモの中にあります（下の「過去の判断の所在」）。**一括で ADR に書き直していません。** 必要になったものから ADR に起こします。

## 一覧

| ADR | 件名 | 日付 | 状態 |
|---|---|---|---|
| [ADR-0001](ADR-0001-formal-docs-for-sale.md) | 販売に向けて正式資料を整備する | 2026-12-09 | 採用 |
| [ADR-0002](ADR-0002-skip-release-stage-live.md) | live 版では段階6（リリース）を使わない | 2026-12-09 | 採用 |

## 過去の判断の所在

| 領域 | 判断が書かれている資料 |
|---|---|
| バックエンドに Firebase を使う | `../design/BACKEND_PLAN.md`、`../design/BACKEND_FIREBASE.md` |
| AI の提供元・モデルの選定 | `../design/AI_PROVIDER_COMPARISON_2026-11-24.md`、`../design/AI_ROUTER.md` |
| AI へ送る情報の制限 | `../design/AI_SEND_REDACTION_POLICY.md` |
| AI の生出力の期限削除 | `../design/AI_DRAFT_PURGE.md` |
| 管理者の権限の範囲 | `../design/ADMIN_FULL_RIGHTS_PLAN.md` |
| 公開先を AWS にする方向（段階7） | `../design/AWS_HOSTING_COST_2026-12.md` |
| 機能ごとの決定（NC・DEC と書かれた節） | `../design/LIVE_*_PLAN.md`、`../design/PRESENT_LIVE_PLAN.md`、`../design/PLAN_0.*.md` |
