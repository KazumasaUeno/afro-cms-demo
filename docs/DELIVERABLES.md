---
doc_id: DOC-DOCREG-SYSTEM
doc_type: document-register
title: アフロCMS 資料台帳（DELIVERABLES）
features: [SYSTEM]
version: 0.2.0
status: draft
owner: delivery-manager
approver: null
created: 2026-11-05
updated: 2026-12-10
related: [DOC-README-SYSTEM, DOC-FEAT-SYSTEM]
code: []
tests: []
prs: []
superseded_by: null
---

# DELIVERABLES — 資料台帳

| 項目 | 値 |
|---|---|
| 対象アプリ / 顧客 | アフロCMS（自社製品。初回導入: Aigran 案件） |
| 案件種別 | 本番運用（販売予定の自社製品） |
| プリセット | ⑤ 本番運用セット（2026-12-09 に「デモ」から変更） |
| 決定日 | 2026-11-05（デモ）→ 2026-12-09（販売に向けて変更） |
| 決めた人 | ユーザー（返事の要点: 「デモのため作らない予定だったが、販売する方向にかわったため作成しなければいけない」「まずはAを作って」）／ lead-architect（判定） |
| 規模 / リスク | XL ／ 認証・権限・個人情報・外部 AI への送信・本番データ |
| 台帳の場所 | `app`（このリポジトリの `docs/DELIVERABLES.md`。`docs/.doc-profile.json` と一致） |
| 承認者（代理） | ユーザー（プロダクトオーナー）。代理は未指名 [OPEN Q-003] |

> 判断の経緯: [ADR-0001](decisions/ADR-0001-formal-docs-for-sale.md)。種別の正は体制側の資料カタログ（`doc-catalog.json`）。
> **状態**: 作成済み（draft）＝ AI がコードから書き起こし、承認前。approved にできるのはユーザーだけ。

## 計画（PLAN）— A: 必須（REQUIRED）24 種類

| doc_id | type | 成果物 | 区分 | 選択 | 判定理由 | 担当 | 所在 | 状態 | 備考 |
|---|---|---|---|---|---|---|---|---|---|
| DOC-README-SYSTEM | project-overview | 資料の入口 | 外部納品 | 必須 | customer かつ XL | lead-architect | [README.md](README.md) | draft | |
| DOC-DOCREG-SYSTEM | document-register | 資料台帳 | 内部品質 | 必須 | XL | delivery-manager | このファイル | draft | |
| DOC-FEAT-SYSTEM | feature-list | 機能一覧・担当表 | 外部納品 | 必須 | XL | product-manager | [FEATURES.md](FEATURES.md) | draft | FEAT 番号は仮 [OPEN Q-001] |
| DOC-REQ-FEAT001〜016 | requirements-spec | 要件定義書（機能ごと） | 外部納品 | 必須 | XL | requirements-architect | `docs/features/FEAT-*/requirements.md` | draft | FEAT-011・013・014 は live の動作（2026-12-10 更新）。FEAT-012・015・016 は demo 版から読み取り（FEAT-012 は live の「段階6を飛ばす」動作も記載） |
| DOC-PERM-SYSTEM | permissions | 権限一覧 | 外部納品 | 必須 | XL | requirements-architect | [system/permissions.md](system/permissions.md) | draft | |
| DOC-ARCH-SYSTEM | system-architecture | システム構成図 | 外部納品 | 必須 | XL | lead-architect | [system/architecture.md](system/architecture.md) | draft | |
| DOC-API-SYSTEM | api-spec | API 仕様書 | 外部納品 | 必須 | has_api かつ XL | backend-engineer | [system/api.md](system/api.md) | draft | Cloud Functions（callable）の一覧 |
| DOC-DSN-FEAT001〜011・013・014 | detailed-design | 詳細設計書（機能ごと） | 外部納品 | 必須 | XL | lead-architect | `docs/features/FEAT-*/design.md` | draft | FEAT-012（live に処理なし）・015・016（live なし）は作らない。live で動き出したら作る |
| DOC-DB-SYSTEM | db-design | DB 設計書 | 外部納品 | 必須 | has_db かつ XL | data-backend-architect | [system/database.md](system/database.md) | draft | |
| DOC-DB-SYSTEM#テーブル定義 | table-definitions | テーブル定義 | 外部納品 | 必須 | has_db かつ XL | database-engineer | `docs/system/database.md#テーブル定義` | draft | DB 設計書の節 |
| DOC-DMIG-SYSTEM | data-migration-plan | データ移行計画 | 外部納品 | 必須 | has_db・production・XL | database-engineer | [system/data-migration.md](system/data-migration.md) | draft | |
| （機能ごと） | migration-plan | Migration 計画 | 内部品質 | 必須 | has_db かつ XL | database-engineer | `features/FEAT-NNN-*/migration.md` | DEFERRED（次の変更・リリース時に作成。ユーザー決定 2026-12-10） | データ構造を変える変更のたびに作る。方針は DOC-DMIG-SYSTEM |
| DOC-PRIV-SYSTEM | privacy-review | プライバシーレビュー | 内部品質 | 必須 | has_personal_data かつ XL | security-engineer | [records/privacy-review.md](records/privacy-review.md) | draft | 法的な結論は LEGAL REVIEW REQUIRED |
| DOC-SECRV-SYSTEM | security-review-result | Security Review 結果 | 内部品質 | 必須 | XL | security-engineer | [records/security/SYSTEM.md](records/security/SYSTEM.md) | draft | 現状全体の点検。過去分は records/README |
| DOC-THR-SYSTEM | threat-model | 脅威モデル | 内部品質 | 必須 | XL | security-engineer | [system/threat-model.md](system/threat-model.md) | draft | 段階5〜8 は別ブランチの脅威モデル |
| DOC-UTS-FEAT001〜011・013・014 | unit-test-spec | 単体テスト仕様書 | 内部品質 | 必須 | XL | qa-engineer | `docs/features/FEAT-*/test-spec.md#単体テスト` | draft | |
| DOC-UTS-FEAT001〜011・013・014#結合 | integration-test-spec | 結合テスト仕様書 | 内部品質 | 必須 | XL かつ has_api | qa-engineer | `docs/features/FEAT-*/test-spec.md#結合` | draft | |
| （test-spec#実行結果） | unit-test-result | 単体テスト結果 | 外部納品 | 必須 | XL | qa-engineer | `docs/features/FEAT-*/test-spec.md#実行結果` | 一部 | 2026-12-09 に unit を実行。rules・functions はエミュレータが要るため未実施 |
| DOC-ADR-SYSTEM | adr | ADR | 内部品質 | 必須 | XL | lead-architect | [decisions/README.md](decisions/README.md) | draft | 過去の判断は設計メモ内（索引あり） |
| （変更ごと） | impact-analysis | 変更影響分析 | 内部品質 | 必須 | XL | impact-analyzer | [reviews/2026-11-29-live-design-impact-analysis.md](reviews/2026-11-29-live-design-impact-analysis.md)（最新。今後は `records/impact/`） | DEFERRED（次の変更・リリース時に作成。ユーザー決定 2026-12-10） | [records/README.md](records/README.md) |
| （変更ごと） | implementation-plan | 実装計画 | 内部品質 | 必須 | XL | lead-architect | [design/LIVE_DESIGN_IMPL_PLAN.md](design/LIVE_DESIGN_IMPL_PLAN.md)（最新の live 実装計画。今後は `records/plans/`） | DEFERRED（次の変更・リリース時に作成。ユーザー決定 2026-12-10） | 同上 |
| （変更ごと） | acceptance-audit | Acceptance Audit | 内部品質 | 必須 | XL | acceptance-auditor | [reviews/2026-12-03-0.58.0-after-site-images-acceptance.md](reviews/2026-12-03-0.58.0-after-site-images-acceptance.md)（今後は `records/audits/`） | DEFERRED（次の変更・リリース時に作成。ユーザー決定 2026-12-10） | 同上 |
| （リリースごと） | release-readiness | Release Readiness | 内部品質 | 必須 | production かつ XL | lead-architect | `records/release/` | DEFERRED（次の変更・リリース時に作成。ユーザー決定 2026-12-10） | 反映記録は CHANGELOG |
| DOC-RB-SYSTEM | rollback-procedure | Rollback 手順 | 外部納品 | 必須 | production かつ XL | platform-engineer | [system/runbooks.md#rollback](system/runbooks.md) | draft | 手順の実地確認は未実施 |
| DOC-OQ-SYSTEM | open-questions | 未決定事項一覧 | 外部納品 | 推奨 | A の作成で必要になったため | delivery-manager | [system/open-questions.md](system/open-questions.md) | draft | |

## 資料ごとの所在（機能別）

| doc_id | type | 成果物 | 区分 | 選択 | 判定理由 | 担当 | 所在 | 状態 | 備考 |
|---|---|---|---|---|---|---|---|---|---|
| DOC-DSN-FEAT001 | detailed-design | 認証・ログイン 詳細設計書 | 外部納品 | 必須 | XL | — | [features/FEAT-001-auth/design.md](features/FEAT-001-auth/design.md) | draft | |
| DOC-REQ-FEAT001 | requirements-spec | 認証・ログイン 要件定義書 | 外部納品 | 必須 | XL | — | [features/FEAT-001-auth/requirements.md](features/FEAT-001-auth/requirements.md) | draft | |
| DOC-UTS-FEAT001 | unit-test-spec | 認証・ログイン テスト仕様書（単体・結合） | 内部品質 | 必須 | XL | — | [features/FEAT-001-auth/test-spec.md](features/FEAT-001-auth/test-spec.md) | draft | |
| DOC-DSN-FEAT002 | detailed-design | ユーザー・権限管理 詳細設計書 | 外部納品 | 必須 | XL | — | [features/FEAT-002-users/design.md](features/FEAT-002-users/design.md) | draft | |
| DOC-REQ-FEAT002 | requirements-spec | ユーザー・権限管理 要件定義書 | 外部納品 | 必須 | XL | — | [features/FEAT-002-users/requirements.md](features/FEAT-002-users/requirements.md) | draft | |
| DOC-UTS-FEAT002 | unit-test-spec | ユーザー・権限管理 テスト仕様書（単体・結合） | 内部品質 | 必須 | XL | — | [features/FEAT-002-users/test-spec.md](features/FEAT-002-users/test-spec.md) | draft | |
| DOC-DSN-FEAT003 | detailed-design | 案件管理・ダッシュボード・タスク 詳細設計書 | 外部納品 | 必須 | XL | — | [features/FEAT-003-projects/design.md](features/FEAT-003-projects/design.md) | draft | |
| DOC-REQ-FEAT003 | requirements-spec | 案件管理・ダッシュボード・タスク 要件定義書 | 外部納品 | 必須 | XL | — | [features/FEAT-003-projects/requirements.md](features/FEAT-003-projects/requirements.md) | draft | |
| DOC-UTS-FEAT003 | unit-test-spec | 案件管理・ダッシュボード・タスク テスト仕様書（単体・結合） | 内部品質 | 必須 | XL | — | [features/FEAT-003-projects/test-spec.md](features/FEAT-003-projects/test-spec.md) | draft | |
| DOC-DSN-FEAT004 | detailed-design | 営業プレゼン（ライブ提案）詳細設計書 | 外部納品 | 必須 | XL | — | [features/FEAT-004-present/design.md](features/FEAT-004-present/design.md) | draft | |
| DOC-REQ-FEAT004 | requirements-spec | 営業プレゼン（ライブ提案）要件定義書 | 外部納品 | 必須 | XL | — | [features/FEAT-004-present/requirements.md](features/FEAT-004-present/requirements.md) | draft | |
| DOC-UTS-FEAT004 | unit-test-spec | 営業プレゼン（ライブ提案）テスト仕様書（単体・結合） | 内部品質 | 必須 | XL | — | [features/FEAT-004-present/test-spec.md](features/FEAT-004-present/test-spec.md) | draft | |
| DOC-DSN-FEAT005 | detailed-design | ヒアリング・要件定義書 詳細設計書 | 外部納品 | 必須 | XL | — | [features/FEAT-005-requirements/design.md](features/FEAT-005-requirements/design.md) | draft | |
| DOC-REQ-FEAT005 | requirements-spec | ヒアリング・要件定義書 要件定義書 | 外部納品 | 必須 | XL | — | [features/FEAT-005-requirements/requirements.md](features/FEAT-005-requirements/requirements.md) | draft | |
| DOC-UTS-FEAT005 | unit-test-spec | ヒアリング・要件定義書 テスト仕様書（単体・結合） | 内部品質 | 必須 | XL | — | [features/FEAT-005-requirements/test-spec.md](features/FEAT-005-requirements/test-spec.md) | draft | |
| DOC-DSN-FEAT007 | detailed-design | サイトマップ 詳細設計書 | 外部納品 | 必須 | XL | — | [features/FEAT-007-sitemap/design.md](features/FEAT-007-sitemap/design.md) | draft | |
| DOC-REQ-FEAT007 | requirements-spec | サイトマップ 要件定義書 | 外部納品 | 必須 | XL | — | [features/FEAT-007-sitemap/requirements.md](features/FEAT-007-sitemap/requirements.md) | draft | |
| DOC-UTS-FEAT007 | unit-test-spec | サイトマップ テスト仕様書（単体・結合） | 内部品質 | 必須 | XL | — | [features/FEAT-007-sitemap/test-spec.md](features/FEAT-007-sitemap/test-spec.md) | draft | |
| DOC-DSN-FEAT008 | detailed-design | デザイン 詳細設計書 | 外部納品 | 必須 | XL | — | [features/FEAT-008-design/design.md](features/FEAT-008-design/design.md) | draft | |
| DOC-REQ-FEAT008 | requirements-spec | デザイン 要件定義書 | 外部納品 | 必須 | XL | — | [features/FEAT-008-design/requirements.md](features/FEAT-008-design/requirements.md) | draft | |
| DOC-UTS-FEAT008 | unit-test-spec | デザイン テスト仕様書（単体・結合） | 内部品質 | 必須 | XL | — | [features/FEAT-008-design/test-spec.md](features/FEAT-008-design/test-spec.md) | draft | |
| DOC-DSN-FEAT009 | detailed-design | 相談チャット 詳細設計書 | 外部納品 | 必須 | XL | — | [features/FEAT-009-consult/design.md](features/FEAT-009-consult/design.md) | draft | |
| DOC-REQ-FEAT009 | requirements-spec | 相談チャット 要件定義書 | 外部納品 | 必須 | XL | — | [features/FEAT-009-consult/requirements.md](features/FEAT-009-consult/requirements.md) | draft | |
| DOC-UTS-FEAT009 | unit-test-spec | 相談チャット テスト仕様書（単体・結合） | 内部品質 | 必須 | XL | — | [features/FEAT-009-consult/test-spec.md](features/FEAT-009-consult/test-spec.md) | draft | |
| DOC-DSN-FEAT010 | detailed-design | お客様ポータル・承認 詳細設計書 | 外部納品 | 必須 | XL | — | [features/FEAT-010-portal/design.md](features/FEAT-010-portal/design.md) | draft | |
| DOC-REQ-FEAT010 | requirements-spec | お客様ポータル・承認 要件定義書 | 外部納品 | 必須 | XL | — | [features/FEAT-010-portal/requirements.md](features/FEAT-010-portal/requirements.md) | draft | |
| DOC-UTS-FEAT010 | unit-test-spec | お客様ポータル・承認 テスト仕様書（単体・結合） | 内部品質 | 必須 | XL | — | [features/FEAT-010-portal/test-spec.md](features/FEAT-010-portal/test-spec.md) | draft | |
| DOC-REQ-FEAT011 | requirements-spec | 品質管理（段階5）要件定義書 | 外部納品 | 必須 | XL | — | [features/FEAT-011-quality/requirements.md](features/FEAT-011-quality/requirements.md) | draft | |
| DOC-DSN-FEAT011 | detailed-design | 品質管理（段階5）・制作の完了 詳細設計書 | 外部納品 | 必須 | XL | — | [features/FEAT-011-quality/design.md](features/FEAT-011-quality/design.md) | draft | 2026-12-10 新規 |
| DOC-UTS-FEAT011 | unit-test-spec | 品質管理（段階5）・制作の完了 テスト仕様書（単体・結合） | 内部品質 | 必須 | XL | — | [features/FEAT-011-quality/test-spec.md](features/FEAT-011-quality/test-spec.md) | draft | 2026-12-10 新規 |
| DOC-REQ-FEAT012 | requirements-spec | リリース（段階6）要件定義書 | 外部納品 | 必須 | XL | — | [features/FEAT-012-release/requirements.md](features/FEAT-012-release/requirements.md) | draft | |
| DOC-REQ-FEAT013 | requirements-spec | CMS 運用（段階7）要件定義書 | 外部納品 | 必須 | XL | — | [features/FEAT-013-cms/requirements.md](features/FEAT-013-cms/requirements.md) | draft | |
| DOC-DSN-FEAT013 | detailed-design | CMS 運用（段階7） 詳細設計書 | 外部納品 | 必須 | XL | — | [features/FEAT-013-cms/design.md](features/FEAT-013-cms/design.md) | draft | 2026-12-10 新規 |
| DOC-UTS-FEAT013 | unit-test-spec | CMS 運用（段階7） テスト仕様書（単体・結合） | 内部品質 | 必須 | XL | — | [features/FEAT-013-cms/test-spec.md](features/FEAT-013-cms/test-spec.md) | draft | 2026-12-10 新規 |
| DOC-REQ-FEAT014 | requirements-spec | 改善・AI 診断（段階8）要件定義書 | 外部納品 | 必須 | XL | — | [features/FEAT-014-insights/requirements.md](features/FEAT-014-insights/requirements.md) | draft | |
| DOC-DSN-FEAT014 | detailed-design | 改善・AI 診断（段階8） 詳細設計書 | 外部納品 | 必須 | XL | — | [features/FEAT-014-insights/design.md](features/FEAT-014-insights/design.md) | draft | 2026-12-10 新規 |
| DOC-UTS-FEAT014 | unit-test-spec | 改善・AI 診断（段階8） テスト仕様書（単体・結合） | 内部品質 | 必須 | XL | — | [features/FEAT-014-insights/test-spec.md](features/FEAT-014-insights/test-spec.md) | draft | 2026-12-10 新規 |
| DOC-REQ-FEAT015 | requirements-spec | サイネージ 要件定義書 | 外部納品 | 必須 | XL | — | [features/FEAT-015-signage/requirements.md](features/FEAT-015-signage/requirements.md) | draft | |
| DOC-REQ-FEAT016 | requirements-spec | 設定 要件定義書 | 外部納品 | 必須 | XL | — | [features/FEAT-016-settings/requirements.md](features/FEAT-016-settings/requirements.md) | draft | |
| DOC-DSN-FEAT006 | detailed-design | スケジュール・WBS 詳細設計書 | 外部納品 | 必須 | XL | — | [features/FEAT-006-schedule/design.md](features/FEAT-006-schedule/design.md) | draft | |
| DOC-REQ-FEAT006 | requirements-spec | スケジュール・WBS 要件定義書 | 外部納品 | 必須 | XL | — | [features/FEAT-006-schedule/requirements.md](features/FEAT-006-schedule/requirements.md) | draft | |
| DOC-UTS-FEAT006 | unit-test-spec | スケジュール・WBS テスト仕様書（単体・結合） | 内部品質 | 必須 | XL | — | [features/FEAT-006-schedule/test-spec.md](features/FEAT-006-schedule/test-spec.md) | draft | |

## 計画 — B: 推奨（69 種類）・任意（62 種類）

未判断。A の確認後に選ぶ（ユーザー「まずはAを作って」2026-12-09）。

## 既存の成果物（2026-11-05 デモのプリセットで決めたもの）

| 成果物 | 区分 | 状態 |
|---|---|---|
| 起動できる React アプリ（主要 9 画面） | 必須 | 完了 |
| README（起動手順・実装済み機能・未実装機能） | 必須 | 完了（リポジトリのルート `README.md`。live 版の説明は不足 [OPEN Q-004]） |
| CHANGELOG | 必須 | 完了 |
| DESIGN.md（デザイントークンと動きの分担） | 推奨 | 完了 |
| ~~要件定義書・設計書・テスト仕様書~~ | ~~対象外~~ | 2026-12-09 に「作る」へ変更（上の計画表） |
