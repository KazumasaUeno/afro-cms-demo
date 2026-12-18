# DEPENDENCY_REVIEW: AWS CDK（infra/ のみ）

承認: G1（2026-12-18 ユーザー）。`infra/` に閉じる。exact 固定。`npm ci --ignore-scripts`。

| パッケージ | 版 | 区分 | ライセンス [FACT: npm view 12-18] |
|---|---|---|---|
| aws-cdk-lib | 2.279.0 | dependencies | Apache-2.0 |
| constructs | 10.8.1 | dependencies | Apache-2.0 |
| aws-cdk | 2.1151.0 | devDependencies | Apache-2.0 |
| typescript | 7.1.2 | devDependencies | npm view で最新（型チェック専用） |
| @types/node | 22.20.8 | devDependencies | Node 22 系最新 |

10 項目: 必要性=IaC の再現性・差分・分離テスト／既存依存に IaC なし／AWS 公式／`npm audit`（infra/）= 0 vulnerabilities（12-18）／クライアントに載らない（ルートの vite・tsc の対象外）／開発時のみ／feature flag の既定は cdk.json で固定し `cdk diff` を必ず見る／Lock-in 許容（移行先 AWS 決定済み）／コスト 0。
