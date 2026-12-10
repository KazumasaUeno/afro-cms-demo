# ADR: 公開先 AWS 用に AWS SDK v3 を 3 つ追加する（Stage 5-8 U-P）

- 状態: 提案（lead-architect 承認待ち。依存追加は承認事項）
- 日付: 2026-12-09
- 決定: `@aws-sdk/client-s3` / `@aws-sdk/client-cloudfront` / `@aws-sdk/client-sts` を functions に完全一致で固定する。
- 理由: SitePublisher の Aws adapter（O17）が S3 PutObject/DeleteObject/HeadObject、CloudFront CreateInvalidation、STS AssumeRoleWithWebIdentity を使う。長期鍵を持たない認証（F-10）に STS が要る。
- 使い方: `functions/src/cms/publish/aws.ts` の `await import()` だけで読み込む（静的 import なし）。publishTargets.mode=aws かつ CMS_PUBLISH_MODE=aws のときだけ実行され、通常の関数の起動時間に影響しない。テストは SDK を差し替える。
- 守る点: ACL を使わない（PutObjectAcl なし）／ セッション 900 秒／ 無効化は 5 パス以内／ audience は pid から毎回組み立てる。
- 戻し方: 3 パッケージを package.json から外し aws.ts を消せば DryRun だけで動く。データ変更なし。
