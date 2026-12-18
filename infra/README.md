# infra/ — afro-cms AWS 基盤（CDK）

独立 package（ルートの workspaces ではない）。計画: `docs/apps/afro-cms/plans/PLAN_U1_stg_base.md`（体制リポジトリ）。**値（メール・認証情報）は書かない。**

## アカウント
管理 `431983837826`（プロファイル `afro-cms`。統治のみ・workload なし）／stg `226609361066`（`afro-cms-stg`）／prod `966038456814`（`afro-cms-prod`）。SSO 8h。切れたら `aws sso login --profile <p>`。
`-c env=mgmt|stg|prod` が必須。`bin/app.ts` は現在の認証のアカウントと env が一致しなければ synth を失敗させる。

## 使い方
```
cd infra && npm ci --ignore-scripts
npm run typecheck && npm test && npm run synth:all     # AWS に触れない
export AFROCMS_ALERT_EMAIL=...                          # 警報メール（コミットしない）。mgmt の synth/deploy に必須
npx cdk diff   -c env=mgmt --profile afro-cms
npx cdk deploy -c env=mgmt --profile afro-cms afrocms-mgmt-trail afrocms-mgmt-governance
node scripts/account-baseline.mjs --env stg [--apply]   # S3 アカウント単位 BPA
```
bootstrap は qualifier `afrocms`（既定 hnb659fds は使わない）。信頼は同一アカウントのみ（`--trust` なし）。

## SCP のデタッチ（締め出し時。管理アカウントから 5 分）
`aws organizations detach-policy --policy-id <afrocms-scp-baseline の id> --target-id <226609361066|966038456814> --profile afro-cms`
メンバーのルート操作は SCP で全拒否している（回復は管理アカウントから SCP を外して行う）。

## 後片付け（逆順）
使い捨て（Disposable=true）→ SCP デタッチ → baseline → bootstrap。M1 の証跡バケットは RETAIN（削除は別承認）。
