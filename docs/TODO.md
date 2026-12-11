# TODO（afro-cms-demo）

> 未完了の作業と、既知の制限。終わったら行を消す（経緯は `docs/CHANGELOG.md`）。

- [ ] **デザインのメモの画面だけが協力会社の担当を読むだけにしている（既知の食い違い。2026-12-11）**: ユーザー決定 12-11 で担当に入った協力会社の開発者は今のデザインの権限（サーバーの `assertDesignEditor` は所属を見ない）をそのまま持ち、ピンの画面も書ける（`docs/design/PLAN_DESIGN_PINS.md` UD-9）。一方 `src/live/pages/LiveDesignStudioPage.tsx:290-291` のメモの `canEdit` は `affiliation === 'partner'` を隠し、コメント「サーバーも拒否する」は事実と違う（`functions/src/design/memo.ts:6` のコメント「協力会社…不可」も同じく古い）。**画面は隠し、サーバー（`saveDesignMemo`）は通す**＝協力会社の担当が API を直接呼べば書ける。揃えるか（画面を開く／コメントだけ直す）を決める（frontend-engineer。ピンの範囲外。ユーザー 12-11「後で別に揃える」）
- [ ] **デザインの編集の記録（`designMemoEvents`・`designPinEvents`）を見る画面が無い**（2026-12-11。PLAN_DESIGN_PINS O-2）: いまは admin が Console で見るだけ（`docs/operations/RUNBOOK_FIREBASE.md` §13.1）。誰がピンを消した・書き換えたかを画面で見たいとユーザーが望めば別に起票する（product-manager → frontend-engineer。読み取りの Rules を足す＝権限の設計が要る）
- [ ] **ピンの吹き出しをプレビューの枠の外へ出せるようにする**（ユーザー決定 2026-12-11「CMS の画面の中であれば、ピンの内容ははみ出て良い」）: いまの `PinPopover` は枠（`DeviceFrameView` の `overflow: hidden`）の中に描くため、スマホ幅の枠では右端で切れることがある（U4 の記録）。吹き出しを枠の外（例: Portal で CMS の画面の中）に出し、画面の端で折り返す。印の位置は中身の範囲に収めたまま（frontend-engineer。`docs/design/DESIGN_PINS_UX.md` §5）
- [ ] **ライブ提案のスクロールに合わせた動き（`animation-timeline: view()`）は 12-08 の後**（0.59.0 は読み込み時の段差の動きだけ。`docs/design/PLAN_0.59.0_RESEMBLANCE.md` §5.4・§14・lead F1）: スクロールしないと透明のまま残る要素を作らない条件（keyframes の外に opacity 0 を置かない・`backwards`・対応しないブラウザで見える）を満たす設計とテストを付けて入れる（frontend-engineer / ai-engineer）
- [ ] **Stitch が自分で書いた opacity 0（スクロールで出す前提の要素）をコードで検査していない**（0.59.0。コード所有の動きの層 `AFTER_MOTION_CSS` は検査済みだが、Stitch の出力の CSS の中の初期 opacity 0 は見ていない）: 今は評価 E6 の目視だけが頼り。After のサーバー処理で、keyframes の外にある `opacity: 0` を検出して記録する（直すかは別判断）か、E6 を毎回のリハーサルの手順に残す（ai-engineer / backend-engineer）
- [ ] **12-07 リハーサルで発表に使うブラウザを確かめる**（0.59.0 の動きは CSS だけ。`prefers-reduced-motion` の設定・ブラウザの版で動きが出ない／出すぎることがある）: 当日の端末・ブラウザ・OS の「視差効果を減らす」設定で After の動きと全要素が見えることを確認する（ユーザー／qa-engineer）
- [ ] **0.60.0 B1（要件整理 BRF で brief.personality を出す）は後回し**（`docs/design/PLAN_0.60.0_WOW.md` r1）: 案3 の性格は今は brief の語から `choosePresentPersona` の規則で決めている（保存しない）。語に当たらないサイトは natural になる。AI に性格を出させるなら BRF の版上げ・契約・評価をセットで（ai-engineer / data-backend-architect）
- [ ] **0.60.0 luxe（高級感）の After パックが無い**: 性格が luxe のとき、Stitch の案3 の Mood は luxe・After の演出は natural（`PRESENT_PERSONA_PACK`）。luxe 専用のパックを作るか判断する（ai-engineer / ui-ux-designer）
- [ ] **0.60.0 案3 natural / dynamic のヒーローのマスコットが、画面の高さ 800px で最初の画面から約 90px 下に出る**: 12-07 リハーサルの実機・発表のブラウザで確かめ、見えないなら置き場所を直す（frontend-engineer / ui-ux-designer）
- [ ] **0.60.0 ブランド色（brandColor）があるときの案3 の色の行と Mood が食い違うことがある**（STC-001@1.3.0。brandColor があれば今までどおりその色の行、Mood 行は付く）: お客様指定の色と雰囲気が合わないときにどちらを優先するか決める（ai-engineer / product-manager）
- [ ] **test:unit の既存失敗 1 件: `tests/unit/presentSlides.test.mjs`「「URLなしで進める」は無い / URL は必ず検査する」**（0.58.0 の本番の時点で既に失敗。0.59.0 は `src/features` の該当箇所を変えていない）: この Windows の checkout の CRLF が原因と推定 [INFERENCE。未確認]。正規表現が LF 前提か、`.gitattributes` で LF 固定にするかを調べて直す（qa-engineer / frontend-engineer）。直るまで「1 fail は既知」と件数つきで報告する

- [ ] **deploy の関門にライブ営業プレゼンの IAM の事前確認が無い**（2026-12-02 本番 1 回目が enqueueVariant で permission-denied）: `PRESENT_AI_MODE=on` のとき `afro-cms-ai-worker@` の `roles/cloudtasks.enqueuer`（プロジェクト）・自身への `roles/iam.serviceAccountUser`・`presentruntask` の `roles/run.invoker`（ai-worker@ と functions@）を gcloud で確かめ、無い・確認できないなら止める（fail closed・テスト付き。`scripts/deploy-firebase.mjs` checkPresentGuard。backend-engineer）。記録は RUNBOOK §11.4 の 7
- [ ] **live のデザインスタジオで AI の結果に demo 用の AiBadge のツールチップが出る**（`src/features/design/DesignStudioView.tsx:174`。2026-12-02）: live の AI 結果に合う説明へ分ける（frontend-engineer）
- [ ] **プレゼンの「料金プラン（近日公開）」ボタンが disabled でキーボードのフォーカスを受けない**（`src/features/present/PresentPage.tsx:528`。2026-12-02）: 読み上げ・Tab で存在が分からない。aria-disabled＋フォーカス可、または説明文に置き換える（ui-ux-designer / frontend-engineer）
- [ ] **deploy の関門 `checkAiLegalClearance` が法務の記録の「存在だけ」で `AI_REQUIREMENTS_MODE=on` を通す**（2026-12-02。`scripts/deploy-firebase.mjs` checkAiLegalClearance）: `docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md` はライブ営業プレゼン（`AI-SCOPE: present`）の判断の記録として作られたため、今のままでは要件定義書の AI もお客様公開の関門を通ってしまう。サイトマップ・デザインと同じく行 `AI-SCOPE: requirements` を要求するよう直す（backend-engineer。0.57.0 のリリースには含めない。それまで `AI_REQUIREMENTS_MODE` を on にしない）
- [ ] **デザインの代理承認の履歴・CSV に選んだ案の名前が出ない**（セキュリティ監査 LOW-1・DS-11。2026-11-29 持ち越し）: `src/live/model.ts` approvalLogFrom と `approvalCsv.ts` に design の variant 名を足す
- [ ] **サイトマップの保存: 応答消失の照合後の再書き込みも応答が消えると誤競合**（Codex R003 not_fixed・LOW 受容 2026-11-28。src/live/sitemap.ts:414。データは壊れない・まれ）。uncertain を再書き込みの失敗時にも記録する
- [ ] **AddPageDialog の MUI out-of-range 警告 9 件**（QA O-5・P3。AddPageDialog.tsx:30/35）
- [ ] **エミュレータの seed `reqdoc-v3-draft` の edited がサーバーの検証に通らない**（2026-11-28 reqdoc 修正の確認で判明。`points[1].evidence`）: 編集の保存がエミュレータで必ず拒否されるので、保存→再読み込みの確認ができない。seed を検証に合わせて直す（qa-engineer）。あわせて「?project= の URL で白い画面」（2026-11-27 本番）は再現せず UNVERIFIED（docs/reviews/2026-11-28-reqdoc-edit-freeze.md）
- [ ] **AI による改善提案＋現行サイト診断の設計案**（2026-11-20、未承認）: `docs/design/AI_REQUIREMENTS.md`。レビュー反映済み（改訂 1）→ ユーザー判断（同 §9 Q-1〜Q-7）→ 実装計画。それまで live の「サイトスコア（AI 推定）」は実測ではない（同 §0・Q-6）。`aiDrafts` の生出力を期限で消す仕組みは未実装（同 §7・Q-7。LEGAL REVIEW REQUIRED）
- [ ] **AI 下書きの「AI 設定が変わった」注記（画面設計 `docs/design/AI_REQUIREMENTS_UI.md` §2 状態 8・Q-U1）**: クライアントが今の `configHash` を知る手段（callable の返り値・公開の設定文書・ビルド時定数）が無いため、`aiDraftState.ts` は `configChanged` を常に false にしている（DEC lead 2026-11-24）。手段を決めたら `deriveAiDraftState` の `configHashNow` を使う
- [ ] **AI 下書きの `aiDrafts` の生出力を期限で消すバッチ**（設計 `docs/design/AI_REQUIREMENTS.md` §7・Q-7。案は承認から 90 日で `generated` を削除。**LEGAL REVIEW REQUIRED**・期間は未確定）: 定期実行の関数（Cloud Scheduler）は未実装。お客様公開（`AI_REQUIREMENTS_MODE=on`）は、これが実装済みか、ユーザーの書面での受け入れが `docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md` にあるまで出さない（計画 §5 L-c）
- [ ] **AI 下書きの callable の App Check**: `requestRequirementsDraft`・`saveAiDraftEdits` も全体の `ENFORCE_APP_CHECK`（`functions/src/index.ts`。今は false）に従う。下の「App Check を有効にして enforce」と同時に true にする（お客様公開＝段 5 の前に済ませる）
- [ ] **要件定義書の「表示／編集」切り替えで編集が残ることの描画テスト**（review 2026-11-26 #8。`docs/reviews/2026-11-26-live-detail-and-reqdoc-polish.md`）: 今の `tests/unit/reqDocU4Review.test.mjs` はソースの正規表現だけ。描画テストの基盤（jsdom 等＝依存追加は lead 承認）を入れるときに「編集→表示→編集」で値が残ることを確かめる
- [ ] **代理承認の法的な有効性**（LEGAL REVIEW REQUIRED。2026-11-26 ユーザー決定で管理者がお客様の承認を代理で記録できる。`docs/design/ADMIN_FULL_RIGHTS_PLAN.md`）: 代理承認がお客様の同意の証明として有効か・契約や利用規約に代理の扱いを書くかは、法務の確認が要る（AI は結論を出さない）
- [ ] **担当の開発者が 0 人の案件では管理者も構築タスクを作れない**（同計画 L-5。担当者は memberUids の中だけ＝脅威モデル R-7）: 担当を足す画面ができたら解消
- [ ] **差し戻しの note に制御文字の検査が無い**（security 実装後監査 A-2 2026-11-26。`firestore.rules` submitOrWithdrawOk の `optStr(d,'note',0,200)`）: 代理承認の note と同じ reNoteControl を当てる（admin も書けるようになった）
- [ ] **代理承認だけの get/getAfter の参照回数（上限 20）を計測する**（同 A-3。推定 約 9 回）: 次に Rules を変えるとき
- [ ] **表示速度の実測（PageSpeed Insights 等）は v1 で見送り**（ユーザー 2026-11-20・設計 Q-3。新しい外部サービス＝ユーザー判断）。それまでサイト診断は基本チェックだけで、速度の数値を出さない
- [ ] **AI 下書きのクラウド作業（U5。未実施）**: `docs/operations/RUNBOOK_FIREBASE.md` §9.10 の G-0〜G-7 をユーザーの GO ごとに行い、§9.9 の Release Gate の出力を記録する（段 4 の前）

- [ ] **スケジュールの承認・代理承認が納期の合意に当たるか**（LEGAL REVIEW REQUIRED。`docs/design/LIVE_SCHEDULE_PLAN.md` R-8）: お客様の承認した納品予定日・公開予定日が請負の納期の合意と見なされるか、再計画（承認後の変更）の扱い、管理者の代理承認（上の「代理承認の法的な有効性」がスケジュールにも広がる）。AI は結論を出さない。PM が法務へ持ち込む
- [x] **スケジュールの Rules の床（段 0 のリリース ID）**: 段 0 の前の本番 = ruleset `e114b0ca-1b79-4deb-9157-78247081c4ce`（2026-11-26T08:12:52Z。main の firestore.rules と一致＝ドリフトなし、API で確認）。**床 = 段 0 ruleset `beb93e7b-0abd-4d29-9555-18bb03686c0a`（2026-11-28T07:44:31Z、eb7cbfd）**。段 1 = `d0649c16-3b5c-4791-8b31-dac2af4f25fc`（2026-11-28T08:21:50Z）。以後 Rules を beb93e7b より前へ戻さない
- [ ] **暦に無い日（2/30 など）は画面だけで止めている**（Rules は形式と年の範囲だけ。LIVE_SCHEDULE_PLAN L-12・R-9）。直接書かれた場合は読み込み時に捨てる。Rules で止めるかは式の上限（G1）の余裕と合わせて再判断
- [ ] **お客様のスケジュールの「全ページの構築」の行は進み具合が 0% のまま**（お客様は構築タスクを読めないため日付だけで状態を出す。src/live/schedule.ts wbsProgressLive）。demo はタスクの割合を出す。お客様に割合を見せるなら、件数だけを current に写すなどの設計が要る（ui-ux-designer・data-backend-architect）
- [ ] **WBS の保存が競合したあと、画面の下書きが古いまま残る**（QA O-2 2026-11-28・P3・修正前から）: 文言は「最新を読み込みました」だが、未保存の変更がある間は token が追従しない（src/features/schedule/WbsSection.tsx:161）ため、もう一度保存しても競合になる。データは安全（Rules と editSeq で拒否）。抜けるには「元に戻す」。競合時に下書きを最新へ置き換えるか、文言を「元に戻してからやり直してください」にするかは ui-ux-designer・frontend-engineer
- [ ] **スケジュールの完了印の解除の記録（Codex R002・LOW 受容 2026-11-28）**: firestore.rules markOk の undone 分岐は「更新前に完了していた」を確かめない（担当開発者・管理者が未完了の行に解除の記録を作れる。current の完了状態は変わらない）。Rules の式数に余裕ができたら、更新前の current の doneAt を確かめる（`docs/reviews/2026-11-28-live-schedule-cross-model-review.md`）。O-1: お客様の 320 幅で WBS の月ラベルが重なる（WbsSection.tsx の最初の月だけ年つき。main と同じ既存の P3。ui-ux-designer）
- [ ] **完了印の全履歴は残さない**（行ごとの最後の操作だけ。L-9）・**差し戻し後の WBS はお客様が API で読める**（受容。L-15）

## AWS 公開の前に作る機能（食い違い一覧 2026-12-10。要件は修正済み・機能は後で）

> 始める条件の全体（作る機能のほか、ADR 承認・否定試験・バックアップ・試験環境・法務・契約の条件）は **FEAT-013 要件 §10 が正本**。ここは作業の一覧。

> 方針（ユーザー 2026-12-10）: 「資料の直し」は先に要件を直し、足りない機能は後で作る。AWS の構築は保留中。再開するとき、AWS につなぐ前にここを片付ける。要件の正は FEAT-013 要件・`AWS_PUBLISH_INFRA_PLAN.md`（ブランチ docs/aws-publish-infra）。

- [ ] **#6 見える URL を `/ページ名/` にする（`/p/` は保管場所だけ）**: ① 読み替え方の承認と security のレビュー（計画 §5 G-9 の設計案。未承認）② CloudFront の読み替えと、開発者のページ一覧を登録する deploy スクリプト ③ 公開時の無効化を見える URL と保管のキーの 2 本に（`functions/src/cms/publish/aws.ts`）④ 開発者のページ名との衝突を公開前に止める（`excludedPaths`＋`assertSlug`）⑤ テストサイトで確認（計画 S-8）
- [ ] **#6 CMS の画面の URL 表示**: いま `/{スラッグ}`・`/journal/{スラッグ}`。実際の `/{スラッグ}/`・`/news/{スラッグ}/` に合わせる（Q-524 の残り）
- [ ] **#5 取り消し・削除で、そのページだけの画像も AWS から消して無効化**（FR-013-57・AC-FEAT013-19。`functions/src/cms/deliver.ts`）
- [ ] **#7 お知らせ一覧 `news/index.json` を公開・取り消しのたびに作り直す**（FR-013-59・AC-FEAT013-21。作る関数は `keys.ts` にあり呼び出し 0 件）
- [ ] **#8 確認画面も登録済みのサイトの型で表示。型が無い案件は公開先を AWS にできない**（FR-013-60・AC-FEAT013-22）
- [ ] **#21 スラッグの予約語に `p`・`api`**（FR-013-58・AC-FEAT013-20）と**キャッシュ値を計画にそろえる**（`max-age=60, s-maxage=86400`。いまは `deliver.ts` が `public, max-age=60` だけ）
- [ ] **#12 CMS の管理画面（公開先の設定・再送・手動実行・画像の削除）と、配信の失敗を管理者・お客様の画面に表示**（FR-013-61・AC-FEAT013-23・Q-521=A。いまは `src/live/cmsActions.ts` に関数だけで呼び出し 0 件）。外形監視は固定36 16-01 で別に決める
- [ ] **#3 開発者の AWS への直接デプロイを、お客様の承認か管理者の代理承認があるときだけ通す**（FR-013-62・BR-013-6・AC-FEAT013-24）。デプロイの手順（スクリプト）で承認の記録を確かめ、出した内容を CMS の記録に残す。仕組みの設計は security のレビューを通す
- [ ] **#4 本番の切り替えの承認**（FEAT-012 §0.1 FR-012-L1〜L4・AC-FEAT012-L4・L5・Q-410=B）。切り替えの日・承認者・旧サイトを残す期限を記録。§0 の「公開の承認はありません」の表示も書き換える
- [ ] **#10 Firestore の日次バックアップを本番で有効にする**（決定 2026-12-11: 毎日決まった時刻・30 日保存。Q-104）。作業は platform-engineer、本番の設定変更なのでユーザーの GO を取ってから。有効化後に復元の練習を 1 回（エミュレータ不可・別の DB へ復元）。注意: 承認の記録は RPO≒0 が要件（`LIVE_STAGES_5_8_REQUIREMENTS.md` §7）で、日次では最大 1 日分を失う。足りない分は PITR（7 日）を足すかで別に判断（NC-12）
- [ ] **#9 試験環境を作る**（Q-592: Firebase の試験用プロジェクト＋ AWS の試験用サイト。費用はアフロ）。プロジェクトの新規作成・許可リスト（`scripts/firebase-projects.mjs`）の変更はユーザーの GO と lead-architect の確認を取ってから。試験用サイトは検索エンジンに載せない
- [ ] **WordPress 以外からの移行**（12-11 ユーザー: HTML だけのサイト・Wix などのサイト作成サービス・ほかの CMS・独自開発もある）。移行チェック表 `WP_STATIC_MIGRATION_CHECKLIST.md`（ブランチ docs/aws-publish-infra）は WordPress 専用の書き方。AWS 再開時に「WordPress 以外」の節（種類の見分け方・書き出せないサービス・サービスで取ったドメインの移管・サービス独自の機能・独自開発の動く部分）を足し、名前も一般化する

## 段階 C（本番の Firebase プロジェクトを作って公開する）の前に必ず行う

出典: security re-audit 2026-11-12（APPROVED WITH CONDITIONS for B、C は未承認）／ code review 2026-11-12。作業の多くはユーザーの Google アカウントでの Console 操作。

- [ ] **App Check を有効にして enforce**（Firestore・Auth）。メール列挙（signUp の email-already-in-use。security L1）を受け入れる条件
- [ ] **Console の設定**（作業はユーザー。結果をここへ記録する）
  - [x] Auth: メール列挙の保護 ON（2026-11-20 API で確認）
  - [ ] Auth: 匿名ログイン OFF（メール／パスワード以外のプロバイダは OFF）
  - [ ] Auth: パスワードポリシー 8 文字以上（画面の検査と合わせる）
  - [ ] Auth: 承認済みドメインは `<projectId>.web.app`・`<projectId>.firebaseapp.com`（＋独自ドメイン）だけ。`localhost` を消す（独自ドメインを足すときは `functions/src/cors.ts` の許可先にも足して functions をデプロイし直す）
  - [ ] Google Cloud: API キーを HTTP リファラー（上のドメイン。`localhost` なし）と API（Identity Toolkit / Token Service / Cloud Firestore）で制限
  - [ ] `scripts/firebase-projects.mjs` の `PRODUCTION_PROJECT_IDS` に本番 ID を入れる（`TBD` のままでは全デプロイ拒否。変更は lead-architect 確認）
- [ ] **招待メール（パスワード設定）の Console 設定**（security M1 は 0.45.0 で対策。2026-11-19 ユーザー決定「招待時にアカウントを作り、パスワード設定のメールを送る」。作業はユーザー）
  - [ ] Auth → テンプレート →「パスワードの再設定」の文面を招待の文面にする（このメールは招待と「パスワードを忘れた方」の両方で届く）。例: 件名「アフロCMS へのご招待／パスワードの設定」、本文「アフロCMS をご利用いただくためのパスワードを、下のリンクから設定してください。設定後はログイン画面からメールアドレスとパスワードでログインできます。お心当たりがない場合は、このメールを破棄してください」
  - [ ] 本番相当のプロジェクトで 1 回だけ通しを確かめる: 招待 → メールのリンクでパスワード設定 → ログインで「有効」になる（設定の完了でメールが確認済みになるのはエミュレータで確認済み。本番は未確認。ならなければ確認メールの画面が出て、確認後に使える）
- [ ] **招待のアカウント作成を Cloud Functions へ移す（0.46.0。security re-audit 2026-11-19 MEDIUM の対策。2026-11-19 ユーザー決定）**。コードは済み（`functions/`・`src/live/invite.ts`。エミュレータのテスト成功。code review・security audit 2026-11-20 の指摘を 0.46.0 に反映）。以下は**この順番で**（作業はユーザー。課金の変更・デプロイはユーザーの判断で行う）
  1. [x] 2026-11-20 済（請求先 016A03-…。ユーザー選択）Firebase Console → 左下「Spark」→ **Blaze にアップグレード**（請求先アカウントを付ける）
  2. [x] 2026-11-20 済（予算 ID 81481eb8…、1,000 円・50/90/100%）Google Cloud Console → お支払い → **予算とアラート** → 予算を作る（対象: afro-cms-4a6ff、金額 **1,000 円**、通知 50%・90%・100%）。予算は上限ではなく通知だけ（超えても止まらない）
  3. [x] 2026-11-20 済（provisionInvitee v2 asia-northeast1。cleanup policy 1 日を設定）**functions を先にデプロイ**: `npm --prefix functions ci` → `npm run deploy:firebase -- --project afro-cms-4a6ff --only functions`（送る前に test:functions が走る）。**hosting より先**に出す（0.46.0 の画面は Functions を呼ぶので、先に hosting を出すと招待が「メールを送れませんでした」になる）
     - 初回は「Functions successfully deployed but could not set up cleanup policy」で終了コード 1 になる見込み（firebase-tools 15.35 の --non-interactive の動き。デプロイ自体は済んでいる）。そのときは `npx firebase functions:artifacts:setpolicy --project afro-cms-4a6ff --location asia-northeast1 --days 1` で古いイメージを 1 日で消す設定を入れる（入れないと保存料が少しずつ増える）
     - Console → Functions に `provisionInvitee`（asia-northeast1）が出ていることを確かめる
     - `--only functions,hosting` を 1 回で出すことは `deploy:firebase` が拒否する（2026-11-20）。順番（functions が先）は手順どおりに守る
  4. [x] 2026-11-20 済（feat/functions-invite 54d8ec6 のビルド）hosting をデプロイ（`npm run build:live` → `npm run deploy:firebase -- --project afro-cms-4a6ff --only hosting`）
  5. [x] 2026-11-20 済（+test1 で招待→パスワード設定→ログイン＝有効。関数のログ created）**通しを確かめる**（作成（登録）を許可がまだ ON のうちに）: 管理者で新しいメールを招待 →「招待し、パスワード設定のメールを送りました」→ メールのリンクでパスワード設定 → ログインで「有効」。Console → Functions → ログに `invite.provision`・`status: created` が出る
  6. [x] 2026-11-20 済（Auth は招待した 2 件だけ。admin v2 config で disabledUserSignup=true。公開キーの signUp は ADMIN_ONLY_OPERATION）**OFF の直前に** Authentication →「ユーザー」で、招待していないメールのアカウントが無いか見る。あれば削除する（OFF にしても、それより前に作られたアカウントは残り、招待を受け取れてしまう。security 2026-11-20 HIGH）
     その後 Firebase Console → Authentication → 設定 →「ユーザー アクション」→ **「作成（登録）を許可」を OFF** → 保存
  7. [x] 2026-11-20 一部済（+test2 の招待で関数が created＝OFF でも Admin SDK は作れる [FACT]。test2 のパスワード設定・ログインは未実施＝ユーザー判断で省略。テスト用の 2 人は無効化・取り消し済み）**OFF にした後に**もう一度通しを確かめる（別の新しいメールで招待 → パスワード設定 → ログイン）。招待が失敗したら 6 を ON に戻して連絡する（Admin SDK が OFF の影響を受けないことは公式に明記が無い [INFERENCE]）
  - 確認済み（エミュレータ・2026-11-19）: 管理者だけが作れる（未ログイン・開発者・お客様・メール未確認・無効化・メール不一致の管理者は拒否）／招待中の文書が無ければ作らない（取り消し済みも）／既にあるアカウントは変えずに existing／メールの形・長さの検査
  - 本番で確認済み（2026-11-20）: 5・6、7 の作成。パスワード再設定の完了でメールが確認済みになる（最初の管理者で確認）
  - App Check: 関数側は `ENFORCE_APP_CHECK = false`（`functions/src/index.ts`）。App Check を有効にしたら（下の「App Check を有効にして enforce」）true にして functions をデプロイし直す
  - 費用の見込み: ほぼ 0 円 / 月（招待は月に数十回。Functions の無料枠は呼び出し 200 万回 / 月・40 万 GB 秒・20 万 CPU 秒。出典 https://firebase.google.com/pricing 2026-11-19 確認。設計書 §12.2）
  - 残るリスク: 登録を OFF にするまでは、誰でも未確認のアカウントを作れる（何も読めない）。OFF にする前に登録されたアカウントは残る（Console の Authentication で、招待していないメールのアカウントが無いか一度見る）
  - **運用（security re-audit 2026-11-19 MEDIUM。登録を OFF にするまで）**: 初めての招待で「アカウントは招待より前からありました」と出たら、待たずに Console（Authentication）でそのアカウントを削除し「招待メールを送り直す」。同じメールの人がアカウント一覧に出ていたら無効にする（先に登録した人が確認メールのリンクを本人に押させていると、パスワード設定の前に招待を受け取れるため）
  - [ ] **お客様を招待する前のゲート（security audit 2026-11-20 の 0.46.0。社内試用は APPROVED WITH CONDITIONS＝上の 3〜7 の順守。お客様は下が済むまで未承認）**
    - [ ] HIGH: 招待より前からあるアカウント（関数の `existing`）を受け付けない — **コードは済み（0.47.0、`feat/invite-provisioned-uid`。エミュレータのテスト成功）。本番は下の「0.47.0 のデプロイ」が済むまで未対策**
      - 設計: `docs/design/INVITE_EXISTING_ACCOUNT.md`（案 B。2026-11-20 ユーザー承認）
    - [ ] HIGH: Console の設定を画面で確かめて記録する（作成（登録）を許可 OFF／メール・パスワード以外のプロバイダ OFF／メール列挙の保護 ON／OFF でも Admin SDK の作成が通る＝上の 7）
    - [ ] MEDIUM: App Check を enforce（`ENFORCE_APP_CHECK = true` にしてデプロイし直す）
    - [ ] MEDIUM: 関数を専用のサービスアカウントで動かす — **コードは済み（0.47.0。`setGlobalOptions({ serviceAccount: 'afro-cms-functions@' })`）。SA の作成と役割の付与はデプロイの手順 1**
    - [ ] MEDIUM: 招待を取り消したら、関数が作った Auth アカウントも消す — **コードは済み（0.47.0。Firestore トリガー `onInviteRevoked`、asia-northeast1）**。0.47.0 より前の招待（provisionedUid なし）は対象外（Console で消す）
      - 再試行（retry: true）の期間を過ぎても消せなかったときはログ `invite.revoke`・`status: error` に残る。ログのアラートを作り、保存期間の Runbook に「accounts の無い Auth アカウント（取り残し）の棚卸し」を足す（保存期間・削除の方針と合わせて）
    - [x] **0.47.0 のデプロイ（2026-11-20 済。ユーザー承認「全て進めて」）**: SA 作成＋3 役割、functions（retry 付きトリガーは非対話で `--force` が要る＝`deploy:firebase` は未対応のため firebase CLI を直接。事前の test:functions 20/20 はスクリプトで通過）、Eventarc 初回の権限伝播エラー→2.5 分後に再デプロイで成功、run.invoker は oninviterevoked だけ、hosting、invited 0 件（1 回読み取り）、rules（301/301）。本番確認: +test3 招待で provisionedUid＝Auth uid、取り消しでトリガーが Auth を削除（status deleted）。未確認: 本番での受け取り（Rules はエミュレータ 301 件で確認）
    - [ ] `deploy:firebase` に `--force`（retry 付きトリガーの非対話デプロイ）を通す口を足す
      1. SA を作る: Google Cloud Console → IAM → サービスアカウント →「作成」ID `afro-cms-functions`。**鍵（JSON キー）は作らない**。プロジェクトの役割: **Firebase Authentication 管理者**（roles/firebaseauth.admin）・**Cloud Datastore ユーザー**（roles/datastore.user）・**Eventarc イベント受信者**（roles/eventarc.eventReceiver。トリガーの配信）。デプロイする人にこの SA の「サービス アカウント ユーザー」（iam.serviceAccounts.actAs）
         - **Cloud Run 起動元**（roles/run.invoker）は**プロジェクト全体ではなく** `onInviteRevoked` の Cloud Run サービスだけに付ける（3 の functions のデプロイ後。Cloud Run → oninviterevoked → 権限）。[FACT] firebase-tools は run.invoker・eventReceiver を既定の compute SA にしか自動で付けない（firebase-tools 15.35 `lib/deploy/functions/checkIam.js:104-115`）。付ける前の取り消しイベントは配信に失敗する（再試行の期間内なら付けた後に通る）
      2. Firestore のロケーション: [FACT] afro-cms-4a6ff の (default) は asia-northeast1（2026-11-19 `firebase firestore:databases:get` で確認。`docs/design/DATA_RETENTION_DRAFT.md`）＝トリガーのリージョンと一致。Eventarc API が有効か（初回は権限の伝播待ちで失敗し、再デプロイで通ることがある）
      3. functions: `npm --prefix functions ci` → `npm run deploy:firebase -- --project afro-cms-4a6ff --only functions`（provisionInvitee が新しい SA に替わり、onInviteRevoked が増える）
      4. hosting: `npm run build:live` → `--only hosting`（resent を成功として扱い、already-exists ではメールを送らない）
      5. 本番 Firestore で `invites` の `status == invited` を数える（読むだけ。1 回。lead-architect が許可した後）。あれば Auth のアカウントを Console で削除 → 画面の「招待メールを送り直す」で印つきで作り直す
      6. firestore rules: `--only firestore:rules`（`claimOk`・招待の更新に provisionedUid の照合）。戻し方は前の SHA の `firestore.rules` を出す
      7. 確かめる: 新しいメールで招待 → パスワード設定 → ログインで「有効」／送り直しで「送り直しました」（警告なし）／関数のログ `status: created`・`resent`／招待を取り消すと Auth からも消える（ログ `invite.revoke`・`deleted`）。印の無いアカウントで受け取れないことはエミュレータで確認済み（本番で Console 追加を試さない）
    - [ ] LOW: callable の CORS を hosting のオリジンだけにする — **コードは済み（0.46.2、`functions/src/cors.ts`。本番は未デプロイ）**。デプロイ（`--only functions`、ユーザーの了承の後）の後に確かめる: web.app から招待できる（`GCLOUD_PROJECT` が実行環境に無いと許可先が空になり招待が失敗する＝fail-closed）／ 別のオリジンからの preflight に `Access-Control-Allow-Origin` が付かない
  - [ ] 上の 6・7（作成（登録）を許可 OFF と通し）を終える。加えて本番で「再設定で前のログインが失効する」ことを確かめる（公式は「再設定でトークンを失効」。エミュレータは失効しない）
- [ ] **0.28.0 で Rules から外した質問 ID**（`q-design-dislike`・`q-image`・`q-brand`）: これらの回答を持つ `requirements/current` があると、その文書の回答の更新が Rules で拒否されうる（`validAnswers` の `hasOnly`）。本番に live のデータを入れる前なら影響なし。入った後なら、移行（キーの削除）か Rules の経過措置を決める
- [ ] **npm audit の @grpc/grpc-js（high 4 件）を firebase の更新時に確かめ直す**（security L2。サーバー側の依存でバンドルには入らない＝受け入れ中）
- [ ] **ユーザーはアプリの招待からだけ作る**（security L3）: Console で大文字を含むメールのユーザーを作ると招待（小文字の ID）を受け取れない。運用手順に書く（例外は最初の管理者。設計書 §2.5 の手順で小文字のメールで作る）
- [ ] **保存期間・削除の方針**（承認の記録・アカウント・回答をいつまで持つか）: **LEGAL REVIEW REQUIRED**。決まるまで C に出さない

## 既知の制限（live）

- [ ] **段階 5〜8（2026-12-09 feat/live-stages-5-8）の残り**（lead-architect 判断で非ブロッキング）:
  - `cmsTick` の日次の突き合わせと 90 日を過ぎた公開ジョブの削除、書き込み後の遅延掃除は未実装（`docs/design/LIVE_STAGES_5_8_DATA.md`）
  - 削除したページへ、遅れて届いた同じ作成要求が来るとページが戻りうる（2026-12-09 以前からの挙動。CMS レビュー）
  - `redeliverAll` は collectionGroup の Index が要る（本番で FAILED_PRECONDITION にならないか、デプロイ時に確認）
  - 公開先は DryRun（Firebase Storage）のみ。AWS（S3/CloudFront）は口座の用意の後（`docs/design/AWS_HOSTING_COST_2026-12.md`）
  - 品質チェックの 110 問の原本はユーザーから受け取り待ち（NC-3）。それまで品質チェックは依頼できない
  - 診断の AI（`AI_DIAGNOSIS_MODE`）は off。法務確認と評価（上限 $10）の後に on を判断する
- [ ] **ライブ営業プレゼン: `PRESENT_AI_MODE=off` のときは `deletePresentRun` も `feature-disabled` を返す**（`functions/src/present/request.ts` presentGate・`delete.ts`）: off に戻した後は画面から run を消せず、`expireAt` の TTL（`PRESENT_RUN_TTL_HOURS`）だけが後片付けになる（sweep も start の中でしか回らないため off では動かない）。TTL policy 5 件が ACTIVE であることは on の deploy 関門が確かめるが、mock だけで運用した環境では未確認のことがある。off でも削除だけ通すかは lead-architect / security-engineer が判断する
- [ ] **ライブ営業プレゼン: TTL が sweep より先に open の予約を消すと月の上限を過大計上する**（Plan Review R2 data-backend-architect LOW (b)・`docs/design/PRESENT_LIVE_PLAN.md` §4・§14）: `presentReservations` の TTL（`expireAt`）で open の予約が消えると、`presentUsage/{yyyymm}.reservedJpy` に積んだ分を戻す手がかりが無くなる。上限に早く達する側（安全側）で、費用が上限を超えることはない。月をまたげば戻る。直すなら予約の `expireAt` を run より長くする・sweep を run の期限の前に回す等（data-backend-architect）
- プロジェクトの一覧は更新の新しい順に最大 500 件（`src/live/repositories.tsx` の `LIST_LIMIT`）。超えると古い案件が一覧に出ない。件数が近づいたらページングを入れる
- 開発者の一覧の並び（`memberUids` array-contains ＋ `updatedAt` desc）は `firestore.indexes.json` の複合 Index が要る（定義済み。エミュレータは Index を要求しないため、本番で `firestore:indexes` を先にデプロイして確かめる）
- ログアウトの前の書き込み待ちの送信（0.47.4 で対応。`src/live/pendingWrites.ts`）: 画面の確認（ダイアログの 6 枚のスクショ）は未実施。ヘッダーのログアウト以外から signOut する経路（LiveLoginPage の未確認・招待なし）は LiveDataProvider の外なので対象外。保存に失敗した回答は PendingAnswers から外れる（settle）ため、ダイアログの「ログアウトしない」の後に「保存」を押しても同じ値は再送されない（0.47.4 より前からの挙動）
- demo の部品の多くが `useDemo()`（DemoStore）を直接呼ぶため、**live から import すると落ちる**（例: `src/components/layout/BuildFlowNav.tsx:15`・`src/features/sitemap/DevComment.tsx:37`・`SitemapPage.tsx:33`・`src/features/portal/PortalApprovalsPage.tsx:39`。0.47.4 と同じ型）。live で使う部品は View（props だけ）＋demo の入れ物に分けてから使う（サイトマップは `docs/design/LIVE_SITEMAP_IMPL_PLAN.md` P-13 で対応予定）。入口は `tests/unit/liveNoDemoStore.test.mjs` で検査する。他の demo 部品（デザイン・品質・リリース等）は未対応（2026-11-28 影響分析）
- オフラインでログインすると読み込み中のまま止まり、案内が出ない（`src/live/auth.tsx` の fromCache 待ち。live は接続が前提）
- 自動テストが無い: 「別の画面で予約した書き込みも saveNow が待つ」（エミュレータで手動確認のみ）
  - ~~`scripts/deploy-firebase.mjs` の `checkHostingBuild`・`parseTestCounts`~~ → 2026-11-24 `tests/rules/deploy-build.test.mjs`（14 件。`npm run test:rules` で実行。一時ディレクトリの偽 dist）で対応済み
  - 残る穴（テストで現状の挙動として確認。直すかは未決）: エミュレータ接続先の検査は `assets/` 直下の `*.js` だけ（`index.html`・`assets/` の下位フォルダ・`*.mjs`・ルートの `sw.js` は見ない）。文字列は `127.0.0.1:8080` / `:9099` / `:5001` の 3 つで、実際の `build:emulator` の成果物では Firestore（`` `127.0.0.1`,8080 ``）と Functions（`` `127.0.0.1`,5001 ``）は分かれて出るため、検出は Auth の `http://127.0.0.1:9099` 1 つに頼っている（`localhost:` や Storage 9199 も見ない）
- Auth の「ユーザー アクション」: 作成（登録）を許可は 0.46.0 の functions をデプロイして通しを確かめた後に OFF にする（上の「招待のアカウント作成を Cloud Functions へ移す」）。**削除を許可 ON**（本人が SDK から Auth アカウントを消せる。`accounts`・承認の記録は残る）は、削除依頼の手順（設計書 §17.2）と合わせて OFF にするかを決める
- [ ] **Anthropic API キーの期限 2027-11-20 15:00 JST**（キー名 `afro-cms-functions-3`（2026-11-20 に 2 本を漏えいのため削除し作り直し。Secret は v3 のみ有効）、Workspace `afro-cms`（個人の組織・地域 US・月 $20 上限）、2026-11-20 作成。連携済みアカウントは個人なので、組織を離れると無効になる）。期限の 1 か月前に作り直して `ANTHROPIC_API_KEY`（Secret Manager）を差し替え、関数をデプロイし直す。手順は `docs/operations/RUNBOOK_FIREBASE.md` §9.2

- [ ] test:functions の不安定（2026-11-25）: エミュレータが関数の定義を 60 秒で読み込めず（`User code failed to load ... Timeout after 60000`）、provisionInvitee 系 16 件が「Function a... is not valid JSON」で落ちることがある。デプロイ用スクリプトが止めるので本番には出ない（安全側）。再実行で通る。恒久対応の候補: test-functions.mjs で FUNCTIONS_DISCOVERY_TIMEOUT を延ばす／読み込み完了を待ってからテストを始める

## トップデザイン（docs/design/LIVE_DESIGN_IMPL_PLAN.md INT 2026-11-29。2026-11-30 段 0 → 段 1 を本番反映。AI は off）

- [x] **Rules の床**: 段 0 前の本番 = `a8a91073-7e61-43db-9819-e38f1eb2cb0c`（API で確認・ドリフトなし 2026-11-30）。**床 = 段 0 ruleset `a4f737d3-b060-4975-89f8-ab04b7fecb15`（2026-11-30T01:09:27Z）**。段 1 = `373e8f1a-ac69-401f-b4bd-53904f7e7e25`（01:24:12Z）。以後 Rules を段 0 より前へ戻さない（`docs/operations/RUNBOOK_FIREBASE.md` §6.3）。段 0 の戻し先は `a8a91073`（`d318736d` へは戻さない）
- [ ] **`aiDrafts/design` の削除ジョブ（段 2・DS-23）**: `AI_DESIGN_MODE` を `internal` 以上にする前に実装する（`AI_DRAFT_PURGE_TARGETS` に `design`・`purgeAiDraftOutputs` の export。無いと `deploy-firebase.mjs` が internal / on を止める）
- [ ] **AI のデザイン文言の国外送信の範囲・保持日数**（LEGAL REVIEW REQUIRED・`AI-SCOPE: design`）: `AI_DESIGN_MODE=on` は法務の記録に行 `AI-SCOPE: design` が入るまで出さない（AI は結論を出さない）
- [ ] **サイトマップ・デザインの裸のドメイン**（DS-16）: `redactText` の URL は `http(s)://`・`www.` 始まりだけで、`example.co.jp` のような裸のドメインは AI へ送られる（`functions/src/ai/shared/redact.ts`）。デザインは版の `domain` を規則で作るが、サイトマップの AI 経路は未対応。`internal` の前に security-engineer が方針を決める
- [ ] **admin の基本情報の編集とデザイン（sec MED-1）**: admin が基本情報と `design` キーを一緒に書くと拒否される件の検証を `tests/rules/mutation.test.mjs` U1-2 に追加（(b) admin の hasOnly に design を足す変異＝許可、(a) validAnswers/validProposal を軽くした Rules でも拒否・同じ軽量化＋変異で許可）。段 1 の後に (a)(b) の結果を記録する。緑になるまで projects の update に条件を足さない
- [ ] **AI worker の二重配達（CX-B1 の横展開）**: デザインの worker は実行権 `job.execToken` で 2 回目の配達を止めた。`functions/src/ai/sitemapTask.ts`・`task.ts`（開始 TX は lease を延ばすだけ）にも同じ穴がある（同じタスクが 2 回届くと AI を 2 回呼ぶ）。別の単位で同じ型を入れる
- [ ] **デザイン AI の自由記述の人名**: 回答・ヒアリングの自由記述に書かれた人名は `redactText` で除かれず AI へ送られる（サイトマップ・要件定義書と同じ経路）。`internal` / `on` の前に security-engineer が方針を決める
- [x] **（2026-11-30 済。get-iam-policy の `roles/run.invoker` の members = `serviceAccount:afro-cms-functions@` だけ、etag BwZhdFfgU6k=。付与前は bindings なし etag ACAB）worker `generatedesigncopytask` の invoker**（DS-19・RC-3。platform-engineer）: 段 1 の functions デプロイ後に `afro-cms-functions@` だけへ `roles/run.invoker`。get-iam-policy の members と etag を記録（Runbook §6.3）

## サイトマップ（docs/design/LIVE_SITEMAP_IMPL_PLAN.md INT 2026-11-28）

- [x] **サイトマップの Rules の床**: 段 0 前の本番 = `d0649c16`（API で確認・ドリフトなし 2026-11-29）。**床 = 段 0 ruleset `d318736d-4eb7-413b-9d0b-95d25c3ae0ba`（2026-11-29T00:02:10Z）**。段 1 = `a8a91073-7e61-43db-9819-e38f1eb2cb0c`（00:56:12Z）。以後 Rules を段 0 より前へ戻さない（`docs/operations/RUNBOOK_FIREBASE.md` §6.2）。段 0 の戻し先は `d0649c16-3b5c-4791-8b31-dac2af4f25fc`
- [ ] **AI のサイトマップ下書きの国外送信の範囲・保持日数・承認の効力**（LEGAL REVIEW REQUIRED・AI-SCOPE。計画 R-10）: `AI_SITEMAP_MODE=on` と段 2 は法務の結論まで出さない（AI は結論を出さない）
- [ ] **`aiDrafts/sitemap` の削除ジョブ（U5・段 2）**: mode を `internal` 以上にする前に実装する（対象は `['sitemap']` だけ。P-8）
- [ ] **サイトマップ AI の自由記述の人名**（AI 評価の予行 2026-11-29）: `redactText` はメール・電話・郵便番号・URL だけを除き、要件定義書・回答の本文に書かれた人名はそのまま AI へ送られる。`internal`/`on` の前に security-engineer が方針を決める（要件定義書の AI も同じ経路）
- [ ] **Anthropic の利用上限（USD）**（S-15。UNKNOWN）: Console の spend limit の値を platform-engineer が確認して記録する（mode を変える前）
- [x] **（2026-11-29 済。get-iam-policy の members = `serviceAccount:afro-cms-functions@` だけ、etag BwZhYBJNinM=）worker `generatesitemapdrafttask` へ invoker を付ける（sec L-1・R-1。platform-engineer）**: 段 1 の functions デプロイ後に `afro-cms-functions@afro-cms-4a6ff.iam.gserviceaccount.com` へ `roles/run.invoker` を付ける（**`allUsers`・`allAuthenticatedUsers` には付けない**）。`gcloud run services get-iam-policy generatesitemapdrafttask --region asia-northeast1 --project afro-cms-4a6ff` で、members が OIDC の SA だけであることを確かめて記録する（手順は `docs/operations/RUNBOOK_FIREBASE.md` §6.2。要件定義書の worker も同じだった `IAM_INVENTORY_2026-11-24.md:230`）
- [ ] **`functions/src/ai/request.ts` の reservedDay の二重 enqueue（LOW。要件定義書の経路）**: `reservedDay` は TX の外の変数で、TX の各試行の先頭で空に戻していない（request.ts:80・130）。1 回目の試行が予約して競合で再試行し、2 回目が予約せずに返る（running など）と、予約していないのに enqueue が走る。タスク ID が requestId なので重複は `task-already-exists` で止まる [INFERENCE]。試行の先頭で `reservedDay = ''` にする。**今回は変えない（Do Not Change。2026-11-28 サイトマップのコードレビューで再指摘・要件定義書の経路のため別の単位で）**
- [ ] **サイトマップの worker が開始時に既に別の依頼へ置き換わっていると、前の依頼の予約が戻らない（LOW）**: タスクの payload は projectId・requestId だけで、予約した日・利用者は job にしか無く、置き換わった時点で上書きされている（`functions/src/ai/sitemapTask.ts` 最初の読み取り）。2026-11-28 に warn ログ `stale`・`ai-replaced-unrefunded` で数えられるようにした（開始の TX で検出した場合は返金済み）。直すなら payload に quotaDay・by を入れるか、置き換える依頼の側で前の予約を戻す（書き込み時の fenced の返金と二重にならない設計が要る）
- [ ] **お客様 `/portal/approvals` の幅 320 で「改善提案書」がはみ出す（QA O-2 2026-11-28・P3・既存）**: `src/features/requirements/ProposalView.tsx` のタブ等が約 136px はみ出す。サイトマップのブランチでは未変更。origin/main でも同じかは未確認。frontend-engineer
- [ ] **ページのパスに大文字が通る（LOW）**: `validatePath` は大文字を受け付ける（`src/shared/ai/sitemapRules.ts:53` の `PATH_RE` が `/i`）（`/About` と `/about` が別のページになりうる）。小文字にそろえるか、受容を決める

## reqdoc（2026-11-26 セキュリティ確認 U3 より）

- [ ] T-02 aiDrafts の 90 日削除の実行者を作る（v3 は約 2〜3 倍の大きさ）。担当: backend-engineer。リリースの判断（機能フラグを開く）までに
- [ ] T-03 承認の一覧（approvals）の購読件数を絞る、`proposal`・`answers` を単一フィールド Index の除外にする（版ごとに約 275KB の写し）

## AI 下書きの関門（2026-11-30。0.55.0 本番反映）

- [x] **本番反映の順**（2026-11-30 済。RUNBOOK §6.4）（AI_DRAFT_PURGE.md §11）: 2a Index → 2b Cloud Scheduler API 有効化（ユーザー承認済み N-2）→ 2c functions（mode off のまま `AI_SITEMAP_RETENTION_DAYS=30`・`AI_DESIGN_RETENTION_DAYS=30` を `.env.afro-cms-4a6ff` へ。未設定だと毎日 ERROR `config-invalid`＝F4）→ T-P9・T-P10
  - 2026-11-30: 2a Index READY・T-P9 通過／2b API 有効／2c は 1 回目にジョブ作成が 400（短縮形 SA）→ 888b4bb で完全形にして再デプロイ／T-P10: ジョブ 1 件・`jobs run` で `ai.purge` done（scanned 0）・config-invalid なし／Hosting `4831ea86e5d4bed7`
  - U-1: `purgeaidraftoutputs` の `roles/run.invoker` = `serviceAccount:afro-cms-functions@` だけ（allUsers なし・etag `BwZhdyU5gk0=`）。U-2: PITR 無効（POINT_IN_TIME_RECOVERY_DISABLED・保持 3600s）・バックアップのスケジュール 0 件。消えた generated は戻せない。有効化は継続費用が出るのでユーザー判断
- [ ] **ログベースのアラート（§7）**: 「`ai.purge` の ERROR」と「`status:'done'` が 48 時間ない」は未作成（RUNBOOK に型が無い。platform-engineer。通知先の決定とあわせて）
- [ ] **サイトマップ AI を internal（アイグラン案件）にする前**: 法務の記録（実在案件の外部送信。AI_SEND_REDACTION_POLICY.md §3.3-2・§8）／評価の本実行（約 $10・ユーザーの評価キー）／Anthropic の利用上限の確認／allowlist の記録（RUNBOOK）
- [ ] **G-5**（`on` で法務の日数と env を照合）: `on` の前に入れる（N-5）
- [ ] **U-3**（要件定義書の経路の裸のドメイン）: `AI_REQUIREMENTS_MODE=on` の前。dry-run で domainSent 6/20（記録のみ）
- [ ] 残余（記録のみ・lead 判定 2026-11-30）: 同じ generatedAt が走査上限を超えた場合のカーソル（対象外の文書が検索に出ないため実害なし。Codex P2×2 回）／`Next.js` 等を含むページ名は DS-16 で捨てられる／PRM-REQ-001・PRM-DSGN-001 の版は据え置き／置換後に上限を数文字超えうる／空白なしで登録された名前の部分一致（`山田様`）は置換しない
- [ ] F7: 削除後の文書（state ready・generated なし）のお客様側の表示（qa-engineer）
- [ ] F6: 予定日と WBS の保存を 1 トランザクションにするか（今は失敗時に注意と再実行）
- [ ] スケジュールの WBS 作り直し: 他の端末が WBS の日付だけ直していた場合、明示の「作り直す」で上書きする（仕様として受容）
- [ ] 単体テストの初回 1 件の不安定（2026-11-30。再現せず・未特定）
- ライブ提案（2026-12-01 段階末レビュー Minor・未対応）: (1) 開始の回数制限は run 作成前の別 transaction で数えるため、同じ requestId の二重押しで 2 回数える（request.ts:120 付近。過大計上側） (2) presentLiveModel.ts の retryFailuresFrom は、retry の応答に案ごとの失敗が無いため常に空（契約 RetryPresentStageOutput に項目を足すか削除する）
- ライブ提案 0.57.3 Before（2026-12-03 code-review Minor・未対応）: (1) svg.ts serialSharp の列がインスタンス全体で共有。締め切りで待つのをやめた縮小が次の run に持ち越され、sharp が戻らないと列が止まる（run ごとの世代・1 件の締め切り） (2) `<style media=print>` の media を捨てている（sanitize.ts の style 退避。link と同じ扱いに） (3) `header,main{opacity:1}` が記事・カードの中の header にも効く（body>header 等へ絞る） (4) 文字列の `image-set("https://…")` は置き換え・数えの対象外（CSP で止まるので安全上は問題なし） (5) maxBytes 以下でも寸法が巨大な PNG はそのまま埋め込まれる（metadata で画素数の上限） (6) 256MiB の実測は未実施のため startPresentRun を 512MiB にした。本番で実メモリを見て戻すか判断（platform-engineer）
- ライブ提案 0.57.4（2026-12-03）: (1) **Before をサーバーで本物のスクリーンショットにする**（ユーザー決定 12-03「両方」: 12-08 は手動＝ページを開く、その後に自動。画面の Before にスクショを貼る機能は 0.59.0 でなくした）。ヘッドレス Chromium（新しい依存・メモリ 1〜2GiB・他社サイトの JS をこちらで動かす）→ lead-architect の設計＋security-engineer の脅威分析（SSRF・ブラウザの外部通信の制限）を先に (2) 開き直した run で「ページを開く」を出すには契約に targetUrl を足す (3) スマホ幅では Before の縮小率が約 0.25 で読めない（ui-ux-designer） (4) `[class*="anim" i]` の巻き添えを aigran 以外の実サイト 1〜2 件の固定 HTML で確かめる（qa-engineer）
- ライブ提案（2026-12-03 ユーザー決定 U-1。852b06d の項目を置き換え）: **After に今のページの画像を使う → 0.58.0 で実装済み（未リリース）**。方式はヘッドレス Chromium で撮り直す案から、**サーバーで静的 CSS（tailwindcss 3）＋ 画面で画像を差し替える**方式へ変更（12-03 のスパイクで再現できたため。設計 `docs/design/PLAN_0.58.0_AFTER_SITE_IMAGES.md`）。写真は外部 AI へ送らない。ヘッドレス Chromium は上の (1)「Before を本物のスクリーンショットに」だけの後日の選択肢として残す
- [ ] 0.58.0 の残り: 本番デプロイ（ユーザーの GO・12-06 夕方に functions ＋ hosting）／12-07 リハーサルで本番の run を 1 回／リリース前の acceptance-auditor
- [ ] 0.58.0 U3（PDF の After にも今のサイトの画像）・U4（カード）: 未実装（Should。12-06 正午までに緑でなければ 12-08 の後）
- [ ] 0.58.0 [INFO] `variant.html`（画面では描かず、Claude のチェックが見える文字だけを読む）に `<img/src=x onerror>` の形が残る（`sanitizeStitchHtml` は変えていない）。12-08 の後に security-engineer が扱いを決める
- [ ] 0.58.0 の後（12-08 の後）: After の CSS 背景画像・アイコン（Material Symbols は今は隠す）・Web フォントを今のサイトのものに寄せるか
- [DECISION ユーザー 2026-12-01] AI の「読む量と回数の上限」は外す（アフロ社内で AI を回すため）: 本文 12,000 文字・リンク 50 件・「1 ページだけ」をやめてサイト全体を読めるようにする／案件・利用者ごとの回数制限（functions/src/ai/limits.ts の日 5・月 20・利用者 10・全体 200）も外す。**費用の上限（1 回 1,000 円・月 10,000 円・Stitch 月 300 回）と、壊れないための上限（AI の読み込み上限・時間・メモリ・2MB・SSRF）は残す**（超える分は分割して読ませる）。未着手。サイト全体の読み込みは新機能のため L 規模で計画から

- [ ] (12-05) tests/functions/present-site-style.test.mjs:147 「色の種類は 5000 まで」が CPU 負荷の高いとき（並行テスト）に締め切り到達で status=partial になり落ちる。単独実行は pass。締め切りをテストから注入できるようにする（siteStyle.ts:486）
