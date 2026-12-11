---
doc_id: DOC-OQ-SYSTEM
doc_type: open-questions
title: アフロCMS 未決定事項一覧（OPEN_QUESTIONS）
features: [SYSTEM]
version: 0.2.1
status: draft
owner: delivery-manager
approver: null
created: 2026-12-09
updated: 2026-12-11
related: [DOC-README-SYSTEM, DOC-DOCREG-SYSTEM]
code: []
tests: []
prs: []
superseded_by: null
---
# 未決定事項一覧（OPEN_QUESTIONS）

> 正式資料の本文にある `[OPEN Q-xxx]` の一覧です。**決めるのはユーザー（プロダクトオーナー）です。** 決まったら該当する資料の節を直し、この表の行を「決定」に移します。
> 番号の帯: Q-001〜099 台帳・全体 ／ Q-100〜149 構成・API・運用 ／ Q-150〜199 DB・権限 ／ Q-200〜249 セキュリティ・個人情報 ／ Q-250〜299 FEAT-001・002・003・009 ／ Q-300〜349 FEAT-004・005・006 ／ Q-350〜399 FEAT-007・008・010 ／ Q-400〜449 FEAT-011〜016（2026-12-09 版）／ Q-500〜519 FEAT-011 ／ Q-520〜539 FEAT-013 ／ Q-540〜559 FEAT-014 ／ Q-560〜579 DB・API・権限（段階5〜8） ／ Q-580〜599 構成・セキュリティ・個人情報（段階5〜8） ／ Q-600〜619 FEAT-003・004・005・010・012（2026-12-10 更新）。
> 過去の設計メモにある `Q-1`・`OQ-D1`・`NC-1` などは別の番号体系です。
> 種別: **BLOCKER** ＝ 決まるまで販売・本番での利用を進められない ／ **IMPORTANT** ＝ 販売前に決めたい ／ **NON-BLOCKING** ＝ 後で決めてよい。

## 2026-12-10 に解消・付け替えた質問

段階5〜8 の live 実装が main に入った（2026-12-10 に資料を更新）ため、次の質問はコードで決まったか、新しい番号へ移しました。

| 旧 Q-ID | 扱い | 根拠・移った先 |
|---|---|---|
| Q-100 | 解消 | Storage を使う構成になった（[system/architecture.md](architecture.md)） |
| Q-400 | 解消 | 品質チェック v1（161 項目・23 章）が登録済み（[FEAT-011 要件](../features/FEAT-011-quality/requirements.md)） |
| Q-401 | 付け替え | → Q-500 |
| Q-402 | 付け替え | → Q-501 |
| Q-403 | 解消 | 依頼前のお客様のチェックはサーバーが拒否する（FEAT-011 要件） |
| Q-420 | 付け替え | → Q-520 |
| Q-421・Q-423・Q-425・Q-426 | 解消 | 自動の公開処理・公開先（AWS）・Storage がコードに入った（[FEAT-013 要件](../features/FEAT-013-cms/requirements.md)） |
| Q-422 | 付け替え | → Q-527 |
| Q-424 | 付け替え | → Q-528 |
| Q-589 | 解消 | S3 のバージョン管理は有効・旧版 30 日。**決定 2026-12-10（ユーザー）: 有効にする。旧版は 30 日で失効**（`AWS_PUBLISH_INFRA_PLAN.md` §2.2。ブランチ docs/aws-publish-infra）（[system/runbooks.md](runbooks.md) §2.8） |
| Q-521 | 解消 | 公開先の設定・再送・手動実行・画像の削除は管理画面から。**決定 2026-12-11（ユーザー）: A。配信の失敗は管理者とお客様の画面に出す。画面ができるまで AWS につながない**。機能は未実装（`docs/TODO.md`「AWS 公開の前に作る機能」）（[FEAT-013 要件](../features/FEAT-013-cms/requirements.md) FR-013-61・AC-FEAT013-23） |
| Q-410 | 解消 | **決定 2026-12-11（ユーザー）: B。移行サイトの本番の切り替え（DNS）にお客様の承認を足す。DNS の作業はお客様と一緒に、旧サイトは一定期間残す**。機能は未実装（[FEAT-012 要件](../features/FEAT-012-release/requirements.md) §0.1・ADR-0002 を一部変更） |
| Q-592 | 解消 | **決定 2026-12-11（ユーザー）: 試験用の環境を用意する。Firebase の試験用プロジェクト（許可リストに追加）＋ AWS の試験用サイト（同じアカウント・試験用の配信 1 つ）。費用はアフロが持つ**。作るのは AWS 再開時（`docs/TODO.md`）（[system/architecture.md](architecture.md) §6.3） |
| Q-104 | 解消 | **決定 2026-12-11（ユーザー・食い違い一覧 #10）: Firestore を毎日決まった時刻にバックアップし、1 か月（30 日）保存する（12-11 に 2 週間から変更）**（Firestore のスケジュールバックアップ・日次。戻せるのは最大 1 日前まで＝RPO 24 時間）。本番での有効化は未実施（`docs/TODO.md`）（[system/data-migration.md](data-migration.md)・[system/runbooks.md](runbooks.md) §2.6） |
| Q-431・Q-432・Q-433 | 解消 | 方式・メール送信なし・管理者も実行できる、がコードで決まった（[FEAT-014 要件](../features/FEAT-014-insights/requirements.md)） |

同じ論点が別の資料にも出ているもの（どちらで決めてもよい。決めたら両方を直す）: Q-543 と Q-560（追客の下書き followUps が誰にも見えない）／ Q-549 と Q-561（公開日 siteLaunchedAt が書かれない）／ Q-520 と Q-562（お客様が CMS のレビュー依頼もできる）／ Q-529・Q-550・Q-564（作業記録・診断・レポートの保存期間と削除）／ Q-542 と Q-586（診断で公開サイトの文章を AI へ送る。法務確認が必要）。

## 台帳・全体（Q-001〜）

| Q-ID | 種別 | 質問 | 選択肢と推奨 | 出てくる資料 |
|---|---|---|---|---|
| Q-001 | IMPORTANT | 機能の区切り（FEAT-001〜016）と、業務要件の一次資料（`アフロCMS草案.pptx`）との対応はこれでよいか | A: この区切りで確定（推奨。画面とコードの単位に合わせた）／ B: 草案の章立てに合わせて振り直す | [FEATURES.md](../FEATURES.md) |
| Q-002 | NON-BLOCKING | live で段階6（リリース）を使わない理由を記録に残したい | 理由を一言いただければ ADR-0002 に書く | [decisions/ADR-0002](../decisions/ADR-0002-skip-release-stage-live.md) |
| Q-003 | IMPORTANT | 資料を approved にする承認者の代理を立てるか | A: ユーザーだけが承認する（推奨。今の体制）／ B: 代理を指名する | [DELIVERABLES.md](../DELIVERABLES.md) |
| Q-004 | IMPORTANT | リポジトリのルートの `README.md` は「本番システムではありません」「バックエンドなし」と demo の説明のまま。live 版の説明に書き換えるか | A: live と demo の両方を説明する形に書き換える（推奨）／ B: demo の説明のまま、live は `docs/README.md` に任せる | [DELIVERABLES.md](../DELIVERABLES.md) |

## 各資料から（種別の重い順）

|---|---|---|---|---|
| Q-150 | BLOCKER | 各データの保存期間と、消す手順を決めるか | A: `DATA_RETENTION_DRAFT.md` を法務確認して確定（推奨。LEGAL REVIEW REQUIRED）／B: いまのまま「消さない」を明文化 | [system/database.md](../system/database.md) |
| Q-201 | BLOCKER | 要件定義書の AI（`AI_REQUIREMENTS_MODE=internal`）でヒアリング回答を Anthropic へ送ることの法務判断 | A: 法務の判断を得て `AI-SCOPE: requirements` を記録（推奨）／B: 判断まで試験用の案件だけに限る（allowlist の運用で担保）。**LEGAL REVIEW REQUIRED** | [system/threat-model.md](../system/threat-model.md)<br>[records/privacy-review.md](../records/privacy-review.md)<br>[records/security/SYSTEM.md](../records/security/SYSTEM.md) |
| Q-430 | BLOCKER | アクセス数・問い合わせ数の実データをどこから取るか（解析サービスとの連携。新しい外部サービス・費用） | 選択肢は設計で提示。ユーザー判断（v0.1.0 から継続） | [features/FEAT-014-insights/requirements.md](../features/FEAT-014-insights/requirements.md) |
| Q-522 | BLOCKER | 本番で AWS へ配信を始めるか、いつ始めるか。いまの functions の環境ファイルに CMS_PUBLISH_MODE が無く、全案件 DryRun（記録だけ）。AWS は継続費用・お客様のアカウントが絡む | **始める条件は [FEAT-013 要件 §10](../features/FEAT-013-cms/requirements.md) に統一（12-11）。時期はユーザーが決める（保留）**。A: 案件ごとに RUNBOOK §2.1 の手順で切り替える（推奨。ユーザー判断）／B: 当面 DryRun のまま | [features/FEAT-013-cms/requirements.md](../features/FEAT-013-cms/requirements.md) |
| Q-542 | BLOCKER | 公開サイトに書かれた**登録されていない人名**（院長名・スタッフ紹介など）は置き換えずに国外の AI へ送られうる。法務の結論（`AI-SCOPE: diagnosis`）が無い | LEGAL REVIEW REQUIRED。ユーザー・法務の判断。結論が出るまで off のまま | [features/FEAT-014-insights/requirements.md](../features/FEAT-014-insights/requirements.md) |
| Q-586 | BLOCKER | 公開サイトの本文（登録されていない人名を含みうる）を Anthropic へ送ることの法務判断 | A: 法務の判断を得て `AI-SCOPE: diagnosis` を記録（推奨）／ B: off のまま基本チェックだけ。**LEGAL REVIEW REQUIRED** | [records/privacy-review.md](../records/privacy-review.md) |
| Q-101 | IMPORTANT | App Check をいつ強制するか（architecture.md と同じ問い） | A: 外部のお客様を招待する前（推奨）／ B: 当面このまま | [system/api.md](../system/api.md)<br>[system/architecture.md](../system/architecture.md) |
| Q-152 | **決定（2026-12-11）** | 協力会社の開発者に、担当案件の AI 下書き・サイトマップ・デザインの操作を許すか | **A: 許す（ユーザー決定 UD-9）**。デザインのピンも同じ。メモの画面だけ協力会社に保存欄を出さない食い違いは `docs/TODO.md` | [system/permissions.md](../system/permissions.md) |
| Q-213 | IMPORTANT | デザインのピンの本文（お客様・スタッフの自由記述）を自動では消さず画面の削除（Hard delete）だけで消す扱いでよいか。操作の記録（uid・氏名）をいつまで残すか | A: Q-202 の保存期間の判断にまとめる（推奨）／ B: ピンだけ先に期限削除を作る。**LEGAL REVIEW REQUIRED** | [records/privacy-review.md](../records/privacy-review.md) |
| Q-153 | IMPORTANT | App Check を有効にして callable で強制するか | A: 有効化して `ENFORCE_APP_CHECK = true`（推奨。`docs/TODO.md` に手順の記載あり）／B: いまのまま | [system/permissions.md](../system/permissions.md) |
| Q-154 | IMPORTANT | 退職者・契約終了のお客様のアカウントを消す手順を決めるか（いまは無効化だけ。消すと uid が担当・証跡に残る） | A: 無効化のまま保持（いまの動き）／B: Console で消す手順を Runbook に書く。保存期間の判断（DOC-DB-SYSTEM の Q-150）とまとめて決める | [system/permissions.md](../system/permissions.md) |
| Q-156 | IMPORTANT | 要件定義書の AI 下書き（`aiDrafts/requirements.generated`）を期限削除の対象にしないままでよいか | A: 対象外のまま（いまの動き）／B: サイトマップ・デザインと同じく期限で消す。推奨は法務の判断（Q-150）に合わせる | [system/database.md](../system/database.md) |
| Q-158 | IMPORTANT | 複数の案件を持つお客様をどう扱うか（いまは 1 アカウント＝1 案件） | A: 案件ごとに別のメールで招待（いまの動き）／B: projectId を複数持てるようにする（Rules・画面・データの変更＝L 以上） | [system/permissions.md](../system/permissions.md) |
| Q-160 | IMPORTANT | 本番の保持日数（`AI_SITEMAP_RETENTION_DAYS`・`AI_DESIGN_RETENTION_DAYS`・`PRESENT_RUN_TTL_HOURS`）と TTL ポリシーの状態を、この資料に記録するか | A: 本番の値を確認して記録（推奨）／B: Runbook だけに置く | [system/database.md](../system/database.md) |
| Q-200 | IMPORTANT | App Check を導入して Firestore・Auth・関数で強制するか | A: 導入して強制（推奨。お客様を招待する前）／B: 導入しない（自作クライアントからの濫用を受容し、費用アラートで検知） | [system/threat-model.md](../system/threat-model.md)<br>[records/security/SYSTEM.md](../records/security/SYSTEM.md) |
| Q-202 | IMPORTANT | アカウント・回答・承認の記録・相談の保存期間と削除の方法 | `DATA_RETENTION_DRAFT.md` §2 の案 A/B/C から選ぶ（たたき台は案 B）。**LEGAL REVIEW REQUIRED** | [records/privacy-review.md](../records/privacy-review.md) |
| Q-203 | IMPORTANT | 要件定義書の AI の生出力（`aiDrafts/requirements`）を期限で消すか | A: サイトマップ・デザインと同じく期限削除の対象にする（推奨。日数は Q-202 と合わせる）／B: 案件と同じ期間残す | [records/privacy-review.md](../records/privacy-review.md)<br>[records/security/SYSTEM.md](../records/security/SYSTEM.md) |
| Q-204 | IMPORTANT | 営業提案の新設サイトの追加情報（最大 4,000 字）を外部 AI へ送ることの法務判断 | A: 判断を得て記録（推奨）／B: 判断まで実在のお客様の情報を入れない運用。**LEGAL REVIEW REQUIRED** | [records/privacy-review.md](../records/privacy-review.md) |
| Q-205 | IMPORTANT | プライバシーポリシー・利用規約の掲示と、本人からの開示・削除の依頼の窓口 | A: アプリにポリシーへのリンクと窓口を置く（推奨）／B: 契約書で扱う。**LEGAL REVIEW REQUIRED** | [records/privacy-review.md](../records/privacy-review.md) |
| Q-207 | IMPORTANT | 月 1 回の JSON バックアップ（決定済み・未実装）をどうするか | A: 実装して保存先と世代を決める（推奨）／B: Firestore の管理されたバックアップ（費用が増える。ユーザー確認） | [records/privacy-review.md](../records/privacy-review.md) |
| Q-211 | IMPORTANT | `npm audit`（ルートと functions）と、`SECURITY.md` R-2026-11-10-01 の条件 1（live ビルドに grpc が無いこと）の確認をいつ実行するか | A: 次のリリースの判定の前に実行して記録（推奨）／B: firebase の更新時だけ | [records/security/SYSTEM.md](../records/security/SYSTEM.md) |
| Q-300 | IMPORTANT | 生成中の費用表示（今回・今月の円）を画面に出すか | A 出す（計画 AC11 どおり）／B 出さない（今の動き）。推奨 A（上限で止まったとき理由が分かる） | [features/FEAT-004-present/requirements.md](../features/FEAT-004-present/requirements.md)<br>[features/FEAT-004-present/test-spec.md](../features/FEAT-004-present/test-spec.md) |
| Q-302 | IMPORTANT | 見込み客サイトの画像を取得して Before に埋め込み保存する（最大 48 時間）ことの説明・同意の要否 | A プライバシー記録に追記して説明文を出す（推奨）／B 今のまま | [features/FEAT-004-present/requirements.md](../features/FEAT-004-present/requirements.md) |
| Q-310 | IMPORTANT | AI 下書きを全案件で使える状態（on）にするか、internal のまま販売資料に「試験提供」と書くか | A on（法務・評価の完了が前提）／B internal のまま明記（推奨: 評価が未実施のため） | [features/FEAT-005-requirements/requirements.md](../features/FEAT-005-requirements/requirements.md) |
| Q-312 | IMPORTANT | モデル（claude-sonnet-5-5）を正式に確定するか | 評価の後にユーザーが確定（コメント PENDING U-3） | [features/FEAT-005-requirements/requirements.md](../features/FEAT-005-requirements/requirements.md) |
| Q-320 | IMPORTANT | お客様の承認の対象に WBS を含めるか。今は承認後も WBS を変えられ、承認は外れない（承認の記録の WBS と今の WBS がずれる） | A 合意は予定日 3 つだけ、WBS は「予定」として変えてよいと販売資料・画面に明記（推奨: 今の動き・運用の手間が小さい）／B WBS を変えたら再承認 | [features/FEAT-006-schedule/requirements.md](../features/FEAT-006-schedule/requirements.md)<br>[features/FEAT-006-schedule/test-spec.md](../features/FEAT-006-schedule/test-spec.md) |
| Q-324 | IMPORTANT | 販売資料で「AI がスケジュールを作る」と書くか | A「ルールで案を作り、担当者が直す」と書く（推奨: 実装どおり）／B 案 A（AI）を作ってから書く | [features/FEAT-006-schedule/requirements.md](../features/FEAT-006-schedule/requirements.md) |
| Q-350 | IMPORTANT | AI 下書きを本番で提供するか（本番設定は off） | requirements.md 参照 | [features/FEAT-007-sitemap/design.md](../features/FEAT-007-sitemap/design.md)<br>[features/FEAT-007-sitemap/requirements.md](../features/FEAT-007-sitemap/requirements.md)<br>[features/FEAT-008-design/requirements.md](../features/FEAT-008-design/requirements.md) |
| Q-352 | IMPORTANT | 版 50 に達した案件をどう続けるか（いまは手段が無い） | A: 運用で起きない前提を明記／B: 上限を上げる／C: 管理者の手順を用意 | [features/FEAT-007-sitemap/requirements.md](../features/FEAT-007-sitemap/requirements.md) |
| Q-355 | IMPORTANT | 同じ管理者が依頼と代理承認の両方をしてよいか（内部統制） | A: 許可し履歴で分かるようにする（いまの動き）／B: 禁止 | [features/FEAT-008-design/requirements.md](../features/FEAT-008-design/requirements.md)<br>[features/FEAT-010-portal/requirements.md](../features/FEAT-010-portal/requirements.md) |
| Q-357 | IMPORTANT | 依頼・承認のときにお客様・担当へ通知（メール等）を送るか。今回の調査で送る処理は見つけていない（全体は未確認） | A: 相談チャット・電話で連絡する運用を明記（推奨）／B: 通知を作る | [features/FEAT-007-sitemap/requirements.md](../features/FEAT-007-sitemap/requirements.md)<br>[features/FEAT-008-design/requirements.md](../features/FEAT-008-design/requirements.md)<br>[features/FEAT-010-portal/requirements.md](../features/FEAT-010-portal/requirements.md) |
| Q-359 | IMPORTANT | お客様の差し戻し操作の要否 | requirements.md 参照 | [features/FEAT-010-portal/design.md](../features/FEAT-010-portal/design.md)<br>[features/FEAT-010-portal/requirements.md](../features/FEAT-010-portal/requirements.md) |
| Q-440 | IMPORTANT | サイネージを製品として続けるか（2026-11-18 から停止中・live 計画なし）。販売資料に載せるか | A: 当面は販売対象から外し、コードは残す（推奨。停止中の現状どおり）／B: 再開して live を計画する／C: コードも削除 | [features/FEAT-015-signage/requirements.md](../features/FEAT-015-signage/requirements.md) |
| Q-501 | IMPORTANT | 完了の後に不備が見つかったとき、完了を取り消す手段が必要か（旧 Q-402・メモ NC-9）。live には取り消しが無い（transitionQuality の操作は submit・withdraw・complete・proxyComplete だけ） | A: v1 は取り消し不可。不備は運用の段階で直す（推奨。メモ NC-9 の既定）／B: 管理者だけが理由つきで取り消せる | [features/FEAT-011-quality/requirements.md](../features/FEAT-011-quality/requirements.md)<br>[features/FEAT-011-quality/test-spec.md](../features/FEAT-011-quality/test-spec.md) |
| Q-502 | IMPORTANT | 固定 36 項目の合格基準が「標準仕様確認中」のまま v1 に入り、お客様にもそう見える。標準仕様が決まったら v2 を足すか | A: 標準仕様を決めて v2 を登録（進行中の案件は v1 のまま）（推奨）／B: v1 のまま運用 | [features/FEAT-011-quality/requirements.md](../features/FEAT-011-quality/requirements.md) |
| Q-503 | IMPORTANT | 品質の画面の「制作中のサイトを見る」が live では常に押せない。制作の完了で入力したステージング URL を開けるようにするか | A: ステージング URL を開く（推奨。メモ NC-2 の意図）／B: 今のまま（URL は制作の完了の欄で見る） | [features/FEAT-011-quality/requirements.md](../features/FEAT-011-quality/requirements.md) |
| Q-505 | IMPORTANT | 全項目（または大半）を対象外にしても完了できる。上限や管理者の確認を設けるか | A: 今のまま（WARN ログで監視）（推奨。対象外はお客様にも理由が見える）／B: 対象外の割合に上限を設ける | [features/FEAT-011-quality/requirements.md](../features/FEAT-011-quality/requirements.md) |
| Q-520 | IMPORTANT | （旧 Q-420）お客様が自分でページに承認依頼を出したとき、誰が承認するのか。いまはお客様自身が承認できる | A: お客様のページは承認依頼を出さず直接公開（お知らせと同じ）／B: お客様の中で編集者と承認者を分ける（推奨は業務の確認後） | [features/FEAT-013-cms/requirements.md](../features/FEAT-013-cms/requirements.md) |
| Q-523 | IMPORTANT | 画面とサーバーの入力の上限・形式をどちらに揃えるか（タイトル 60/120・説明 120/160・スラッグの「_」「/」） | A: 画面をサーバーに揃える（推奨）／B: サーバーを画面に揃える | [features/FEAT-013-cms/requirements.md](../features/FEAT-013-cms/requirements.md)<br>[features/FEAT-013-cms/test-spec.md](../features/FEAT-013-cms/test-spec.md) |
| Q-524 | IMPORTANT | （URL の形は決定済み: 見える URL は `/{スラッグ}/`・`/p/` 無し。2026-12-10 ユーザー）お知らせの一覧は作ると決定（FEAT-013 FR-013-59。DB 不要）。残り: CMS の画面の URL 表示（/journal/）が実際と違う | A: 表示を合わせる（推奨） | [features/FEAT-013-cms/requirements.md](../features/FEAT-013-cms/requirements.md) |
| Q-526 | IMPORTANT | 画像の上限と後片付け。案件ごとの枚数・容量の上限が無く、使われない画像を消す画面も無い（Storage の継続費用） | A: 案件の上限を決め、使っていない画像の一覧と削除を画面に出す（推奨）／B: 現状 | [features/FEAT-013-cms/requirements.md](../features/FEAT-013-cms/requirements.md) |
| Q-528 | IMPORTANT | フォーム（問い合わせ）と素材ドライブを live で作るか（demo だけにある。個人情報の扱いが絡む＝旧 Q-424） | A: 範囲外として FEATURES を直す／B: 次の段で要件から作る（ユーザー判断） | [features/FEAT-013-cms/requirements.md](../features/FEAT-013-cms/requirements.md) |
| Q-530 | IMPORTANT | 公開中のページのスラッグを変えて保存すると、配信は新しい場所に書き、古い場所の HTML は残る。公開の取り消しも新しい場所を消すので、古い場所が公開されたまま残ると読める [INFERENCE]。公開中のスラッグの変更を禁止するか | A: 公開中はスラッグを変えられないようにする（推奨）／B: 変更時に古い場所を消す仕事を積む | [features/FEAT-013-cms/requirements.md](../features/FEAT-013-cms/requirements.md)<br>[features/FEAT-013-cms/test-spec.md](../features/FEAT-013-cms/test-spec.md) |
| Q-540 | IMPORTANT | `AI_DIAGNOSIS_MODE=internal` で allowlist を見ない（どの案件でも AI を使える）。設計メモは admin かつ allowlist の案件だけ | A: allowlist を足す（推奨。社内の試験の範囲を案件で絞る）／B: いまのまま（デプロイの関門で法務の記録を必須にしているので可） | [features/FEAT-014-insights/requirements.md](../features/FEAT-014-insights/requirements.md) |
| Q-541 | IMPORTANT | 対象 URL の正。公開先 baseUrl が無いと案件作成時の siteUrl（旧サイトの可能性。作成後は変えられない）を診断する | A: 公開先の baseUrl が無ければ実行させない（推奨）／B: いまのまま／C: 運用の段階で URL を登録する欄を足す（OQ-D1） | [features/FEAT-014-insights/requirements.md](../features/FEAT-014-insights/requirements.md) |
| Q-543 | IMPORTANT | followUps の下書きは Rules に match が無く（Grep 0 件）、読む画面も無い。作っても誰も見られない | A: 下書きの一覧を社内の画面に出す（推奨）／B: 新しい案件を作る（UK-1 の調査が先）／C: 機能を外す | [features/FEAT-014-insights/requirements.md](../features/FEAT-014-insights/requirements.md)<br>[features/FEAT-014-insights/test-spec.md](../features/FEAT-014-insights/test-spec.md) |
| Q-546 | IMPORTANT | お客様に見せる「改善提案」は所見（findings）か、AI の改善提案（proposals。優先度・手間つき）か | A: proposals を「改善提案」、findings を「所見」に分けて出す（推奨）／B: いまのまま | [features/FEAT-014-insights/requirements.md](../features/FEAT-014-insights/requirements.md) |
| Q-547 | IMPORTANT | 4 か月ごとの診断を誰がいつ思い出すか（自動実行・通知・期限超過の一覧が無い） | A: 期限が来た案件の一覧を管理者の画面に出す（推奨。費用が増えない）／B: 自動実行（費用が増える。ユーザー確認）／C: いまのまま（手動） | [features/FEAT-014-insights/requirements.md](../features/FEAT-014-insights/requirements.md) |
| Q-550 | IMPORTANT | 診断の記録（diagnoses・reports。AI の引用を含む）の保存期間。いまは削除の処理が無い（AI の生出力 aiDrafts/diagnosis だけ 30 日で消す） | 法務の結論で決める（メモは LEGAL・法務まで消さない） | [features/FEAT-014-insights/requirements.md](../features/FEAT-014-insights/requirements.md) |
| Q-561 | IMPORTANT | 診断の周期の起点（サイト公開日 `siteLaunchedAt`）を登録する手段が無い。いまは常に納品検収日 `acceptedAt` が起点 | A: 起点は検収日のままでよいと決める／ B: `setSiteLaunchDate` を実装する（設計メモどおり）。推奨はユーザー判断 | [system/api.md](../system/api.md)<br>[system/database.md](../system/database.md) |
| Q-562 | IMPORTANT | CMS でお客様本人が承認依頼・復元・下書きの削除までできる（コードは止めていない）。お客様の役割を「承認・公開だけ」にするか | A: いまのまま（お客様も編集できる運用）／ B: お客様は公開系と保存だけにする（`DEV_ACTIONS` と同じ形で絞る）。推奨はユーザー判断（REQ の権限表 §4.2 と突き合わせ） | [system/permissions.md](../system/permissions.md) |
| Q-564 | IMPORTANT | `publishJobs`・`cmsEvents`・`diagnoses`・`reports`・`followUps` を消す処理が無い（job の 90 日削除は未実装）。保存期間を決めるか | A: Q-150 の保存期間の判断にまとめる（推奨）／ B: job だけ先に期限削除を作る | [system/database.md](../system/database.md) |
| Q-581 | IMPORTANT | live の CSP（`connect-src`）に Storage のオリジンが無い。本番の CMS で画像のアップロード・表示が動いているか | A: 本番でログインして確かめ、拒否されていれば `vite.config.ts` に Storage のオリジンを足す（推奨）／ B: 現状のまま | [system/architecture.md](../system/architecture.md)<br>[records/security/SYSTEM.md](../records/security/SYSTEM.md) |
| Q-583 | IMPORTANT | AWS の信頼ポリシー（`oaud` の完全一致）・権限ポリシー（CMS のパスだけ）と、publisher SA を使える主体の棚卸しを誰がいつ確認するか | A: 案件ごとに AWS を有効にする前に platform-engineer が実物を記録（推奨。設計時の C-8）／ B: 当面 AWS を使わない | [system/threat-model.md](../system/threat-model.md)<br>[records/security/SYSTEM.md](../records/security/SYSTEM.md) |
| Q-585 | IMPORTANT | 本番の `diagnoseSiteTask` に `afro-cms-functions@` の invoker が付いているか（CHANGELOG の 12-09 の 2 つの記録で「未付与」と「付与」が食い違う）。付いていないと AI off の基本診断も進まない | A: `gcloud run services get-iam-policy diagnosesitetask` で確かめて記録（推奨）／ B: 診断を使うまで保留 | [system/threat-model.md](../system/threat-model.md)<br>[records/security/SYSTEM.md](../records/security/SYSTEM.md) |
| Q-588 | IMPORTANT | CMS の画像（人物写真）・公開の記録（`cmsEvents`）の保存期間と、アカウント削除時の扱い | Q-202 と同じ案から選ぶ。**LEGAL REVIEW REQUIRED** | [records/privacy-review.md](../records/privacy-review.md) |
| Q-590 | IMPORTANT | お客様の公開サイトを AFRO の AWS アカウントで預かる（D-1）ことの委託の扱いと契約への記載。**LEGAL REVIEW REQUIRED** | A: 法務の判断を得て契約書・privacy-review §3 に記録（推奨） | [records/privacy-review.md](../records/privacy-review.md) |
| Q-591 | IMPORTANT | お客様のサイトの AWS ホスティング費（月額）の金額と請求の形。**決定 2026-12-11（ユーザー）: AFRO の持ち出しにせず、お客様へ請求する。金額は未確定**。残り: 金額（料金方式 payg / pro ごと）、実費か定額か、保守費と別建てか内訳に含めるか、為替の見直し | A: 料金方式ごとの定額を保守費と別建てで請求し、原価はタグで月次に突き合わせる（推奨。D-6 の混在方式と揃う）／ B: 実費（タグの按分）を毎月請求 ／ C: 保守費に含めて内訳に書く | [design/AWS_HOSTING_COST_2026-12.md](../design/AWS_HOSTING_COST_2026-12.md) §8.5 |
| Q-593 | IMPORTANT | 切り替え後に旧サイト（旧サーバー）を残す期間と、その間の旧サーバーの費用をどちらが持つか | A: 1 か月残し、旧サーバーの契約はお客様のまま（推奨。戻せる期間を確保）／ B: 2 週間 ／ C: 案件ごとに決める | [features/FEAT-012-release/requirements.md](../features/FEAT-012-release/requirements.md) §0.1 |
| Q-102 | NON-BLOCKING | `.env.example` に `VITE_FEATURE_AI_REQUIREMENTS` を足すか | A: 足す（推奨。デプロイが要求するキー）／ B: 運用手順だけで足りる | [system/architecture.md](../system/architecture.md) |
| Q-103 | NON-BLOCKING | AI のモデルを用途で使い分ける方針を持つか。`AI_ROUTER.md` に Claude の記録を足すか | A: 単一モデルのまま、`AI_ROUTER.md` に現状を追記（推奨）／ B: 用途別ルーティングを設計する（費用・品質の評価が要る） | [system/architecture.md](../system/architecture.md) |
| Q-105 | NON-BLOCKING | 戻し手順を一度リハーサルするか（Hosting・Rules・Functions） | A: 引き渡し前にエミュレータ＋本番の Hosting で 1 回（推奨）／ B: 手順書のまま | [system/runbooks.md](../system/runbooks.md) |
| Q-106 | NON-BLOCKING | demo で作ったデータを本番へ持ち込む機能が要るか | A: 要らない（推奨。demo は架空データの体験用）／ B: 取り込み機能を作る | [system/data-migration.md](../system/data-migration.md) |
| Q-107 | NON-BLOCKING | 本番データの書き換えスクリプトの置き場所と規則（dry-run 既定・許可リスト・承認）を決めるか | A: 最初の移行が必要になった時に §3 の案で決める（推奨）／ B: 今決める | [system/data-migration.md](../system/data-migration.md) |
| Q-110 | NON-BLOCKING | 独自ドメインで公開するか（callable の CORS と Auth の承認済みドメインの追加が要る） | A: 当面 web.app のまま／ B: 独自ドメインを決めて追加 | [system/architecture.md](../system/architecture.md) |
| Q-111 | NON-BLOCKING | 関数の数が増えたが、`functions/package.json` の description と `scripts/firebase-projects.mjs` のコメントが「招待のアカウント作成だけ」のまま。直してよいか | A: 実装に合わせて直す（推奨）／ B: そのまま | [system/api.md](../system/api.md) |
| Q-112 | NON-BLOCKING | エラーコード一覧を独立した資料（全機能共通）にするか | A: この資料の §1.1 を正とする（推奨）／ B: 別資料を作る | [system/api.md](../system/api.md) |
| Q-151 | NON-BLOCKING | 使われていない複合 Index 3 つを消すか | A: 使う予定が無ければ消す（書き込みのコストが下がる）／B: 残す。推奨は A（予定の確認後） | [system/database.md](../system/database.md) |
| Q-157 | NON-BLOCKING | admin の追加・無効化を Console だけで行う運用でよいか（アプリからは不可） | A: このまま（推奨。admin の乗っ取りでの権限拡大を防げる）／B: アプリに機能を足す | [system/permissions.md](../system/permissions.md) |
| Q-159 | NON-BLOCKING | 1 案件の相談が 5000 件に達したら送れなくなるが、それでよいか | A: このまま（上限を画面で案内）／B: 上限を上げる・分割する | [system/database.md](../system/database.md) |
| Q-206 | NON-BLOCKING | 営業提案の経路で、登録済みの名前のマスク・ローマ字の人名の検出が無い残余を受容するか | A: 受容（`AI_SEND_REDACTION_POLICY.md` §4 の SE 推奨）／B: present 経路にもマスクを足す | [records/privacy-review.md](../records/privacy-review.md)<br>[records/security/SYSTEM.md](../records/security/SYSTEM.md) |
| Q-208 | NON-BLOCKING | 差し戻しの理由の制御文字の検査を足すか | A: 足す（推奨。Rules とテストの小さな変更）／B: 受容 | [records/security/SYSTEM.md](../records/security/SYSTEM.md) |
| Q-210 | NON-BLOCKING | Firebase Auth のデータの保存場所（国）の確認 | 公開資料で確認して記録（推奨） | [records/privacy-review.md](../records/privacy-review.md) |
| Q-212 | NON-BLOCKING | `SECURITY.md` R-2026-12-01-01 (2) を今の実装（`sandbox=""`・`img-src data:`）に合わせて更新するか | A: 更新（推奨。担当 security-engineer の別作業）／B: 現状維持 | [system/threat-model.md](../system/threat-model.md)<br>[records/security/SYSTEM.md](../records/security/SYSTEM.md) |
| Q-301 | NON-BLOCKING | 契約の url-* 文言に残る「URLなしで進める」を消すか | A 契約の文言を直す（推奨）／B そのまま | [features/FEAT-004-present/requirements.md](../features/FEAT-004-present/requirements.md) |
| Q-303 | NON-BLOCKING | 上限値（¥1,000／¥10,000／300 回／20 回）を正式値として承認するか | 承認／変更 | [features/FEAT-004-present/requirements.md](../features/FEAT-004-present/requirements.md) |
| Q-304 | NON-BLOCKING | 廃止した analyze の互換の項目（insights・analyze*・target 'analyze'）をいつ消すか | A TTL（最大 72 時間）経過後に消す（推奨）／B 残す | [features/FEAT-004-present/design.md](../features/FEAT-004-present/design.md) |
| Q-305 | NON-BLOCKING | アートディレクション（評価で不合格・フラグ false）のコードを残すか | A 消す／B 残す（今）。推奨: 再評価の予定が無ければ A | [features/FEAT-004-present/design.md](../features/FEAT-004-present/design.md) |
| Q-311 | NON-BLOCKING | 本番ビルドの VITE_FEATURE_AI_REQUIREMENTS の値（AI の欄を出しているか） | 本番の値を確認して記録 | [features/FEAT-005-requirements/requirements.md](../features/FEAT-005-requirements/requirements.md) |
| Q-313 | NON-BLOCKING | お客様からの差し戻し（承認しない意思表示）の手段が live に無い。必要か | A 相談チャットで代替（今）／B 差し戻しボタンを作る | [features/FEAT-005-requirements/requirements.md](../features/FEAT-005-requirements/requirements.md) |
| Q-314 | NON-BLOCKING | 要件定義書の AI 生出力（generated）の保存期限を決めるか（今は期限削除の対象外） | A 対象外のまま（承認の根拠として残す。推奨）／B 期限を決める | [features/FEAT-005-requirements/design.md](../features/FEAT-005-requirements/design.md) |
| Q-321 | NON-BLOCKING | 取り下げ後（draft・版 1 以上）の current を、お客様は直接読めば読める（画面は出さない）。このままでよいか | A 受容（L-15。中身は一度お客様に見せた版。推奨）／B Rules で状態も見る | [features/FEAT-006-schedule/requirements.md](../features/FEAT-006-schedule/requirements.md) |
| Q-322 | NON-BLOCKING | 版の上限 50 に達した案件の扱い（今は依頼できなくなり、戻す手段が無い） | A 上限のまま運用で避ける（推奨: 実害が出るほどの回数は想定しにくい）／B 管理者が解除する手段を作る | [features/FEAT-006-schedule/requirements.md](../features/FEAT-006-schedule/requirements.md) |
| Q-323 | NON-BLOCKING | 暦に無い日（2/30）は Rules では通る（画面だけで止める）。このままでよいか | A 受容（L-12。推奨）／B Rules で暦を検査（式数の上限との兼ね合い） | [features/FEAT-006-schedule/requirements.md](../features/FEAT-006-schedule/requirements.md) |
| Q-351 | NON-BLOCKING | スケジュールが再計画中（承認歴あり）でもサイトマップを依頼できてよいか | A: いまのまま（推奨）／B: 今のスケジュールが承認済みのときだけ | [features/FEAT-007-sitemap/requirements.md](../features/FEAT-007-sitemap/requirements.md) |
| Q-353 | NON-BLOCKING | 代理承認の記録 ID の形の違い | requirements.md 参照 | [features/FEAT-008-design/design.md](../features/FEAT-008-design/design.md)<br>[features/FEAT-008-design/requirements.md](../features/FEAT-008-design/requirements.md)<br>[features/FEAT-010-portal/design.md](../features/FEAT-010-portal/design.md) |
| Q-354 | NON-BLOCKING | デザインの依頼にスケジュールの承認を要しなくてよいか | A: いまのまま（推奨）／B: 要る | [features/FEAT-008-design/requirements.md](../features/FEAT-008-design/requirements.md) |
| Q-356 | NON-BLOCKING | firestore.rules のコメントは「段 0: 全拒否」のまま。デザインの記録は callable だけで書く設計がいまの正か（コメントの更新が要るか） | A: コメントだけ直す（推奨） | [features/FEAT-008-design/design.md](../features/FEAT-008-design/design.md) |
| Q-358 | NON-BLOCKING | 処理中の AI 依頼が別の依頼に置き換わったとき、最初の予約の回数が戻らない（コードのコメントで既知） | A: 既知の制限として残す（推奨）／B: 直す | [features/FEAT-007-sitemap/design.md](../features/FEAT-007-sitemap/design.md) |
| Q-360 | NON-BLOCKING | 代理承認の証跡（口頭承認の日時・相手）を理由の自由記述だけで足りるとするか | A: 足りる（推奨）／B: 項目を分ける | [features/FEAT-010-portal/requirements.md](../features/FEAT-010-portal/requirements.md) |
| Q-411 | NON-BLOCKING | demo 版の段階6 の画面を、営業用の demo にいつまで残すか（ADR-0002 は「残す」） | A: 残す（現状）／B: live に合わせて demo からも外す | [features/FEAT-012-release/requirements.md](../features/FEAT-012-release/requirements.md) |
| Q-441 | NON-BLOCKING | 再開する場合、実際の店頭端末とどう接続するか（端末の種類・配信の方式）。新しい外部サービス・機器の費用が絡む | 再開を決めた後に提示 | [features/FEAT-015-signage/requirements.md](../features/FEAT-015-signage/requirements.md) |
| Q-445 | NON-BLOCKING | live に「設定」画面（会社名＝提案書・レポートの発行元など）が必要か。live は固定値で持っている | A: 当面は不要（推奨。発行元が 1 社のため）／B: 管理者用の設定画面を作る | [features/FEAT-016-settings/requirements.md](../features/FEAT-016-settings/requirements.md) |
| Q-500 | NON-BLOCKING | 機械的に確認できる項目の自動検査を入れるか（旧 Q-401）。live には無い | A: v1 は手動だけ（推奨。外部の検査サービスは新規採用・費用が必要）／B: 自動検査を入れる | [features/FEAT-011-quality/requirements.md](../features/FEAT-011-quality/requirements.md) |
| Q-504 | NON-BLOCKING | お客様の完了確認の文「アフロが公開の準備に進みます」を live の流れ（運用へ入る）に合わせて直すか | A: live では「運用の段階に入ります」等に変える（推奨）／B: 今のまま | [features/FEAT-011-quality/requirements.md](../features/FEAT-011-quality/requirements.md) |
| Q-506 | NON-BLOCKING | 1 件もチェック・対象外を付けていない案件では依頼ボタンが出ない。チェック前でも依頼できるようにするか | A: 今のまま（アフロ側の確認を始めてから依頼）（推奨）／B: 制作の承認後すぐ依頼できる | [features/FEAT-011-quality/requirements.md](../features/FEAT-011-quality/requirements.md) |
| Q-507 | NON-BLOCKING | 公開後の項目（QA-18-X1 公開後スモークテスト）は完了の前に両側の確認が要る。運用上どう扱うか | A: 対象外（理由「公開後に実施」）かステージングで確認（推奨。メモ Q2 の既定）／B: 公開後の項目を完了の条件から外す仕組みを入れる | [features/FEAT-011-quality/requirements.md](../features/FEAT-011-quality/requirements.md) |
| Q-525 | NON-BLOCKING | トップページ（isTop）を CMS で扱うか。isTop を true にする処理が無く、トップの保護は使われていない | A: トップは CMS の外（推奨。現状どおり）／B: トップを作る処理を足す | [features/FEAT-013-cms/requirements.md](../features/FEAT-013-cms/requirements.md) |
| Q-527 | NON-BLOCKING | （旧 Q-422）差し戻しのコメントを開発者が編集画面で見られるようにするか。いまは記録に入るが画面の履歴には操作名だけ | A: 編集画面に出す（推奨）／B: 現状のまま | [features/FEAT-013-cms/requirements.md](../features/FEAT-013-cms/requirements.md) |
| Q-529 | NON-BLOCKING | 配信の仕事（publishJobs）・操作の記録の保存期間（削除の処理が無い） | A: 完了した仕事は 90 日で消す（RUNBOOK の案）／B: 消さない。記録は法務の結論まで残す（NC-12） | [features/FEAT-013-cms/requirements.md](../features/FEAT-013-cms/requirements.md) |
| Q-544 | NON-BLOCKING | 診断が失敗したとき（取得失敗・AI 失敗）画面に理由が出ない。次回の予定日も、画面は「最新の診断＋4 か月（ブラウザの時刻）」、サーバーは「起点＋4n か月（JST）」で計算が違う | A: 画面に最後の失敗の種別を出し、予定日はサーバーと同じ関数に揃える（推奨）／B: いまのまま | [features/FEAT-014-insights/requirements.md](../features/FEAT-014-insights/requirements.md) |
| Q-545 | NON-BLOCKING | 「全8カテゴリー60問」の表示。live の項目表は 32 項目。60 問の原本はあるか（OQ-D2） | A: live は実際の項目数を出す（推奨）／B: 原本を受け取り項目表 v2 にする | [features/FEAT-014-insights/requirements.md](../features/FEAT-014-insights/requirements.md) |
| Q-548 | NON-BLOCKING | お客様に公開した後の取り消し・公開前の所見の削除をできるようにするか | A: 公開前に所見を外す操作を足す（推奨。OQ-D7 の案）／B: いまのまま（取り消し不可） | [features/FEAT-014-insights/requirements.md](../features/FEAT-014-insights/requirements.md) |
| Q-549 | NON-BLOCKING | 起点の siteLaunchedAt を書く処理が見つからない（Grep で書き込み 0 件）。実際は常に acceptedAt（品質チェックの完了日）が起点 | A: acceptedAt を正と決める（推奨）／B: 公開日を記録する処理を足す | [features/FEAT-014-insights/requirements.md](../features/FEAT-014-insights/requirements.md) |
| Q-560 | NON-BLOCKING | `createFollowUpProject` は名前と違い案件を作らず社内の下書き（`followUps`）を作る。しかもその下書きを読む Rules・画面が無い（クライアントは読めない） | A: 名前・資料を「フォローアップの下書き」に合わせ、読む画面を作る（推奨）／ B: 本当に案件を作る機能にする | [system/api.md](../system/api.md)<br>[system/permissions.md](../system/permissions.md) |
| Q-563 | NON-BLOCKING | 段階 5〜8 で足した複合 Index のうち 3 つ（`cmsPages` の COLLECTION の 2 つ・`cmsEvents` の pageId＋at）を使うクエリが無い。消すか | A: 画面の予定（ページごとの記録・種類別の一覧）を確認し、無ければ消す（推奨）／ B: 残す | [system/database.md](../system/database.md) |
| Q-565 | NON-BLOCKING | CMS の本文のスキーマを変えたとき、古い本文（`docSchema: 1`）を書き換えるか、読むときに変換するか | A: 書き換えずに読むときに検査・変換する（いまの前提。推奨）／ B: 移行スクリプトで書き換える | [system/data-migration.md](../system/data-migration.md) |
| Q-584 | NON-BLOCKING | 代理完了＋全項目対象外のとき、ログに件数（全件なら WARN）を出す条件を実装するか | A: 実装する（推奨。レビューの条件）／ B: 受容のまま | [system/threat-model.md](../system/threat-model.md)<br>[records/security/SYSTEM.md](../records/security/SYSTEM.md) |
| Q-587 | NON-BLOCKING | DryRun の出力（Storage `cms-dryrun/`）を期限で消すか | A: GCS のライフサイクル規則で一定日数後に消す（推奨）／ B: 残す | [records/privacy-review.md](../records/privacy-review.md) |
| Q-600 | NON-BLOCKING | 改善ポイントの固定文とサーバーの配色・役割の設定の食い違いを、テストで自動検知するか | A 両方の版をテストで照合（推奨）／B 今のまま注記で運用 | [features/FEAT-004-present/requirements.md](../features/FEAT-004-present/requirements.md) |
| Q-601 | NON-BLOCKING | 段階の番号の呼び方が資料によって違う（FEATURES: 品質＝段階5・リリース＝6・CMS＝7・改善＝8 ／ コードのコメント: 制作の完了＝5・品質＝6 [FACT:code src/live/LiveApp.tsx:90]）。どちらにそろえるか | A: FEATURES・草案の 8 段階にそろえ、コードのコメントを直す（推奨）／B: コードに合わせる | [features/FEAT-012-release/requirements.md](../features/FEAT-012-release/requirements.md) |
