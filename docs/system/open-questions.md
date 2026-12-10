---
doc_id: DOC-OQ-SYSTEM
doc_type: open-questions
title: アフロCMS 未決定事項一覧（OPEN_QUESTIONS）
features: [SYSTEM]
version: 0.1.0
status: draft
owner: delivery-manager
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-README-SYSTEM, DOC-DOCREG-SYSTEM]
code: []
tests: []
prs: []
superseded_by: null
---
# 未決定事項一覧（OPEN_QUESTIONS）

> 正式資料の本文にある `[OPEN Q-xxx]` の一覧です。**決めるのはユーザー（プロダクトオーナー）です。** 決まったら該当する資料の節を直し、この表の行を「決定」に移します。
> 番号の帯: Q-001〜099 台帳・全体 ／ Q-100〜149 構成・API・運用 ／ Q-150〜199 DB・権限 ／ Q-200〜249 セキュリティ・個人情報 ／ Q-250〜299 FEAT-001・002・003・009 ／ Q-300〜349 FEAT-004・005・006 ／ Q-350〜399 FEAT-007・008・010 ／ Q-400〜449 FEAT-011〜016。
> 過去の設計メモにある `Q-1`・`OQ-D1`・`NC-1` などは別の番号体系です。
> 種別: **BLOCKER** ＝ 決まるまで販売・本番での利用を進められない ／ **IMPORTANT** ＝ 販売前に決めたい ／ **NON-BLOCKING** ＝ 後で決めてよい。

## 注意: 段階5〜8 の作業で決まった可能性があるもの

2026-12-09 に、段階5〜8 の live 実装（ブランチ `feat/live-stages-5-8`。未マージ）で、ユーザーが次の判断をしています。下の Q-400・Q-423・Q-430・Q-431 は、その実装がマージされたときに、決定内容に合わせて閉じます（この資料の基準コミットにはまだ入っていないため、ここでは OPEN のまま残しています）。

- 公開先は AWS（S3/CloudFront）の方向。AWS アカウントができるまでは試行（DryRun）で動かす → Q-423
- 品質基準 110 問の原本はユーザーから受け取る予定 → Q-400
- AI 診断は「公開されている文章と基本チェックだけ」「案件あたり 4 か月に 1 回」「v1 ではアクセス解析と連携しない」「法務確認まで本番の AI は off」 → Q-430・Q-431

## 台帳・全体（Q-001〜）

| Q-ID | 種別 | 質問 | 選択肢と推奨 | 出てくる資料 |
|---|---|---|---|---|
| Q-001 | IMPORTANT | 機能の区切り（FEAT-001〜016）と、業務要件の一次資料（`アフロCMS草案.pptx`）との対応はこれでよいか | A: この区切りで確定（推奨。画面とコードの単位に合わせた）／ B: 草案の章立てに合わせて振り直す | [FEATURES.md](../FEATURES.md) |
| Q-002 | NON-BLOCKING | live で段階6（リリース）を使わない理由を記録に残したい | 理由を一言いただければ ADR-0002 に書く | [decisions/ADR-0002](../decisions/ADR-0002-skip-release-stage-live.md) |
| Q-003 | IMPORTANT | 資料を approved にする承認者の代理を立てるか | A: ユーザーだけが承認する（推奨。今の体制）／ B: 代理を指名する | [DELIVERABLES.md](../DELIVERABLES.md) |
| Q-004 | IMPORTANT | リポジトリのルートの `README.md` は「本番システムではありません」「バックエンドなし」と demo の説明のまま。live 版の説明に書き換えるか | A: live と demo の両方を説明する形に書き換える（推奨）／ B: demo の説明のまま、live は `docs/README.md` に任せる | [DELIVERABLES.md](../DELIVERABLES.md) |

## 各資料から（種別の重い順）

| Q-ID | 種別 | 質問 | 選択肢と推奨 | 出てくる資料 |
|---|---|---|---|---|
| Q-150 | BLOCKER | 各データの保存期間と、消す手順を決めるか | A: `DATA_RETENTION_DRAFT.md` を法務確認して確定（推奨。LEGAL REVIEW REQUIRED）／B: いまのまま「消さない」を明文化 | [system/database.md](../system/database.md) |
| Q-201 | BLOCKER | 要件定義書の AI（`AI_REQUIREMENTS_MODE=internal`）でヒアリング回答を Anthropic へ送ることの法務判断 | A: 法務の判断を得て `AI-SCOPE: requirements` を記録（推奨）／B: 判断まで試験用の案件だけに限る（allowlist の運用で担保）。**LEGAL REVIEW REQUIRED** | [system/threat-model.md](../system/threat-model.md)<br>[records/privacy-review.md](../records/privacy-review.md)<br>[records/security/SYSTEM.md](../records/security/SYSTEM.md) |
| Q-400 | BLOCKER | 品質基準 110 問の全文（原本）を受け取りたい。demo は 58 問だけ収録している | A: ユーザーから原本を受領して全問を登録（推奨）／B: 58 問で運用を始める | [features/FEAT-011-quality/requirements.md](../features/FEAT-011-quality/requirements.md) |
| Q-423 | BLOCKER | 「公開」でお客様の実際のサイトへどう反映するか（反映先・方式）。demo は状態の変更だけ | 選択肢は live の設計で提示。ホスティング・外部サービスの費用が絡むためユーザー判断 | [features/FEAT-013-cms/requirements.md](../features/FEAT-013-cms/requirements.md) |
| Q-424 | BLOCKER | 問い合わせ（個人情報）の受信方法・保存期間・通知メールの送信方法。demo は受信も送信もしない | A: 保存期間を決めて期限後に削除（推奨。`docs/design/DATA_RETENTION_DRAFT.md` と合わせる）／B: 無期限。個人情報の方針はユーザー判断 | [features/FEAT-013-cms/requirements.md](../features/FEAT-013-cms/requirements.md) |
| Q-430 | BLOCKER | アクセス数・問い合わせ数の実データをどこから取るか（解析サービスとの連携）。新しい外部サービス・費用が絡む | 選択肢は live の設計で提示。ユーザー判断 | [features/FEAT-014-insights/requirements.md](../features/FEAT-014-insights/requirements.md) |
| Q-431 | BLOCKER | 実際の AI 診断の方式（60 問の原本、使う AI、表示速度の実測の要否、費用、失敗時の扱い）。表示速度の実測は v1 見送りの記録あり（`docs/TODO.md`） | `docs/design/AI_REQUIREMENTS.md` の案をユーザーが承認するか判断 | [features/FEAT-014-insights/requirements.md](../features/FEAT-014-insights/requirements.md) |
| Q-101 | IMPORTANT | App Check をいつ強制するか（architecture.md と同じ問い） | A: 外部のお客様を招待する前（推奨）／ B: 当面このまま | [system/api.md](../system/api.md)<br>[system/architecture.md](../system/architecture.md) |
| Q-104 | IMPORTANT | Firestore の PITR・定期バックアップを有効にするか（継続費用が出る） | A: 外部のお客様の本番データが入る前に有効化（推奨）／ B: 当面なし | [system/data-migration.md](../system/data-migration.md)<br>[system/runbooks.md](../system/runbooks.md) |
| Q-152 | IMPORTANT | 協力会社の開発者に、担当案件の AI 下書き・サイトマップ・デザインの操作を許すか | A: 許す（いまの動き。コメントを直す）／B: 社内だけにする（callable と Rules に所属の条件を足す）。推奨はユーザー判断（業務の分担次第） | [system/permissions.md](../system/permissions.md) |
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
| Q-401 | IMPORTANT | A 区分（機械的に確認できる項目）の自動チェックを live でも行うか。demo はシミュレーションの操作だけがあり、画面からは呼ばれていない | A: v1 は手動チェックだけ（推奨。外部の検査サービスは新規採用・費用が必要）／B: 自動検査を入れる | [features/FEAT-011-quality/requirements.md](../features/FEAT-011-quality/requirements.md) |
| Q-402 | IMPORTANT | お客様が「完了」を押した後に不備が見つかったとき、完了を取り消す手段が必要か（demo には取り消しが無い） | A: 管理者だけが取り消せるようにする（推奨。理由を残す）／B: 取り消し不可のまま | [features/FEAT-011-quality/requirements.md](../features/FEAT-011-quality/requirements.md) |
| Q-410 | IMPORTANT | live で段階6 を飛ばすとき、demo にある「お客様の公開承認」（7 番目の節目）は live に残すか。残さないなら、運用の段階へ進める操作は誰がいつ行うか | A: 公開承認は残さず、開発者が品質完了の後に運用へ進める（ADR-0002 の延長）／B: 公開承認だけ段階5 の中に残す。推奨は live 実装（未マージ）を見てから決める | [features/FEAT-012-release/requirements.md](../features/FEAT-012-release/requirements.md) |
| Q-420 | IMPORTANT | お客様が自分でページに「承認依頼」を出したとき、誰が承認するのか（demo ではお客様自身が公開承認の一覧で承認できる） | A: お客様のページは承認依頼を出さず直接公開にする（お知らせと同じ）／B: お客様の中で編集者と承認者を分ける（推奨は業務の確認後） | [features/FEAT-013-cms/requirements.md](../features/FEAT-013-cms/requirements.md) |
| Q-421 | IMPORTANT | 予約公開の日時が来たら自動で公開にするか（demo には自動の切り替えが無い） | A: サーバーの定期処理で公開にする（推奨）／B: 予約は目安の表示だけ | [features/FEAT-013-cms/requirements.md](../features/FEAT-013-cms/requirements.md) |
| Q-425 | IMPORTANT | live の素材ドライブの上限（件数 20・画像は縮小のみ・資料は中身なし）は demo の localStorage の都合。live の上限と元ファイルの保存をどうするか | A: 元ファイルをストレージに保存し、案件ごとの容量上限を決める（推奨）／B: demo と同じ上限 | [features/FEAT-013-cms/requirements.md](../features/FEAT-013-cms/requirements.md) |
| Q-432 | IMPORTANT | 改善レポートの実際のメール送信をするか。する場合の宛先・送信元・停止方法。設定の無い案件の初期値をオンにするか | A: 初期値オフ・開発者がオンにする（推奨。意図しない送信を防ぐ）／B: demo と同じ初期値オン | [features/FEAT-014-insights/requirements.md](../features/FEAT-014-insights/requirements.md) |
| Q-440 | IMPORTANT | サイネージを製品として続けるか（2026-11-18 から停止中・live 計画なし）。販売資料に載せるか | A: 当面は販売対象から外し、コードは残す（推奨。停止中の現状どおり）／B: 再開して live を計画する／C: コードも削除 | [features/FEAT-015-signage/requirements.md](../features/FEAT-015-signage/requirements.md) |
| Q-100 | NON-BLOCKING | Firebase Storage は今後も使わない方針でよいか（`FEATURES.md` の `storage.rules` の記載を消すか） | A: 使わない・記載を消す（推奨。実装も許可リストも無い）／ B: 今後使う予定がある | [system/architecture.md](../system/architecture.md) |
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
| Q-403 | NON-BLOCKING | 依頼前のお客様側チェックをサーバー側でも拒否するか | A: 拒否する（推奨。画面の出し分けは境界ではない）／B: 画面だけで止める | [features/FEAT-011-quality/requirements.md](../features/FEAT-011-quality/requirements.md) |
| Q-411 | NON-BLOCKING | demo 版の段階6 の画面を、営業用の demo にいつまで残すか（ADR-0002 は「残す」） | A: 残す（現状）／B: live に合わせて demo からも外す | [features/FEAT-012-release/requirements.md](../features/FEAT-012-release/requirements.md) |
| Q-422 | NON-BLOCKING | 差し戻しのコメントをページに残し、開発者が編集画面で見られるようにするか（demo はアクティビティの文だけ） | A: ページに残す（推奨）／B: 現状のまま | [features/FEAT-013-cms/requirements.md](../features/FEAT-013-cms/requirements.md) |
| Q-426 | NON-BLOCKING | お客様のアップロードを画像だけにするか、資料・動画も受けるか（9 節のドリフト） | A: 資料・動画も受ける（推奨。コードの現状。注記を直す）／B: 画像だけ | [features/FEAT-013-cms/requirements.md](../features/FEAT-013-cms/requirements.md) |
| Q-433 | NON-BLOCKING | 診断の実行を管理者にも許すか（demo は管理者画面にも実行ボタンがある） | A: 開発者と管理者（現状）／B: 開発者だけ | [features/FEAT-014-insights/requirements.md](../features/FEAT-014-insights/requirements.md) |
| Q-441 | NON-BLOCKING | 再開する場合、実際の店頭端末とどう接続するか（端末の種類・配信の方式）。新しい外部サービス・機器の費用が絡む | 再開を決めた後に提示 | [features/FEAT-015-signage/requirements.md](../features/FEAT-015-signage/requirements.md) |
| Q-445 | NON-BLOCKING | live に「設定」画面（会社名＝提案書・レポートの発行元など）が必要か。live は固定値で持っている | A: 当面は不要（推奨。発行元が 1 社のため）／B: 管理者用の設定画面を作る | [features/FEAT-016-settings/requirements.md](../features/FEAT-016-settings/requirements.md) |
