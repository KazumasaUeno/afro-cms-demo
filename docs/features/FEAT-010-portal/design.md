---
doc_id: DOC-DSN-FEAT010
doc_type: detailed-design
title: お客様ポータル・承認 詳細設計書
features: [FEAT-010]
version: 0.2.0
status: draft
owner: lead-architect
approver: null
created: 2026-12-09
updated: 2026-12-10
related: [DOC-REQ-FEAT010, DOC-UTS-FEAT010, DOC-DSN-FEAT007, DOC-DSN-FEAT008, DOC-DB-SYSTEM, DOC-PERM-SYSTEM]
code: [src/live/pages/PortalApprovalPage.tsx, src/live/proxyApproval.ts, src/live/portalSitemap.ts, src/live/portalDesign.ts, src/live/repositories.tsx, src/features/portal/**, firestore.rules#approvals]
tests: [tests/unit/adminProxyApproval.test.mjs, tests/unit/livePortalSitemap.test.mjs, tests/unit/livePortalDesign.test.mjs, tests/rules/approvals.test.mjs]
prs: []
superseded_by: null
---
# お客様ポータル・承認 詳細設計書（FEAT-010）

## 1. 概要

| 項目 | 値 |
|---|---|
| 目的 | 4 種類の承認をお客様の 1 画面に集め、管理者の代理承認と同じ証跡で残す |
| 対象要件 | REQ-FEAT010-01〜10 ／ AC-FEAT010-01〜14（[requirements.md](requirements.md)） |
| 範囲 | 含む: /portal/approvals の構成・承認の送り方・代理承認の共通部品 ／ 含まない: 各承認の中身（FEAT-005〜008） |

## 2. 画面とルート

| ルート | 画面 | 根拠 |
|---|---|---|
| `/portal/login` | ログイン（FEAT-001） | [FACT:code src/live/LiveApp.tsx:61-63] |
| `/portal/approvals` | PortalApprovalPage | [FACT:code src/live/LiveApp.tsx:115] |
| `/portal/schedule` | LivePortalSchedulePage（FEAT-006） | [FACT:code src/live/LiveApp.tsx:116] |
| `/portal/chat` | LiveConsultPage（FEAT-009） | [FACT:code src/live/LiveApp.tsx:124] |
| `/design-preview` | LiveDesignPreviewPage（FEAT-008） | [FACT:code src/live/LiveApp.tsx:126] |
| `/portal/build`・`/portal/quality` | LiveBuildPage・LivePortalQualityPage（FEAT-011） | [FACT:code src/live/LiveApp.tsx:118] |
| `/portal/pages`・`/portal/news`・`/portal/publish` | LiveCmsPage・LivePublishApprovalsPage（FEAT-013） | [FACT:code src/live/LiveApp.tsx:121] |
| `/portal/reports` | LivePortalReportsPage（FEAT-014） | [FACT:code src/live/LiveApp.tsx:123] |

`src/features/portal/` の PortalHomePage・PortalSignagePage は live のルートに無い（demo だけ）。PortalQualityPage・PortalReportsPage・PublishApprovalsPage は props だけの View（PortalQualityView 等）に分けられ、live の画面は View だけを使う（demo の container は使わない）[FACT:code src/live/LiveApp.tsx:115-126] [INFERENCE: tests/unit/stg58UiQuality.test.mjs:45 の検査名から]。メニューの項目は liveNav.ts（下部タブは LIVE_BOTTOM_MAX＝4）[FACT:code src/live/liveNav.ts:80]。

### PortalApprovalPage の区画

| 区画 | 部品 | 読むデータ | 根拠 |
|---|---|---|---|
| 要件定義書 | ReqDocTabs・ReqDocShell・ProposalView(client) | requirements/current | [FACT:code src/live/pages/PortalApprovalPage.tsx:63-70] |
| スケジュール | ScheduleApproval | schedule 要約・current・承認の写し | [FACT:code src/live/pages/PortalApprovalPage.tsx:87-100] |
| サイトマップ | SitemapApproval → SitemapApprovalSection | sitemap 要約・版文書 | [FACT:code src/live/pages/PortalApprovalPage.tsx:170-177] |
| トップデザイン | DesignApproval → DesignApprovalSection | design 要約・版文書 | [FACT:code src/live/pages/PortalApprovalPage.tsx:286-295] |
| 承認の履歴 | ApprovalHistory | approvals | [FACT:code src/live/pages/PortalApprovalPage.tsx:76] |
| 後の段階への入口 | LaterStepEntries（LATER_STEP_ENTRIES の 3 件。リンクだけでデータは読まない） | — | [FACT:code src/live/pages/PortalApprovalPage.tsx:254] [FACT:code src/live/laterSteps.ts:2] |

段階（準備中・承認待ち・承認済み）は demo と共通の approvalSteps で決め、live の値は liveProjectView で組む [FACT:code src/live/pages/PortalApprovalPage.tsx:198-200]。

## 3. 承認の送り方

```mermaid
sequenceDiagram
  actor C as お客様
  participant P as ポータル
  participant DB as Firestore / callable
  C->>P: 承認する
  P->>P: shown = 表示中の revision・contentHash（＋案）
  C->>P: 確認ダイアログで承認
  P->>P: 送る前に shown と最新の要約を比べる
  P->>DB: 要件・スケジュール・サイトマップ: runTransaction（記録＋要約） / デザイン: transitionDesign
  DB-->>P: Rules / callable が照合
```

| ID | 手順 | 根拠 |
|---|---|---|
| DSN-FEAT010-01 | 押した時点の表示を shown に固定し、ダイアログの間に変わったら送らない | [FACT:code src/live/pages/PortalApprovalPage.tsx:202-211] |
| DSN-FEAT010-02 | 二重送信は busyRef で止める | [FACT:code src/live/pages/PortalApprovalPage.tsx:203] |
| DSN-FEAT010-03 | 本人の承認と代理承認は同じ関数 approveAs を通る（記録の side・proxy・note だけが違う） | [FACT:code src/live/repositories.tsx:787-789] [FACT:code src/live/sitemap.ts:198-203] |
| DSN-FEAT010-04 | Rules は同じ書き込みの承認記録を getAfter で読み、本人／代理の形を照合する | [FACT:code firestore.rules:250-261] [FACT:code firestore.rules:955-960] |

## 4. 代理承認（共通部品 `src/live/proxyApproval.ts`）

| 関数 | 役割 | 根拠 |
|---|---|---|
| cleanProxyNote | 改行・タブを空白にし、向きの制御・C0・DEL を除いて trim | [FACT:code src/live/proxyApproval.ts:11-14] |
| proxyNoteLength | コードポイントで数える（Rules と同じ） | [FACT:code src/live/proxyApproval.ts:17] |
| validateProxyNote | 空 → 入力を促す、200 字超 → 拒否 | [FACT:code src/live/proxyApproval.ts:20-24] |
| proxyVersionOk | ダイアログを開いた時点の確認依頼の日時と一致するときだけ可 | [FACT:code src/live/proxyApproval.ts:26-27] |

画面側の検査は先回りで、正はサーバー（Rules の reProxyNote・reNoteControl、transitionDesign の noteOf）[FACT:code firestore.rules:667-668] [FACT:code functions/src/design/transition.ts:59-67]。
代理承認のボタンは各機能の管理者画面にある（要件定義書: ProposalView、スケジュール: LiveSchedulePage、サイトマップ: LiveSitemapPage、デザイン: LiveDesignStudioPage）[FACT:code src/live/pages/LiveSitemapPage.tsx:247-250]。

## 5. 承認の記録（approvals）
定義の正は `docs/system/database.md#approvals`。ID は `{kind}-r{revision}-{action}` で冪等キーを兼ねる。

| kind | 本人の承認 | 代理承認 | 書く場所 | 根拠 |
|---|---|---|---|---|
| requirements | `requirements-rN-approve`・side client | 同じ ID・side afro・proxy true・note | クライアント（Rules） | [FACT:code firestore.rules:49] [FACT:code firestore.rules:669-680] |
| schedule | `schedule-rN-approve` | 同じ ID・proxy | クライアント（Rules） | [FACT:code firestore.rules:708] |
| sitemap | `sitemap-rN-approve`・contentHash | 同じ ID・proxy・note | クライアント（Rules） | [FACT:code firestore.rules:984-994] |
| design | `design-rN-approve`・contentHash・variant | `design-rN-proxyApprove`（action は approve） | callable | [FACT:code functions/src/design/transition.ts:107] [FACT:code functions/src/design/transition.ts:157] |

追記のみ・admin を含め更新削除不可 [FACT:code firestore.rules:503-507]。

## 6. 例外処理

| ID | 状況 | 表示 | 根拠 |
|---|---|---|---|
| DSN-FEAT010-30 | 版が変わった | 「内容が変わりました。最新を読み込みました」 | [FACT:code src/live/sitemap.ts:212] |
| DSN-FEAT010-31 | 代理の時点で確認依頼が更新された | 「サイトマップが更新されました。内容を確認し直してから代理で承認してください」 | [FACT:code src/live/repositories.tsx:802-804] |
| DSN-FEAT010-32 | 本人と代理が交差 | 「お客様がすでに承認しています」／「アフロがすでに代理で承認しています」 | [FACT:code src/live/repositories.tsx:789] |
| DSN-FEAT010-33 | 権限なし | 「権限がありません（担当が変わった・アーカイブされた…）」 | [FACT:code src/live/repositories.tsx:751-754] |

## 7. live と demo の違い
demo には品質・レポート・サイネージ・公開承認などのポータル画面があるが、live は 確認・承認／スケジュール／相談 だけ [FACT:code src/live/LiveApp.tsx:115-124]。live の承認区画は demo と同じ部品（SitemapApprovalSection・DesignApprovalSection・StepCard）を使う [FACT:code src/live/pages/PortalApprovalPage.tsx:15]。

## 未決定事項

| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-353 | NON-BLOCKING | デザインだけ代理承認の記録 ID の形が違う | FEAT-008 参照 | [FACT:code functions/src/design/transition.ts:107] |
| Q-359 | IMPORTANT | お客様の差し戻し操作の要否 | requirements.md 参照 | 同左 |

## 変更履歴

| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
| 2026-12-10 | 0.2.0 | §2 ルート・区画の追加、demo だけの画面の記述を修正、行番号の更新 | 2093672 以降の段階 5〜8 の追加を反映 | | |
