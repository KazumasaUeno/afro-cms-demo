# 作業記録（records）の索引

> ここは **変更のたびに作る記録** の置き場所と索引です。正式な仕様ではありません（仕様は `docs/system/`・`docs/features/`）。
> 2026-12-09 より前の記録は `docs/reviews/`・`docs/design/reviews/`・`docs/design/*PLAN*.md` にあります。**移動せず**、この索引から参照します（既存の流儀を優先）。

## 種類と置き場所

| 種類（doc_type） | 2026-12-09 以降の置き場所 | 過去の記録 |
|---|---|---|
| 変更影響分析（impact-analysis） | `records/impact/<日付>-<件名>.md` | `reviews/2026-11-28-live-sitemap-impact-analysis.md`、`reviews/2026-11-29-live-design-impact-analysis.md` |
| 実装計画（implementation-plan） | `records/plans/<日付>-<件名>.md` | `design/AI_REQUIREMENTS_PLAN.md`、`design/LIVE_SCHEDULE_PLAN.md`、`design/LIVE_SITEMAP_PLAN.md`・`LIVE_SITEMAP_IMPL_PLAN.md`、`design/LIVE_DESIGN_PLAN.md`・`LIVE_DESIGN_IMPL_PLAN.md`、`design/PRESENT_LIVE_PLAN.md`、`design/ADMIN_FULL_RIGHTS_PLAN.md`、`design/BACKEND_PLAN.md`、`design/PLAN_0.58.0`〜`PLAN_0.63.1_*.md` |
| 計画レビュー | `records/plans/` の同じファイルの末尾、または `records/reviews/` | `reviews/*-plan-review-*.md`、`design/reviews/PLAN_0.63.*_review.md` |
| コードレビュー結果 | `records/reviews/<日付>-<件名>.md` | `reviews/*-code-review.md`、`reviews/2026-11-24-ai-u1-u3.md`、`reviews/2026-11-26-*.md`、`design/reviews/0.63.0_code_review.md` |
| Security Review 結果（security-review-result） | `records/security/<FEAT または日付>.md` | 全体の現状: [`security/SYSTEM.md`](security/SYSTEM.md)。過去: `reviews/*-security-audit.md`、`reviews/2026-11-26-reqdoc-u3-security.md`、`design/reviews/0.63.0_security_review.md` |
| 脅威モデル（変更ごと） | `records/security/<日付>-<件名>-threat-model.md` | 全体: [`../system/threat-model.md`](../system/threat-model.md)。過去: `reviews/*-threat-model.md`、`design/reviews/0.63.1_threat_model.md` |
| QA 結果・単体テスト結果（unit-test-result） | 機能の `features/FEAT-NNN-*/test-spec.md#実行結果` | `reviews/*-qa.md` |
| Acceptance Audit（acceptance-audit） | `records/audits/<FEAT または日付>.md` | `reviews/2026-12-03-0.58.0-after-site-images-acceptance.md` |
| Release Readiness（release-readiness） | `records/release/<日付>.md` | 本番への反映記録は [`../CHANGELOG.md`](../CHANGELOG.md)、手順と段ごとの GO は [`../operations/RUNBOOK_FIREBASE.md`](../operations/RUNBOOK_FIREBASE.md) §6・§9.9 |
| Migration 計画（機能ごと。migration-plan） | `features/FEAT-NNN-*/migration.md`（データ構造を変える変更のときだけ） | 方針と現状: [`../system/data-migration.md`](../system/data-migration.md) |
| プライバシーレビュー（privacy-review） | [`privacy-review.md`](privacy-review.md) | `legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md`、`design/AI_SEND_REDACTION_POLICY.md` |
| その他の判断の記録 | — | `reviews/2026-11-26-deploy-flag-guard.md`、`reviews/2026-11-28-reqdoc-edit-freeze.md`、`reviews/2026-11-30-ai-gates.md`、`design/AI_REVIEW_2026-11-26.md` |

## いつ作るか（変更の規模ごと）

| 記録 | S | M | L | XL |
|---|---|---|---|---|
| 変更影響分析 | 不要 | 必須（軽量） | 必須 | 必須 |
| 実装計画 | 不要 | 不要 | 必須 | 必須 |
| Security Review | 不要 | 該当時 | 該当時 | 必須 |
| 単体テスト結果 | 必須 | 必須 | 必須 | 必須 |
| Acceptance Audit | 不要 | 不要 | 必須 | 必須 |
| Release Readiness | 本番へ出すとき | 本番へ出すとき | 必須 | 必須 |

認証・権限・個人情報・AI への送信・データ削除に触れる変更は、量が小さくても L 以上として扱います。
